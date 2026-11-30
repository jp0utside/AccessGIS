// The layer catalog and scenarios. Shared by the build scripts and the app.
// Source of the list: docs/DATA.md. Naming rules here only phrase attribute values.

import type { FeatureId, LayerGeometry } from './types';

type Props = Record<string, unknown>;

export interface FieldSpec {
  field: string;
  /** Spoken before the value. Empty string: say the value alone. */
  label: string;
}

export interface LayerDef {
  id: string;
  name: string;
  noun: { one: string; many: string };
  geometry: LayerGeometry;
  /** Feature count recorded in docs/DATA.md. */
  expectedCount: number;
  url: string;
  /** Grid cell size for order.json. */
  cellSizeM: number;
  /**
   * Row band for the reading order: inside a cell, features whose points lie within this many
   * meters north to south of the row's first feature count as one row (docs/DESIGN.md section 4).
   */
  rowBandM: number;
  /** False when features have no name of their own (they are then never a "nearest named" place). */
  named: boolean;
  /** What this layer contributes to context.json for features of other layers. */
  zoneRole?: 'city' | 'district';
  salience: 'population' | 'area' | 'distance-from-center';
  label(props: Props, id: FeatureId): string;
  /** Attribute facts added at the `standard` and `full` description levels. */
  describe: { standard: FieldSpec[]; full: FieldSpec[] };
  /**
   * Fields of the service that the snapshot leaves out: they are never asked for, so they are
   * in no file of the lab (docs/DATA.md).
   */
  omitFields?: string[];
  /**
   * (M4) Attributes a filter can narrow the layer by (docs/DESIGN.md section 13.3). The label
   * is said before the value: "type Domestic".
   */
  filterFields?: FieldSpec[];
  /**
   * True for a layer too large to treat like the others (docs/DESIGN.md section 12.7). The
   * build step uses a spatial index for it, and it has more features than one request to the
   * service returns.
   */
  large?: boolean;
}

const BASE = 'https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services';

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** "SAN BRUNO MTN PARK " -> "San Bruno Mtn Park". */
export function titleCase(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/(^|[\s/(-])([a-z])/g, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
}

export const LAYERS: LayerDef[] = [
  {
    id: 'zip-areas',
    name: 'Zip Code Areas',
    noun: { one: 'zip code area', many: 'zip code areas' },
    geometry: 'polygon',
    expectedCount: 33,
    url: `${BASE}/Zip_Code_Areas/FeatureServer/0`,
    cellSizeM: 12000,
    rowBandM: 1500,
    named: true,
    salience: 'population',
    label: (p) => `Zip ${text(p.ZIP_CODE)}, ${text(p.PO_NAME)}`,
    describe: {
      standard: [{ field: 'POPULATION', label: 'Population' }],
      full: [
        { field: 'POPULATION', label: 'Population' },
        { field: 'SQMI', label: 'Square miles' },
        { field: 'POP_SQMI', label: 'People per square mile' },
      ],
    },
  },
  {
    id: 'zip-points',
    name: 'Zip Code Points',
    noun: { one: 'zip code point', many: 'zip code points' },
    geometry: 'point',
    expectedCount: 38,
    url: `${BASE}/Zip_Code_Points/FeatureServer/0`,
    cellSizeM: 10000,
    rowBandM: 1250,
    named: true,
    salience: 'distance-from-center',
    label: (p) => `Zip ${text(p.ZIP_CODE)}, ${text(p.PO_NAME)}`,
    filterFields: [
      { field: 'PO_NAME', label: 'Post office' },
      { field: 'ZIP_TYPE', label: 'Type' },
    ],
    describe: {
      standard: [{ field: 'ZIP_TYPE', label: '' }],
      full: [
        { field: 'ZIP_TYPE', label: '' },
        { field: 'POPULATION', label: 'Population' },
        { field: 'SQMI', label: 'Square miles' },
      ],
    },
  },
  {
    id: 'caltrain-stations',
    name: 'Caltrain Railway Stations',
    noun: { one: 'Caltrain station', many: 'Caltrain stations' },
    geometry: 'point',
    expectedCount: 33,
    url: `${BASE}/Caltrain_Railway_Stations/FeatureServer/0`,
    cellSizeM: 15000,
    rowBandM: 2000,
    // The service has no name field: only an object id.
    named: false,
    salience: 'distance-from-center',
    label: (_p, id) => `Caltrain station ${id}`,
    describe: { standard: [], full: [] },
  },
  {
    id: 'libraries',
    name: 'Libraries',
    noun: { one: 'library', many: 'libraries' },
    geometry: 'point',
    expectedCount: 34,
    url: `${BASE}/Libraries/FeatureServer/0`,
    cellSizeM: 8000,
    rowBandM: 1000,
    named: true,
    salience: 'distance-from-center',
    label: (p) => text(p.Name),
    filterFields: [{ field: 'City', label: 'City' }],
    describe: {
      standard: [
        { field: 'Address', label: '' },
        { field: 'City', label: '' },
      ],
      full: [
        { field: 'Address', label: '' },
        { field: 'City', label: '' },
        { field: 'Zip', label: 'Zip' },
        { field: 'Website', label: 'Website' },
      ],
    },
  },
  {
    id: 'supervisor-districts',
    name: 'Supervisor Districts',
    noun: { one: 'supervisor district', many: 'supervisor districts' },
    geometry: 'polygon',
    expectedCount: 5,
    url: `${BASE}/Supervisor_Districts/FeatureServer/0`,
    cellSizeM: 30000,
    rowBandM: 4000,
    named: true,
    zoneRole: 'district',
    salience: 'area',
    label: (p) => `District ${text(p.District)}`,
    describe: {
      standard: [{ field: 'Supervisor', label: 'Supervisor' }],
      full: [
        { field: 'Supervisor', label: 'Supervisor' },
        { field: 'LandArea', label: 'Land area in square miles' },
      ],
    },
  },
  {
    id: 'cities',
    name: 'City Boundaries SMC',
    noun: { one: 'city or community', many: 'cities and communities' },
    geometry: 'polygon',
    expectedCount: 55,
    url: `${BASE}/City_Boundaries_SMC/FeatureServer/0`,
    cellSizeM: 10000,
    rowBandM: 1250,
    named: true,
    zoneRole: 'city',
    salience: 'area',
    label: (p) => {
      const name = titleCase(text(p.COMMONNAME));
      if (Number(p.UNINCORPORATED) !== 1 || /unincorporated/i.test(name)) return name;
      return `${name} (unincorporated)`;
    },
    describe: { standard: [], full: [{ field: 'ABBREVIATION', label: 'Abbreviation' }] },
  },
  // Layers of the later scenarios (docs/DATA.md).
  {
    id: 'census-tracts',
    name: 'Census Tracts',
    noun: { one: 'census tract', many: 'census tracts' },
    geometry: 'polygon',
    expectedCount: 173,
    url: `${BASE}/Census_Tracts/FeatureServer/0`,
    cellSizeM: 10000,
    rowBandM: 1250,
    named: true,
    salience: 'area',
    label: (p) => `Tract ${tractName(text(p.TRACTCE))}`,
    describe: {
      standard: [],
      full: [{ field: 'GEOID', label: 'Census id' }],
    },
  },
  {
    id: 'block-groups',
    name: 'Census Block Groups',
    noun: { one: 'block group', many: 'block groups' },
    geometry: 'polygon',
    expectedCount: 499,
    url: `${BASE}/Census_Block_Groups/FeatureServer/0`,
    cellSizeM: 6000,
    rowBandM: 750,
    named: true,
    salience: 'area',
    label: (p) => `Block group ${text(p.BLKGRPCE)}, tract ${tractName(text(p.TRACTCE))}`,
    describe: {
      standard: [],
      full: [{ field: 'GEOID', label: 'Census id' }],
    },
  },
  {
    id: 'wells',
    name: 'Wells',
    noun: { one: 'well', many: 'wells' },
    geometry: 'point',
    expectedCount: 5673,
    url: `${BASE}/Wells/FeatureServer/0`,
    cellSizeM: 4000,
    rowBandM: 500,
    // Wells are told apart by number only: see omitFields.
    named: false,
    salience: 'distance-from-center',
    large: true,
    // APN is a parcel number. Name is in most cases a street address, Comments is free text
    // that sometimes names an owner, and the rest are not needed either. The lab needs where
    // the wells are, not whose they are.
    omitFields: ['APN', 'Name', 'Comments', 'PermitNumber', 'Driller', 'TempLink'],
    label: (_p, id) => `Well ${id}`,
    filterFields: [{ field: 'Type', label: 'Type' }],
    describe: {
      standard: [{ field: 'Type', label: 'Type' }],
      full: [
        { field: 'Type', label: 'Type' },
        { field: 'Diameter', label: 'Diameter' },
        { field: 'DTW', label: 'Depth to water' },
        { field: 'TD', label: 'Total depth' },
      ],
    },
  },
];

/** "600100" -> "6001", "601902" -> "6019.02": a census tract code as it is written. */
export function tractName(code: string): string {
  const digits = code.trim();
  if (!/^\d{6}$/.test(digits)) return digits;
  const whole = String(Number(digits.slice(0, 4)));
  return digits.endsWith('00') ? whole : whole + '.' + digits.slice(4);
}

/** Said for a feature that has no value in a field a filter narrows by. */
export const NO_VALUE = 'Not given';

const MILE_M = 1609.344;
/**
 * The distances of the filter "near this place", in meters. They are fixed per layer, so the
 * build step can work out who is within each (near.json). A large layer is dense, so its
 * distances are shorter.
 */
export function nearRadiiM(def: LayerDef): number[] {
  return (def.large ? [0.1, 0.25, 0.5, 1] : [1, 2, 5, 10]).map((miles) => miles * MILE_M);
}

export function layerDef(id: string): LayerDef {
  const def = LAYERS.find((l) => l.id === id);
  if (!def) throw new Error(`Unknown layer: ${id}`);
  return def;
}

export interface ScenarioDef {
  id: string;
  label: string;
  layerIds: string[];
  defaultFocusLayer: string;
  /**
   * Zone hierarchy (docs/DESIGN.md section 4, hierarchy.json): pairs of parent layer and child
   * layer. A child belongs to the parent feature that contains its label point. A layer can be
   * the child of several layers; the first pair that names it gives the parent that
   * focus.parent goes to.
   */
  hierarchy: [parent: string, child: string][];
}

export const SCENARIOS: ScenarioDef[] = [
  {
    id: 'starter',
    label: 'Starter: libraries, stations, zip codes, cities and districts',
    layerIds: [
      'libraries',
      'caltrain-stations',
      'zip-points',
      'zip-areas',
      'cities',
      'supervisor-districts',
    ],
    defaultFocusLayer: 'libraries',
    // A district contains cities and zip code areas; a zone contains the points inside it.
    hierarchy: [
      ['supervisor-districts', 'cities'],
      ['supervisor-districts', 'zip-areas'],
      ['cities', 'libraries'],
      ['cities', 'caltrain-stations'],
      ['zip-areas', 'zip-points'],
      ['cities', 'zip-points'],
      ['zip-areas', 'libraries'],
      ['zip-areas', 'caltrain-stations'],
    ],
  },
  {
    id: 'nested',
    label: 'Nested: census tracts and the block groups inside them',
    layerIds: ['census-tracts', 'block-groups'],
    defaultFocusLayer: 'census-tracts',
    hierarchy: [['census-tracts', 'block-groups']],
  },
  {
    id: 'wells',
    label: 'Wells: a large layer of 5,673 points, with cities and districts',
    layerIds: ['wells', 'cities', 'supervisor-districts'],
    defaultFocusLayer: 'wells',
    hierarchy: [
      ['supervisor-districts', 'cities'],
      ['cities', 'wells'],
    ],
  },
];

/** The parent layer focus.parent goes to from a layer in a scenario, or null. */
export function parentLayerOf(scenario: ScenarioDef, layerId: string): string | null {
  return scenario.hierarchy.find(([, child]) => child === layerId)?.[0] ?? null;
}

/** The child layers of a layer in a scenario, in the order the scenario lists them. */
export function childLayersOf(scenario: ScenarioDef, layerId: string): string[] {
  return scenario.hierarchy.filter(([parent]) => parent === layerId).map(([, child]) => child);
}

/**
 * Where a layer's decoration files are, under the data root. Decoration depends on the other
 * layers of the scenario, so a layer used by two scenarios is decorated twice: in its own
 * folder for the first scenario that lists it, and in a folder per scenario after that. The
 * snapshot (features.geojson, meta.json) is always in the layer's own folder.
 */
export function decorationDir(scenarioId: string, layerId: string): string {
  const home = SCENARIOS.find((s) => s.layerIds.includes(layerId));
  return !home || home.id === scenarioId ? layerId : layerId + '/in-' + scenarioId;
}

export function scenarioDef(id: string | null | undefined): ScenarioDef {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]!;
}
