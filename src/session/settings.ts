// Stage settings: the global controls every stage shows.

import type { InputProfileId } from '../commands/types';
import { isProfileId } from '../input/profiles';

export type Verbosity = 'brief' | 'standard' | 'full';
export const VERBOSITIES: { id: Verbosity; label: string }[] = [
  { id: 'brief', label: 'Names only' },
  { id: 'standard', label: 'Standard' },
  { id: 'full', label: 'Full' },
];

export interface Settings {
  profile: InputProfileId;
  verbosity: Verbosity;
  /** Hide the map from sight while keeping it for assistive technology. */
  screenOff: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  profile: 'keyboard',
  verbosity: 'standard',
  screenOff: false,
};

export class SettingsStore {
  private value: Settings;
  private readonly listeners = new Set<(s: Settings) => void>();

  constructor(initial: Partial<Settings> = {}) {
    this.value = { ...DEFAULT_SETTINGS, ...initial };
  }

  get(): Settings {
    return this.value;
  }

  set(patch: Partial<Settings>): void {
    this.value = { ...this.value, ...patch };
    for (const listener of [...this.listeners]) listener(this.value);
  }

  subscribe(listener: (s: Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Settings can be set in the URL, so a stage setup can be linked and tested. */
export function settingsFromQuery(params: URLSearchParams): Partial<Settings> {
  const out: Partial<Settings> = {};
  const profile = params.get('input');
  if (isProfileId(profile)) out.profile = profile;
  const verbosity = params.get('verbosity');
  if (verbosity === 'brief' || verbosity === 'standard' || verbosity === 'full')
    out.verbosity = verbosity;
  if (params.get('screen') === 'off') out.screenOff = true;
  return out;
}
