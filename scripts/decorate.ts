// Layer decoration: reads public/data/<layer>/features.geojson and writes the decoration files
// beside it (docs/DESIGN.md section 4). Run with: npm run decorate
//
// Writes per layer: index.json, neighbors.json, order.json, containment.json, context.json,
// salience.json, around.json. These files are build output: never edit them by hand.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYERS, SCENARIOS, layerDef } from '../src/data/catalog';
import type {
  AroundFile,
  ContainmentFile,
  ContextFile,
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

async function writeJSON(layerId: string, name: string, value: unknown): Promise<void> {
  await writeFile(path.join(DATA_ROOT, layerId, name), JSON.stringify(value) + '\n');
}

async function main(): Promise<void> {
  const started = Date.now();
  const loaded = new Map<string, Loaded>();
  for (const def of LAYERS) {
    const dir = path.join(DATA_ROOT, def.id);
    const meta = await readJSON<LayerMeta>(path.join(dir, 'meta.json'));
    const fc = await readJSON<{ features: AnyFeature[] }>(path.join(dir, 'features.geojson'));
    const features = fc.features.filter((f) => f.geometry);
    loaded.set(def.id, { id: def.id, meta, features, index: buildIndex(def, features) });
  }

  // Decoration is per scenario: zones and named points come from the scenario's other layers.
  for (const scenario of SCENARIOS) {
    const layers = scenario.layerIds.map((id) => loaded.get(id)!);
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

      const neighbors: NeighborsFile =
        def.geometry === 'point'
          ? { ...base, kind: 'nearest-per-sector', features: pointNeighbors(l.index) }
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

      const containment: ContainmentFile = { ...base, features: {} };
      for (const f of l.index) containment.features[String(f.id)] = {};
      for (const zone of zones.values()) {
        if (zone.id === l.id) continue;
        const hits = containmentIn(l.index, l.features, zone);
        for (const [fid, hit] of Object.entries(hits)) containment.features[fid]![zone.id] = hit;
      }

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

      await writeJSON(l.id, 'around.json', around);
      await writeJSON(l.id, 'index.json', index);
      await writeJSON(l.id, 'neighbors.json', neighbors);
      await writeJSON(l.id, 'order.json', order);
      await writeJSON(l.id, 'containment.json', containment);
      await writeJSON(l.id, 'context.json', context);
      await writeJSON(l.id, 'salience.json', salience);

      const noNeighbor = Object.values(neighbors.features).filter(
        (n) => Object.keys(n.sectors).length === 0,
      ).length;
      console.log(
        `${l.id.padEnd(22)} features=${l.index.length} cells=${order.cells.length} ` +
          `largestCell=${Math.max(...order.cells.map((c) => c.featureIds.length))} ` +
          `withoutNeighbors=${noNeighbor} arrows=${Math.min(...links.map((x) => x.length))}-` +
          `${Math.max(...links.map((x) => x.length))} bridges=${bridges} ` +
          `salience=${salience.basis} (${Date.now() - t0} ms)`,
      );
    }
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

await main();
