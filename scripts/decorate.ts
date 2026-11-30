// Layer decoration: reads public/data/<layer>/features.geojson and writes the decoration files
// (docs/DESIGN.md section 4). Run with: npm run decorate   (or: npx tsx scripts/decorate.ts
// <scenario-id> ...  to decorate only some scenarios)
//
// Writes per layer and scenario: index.json, neighbors.json, order.json, containment.json,
// context.json, salience.json, around.json, hierarchy.json. Decoration depends on the other
// layers of the scenario, so a layer used by two scenarios is decorated once for each
// (decorationDir in src/data/catalog.ts). These files are build output: never edit them by hand.
//
// A layer marked `large` is split by cell instead (docs/DESIGN.md section 13.2): order.json is
// a skeleton, and cells/<cell>.json, cells/<cell>.neighbors.json and cells/<cell>.around.json
// hold the rest, so a page loads only the cells it is near. Every scenario also gets a
// manifest, scenarios/<id>.json, which is the first file a page reads.

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCENARIOS,
  childLayersOf,
  decorationDir,
  layerDef,
  parentLayerOf,
} from '../src/data/catalog';
import {
  CELL_FILES,
  ORDER_KINDS,
  type CellAroundPart,
  type CellNeighborsPart,
  type FiltersFile,
  type NamesFile,
  type NearFile,
  type CellPart,
  type ManifestLayer,
  type ScenarioManifest,
} from '../src/data/types';
import type {
  AroundFile,
  BBox,
  ContainmentFile,
  ContextFile,
  HierarchyFile,
  IndexEntry,
  IndexFile,
  LayerMeta,
  NeighborsFile,
  OrderFile,
  SalienceFile,
} from '../src/data/types';
import {
  AROUND_COUNT,
  buildContext,
  buildFilters,
  buildHierarchy,
  buildNear,
  buildIndex,
  buildOrder,
  buildSalience,
  containmentIn,
  nearestIn,
  pointAdjacency,
  pointNeighbors,
  polygonAdjacency,
  polygonNeighbors,
  prepareZoneLayer,
  type AnyFeature,
  type PolyFeature,
  type ZoneLayer,
} from './decorate-lib';

const DATA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/data');

interface Loaded {
  id: string;
  meta: LayerMeta;
  features: AnyFeature[];
  index: IndexEntry[];
}

async function readJSON<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

/** Files larger than this are too large to load in a browser without a second thought. */
const LARGE_FILE_BYTES = 3 * 1024 * 1024;

async function writeJSON(dir: string, name: string, value: unknown): Promise<number> {
  const file = path.join(DATA_ROOT, dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value) + '\n');
  return (await stat(file)).size;
}

const kb = (bytes: number): string => (bytes / 1024).toFixed(0) + ' KB';

/** Everything decorated for one layer of a scenario, before it is written. */
interface Built {
  dir: string;
  index: IndexFile;
  neighbors: NeighborsFile;
  order: OrderFile;
  containment: ContainmentFile;
  context: ContextFile;
  salience: SalienceFile;
  around: AroundFile;
  filters: FiltersFile;
  near: NearFile;
  links: { via: string }[][];
  bridges: number;
  ms: number;
}

/**
 * Write a large layer split by cell (docs/DESIGN.md section 13.2). order.json becomes a
 * skeleton: the grid, the cells and the three orders, without the per-feature entries. Each
 * cell gets three parts: its features' own facts, their neighbors, and what is around them.
 * The whole-layer files a small layer has are removed, so nothing can load them by mistake.
 */
async function writeSplit(b: Built, hierarchy: HierarchyFile): Promise<[string, number][]> {
  const { dir, order } = b;
  await rm(path.join(DATA_ROOT, dir, 'cells'), { recursive: true, force: true });
  for (const name of [
    'index.json',
    'neighbors.json',
    'containment.json',
    'context.json',
    'around.json',
    'hierarchy.json',
  ]) {
    await rm(path.join(DATA_ROOT, dir, name), { force: true });
  }
  const sizes: [string, number][] = [];
  const byId = new Map(b.index.features.map((f) => [f.id, f]));
  const pick = <T>(all: Record<string, T>, ids: number[]): Record<string, T> =>
    Object.fromEntries(
      ids.filter((id) => String(id) in all).map((id) => [String(id), all[String(id)]!]),
    );

  for (const cell of order.cells) {
    const ids = cell.featureIds;
    const core: CellPart = {
      layer: order.layer,
      cell: cell.id,
      index: ids.map((id) => byId.get(id)!),
      hilbert: Object.fromEntries(
        ids.map((id) => [String(id), order.features[String(id)]!.hilbert]),
      ),
      context: pick(b.context.features, ids),
      containment: pick(b.containment.features, ids),
      hierarchy: pick(hierarchy.features, ids),
      hops: Object.fromEntries(
        ORDER_KINDS.map((kind) => [
          kind,
          {
            next: pick(order.sequences[kind].next, ids),
            prev: pick(order.sequences[kind].prev, ids),
          },
        ]),
      ) as CellPart['hops'],
    };
    const neighbors: CellNeighborsPart = {
      layer: order.layer,
      cell: cell.id,
      features: pick(b.neighbors.features, ids),
    };
    const around: CellAroundPart = {
      layer: order.layer,
      cell: cell.id,
      features: pick(b.around.features, ids),
    };
    const near: NearFile = {
      layer: order.layer,
      cell: cell.id,
      radiiM: b.near.radiiM,
      features: pick(b.near.features, ids),
    };
    for (const [kind, value] of [
      ['core', core],
      ['neighbors', neighbors],
      ['around', around],
      ['near', near],
    ] as const) {
      const name = CELL_FILES[kind](cell.id);
      sizes.push([name, await writeJSON(dir, name, value)]);
    }
  }

  // The city (or district) of every feature, so a list of the layer has its headers at once.
  const names: string[] = [];
  const of = order.order.map((id) => {
    const context = b.context.features[String(id)];
    const name = context?.city?.name ?? context?.district?.name ?? null;
    if (name === null) return -1;
    let at = names.indexOf(name);
    if (at === -1) at = names.push(name) - 1;
    return at;
  });
  const skeleton: OrderFile = {
    ...order,
    features: {},
    sequences: Object.fromEntries(
      ORDER_KINDS.map((kind) => [kind, { ...order.sequences[kind], next: {}, prev: {} }]),
    ) as OrderFile['sequences'],
    split: true,
    zones: { names, of },
  };
  sizes.push(['order.json', await writeJSON(dir, 'order.json', skeleton)]);
  sizes.push(['salience.json', await writeJSON(dir, 'salience.json', b.salience)]);
  sizes.push(['filters.json', await writeJSON(dir, 'filters.json', b.filters)]);
  // Every name, for find by name: the labels are otherwise spread over the cell parts.
  const labels: NamesFile = {
    layer: order.layer,
    names: b.index.features.map((f) => [f.id, f.label]),
  };
  sizes.push(['names.json', await writeJSON(dir, 'names.json', labels)]);
  return sizes;
}

async function main(): Promise<void> {
  const started = Date.now();
  const only = process.argv.slice(2);
  const scenarios = only.length ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS;
  if (scenarios.length === 0) {
    console.error(`No matching scenarios. Known ids: ${SCENARIOS.map((s) => s.id).join(', ')}`);
    process.exit(1);
  }
  const loaded = new Map<string, Loaded>();
  for (const id of new Set(scenarios.flatMap((s) => s.layerIds))) {
    const def = layerDef(id);
    const dir = path.join(DATA_ROOT, def.id);
    if (!existsSync(path.join(dir, 'features.geojson'))) {
      console.error(`No snapshot for ${id}. Run: npx tsx scripts/snapshot.ts ${id}`);
      process.exit(1);
    }
    const meta = await readJSON<LayerMeta>(path.join(dir, 'meta.json'));
    const fc = await readJSON<{ features: AnyFeature[] }>(path.join(dir, 'features.geojson'));
    const features = fc.features.filter((f) => f.geometry);
    loaded.set(def.id, { id: def.id, meta, features, index: buildIndex(def, features) });
  }

  // Decoration is per scenario: zones and named points come from the scenario's other layers.
  for (const scenario of scenarios) {
    const scenarioStarted = Date.now();
    console.log(`\nScenario ${scenario.id}`);
    const layers = scenario.layerIds.map((id) => loaded.get(id)!);
    const containmentOf = new Map<string, ContainmentFile['features']>();
    const zones = new Map<string, ZoneLayer>();
    for (const l of layers) {
      if (layerDef(l.id).geometry === 'polygon') {
        zones.set(l.id, prepareZoneLayer(l.id, l.index, l.features));
      }
    }
    const cityLayer = layers.find((l) => layerDef(l.id).zoneRole === 'city') ?? null;
    const districtLayer = layers.find((l) => layerDef(l.id).zoneRole === 'district') ?? null;
    const namedPoints = layers.filter(
      (l) => layerDef(l.id).geometry === 'point' && layerDef(l.id).named,
    );

    const built = new Map<string, Built>();
    for (const l of layers) {
      const def = layerDef(l.id);
      const t0 = Date.now();
      const base = { layer: l.id, snapshotDate: l.meta.snapshotDate };

      const index: IndexFile = { ...base, features: l.index };

      // A large layer gets no nearest neighbor per compass sector: finding them takes the
      // longest, they would make neighbors.json too large to load, and no mode moves by them.
      // Its arrows come from the adjacency below (docs/DESIGN.md section 12.7).
      const neighbors: NeighborsFile =
        def.geometry === 'point'
          ? def.large
            ? {
                ...base,
                kind: 'nearest-per-sector',
                sectorsOmitted: true,
                features: Object.fromEntries(
                  l.index.map((f) => [String(f.id), { sectors: {}, adjacent: [] }]),
                ),
              }
            : { ...base, kind: 'nearest-per-sector', features: pointNeighbors(l.index) }
          : {
              ...base,
              kind: 'shared-border',
              features: polygonNeighbors(l.index, l.features as PolyFeature[]),
            };

      // Adjacency for the arrow picker: every feature next to each feature, and every
      // feature reachable from every other one.
      const adjacency =
        def.geometry === 'point'
          ? pointAdjacency(l.index)
          : { adjacent: polygonAdjacency(l.index, neighbors.features), trimLinksOverM: undefined };
      for (const f of l.index) {
        neighbors.features[String(f.id)]!.adjacent = adjacency.adjacent.get(f.id) ?? [];
      }
      if (adjacency.trimLinksOverM !== undefined) {
        neighbors.trimLinksOverM = adjacency.trimLinksOverM;
      }
      const links = [...adjacency.adjacent.values()];
      const bridges = links.flat().filter((link) => link.via === 'bridge').length / 2;

      const dir = decorationDir(scenario.id, l.id);
      const containment: ContainmentFile = { ...base, features: {} };
      for (const f of l.index) containment.features[String(f.id)] = {};
      for (const zone of zones.values()) {
        if (zone.id === l.id) continue;
        const hits = containmentIn(l.index, l.features, zone);
        for (const [fid, hit] of Object.entries(hits)) containment.features[fid]![zone.id] = hit;
      }
      containmentOf.set(l.id, containment.features);

      const context: ContextFile = {
        ...base,
        features: buildContext(
          l.id,
          l.index,
          containment.features,
          cityLayer,
          districtLayer,
          namedPoints,
        ),
      };

      // A cell is described by the cities its features are in; a city layer by its own names.
      const placeOf = (id: number): string | null =>
        context.features[String(id)]?.city?.name ??
        (def.geometry === 'polygon' ? (l.index.find((f) => f.id === id)?.label ?? null) : null);
      const orderBody = buildOrder(def, l.index, placeOf);
      const order: OrderFile = { ...base, ...orderBody };

      const salience: SalienceFile = {
        ...base,
        ...buildSalience(def, l.index, l.features, order.center),
      };

      // What is around each feature, in every layer of the scenario (for info.around).
      const around: AroundFile = { ...base, count: AROUND_COUNT, features: {} };
      for (const f of l.index) around.features[String(f.id)] = {};
      for (const other of layers) {
        const nearest = nearestIn(l.index, other.index, other.id === l.id);
        for (const [fid, list] of Object.entries(nearest)) around.features[fid]![other.id] = list;
      }

      // What a filter can narrow the layer by, and who is near whom (section 13.3).
      // A layer can be narrowed to a zone of a layer above it: one it is a child of in the
      // scenario's hierarchy, directly or further up, or the city and district layers.
      const above = new Set<string>();
      for (let grew = true; grew;) {
        grew = false;
        for (const [parent, child] of scenario.hierarchy) {
          if ((child === l.id || above.has(child)) && !above.has(parent)) {
            above.add(parent);
            grew = true;
          }
        }
      }
      const zoneIds = [...zones.keys()].filter(
        (zoneId) => above.has(zoneId) || (layerDef(zoneId).zoneRole && def.geometry === 'point'),
      );
      const zoneLabels = new Map(
        zoneIds.map((zoneId) => [
          zoneId,
          new Map(loaded.get(zoneId)!.index.map((f) => [f.id, f.label])),
        ]),
      );
      const filters: FiltersFile = {
        ...base,
        ...buildFilters(def, l.index, containment.features, zoneLabels),
      };
      const near: NearFile = {
        ...base,
        radiiM: filters.radiiM,
        features: buildNear(l.index, filters.radiiM),
      };

      built.set(l.id, {
        dir,
        filters,
        near,
        index,
        neighbors,
        order,
        containment,
        context,
        salience,
        around,
        links,
        bridges,
        ms: Date.now() - t0,
      });
    }

    // Hierarchy needs the containment of every layer, so it is built last.
    const manifest: ScenarioManifest = {
      scenario: scenario.id,
      bbox: [Infinity, Infinity, -Infinity, -Infinity],
      layers: {},
    };
    for (const l of layers) {
      const def = layerDef(l.id);
      const b = built.get(l.id)!;
      const parentLayer = parentLayerOf(scenario, l.id);
      const childLayers = childLayersOf(scenario, l.id);
      const hierarchy: HierarchyFile = {
        layer: l.id,
        snapshotDate: l.meta.snapshotDate,
        scenario: scenario.id,
        parentLayer,
        childLayers,
        features: buildHierarchy(
          l.id,
          l.index,
          parentLayer,
          childLayers,
          (id) => containmentOf.get(id) ?? {},
        ),
      };

      const sizes = def.large
        ? await writeSplit(b, hierarchy)
        : ([
            ['around.json', await writeJSON(b.dir, 'around.json', b.around)],
            ['index.json', await writeJSON(b.dir, 'index.json', b.index)],
            ['neighbors.json', await writeJSON(b.dir, 'neighbors.json', b.neighbors)],
            ['order.json', await writeJSON(b.dir, 'order.json', b.order)],
            ['containment.json', await writeJSON(b.dir, 'containment.json', b.containment)],
            ['context.json', await writeJSON(b.dir, 'context.json', b.context)],
            ['salience.json', await writeJSON(b.dir, 'salience.json', b.salience)],
            ['hierarchy.json', await writeJSON(b.dir, 'hierarchy.json', hierarchy)],
            ['filters.json', await writeJSON(b.dir, 'filters.json', b.filters)],
            ['near.json', await writeJSON(b.dir, 'near.json', b.near)],
          ] satisfies [string, number][]);

      const box = b.order.bbox;
      manifest.bbox = [
        Math.min(manifest.bbox[0], box[0]),
        Math.min(manifest.bbox[1], box[1]),
        Math.max(manifest.bbox[2], box[2]),
        Math.max(manifest.bbox[3], box[3]),
      ] as BBox;
      manifest.layers[l.id] = {
        meta: l.meta,
        dir: b.dir,
        count: l.index.length,
        split: def.large === true,
        bbox: box,
        parentLayer,
        childLayers,
        neighbors: {
          kind: b.neighbors.kind,
          ...(b.neighbors.trimLinksOverM !== undefined
            ? { trimLinksOverM: b.neighbors.trimLinksOverM }
            : {}),
          ...(b.neighbors.sectorsOmitted ? { sectorsOmitted: true } : {}),
        },
        aroundCount: b.around.count,
      } satisfies ManifestLayer;

      const { neighbors, order, salience, links, bridges } = b;
      const noNeighbor = neighbors.sectorsOmitted
        ? 'not built'
        : Object.values(neighbors.features).filter((n) => Object.keys(n.sectors).length === 0)
            .length;
      const total = sizes.reduce((sum, [, size]) => sum + size, 0);
      const largest = sizes.reduce((a, c) => (c[1] > a[1] ? c : a));
      console.log(
        `${l.id.padEnd(22)} features=${l.index.length} cells=${order.cells.length} ` +
          `largestCell=${Math.max(...order.cells.map((c) => c.featureIds.length))} ` +
          `withoutNeighbors=${noNeighbor} arrows=${Math.min(...links.map((x) => x.length))}-` +
          `${Math.max(...links.map((x) => x.length))} bridges=${bridges} ` +
          `salience=${salience.basis} files=${sizes.length}, ${kb(total)}` +
          (def.large ? `, largest ${largest[0]} ${kb(largest[1])}` : '') +
          ` (${b.ms} ms)`,
      );
      for (const [name, size] of sizes) {
        if (size > LARGE_FILE_BYTES) {
          console.warn(`  LARGE: ${b.dir}/${name} is ${(size / 1024 / 1024).toFixed(1)} MB`);
        }
      }
      const entries = Object.values(hierarchy.features);
      const orphans = parentLayer ? entries.filter((e) => e.parent === null).length : 0;
      console.log(
        `${l.id.padEnd(22)} hierarchy: parent=${parentLayer ?? 'none'}` +
          (parentLayer ? ` withoutParent=${orphans}` : '') +
          ` children=${childLayers.join(', ') || 'none'}`,
      );
    }
    await writeJSON('scenarios', scenario.id + '.json', manifest);
    console.log(`Scenario ${scenario.id}: ${((Date.now() - scenarioStarted) / 1000).toFixed(1)} s`);
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

await main();
