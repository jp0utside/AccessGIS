// Loads a scenario from the static snapshot and decoration files in public/data/.
// The app never queries county services here (see AGENTS.md, data rules).

import { DATA_ROOT } from '../site/paths';
import { decorationDir, scenarioDef } from './catalog';
import type {
  AroundFile,
  BBox,
  ContainmentFile,
  ContextFile,
  HierarchyFile,
  IndexFile,
  LayerData,
  LayerMeta,
  NeighborsFile,
  OrderFile,
  SalienceFile,
  ScenarioData,
} from './types';

/** Reads one JSON file given its path under the data root, for example "libraries/meta.json". */
export type ReadJSON = (relativePath: string) => Promise<unknown>;

export { DATA_ROOT };

export const fetchJSON: ReadJSON = async (relativePath) => {
  const res = await fetch(DATA_ROOT + '/' + relativePath);
  if (!res.ok) throw new Error('Could not load ' + relativePath + ' (' + res.status + ')');
  return res.json();
};

export async function loadLayer(
  id: string,
  read: ReadJSON = fetchJSON,
  scenarioId: string = scenarioDef(null).id,
): Promise<LayerData> {
  // The snapshot's meta.json is in the layer's folder; decoration is per scenario.
  const dir = decorationDir(scenarioId, id);
  const [meta, index, neighbors, order, containment, context, salience, around, hierarchy] =
    (await Promise.all([
      read(id + '/meta.json'),
      ...[
        'index.json',
        'neighbors.json',
        'order.json',
        'containment.json',
        'context.json',
        'salience.json',
        'around.json',
        'hierarchy.json',
      ].map((name) => read(dir + '/' + name)),
    ])) as [
      LayerMeta,
      IndexFile,
      NeighborsFile,
      OrderFile,
      ContainmentFile,
      ContextFile,
      SalienceFile,
      AroundFile,
      HierarchyFile,
    ];
  return {
    meta,
    features: new Map(index.features.map((f) => [f.id, f])),
    neighbors,
    order,
    containment,
    context,
    salience,
    around,
    hierarchy,
  };
}

export async function loadScenario(
  id: string | null | undefined,
  read: ReadJSON = fetchJSON,
): Promise<ScenarioData> {
  const def = scenarioDef(id);
  const loaded = await Promise.all(def.layerIds.map((layerId) => loadLayer(layerId, read, def.id)));
  const layers = new Map(def.layerIds.map((layerId, i) => [layerId, loaded[i]!]));
  const bbox: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const layer of loaded) {
    const b = layer.order.bbox;
    bbox[0] = Math.min(bbox[0], b[0]);
    bbox[1] = Math.min(bbox[1], b[1]);
    bbox[2] = Math.max(bbox[2], b[2]);
    bbox[3] = Math.max(bbox[3], b[3]);
  }
  return {
    id: def.id,
    label: def.label,
    defaultFocusLayer: def.defaultFocusLayer,
    layerIds: def.layerIds,
    layers,
    bbox,
  };
}
