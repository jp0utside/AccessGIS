// Types for the static snapshots and decoration files in public/data/<layer>/.
// The files are written by scripts/snapshot.ts and scripts/decorate.ts (docs/DESIGN.md section 4).

import type { DataStore } from './store';

export type FeatureId = number;
export type LonLat = [lon: number, lat: number];
/** West, south, east, north in degrees. */
export type BBox = [west: number, south: number, east: number, north: number];

export const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Direction8 = (typeof DIRECTIONS)[number];

export type LayerGeometry = 'point' | 'polygon';

export interface LayerMeta {
  id: string;
  name: string;
  sourceUrl: string;
  attribution: string;
  snapshotDate: string;
  exportPath: 'geojson' | 'esri-json';
  geometry: LayerGeometry;
  geometryTypes: string[];
  featureCount: number;
  serviceCount: number | null;
  objectIdField: string;
  fields: { name: string; type: string; alias: string }[];
  /** (M3) The most features one request to the service returns, when the snapshot noted it. */
  maxRecordCount?: number | null;
  /** (M3) How many requests the snapshot took. */
  pages?: number;
  /** (M3) Fields of the service that were left out of the snapshot on purpose. */
  omittedFields?: string[];
}

/** index.json: what a mode needs to name, place and show a feature without reading geometry. */
export interface IndexEntry {
  id: FeatureId;
  label: string;
  /** The point itself, or a point inside the polygon. */
  point: LonLat;
  bbox: BBox;
  properties: Record<string, string | number | null>;
}
export interface IndexFile {
  layer: string;
  snapshotDate: string;
  features: IndexEntry[];
}

export interface NeighborLink {
  id: FeatureId;
  distanceM: number;
  bearingDeg: number;
  /** Polygons only: length of the border shared with this neighbor. */
  sharedBorderM?: number;
}
/**
 * A link to a feature next to this one, for the arrow picker.
 * border: the two polygons share a border. natural: the two points are natural neighbors
 * (joined by an edge of the Delaunay triangulation). bridge: added so that every feature can
 * be reached, where borders or trimmed natural neighbors left a group cut off.
 */
export interface AdjacentLink extends NeighborLink {
  via: 'border' | 'natural' | 'bridge';
}
export interface NeighborEntry {
  /** At most one neighbor per compass sector. */
  sectors: Partial<Record<Direction8, NeighborLink>>;
  /** Polygons only: every feature that shares a border, longest border first. */
  borders?: NeighborLink[];
  /** Every feature next to this one, clockwise from north. Links are always mutual. */
  adjacent: AdjacentLink[];
}
export interface NeighborsFile {
  layer: string;
  snapshotDate: string;
  kind: 'nearest-per-sector' | 'shared-border';
  /** Points only: natural neighbor links longer than this were dropped as too long. */
  trimLinksOverM?: number;
  /**
   * (M3) True for a large layer: `sectors` is empty for every feature, because the nearest
   * neighbor per compass sector was not built. `adjacent` is complete.
   */
  sectorsOmitted?: boolean;
  features: Record<string, NeighborEntry>;
}

export const ORDER_KINDS = ['reading', 'snake', 'hilbert'] as const;
/**
 * reading: rows top to bottom, left to right within a row.
 * snake: rows top to bottom, alternating direction.
 * hilbert: along a Hilbert curve (the Milestone 1 order).
 */
export type OrderKind = (typeof ORDER_KINDS)[number];

/** Distance and bearing from one feature to another, computed in the build step. */
export interface Hop {
  distanceM: number;
  bearingDeg: number;
}

/** One way of ordering a layer: its cells, the features in each cell, and every step. */
export interface OrderSequence {
  /** Ids of the non-empty cells, in order. */
  cells: string[];
  /** For each cell, its features as rows. Features in one row count as side by side. */
  rows: Record<string, FeatureId[][]>;
  /** All feature ids in order: cell by cell, row by row. */
  order: FeatureId[];
  /** From each feature to the next one in this order. The last one leads to the first. */
  next: Record<string, Hop>;
  /** From each feature to the previous one in this order. The first one leads to the last. */
  prev: Record<string, Hop>;
}

export interface CellEntry {
  id: string;
  /** Column from the west edge, starting at 0. */
  col: number;
  /** Row from the south edge, starting at 0. */
  row: number;
  /** The middle of the cell. */
  center: LonLat;
  /** Position of the cell along the Hilbert curve over the grid. */
  hilbert: number;
  bbox: BBox;
  /** The cell and the ring of cells around it: what the view fits. */
  viewBbox: BBox;
  /** Features in this cell, in Hilbert order. */
  featureIds: FeatureId[];
  /** Up to two place names that say where the cell is. */
  places: string[];
}
export interface OrderFile {
  layer: string;
  snapshotDate: string;
  cellSizeM: number;
  bbox: BBox;
  center: LonLat;
  gridCols: number;
  gridRows: number;
  features: Record<string, { hilbert: number; cell: string }>;
  /** All feature ids in Hilbert order. */
  order: FeatureId[];
  /** Non-empty cells in Hilbert order. */
  cells: CellEntry[];
  /** Features in one cell whose label points lie within this many meters north to south are one row. */
  rowBandM: number;
  sequences: Record<OrderKind, OrderSequence>;
  /**
   * (M4) True for a large layer, whose decoration is split by cell (docs/DESIGN.md section
   * 13.2). The file is then a skeleton: `features` is empty and so are the `next` and `prev`
   * steps of every sequence. Both are in the cell parts, and are filled in as parts load.
   */
  split?: boolean;
  /**
   * (M4) Split layers only: the city (or, failing that, the district) of every feature, so
   * that a list of the whole layer can have its headers before the cell parts have loaded.
   * `of` is in step with `order`: an index into `names`, or -1 for a feature in no zone.
   */
  zones?: { names: string[]; of: number[] };
}

/**
 * (M4) One cell of a split layer: everything about the features of that cell except their
 * neighbors and what is around them, which are parts of their own (`<cell>.neighbors.json`,
 * `<cell>.around.json`) because fewer commands need them.
 */
export interface CellPart {
  layer: string;
  cell: string;
  index: IndexEntry[];
  /** Feature id to its position along the Hilbert curve (OrderFile.features[id].hilbert). */
  hilbert: Record<string, number>;
  context: Record<string, ContextEntry>;
  containment: Record<string, Record<string, ZoneHit>>;
  hierarchy: Record<string, HierarchyEntry>;
  /** The steps of each order that start at a feature of this cell. */
  hops: Record<OrderKind, { next: Record<string, Hop>; prev: Record<string, Hop> }>;
}
export interface CellNeighborsPart {
  layer: string;
  cell: string;
  features: Record<string, NeighborEntry>;
}
export interface CellAroundPart {
  layer: string;
  cell: string;
  features: Record<string, Record<string, NeighborLink[]>>;
}

/** (M4) The files of one cell of a split layer, inside the layer's decoration folder. */
export const CELL_FILES = {
  core: (cell: string): string => 'cells/' + cell + '.json',
  neighbors: (cell: string): string => 'cells/' + cell + '.neighbors.json',
  around: (cell: string): string => 'cells/' + cell + '.around.json',
  near: (cell: string): string => 'cells/' + cell + '.near.json',
} as const;

/** (M4) What the manifest says about one layer of a scenario. */
export interface ManifestLayer {
  meta: LayerMeta;
  /** The folder of the layer's decoration files, under the data root. */
  dir: string;
  count: number;
  /** True when the decoration is split by cell. */
  split: boolean;
  bbox: BBox;
  parentLayer: string | null;
  childLayers: string[];
  /** The head of files that a split layer has only in parts. */
  neighbors: Pick<NeighborsFile, 'kind' | 'trimLinksOverM' | 'sectorsOmitted'>;
  aroundCount: number;
}

/**
 * (M4) `scenarios/<id>.json`: the one file a page reads before anything else. It says which
 * layers the scenario has, where their files are and how they are cut, so that every other
 * file can wait until a mode or a command needs it.
 */
export interface ScenarioManifest {
  scenario: string;
  bbox: BBox;
  layers: Record<string, ManifestLayer>;
}

export interface ZoneHit {
  /** The most specific zone holding the feature (or its inside point). */
  primary: FeatureId | null;
  /** Every containing or overlapped zone; the primary zone comes first. */
  ids: FeatureId[];
}
export interface ContainmentFile {
  layer: string;
  snapshotDate: string;
  features: Record<string, Record<string, ZoneHit>>;
}

export interface NamedRef {
  id: FeatureId;
  name: string;
}
export interface NearestNamed {
  layer: string;
  id: FeatureId;
  name: string;
  distanceM: number;
  bearingDeg: number;
}
export interface ContextEntry {
  city: NamedRef | null;
  district: NamedRef | null;
  nearestNamed: NearestNamed | null;
}
export interface ContextFile {
  layer: string;
  snapshotDate: string;
  features: Record<string, ContextEntry>;
}

/** around.json: for each feature, the nearest features of every layer in the scenario. */
export interface AroundFile {
  layer: string;
  snapshotDate: string;
  /** How many features are kept per layer. */
  count: number;
  /** Feature id, then layer id, then the nearest features, nearest first. */
  features: Record<string, Record<string, NeighborLink[]>>;
}

export interface SalienceFile {
  layer: string;
  snapshotDate: string;
  basis: 'population' | 'area' | 'distance-from-center';
  /** Feature ids, most salient first. */
  order: FeatureId[];
  ranks: Record<string, number>;
}

/**
 * hierarchy.json: parent and child links between the layers of a scenario. A child belongs to
 * the parent feature that contains its label point (the smallest one, where zones overlap).
 */
export interface HierarchyEntry {
  /** The feature of the parent layer this feature belongs to, or null. */
  parent: FeatureId | null;
  /** Child layer id, then the ids of this feature's children in that layer. */
  children: Record<string, FeatureId[]>;
}
export interface HierarchyFile {
  layer: string;
  snapshotDate: string;
  scenario: string;
  /** The layer that `parent` ids are in, or null when this layer has no parent layer. */
  parentLayer: string | null;
  /** The layers that `children` ids are in. */
  childLayers: string[];
  features: Record<string, HierarchyEntry>;
}

/**
 * (M4) filters.json: what a filter can narrow a layer by (docs/DESIGN.md section 13.3). Every
 * list of ids is made in the build step, so setting a filter is a lookup.
 */
export interface FiltersFile {
  layer: string;
  snapshotDate: string;
  /** By attribute value: the values of a field, most features first, and who has each. */
  fields: {
    field: string;
    label: string;
    values: { value: string; ids: FeatureId[] }[];
  }[];
  /** By containing zone: for a zone layer of the scenario, the features in each zone. */
  zones: {
    layerId: string;
    values: { id: FeatureId; label: string; ids: FeatureId[] }[];
  }[];
  /** By distance from a feature: the distances near.json was built for, in meters. */
  radiiM: number[];
}

/**
 * (M4) near.json, or `<cell>.near.json` in a split layer: for each feature, the features
 * within the largest radius, nearest first, and how many of them are within each radius.
 */
export interface NearEntry {
  ids: FeatureId[];
  /** In step with FiltersFile.radiiM: how many of `ids` are within that radius. */
  within: number[];
}
export interface NearFile {
  layer: string;
  snapshotDate?: string;
  cell?: string;
  radiiM: number[];
  features: Record<string, NearEntry>;
}

/** (M4) names.json of a split layer: every feature's id and label, for find by name. */
export interface NamesFile {
  layer: string;
  names: [FeatureId, string][];
}

/**
 * Everything the app holds for one layer. Since Milestone 4 the files are loaded when they
 * are needed (docs/DESIGN.md section 13.2), so each field starts empty and is filled in:
 * whole files for most layers, cell by cell for a split layer. `count` and `meta` are known
 * from the start.
 */
export interface LayerData {
  meta: LayerMeta;
  /** How many features the layer has. `features.size` is only how many have loaded. */
  count: number;
  /** True when the decoration is split by cell. */
  split: boolean;
  features: Map<FeatureId, IndexEntry>;
  neighbors: NeighborsFile;
  order: OrderFile;
  containment: ContainmentFile;
  context: ContextFile;
  salience: SalienceFile;
  around: AroundFile;
  hierarchy: HierarchyFile;
  /** (M4) What a filter can narrow the layer by. Empty until filters.json has loaded. */
  filters: FiltersFile;
  /** (M4) The features near each feature, for the filter by distance. */
  near: NearFile;
  /** (M4) The label of every feature that is known so far: all of them once names are loaded. */
  labels: Map<FeatureId, string>;
}

export interface ScenarioData {
  id: string;
  label: string;
  defaultFocusLayer: string;
  layerIds: string[];
  layers: Map<string, LayerData>;
  /** Union of the layer extents. */
  bbox: BBox;
  /** (M4) Loads the layers' files when they are needed. */
  store: DataStore;
}

export interface FeatureRef {
  layerId: string;
  id: FeatureId;
}
