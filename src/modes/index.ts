// The list of modes. Each entry makes a fresh mode, so every route starts with clean state.

import { createDirectionMode } from './direction';
import { createFocusRegionMode } from './focus-region';
import { createSegmentationMode } from './segmentation';
import type { Mode, ModeFactory } from './types';

export const MODE_FACTORIES: Record<string, ModeFactory> = {
  'focus-region': () => createFocusRegionMode(),
  segmentation: createSegmentationMode,
  direction: createDirectionMode,
};

export const MODE_IDS = Object.keys(MODE_FACTORIES);

export function createMode(id: string): Mode | null {
  return MODE_FACTORIES[id]?.() ?? null;
}
