// Stage settings: one object holds every choice a person can make on a stage
// (docs/DESIGN.md section 11). It can be read from and written to a URL, and saved as a profile.

import type { CommandId, InputProfileId } from '../commands/types';
import { ORDER_KINDS, type OrderKind } from '../data/types';

export type Verbosity = 'brief' | 'standard' | 'full';
export const VERBOSITIES: { id: Verbosity; label: string }[] = [
  { id: 'brief', label: 'Names only' },
  { id: 'standard', label: 'Standard' },
  { id: 'full', label: 'Full' },
];

export const ORDER_LABELS: Record<OrderKind, string> = {
  reading: 'Reading order',
  snake: 'Snake',
  hilbert: 'Hilbert curve',
};

export type CursorSize = 'standard' | 'large';

/** The list mode: what is shown. */
export const LIST_VIEWS = ['both', 'list', 'map'] as const;
export type ListViewKind = (typeof LIST_VIEWS)[number];
export const LIST_VIEW_LABELS: Record<ListViewKind, string> = {
  both: 'List and map',
  list: 'List only',
  map: 'Map only',
};

/** The list mode: what the group headers are. */
export const LIST_GROUPS = ['zone', 'cell', 'none'] as const;
export type ListGroups = (typeof LIST_GROUPS)[number];
export const LIST_GROUP_LABELS: Record<ListGroups, string> = {
  zone: 'By city or district',
  cell: 'By cell',
  none: 'None',
};

/** Commands a press pattern can be mapped to. */
export const PATTERN_COMMANDS = [
  'menu.open',
  'mode.exit',
  'info.describe',
  'info.whereAmI',
  'scan.toggle',
  'mode.help',
] as const satisfies readonly CommandId[];
export type PatternCommand = (typeof PATTERN_COMMANDS)[number];
export const PATTERN_COMMAND_LABELS: Record<PatternCommand, string> = {
  'menu.open': 'Open the menu',
  'mode.exit': 'Leave the map',
  'info.describe': 'Describe',
  'info.whereAmI': 'Where am I',
  'scan.toggle': 'Pause or resume scanning',
  'mode.help': 'Help',
};

/**
 * (M4) Which input a multi-press pattern is made on. "any": every input, as before, so every
 * input waits for the window. "switch1" or "switch2": only that switch, which is the Space
 * key or the Enter key in every input profile; the other inputs then act at once.
 */
export const PATTERN_INPUTS = ['any', 'switch1', 'switch2'] as const;
export type PatternInput = (typeof PATTERN_INPUTS)[number];
export const PATTERN_INPUT_LABELS: Record<PatternInput, string> = {
  any: 'Every input',
  switch1: 'Space (switch 1) only',
  switch2: 'Enter (switch 2) only',
};
/** The key of a named input, as a key event names it. */
export const PATTERN_INPUT_KEYS: Record<Exclude<PatternInput, 'any'>, string> = {
  switch1: ' ',
  switch2: 'Enter',
};

/** True when a multi-press pattern can be made with this key under these settings. */
export function patternApplies(settings: Pick<Settings, 'multiInput'>, key: string): boolean {
  return settings.multiInput === 'any' || PATTERN_INPUT_KEYS[settings.multiInput] === key;
}

export interface Settings {
  profile: InputProfileId;
  verbosity: Verbosity;
  /** Hide the map from sight while keeping it for assistive technology. */
  screenOff: boolean;
  /** How cells and features are ordered. */
  order: OrderKind;
  /** False: the view cuts straight to the new place and never animates. */
  motion: boolean;
  /** A move longer than this share of the view width zooms out, pans and zooms back in. */
  jumpShare: number;
  /** One-switch auto-scan: milliseconds on each item. */
  scanMs: number;
  /** Focus and scan cursor size (docs/UI.md, S6). */
  cursor: CursorSize;
  /**
   * Arrow picker, switch profiles: a feature with more arrows than this is scanned in two
   * steps, compass groups first. 0 is never; 1 is in effect always.
   */
  arrowGroupOver: number;
  /** List mode: show the list beside the map, the list alone, or the map alone. */
  listView: ListViewKind;
  /** List mode: group headers by containing zone, by grid cell, or none. */
  listGroups: ListGroups;
  /** Ids of command menu items pinned to the top, in the order they were pinned. */
  pinned: string[];
  /** Ignore a press that starts within this many milliseconds of the last one. 0 is off. */
  debounceMs: number;
  /** A press must last this many milliseconds to count. 0 is off. */
  holdMs: number;
  /** A press held this long runs longHoldCommand. 0 is off. */
  longHoldMs: number;
  longHoldCommand: PatternCommand;
  /** This many presses inside multiWindowMs run multiCommand. 0 is off. */
  multiCount: number;
  multiWindowMs: number;
  multiCommand: PatternCommand;
  /** (M4) The input the multi-press pattern is made on. Only that input waits for the window. */
  multiInput: PatternInput;
}

export const DEFAULT_SETTINGS: Settings = {
  profile: 'keyboard',
  verbosity: 'standard',
  screenOff: false,
  order: 'reading',
  motion: true,
  jumpShare: 0.5,
  scanMs: 1500,
  cursor: 'standard',
  arrowGroupOver: 8,
  listView: 'both',
  listGroups: 'zone',
  pinned: [],
  // Input timing is all off by default.
  debounceMs: 0,
  holdMs: 0,
  longHoldMs: 0,
  longHoldCommand: 'menu.open',
  multiCount: 0,
  multiWindowMs: 1000,
  multiCommand: 'menu.open',
  multiInput: 'any',
};

/** The suggested long hold: one second opens the menu, which also gives a way out. */
export const SUGGESTED_LONG_HOLD_MS = 1000;

export const LIMITS = {
  jumpShare: { min: 0.1, max: 1 },
  scanMs: { min: 400, max: 6000 },
  arrowGroupOver: { min: 0, max: 30 },
  debounceMs: { min: 0, max: 2000 },
  holdMs: { min: 0, max: 2000 },
  longHoldMs: { min: 0, max: 5000 },
  multiCount: { min: 0, max: 5 },
  multiWindowMs: { min: 300, max: 5000 },
} as const;

const clamp = (value: number, { min, max }: { min: number; max: number }): number =>
  Math.min(max, Math.max(min, value));

/** Make any object into valid settings: unknown values fall back to the defaults. */
export function sanitizeSettings(input: Partial<Record<keyof Settings, unknown>>): Settings {
  const d = DEFAULT_SETTINGS;
  const num = (key: keyof typeof LIMITS, fallback: number): number => {
    const value = Number(input[key]);
    return input[key] !== undefined && input[key] !== null && Number.isFinite(value)
      ? clamp(value, LIMITS[key])
      : fallback;
  };
  const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
    options.includes(value as T) ? (value as T) : fallback;
  let multiCount = Math.round(num('multiCount', d.multiCount));
  // A "pattern" of one press would swallow every press.
  if (multiCount === 1) multiCount = 0;
  return {
    profile: oneOf(input.profile, ['keyboard', 'switch2', 'switch1'] as const, d.profile),
    verbosity: oneOf(input.verbosity, ['brief', 'standard', 'full'] as const, d.verbosity),
    screenOff: input.screenOff === true,
    order: oneOf(input.order, ORDER_KINDS, d.order),
    motion: input.motion !== false,
    jumpShare: num('jumpShare', d.jumpShare),
    scanMs: Math.round(num('scanMs', d.scanMs)),
    cursor: oneOf(input.cursor, ['standard', 'large'] as const, d.cursor),
    arrowGroupOver: Math.round(num('arrowGroupOver', d.arrowGroupOver)),
    listView: oneOf(input.listView, LIST_VIEWS, d.listView),
    listGroups: oneOf(input.listGroups, LIST_GROUPS, d.listGroups),
    pinned: Array.isArray(input.pinned)
      ? [...new Set(input.pinned.filter((p): p is string => typeof p === 'string' && p !== ''))]
      : [],
    debounceMs: Math.round(num('debounceMs', d.debounceMs)),
    holdMs: Math.round(num('holdMs', d.holdMs)),
    longHoldMs: Math.round(num('longHoldMs', d.longHoldMs)),
    longHoldCommand: oneOf(input.longHoldCommand, PATTERN_COMMANDS, d.longHoldCommand),
    multiCount,
    multiWindowMs: Math.round(num('multiWindowMs', d.multiWindowMs)),
    multiCommand: oneOf(input.multiCommand, PATTERN_COMMANDS, d.multiCommand),
    multiInput: oneOf(input.multiInput, PATTERN_INPUTS, d.multiInput),
  };
}

export class SettingsStore {
  private value: Settings;
  private readonly listeners = new Set<(s: Settings, previous: Settings) => void>();

  constructor(initial: Partial<Settings> = {}) {
    this.value = sanitizeSettings({ ...DEFAULT_SETTINGS, ...initial });
  }

  get(): Settings {
    return this.value;
  }

  set(patch: Partial<Settings>): void {
    const previous = this.value;
    this.value = sanitizeSettings({ ...previous, ...patch });
    for (const listener of [...this.listeners]) listener(this.value, previous);
  }

  subscribe(listener: (s: Settings, previous: Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

// ---------------------------------------------------------------------------
// Settings in the URL, so a setup can be linked, shared and tested.
// ---------------------------------------------------------------------------

/** URL parameter for each setting. A setting at its default is left out of the URL. */
const PARAMS: Record<keyof Settings, string> = {
  profile: 'input',
  verbosity: 'verbosity',
  screenOff: 'screen',
  order: 'order',
  motion: 'motion',
  jumpShare: 'jump',
  scanMs: 'scan',
  cursor: 'cursor',
  arrowGroupOver: 'group',
  listView: 'view',
  listGroups: 'headers',
  pinned: 'pin',
  debounceMs: 'debounce',
  holdMs: 'hold',
  longHoldMs: 'longhold',
  longHoldCommand: 'longholddo',
  multiCount: 'presses',
  multiWindowMs: 'presseswithin',
  multiCommand: 'pressesdo',
  multiInput: 'presseson',
};
export const SETTING_PARAMS: readonly string[] = Object.values(PARAMS);

export function settingsFromQuery(params: URLSearchParams): Partial<Settings> {
  const raw: Partial<Record<keyof Settings, unknown>> = {};
  for (const key of Object.keys(PARAMS) as (keyof Settings)[]) {
    const value = params.get(PARAMS[key]);
    if (value === null) continue;
    if (key === 'screenOff') raw[key] = value === 'off';
    else if (key === 'motion') raw[key] = value !== 'off';
    else if (key === 'pinned') raw[key] = value.split(',');
    else if (typeof DEFAULT_SETTINGS[key] === 'number') raw[key] = Number(value);
    else raw[key] = value;
  }
  // Only the settings named in the URL are returned; sanitize fills and checks them.
  const clean = sanitizeSettings(raw);
  const out: Partial<Settings> = {};
  for (const key of Object.keys(raw) as (keyof Settings)[]) {
    // A value that is not one of the choices is dropped, not replaced by the default.
    if (typeof raw[key] === 'string' && clean[key] !== raw[key]) continue;
    (out as Record<string, unknown>)[key] = clean[key];
  }
  return out;
}

/** Write settings into URL parameters, leaving other parameters as they are. */
export function settingsToQuery(
  settings: Settings,
  params: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  for (const key of Object.keys(PARAMS) as (keyof Settings)[]) {
    const name = PARAMS[key];
    const value = settings[key];
    const isDefault =
      key === 'pinned'
        ? settings.pinned.length === 0
        : // The input profile and verbosity are always written, as in Milestone 1.
          key !== 'profile' && key !== 'verbosity' && value === DEFAULT_SETTINGS[key];
    if (isDefault) params.delete(name);
    else if (key === 'screenOff') params.set(name, 'off');
    else if (key === 'motion') params.set(name, 'off');
    else if (key === 'pinned') params.set(name, settings.pinned.join(','));
    else params.set(name, String(value));
  }
  return params;
}
