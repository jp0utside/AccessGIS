// The real map: an ArcGIS map component showing the scenario's snapshot layers.
// Loaded on demand so the pages and modes never wait for the SDK.
//
// The map is a picture of what the mode is doing. It takes no input of its own: the element
// is inert, so keys and focus stay with the mode's host and every action is a command.

import '@arcgis/map-components/components/arcgis-map';
import '@arcgis/core/assets/esri/themes/light/main.css';
import esriConfig from '@arcgis/core/config';
import Graphic from '@arcgis/core/Graphic';
import EsriMap from '@arcgis/core/Map';
import Extent from '@arcgis/core/geometry/Extent';
import SpatialReference from '@arcgis/core/geometry/SpatialReference';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import type MapView from '@arcgis/core/views/MapView';
import type { FeatureFacts } from '../commands/types';
import { layerDef } from '../data/catalog';
import { DATA_ROOT } from '../data/load';
import type { BBox, Direction8, ScenarioData } from '../data/types';
import type { MapSurface } from './surface';

// Dark blue and white together keep 3:1 contrast against light and dark map content.
const INK = [11, 46, 107, 1];
const HALO = [255, 255, 255, 1];
const CANDIDATE = [140, 45, 4, 1];

const LAYER_STYLE: Record<string, { color: number[]; marker?: string; line?: string }> = {
  libraries: { color: [0, 90, 156, 1], marker: 'circle' },
  'caltrain-stations': { color: [120, 40, 110, 1], marker: 'square' },
  'zip-points': { color: [60, 100, 30, 1], marker: 'diamond' },
  'zip-areas': { color: [60, 100, 30, 1], line: 'short-dot' },
  cities: { color: [90, 90, 90, 1], line: 'solid' },
  'supervisor-districts': { color: [150, 80, 0, 1], line: 'long-dash' },
};

const UNIT: Record<Direction8, [number, number]> = {
  N: [0, 1],
  NE: [1, 1],
  E: [1, 0],
  SE: [1, -1],
  S: [0, -1],
  SW: [-1, -1],
  W: [-1, 0],
  NW: [-1, 1],
};

type Rings = number[][][];
interface RawFeature {
  id: number;
  geometry: { type: string; coordinates: unknown };
}

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface ArcgisSurfaceOptions {
  /** ArcGIS basemap key. Without one the map shows the county layers and no basemap. */
  apiKey?: string;
}

export class ArcgisSurface implements MapSurface {
  private readonly element: HTMLElement & {
    map: EsriMap | null | undefined;
    view: MapView;
    viewOnReady(): Promise<void>;
    destroy(): Promise<void>;
  };
  private readonly ready: Promise<void>;
  private readonly layers = new Map<string, GeoJSONLayer>();
  private readonly marks = new GraphicsLayer({ listMode: 'hide' });
  private readonly shapes = new Map<string, Promise<Map<number, Rings>>>();
  private readonly slots: Record<'highlight' | 'candidate' | 'outline' | 'region', Graphic[]> = {
    highlight: [],
    candidate: [],
    outline: [],
    region: [],
  };
  private destroyed = false;
  /** True when the SDK draws the focus region itself. */
  private sdkRegion = false;

  constructor(
    container: HTMLElement,
    private readonly scenario: ScenarioData,
    options: ArcgisSurfaceOptions = {},
  ) {
    if (options.apiKey) esriConfig.apiKey = options.apiKey;

    // Zones are drawn first so points sit on top.
    const drawOrder = [...scenario.layerIds].sort(
      (a, b) => Number(layerDef(a).geometry === 'point') - Number(layerDef(b).geometry === 'point'),
    );
    for (const id of drawOrder) {
      const def = layerDef(id);
      const style = LAYER_STYLE[id] ?? { color: [80, 80, 80, 1], marker: 'circle', line: 'solid' };
      const symbol =
        def.geometry === 'point'
          ? {
              type: 'simple-marker',
              style: style.marker ?? 'circle',
              size: 9,
              color: style.color,
              outline: { color: HALO, width: 1.5 },
            }
          : {
              type: 'simple-fill',
              color: [0, 0, 0, 0],
              outline: { color: style.color, width: 1.25, style: style.line ?? 'solid' },
            };
      const layer = new GeoJSONLayer({
        url: DATA_ROOT + '/' + id + '/features.geojson',
        title: def.name,
        copyright: 'County of San Mateo',
        renderer: { type: 'simple', symbol } as never,
        popupEnabled: false,
        opacity: 0.5,
      });
      this.layers.set(id, layer);
    }

    const map = new EsriMap({
      ...(options.apiKey ? { basemap: 'arcgis/light-gray' } : {}),
      layers: [...this.layers.values(), this.marks],
    });

    this.element = document.createElement('arcgis-map') as typeof this.element;
    this.element.setAttribute('aria-hidden', 'true');
    this.element.inert = true;
    this.element.map = map;
    (this.element as unknown as { spatialReference: SpatialReference }).spatialReference =
      SpatialReference.WebMercator;
    (this.element as unknown as { extent: Extent }).extent = this.extentOf([scenario.bbox]);
    container.append(this.element);

    this.ready = this.element.viewOnReady().then(() => {
      const view = this.element.view;
      // No zoom buttons: the view takes no input. Esri's own attribution stays visible.
      view.ui.components = [];
      view.popupEnabled = false;
      this.sdkRegion = 'focusRegionVisible' in view;
    });
    // A map that fails to load must not break the mode: its announcements still work.
    this.ready.catch((error) => console.warn('The map did not load.', error));
  }

  /** Resolves when the view can draw. Rejects if the map failed to load. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  private run(fn: (view: MapView) => void | Promise<unknown>): void {
    this.ready
      .then(() => {
        if (!this.destroyed) return fn(this.element.view);
      })
      .catch(() => undefined);
  }

  private extentOf(boxes: BBox[]): Extent {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const b of boxes) {
      w = Math.min(w, b[0]);
      s = Math.min(s, b[1]);
      e = Math.max(e, b[2]);
      n = Math.max(n, b[3]);
    }
    // A single point still needs some ground around it.
    const pad = 0.006;
    if (e - w < pad * 2) {
      w -= pad;
      e += pad;
    }
    if (n - s < pad * 2) {
      s -= pad;
      n += pad;
    }
    return new Extent({ xmin: w, ymin: s, xmax: e, ymax: n, spatialReference: { wkid: 4326 } });
  }

  private goTo(view: MapView, target: unknown): Promise<unknown> {
    return view
      .goTo(target as never, reducedMotion() ? { animate: false } : { duration: 250 })
      .catch(() => undefined);
  }

  private setSlot(slot: keyof ArcgisSurface['slots'], graphics: Graphic[]): void {
    this.marks.removeMany(this.slots[slot]);
    this.slots[slot] = graphics;
    this.marks.addMany(graphics);
  }

  private shapesOf(layerId: string): Promise<Map<number, Rings>> {
    let loading = this.shapes.get(layerId);
    if (!loading) {
      loading = fetch(DATA_ROOT + '/' + layerId + '/features.geojson')
        .then((res) => res.json())
        .then((fc: { features: RawFeature[] }) => {
          const out = new Map<number, Rings>();
          for (const f of fc.features) {
            if (f.geometry.type === 'Polygon') out.set(f.id, f.geometry.coordinates as Rings);
            else if (f.geometry.type === 'MultiPolygon')
              out.set(f.id, (f.geometry.coordinates as Rings[]).flat());
          }
          return out;
        });
      this.shapes.set(layerId, loading);
    }
    return loading;
  }

  /** A mark is always two strokes (white under dark) and a shape, never color alone. */
  private async markFor(target: FeatureFacts, kind: 'focus' | 'candidate'): Promise<Graphic[]> {
    const color = kind === 'focus' ? INK : CANDIDATE;
    const lineStyle = kind === 'focus' ? 'solid' : 'dash';
    if (layerDef(target.layerId).geometry === 'point') {
      const geometry = { type: 'point', longitude: target.point[0], latitude: target.point[1] };
      const ring = (size: number, width: number, c: number[], style = 'solid') =>
        new Graphic({
          geometry,
          symbol: {
            type: 'simple-marker',
            style: kind === 'focus' ? 'circle' : 'diamond',
            size,
            color: [0, 0, 0, 0],
            outline: { color: c, width, style },
          },
        } as never);
      return [ring(34, 9, HALO), ring(34, 4.5, color, lineStyle)];
    }
    const rings = (await this.shapesOf(target.layerId)).get(target.id);
    if (!rings) return [];
    const geometry = { type: 'polygon', rings, spatialReference: { wkid: 4326 } };
    const stroke = (width: number, c: number[], style: string, fill: number[], fillStyle: string) =>
      new Graphic({
        geometry,
        symbol: {
          type: 'simple-fill',
          style: fillStyle,
          color: fill,
          outline: { color: c, width, style },
        },
      } as never);
    return [
      stroke(8, HALO, 'solid', [0, 0, 0, 0], 'solid'),
      stroke(4, color, lineStyle, [color[0]!, color[1]!, color[2]!, 0.55], 'backward-diagonal'),
    ];
  }

  private boxGraphics(bbox: BBox, color: number[], style: string): Graphic[] {
    const [w, s, e, n] = bbox;
    const geometry = {
      type: 'polygon',
      rings: [
        [
          [w, s],
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ],
      ],
      spatialReference: { wkid: 4326 },
    };
    const stroke = (width: number, c: number[], lineStyle: string) =>
      new Graphic({
        geometry,
        symbol: {
          type: 'simple-fill',
          color: [0, 0, 0, 0],
          outline: { color: c, width, style: lineStyle },
        },
      } as never);
    return [stroke(7, HALO, 'solid'), stroke(3.5, color, style)];
  }

  setFocusLayer(layerId: string): void {
    for (const [id, layer] of this.layers) layer.opacity = id === layerId ? 1 : 0.4;
  }

  highlight(target: FeatureFacts | null): void {
    this.run(async () =>
      this.setSlot('highlight', target ? await this.markFor(target, 'focus') : []),
    );
  }

  candidate(target: FeatureFacts | null): void {
    this.run(async () =>
      this.setSlot('candidate', target ? await this.markFor(target, 'candidate') : []),
    );
  }

  outline(bbox: BBox | null): void {
    this.run(() => this.setSlot('outline', bbox ? this.boxGraphics(bbox, INK, 'solid') : []));
  }

  region(bbox: BBox | null): void {
    this.run(async (view) => {
      const sdk = view as MapView & { focusRegionVisible?: boolean; focusRegion?: DOMRect | null };
      if (!bbox) {
        if (this.sdkRegion) sdk.focusRegionVisible = false;
        this.setSlot('region', []);
        return;
      }
      const extent = this.extentOf([bbox]);
      if (this.sdkRegion) {
        // The SDK keeps its focus region in the middle of the view, so the view is moved and
        // scaled until that rectangle covers the mode's region.
        sdk.focusRegionVisible = true;
        const rect = sdk.focusRegion;
        if (rect && rect.width > 0 && rect.height > 0) {
          // Grow the box by the view-to-rectangle ratio on each axis, so the result has the
          // view's own shape and the rectangle lands exactly on the region.
          const cx = (bbox[0] + bbox[2]) / 2;
          const cy = (bbox[1] + bbox[3]) / 2;
          const halfW = ((bbox[2] - bbox[0]) / 2) * (view.width / rect.width);
          const halfH = ((bbox[3] - bbox[1]) / 2) * (view.height / rect.height);
          const target = new Extent({
            xmin: cx - halfW,
            ymin: cy - halfH,
            xmax: cx + halfW,
            ymax: cy + halfH,
            spatialReference: { wkid: 4326 },
          });
          await this.goTo(view, target);
          this.setSlot('region', []);
          return;
        }
      }
      // No SDK focus region: draw the square ourselves and center the view on it.
      this.setSlot('region', this.boxGraphics(bbox, INK, 'solid'));
      await this.goTo(view, extent.clone().expand(2.5));
    });
  }

  fit(boxes: BBox[]): void {
    if (boxes.length === 0) return;
    this.run((view) => this.goTo(view, this.extentOf(boxes).expand(1.25)));
  }

  zoom(dir: 'in' | 'out'): void {
    this.run((view) => this.goTo(view, { scale: dir === 'in' ? view.scale / 2 : view.scale * 2 }));
  }

  pan(direction: Direction8, meters: number): void {
    this.run((view) => {
      const [east, north] = UNIT[direction];
      const center = view.center?.clone();
      if (!center) return;
      const lat = center.latitude ?? 37.5;
      const lon = center.longitude ?? -122.3;
      center.latitude = lat + (north * meters) / 111320;
      center.longitude = lon + (east * meters) / (111320 * Math.cos((lat * Math.PI) / 180));
      return this.goTo(view, { center });
    });
  }

  clear(): void {
    this.run((view) => {
      for (const slot of Object.keys(this.slots) as (keyof ArcgisSurface['slots'])[]) {
        this.setSlot(slot, []);
      }
      const sdk = view as MapView & { focusRegionVisible?: boolean };
      if (this.sdkRegion) sdk.focusRegionVisible = false;
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.element.destroy?.().catch(() => undefined);
    this.element.remove();
  }
}
