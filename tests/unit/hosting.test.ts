// Hosting without a key in the code (docs/DESIGN.md section 13.1): the key store, the check of
// a key with the basemap service, the scan of the build output, and the places a key must
// never reach.

import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KEY_SHAPED,
  OLD_VARIABLE,
  localSecrets,
  scanBuild,
  scanText,
} from '../../scripts/check-build';
import { MODE_ALIASES, MODE_IDS } from '../../src/modes';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { ProfileStore, PROFILES_KEY, profileUrl } from '../../src/session/profiles';
import { RECORDING_KEY, SessionRecorder, summarize, watchStage } from '../../src/session/recorder';
import {
  DEFAULT_SETTINGS,
  SETTING_PARAMS,
  sanitizeSettings,
  settingsToQuery,
} from '../../src/session/settings';
import {
  BASEMAP_KEY_STORAGE,
  BasemapKeyStore,
  checkBasemapKey,
  withoutKey,
} from '../../src/site/basemap-key';
import { exampleUrl, keyUrl, modeUrl, routeOf, stageUrl } from '../../src/site/paths';
import { MODE_ROUTE_ALIASES, MODE_ROUTE_IDS, routeFolders } from '../../src/site/routes';
import { makeHarness, type Harness } from './helpers';

/** A made-up key of the right shape. It is put together here so no file holds one. */
const FAKE_KEY = 'AAPK' + 'f4k3'.repeat(12) + '-not-a-real-key';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

let h: Harness | null = null;
afterEach(() => {
  h?.dispose();
  h = null;
  vi.restoreAllMocks();
});

describe('basemap key store', () => {
  it('has no choice at first, then keeps a key or "no basemap" for the tab', () => {
    const storage = memoryStorage();
    const store = new BasemapKeyStore(() => storage);
    expect(store.available).toBe(true);
    expect(store.get()).toBeNull();
    expect(store.key()).toBeNull();

    expect(store.setKey('  ' + FAKE_KEY + '  ')).toBe(true);
    expect(store.get()).toEqual({ choice: 'key', key: FAKE_KEY });
    expect(store.key()).toBe(FAKE_KEY);
    // One entry, under the store's own name.
    expect([...storage.data.keys()]).toEqual([BASEMAP_KEY_STORAGE]);

    expect(store.setNone()).toBe(true);
    expect(store.get()).toEqual({ choice: 'none' });
    expect(store.key()).toBeNull();
    expect(storage.data.get(BASEMAP_KEY_STORAGE)).not.toContain(FAKE_KEY);
  });

  it('refuses an empty key and reads broken storage as no choice', () => {
    const storage = memoryStorage({ [BASEMAP_KEY_STORAGE]: '{not json' });
    const store = new BasemapKeyStore(() => storage);
    expect(store.get()).toBeNull();
    expect(store.setKey('   ')).toBe(false);
    storage.data.set(BASEMAP_KEY_STORAGE, JSON.stringify({ choice: 'key', key: 7 }));
    expect(store.get()).toBeNull();
  });

  it('works when the browser blocks storage: nothing is kept and nothing throws', () => {
    const blocked = new BasemapKeyStore(() => {
      throw new Error('blocked');
    });
    expect(blocked.available).toBe(false);
    expect(blocked.get()).toBeNull();
    expect(blocked.setKey(FAKE_KEY)).toBe(false);
    expect(blocked.setNone()).toBe(false);
    expect(new BasemapKeyStore(() => null).available).toBe(false);
  });
});

describe('checking a key with the basemap service', () => {
  const answer = (status: number, body: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

  it('accepts a key the service accepts', async () => {
    const seen: string[] = [];
    const verdict = await checkBasemapKey(FAKE_KEY, (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ version: 8, sources: {}, layers: [] }));
    }) as typeof fetch);
    expect(verdict).toBe('ok');
    // One request, to the basemap service and nowhere else.
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!).hostname).toBe('basemapstyles-api.arcgis.com');
  });

  it('calls a refused key rejected, whichever way the service says so', async () => {
    expect(await checkBasemapKey(FAKE_KEY, answer(401, { error: { code: 401 } }))).toBe('rejected');
    expect(await checkBasemapKey(FAKE_KEY, answer(403, {}))).toBe('rejected');
    // ArcGIS services can say "200 OK" with an error inside.
    expect(await checkBasemapKey(FAKE_KEY, answer(200, { error: { code: 498 } }))).toBe('rejected');
  });

  it('calls no answer unreachable, which says nothing about the key', async () => {
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await checkBasemapKey(FAKE_KEY, offline)).toBe('unreachable');
    expect(await checkBasemapKey(FAKE_KEY, answer(503, {}))).toBe('unreachable');
  });

  it('takes the key out of any text that is logged', () => {
    const error = new Error('Request failed: https://example.test/style?token=' + FAKE_KEY);
    expect(withoutKey(error, FAKE_KEY)).toBe(
      'Request failed: https://example.test/style?token=[basemap key]',
    );
    expect(withoutKey('plain text', null)).toBe('plain text');
  });
});

describe('the key is never where it could travel', () => {
  it('is not a setting, so it is in no settings object and no address', () => {
    const settings = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      apiKey: FAKE_KEY,
      key: FAKE_KEY,
    } as never);
    expect(JSON.stringify(settings)).not.toContain(FAKE_KEY);
    expect(Object.keys(settings).join(' ')).not.toMatch(/key|token|basemap/i);
    expect(SETTING_PARAMS.join(' ')).not.toMatch(/key|token|basemap/i);
    expect(settingsToQuery(settings).toString()).not.toContain(FAKE_KEY);
  });

  it('is not in a saved profile or a shared profile link', () => {
    const session = memoryStorage();
    const local = memoryStorage();
    new BasemapKeyStore(() => session).setKey(FAKE_KEY);
    const profiles = new ProfileStore(() => local);
    profiles.save('Commute', 'list', { ...DEFAULT_SETTINGS, apiKey: FAKE_KEY } as never);
    expect(local.data.get(PROFILES_KEY)).toBeDefined();
    expect(local.data.get(PROFILES_KEY)).not.toContain(FAKE_KEY);
    const link = profileUrl('https://lab.test', 'list', 'wells', DEFAULT_SETTINGS, 'Commute');
    expect(link).not.toContain(FAKE_KEY);
    const names = [...new URL(link).searchParams.keys()];
    expect(names.join(' ')).not.toMatch(/key|token|basemap/i);
  });

  it('is not in a recorded session, its stored copy, or the files saved from it', async () => {
    h = await makeHarness();
    const session = memoryStorage();
    new BasemapKeyStore(() => session).setKey(FAKE_KEY);
    // The recorder shares the tab's storage with the key.
    const recorder = new SessionRecorder(() => session);
    watchStage(recorder, h.ctx);
    recorder.start();
    recorder.add({
      type: 'page',
      mode: 'reading-order',
      scenario: 'starter',
      layer: 'libraries',
      settings: h.ctx.settings.get(),
    });
    h.manager.enter(createReadingOrderMode());
    h.press('ArrowRight');
    h.press('Enter');
    h.press('m');
    h.ctx.registry.run('menu.select', { itemId: 'settings' });
    h.ctx.settings.set({ verbosity: 'full' });
    recorder.stop();
    const recording = recorder.recording!;
    expect(recording.events.length).toBeGreaterThan(5);
    // What "Save the session (JSON)" and "Save the summary (text)" hand out.
    expect(JSON.stringify(recording, null, 2)).not.toContain(FAKE_KEY);
    expect(summarize(recording)).not.toContain(FAKE_KEY);
    expect(session.data.get(RECORDING_KEY)).not.toContain(FAKE_KEY);
    // The key is still where it belongs, and only there.
    expect(session.data.get(BASEMAP_KEY_STORAGE)).toContain(FAKE_KEY);
  });

  it('is not logged when a key is stored, used or refused', async () => {
    const logged: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    const store = new BasemapKeyStore(() => memoryStorage());
    store.setKey(FAKE_KEY);
    store.key();
    await checkBasemapKey(
      FAKE_KEY,
      (async () => new Response('{}', { status: 401 })) as typeof fetch,
    );
    await checkBasemapKey(FAKE_KEY, (async () => {
      throw new Error('no network for ' + FAKE_KEY);
    }) as typeof fetch);
    store.setNone();
    expect(JSON.stringify(logged)).not.toContain(FAKE_KEY);
  });
});

describe('the build output is checked for keys', () => {
  it('finds a key-shaped string, the old variable name and a local secret', () => {
    expect(scanText('a.js', 'const k = "' + FAKE_KEY + '";')).toEqual([
      { file: 'a.js', kind: 'key-shaped string' },
    ]);
    expect(scanText('b.js', 'import.meta.env.' + OLD_VARIABLE)).toEqual([
      { file: 'b.js', kind: 'old key variable' },
    ]);
    expect(scanText('c.js', 'x="0123456789abcdefXYZ"', ['0123456789abcdefXYZ'])).toEqual([
      { file: 'c.js', kind: 'value from a local .env file' },
    ]);
    expect(scanText('d.js', 'const apiKey = options.apiKey ?? null;')).toEqual([]);
    // Short look-alikes are not keys.
    expect(KEY_SHAPED.test('AAPK')).toBe(false);
    expect(KEY_SHAPED.test('AAPT' + 'x'.repeat(120))).toBe(true);
  });

  it('scans a folder, and names the file but never the key', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lab-build-'));
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'index.html'), '<p>fine</p>');
    writeFileSync(path.join(dir, 'assets', 'app.js'), 'esriConfig.apiKey="' + FAKE_KEY + '"');
    writeFileSync(
      path.join(dir, '.env.local'),
      'OTHER_SECRET="a-long-local-secret-value"\nPORT=1\n',
    );
    writeFileSync(path.join(dir, 'assets', 'b.js'), 'x = "a-long-local-secret-value"');
    const findings = scanBuild(dir, localSecrets(dir));
    expect(findings).toEqual([
      { file: path.join('assets', 'app.js'), kind: 'key-shaped string' },
      { file: path.join('assets', 'b.js'), kind: 'value from a local .env file' },
    ]);
    expect(JSON.stringify(findings)).not.toContain(FAKE_KEY);
  });

  it('the source itself names no build-time key and holds no key-shaped string', () => {
    const root = process.cwd();
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? files(full) : [full];
      });
    const sources = [
      ...files(path.join(root, 'src')),
      path.join(root, 'index.html'),
      path.join(root, 'vite.config.ts'),
    ];
    for (const file of sources.filter((f) => /\.(ts|html|css|json)$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      expect(text.includes(OLD_VARIABLE), file).toBe(false);
      expect(KEY_SHAPED.test(text), file).toBe(false);
      // No setting is read from the build environment except the base path.
      expect(text.match(/import\.meta\.env\.(?!BASE_URL)\w+/g) ?? [], file).toEqual([]);
    }
  });
});

describe('addresses work under a sub-path', () => {
  it('finds the route with and without a base, and with or without a trailing slash', () => {
    expect(routeOf('/', '/')).toBe('/');
    expect(routeOf('/modes/list/stage/', '/')).toBe('/modes/list/stage');
    expect(routeOf('/AccessGIS/', '/AccessGIS/')).toBe('/');
    expect(routeOf('/AccessGIS', '/AccessGIS/')).toBe('/');
    expect(routeOf('/AccessGIS/modes/list/stage/', '/AccessGIS/')).toBe('/modes/list/stage');
    expect(routeOf('/AccessGIS/modes/list', '/AccessGIS/')).toBe('/modes/list');
  });

  it('writes links that end in a slash, the form a static host serves without a redirect', () => {
    expect(modeUrl('list', 'wells')).toBe('/modes/list/?scenario=wells');
    expect(stageUrl('list', 'wells', { input: 'switch1' })).toBe(
      '/modes/list/stage/?scenario=wells&input=switch1',
    );
    expect(exampleUrl('list')).toBe('/example-page/?mode=list');
    expect(keyUrl('/modes/list/?scenario=wells')).toBe(
      '/basemap-key/?return=%2Fmodes%2Flist%2F%3Fscenario%3Dwells',
    );
  });

  it('the build writes a page for every route of every mode', () => {
    expect([...MODE_ROUTE_IDS].sort()).toEqual([...MODE_IDS].sort());
    expect(MODE_ROUTE_ALIASES).toEqual(MODE_ALIASES);
    const folders = routeFolders();
    for (const id of [...MODE_IDS, ...Object.keys(MODE_ALIASES)]) {
      expect(folders).toContain('modes/' + id);
      expect(folders).toContain('modes/' + id + '/stage');
    }
    expect(folders).toContain('example-page');
    expect(folders).toContain('basemap-key');
  });
});
