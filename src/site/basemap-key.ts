// The ArcGIS basemap key (docs/DESIGN.md section 13.1). The site ships without a key: each
// visitor may enter their own, or go on without a basemap. The key is kept in the tab's
// sessionStorage and nowhere else. It is not a setting, so it is never in a profile, a shared
// link, a recording or an exported file, and it is never logged.

export const BASEMAP_KEY_STORAGE = 'map-lab.basemap.v1';

/** What the visitor chose: a key, no basemap, or nothing yet. */
export type BasemapChoice = { choice: 'key'; key: string } | { choice: 'none' };

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class BasemapKeyStore {
  /**
   * @param storage Returns the storage to use. A function, because even reading
   *   `window.sessionStorage` can throw when storage is blocked.
   */
  constructor(
    private readonly storage: () => StorageLike | null = () => globalThis.sessionStorage ?? null,
  ) {}

  /** False when the browser will not keep anything: the visitor is then never asked. */
  get available(): boolean {
    try {
      return this.storage() !== null;
    } catch {
      return false;
    }
  }

  /** The choice made in this tab, or null when none was made (or it cannot be read). */
  get(): BasemapChoice | null {
    try {
      const raw = this.storage()?.getItem(BASEMAP_KEY_STORAGE);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<{ choice: string; key: unknown }>;
      if (parsed.choice === 'none') return { choice: 'none' };
      if (parsed.choice === 'key' && typeof parsed.key === 'string' && parsed.key.trim()) {
        return { choice: 'key', key: parsed.key.trim() };
      }
      return null;
    } catch {
      return null;
    }
  }

  /** The key in use, or null. */
  key(): string | null {
    const choice = this.get();
    return choice?.choice === 'key' ? choice.key : null;
  }

  private write(choice: BasemapChoice): boolean {
    try {
      const storage = this.storage();
      if (!storage) return false;
      storage.setItem(BASEMAP_KEY_STORAGE, JSON.stringify(choice));
      return true;
    } catch {
      return false;
    }
  }

  /** Keep a key for this tab. False when the key is empty or the browser would not keep it. */
  setKey(key: string): boolean {
    const clean = key.trim();
    return clean !== '' && this.write({ choice: 'key', key: clean });
  }

  /** Go on without a basemap: the key, if there was one, is removed. */
  setNone(): boolean {
    return this.write({ choice: 'none' });
  }
}

/** The address the SDK loads the basemap from; the same one is used to check a key. */
export const BASEMAP_STYLE = 'arcgis/light-gray';
const STYLE_URL =
  'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/' + BASEMAP_STYLE;

/**
 * ok: the basemap service accepts the key. rejected: it said no (a wrong, expired or
 * restricted key). unreachable: no answer at all, so nothing is known about the key.
 */
export type KeyVerdict = 'ok' | 'rejected' | 'unreachable';

/**
 * Ask the basemap service whether it accepts a key, before the map is given it. A key the
 * service rejects is then never handed to the map, so the map cannot fail on it.
 */
export async function checkBasemapKey(
  key: string,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<KeyVerdict> {
  let response: Response;
  try {
    response = await fetcher(STYLE_URL + '?token=' + encodeURIComponent(key), {
      // Nothing about the visitor goes along: no cookies, no referring address.
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    return 'unreachable';
  }
  if (response.status >= 500) return 'unreachable';
  if (!response.ok) return 'rejected';
  try {
    // ArcGIS services can answer "200 OK" with an error in the body.
    const body = (await response.json()) as { error?: unknown } | null;
    return body && typeof body === 'object' && 'error' in body && body.error ? 'rejected' : 'ok';
  } catch {
    return 'rejected';
  }
}

/** Text for logs: the same text with the key taken out, so an error can never print it. */
export function withoutKey(text: unknown, key: string | null): string {
  const plain = text instanceof Error ? text.message : String(text);
  return key ? plain.split(key).join('[basemap key]') : plain;
}

export const BASEMAP_MESSAGES: Record<Exclude<KeyVerdict, 'ok'>, string> = {
  rejected:
    'The basemap key was not accepted by the basemap service, so it was removed. ' +
    'The map shows the county layers without a basemap.',
  unreachable:
    'The basemap service could not be reached. ' +
    'The map shows the county layers without a basemap.',
};
