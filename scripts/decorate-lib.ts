// Pure functions for layer decoration (docs/DESIGN.md section 4).
// All distances are in meters; bearings are degrees clockwise from true north.
// Distances and bearings use Turf's great-circle (spherical) formulas.

import {
  area as turfArea,
  booleanPointInPolygon,
  centerOfMass,
  featureCollection,
  point as turfPoint,
  pointOnFeature,
  tin,
} from '@turf/turf';
import type { Feature, MultiPolygon, Point, Polygon, Position } from 'geojson';
import {
  DIRECTIONS,
  type AdjacentLink,
  type BBox,
  type CellEntry,
  type ContainmentFile,
  type ContextEntry,
  type Direction8,
  type FeatureId,
  type HierarchyEntry,
  type Hop,
  type IndexEntry,
  type LonLat,
  type NeighborEntry,
  type NeighborLink,
  type OrderFile,
  type OrderSequence,
  type SalienceFile,
  type ZoneHit,
} from '../src/data/types';
import { NO_VALUE, nearRadiiM, type LayerDef } from '../src/data/catalog';
import type { FiltersFile, NearEntry } from '../src/data/types';

export type AnyFeature = Feature<Point | Polygon | MultiPolygon, Record<string, unknown>>;
export type PolyFeature = Feature<Polygon | MultiPolygon, Record<string, unknown>>;

const round = (n: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};
const roundM = (m: number): number => round(m, 1);
/** One decimal place, without letting the rounding push a bearing into the next sector. */
const roundDeg = (d: number): number => {
  const rounded = round(d, 1) % 360;
  if (sectorOf(rounded) === sectorOf(d)) return rounded;
  const down = Math.floor(d * 10) / 10;
  return sectorOf(down) === sectorOf(d) ? down : Math.ceil(d * 10) / 10;
};
const roundCoord = (c: number): number => round(c, 6);

// Distance and bearing are Turf's formulas (haversine on a sphere of radius 6,371,008.8 m, and
// the initial great-circle bearing), written out here step for step. Turf's own functions wrap
// every call in checks and objects, which is too slow for the tens of millions of pairs a
// large layer needs. A test checks that these give exactly the numbers Turf gives.
const EARTH_RADIUS_M = 6371008.8;
const toRadians = (degrees: number): number => ((degrees % 360) * Math.PI) / 180;

export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = toRadians(b[1] - a[1]);
  const dLon = toRadians(b[0] - a[0]);
  const lat1 = toRadians(a[1]);
  const lat2 = toRadians(b[1]);
  const h =
    Math.pow(Math.sin(dLat / 2), 2) +
    Math.pow(Math.sin(dLon / 2), 2) * Math.cos(lat1) * Math.cos(lat2);
  return 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)) * EARTH_RADIUS_M;
}

/** Initial great-circle bearing from a to b, 0 to 360. */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const lon1 = toRadians(a[0]);
  const lon2 = toRadians(b[0]);
  const lat1 = toRadians(a[1]);
  const lat2 = toRadians(b[1]);
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  const degrees = ((Math.atan2(y, x) % (2 * Math.PI)) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/** The 45 degree sector a bearing falls in. North covers 337.5 to 22.5. */
export function sectorOf(bearing: number): Direction8 {
  return DIRECTIONS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]!;
}

/** Smallest angle between a bearing and the middle of a sector. */
export function offSectorDeg(bearing: number, sector: Direction8): number {
  const mid = DIRECTIONS.indexOf(sector) * 45;
  const diff = Math.abs(bearing - mid) % 360;
  return diff > 180 ? 360 - diff : diff;
}

// ---------------------------------------------------------------------------
// Index: label, point and bbox for every feature
// ---------------------------------------------------------------------------

function eachPosition(feature: AnyFeature, fn: (p: Position) => void): void {
  const g = feature.geometry;
  if (g.type === 'Point') fn(g.coordinates);
  else if (g.type === 'Polygon') g.coordinates.forEach((r) => r.forEach(fn));
  else g.coordinates.forEach((poly) => poly.forEach((r) => r.forEach(fn)));
}

export function bboxOf(feature: AnyFeature): BBox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  eachPosition(feature, (p) => {
    w = Math.min(w, p[0]!);
    e = Math.max(e, p[0]!);
    s = Math.min(s, p[1]!);
    n = Math.max(n, p[1]!);
  });
  return [roundCoord(w), roundCoord(s), roundCoord(e), roundCoord(n)];
}

/**
 * A point well inside a polygon, for polygons whose center of mass falls outside them (an L
 * shape, a ring around a bay). Horizontal lines are laid across the largest part of the
 * polygon at several heights; the point is the middle of the widest stretch of polygon that
 * any of them crosses. Holes are respected. Null for a degenerate polygon.
 */
export function widestInsidePoint(feature: PolyFeature): LonLat | null {
  const parts =
    feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
  const ringArea = (ring: Position[]): number => {
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      sum += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
    }
    return Math.abs(sum) / 2;
  };
  let part: Position[][] | null = null;
  for (const candidate of parts) {
    if (!candidate[0]) continue;
    if (!part || ringArea(candidate[0]) > ringArea(part[0]!)) part = candidate;
  }
  if (!part) return null;
  let south = Infinity;
  let north = -Infinity;
  for (const p of part[0]!) {
    south = Math.min(south, p[1]!);
    north = Math.max(north, p[1]!);
  }
  let best: { width: number; point: LonLat } | null = null;
  for (const share of [0.5, 0.375, 0.625, 0.25, 0.75, 0.125, 0.875]) {
    const y = south + share * (north - south);
    // Where the line crosses the rings. Between crossing 1 and 2, 3 and 4, ... it is inside.
    const xs: number[] = [];
    for (const ring of part) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [ax, ay] = ring[i] as [number, number];
        const [bx, by] = ring[i + 1] as [number, number];
        if (ay > y !== by > y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const width = xs[i + 1]! - xs[i]!;
      if (!best || width > best.width) best = { width, point: [(xs[i]! + xs[i + 1]!) / 2, y] };
    }
  }
  return best?.point ?? null;
}

/**
 * The label point of a feature: the point itself, or for a polygon its center of mass. When
 * the center of mass is outside the polygon, a point well inside it is used instead (never a
 * point on the border, which would make "which zone holds this" a coin toss).
 */
export function insidePoint(feature: AnyFeature): LonLat {
  if (feature.geometry.type === 'Point') {
    const [x, y] = feature.geometry.coordinates;
    return [roundCoord(x!), roundCoord(y!)];
  }
  const poly = feature as PolyFeature;
  const center = centerOfMass(poly).geometry.coordinates;
  let [x, y] = center;
  if (!booleanPointInPolygon(center, poly, { ignoreBoundary: true })) {
    [x, y] = widestInsidePoint(poly) ?? pointOnFeature(poly).geometry.coordinates;
  }
  return [roundCoord(x!), roundCoord(y!)];
}

function cleanProps(props: Record<string, unknown>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('Shape__')) continue;
    if (typeof v === 'string') out[k] = v.trim();
    else if (typeof v === 'number') out[k] = v;
    else out[k] = null;
  }
  return out;
}

export function buildIndex(def: LayerDef, features: AnyFeature[]): IndexEntry[] {
  return features.map((f) => {
    const id = Number(f.id);
    return {
      id,
      label: def.label(f.properties, id),
      point: insidePoint(f),
      bbox: bboxOf(f),
      properties: cleanProps(f.properties),
    };
  });
}

// ---------------------------------------------------------------------------
// Neighbors
// ---------------------------------------------------------------------------

/** Points: the nearest other feature in each of the 8 compass sectors. */
export function pointNeighbors(index: IndexEntry[]): Record<string, NeighborEntry> {
  const out: Record<string, NeighborEntry> = {};
  for (const a of index) {
    const sectors: Partial<Record<Direction8, NeighborLink>> = {};
    for (const b of index) {
      if (a.id === b.id) continue;
      const d = distanceM(a.point, b.point);
      // Two features at the same spot have no direction between them.
      if (d < 1) continue;
      const brg = bearingDeg(a.point, b.point);
      const sector = sectorOf(brg);
      const best = sectors[sector];
      if (!best || d < best.distanceM) {
        sectors[sector] = { id: b.id, distanceM: roundM(d), bearingDeg: roundDeg(brg) };
      }
    }
    out[String(a.id)] = { sectors, adjacent: [] };
  }
  return out;
}

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** Local flat projection in meters. Good to well under 1% across the county. */
export function makeProjector(lat0: number): (p: Position) => [number, number] {
  const R = 6371008.8;
  const k = Math.cos((lat0 * Math.PI) / 180);
  return (p) => [((p[0]! * Math.PI) / 180) * R * k, ((p[1]! * Math.PI) / 180) * R];
}

function segmentsOf(feature: PolyFeature, project: (p: Position) => [number, number]): Seg[] {
  const segs: Seg[] = [];
  const polys =
    feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;
  for (const poly of polys) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [ax, ay] = project(ring[i]!);
        const [bx, by] = project(ring[i + 1]!);
        if (ax !== bx || ay !== by) segs.push({ ax, ay, bx, by });
      }
    }
  }
  return segs;
}

function pointSegDist(px: number, py: number, s: Seg): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - s.ax) * dx + (py - s.ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (s.ax + t * dx), py - (s.ay + t * dy));
}

class SegGrid {
  private readonly cells = new Map<string, Seg[]>();
  constructor(
    segs: Seg[],
    private readonly size: number,
  ) {
    for (const s of segs) {
      const x0 = Math.floor(Math.min(s.ax, s.bx) / size);
      const x1 = Math.floor(Math.max(s.ax, s.bx) / size);
      const y0 = Math.floor(Math.min(s.ay, s.by) / size);
      const y1 = Math.floor(Math.max(s.ay, s.by) / size);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = `${x}:${y}`;
          let list = this.cells.get(key);
          if (!list) this.cells.set(key, (list = []));
          list.push(s);
        }
      }
    }
  }
  /** True when some segment passes within `tol` of the point. */
  near(px: number, py: number, tol: number): boolean {
    const x0 = Math.floor((px - tol) / this.size);
    const x1 = Math.floor((px + tol) / this.size);
    const y0 = Math.floor((py - tol) / this.size);
    const y1 = Math.floor((py + tol) / this.size);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const list = this.cells.get(`${x}:${y}`);
        if (!list) continue;
        for (const s of list) if (pointSegDist(px, py, s) <= tol) return true;
      }
    }
    return false;
  }
}

export interface BorderOptions {
  /** How close two borders must run to count as shared. */
  toleranceM: number;
  /** Shorter shared borders (corner touches, slivers) are ignored. */
  minSharedM: number;
}
export const DEFAULT_BORDER_OPTIONS: BorderOptions = { toleranceM: 5, minSharedM: 30 };

/**
 * Polygons: features that share a border. The shared length is the length of one feature's
 * boundary segments that run within the tolerance of the other's boundary, averaged over both
 * directions. Each feature also gets one neighbor per compass sector: the one with the longest
 * shared border among those whose inside point lies in that sector.
 */
export function polygonNeighbors(
  index: IndexEntry[],
  features: PolyFeature[],
  options: BorderOptions = DEFAULT_BORDER_OPTIONS,
): Record<string, NeighborEntry> {
  const lat0 = index.reduce((s, e) => s + e.point[1], 0) / Math.max(1, index.length);
  const project = makeProjector(lat0);
  const pad = options.toleranceM;
  const prepared = features.map((f, i) => {
    const segs = segmentsOf(f, project);
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const sg of segs) {
      w = Math.min(w, sg.ax, sg.bx);
      e = Math.max(e, sg.ax, sg.bx);
      s = Math.min(s, sg.ay, sg.by);
      n = Math.max(n, sg.ay, sg.by);
    }
    return { entry: index[i]!, segs, grid: new SegGrid(segs, 250), box: [w, s, e, n] as const };
  });

  const sharedOneWay = (a: (typeof prepared)[number], b: (typeof prepared)[number]): number => {
    let total = 0;
    for (const s of a.segs) {
      const mx = (s.ax + s.bx) / 2;
      const my = (s.ay + s.by) / 2;
      if (mx < b.box[0] - pad || mx > b.box[2] + pad || my < b.box[1] - pad || my > b.box[3] + pad)
        continue;
      if (b.grid.near(mx, my, options.toleranceM)) total += Math.hypot(s.bx - s.ax, s.by - s.ay);
    }
    return total;
  };

  const links = new Map<FeatureId, NeighborLink[]>(index.map((e) => [e.id, []]));
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const a = prepared[i]!;
      const b = prepared[j]!;
      if (
        a.box[0] > b.box[2] + pad ||
        b.box[0] > a.box[2] + pad ||
        a.box[1] > b.box[3] + pad ||
        b.box[1] > a.box[3] + pad
      )
        continue;
      const shared = (sharedOneWay(a, b) + sharedOneWay(b, a)) / 2;
      if (shared < options.minSharedM) continue;
      const d = distanceM(a.entry.point, b.entry.point);
      if (d < 1) continue;
      links.get(a.entry.id)!.push({
        id: b.entry.id,
        distanceM: roundM(d),
        bearingDeg: roundDeg(bearingDeg(a.entry.point, b.entry.point)),
        sharedBorderM: roundM(shared),
      });
      links.get(b.entry.id)!.push({
        id: a.entry.id,
        distanceM: roundM(d),
        bearingDeg: roundDeg(bearingDeg(b.entry.point, a.entry.point)),
        sharedBorderM: roundM(shared),
      });
    }
  }

  const out: Record<string, NeighborEntry> = {};
  for (const e of index) {
    const borders = links.get(e.id)!.sort((x, y) => y.sharedBorderM! - x.sharedBorderM!);
    const sectors: Partial<Record<Direction8, NeighborLink>> = {};
    for (const link of borders) {
      const sector = sectorOf(link.bearingDeg);
      if (!sectors[sector]) sectors[sector] = link;
    }
    out[String(e.id)] = { sectors, borders, adjacent: [] };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Adjacency: the features next to each feature, for the arrow picker
// ---------------------------------------------------------------------------

/** Natural neighbor links longer than this many times the median link are dropped. */
export const TRIM_FACTOR = 3;

type Pair = [a: FeatureId, b: FeatureId, via: AdjacentLink['via']];

/**
 * Points at the same spot (closer than 1 meter) cannot be triangulated apart. The first one
 * in the layer stands for the spot; each of the others is paired with it.
 */
export function splitSameSpot(index: IndexEntry[]): {
  unique: IndexEntry[];
  twins: { a: FeatureId; b: FeatureId }[];
} {
  const unique: IndexEntry[] = [];
  const twins: { a: FeatureId; b: FeatureId }[] = [];
  for (const f of index) {
    const first = unique.find((u) => distanceM(u.point, f.point) < 1);
    if (first) twins.push({ a: first.id, b: f.id });
    else unique.push(f);
  }
  return { unique, twins };
}

/**
 * Pairs of natural neighbors among points: the edges of the Delaunay triangulation, computed
 * on a flat projection in meters. Points at the same spot (closer than 1 meter) are left out
 * here and linked up by `connect`.
 */
export function naturalNeighborPairs(index: IndexEntry[]): { a: FeatureId; b: FeatureId }[] {
  const lat0 = index.reduce((s, e) => s + e.point[1], 0) / Math.max(1, index.length);
  const project = makeProjector(lat0);
  const { unique } = splitSameSpot(index);
  if (unique.length < 3) return [];
  const triangles = tin(
    featureCollection(unique.map((f, i) => turfPoint(project(f.point), { i }))),
    'i',
  );
  const seen = new Set<string>();
  const pairs: { a: FeatureId; b: FeatureId }[] = [];
  for (const t of triangles.features) {
    const { a, b, c } = t.properties as { a: number; b: number; c: number };
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = Math.min(i, j) + ':' + Math.max(i, j);
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ a: unique[i]!.id, b: unique[j]!.id });
    }
  }
  return pairs;
}

/** Drop the very long links: those longer than TRIM_FACTOR times the median link. */
export function trimLongPairs<T extends { a: FeatureId; b: FeatureId }>(
  pairs: T[],
  lengthOf: (pair: T) => number,
): { kept: T[]; limitM: number } {
  if (pairs.length === 0) return { kept: [], limitM: 0 };
  const lengths = pairs.map(lengthOf).sort((x, y) => x - y);
  const limitM = lengths[Math.floor(lengths.length / 2)]! * TRIM_FACTOR;
  return { kept: pairs.filter((p) => lengthOf(p) <= limitM), limitM: roundM(limitM) };
}

/**
 * Add bridge links until every feature can be reached from every other one. Each bridge is the
 * shortest link, between feature points, from one group to a feature outside it.
 *
 * `candidates` are links that are known to hold the shortest way between groups, shortest
 * first: for points, the natural neighbor links that were trimmed as too long (the shortest
 * link out of any group of points is always one of the Delaunay edges). They are tried first,
 * which is quick. The search over all pairs that follows then only has work left when the
 * candidates did not join everything (points at the same spot, or no candidates at all).
 */
export function connect(
  index: IndexEntry[],
  pairs: Pair[],
  candidates: { a: FeatureId; b: FeatureId }[] = [],
): Pair[] {
  const out = [...pairs];
  const group = new Map<FeatureId, FeatureId>(index.map((f) => [f.id, f.id]));
  const find = (id: FeatureId): FeatureId => {
    let root = id;
    while (group.get(root) !== root) root = group.get(root)!;
    // Point every feature on the way straight at the root, so the next look-up is short.
    for (let at = id; at !== root;) {
      const next = group.get(at)!;
      group.set(at, root);
      at = next;
    }
    return root;
  };
  for (const [a, b] of out) group.set(find(a), find(b));
  let groups = new Set(index.map((f) => find(f.id))).size;
  for (const { a, b } of candidates) {
    if (groups <= 1) break;
    if (find(a) === find(b)) continue;
    out.push([a, b, 'bridge']);
    group.set(find(a), find(b));
    groups--;
  }
  for (;;) {
    const roots = new Set(index.map((f) => find(f.id)));
    if (roots.size <= 1) break;
    // Join the first feature's group to the nearest feature outside it, and repeat.
    const first = find(index[0]!.id);
    let best: { a: FeatureId; b: FeatureId; d: number } | null = null;
    for (const a of index) {
      if (find(a.id) !== first) continue;
      for (const b of index) {
        if (find(b.id) === first) continue;
        const d = distanceM(a.point, b.point);
        if (!best || d < best.d) best = { a: a.id, b: b.id, d };
      }
    }
    if (!best) break;
    out.push([best.a, best.b, 'bridge']);
    group.set(find(best.a), find(best.b));
  }
  return out;
}

/** Turn pairs into each feature's list of links, clockwise from north. */
export function adjacencyFrom(
  index: IndexEntry[],
  pairs: Pair[],
  sharedBorderM: (a: FeatureId, b: FeatureId) => number | undefined = () => undefined,
): Map<FeatureId, AdjacentLink[]> {
  const byId = new Map(index.map((f) => [f.id, f]));
  const out = new Map<FeatureId, AdjacentLink[]>(index.map((f) => [f.id, []]));
  const add = (from: FeatureId, to: FeatureId, via: AdjacentLink['via']): void => {
    const list = out.get(from)!;
    if (list.some((l) => l.id === to)) return;
    const a = byId.get(from)!.point;
    const b = byId.get(to)!.point;
    const d = distanceM(a, b);
    const shared = sharedBorderM(from, to);
    list.push({
      id: to,
      distanceM: roundM(d),
      bearingDeg: roundDeg(d < 1 ? 0 : bearingDeg(a, b)),
      ...(shared === undefined ? {} : { sharedBorderM: shared }),
      via,
    });
  };
  for (const [a, b, via] of pairs) {
    add(a, b, via);
    add(b, a, via);
  }
  for (const list of out.values()) list.sort((x, y) => x.bearingDeg - y.bearingDeg || x.id - y.id);
  return out;
}

/** Points: natural neighbors, trimmed of very long links, then bridged so all are reachable. */
export function pointAdjacency(index: IndexEntry[]): {
  adjacent: Map<FeatureId, AdjacentLink[]>;
  trimLinksOverM: number;
} {
  const byId = new Map(index.map((f) => [f.id, f]));
  const lengthOf = (p: { a: FeatureId; b: FeatureId }): number =>
    distanceM(byId.get(p.a)!.point, byId.get(p.b)!.point);
  const natural = naturalNeighborPairs(index);
  const { kept, limitM } = trimLongPairs(natural, lengthOf);
  // The links that were trimmed, shortest first: where groups got cut off, the shortest of
  // these that joins two groups is the bridge.
  const keptSet = new Set(kept);
  const trimmed = natural
    .filter((p) => !keptSet.has(p))
    .map((p) => ({ ...p, length: lengthOf(p) }))
    .sort((x, y) => x.length - y.length || x.a - y.a || x.b - y.b);
  const pairs = connect(
    index,
    kept.map((p): Pair => [p.a, p.b, 'natural']),
    // Points at the same spot were left out of the triangulation: each is bridged to the
    // point that stands for the spot, before anything else.
    [...splitSameSpot(index).twins, ...trimmed],
  );
  return { adjacent: adjacencyFrom(index, pairs), trimLinksOverM: limitM };
}

/** Polygons: shared borders, then bridged so features with no shared border are reachable. */
export function polygonAdjacency(
  index: IndexEntry[],
  neighbors: Record<string, NeighborEntry>,
): Map<FeatureId, AdjacentLink[]> {
  const pairs: Pair[] = [];
  for (const f of index) {
    for (const link of neighbors[String(f.id)]?.borders ?? []) {
      if (f.id < link.id) pairs.push([f.id, link.id, 'border']);
    }
  }
  return adjacencyFrom(
    index,
    connect(index, pairs),
    (a, b) => neighbors[String(a)]?.borders?.find((l) => l.id === b)?.sharedBorderM,
  );
}

// ---------------------------------------------------------------------------
// Order: grid cells along a Hilbert curve
// ---------------------------------------------------------------------------

/** Distance along a Hilbert curve of side 2^order for cell (x, y). */
export function hilbertIndex(order: number, x: number, y: number): number {
  let d = 0;
  for (let s = 2 ** (order - 1); s >= 1; s /= 2) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      [x, y] = [y, x];
    }
  }
  return d;
}

const FINE_ORDER = 10;

/**
 * Split features into rows for the reading order. Features are taken from north to south. A
 * row starts at its northernmost feature and takes every feature whose point is no more than
 * `bandM` south of it, so points whose y values differ only slightly are side by side. Each
 * row is then ordered from west to east.
 */
export function rowsOf(
  entries: Pick<IndexEntry, 'id' | 'point'>[],
  bandM: number,
  mPerDegLat: number,
): FeatureId[][] {
  const sorted = [...entries].sort(
    (a, b) => b.point[1] - a.point[1] || a.point[0] - b.point[0] || a.id - b.id,
  );
  const rows: Pick<IndexEntry, 'id' | 'point'>[][] = [];
  let anchorLat = Infinity;
  for (const f of sorted) {
    if (rows.length === 0 || (anchorLat - f.point[1]) * mPerDegLat > bandM) {
      rows.push([]);
      anchorLat = f.point[1];
    }
    rows[rows.length - 1]!.push(f);
  }
  return rows.map((row) =>
    row
      .sort((a, b) => a.point[0] - b.point[0] || b.point[1] - a.point[1] || a.id - b.id)
      .map((f) => f.id),
  );
}

function hopsOf(order: FeatureId[], pointOf: (id: FeatureId) => LonLat) {
  const next: Record<string, Hop> = {};
  const prev: Record<string, Hop> = {};
  const hop = (a: FeatureId, b: FeatureId): Hop => {
    const d = distanceM(pointOf(a), pointOf(b));
    return {
      distanceM: roundM(d),
      bearingDeg: roundDeg(d < 1 ? 0 : bearingDeg(pointOf(a), pointOf(b))),
    };
  };
  order.forEach((id, i) => {
    next[String(id)] = hop(id, order[(i + 1) % order.length]!);
    prev[String(id)] = hop(id, order[(i - 1 + order.length) % order.length]!);
  });
  return { next, prev };
}

export function buildOrder(
  def: LayerDef,
  index: IndexEntry[],
  placeOf: (id: FeatureId) => string | null,
): Omit<OrderFile, 'layer' | 'snapshotDate'> {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const f of index) {
    w = Math.min(w, f.bbox[0]);
    s = Math.min(s, f.bbox[1]);
    e = Math.max(e, f.bbox[2]);
    n = Math.max(n, f.bbox[3]);
  }
  const bbox: BBox = [w, s, e, n];
  const center: LonLat = [roundCoord((w + e) / 2), roundCoord((s + n) / 2)];

  // Cell size in degrees at the middle latitude of the layer.
  const mPerDegLat = distanceM([center[0], center[1] - 0.5], [center[0], center[1] + 0.5]);
  const mPerDegLon = distanceM([center[0] - 0.5, center[1]], [center[0] + 0.5, center[1]]);
  const dLon = def.cellSizeM / mPerDegLon;
  const dLat = def.cellSizeM / mPerDegLat;
  const gridCols = Math.max(1, Math.ceil((e - w) / dLon + 1e-9));
  const gridRows = Math.max(1, Math.ceil((n - s) / dLat + 1e-9));
  const gridOrder = Math.max(1, Math.ceil(Math.log2(Math.max(gridCols, gridRows))));

  const fineSide = 2 ** FINE_ORDER;
  const spanLon = Math.max(e - w, 1e-9);
  const spanLat = Math.max(n - s, 1e-9);

  const features: OrderFile['features'] = {};
  const byCell = new Map<string, { col: number; row: number; ids: FeatureId[] }>();
  for (const f of index) {
    const col = Math.min(gridCols - 1, Math.max(0, Math.floor((f.point[0] - w) / dLon)));
    const row = Math.min(gridRows - 1, Math.max(0, Math.floor((f.point[1] - s) / dLat)));
    const cell = `c${col}r${row}`;
    const fx = Math.min(fineSide - 1, Math.floor(((f.point[0] - w) / spanLon) * fineSide));
    const fy = Math.min(fineSide - 1, Math.floor(((f.point[1] - s) / spanLat) * fineSide));
    features[String(f.id)] = { hilbert: hilbertIndex(FINE_ORDER, fx, fy), cell };
    let group = byCell.get(cell);
    if (!group) byCell.set(cell, (group = { col, row, ids: [] }));
    group.ids.push(f.id);
  }

  const byHilbert = (a: FeatureId, b: FeatureId): number =>
    features[String(a)]!.hilbert - features[String(b)]!.hilbert || a - b;

  const cellBox = (c0: number, r0: number, c1: number, r1: number): BBox => [
    roundCoord(w + c0 * dLon),
    roundCoord(s + r0 * dLat),
    roundCoord(w + (c1 + 1) * dLon),
    roundCoord(s + (r1 + 1) * dLat),
  ];

  const cells: CellEntry[] = [...byCell.entries()]
    .map(([id, g]) => {
      const featureIds = g.ids.sort(byHilbert);
      const counts = new Map<string, number>();
      for (const fid of featureIds) {
        const place = placeOf(fid);
        if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
      }
      const places = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 2)
        .map(([name]) => name);
      return {
        id,
        col: g.col,
        row: g.row,
        center: [
          roundCoord(w + (g.col + 0.5) * dLon),
          roundCoord(s + (g.row + 0.5) * dLat),
        ] as LonLat,
        hilbert: hilbertIndex(gridOrder, g.col, g.row),
        bbox: cellBox(g.col, g.row, g.col, g.row),
        viewBbox: cellBox(g.col - 1, g.row - 1, g.col + 1, g.row + 1),
        featureIds,
        places,
      };
    })
    .sort((a, b) => a.hilbert - b.hilbert);

  // Feature order follows the cells, so stepping never leaves a cell before it is finished.
  const order = cells.flatMap((c) => c.featureIds);

  // The three orders (docs/DESIGN.md section 4). Cells are rows of the grid, top to bottom.
  const byId = new Map(index.map((f) => [f.id, f]));
  const pointOf = (id: FeatureId): LonLat => byId.get(id)!.point;
  const cellRows = [...new Set(cells.map((c) => c.row))].sort((a, b) => b - a);
  const sequence = (kind: 'reading' | 'snake' | 'hilbert'): OrderSequence => {
    const cellIds: string[] = [];
    const rows: Record<string, FeatureId[][]> = {};
    if (kind === 'hilbert') {
      for (const c of cells) {
        cellIds.push(c.id);
        rows[c.id] = [c.featureIds];
      }
    } else {
      cellRows.forEach((gridRow, rowNumber) => {
        // Snake: every second row of cells runs east to west, and so do the rows inside them.
        const reversed = kind === 'snake' && rowNumber % 2 === 1;
        const inRow = cells.filter((c) => c.row === gridRow).sort((a, b) => a.col - b.col);
        if (reversed) inRow.reverse();
        for (const c of inRow) {
          const bands = rowsOf(
            c.featureIds.map((id) => byId.get(id)!),
            def.rowBandM,
            mPerDegLat,
          );
          cellIds.push(c.id);
          rows[c.id] =
            kind === 'snake'
              ? bands.map((band, i) => ((i % 2 === 1) !== reversed ? [...band].reverse() : band))
              : bands;
        }
      });
    }
    const seqOrder = cellIds.flatMap((id) => rows[id]!.flat());
    return { cells: cellIds, rows, order: seqOrder, ...hopsOf(seqOrder, pointOf) };
  };

  return {
    cellSizeM: def.cellSizeM,
    bbox,
    center,
    gridCols,
    gridRows,
    features,
    order,
    cells,
    rowBandM: def.rowBandM,
    sequences: {
      reading: sequence('reading'),
      snake: sequence('snake'),
      hilbert: sequence('hilbert'),
    },
  };
}

// ---------------------------------------------------------------------------
// Containment
// ---------------------------------------------------------------------------

export interface ZoneLayer {
  id: string;
  index: IndexEntry[];
  features: PolyFeature[];
  areasM2: number[];
}

export function prepareZoneLayer(
  id: string,
  index: IndexEntry[],
  features: AnyFeature[],
): ZoneLayer {
  const polys = features as PolyFeature[];
  return { id, index, features: polys, areasM2: polys.map((f) => turfArea(f)) };
}

const inBBox = (p: LonLat, b: BBox): boolean =>
  p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];

/** Indexes of the zones that contain the point. */
function zonesHolding(p: LonLat, zone: ZoneLayer): number[] {
  const hits: number[] = [];
  for (let i = 0; i < zone.index.length; i++) {
    if (inBBox(p, zone.index[i]!.bbox) && booleanPointInPolygon(p, zone.features[i]!)) hits.push(i);
  }
  return hits;
}

/** Points on a regular grid that fall inside the polygon. */
function samplePoints(entry: IndexEntry, feature: PolyFeature, perSide: number): LonLat[] {
  const [w, s, e, n] = entry.bbox;
  const pts: LonLat[] = [entry.point];
  for (let i = 0; i < perSide; i++) {
    for (let j = 0; j < perSide; j++) {
      const p: LonLat = [w + ((i + 0.5) / perSide) * (e - w), s + ((j + 0.5) / perSide) * (n - s)];
      if (booleanPointInPolygon(p, feature)) pts.push(p);
    }
  }
  return pts;
}

/** A polygon counts as overlapping a zone when at least this share of its samples fall inside. */
export const OVERLAP_MIN_SHARE = 0.03;

/**
 * For each feature, the zones of one other layer that contain it.
 * Points: point-in-polygon. Polygons: the zone holding the inside point, plus zones that hold a
 * meaningful share of a grid of sample points (an estimate of overlap, not an exact intersection).
 * The primary zone is the smallest zone holding the point, which is the most specific place.
 */
export function containmentIn(
  index: IndexEntry[],
  features: AnyFeature[],
  zone: ZoneLayer,
): Record<string, ZoneHit> {
  const smallestFirst = (a: number, b: number): number => zone.areasM2[a]! - zone.areasM2[b]!;
  const out: Record<string, ZoneHit> = {};
  index.forEach((entry, i) => {
    const holding = zonesHolding(entry.point, zone).sort(smallestFirst);
    const primaryIdx = holding[0];
    const ids: FeatureId[] = holding.map((z) => zone.index[z]!.id);
    const feature = features[i]!;
    if (feature.geometry.type !== 'Point') {
      const samples = samplePoints(entry, feature as PolyFeature, 24);
      const counts = new Map<number, number>();
      for (const p of samples) {
        for (const z of zonesHolding(p, zone)) counts.set(z, (counts.get(z) ?? 0) + 1);
      }
      const overlapped = [...counts.entries()]
        .filter(([, c]) => c / samples.length >= OVERLAP_MIN_SHARE)
        .sort((a, b) => b[1] - a[1])
        .map(([z]) => zone.index[z]!.id);
      for (const id of overlapped) if (!ids.includes(id)) ids.push(id);
    }
    out[String(entry.id)] = {
      primary: primaryIdx === undefined ? null : zone.index[primaryIdx]!.id,
      ids,
    };
  });
  return out;
}

// ---------------------------------------------------------------------------
// Context and salience
// ---------------------------------------------------------------------------

export interface NamedPointLayer {
  id: string;
  index: IndexEntry[];
}

export function buildContext(
  layerId: string,
  index: IndexEntry[],
  containment: ContainmentFile['features'],
  cityLayer: { id: string; index: IndexEntry[] } | null,
  districtLayer: { id: string; index: IndexEntry[] } | null,
  namedPointLayers: NamedPointLayer[],
): Record<string, ContextEntry> {
  const nameIn = (layer: { id: string; index: IndexEntry[] } | null, featureId: FeatureId) => {
    if (!layer || layer.id === layerId) return null;
    const primary = containment[String(featureId)]?.[layer.id]?.primary;
    if (primary === null || primary === undefined) return null;
    const zone = layer.index.find((z) => z.id === primary);
    return zone ? { id: zone.id, name: zone.label } : null;
  };
  const out: Record<string, ContextEntry> = {};
  for (const f of index) {
    let nearest: ContextEntry['nearestNamed'] = null;
    for (const layer of namedPointLayers) {
      for (const other of layer.index) {
        if (layer.id === layerId && other.id === f.id) continue;
        const d = distanceM(f.point, other.point);
        if (!nearest || d < nearest.distanceM) {
          nearest = {
            layer: layer.id,
            id: other.id,
            name: other.label,
            distanceM: roundM(d),
            bearingDeg: roundDeg(d < 1 ? 0 : bearingDeg(f.point, other.point)),
          };
        }
      }
    }
    out[String(f.id)] = {
      city: nameIn(cityLayer, f.id),
      district: nameIn(districtLayer, f.id),
      nearestNamed: nearest,
    };
  }
  return out;
}

/** How many nearby features around.json keeps per layer. */
export const AROUND_COUNT = 3;

/**
 * For each feature, the nearest features of one layer (its own or another), nearest first.
 * Distances and bearings are between feature points; for polygons that is the inside point.
 */
export function nearestIn(
  index: IndexEntry[],
  others: IndexEntry[],
  sameLayer: boolean,
  count = AROUND_COUNT,
): Record<string, NeighborLink[]> {
  const out: Record<string, NeighborLink[]> = {};
  for (const f of index) {
    // Keep only the nearest few while going through the others once: sorting all of them for
    // every feature is what made a large layer slow. Ties go to the lower id, as before.
    const best: { o: IndexEntry; d: number }[] = [];
    for (const o of others) {
      if (sameLayer && o.id === f.id) continue;
      const d = distanceM(f.point, o.point);
      const last = best[best.length - 1];
      if (best.length === count && last && (d > last.d || (d === last.d && o.id > last.o.id))) {
        continue;
      }
      let at = best.length;
      while (
        at > 0 &&
        (best[at - 1]!.d > d || (best[at - 1]!.d === d && best[at - 1]!.o.id > o.id))
      ) {
        at--;
      }
      best.splice(at, 0, { o, d });
      if (best.length > count) best.pop();
    }
    out[String(f.id)] = best.map(({ o, d }) => ({
      id: o.id,
      distanceM: roundM(d),
      bearingDeg: roundDeg(d < 1 ? 0 : bearingDeg(f.point, o.point)),
    }));
  }
  return out;
}

export function buildSalience(
  def: LayerDef,
  index: IndexEntry[],
  features: AnyFeature[],
  center: LonLat,
): Omit<SalienceFile, 'layer' | 'snapshotDate'> {
  let basis: SalienceFile['basis'] = def.salience;
  const hasPopulation = index.every((f) => typeof f.properties.POPULATION === 'number');
  if (basis === 'population' && !hasPopulation) basis = 'area';
  if (def.geometry === 'point') basis = 'distance-from-center';

  // Higher score is more salient.
  const score = new Map<FeatureId, number>();
  index.forEach((f, i) => {
    if (basis === 'population') score.set(f.id, Number(f.properties.POPULATION));
    else if (basis === 'area') score.set(f.id, turfArea(features[i]!));
    else score.set(f.id, -distanceM(f.point, center));
  });
  const order = index.map((f) => f.id).sort((a, b) => score.get(b)! - score.get(a)! || a - b);
  const ranks: Record<string, number> = {};
  order.forEach((id, i) => (ranks[String(id)] = i + 1));
  return { basis, order, ranks };
}

// ---------------------------------------------------------------------------
// Hierarchy: parent and child links between the layers of a scenario
// ---------------------------------------------------------------------------

/**
 * Parent and child links for one layer. The rule: a child belongs to the parent feature that
 * contains its label point. That is the `primary` zone of containment.json (the smallest zone
 * holding the point, where zones overlap), so no new geometry is needed here.
 *
 * @param containmentOf The containment of every layer of the scenario, by layer id.
 */
export function buildHierarchy(
  layerId: string,
  index: IndexEntry[],
  parentLayer: string | null,
  childLayers: string[],
  containmentOf: (layerId: string) => ContainmentFile['features'],
): Record<string, HierarchyEntry> {
  const out: Record<string, HierarchyEntry> = {};
  const own = containmentOf(layerId);
  for (const f of index) {
    const children: Record<string, FeatureId[]> = {};
    for (const child of childLayers) children[child] = [];
    out[String(f.id)] = {
      parent: parentLayer ? (own[String(f.id)]?.[parentLayer]?.primary ?? null) : null,
      children,
    };
  }
  for (const child of childLayers) {
    for (const [childId, zones] of Object.entries(containmentOf(child))) {
      const parent = zones[layerId]?.primary;
      if (parent === null || parent === undefined) continue;
      out[String(parent)]?.children[child]!.push(Number(childId));
    }
  }
  for (const entry of Object.values(out)) {
    for (const ids of Object.values(entry.children)) ids.sort((a, b) => a - b);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Filters (docs/DESIGN.md section 13.3)
// ---------------------------------------------------------------------------

/**
 * What a filter can narrow a layer by: the values of its filter fields, and the zones of the
 * scenario's zone layers, each with the features it holds. A feature is in the zone that
 * containment calls its primary one, so "in Pacifica" means what "Where am I" says.
 */
export function buildFilters(
  def: LayerDef,
  index: IndexEntry[],
  containment: ContainmentFile['features'],
  zoneLabels: Map<string, Map<FeatureId, string>>,
): Pick<FiltersFile, 'fields' | 'zones' | 'radiiM'> {
  const fields = (def.filterFields ?? []).map((spec) => {
    const byValue = new Map<string, FeatureId[]>();
    for (const f of index) {
      const raw = f.properties[spec.field];
      const value =
        raw === null || raw === undefined || String(raw).trim() === ''
          ? NO_VALUE
          : String(raw).trim();
      byValue.set(value, [...(byValue.get(value) ?? []), f.id]);
    }
    const values = [...byValue.entries()]
      .map(([value, ids]) => ({ value, ids }))
      .sort((a, b) => a.value.localeCompare(b.value, 'en'));
    return { field: spec.field, label: spec.label, values };
  });
  const zones = [...zoneLabels.entries()]
    .filter(([layerId]) => layerId !== def.id)
    .map(([layerId, labels]) => {
      const byZone = new Map<FeatureId, FeatureId[]>();
      for (const f of index) {
        const primary = containment[String(f.id)]?.[layerId]?.primary ?? null;
        if (primary !== null) byZone.set(primary, [...(byZone.get(primary) ?? []), f.id]);
      }
      const values = [...byZone.entries()]
        .map(([id, ids]) => ({ id, label: labels.get(id) ?? String(id), ids }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
      return { layerId, values };
    })
    .filter((zone) => zone.values.length > 0);
  return { fields, zones, radiiM: nearRadiiM(def) };
}

/**
 * For each feature, the features within the largest radius, nearest first (ties to the lower
 * id), and how many of them are within each radius. The feature itself is not in its list.
 * Distances are between label points, as everywhere else.
 */
export function buildNear(index: IndexEntry[], radiiM: number[]): Record<string, NearEntry> {
  const max = Math.max(...radiiM);
  // A band of latitude is a cheap first cut before the real distance.
  const sorted = [...index].sort((a, b) => a.point[1] - b.point[1]);
  const lats = sorted.map((f) => f.point[1]);
  const dLat = max / 110_000;
  const out: Record<string, NearEntry> = {};
  let from = 0;
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i]!;
    while (lats[from]! < f.point[1] - dLat) from++;
    const found: { id: FeatureId; d: number }[] = [];
    for (let j = from; j < sorted.length && lats[j]! <= f.point[1] + dLat; j++) {
      if (j === i) continue;
      const d = distanceM(f.point, sorted[j]!.point);
      if (d <= max) found.push({ id: sorted[j]!.id, d });
    }
    found.sort((a, b) => a.d - b.d || a.id - b.id);
    out[String(f.id)] = {
      ids: found.map((x) => x.id),
      within: radiiM.map((r) => found.filter((x) => x.d <= r).length),
    };
  }
  return out;
}
