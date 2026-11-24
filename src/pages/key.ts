// The basemap key form (docs/DESIGN.md section 13.1). It is shown before the first page a
// visitor opens, and at "/basemap-key" for changing or removing the key later. A plain labeled
// form: this screen is a stopgap.

import { getAnnouncer } from '../a11y/announcer';
import type { BasemapKeyStore } from '../site/basemap-key';
import { h } from './dom';
import { renderPage } from './layout';

export interface KeyPageOptions {
  store: BasemapKeyStore;
  /** True when the form stands in front of the page the visitor asked for. */
  first: boolean;
  /** Called once the visitor has chosen: with a key, or without a basemap. */
  done(): void;
}

export function renderKeyPage(root: HTMLElement, options: KeyPageOptions): void {
  const { store } = options;
  const inUse = store.key() !== null;
  const field = h('input', {
    type: 'password',
    id: 'basemap-key',
    class: 'field',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-describedby': 'basemap-key-help basemap-key-status',
    'data-testid': 'key-field',
  });
  const status = h('p', { id: 'basemap-key-status', class: 'form-status' });
  const say = (text: string): void => {
    status.textContent = text;
    getAnnouncer().announce(text, 'assertive');
  };
  const form = h(
    'form',
    { class: 'key-form', 'data-testid': 'key-form', novalidate: true },
    h('label', { for: 'basemap-key' }, 'ArcGIS basemap key'),
    field,
    h(
      'p',
      { id: 'basemap-key-help', class: 'quiet' },
      'The key is kept in this browser tab only, until you close the tab. It is not put in ' +
        'profiles, shared links, recordings or saved files.',
    ),
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'submit', class: 'button', 'data-testid': 'key-use' }, 'Use this key'),
      h(
        'button',
        { type: 'button', class: 'button', 'data-testid': 'key-none' },
        inUse ? 'Remove the key and continue without basemap' : 'Continue without basemap',
      ),
    ),
    status,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!field.value.trim()) {
      say('Enter a key first, or choose to continue without a basemap.');
      field.focus();
      return;
    }
    if (!store.setKey(field.value)) {
      say('This browser would not keep the key. You can continue without a basemap.');
      return;
    }
    field.value = '';
    options.done();
  });
  form.querySelector('[data-testid="key-none"]')!.addEventListener('click', () => {
    store.setNone();
    options.done();
  });

  renderPage(
    root,
    { title: 'Basemap key' },
    h('h1', {}, 'Basemap key'),
    h(
      'p',
      {},
      'The maps in this lab can draw a background map, a basemap, from ArcGIS. That needs an ' +
        'ArcGIS key, and this site does not come with one. You can enter your own key, or ' +
        'continue without a basemap.',
    ),
    h(
      'p',
      {},
      'Without a basemap the map shows the county layers on a plain background. Every mode, ' +
        'the command menu, recording and the tasks work the same either way.',
    ),
    inUse ? h('p', { 'data-testid': 'key-in-use' }, 'A key is in use in this tab.') : '',
    options.first ? '' : h('p', {}, 'After you choose, you go back to the page you came from.'),
    form,
  );
}
