// A surface that can be used at once and forwards to the real map when it has loaded.
// If the map never loads, the calls are dropped and the mode carries on with announcements.

import type { ScenarioData } from '../data/types';
import type { MapSurface } from './surface';

type Call = (surface: MapSurface) => void;

export interface LazySurface extends MapSurface {
  /** 'loading', then 'ready' or 'failed'. */
  readonly state: 'loading' | 'ready' | 'failed';
  onState(listener: (state: LazySurface['state']) => void): void;
}

export function createLazySurface(container: HTMLElement, scenario: ScenarioData): LazySurface {
  let real: MapSurface | null = null;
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

  import('./arcgis-surface')
    .then(async ({ ArcgisSurface }) => {
      if (destroyed) return;
      const surface = new ArcgisSurface(container, scenario, {
        apiKey: import.meta.env.VITE_ARCGIS_API_KEY || undefined,
      });
      await surface.whenReady();
      if (destroyed) {
        surface.destroy();
        return;
      }
      real = surface;
      pending.splice(0).forEach((call) => call(surface));
      setState('ready');
    })
    .catch((error) => {
      console.warn('The map could not be shown.', error);
      pending.length = 0;
      setState('failed');
    });

  return {
    get state() {
      return state;
    },
    onState: (listener) => void listeners.push(listener),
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
