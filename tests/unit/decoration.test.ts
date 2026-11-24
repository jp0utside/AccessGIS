// @vitest-environment node
// Checks the decoration files in public/data against the rules in docs/DESIGN.md section 4.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  bearing as turfBearing,
  booleanPointInPolygon,
  distance as turfDistance,
} from '@turf/turf';
import { describe, expect, it } from 'vitest';
import {
  SCENARIOS,
  childLayersOf,
  decorationDir,
  layerDef,
  parentLayerOf,
  titleCase,
  tractName,
} from '../../src/data/catalog';
import { DIRECTIONS } from '../../src/data/types';
import type {
  ContainmentFile,
  ContextFile,
  HierarchyFile,
  IndexEntry,
  IndexFile,
  LayerMeta,
  NeighborsFile,
  OrderFile,
  SalienceFile,
} from '../../src/data/types';
import {
  bearingDeg,
  connect,
  distanceM,
  hilbertIndex,
  insidePoint,
  naturalNeighborPairs,
  nearestIn,
  pointAdjacency,
  splitSameSpot,
  trimLongPairs,
  offSectorDeg,
  sectorOf,
  widestInsidePoint,
  type PolyFeature,
} from '../../scripts/decorate-lib';
import { ringsToGeometry } from '../../scripts/esri-to-geojson';
import { DATA_DIR } from './helpers';

const read = <T>(layer: string, file: string): T =>
  JSON.parse(readFileSync(path.join(DATA_DIR, layer, file), 'utf8')) as T;

const idOf = (layer: string, label: string): number => {
  const hit = read<IndexFile>(layer, 'index.json').features.find((f) => f.label === label);
  if (!hit) throw new Error('No feature labeled ' + label + ' in ' + layer);
  return hit.id;
};

// Decoration is per scenario: every layer of every scenario is checked in its own folder.
const DECORATED = SCENARIOS.flatMap((scenario) =>
  scenario.layerIds.map((id) => [scenario.id + ' / ' + id, scenario, layerDef(id)] as const),
);

describe.each(DECORATED)('decoration of %s', (_name, scenario, def) => {
  const layerId = def.id;
  const dir = decorationDir(scenario.id, layerId);
  const meta = read<LayerMeta>(layerId, 'meta.json');
  const index = read<IndexFile>(dir, 'index.json');
  const order = read<OrderFile>(dir, 'order.json');
  const neighbors = read<NeighborsFile>(dir, 'neighbors.json');
  const containment = read<ContainmentFile>(dir, 'containment.json');
  const context = read<ContextFile>(dir, 'context.json');
  const salience = read<SalienceFile>(dir, 'salience.json');
  const hierarchy = read<HierarchyFile>(dir, 'hierarchy.json');
  const ids = index.features.map((f) => f.id);

  it('snapshot matches the documented count', () => {
    expect(meta.featureCount).toBe(def.expectedCount);
    expect(index.features.length).toBe(def.expectedCount);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every feature has a label, a point inside its box and attribution facts', () => {
    for (const f of index.features) {
      expect(f.label.trim().length).toBeGreaterThan(0);
      expect(f.point[0]).toBeGreaterThanOrEqual(f.bbox[0]);
      expect(f.point[0]).toBeLessThanOrEqual(f.bbox[2]);
      expect(f.point[1]).toBeGreaterThanOrEqual(f.bbox[1]);
      expect(f.point[1]).toBeLessThanOrEqual(f.bbox[3]);
    }
    expect(meta.attribution).toBe('County of San Mateo');
    expect(meta.sourceUrl).toBe(def.url);
    expect(meta.snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('the label point of every area is strictly inside the area, never on its border', () => {
    if (def.geometry !== 'polygon') return;
    const shapes = read<{ features: PolyFeature[] }>(layerId, 'features.geojson').features;
    const byId = new Map(shapes.map((f) => [Number(f.id), f]));
    for (const f of index.features) {
      expect(
        booleanPointInPolygon(f.point, byId.get(f.id)!, { ignoreBoundary: true }),
        f.label,
      ).toBe(true);
    }
  });

  it('every feature has an order entry and belongs to exactly one cell', () => {
    const cellIds = new Set(order.cells.map((c) => c.id));
    const seen = new Map<number, number>();
    for (const cell of order.cells) {
      expect(cell.featureIds.length).toBeGreaterThan(0);
      for (const id of cell.featureIds) seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    for (const id of ids) {
      const entry = order.features[String(id)];
      expect(entry, 'order entry for ' + id).toBeDefined();
      expect(cellIds.has(entry!.cell)).toBe(true);
      expect(seen.get(id), 'cells holding ' + id).toBe(1);
      const cell = order.cells.find((c) => c.id === entry!.cell)!;
      expect(cell.featureIds).toContain(id);
      // The feature's point lies in its cell's box.
      const p = index.features.find((f) => f.id === id)!.point;
      const eps = 1e-5;
      expect(p[0]).toBeGreaterThanOrEqual(cell.bbox[0] - eps);
      expect(p[0]).toBeLessThanOrEqual(cell.bbox[2] + eps);
      expect(p[1]).toBeGreaterThanOrEqual(cell.bbox[1] - eps);
      expect(p[1]).toBeLessThanOrEqual(cell.bbox[3] + eps);
    }
    expect([...order.order].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
  });

  it('cells are in Hilbert order and the feature order follows the cells', () => {
    const hilberts = order.cells.map((c) => c.hilbert);
    expect(hilberts).toEqual([...hilberts].sort((a, b) => a - b));
    expect(new Set(hilberts).size).toBe(hilberts.length);
    expect(order.order).toEqual(order.cells.flatMap((c) => c.featureIds));
  });

  it('reading order: cells in rows from the top, left to right; features the same way', () => {
    const seq = order.sequences.reading;
    const cell = new Map(order.cells.map((c) => [c.id, c]));
    const point = new Map(index.features.map((f) => [f.id, f.point]));
    expect([...seq.cells].sort()).toEqual(order.cells.map((c) => c.id).sort());
    for (let i = 1; i < seq.cells.length; i++) {
      const a = cell.get(seq.cells[i - 1]!)!;
      const b = cell.get(seq.cells[i]!)!;
      // Strictly lower, or in the same row and strictly to the right.
      expect(b.row < a.row || (b.row === a.row && b.col > a.col)).toBe(true);
    }
    expect(order.rowBandM).toBe(def.rowBandM);
    const bandDeg = order.rowBandM / 111_000;
    for (const id of seq.cells) {
      const rows = seq.rows[id]!;
      expect([...rows.flat()].sort()).toEqual([...cell.get(id)!.featureIds].sort());
      rows.forEach((row, r) => {
        const lats = row.map((f) => point.get(f)![1]);
        const lons = row.map((f) => point.get(f)![0]);
        // One row: all within the band of its top feature, and read from west to east.
        expect(Math.max(...lats) - Math.min(...lats)).toBeLessThanOrEqual(bandDeg * 1.01);
        expect(lons).toEqual([...lons].sort((x, y) => x - y));
        // The next row starts lower than this one's top by more than the band.
        const below = rows[r + 1];
        if (below) {
          const nextTop = Math.max(...below.map((f) => point.get(f)![1]));
          expect(Math.max(...lats) - nextTop).toBeGreaterThan(bandDeg * 0.99);
        }
      });
    }
    expect(seq.order).toEqual(seq.cells.flatMap((id) => seq.rows[id]!.flat()));
  });

  it('snake order alternates direction; every order visits each feature once with its steps', () => {
    const cell = new Map(order.cells.map((c) => [c.id, c]));
    const snake = order.sequences.snake;
    const rowsTopDown = [...new Set(order.cells.map((c) => c.row))].sort((a, b) => b - a);
    rowsTopDown.forEach((row, n) => {
      const cols = snake.cells
        .filter((id) => cell.get(id)!.row === row)
        .map((id) => cell.get(id)!.col);
      const sorted = [...cols].sort((a, b) => a - b);
      expect(cols).toEqual(n % 2 === 0 ? sorted : sorted.reverse());
    });
    expect(order.sequences.hilbert.order).toEqual(order.order);
    expect(order.sequences.hilbert.cells).toEqual(order.cells.map((c) => c.id));
    const points = new Map(index.features.map((f) => [f.id, f.point]));
    for (const seq of Object.values(order.sequences)) {
      expect([...seq.order].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
      seq.order.forEach((id, i) => {
        const nextId = seq.order[(i + 1) % seq.order.length]!;
        const hop = seq.next[String(id)]!;
        expect(hop.distanceM).toBeCloseTo(distanceM(points.get(id)!, points.get(nextId)!), 0);
        const back = seq.prev[String(nextId)]!;
        expect(back.distanceM).toBeCloseTo(hop.distanceM, 0);
        if (hop.distanceM > 1) {
          // Compared round the circle: 359.96 degrees rounds to 0.
          const off = Math.abs(hop.bearingDeg - bearingDeg(points.get(id)!, points.get(nextId)!));
          expect(Math.min(off, 360 - off)).toBeLessThan(0.11);
        }
      });
    }
  });

  it('neighbor bearings fall in their sector and match the feature points', () => {
    const points = new Map(index.features.map((f) => [f.id, f.point]));
    for (const id of ids) {
      const entry = neighbors.features[String(id)];
      expect(entry, 'neighbor entry for ' + id).toBeDefined();
      for (const direction of DIRECTIONS) {
        const link = entry!.sectors[direction];
        if (!link) continue;
        expect(link.id).not.toBe(id);
        expect(ids).toContain(link.id);
        expect(link.bearingDeg).toBeGreaterThanOrEqual(0);
        expect(link.bearingDeg).toBeLessThan(360);
        expect(offSectorDeg(link.bearingDeg, direction)).toBeLessThanOrEqual(22.5);
        expect(sectorOf(link.bearingDeg)).toBe(direction);
        // The stored distance and bearing are the ones between the two feature points.
        expect(link.distanceM).toBeCloseTo(distanceM(points.get(id)!, points.get(link.id)!), 0);
        const diff = Math.abs(link.bearingDeg - bearingDeg(points.get(id)!, points.get(link.id)!));
        expect(Math.min(diff, 360 - diff)).toBeLessThan(0.1);
      }
    }
  });

  if (def.large) {
    it('a large layer has no nearest neighbor per sector, and says so', () => {
      expect(neighbors.sectorsOmitted).toBe(true);
      for (const id of ids) expect(neighbors.features[String(id)]!.sectors).toEqual({});
    });
  } else if (def.geometry === 'point') {
    it('point neighbors are the nearest feature in the sector', () => {
      expect(neighbors.sectorsOmitted).toBeUndefined();
      const points = new Map(index.features.map((f) => [f.id, f.point]));
      for (const id of ids) {
        for (const direction of DIRECTIONS) {
          const link = neighbors.features[String(id)]!.sectors[direction];
          const inSector = ids
            .filter((other) => other !== id)
            .map((other) => ({
              other,
              d: distanceM(points.get(id)!, points.get(other)!),
              b: bearingDeg(points.get(id)!, points.get(other)!),
            }))
            .filter((x) => x.d >= 1 && sectorOf(x.b) === direction)
            .sort((a, b) => a.d - b.d);
          if (inSector.length === 0) expect(link).toBeUndefined();
          else expect(link!.distanceM).toBeCloseTo(inSector[0]!.d, 0);
        }
      }
    });
  } else {
    it('polygon borders are mutual and have a shared length', () => {
      expect(neighbors.kind).toBe('shared-border');
      for (const id of ids) {
        for (const link of neighbors.features[String(id)]!.borders ?? []) {
          expect(link.sharedBorderM).toBeGreaterThan(0);
          const back = neighbors.features[String(link.id)]!.borders!.find((b) => b.id === id);
          expect(back, link.id + ' lists ' + id + ' back').toBeDefined();
          expect(back!.sharedBorderM).toBe(link.sharedBorderM);
        }
      }
    });
  }

  it('adjacency: mutual links, clockwise from north, and every feature reachable', () => {
    const points = new Map(index.features.map((f) => [f.id, f.point]));
    for (const id of ids) {
      const links = neighbors.features[String(id)]!.adjacent;
      expect(links.length, 'links from ' + id).toBeGreaterThan(0);
      expect(links.map((l) => l.bearingDeg)).toEqual(
        [...links.map((l) => l.bearingDeg)].sort((a, b) => a - b),
      );
      expect(new Set(links.map((l) => l.id)).size).toBe(links.length);
      for (const link of links) {
        expect(link.id).not.toBe(id);
        const back = neighbors.features[String(link.id)]!.adjacent.find((l) => l.id === id);
        expect(back, link.id + ' links back to ' + id).toBeDefined();
        expect(back!.via).toBe(link.via);
        expect(link.distanceM).toBeCloseTo(distanceM(points.get(id)!, points.get(link.id)!), 0);
        if (def.geometry === 'point') {
          expect(['natural', 'bridge']).toContain(link.via);
          // Very long natural links were trimmed.
          if (link.via === 'natural') {
            expect(link.distanceM).toBeLessThanOrEqual(neighbors.trimLinksOverM! + 0.1);
          }
        } else {
          expect(['border', 'bridge']).toContain(link.via);
        }
      }
      if (def.geometry === 'polygon') {
        // Every shared border is an arrow.
        const borderIds = neighbors.features[String(id)]!.borders!.map((l) => l.id).sort();
        expect(
          links
            .filter((l) => l.via === 'border')
            .map((l) => l.id)
            .sort(),
        ).toEqual(borderIds);
      }
    }
    const reached = new Set<number>([ids[0]!]);
    const queue = [ids[0]!];
    while (queue.length) {
      for (const link of neighbors.features[String(queue.shift()!)]!.adjacent) {
        if (!reached.has(link.id)) {
          reached.add(link.id);
          queue.push(link.id);
        }
      }
    }
    expect(reached.size).toBe(ids.length);
  });

  it('containment covers every other zone layer and context names match it', () => {
    const zoneLayers = scenario.layerIds
      .map(layerDef)
      .filter((l) => l.geometry === 'polygon' && l.id !== layerId);
    const has = (id: string): boolean => scenario.layerIds.includes(id) && id !== layerId;
    for (const id of ids) {
      const hits = containment.features[String(id)];
      expect(hits).toBeDefined();
      for (const zone of zoneLayers) {
        const hit = hits![zone.id];
        expect(hit, zone.id + ' for ' + id).toBeDefined();
        if (hit!.primary !== null) expect(hit!.ids[0]).toBe(hit!.primary);
      }
      const ctx = context.features[String(id)]!;
      expect(ctx.city?.id ?? null).toBe(has('cities') ? hits!['cities']!.primary : null);
      expect(ctx.district?.id ?? null).toBe(
        has('supervisor-districts') ? hits!['supervisor-districts']!.primary : null,
      );
    }
  });

  it('hierarchy: a child belongs to the zone that holds its label point, and links are mutual', () => {
    const parentLayer = parentLayerOf(scenario, layerId);
    const childLayers = childLayersOf(scenario, layerId);
    expect(hierarchy).toMatchObject({ scenario: scenario.id, parentLayer, childLayers });
    expect(Object.keys(hierarchy.features).sort()).toEqual(ids.map(String).sort());
    for (const id of ids) {
      const entry = hierarchy.features[String(id)]!;
      // The parent is the smallest zone of the parent layer that holds the label point.
      expect(entry.parent).toBe(
        parentLayer ? containment.features[String(id)]![parentLayer]!.primary : null,
      );
      expect(Object.keys(entry.children)).toEqual(childLayers);
    }
    // Each child is listed by exactly the parent it names, and by no other.
    for (const child of childLayers) {
      const dirOfChild = decorationDir(scenario.id, child);
      const childIds = read<IndexFile>(dirOfChild, 'index.json').features.map((f) => f.id);
      const childContainment = read<ContainmentFile>(dirOfChild, 'containment.json');
      const listed = new Map<number, number>();
      for (const [parent, entry] of Object.entries(hierarchy.features)) {
        for (const id of entry.children[child]!) {
          expect(listed.has(id), child + ' ' + id + ' has two parents').toBe(false);
          listed.set(id, Number(parent));
        }
      }
      for (const id of childIds) {
        expect(listed.get(id) ?? null, child + ' ' + id).toBe(
          childContainment.features[String(id)]![layerId]!.primary,
        );
      }
    }
  });

  it('salience ranks every feature once', () => {
    expect([...salience.order].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
    salience.order.forEach((id, i) => expect(salience.ranks[String(id)]).toBe(i + 1));
  });
});

describe('hierarchy, checked against other facts', () => {
  const hierarchyOf = (layer: string) => read<HierarchyFile>(layer, 'hierarchy.json').features;
  const labels = (layer: string, list: number[]): string[] => {
    const byId = new Map(read<IndexFile>(layer, 'index.json').features.map((f) => [f.id, f.label]));
    return list.map((id) => byId.get(id)!);
  };

  it('starter: districts hold cities and zip areas; zones hold the points inside them', () => {
    const districts = hierarchyOf('supervisor-districts');
    const cities = Object.values(districts).flatMap((d) => d.children['cities']!);
    const zips = Object.values(districts).flatMap((d) => d.children['zip-areas']!);
    // Every city and every zip code area is in exactly one district.
    expect(cities).toHaveLength(55);
    expect(new Set(cities).size).toBe(55);
    expect(zips).toHaveLength(33);
    const belmont = idOf('cities', 'Belmont');
    expect(
      labels('libraries', hierarchyOf('cities')[String(belmont)]!.children['libraries']!),
    ).toEqual(['Belmont Library']);
    expect(hierarchyOf('libraries')[String(idOf('libraries', 'Belmont Library'))]!.parent).toBe(
      belmont,
    );
    // A zip code point's parent is its zip code area.
    const point = idOf('zip-points', 'Zip 94002, Belmont');
    expect(labels('zip-areas', [hierarchyOf('zip-points')[String(point)]!.parent!])).toEqual([
      'Zip 94002, Belmont',
    ]);
    // 20 Caltrain stations are outside the county, so they are in no city.
    const stations = Object.values(hierarchyOf('caltrain-stations'));
    expect(stations.filter((s) => s.parent === null)).toHaveLength(20);
  });

  it('nested: the label point rule gives every block group the tract its census id names', () => {
    const tracts = new Map(
      read<IndexFile>('census-tracts', 'index.json').features.map((f) => [f.id, f]),
    );
    const groups = read<IndexFile>('block-groups', 'index.json').features;
    const parents = hierarchyOf('block-groups');
    for (const group of groups) {
      const tract = tracts.get(parents[String(group.id)]!.parent!);
      expect(tract, group.label).toBeDefined();
      // An independent check: a block group's census id starts with its tract's.
      expect(String(group.properties.GEOID).startsWith(String(tract!.properties.GEOID))).toBe(true);
      expect(group.label.endsWith(', tract ' + tract!.label.replace('Tract ', ''))).toBe(true);
    }
    // Every tract has at least one block group, and together they hold all 499.
    const counts = Object.values(hierarchyOf('census-tracts')).map(
      (t) => t.children['block-groups']!.length,
    );
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(1);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(499);
  });

  it('tract codes are written the census way', () => {
    expect(tractName('600100')).toBe('6001');
    expect(tractName('601902')).toBe('6019.02');
    expect(tractName('013800')).toBe('138');
    expect(tractName('odd')).toBe('odd');
  });
});

describe('hand-checked containment', () => {
  const libraries = read<ContainmentFile>('libraries', 'containment.json');
  const libraryContext = read<ContextFile>('libraries', 'context.json');
  const cityId = (name: string) => idOf('cities', name);
  const cityOf = (library: string) => libraries.features[String(idOf('libraries', library))]!;

  it('the Redwood City downtown library is inside the Redwood City boundary', () => {
    const hit = cityOf('RWC Main Downtown Library');
    expect(hit['cities']!.primary).toBe(cityId('Redwood City'));
    expect(hit['zip-areas']!.primary).toBe(idOf('zip-areas', 'Zip 94063, Redwood City'));
  });

  it('other libraries are in the cities they are named for', () => {
    expect(cityOf('Belmont Library')['cities']!.primary).toBe(cityId('Belmont'));
    expect(cityOf('Half Moon Bay Library')['cities']!.primary).toBe(cityId('Half Moon Bay'));
    expect(cityOf('Foster City Library')['cities']!.primary).toBe(cityId('Foster City'));
    expect(cityOf('Belmont Library')['zip-areas']!.primary).toBe(
      idOf('zip-areas', 'Zip 94002, Belmont'),
    );
  });

  it('context names the city and a supervisor district', () => {
    const ctx = libraryContext.features[String(idOf('libraries', 'Belmont Library'))]!;
    expect(ctx.city?.name).toBe('Belmont');
    expect(ctx.district?.name).toMatch(/^District [1-5]$/);
    expect(ctx.nearestNamed).not.toBeNull();
  });

  it('a Caltrain station south of the county is in no county zone', () => {
    const index = read<IndexFile>('caltrain-stations', 'index.json');
    const south = [...index.features].sort((a, b) => a.point[1] - b.point[1])[0]!;
    const hit = read<ContainmentFile>('caltrain-stations', 'containment.json').features[
      String(south.id)
    ]!;
    expect(hit['cities']!.ids).toEqual([]);
    expect(hit['supervisor-districts']!.primary).toBeNull();
  });

  it('the Belmont zip code area overlaps the City of Belmont', () => {
    const hit = read<ContainmentFile>('zip-areas', 'containment.json').features[
      String(idOf('zip-areas', 'Zip 94002, Belmont'))
    ]!;
    expect(hit['cities']!.ids).toContain(cityId('Belmont'));
  });

  it('Belmont shares a border with San Carlos and San Mateo but not with Pacifica', () => {
    const borders = read<NeighborsFile>('cities', 'neighbors.json').features[
      String(cityId('Belmont'))
    ]!.borders!.map((b) => b.id);
    expect(borders).toContain(cityId('San Carlos'));
    expect(borders).toContain(cityId('San Mateo'));
    expect(borders).not.toContain(cityId('Pacifica'));
  });
});

describe('adjacency helpers', () => {
  const entry = (id: number, lon: number, lat: number): IndexEntry => ({
    id,
    label: 'P' + id,
    point: [lon, lat],
    bbox: [lon, lat, lon, lat],
    properties: {},
  });

  it('natural neighbors of a square with a point in the middle', () => {
    const index = [
      entry(1, -122.4, 37.4),
      entry(2, -122.3, 37.4),
      entry(3, -122.3, 37.5),
      entry(4, -122.4, 37.5),
      entry(5, -122.35, 37.45),
    ];
    const { adjacent } = pointAdjacency(index);
    // The middle point is next to all four corners; each corner to its two sides and the middle.
    expect(
      adjacent
        .get(5)!
        .map((l) => l.id)
        .sort(),
    ).toEqual([1, 2, 3, 4]);
    expect(
      adjacent
        .get(1)!
        .map((l) => l.id)
        .sort(),
    ).toEqual([2, 4, 5]);
    // Clockwise from north: from the middle, northeast comes first.
    expect(adjacent.get(5)!.map((l) => l.id)).toEqual([3, 2, 1, 4]);
  });

  it('trims very long links and then bridges so nothing is cut off', () => {
    // A tight cluster and one far point: its natural links are far longer than the rest.
    const index = [
      entry(1, -122.4, 37.4),
      entry(2, -122.39, 37.4),
      entry(3, -122.39, 37.41),
      entry(4, -122.4, 37.41),
      entry(5, -122.395, 37.405),
      entry(9, -121.0, 37.4),
    ];
    const pairs = naturalNeighborPairs(index);
    const far = pairs.filter((p) => p.a === 9 || p.b === 9);
    expect(far.length).toBeGreaterThan(1);
    const byId = new Map(index.map((f) => [f.id, f]));
    const { kept, limitM } = trimLongPairs(pairs, (p) =>
      distanceM(byId.get(p.a)!.point, byId.get(p.b)!.point),
    );
    expect(kept.some((p) => p.a === 9 || p.b === 9)).toBe(false);
    expect(limitM).toBeGreaterThan(0);
    const { adjacent } = pointAdjacency(index);
    // One bridge, to the nearest point of the cluster, and it is mutual.
    expect(adjacent.get(9)!).toHaveLength(1);
    expect(adjacent.get(9)![0]).toMatchObject({ via: 'bridge' });
    const other = adjacent.get(9)![0]!.id;
    expect([2, 3]).toContain(other);
    expect(adjacent.get(other)!.find((l) => l.id === 9)).toMatchObject({ via: 'bridge' });
  });

  it('connect joins several groups and handles two points or points at one spot', () => {
    const index = [entry(1, 0, 0), entry(2, 0.01, 0), entry(3, 1, 0), entry(4, 1.01, 0)];
    const pairs = connect(index, [
      [1, 2, 'natural'],
      [3, 4, 'natural'],
    ]);
    expect(pairs).toHaveLength(3);
    expect(pairs[2]).toEqual([2, 3, 'bridge']);
    const two = pointAdjacency([entry(1, 0, 0), entry(2, 0.01, 0)]);
    expect(two.adjacent.get(1)!.map((l) => l.id)).toEqual([2]);
    const same = pointAdjacency([entry(1, 0, 0), entry(2, 0, 0), entry(3, 0.01, 0)]);
    for (const id of [1, 2, 3]) expect(same.adjacent.get(id)!.length).toBeGreaterThan(0);
  });
});

describe('building a large layer', () => {
  const wells = read<IndexFile>('wells', 'index.json');
  const meta = read<LayerMeta>('wells', 'meta.json');

  it('the wells snapshot took more than one request and has every well', () => {
    expect(layerDef('wells').large).toBe(true);
    expect(meta.maxRecordCount).toBe(2000);
    expect(meta.featureCount).toBe(5673);
    expect(meta.serviceCount).toBe(5673);
    // 5,673 features at 2,000 a request.
    expect(meta.pages).toBe(3);
    expect(new Set(wells.features.map((f) => f.id)).size).toBe(5673);
  });

  it('fields that were left out are in no file: no parcel numbers, names or comments', () => {
    const omitted = layerDef('wells').omitFields!;
    expect(omitted).toContain('APN');
    expect(omitted).toContain('Name');
    expect(meta.omittedFields).toEqual(omitted);
    expect(meta.fields.map((f) => f.name)).toEqual(['OBJECTID', 'Diameter', 'DTW', 'TD', 'Type']);
    const allowed = new Set(['OBJECTID', 'Diameter', 'DTW', 'TD', 'Type']);
    for (const f of wells.features) {
      for (const key of Object.keys(f.properties)) expect(allowed.has(key), key).toBe(true);
      expect(f.label).toBe('Well ' + f.id);
    }
    const raw = readFileSync(path.join(DATA_DIR, 'wells', 'features.geojson'), 'utf8');
    for (const name of omitted) expect(raw.includes('"' + name + '"'), name).toBe(false);
  });

  it('distance and bearing are exactly the numbers Turf gives', () => {
    // The formulas are written out for speed; they must not drift from Turf by one digit.
    const sample = wells.features.filter((_f, i) => i % 97 === 0).map((f) => f.point);
    sample.push([-122.5, 37.1], [-121.5, 37.8], [0, 0], [179.9, -45], [-179.9, 45]);
    for (const a of sample) {
      for (const b of sample) {
        expect(distanceM(a, b)).toBe(turfDistance(a, b, { units: 'meters' }));
        expect(bearingDeg(a, b)).toBe((turfBearing(a, b) + 360) % 360);
      }
    }
  });

  it('nearestIn keeps the nearest few, nearest first, ties to the lower id', () => {
    const sample = wells.features.slice(0, 400);
    const got = nearestIn(sample, sample, true);
    for (const f of sample.slice(0, 60)) {
      const want = sample
        .filter((o) => o.id !== f.id)
        .map((o) => ({ id: o.id, d: distanceM(f.point, o.point) }))
        .sort((x, y) => x.d - y.d || x.id - y.id)
        .slice(0, 3)
        .map((x) => x.id);
      expect(got[String(f.id)]!.map((l) => l.id)).toEqual(want);
    }
    expect(
      nearestIn(sample.slice(0, 2), sample.slice(0, 2), true)[String(sample[0]!.id)],
    ).toHaveLength(1);
  });

  it('wells at the same spot are bridged to the first well there, and everything is reachable', () => {
    const { unique, twins } = splitSameSpot(wells.features);
    // 265 wells are within a meter of an earlier one.
    expect(twins).toHaveLength(265);
    expect(unique.length + twins.length).toBe(5673);
    const neighbors = read<NeighborsFile>('wells', 'neighbors.json');
    for (const { a, b } of twins.slice(0, 50)) {
      const link = neighbors.features[String(b)]!.adjacent.find((l) => l.id === a);
      expect(link, b + ' is linked to ' + a).toMatchObject({ via: 'bridge' });
      expect(link!.distanceM).toBeLessThanOrEqual(1);
    }
    const seen = new Set<number>([wells.features[0]!.id]);
    const queue = [wells.features[0]!.id];
    while (queue.length) {
      for (const link of neighbors.features[String(queue.pop())]!.adjacent) {
        if (!seen.has(link.id)) {
          seen.add(link.id);
          queue.push(link.id);
        }
      }
    }
    expect(seen.size).toBe(5673);
  });

  it('no decoration file of the scenario is over 3 MB', () => {
    for (const layerId of ['wells', 'cities', 'supervisor-districts']) {
      const dir = decorationDir('wells', layerId);
      for (const name of [
        'index.json',
        'neighbors.json',
        'order.json',
        'containment.json',
        'context.json',
        'salience.json',
        'around.json',
        'hierarchy.json',
      ]) {
        const bytes = statSync(path.join(DATA_DIR, dir, name)).size;
        expect(bytes, dir + '/' + name).toBeLessThan(3 * 1024 * 1024);
      }
    }
  });
});

describe('adjacency with points at one spot', () => {
  const at = (id: number, x: number, y: number): IndexEntry => ({
    id,
    label: 'P' + id,
    point: [x, y],
    bbox: [x, y, x, y],
    properties: {},
  });

  it('candidates join groups before the search over all pairs has to', () => {
    const points = [at(1, 0, 0), at(2, 0.001, 0), at(3, 0.5, 0), at(4, 0.501, 0), at(5, 0.5, 0)];
    // Two groups and a point at the same spot as point 3.
    const pairs = connect(
      points,
      [
        [1, 2, 'natural'],
        [3, 4, 'natural'],
      ],
      [
        { a: 3, b: 5 },
        { a: 2, b: 3 },
        { a: 1, b: 4 },
      ],
    );
    expect(pairs.filter((p) => p[2] === 'bridge')).toEqual([
      [3, 5, 'bridge'],
      [2, 3, 'bridge'],
    ]);
    // Without candidates the search over all pairs gives a connected result too.
    const searched = connect(points, [
      [1, 2, 'natural'],
      [3, 4, 'natural'],
    ]);
    expect(searched.filter((p) => p[2] === 'bridge')).toHaveLength(2);
  });

  it('pointAdjacency links a point at the same spot at distance 0', () => {
    const points = [at(1, 0, 0), at(2, 0.01, 0), at(3, 0, 0.01), at(4, 0.01, 0.01), at(5, 0, 0)];
    const { adjacent } = pointAdjacency(points);
    expect(adjacent.get(5)).toEqual([{ id: 1, distanceM: 0, bearingDeg: 0, via: 'bridge' }]);
    expect(adjacent.get(1)!.some((l) => l.id === 5 && l.via === 'bridge')).toBe(true);
    expect(splitSameSpot(points).twins).toEqual([{ a: 1, b: 5 }]);
  });
});

describe('label points', () => {
  const polygon = (rings: number[][][]): PolyFeature => ({
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: rings },
  });
  // A U shape: its center of mass is in the gap between the two arms.
  const u = polygon([
    [
      [0, 0],
      [9, 0],
      [9, 9],
      [6, 9],
      [6, 3],
      [3, 3],
      [3, 9],
      [0, 9],
      [0, 0],
    ],
  ]);

  it('a point is its own label point; a convex area uses its center of mass', () => {
    expect(
      insidePoint({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [1.5, 2.5] },
      }),
    ).toEqual([1.5, 2.5]);
    const square = polygon([
      [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
        [0, 0],
      ],
    ]);
    expect(insidePoint(square)).toEqual([2, 2]);
  });

  it('an area whose center of mass is outside it gets a point well inside, not on the border', () => {
    const point = insidePoint(u);
    expect(booleanPointInPolygon(point, u, { ignoreBoundary: true })).toBe(true);
    // The middle of the widest stretch: the base of the U, which is 9 wide.
    expect(point[0]).toBeCloseTo(4.5, 6);
    expect(point[1]).toBeLessThan(3);
  });

  it('holes are respected, and the largest part of a multi-part area is used', () => {
    const ring = polygon([
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [
        [1, 1],
        [1, 9],
        [9, 9],
        [9, 1],
        [1, 1],
      ],
    ]);
    const inRing = widestInsidePoint(ring)!;
    expect(booleanPointInPolygon(inRing, ring, { ignoreBoundary: true })).toBe(true);
    const parts: PolyFeature = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              [0, 0],
            ],
          ],
          u.geometry.coordinates as number[][][],
        ],
      },
    };
    expect(widestInsidePoint(parts)![0]).toBeCloseTo(4.5, 6);
    expect(widestInsidePoint(polygon([[]]))).toBeNull();
  });
});

describe('decoration helpers', () => {
  it('sectorOf puts bearings in 45 degree sectors centered on the compass points', () => {
    expect(sectorOf(0)).toBe('N');
    expect(sectorOf(22.4)).toBe('N');
    expect(sectorOf(22.6)).toBe('NE');
    expect(sectorOf(90)).toBe('E');
    expect(sectorOf(337.6)).toBe('N');
    expect(sectorOf(315)).toBe('NW');
    expect(sectorOf(-90)).toBe('W');
  });

  it('hilbertIndex visits every cell of a grid once, moving one cell at a time', () => {
    const order = 3;
    const side = 2 ** order;
    const byIndex = new Map<number, [number, number]>();
    for (let x = 0; x < side; x++)
      for (let y = 0; y < side; y++) byIndex.set(hilbertIndex(order, x, y), [x, y]);
    expect(byIndex.size).toBe(side * side);
    for (let d = 1; d < side * side; d++) {
      const [ax, ay] = byIndex.get(d - 1)!;
      const [bx, by] = byIndex.get(d)!;
      expect(Math.abs(ax - bx) + Math.abs(ay - by)).toBe(1);
    }
  });

  it('titleCase tidies the county city names', () => {
    expect(titleCase('SAN BRUNO MTN PARK ')).toBe('San Bruno Mtn Park');
    expect(titleCase('HARBOR/INDUSTRIAL')).toBe('Harbor/Industrial');
  });

  it('the Esri JSON fallback turns clockwise rings into GeoJSON polygons with holes', () => {
    const outer = [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
      [0, 0],
    ];
    const hole = [
      [2, 2],
      [4, 2],
      [4, 4],
      [2, 4],
      [2, 2],
    ];
    const geometry = ringsToGeometry([outer, hole]);
    expect(geometry.type).toBe('Polygon');
    expect((geometry.coordinates as number[][][]).length).toBe(2);
  });
});
