// Types for the static snapshots and decoration files in public/data/<layer>/.
// The files are written by scripts/snapshot.ts and scripts/decorate.ts (docs/DESIGN.md section 4).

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
export interface NeighborEntry {
  /** At most one neighbor per compass sector. */
  sectors: Partial<Record<Direction8, NeighborLink>>;
  /** Polygons only: every feature that shares a border, longest border first. */
  borders?: NeighborLink[];
}
export interface NeighborsFile {
  layer: string;
  snapshotDate: string;
  kind: 'nearest-per-sector' | 'shared-border';
  features: Record<string, NeighborEntry>;
}

export interface CellEntry {
  id: string;
  col: number;
  row: number;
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

export interface SalienceFile {
  layer: string;
  snapshotDate: string;
  basis: 'population' | 'area' | 'distance-from-center';
  /** Feature ids, most salient first. */
  order: FeatureId[];
  ranks: Record<string, number>;
}

/** Everything the app holds for one layer. */
export interface LayerData {
  meta: LayerMeta;
  features: Map<FeatureId, IndexEntry>;
  neighbors: NeighborsFile;
  order: OrderFile;
  containment: ContainmentFile;
  context: ContextFile;
  salience: SalienceFile;
}

export interface ScenarioData {
  id: string;
  label: string;
  defaultFocusLayer: string;
  layerIds: string[];
  layers: Map<string, LayerData>;
  /** Union of the layer extents. */
  bbox: BBox;
}

export interface FeatureRef {
  layerId: string;
  id: FeatureId;
}
