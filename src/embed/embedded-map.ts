// An embedded map on a page (AGENTS.md, architecture rule 6):
// no key capture until the user enters the map, Enter to enter, Escape to leave,
// and a skip link past it.

import type { Mode } from '../modes/types';
import { attribution } from '../pages/attribution';
import { h } from '../pages/dom';
import type { Settings } from '../session/settings';
import { createLab } from '../stage/lab';
import { detailsPanel, saidCard } from '../stage/widgets';

export interface EmbeddedMapOptions {
  mode: Mode;
  scenarioId: string | null;
  settings: Partial<Settings>;
  map?: 'on' | 'off';
}

let counter = 0;

export function embeddedMap(options: EmbeddedMapOptions): HTMLElement {
  const { mode } = options;
  const n = ++counter;
  const afterId = 'after-map-' + n;
  const hintId = 'map-hint-' + n;
  const hint = mode.embedded?.hint ?? 'Map. Press Enter to use the map. Escape leaves it.';
  const idleLabel = mode.label + ' map. Not active.';

  const mapView = h('div', { class: 'map-view' });
  const host = h(
    'div',
    {
      class: 'embed-host',
      tabindex: '0',
      role: 'group',
      'aria-label': idleLabel,
      'aria-describedby': hintId,
      'data-testid': 'map-host',
    },
    mapView,
  );
  const said = saidCard();
  const details = detailsPanel();
  const caption = said.caption;
  const hintText = h('p', { class: 'embed-hint', id: hintId }, hint);
  const dataNote = h('div', { class: 'embed-data' }, h('p', {}, 'Loading the data.'));
  const wrapper = h(
    'div',
    { class: 'embed', 'data-testid': 'embedded-map', 'data-active': 'false' },
    h('a', { class: 'skip-link skip-inline', href: '#' + afterId }, 'Skip past the map'),
    host,
    hintText,
    said.card,
    details.card,
    dataNote,
    h('span', { id: afterId, tabindex: '-1', class: 'after-map' }),
  );

  createLab({
    scenarioId: options.scenarioId,
    host,
    mapContainer: mapView,
    embedded: true,
    panel: details.panel,
    settings: options.settings,
    map: options.map,
    onLeave: () => {
      // Escape: the mode has exited; focus stays on the map so the user knows where they are.
      wrapper.dataset.active = 'false';
      lab?.announcer.announce('You left the map.');
      host.focus();
    },
  }).then(
    (made) => {
      lab = made;
      dataNote.replaceChildren(attribution(made.scenario, { compact: true }));
      made.announcer.onAnnounce((a) => {
        caption.textContent = a.text;
      });
      wrapper.dataset.ready = 'true';
    },
    (error) => {
      console.error(error);
      dataNote.replaceChildren(h('p', {}, 'The map data could not be loaded.'));
    },
  );
  let lab: Awaited<ReturnType<typeof createLab>> | null = null;

  // Before the user enters, the only key the map takes is Enter. Arrow keys still scroll the
  // page and Tab moves on.
  host.addEventListener('keydown', (event) => {
    if (!lab || lab.manager.current) return;
    if (event.key !== 'Enter' || event.target !== host) return;
    event.preventDefault();
    lab.manager.enter(mode);
    wrapper.dataset.active = 'true';
  });

  // Moving focus out of the map (Tab, a click elsewhere) also leaves it: no trap, no stray keys.
  host.addEventListener('focusout', (event) => {
    if (!lab?.manager.current) return;
    const next = event.relatedTarget as Node | null;
    if (next && host.contains(next)) return;
    lab.manager.exit();
    wrapper.dataset.active = 'false';
  });

  return wrapper;
}
