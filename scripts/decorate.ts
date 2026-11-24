// Layer decoration: reads public/data/<layer>/features.geojson and writes the decoration files
// (docs/DESIGN.md section 4). Run with: npm run decorate   (or: npx tsx scripts/decorate.ts
// <scenario-id> ...  to decorate only some scenarios)
//
// Writes per layer and scenario: index.json, neighbors.json, order.json, containment.json,
// context.json, salience.json, around.json, hierarchy.json. Decoration depends on the other
// layers of the scenario, so a layer used by two scenarios is decorated once for each
// (decorationDir in src/data/catalog.ts). These files are build output: never edit them by hand.

import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCENARIOS,
  childLayersOf,
  decorationDir,
  layerDef,
  parentLayerOf,
} from '../src/data/catalog';
import type {
  AroundFile,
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
  buildHierarchy,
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

      const sizes: [string, number][] = [
        ['around.json', await writeJSON(dir, 'around.json', around)],
        ['index.json', await writeJSON(dir, 'index.json', index)],
        ['neighbors.json', await writeJSON(dir, 'neighbors.json', neighbors)],
        ['order.json', await writeJSON(dir, 'order.json', order)],
        ['containment.json', await writeJSON(dir, 'containment.json', containment)],
        ['context.json', await writeJSON(dir, 'context.json', context)],
        ['salience.json', await writeJSON(dir, 'salience.json', salience)],
      ];

      const noNeighbor = neighbors.sectorsOmitted
        ? 'not built'
        : Object.values(neighbors.features).filter((n) => Object.keys(n.sectors).length === 0)
            .length;
      const total = sizes.reduce((sum, [, size]) => sum + size, 0);
      console.log(
        `${l.id.padEnd(22)} features=${l.index.length} cells=${order.cells.length} ` +
          `largestCell=${Math.max(...order.cells.map((c) => c.featureIds.length))} ` +
          `withoutNeighbors=${noNeighbor} arrows=${Math.min(...links.map((x) => x.length))}-` +
          `${Math.max(...links.map((x) => x.length))} bridges=${bridges} ` +
          `salience=${salience.basis} files=${kb(total)} (${Date.now() - t0} ms)`,
      );
      for (const [name, size] of sizes) {
        if (size > LARGE_FILE_BYTES) {
          console.warn(`  LARGE: ${dir}/${name} is ${(size / 1024 / 1024).toFixed(1)} MB`);
        }
      }
    }

    // Hierarchy needs the containment of every layer, so it is written last.
    for (const l of layers) {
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
      await writeJSON(decorationDir(scenario.id, l.id), 'hierarchy.json', hierarchy);
      const entries = Object.values(hierarchy.features);
      const orphans = parentLayer ? entries.filter((e) => e.parent === null).length : 0;
      console.log(
        `${l.id.padEnd(22)} hierarchy: parent=${parentLayer ?? 'none'}` +
          (parentLayer ? ` withoutParent=${orphans}` : '') +
          ` children=${childLayers.join(', ') || 'none'}`,
      );
    }
    console.log(`Scenario ${scenario.id}: ${((Date.now() - scenarioStarted) / 1000).toFixed(1)} s`);
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

await main();
