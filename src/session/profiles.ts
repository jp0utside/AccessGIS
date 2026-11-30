// Settings profiles (docs/DESIGN.md section 11): a named copy of every stage setting, with the
// mode it was made in. Profiles are kept in localStorage when the browser allows it. Every
// access is guarded, because storage can be switched off, full or blocked; the URL, which
// always holds the current settings, is the fallback.

import { href } from '../site/paths';
import { sanitizeSettings, settingsToQuery, type Settings } from './settings';

export interface Profile {
  name: string;
  /** The mode the profile was saved in. Switching to it opens that mode. */
  mode: string;
  settings: Settings;
  /** ISO date and time. */
  savedAt: string;
}

export const PROFILES_KEY = 'map-lab.profiles.v1';
export const PROFILE_PARAM = 'profile';
const MAX_NAME = 40;

export function cleanProfileName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export class ProfileStore {
  /**
   * @param storage Returns the storage to use. It is a function because even reading
   *   `window.localStorage` can throw when storage is blocked.
   */
  constructor(
    private readonly storage: () => StorageLike | null = () => globalThis.localStorage ?? null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Saved profiles, oldest first. Empty when storage cannot be read or holds something else. */
  list(): Profile[] {
    try {
      const raw = this.storage()?.getItem(PROFILES_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: Profile[] = [];
      for (const entry of parsed as Partial<Profile>[]) {
        if (!entry || typeof entry.name !== 'string' || typeof entry.settings !== 'object')
          continue;
        const name = cleanProfileName(entry.name);
        if (!name || out.some((p) => p.name === name)) continue;
        out.push({
          name,
          mode: typeof entry.mode === 'string' ? entry.mode : '',
          // Stored settings are checked like any other input.
          settings: sanitizeSettings(entry.settings ?? {}),
          savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : '',
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  get(name: string): Profile | null {
    return this.list().find((p) => p.name === name) ?? null;
  }

  private write(profiles: Profile[]): boolean {
    try {
      const storage = this.storage();
      if (!storage) return false;
      storage.setItem(PROFILES_KEY, JSON.stringify(profiles));
      return true;
    } catch {
      return false;
    }
  }

  /** Save or replace a profile. False when the browser would not store it. */
  save(name: string, mode: string, settings: Settings): Profile | null {
    const clean = cleanProfileName(name);
    if (!clean) return null;
    const profile: Profile = {
      name: clean,
      mode,
      settings: sanitizeSettings(settings),
      savedAt: this.now().toISOString(),
    };
    const all = this.list();
    const at = all.findIndex((p) => p.name === clean);
    if (at === -1) all.push(profile);
    else all[at] = profile;
    return this.write(all) ? profile : null;
  }

  remove(name: string): boolean {
    const all = this.list();
    const rest = all.filter((p) => p.name !== name);
    return rest.length !== all.length && this.write(rest);
  }

  /** "Profile 1", "Profile 2": the first name not yet used. */
  nextName(): string {
    const names = new Set(this.list().map((p) => p.name));
    for (let n = 1; ; n++) {
      if (!names.has('Profile ' + n)) return 'Profile ' + n;
    }
  }
}

/** The address of a stage with these settings: what "share" hands out, and the fallback. */
export function profileUrl(
  origin: string,
  modeId: string,
  scenarioId: string,
  settings: Settings,
  name: string | null = null,
): string {
  const params = settingsToQuery(settings, new URLSearchParams({ scenario: scenarioId }));
  if (name) params.set(PROFILE_PARAM, name);
  return (
    origin + href('/modes/' + encodeURIComponent(modeId) + '/stage/') + '?' + params.toString()
  );
}

export function sameSettings(a: Settings, b: Settings): boolean {
  return JSON.stringify(sanitizeSettings(a)) === JSON.stringify(sanitizeSettings(b));
}
