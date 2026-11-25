// The data store (docs/DESIGN.md section 13.2). A page reads one small file first, the
// scenario's manifest, and every other decoration file waits until a mode or a command needs
// it. A large layer is split by cell, so only the cells near the focus are loaded.
//
// Loaded files are merged into the same LayerData objects the modes and commands have always
// read (`layer.context.features[id]`, `layer.order.sequences.reading`), so reading stays
// synchronous. What makes that safe is `ensure()`: before a command runs, the registry's gate
// asks the store for everything the command will read, and waits when something is missing.
//
// The app never queries county services here (see AGENTS.md, data rules).

import {
  CELL_FILES,
  ORDER_KINDS,
  type AroundFile,
  type CellAroundPart,
  type CellNeighborsPart,
  type CellPart,
  type ContainmentFile,
  type FiltersFile,
  type NamesFile,
  type NearFile,
  type ContextFile,
  type FeatureId,
  type HierarchyFile,
  type IndexFile,
  type LayerData,
  type ManifestLayer,
  type NeighborsFile,
  type OrderFile,
  type OrderSequence,
  type SalienceFile,
  type ScenarioData,
  type ScenarioManifest,
} from './types';

/** Reads one JSON file given its path under the data root, for example "libraries/meta.json". */
export type ReadJSON = (relativePath: string) => Promise<unknown>;

/**
 * A kind of fact about features.
 * - order: the layer's grid, cells and orders. Everything else needs it, so it comes first.
 * - core: name, place, attributes, containing city and district, the steps of each order.
 * - neighbors: the features next to a feature (the arrow picker's arrows).
 * - around: the nearest features of every layer.
 * - containment: the zones a feature is in.
 * - hierarchy: its parent zone and what is inside it.
 * - salience: which features to name first in an overview (always the whole layer).
 */
export type DataKind =
  | 'order'
  | 'core'
  | 'neighbors'
  | 'around'
  | 'containment'
  | 'hierarchy'
  | 'salience'
  // (M4, section 13.3) filters: what a filter can narrow the layer by. near: the features
  // within set distances of a feature. names: every feature's label, for find by name.
  | 'filters'
  | 'near'
  | 'names';

/** Facts of one kind about some features of a layer, or about all of them when `ids` is left out. */
export interface Need {
  layer: string;
  kind: DataKind;
  ids?: readonly (FeatureId | null | undefined)[];
}

const WHOLE_FILES: Record<Exclude<DataKind, 'order'>, string[]> = {
  core: ['index.json', 'context.json'],
  neighbors: ['neighbors.json'],
  around: ['around.json'],
  containment: ['containment.json'],
  hierarchy: ['hierarchy.json'],
  salience: ['salience.json'],
  filters: ['filters.json'],
  near: ['near.json'],
  // A small layer's names are in its index. A split layer has a file of names.
  names: ['index.json'],
};

/** Kinds that are one file for the whole layer, also when the layer is split by cell. */
const NEVER_SPLIT: Partial<Record<DataKind, string[]>> = {
  salience: ['salience.json'],
  filters: ['filters.json'],
  names: ['names.json'],
};

/** In a split layer these three kinds are in the cell's own part. */
const CELL_PART: Record<
  Exclude<DataKind, 'order' | 'salience' | 'filters' | 'names'>,
  keyof typeof CELL_FILES
> = {
  near: 'near',
  core: 'core',
  containment: 'core',
  hierarchy: 'core',
  neighbors: 'neighbors',
  around: 'around',
};

const emptySequence = (): OrderSequence => ({ cells: [], rows: {}, order: [], next: {}, prev: {} });

/** A layer with nothing loaded yet: what the manifest says, and empty places for the rest. */
export function emptyLayer(id: string, entry: ManifestLayer, scenarioId: string): LayerData {
  const base = { layer: id, snapshotDate: entry.meta.snapshotDate };
  return {
    meta: entry.meta,
    count: entry.count,
    split: entry.split,
    features: new Map(),
    neighbors: { ...base, ...entry.neighbors, features: {} },
    order: {
      ...base,
      cellSizeM: 0,
      bbox: entry.bbox,
      center: [(entry.bbox[0] + entry.bbox[2]) / 2, (entry.bbox[1] + entry.bbox[3]) / 2],
      gridCols: 0,
      gridRows: 0,
      features: {},
      order: [],
      cells: [],
      rowBandM: 0,
      sequences: { reading: emptySequence(), snake: emptySequence(), hilbert: emptySequence() },
    },
    containment: { ...base, features: {} },
    context: { ...base, features: {} },
    salience: { ...base, basis: 'distance-from-center', order: [], ranks: {} },
    around: { ...base, count: entry.aroundCount, features: {} },
    hierarchy: {
      ...base,
      scenario: scenarioId,
      parentLayer: entry.parentLayer,
      childLayers: entry.childLayers,
      features: {},
    },
    filters: { ...base, fields: [], zones: [], radiiM: [] },
    near: { ...base, radiiM: [], features: {} },
    labels: new Map(),
  };
}

/**
 * Put one loaded file into a layer. `name` is the file's path inside the layer's decoration
 * folder: "order.json", "context.json", "cells/c3r1.neighbors.json".
 */
export function applyFile(layer: LayerData, name: string, json: unknown): void {
  if (name.startsWith('cells/')) {
    if (name.endsWith('.neighbors.json')) {
      Object.assign(layer.neighbors.features, (json as CellNeighborsPart).features);
    } else if (name.endsWith('.around.json')) {
      Object.assign(layer.around.features, (json as CellAroundPart).features);
    } else if (name.endsWith('.near.json')) {
      const part = json as NearFile;
      layer.near.radiiM = part.radiiM;
      Object.assign(layer.near.features, part.features);
    } else {
      const part = json as CellPart;
      for (const entry of part.index) {
        layer.features.set(entry.id, entry);
        layer.labels.set(entry.id, entry.label);
      }
      Object.assign(layer.context.features, part.context);
      Object.assign(layer.containment.features, part.containment);
      Object.assign(layer.hierarchy.features, part.hierarchy);
      for (const [id, hilbert] of Object.entries(part.hilbert)) {
        layer.order.features[id] = { hilbert, cell: part.cell };
      }
      for (const kind of ORDER_KINDS) {
        Object.assign(layer.order.sequences[kind].next, part.hops[kind].next);
        Object.assign(layer.order.sequences[kind].prev, part.hops[kind].prev);
      }
    }
    return;
  }
  switch (name) {
    case 'order.json': {
      const order = json as OrderFile;
      Object.assign(layer.order, order);
      if (order.split) {
        // The skeleton leaves the per-feature entries to the cell parts. Which cell a feature
        // is in is known from the cells, so that much is filled in now.
        layer.order.features = {};
        for (const cell of order.cells) {
          for (const id of cell.featureIds) {
            layer.order.features[String(id)] = { hilbert: -1, cell: cell.id };
          }
        }
      }
      break;
    }
    case 'index.json':
      for (const entry of (json as IndexFile).features) {
        layer.features.set(entry.id, entry);
        layer.labels.set(entry.id, entry.label);
      }
      break;
    case 'filters.json':
      Object.assign(layer.filters, json as FiltersFile);
      break;
    case 'near.json':
      Object.assign(layer.near, json as NearFile);
      break;
    case 'names.json':
      for (const [id, label] of (json as NamesFile).names) layer.labels.set(id, label);
      break;
    case 'context.json':
      Object.assign(layer.context, json as ContextFile);
      break;
    case 'neighbors.json':
      Object.assign(layer.neighbors, json as NeighborsFile);
      break;
    case 'around.json':
      Object.assign(layer.around, json as AroundFile);
      break;
    case 'containment.json':
      Object.assign(layer.containment, json as ContainmentFile);
      break;
    case 'hierarchy.json':
      Object.assign(layer.hierarchy, json as HierarchyFile);
      break;
    case 'salience.json':
      Object.assign(layer.salience, json as SalienceFile);
      break;
    default:
      throw new Error('Not a decoration file: ' + name);
  }
}

/** Every decoration file of a layer, given its skeleton when the layer is split. */
export function allFiles(layer: LayerData): string[] {
  const whole = ['order.json', 'salience.json', 'filters.json'];
  if (!layer.split) return [...whole, ...Object.values(WHOLE_FILES).flat()].filter(unique);
  return [
    ...whole,
    'names.json',
    ...layer.order.cells.flatMap((cell) => Object.values(CELL_FILES).map((file) => file(cell.id))),
  ];
}
const unique = <T>(value: T, at: number, all: T[]): boolean => all.indexOf(value) === at;

export const manifestPath = (scenarioId: string): string => 'scenarios/' + scenarioId + '.json';

export interface LoadStats {
  /** Files asked for so far. */
  files: number;
}

export class DataStore {
  readonly scenario: ScenarioData;
  /** Path under the data root, to its load. A load that failed is taken out, so it can be tried again. */
  private readonly loads = new Map<string, Promise<void>>();
  private readonly done = new Set<string>();
  private readonly listeners = new Set<(layerId: string) => void>();

  private constructor(
    manifest: ScenarioManifest,
    private readonly dirs: Map<string, string>,
    layerIds: string[],
    defaultFocusLayer: string,
    label: string,
    private readonly read: ReadJSON,
  ) {
    const layers = new Map(
      layerIds.map((id) => [id, emptyLayer(id, manifest.layers[id]!, manifest.scenario)]),
    );
    this.scenario = {
      id: manifest.scenario,
      label,
      defaultFocusLayer,
      layerIds,
      layers,
      bbox: manifest.bbox,
      store: this,
    };
  }

  /** Read the manifest of a scenario. Nothing else is loaded yet. */
  static async open(
    def: { id: string; label: string; layerIds: string[]; defaultFocusLayer: string },
    read: ReadJSON,
  ): Promise<DataStore> {
    const manifest = (await read(manifestPath(def.id))) as ScenarioManifest;
    for (const id of def.layerIds) {
      if (!manifest.layers[id]) throw new Error('Layer ' + id + ' is not in the manifest.');
    }
    const dirs = new Map(def.layerIds.map((id) => [id, manifest.layers[id]!.dir]));
    return new DataStore(manifest, dirs, def.layerIds, def.defaultFocusLayer, def.label, read);
  }

  get stats(): LoadStats {
    return { files: this.loads.size };
  }

  /** Hear when more of a layer has loaded (the list mode fills in its lines). */
  onLoad(listener: (layerId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private layer(id: string): LayerData | null {
    return this.scenario.layers.get(id) ?? null;
  }

  private key(layerId: string, name: string): string {
    return this.dirs.get(layerId) + '/' + name;
  }

  /**
   * The files a need stands for, as far as that can be told now: for a split layer the cells
   * are only known once its order.json has loaded, so until then the answer is that file.
   */
  private filesOf(need: Need): { layerId: string; name: string }[] {
    const layer = this.layer(need.layer);
    if (!layer) return [];
    const order = { layerId: need.layer, name: 'order.json' };
    if (need.kind === 'order' || !this.done.has(this.key(need.layer, 'order.json'))) return [order];
    if (!layer.split) {
      return WHOLE_FILES[need.kind].map((name) => ({ layerId: need.layer, name }));
    }
    const whole = NEVER_SPLIT[need.kind];
    if (whole) return whole.map((name) => ({ layerId: need.layer, name }));
    const file = CELL_FILES[CELL_PART[need.kind as keyof typeof CELL_PART]];
    const cells =
      need.ids === undefined
        ? layer.order.cells.map((cell) => cell.id)
        : need.ids
            .map((id) =>
              id === null || id === undefined ? undefined : layer.order.features[String(id)]?.cell,
            )
            .filter((cell): cell is string => cell !== undefined)
            .filter(unique);
    return cells.map((cell) => ({ layerId: need.layer, name: file(cell) }));
  }

  /** The files that are needed and have not arrived. */
  private missing(needs: readonly Need[]): { layerId: string; name: string }[] {
    const out = new Map<string, { layerId: string; name: string }>();
    for (const need of needs) {
      // A need with an empty list of features asks for nothing.
      if (need.ids !== undefined && need.ids.every((id) => id === null || id === undefined))
        continue;
      for (const file of this.filesOf(need)) {
        const key = this.key(file.layerId, file.name);
        if (!this.done.has(key)) out.set(key, file);
      }
    }
    return [...out.values()];
  }

  private fetchFile(layerId: string, name: string): Promise<void> {
    const key = this.key(layerId, name);
    let load = this.loads.get(key);
    if (!load) {
      load = this.read(key).then(
        (json) => {
          applyFile(this.layer(layerId)!, name, json);
          this.done.add(key);
          for (const listener of [...this.listeners]) listener(layerId);
        },
        (error) => {
          this.loads.delete(key);
          throw error;
        },
      );
      this.loads.set(key, load);
    }
    return load;
  }

  /** True when everything asked for is here. */
  has(needs: readonly Need[]): boolean {
    return this.missing(needs).length === 0;
  }

  /**
   * Make sure everything a step will read has loaded. `needs` is asked again after every
   * load, because what is needed can depend on what has just arrived (the neighbors of a
   * feature say which other cells its arrows lead to). Returns null when nothing is missing,
   * so the usual case costs nothing and stays synchronous.
   */
  ensure(needs: () => readonly Need[]): Promise<void> | null {
    const first = this.missing(needs());
    if (first.length === 0) return null;
    return (async () => {
      let files = first;
      // A dozen rounds is far more than any chain of needs is long.
      for (let round = 0; files.length > 0 && round < 12; round++) {
        await Promise.all(files.map((file) => this.fetchFile(file.layerId, file.name)));
        files = this.missing(needs());
      }
    })();
  }

  /** Start loading what the next steps will need, without waiting for it. */
  prefetch(needs: () => readonly Need[]): void {
    this.ensure(needs)?.catch(() => undefined);
  }

  /** Load every file of every layer (tests, and the benchmark, which plan on the whole data). */
  async loadAll(): Promise<void> {
    const ids = this.scenario.layerIds;
    await Promise.all(ids.map((id) => this.fetchFile(id, 'order.json')));
    await Promise.all(
      ids.flatMap((id) => allFiles(this.layer(id)!).map((name) => this.fetchFile(id, name))),
    );
  }
}
