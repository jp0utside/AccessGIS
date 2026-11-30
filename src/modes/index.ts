// The list of modes. Each entry makes a fresh mode, so every route starts with clean state.

import { createArrowPickerMode } from './arrow-picker';
import { createFocusRegionMode } from './focus-region';
import { createListMode } from './list';
import { createReadingOrderMode } from './reading-order';
import { MODE_ROUTE_ALIASES } from '../site/routes';
import type { Mode, ModeFactory } from './types';

export const MODE_FACTORIES: Record<string, ModeFactory> = {
  'reading-order': createReadingOrderMode,
  'arrow-picker': createArrowPickerMode,
  'focus-region': () => createFocusRegionMode(),
  list: createListMode,
};

/** Old mode ids that still arrive in links. Their routes redirect to the new id. */
export const MODE_ALIASES: Record<string, string> = MODE_ROUTE_ALIASES;

export const MODE_IDS = Object.keys(MODE_FACTORIES);

export function createMode(id: string): Mode | null {
  return MODE_FACTORIES[id]?.() ?? null;
}
