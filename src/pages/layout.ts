// The shared page frame for every route except the full-screen stage.

import { MODE_IDS, createMode } from '../modes';
import { BasemapKeyStore } from '../site/basemap-key';
import { homeUrl, href, keyUrl } from '../site/paths';
import { exampleUrl, h, modeUrl } from './dom';

export const SITE_NAME = 'Accessible Map Navigation Lab';
export const DEFAULT_SCENARIO = 'starter';

export function renderPage(
  root: HTMLElement,
  options: { title: string; current?: 'overview' | 'modes' | 'example'; banner?: HTMLElement },
  ...content: (Node | string)[]
): void {
  document.title = options.title + ' | ' + SITE_NAME;
  const firstMode = MODE_IDS[0]!;
  const tab = (id: NonNullable<typeof options.current>, href: string, label: string) =>
    h(
      'li',
      {},
      h('a', { class: 'tab', href, 'aria-current': options.current === id ? 'page' : null }, label),
    );
  root.replaceChildren(
    h('a', { class: 'skip-link', href: '#main' }, 'Skip to main content'),
    h(
      'div',
      { class: 'page' },
      options.banner ?? '',
      h(
        'header',
        { class: 'site-header' },
        h(
          'div',
          { class: 'site-title' },
          h(
            'a',
            { class: 'site-name', href: homeUrl() },
            'Accessible Map Navigation ',
            h('span', { class: 'marker' }, 'Lab'),
          ),
          h('p', { class: 'site-tagline' }, 'Sketches for getting around a map without a mouse'),
        ),
        h(
          'nav',
          { class: 'tabs', 'aria-label': 'Sections' },
          h(
            'ul',
            {},
            tab('overview', homeUrl(), 'Overview'),
            tab('modes', modeUrl(firstMode, DEFAULT_SCENARIO), 'Modes'),
            tab('example', exampleUrl(firstMode), 'Example page'),
          ),
        ),
      ),
      h('div', { class: 'folder' }, h('main', { id: 'main', tabindex: '-1' }, ...content)),
      siteFooter(),
    ),
  );
}

/** The sentence every page carries, the stage included. */
export const PERSONAL_PROJECT =
  'A personal, exploratory project. It is not an official County of San Mateo website ' +
  'and it is not a proposed standard.';

/**
 * The footer of every page: what the site is, where the data and fonts come from, and the way
 * to the basemap key. The stage shows the compact form, so it still says what the site is.
 */
export function siteFooter(options: { compact?: boolean } = {}): HTMLElement {
  const here = location.pathname + location.search;
  const inUse = new BasemapKeyStore().key() !== null;
  const key = h(
    'p',
    {},
    inUse ? 'Basemap: your ArcGIS key is in use in this tab. ' : 'Basemap: none. ',
    h(
      'a',
      { href: keyUrl(here), 'data-testid': 'key-link' },
      inUse ? 'Change or remove the basemap key' : 'Enter an ArcGIS basemap key',
    ),
    '.',
  );
  if (options.compact) {
    return h('footer', { class: 'site-footer stage-footer' }, h('p', {}, PERSONAL_PROJECT), key);
  }
  return h(
    'footer',
    { class: 'site-footer' },
    h('p', {}, PERSONAL_PROJECT),
    h('p', {}, 'Map data: County of San Mateo public GIS layers, used as static snapshots.'),
    key,
    h(
      'p',
      {},
      'Fonts: Space Grotesk and Lexend, under the SIL Open Font License (',
      h('a', { href: href('/fonts/SpaceGrotesk-OFL.txt') }, 'Space Grotesk license'),
      ', ',
      h('a', { href: href('/fonts/Lexend-OFL.txt') }, 'Lexend license'),
      ').',
    ),
  );
}

/** Every mode's id and label, for the mode selector. */
export function modeChoices(): { id: string; label: string }[] {
  return MODE_IDS.map((id) => ({ id, label: createMode(id)!.label }));
}
