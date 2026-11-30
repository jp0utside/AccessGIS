// An embedded map on a page (AGENTS.md, architecture rule 6):
// no key capture until the user enters the map, Enter to enter, Escape to leave,
// and a skip link past it.

import type { Mode } from '../modes/types';
import { attribution } from '../pages/attribution';
import { h } from '../pages/dom';
import type { Settings } from '../session/settings';
import { enterNeeds } from '../modes/base';
import { createLab, watchBasemap } from '../stage/lab';
import { detailsPanel, listCard, menuCard, menuHint, menuViewOf, saidCard } from '../stage/widgets';

export interface EmbeddedMapOptions {
  mode: Mode;
  scenarioId: string | null;
  settings: Partial<Settings>;
  map?: 'on' | 'off';
  /** Where the mode starts (the "layer" and "start" parameters of the page address). */
  layerId?: string | null;
  start?: number | null;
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
  const views = h('div', { class: 'embed-views' });
  const list = listCard(views, (id) => {
    if (!lab?.manager.current) return;
    lab.ctx.registry.run(
      'focus.jumpTo',
      { id },
      { profile: lab.ctx.settings.get().profile, input: 'pointer' },
    );
  });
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
    h('p', { class: 'list-only-note' }, 'The map is hidden. The list is shown.'),
  );
  views.append(list.card, host);
  const said = saidCard();
  const details = detailsPanel();
  // On a page the command menu only shows while it is open.
  const menu = menuCard((itemId) => {
    if (!lab?.manager.current) return;
    lab.ctx.registry.run(
      'menu.select',
      { itemId },
      { profile: lab.ctx.settings.get().profile, input: 'pointer' },
    );
  });
  const caption = said.caption;
  const hintText = h('p', { class: 'embed-hint', id: hintId }, hint);
  const dataNote = h('div', { class: 'embed-data' }, h('p', {}, 'Loading the data.'));
  const wrapper = h(
    'div',
    { class: 'embed', 'data-testid': 'embedded-map', 'data-active': 'false' },
    h('a', { class: 'skip-link skip-inline', href: '#' + afterId }, 'Skip past the map'),
    views,
    hintText,
    said.card,
    details.card,
    menu.card,
    dataNote,
    h('span', { id: afterId, tabindex: '-1', class: 'after-map' }),
  );

  createLab({
    scenarioId: options.scenarioId,
    host,
    mapContainer: mapView,
    embedded: true,
    modeId: mode.id,
    panel: details.panel,
    list: list.view,
    settings: options.settings,
    map: options.map,
    layerId: options.layerId,
    start: options.start,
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
      watchBasemap(made, (text) => {
        dataNote.append(h('p', { class: 'basemap-note', 'data-testid': 'basemap-note' }, text));
      });
      const drawMenu = (): void => {
        menu.render(
          menuViewOf(
            made.ctx.menu.facts(),
            menuHint(made.ctx.settings.get(), made.manager.current),
          ),
        );
      };
      made.ctx.menu.onChange(drawMenu);
      made.ctx.settings.subscribe((settings) => {
        document.documentElement.dataset.cursor = settings.cursor;
        drawMenu();
      });
      document.documentElement.dataset.cursor = made.ctx.settings.get().cursor;
      // What the mode starts with is loaded now, before anyone presses Enter, so that going
      // into the map does not have to wait. If it fails here, Enter tries again.
      const ready = (): void => void (wrapper.dataset.ready = 'true');
      const loading = made.ctx.session.scenario.store.ensure(() => enterNeeds(mode, made.ctx));
      if (loading) loading.then(ready, ready);
      else ready();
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
    const made = lab;
    // The mode starts once the data it begins with is here.
    made.manager.enterWhenReady(mode).then(
      () => {
        if (made.manager.current) wrapper.dataset.active = 'true';
      },
      (error) => {
        console.error(error);
        made.announcer.announce('The map data could not be loaded.');
      },
    );
  });

  // Escape in the menu card (reached with a pointer or Tab) closes one thing, as on the map.
  // The card hides when the menu closes, so focus goes back to the map.
  menu.card.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !lab?.manager.current) return;
    const step = lab.ctx.menu.escapeStep();
    if (!step) return;
    event.preventDefault();
    lab.ctx.registry.run(
      step.command,
      step.args,
      { profile: lab.ctx.settings.get().profile, input: 'Escape' },
      { urgent: true },
    );
    if (!lab.ctx.menu.isOpen) host.focus();
  });

  // Moving focus out of the map (Tab, a click elsewhere) also leaves it: no trap, no stray keys.
  host.addEventListener('focusout', (event) => {
    if (!lab?.manager.current) return;
    const next = event.relatedTarget as Node | null;
    // The command menu card and the list belong to the map: using them with a pointer does
    // not leave.
    if (next && (host.contains(next) || menu.card.contains(next) || list.card.contains(next)))
      return;
    lab.manager.exit();
    wrapper.dataset.active = 'false';
  });

  return wrapper;
}
