// @vitest-environment node
// Checks the decoration files in public/data against the rules in docs/DESIGN.md section 4.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAYERS, titleCase } from '../../src/data/catalog';
import { DIRECTIONS } from '../../src/data/types';
import type {
  ContainmentFile,
  ContextFile,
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
  naturalNeighborPairs,
  pointAdjacency,
  trimLongPairs,
  offSectorDeg,
  sectorOf,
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

describe.each(LAYERS.map((l) => [l.id, l] as const))('decoration of %s', (layerId, def) => {
  const meta = read<LayerMeta>(layerId, 'meta.json');
  const index = read<IndexFile>(layerId, 'index.json');
  const order = read<OrderFile>(layerId, 'order.json');
  const neighbors = read<NeighborsFile>(layerId, 'neighbors.json');
  const containment = read<ContainmentFile>(layerId, 'containment.json');
  const context = read<ContextFile>(layerId, 'context.json');
  const salience = read<SalienceFile>(layerId, 'salience.json');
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
          expect(
            Math.abs(hop.bearingDeg - bearingDeg(points.get(id)!, points.get(nextId)!)),
          ).toBeLessThan(0.11);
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

  if (def.geometry === 'point') {
    it('point neighbors are the nearest feature in the sector', () => {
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
    const zoneLayers = LAYERS.filter((l) => l.geometry === 'polygon' && l.id !== layerId);
    for (const id of ids) {
      const hits = containment.features[String(id)];
      expect(hits).toBeDefined();
      for (const zone of zoneLayers) {
        const hit = hits![zone.id];
        expect(hit, zone.id + ' for ' + id).toBeDefined();
        if (hit!.primary !== null) expect(hit!.ids[0]).toBe(hit!.primary);
      }
      const ctx = context.features[String(id)]!;
      if (layerId !== 'cities') expect(ctx.city?.id ?? null).toBe(hits!['cities']!.primary);
      if (layerId !== 'supervisor-districts')
        expect(ctx.district?.id ?? null).toBe(hits!['supervisor-districts']!.primary);
    }
  });

  it('salience ranks every feature once', () => {
    expect([...salience.order].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
    salience.order.forEach((id, i) => expect(salience.ranks[String(id)]).toBe(i + 1));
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
