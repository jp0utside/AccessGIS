// The "Find by name" field (docs/DESIGN.md section 13.3), built to the ARIA combobox pattern
// (a text field that owns a list of suggestions; the first suggestion is picked as you type).
// It is page content beside the map, not part of the map's application region: Tab reaches
// it, and so does the Slash key on the map (`find.open`).

import type { Announcer } from '../a11y/announcer';
import { FindController } from '../find/find';
import { h } from '../pages/dom';

export interface FindCardDeps {
  find: FindController;
  announcer: Announcer;
  /** False in a mode that has no place in focus to jump to (the focus region). */
  enabled: boolean;
  /** Load every name of the layer. Called when the field is about to be used. */
  loadNames(): Promise<void> | null;
  /** Give the focus back to the map: after a result was chosen, or on Escape. */
  backToMap(): void;
  /** "wells", for the hint. */
  nounMany(): string;
}

export interface FindCard {
  card: HTMLElement;
  input: HTMLInputElement;
  /** Empty the field (the layer or the filter changed). */
  reset(): void;
}

export function findCard(deps: FindCardDeps): FindCard {
  const { find, announcer } = deps;
  const input = h('input', {
    type: 'text',
    id: 'stage-find',
    class: 'field',
    role: 'combobox',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': 'stage-find-list',
    'aria-describedby': 'stage-find-hint',
    'data-testid': 'find-input',
    disabled: !deps.enabled,
  });
  const list = h('ul', {
    id: 'stage-find-list',
    class: 'find-list',
    role: 'listbox',
    'aria-label': 'Places found',
    hidden: true,
    'data-testid': 'find-list',
  });
  const hint = h(
    'p',
    { id: 'stage-find-hint', class: 'find-hint' },
    deps.enabled
      ? 'Type part of a name. Up and Down arrows pick a result, Enter goes to it.'
      : 'This mode has no place in focus to jump to, so there is nothing to find here.',
  );
  const card = h(
    'section',
    { class: 'card find-card', 'aria-label': 'Find by name', 'data-testid': 'find' },
    h('label', { for: 'stage-find' }, 'Find by name'),
    input,
    list,
    hint,
  );

  let said: ReturnType<typeof setTimeout> | null = null;
  const draw = (): void => {
    const open = find.results.length > 0;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    list.replaceChildren(
      ...find.results.map((result, i) => {
        const option = h(
          'li',
          {
            id: 'stage-find-option-' + i,
            role: 'option',
            class: i === find.active ? 'is-scanned' : null,
            'aria-selected': i === find.active ? 'true' : 'false',
          },
          result.label,
        );
        // A pointer picks a result without taking the focus out of the field first.
        option.addEventListener('mousedown', (event) => event.preventDefault());
        option.addEventListener('click', () => choose(i));
        return option;
      }),
    );
    if (open && find.active >= 0) {
      input.setAttribute('aria-activedescendant', 'stage-find-option-' + find.active);
    } else input.removeAttribute('aria-activedescendant');
  };

  /** Say how many places match, a moment after the typing stops. */
  const sayCount = (): void => {
    if (said !== null) clearTimeout(said);
    said = setTimeout(() => {
      said = null;
      if (!find.query.trim()) return;
      const first = find.results[find.active]?.label;
      announcer.announce(
        find.total === 0
          ? 'No ' + deps.nounMany() + ' match.'
          : (find.total === 1 ? '1 result' : find.total.toLocaleString('en-US') + ' results') +
              (find.total > find.results.length
                ? ', the first ' + find.results.length + ' listed'
                : '') +
              '. ' +
              first +
              '.',
      );
    }, 400);
  };

  const reset = (): void => {
    if (said !== null) clearTimeout(said);
    said = null;
    find.reset();
    input.value = '';
    draw();
  };

  const choose = (index?: number): void => {
    if (said !== null) clearTimeout(said);
    said = null;
    if (!find.choose(index)) return;
    input.value = '';
    draw();
    deps.backToMap();
  };

  const search = (): void => {
    find.setQuery(input.value);
    draw();
    sayCount();
  };

  input.addEventListener('focus', () => {
    if (input.value) search();
    // The names of a large layer are one file, loaded the first time the field is used.
    deps.loadNames()?.then(
      () => {
        if (input.value) search();
      },
      () => announcer.announce('The names could not be loaded.'),
    );
  });
  input.addEventListener('input', search);
  input.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape') {
      // Escape closes the innermost open thing: the list of results, and then the field,
      // which gives the focus back to the map. It never leaves the stage from here.
      event.preventDefault();
      event.stopPropagation();
      if (find.results.length > 0 || input.value) reset();
      else deps.backToMap();
      return;
    }
    if (event.key === 'Tab' || event.key === 'Shift') return;
    find.key();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      find.move(event.key === 'ArrowDown' ? 1 : -1);
      draw();
      const picked = find.results[find.active];
      if (picked)
        announcer.announce(
          picked.label + '. ' + (find.active + 1) + ' of ' + find.results.length + '.',
        );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose();
    }
  });
  input.addEventListener('blur', () => {
    // The list closes when the field is left. What was typed stays.
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  });

  return { card, input, reset };
}
