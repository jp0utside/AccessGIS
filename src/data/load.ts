// Opens a scenario from the static snapshot and decoration files in public/data/.
// The app never queries county services here (see AGENTS.md, data rules).

import { DATA_ROOT } from '../site/paths';
import { scenarioDef } from './catalog';
import { DataStore, type ReadJSON } from './store';
import type { ScenarioData } from './types';

export type { ReadJSON };
export { DATA_ROOT };

export const fetchJSON: ReadJSON = async (relativePath) => {
  // A command, and what is said after it, waits for this file. The map's own code and tiles
  // do not, so the browser is asked to fetch this first.
  const res = await fetch(DATA_ROOT + '/' + relativePath, { priority: 'high' });
  if (!res.ok) throw new Error('Could not load ' + relativePath + ' (' + res.status + ')');
  return res.json();
};

/**
 * Open a scenario: read its manifest and nothing else. Every other file is loaded when a mode
 * or a command needs it (`scenario.store`, docs/DESIGN.md section 13.2).
 */
export async function openScenario(
  id: string | null | undefined,
  read: ReadJSON = fetchJSON,
): Promise<ScenarioData> {
  return (await DataStore.open(scenarioDef(id), read)).scenario;
}

/**
 * Open a scenario and load every file of it. For tests and the benchmark, which plan on the
 * whole data; a page uses openScenario.
 */
export async function loadScenario(
  id: string | null | undefined,
  read: ReadJSON = fetchJSON,
): Promise<ScenarioData> {
  const scenario = await openScenario(id, read);
  await scenario.store.loadAll();
  return scenario;
}
