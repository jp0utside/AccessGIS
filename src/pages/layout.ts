// The shared page frame for every route except the full-screen stage.

import { MODE_IDS, createMode } from '../modes';
import { h, modeUrl } from './dom';

export const SITE_NAME = 'Accessible Map Navigation Lab';
export const DEFAULT_SCENARIO = 'starter';

export function renderPage(
  root: HTMLElement,
  options: { title: string; current?: string; banner?: HTMLElement },
  ...content: (Node | string)[]
): void {
  document.title = options.title + ' | ' + SITE_NAME;
  const navLink = (href: string, label: string) =>
    h('li', {}, h('a', { href, 'aria-current': options.current === href ? 'page' : null }, label));
  root.replaceChildren(
    h('a', { class: 'skip-link', href: '#main' }, 'Skip to main content'),
    options.banner ?? '',
    h(
      'header',
      { class: 'site-header' },
      h('a', { class: 'site-name', href: '/' }, SITE_NAME),
      h(
        'nav',
        { 'aria-label': 'Site' },
        h(
          'ul',
          {},
          navLink('/', 'Overview'),
          MODE_IDS.map((id) => navLink(modeUrl(id, DEFAULT_SCENARIO), createMode(id)!.label)),
        ),
      ),
    ),
    h('main', { id: 'main', tabindex: '-1' }, ...content),
    h(
      'footer',
      { class: 'site-footer' },
      h(
        'p',
        {},
        'A personal, exploratory project. It is not an official County of San Mateo website ' +
          'and it is not a proposed standard.',
      ),
      h('p', {}, 'Map data: County of San Mateo public GIS layers, used as static snapshots.'),
    ),
  );
}
