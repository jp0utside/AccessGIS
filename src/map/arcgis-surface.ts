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
import Point from '@arcgis/core/geometry/Point';
import SpatialReference from '@arcgis/core/geometry/SpatialReference';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import type MapView from '@arcgis/core/views/MapView';
import type { FeatureFacts } from '../commands/types';
import { layerDef } from '../data/catalog';
import { BASEMAP_STYLE, withoutKey } from '../site/basemap-key';
import { DATA_ROOT } from '../site/paths';
import type { BBox, Direction8, ScenarioData } from '../data/types';
import { hexToRgb, readFocusStyle, type FocusStyle } from '../a11y/focus-style';
import {
  planMove,
  type ArrowSpec,
  type MapSurface,
  type MotionOptions,
  type MoveKind,
  type Travel,
} from './surface';

// Layers are drawn in ink only (docs/UI.md, map styling). They differ by marker shape and by
// line style, never by color. Diamonds are kept for neighbors on offer in the arrow picker.
const LAYER_STYLE: Record<string, { marker?: string; line?: string }> = {
  libraries: { marker: 'circle' },
  'caltrain-stations': { marker: 'square' },
  'zip-points': { marker: 'triangle' },
  'zip-areas': { line: 'short-dot' },
  cities: { line: 'dash' },
  'supervisor-districts': { line: 'long-dash-dot' },
  'census-tracts': { line: 'dash' },
  'block-groups': { line: 'short-dot' },
  wells: { marker: 'circle' },
};

/** What the last highlight looked like, published on the map container for tests and review. */
export interface MarkSpec {
  kind: 'point' | 'area';
  /** resting: the focused feature while the yellow cursor is on an arrow's target. */
  role: 'focus' | 'candidate' | 'resting';
  /** Yellow part: color and width in px. */
  halo: string;
  haloPx: number;
  /** Near-black part: color and width in px. */
  ring: string;
  ringPx: number;
  shape: 'ring' | 'diamond' | 'hatched-outline' | 'outline';
}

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
  /**
   * The visitor's ArcGIS basemap key, already accepted by the basemap service. Without one the
   * map shows the county layers and no basemap.
   */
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
  /** Arrows are drawn under the marks, so rings and labels stay whole. */
  private readonly lines = new GraphicsLayer({ listMode: 'hide' });
  private readonly marks = new GraphicsLayer({ listMode: 'hide' });
  private readonly current: { highlight: FeatureFacts | null; candidate: FeatureFacts | null } = {
    highlight: null,
    candidate: null,
  };
  private markSeq = 0;
  private readonly shapes = new Map<string, Promise<Map<number, Rings>>>();
  private readonly slots: Record<
    'highlight' | 'candidate' | 'outline' | 'region' | 'arrows',
    Graphic[]
  > = {
    highlight: [],
    candidate: [],
    outline: [],
    region: [],
    arrows: [],
  };
  private motion: MotionOptions = { animate: true, jumpShare: 0.5 };
  /** Goes up with every change of view, so a slow move never overrides a newer one. */
  private moves = 0;
  private destroyed = false;
  private readonly apiKey: string | null;
  /** Colors and widths from the style sheet, so map marks match the page focus styles. */
  private style: FocusStyle = readFocusStyle();
  /** True when the SDK draws the focus region itself. */
  private sdkRegion = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly scenario: ScenarioData,
    options: ArcgisSurfaceOptions = {},
  ) {
    this.apiKey = options.apiKey ?? null;
    if (this.apiKey) esriConfig.apiKey = this.apiKey;

    // Zones are drawn first so points sit on top.
    const drawOrder = [...scenario.layerIds].sort(
      (a, b) => Number(layerDef(a).geometry === 'point') - Number(layerDef(b).geometry === 'point'),
    );
    for (const id of drawOrder) {
      const def = layerDef(id);
      const style = LAYER_STYLE[id] ?? { marker: 'circle', line: 'dash' };
      const ink = this.style.ink;
      const symbol =
        def.geometry === 'point'
          ? {
              type: 'simple-marker',
              style: style.marker ?? 'circle',
              size: '13px',
              color: this.style.paper,
              outline: { color: ink, width: '2px' },
            }
          : {
              type: 'simple-fill',
              color: [0, 0, 0, 0],
              outline: { color: ink, width: '1.25px', style: style.line ?? 'dash' },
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
      ...(this.apiKey ? { basemap: BASEMAP_STYLE } : {}),
      layers: [...this.layers.values(), this.lines, this.marks],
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
    // The error text may quote a request address, so the key is taken out of it.
    this.ready.catch((error) =>
      console.warn('The map did not load. ' + withoutKey(error, this.apiKey)),
    );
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

  private animated(): boolean {
    return this.motion.animate && !reducedMotion();
  }

  private goTo(view: MapView, target: unknown, duration = 250): Promise<unknown> {
    return view
      .goTo(target as never, this.animated() ? { duration } : { animate: false })
      .catch(() => undefined);
  }

  /** Distance on screen between two places, in px, or null when the view cannot say. */
  private screenDistance(view: MapView, travel: Travel): number | null {
    const at = (p: [number, number]) =>
      view.toScreen(new Point({ longitude: p[0], latitude: p[1] }));
    const a = at(travel.from);
    const b = at(travel.to);
    if (!a || !b) return null;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    return Number.isFinite(d) ? d : null;
  }

  private setSlot(slot: keyof ArcgisSurface['slots'], graphics: Graphic[]): void {
    const layer = slot === 'arrows' ? this.lines : this.marks;
    layer.removeMany(this.slots[slot]);
    this.slots[slot] = graphics;
    layer.addMany(graphics);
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

  private publish(slot: 'highlight' | 'candidate', spec: MarkSpec | null): void {
    const name = slot === 'highlight' ? 'focusMark' : 'candidateMark';
    if (spec) this.container.dataset[name] = JSON.stringify(spec);
    else delete this.container.dataset[name];
  }

  /**
   * A mark follows the focus standard (docs/UI.md): yellow and near-black together, plus a
   * shape, never color alone. S4 for points: a near-black ring inside a yellow halo. S5 for
   * areas: a wide yellow band under a near-black outline. The Milestone 1 shape cues stay:
   * a ring for the focus, a diamond for a point on offer, hatching for a focused area.
   */
  private async markFor(
    target: FeatureFacts,
    role: MarkSpec['role'],
  ): Promise<{ graphics: Graphic[]; spec: MarkSpec | null }> {
    const st = (this.style = readFocusStyle());
    if (layerDef(target.layerId).geometry === 'point') {
      const geometry = { type: 'point', longitude: target.point[0], latitude: target.point[1] };
      const shape = role === 'candidate' ? 'diamond' : 'circle';
      const marker = (size: number, fill: string | number[], line: string | null, width = 0) =>
        new Graphic({
          geometry,
          symbol: {
            type: 'simple-marker',
            style: shape,
            size: size + 'px',
            color: fill,
            outline: line ? { color: line, width: width + 'px' } : null,
          },
        } as never);
      // The ring sits just outside the layer's own marker; the halo sits outside the ring.
      const ringSize = 30;
      const haloSize = ringSize + st.ringPx + st.haloPx;
      if (role === 'resting') {
        // No yellow: the cursor is elsewhere. Solid ink with a thin ink ring on a paper line.
        return {
          graphics: [
            marker(ringSize, [0, 0, 0, 0], st.paper, 5),
            marker(ringSize, [0, 0, 0, 0], st.ink, 2),
            marker(14, st.ink, st.paper, 1.5),
          ],
          spec: {
            kind: 'point',
            role,
            halo: '',
            haloPx: 0,
            ring: st.ink,
            ringPx: 2,
            shape: 'ring',
          },
        };
      }
      const graphics = [
        marker(haloSize, [0, 0, 0, 0], st.focus, st.haloPx),
        marker(ringSize, [0, 0, 0, 0], st.text, st.ringPx),
      ];
      // The focused feature is also filled with solid ink.
      if (role === 'focus') graphics.push(marker(14, st.ink, st.paper, 1.5));
      return {
        graphics,
        spec: {
          kind: 'point',
          role,
          halo: st.focus,
          haloPx: st.haloPx,
          ring: st.text,
          ringPx: st.ringPx,
          shape: role === 'focus' ? 'ring' : 'diamond',
        },
      };
    }
    const rings = (await this.shapesOf(target.layerId)).get(target.id);
    if (!rings) return { graphics: [], spec: null };
    const geometry = { type: 'polygon', rings, spatialReference: { wkid: 4326 } };
    const stroke = (width: number, c: string, fill: number[], fillStyle: string) =>
      new Graphic({
        geometry,
        symbol: {
          type: 'simple-fill',
          style: fillStyle,
          color: fill,
          outline: { color: c, width: width + 'px', style: 'solid' },
        },
      } as never);
    const [r, g, b] = hexToRgb(st.text);
    if (role === 'resting') {
      const [ir, ig, ib] = hexToRgb(st.ink);
      return {
        graphics: [
          stroke(st.outlinePx + 3, st.paper, [0, 0, 0, 0], 'solid'),
          stroke(st.outlinePx, st.ink, [ir, ig, ib, 0.5], 'backward-diagonal'),
        ],
        spec: {
          kind: 'area',
          role,
          halo: '',
          haloPx: 0,
          ring: st.ink,
          ringPx: st.outlinePx,
          shape: 'hatched-outline',
        },
      };
    }
    return {
      graphics: [
        stroke(st.bandPx, st.focus, [0, 0, 0, 0], 'solid'),
        role === 'focus'
          ? stroke(st.outlinePx, st.text, [r, g, b, 0.5], 'backward-diagonal')
          : stroke(st.outlinePx, st.text, [0, 0, 0, 0], 'solid'),
      ],
      spec: {
        kind: 'area',
        role,
        halo: st.focus,
        haloPx: st.bandPx,
        ring: st.text,
        ringPx: st.outlinePx,
        shape: role === 'focus' ? 'hatched-outline' : 'outline',
      },
    };
  }

  /** A grid cell or the search region: an ink box on a paper line, not a focus mark. */
  private boxGraphics(bbox: BBox, cursor = false): Graphic[] {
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
    const stroke = (width: number, c: string) =>
      new Graphic({
        geometry,
        symbol: {
          type: 'simple-fill',
          color: [0, 0, 0, 0],
          outline: { color: c, width: width + 'px', style: 'solid' },
        },
      } as never);
    if (cursor) {
      // S5: a wide yellow band under a near-black outline.
      const st = (this.style = readFocusStyle());
      return [stroke(st.bandPx, st.focus), stroke(st.outlinePx, st.text)];
    }
    return [stroke(6, this.style.paper), stroke(2.5, this.style.ink)];
  }

  setFocusLayer(layerId: string): void {
    for (const [id, layer] of this.layers) layer.opacity = id === layerId ? 1 : 0.4;
  }

  /**
   * Draw the focus and the feature on offer together. Yellow marks one thing at a time: while
   * a feature is on offer the cursor is there, and the focused feature rests in ink.
   */
  private redrawMarks(): void {
    this.run(async () => {
      const seq = ++this.markSeq;
      const { highlight, candidate } = this.current;
      const none = { graphics: [], spec: null };
      const focus = highlight
        ? await this.markFor(highlight, candidate ? 'resting' : 'focus')
        : none;
      const offer = candidate ? await this.markFor(candidate, 'candidate') : none;
      if (seq !== this.markSeq) return;
      this.setSlot('highlight', focus.graphics);
      this.publish('highlight', focus.spec);
      this.setSlot('candidate', offer.graphics);
      this.publish('candidate', offer.spec);
    });
  }

  highlight(target: FeatureFacts | null): void {
    this.current.highlight = target;
    this.redrawMarks();
  }

  candidate(target: FeatureFacts | null): void {
    this.current.candidate = target;
    this.redrawMarks();
  }

  outline(bbox: BBox | null, cursor = false): void {
    this.run(() => {
      this.setSlot('outline', bbox ? this.boxGraphics(bbox, cursor) : []);
      if (bbox) this.container.dataset.outline = cursor ? 'cursor' : 'plain';
      else delete this.container.dataset.outline;
    });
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
      this.setSlot('region', this.boxGraphics(bbox));
      await this.goTo(view, extent.clone().expand(2.5));
    });
  }

  /**
   * Arrows from the focused feature to its neighbors (docs/UI.md, map styling): 2 px ink; the
   * arrow on offer is 5 px with an arrowhead, and its target is named in a yellow box with a
   * near-black border. Each line lies on a paper line so it shows on any basemap.
   */
  arrows(arrows: ArrowSpec[] | null): void {
    this.run((view) => {
      const st = (this.style = readFocusStyle());
      const graphics: Graphic[] = [];
      // The name sits above its target, or below it when the target is near the top edge.
      const labelOffset = (a: ArrowSpec): string => {
        const at = view.toScreen(new Point({ longitude: a.to[0], latitude: a.to[1] }));
        return at && at.y < 70 ? '-44px' : '34px';
      };
      const line = (a: ArrowSpec, width: number, color: string, head: boolean) =>
        new Graphic({
          geometry: {
            type: 'polyline',
            paths: [[a.from, a.to]],
            spatialReference: { wkid: 4326 },
          },
          symbol: {
            type: 'simple-line',
            color,
            width: width + 'px',
            cap: 'round',
            ...(head ? { marker: { style: 'arrow', placement: 'end', color } } : {}),
          },
        } as never);
      const at = (a: ArrowSpec) => ({ type: 'point', longitude: a.to[0], latitude: a.to[1] });
      const list = arrows ?? [];
      // Thin arrows first, so the arrow on offer is drawn over them.
      for (const a of list.filter((x) => !x.active)) {
        graphics.push(line(a, 5, st.paper, false), line(a, 2, st.ink, false));
      }
      for (const a of list.filter((x) => !x.active)) {
        // A neighbor on offer later: a white diamond.
        graphics.push(
          new Graphic({
            geometry: at(a),
            symbol: {
              type: 'simple-marker',
              style: 'diamond',
              size: '15px',
              color: st.paper,
              outline: { color: st.ink, width: '2px' },
            },
          } as never),
        );
      }
      for (const a of list.filter((x) => x.active)) {
        graphics.push(
          line(a, 9, st.paper, false),
          line(a, 5, st.ink, true),
          new Graphic({
            geometry: at(a),
            symbol: {
              type: 'text',
              text: a.label,
              color: st.text,
              backgroundColor: st.focus,
              borderLineColor: st.text,
              borderLineSize: 1.5,
              yoffset: labelOffset(a),
              font: { size: '14px', weight: 'bold', family: 'sans-serif' },
            },
          } as never),
        );
      }
      this.setSlot('arrows', graphics);
      this.container.dataset.arrows = String(list.length);
    });
  }

  setMotion(options: MotionOptions): void {
    this.motion = options;
  }

  fit(boxes: BBox[], travel?: Travel): void {
    if (boxes.length === 0) return;
    this.run(async (view) => {
      const move = ++this.moves;
      const target = this.extentOf(boxes).expand(1.25);
      const kind: MoveKind = planMove({
        distancePx: travel ? this.screenDistance(view, travel) : null,
        viewWidthPx: view.width,
        jumpShare: this.motion.jumpShare,
        animate: this.animated(),
      });
      const distancePx = travel ? this.screenDistance(view, travel) : null;
      this.container.dataset.lastMove = kind;
      this.container.dataset.lastMovePx = distancePx === null ? '' : String(Math.round(distancePx));
      if (kind === 'travel' && travel) {
        // Zoom out until both ends of the move are in view, then go in on the new place.
        const both = this.extentOf([
          [travel.from[0], travel.from[1], travel.from[0], travel.from[1]],
          [travel.to[0], travel.to[1], travel.to[0], travel.to[1]],
        ]).union(target);
        await this.goTo(view, both.expand(1.15), 450);
        if (move !== this.moves || this.destroyed) return;
        await this.goTo(view, target, 450);
        return;
      }
      await this.goTo(view, target);
    });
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
    // What is marked is forgotten at once, so a mark asked for right after is not lost.
    this.current.highlight = null;
    this.current.candidate = null;
    this.markSeq++;
    this.run((view) => {
      for (const slot of ['outline', 'region', 'arrows'] as const) this.setSlot(slot, []);
      delete this.container.dataset.arrows;
      delete this.container.dataset.outline;
      const sdk = view as MapView & { focusRegionVisible?: boolean };
      if (this.sdkRegion) sdk.focusRegionVisible = false;
    });
    this.redrawMarks();
  }

  /** The visitor removed the key: take the basemap off and forget the key. */
  dropBasemap(): void {
    esriConfig.apiKey = undefined as never;
    this.run((view) => {
      if (view.map) view.map.basemap = null as never;
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.element.destroy?.().catch(() => undefined);
    this.element.remove();
  }
}
