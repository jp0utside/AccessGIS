// A surface that can be used at once and forwards to the real map when it has loaded.
// If the map never loads, the calls are dropped and the mode carries on with announcements.

import type { ScenarioData } from '../data/types';
import { BasemapKeyStore, checkBasemapKey, withoutKey, type KeyVerdict } from '../site/basemap-key';
import type { MapSurface } from './surface';

/**
 * loading: not known yet. on: drawn with the visitor's key. none: no key, so no basemap.
 * rejected: the basemap service refused the key, which was then removed. unreachable: the
 * service did not answer, so the map went on without a basemap and the key was kept.
 */
export type BasemapState = 'loading' | 'on' | 'none' | Exclude<KeyVerdict, 'ok'>;

type Call = (surface: MapSurface) => void;

export interface LazySurface extends MapSurface {
  /** 'loading', then 'ready' or 'failed'. */
  readonly state: 'loading' | 'ready' | 'failed';
  onState(listener: (state: LazySurface['state']) => void): void;
  /** Whether the map has a basemap, and if not, why. */
  readonly basemap: BasemapState;
  onBasemap(listener: (state: BasemapState) => void): void;
  /** Take the basemap off the map (the visitor removed the key). */
  dropBasemap(): void;
}

export interface LazySurfaceOptions {
  /** Where the visitor's basemap key is kept. */
  keys?: BasemapKeyStore;
  /** Asks the basemap service whether it accepts a key (replaced in tests). */
  check?: typeof checkBasemapKey;
}

export function createLazySurface(
  container: HTMLElement,
  scenario: ScenarioData,
  options: LazySurfaceOptions = {},
): LazySurface {
  const keys = options.keys ?? new BasemapKeyStore();
  const check = options.check ?? checkBasemapKey;
  let real: (MapSurface & { dropBasemap?(): void }) | null = null;
  let basemap: BasemapState = 'loading';
  const basemapListeners: ((state: BasemapState) => void)[] = [];
  const setBasemap = (next: BasemapState): void => {
    basemap = next;
    container.dataset.basemap = next;
    basemapListeners.forEach((l) => l(next));
  };
  container.dataset.basemap = basemap;

  /**
   * The key to give the map, or null. A key is checked with the basemap service first: one
   * that is refused is removed and never reaches the map, so a bad key cannot break it.
   */
  const usableKey = async (): Promise<string | null> => {
    const key = keys.key();
    if (!key) {
      setBasemap('none');
      return null;
    }
    const verdict = await check(key);
    if (verdict === 'ok') return key;
    if (verdict === 'rejected') keys.setNone();
    setBasemap(verdict);
    return null;
  };

  let state: LazySurface['state'] = 'loading';
  let destroyed = false;
  const pending: Call[] = [];
  const listeners: ((state: LazySurface['state']) => void)[] = [];

  const setState = (next: LazySurface['state']): void => {
    state = next;
    container.dataset.mapState = next;
    listeners.forEach((l) => l(next));
  };
  container.dataset.mapState = state;

  const forward = (call: Call): void => {
    if (real) call(real);
    else if (state === 'loading') pending.push(call);
  };

  let keyInUse: string | null = null;
  Promise.all([import('./arcgis-surface'), usableKey()])
    .then(async ([{ ArcgisSurface }, key]) => {
      if (destroyed) return;
      keyInUse = key;
      const surface = new ArcgisSurface(container, scenario, { apiKey: key ?? undefined });
      await surface.whenReady();
      if (key) setBasemap('on');
      if (destroyed) {
        surface.destroy();
        return;
      }
      real = surface;
      pending.splice(0).forEach((call) => call(surface));
      setState('ready');
    })
    .catch((error) => {
      // The error text may quote a request address, so the key is taken out of it.
      console.warn('The map could not be shown. ' + withoutKey(error, keyInUse ?? keys.key()));
      pending.length = 0;
      setState('failed');
    });

  return {
    get state() {
      return state;
    },
    onState: (listener) => void listeners.push(listener),
    get basemap() {
      return basemap;
    },
    onBasemap: (listener) => void basemapListeners.push(listener),
    dropBasemap() {
      forward((s) => (s as typeof real)?.dropBasemap?.());
      setBasemap('none');
    },
    setFocusLayer: (id) => forward((s) => s.setFocusLayer(id)),
    highlight: (t) => forward((s) => s.highlight(t)),
    candidate: (t) => forward((s) => s.candidate(t)),
    outline: (b, c) => forward((s) => s.outline(b, c)),
    region: (b) => forward((s) => s.region(b)),
    arrows: (a) => forward((s) => s.arrows(a)),
    fit: (b, t) => forward((s) => s.fit(b, t)),
    setMotion: (o) => forward((s) => s.setMotion(o)),
    zoom: (d) => forward((s) => s.zoom(d)),
    pan: (d, m) => forward((s) => s.pan(d, m)),
    clear: () => forward((s) => s.clear()),
    destroy() {
      destroyed = true;
      pending.length = 0;
      real?.destroy();
      real = null;
    },
  };
}
