// Reading the data files in tests, for the unit tests and the browser tests alike.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { allFiles, applyFile, emptyLayer } from '../../src/data/store';
import type { LayerData, ScenarioManifest } from '../../src/data/types';

export const DATA_DIR = path.resolve(process.cwd(), 'public/data');

const readSync = <T>(...parts: string[]): T =>
  JSON.parse(readFileSync(path.join(DATA_DIR, ...parts), 'utf8')) as T;

const assembled = new Map<string, LayerData>();
/** A layer put together from all its files on disk, the way the app's store does it. */
function assembleLayer(dir: string): LayerData {
  let layer = assembled.get(dir);
  if (layer) return layer;
  for (const file of readdirSync(path.join(DATA_DIR, 'scenarios'))) {
    const manifest = readSync<ScenarioManifest>('scenarios', file);
    for (const [id, entry] of Object.entries(manifest.layers)) {
      if (entry.dir !== dir) continue;
      layer = emptyLayer(id, entry, manifest.scenario);
      applyFile(layer, 'order.json', readSync(dir, 'order.json'));
      for (const name of allFiles(layer)) applyFile(layer, name, readSync(dir, name));
      assembled.set(dir, layer);
      return layer;
    }
  }
  throw new Error('No scenario manifest lists a layer in ' + dir);
}

/**
 * One decoration file of a layer, as tests have always read it. A large layer is split by
 * cell (docs/DESIGN.md section 13.2), so the file is not on disk: it is put together from the
 * parts, with the same code the app uses.
 */
export function readDecoration<T>(dir: string, file: string): T {
  if (existsSync(path.join(DATA_DIR, dir, file)) && file !== 'order.json') {
    return readSync<T>(dir, file);
  }
  const layer = assembleLayer(dir);
  switch (file) {
    case 'index.json':
      return {
        layer: layer.meta.id,
        snapshotDate: layer.meta.snapshotDate,
        features: [...layer.features.values()].sort((a, b) => a.id - b.id),
      } as T;
    case 'order.json':
      return layer.order as T;
    case 'neighbors.json':
      return layer.neighbors as T;
    case 'containment.json':
      return layer.containment as T;
    case 'context.json':
      return layer.context as T;
    case 'around.json':
      return layer.around as T;
    case 'hierarchy.json':
      return layer.hierarchy as T;
    case 'salience.json':
      return layer.salience as T;
    default:
      throw new Error('Not a decoration file: ' + file);
  }
}
