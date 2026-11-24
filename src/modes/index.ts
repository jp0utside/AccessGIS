// The list of modes. Each entry makes a fresh mode, so every route starts with clean state.

import { createDirectionMode } from './direction';
import { createFocusRegionMode } from './focus-region';
import { createReadingOrderMode } from './reading-order';
import type { Mode, ModeFactory } from './types';

export const MODE_FACTORIES: Record<string, ModeFactory> = {
  'reading-order': createReadingOrderMode,
  direction: createDirectionMode,
  'focus-region': () => createFocusRegionMode(),
};

/** Old mode ids that still arrive in links. Their routes redirect to the new id. */
export const MODE_ALIASES: Record<string, string> = {
  segmentation: 'reading-order',
};

export const MODE_IDS = Object.keys(MODE_FACTORIES);

export function createMode(id: string): Mode | null {
  return MODE_FACTORIES[id]?.() ?? null;
}
