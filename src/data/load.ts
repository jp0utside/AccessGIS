// Loads a scenario from the static snapshot and decoration files in public/data/.
// The app never queries county services here (see AGENTS.md, data rules).

import { scenarioDef } from './catalog';
import type {
  AroundFile,
  BBox,
  ContainmentFile,
  ContextFile,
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

export const DATA_ROOT = '/data';

export const fetchJSON: ReadJSON = async (relativePath) => {
  const res = await fetch(DATA_ROOT + '/' + relativePath);
  if (!res.ok) throw new Error('Could not load ' + relativePath + ' (' + res.status + ')');
  return res.json();
};

export async function loadLayer(id: string, read: ReadJSON = fetchJSON): Promise<LayerData> {
  const [meta, index, neighbors, order, containment, context, salience, around] =
    (await Promise.all(
      [
        'meta.json',
        'index.json',
        'neighbors.json',
        'order.json',
        'containment.json',
        'context.json',
        'salience.json',
        'around.json',
      ].map((name) => read(id + '/' + name)),
    )) as [
      LayerMeta,
      IndexFile,
      NeighborsFile,
      OrderFile,
      ContainmentFile,
      ContextFile,
      SalienceFile,
      AroundFile,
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
  };
}

export async function loadScenario(
  id: string | null | undefined,
  read: ReadJSON = fetchJSON,
): Promise<ScenarioData> {
  const def = scenarioDef(id);
  const loaded = await Promise.all(def.layerIds.map((layerId) => loadLayer(layerId, read)));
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
