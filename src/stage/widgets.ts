// The cards around a map (docs/UI.md): the "Said" caption, the command menu, the details panel
// and the settings summary. Shared by the stage and the embedded map.

import type { MenuFacts } from '../commands/types';
import type { InfoPanel, ListView, Mode } from '../modes/types';
import type { Settings } from '../session/settings';
import { h } from '../pages/dom';

/** The last announcement, shown for people who are not using speech. */
export function saidCard(): { card: HTMLElement; caption: HTMLElement } {
  const caption = h('p', { class: 'caption', 'data-testid': 'caption' });
  // Assistive technology already has the announcer's live region, so the card is hidden from it.
  const card = h(
    'div',
    { class: 'card said', 'aria-hidden': 'true' },
    h('span', { class: 'smallcaps' }, 'Said'),
    caption,
  );
  return { card, caption };
}

export interface MenuItemView {
  id: string;
  label: string;
  /** Shown on the right: the current value of a setting, or the number of a pinned item. */
  value?: string;
}

export interface MenuView {
  title: string;
  /** How to open the menu with the current input, for example "M" or "long press". */
  hint: string;
  open: boolean;
  pinned: MenuItemView[];
  items: MenuItemView[];
  /** The item the scan cursor is on, or null. */
  scannedId: string | null;
}

export interface MenuCard {
  card: HTMLElement;
  render(view: MenuView): void;
}

/**
 * The command menu card. Every row is a real button, so it also works with a pointer or with
 * Tab. The scan cursor (.is-scanned) is drawn with the same styles as keyboard focus.
 */
export function menuCard(onSelect: (id: string) => void): MenuCard {
  const title = h('h2', {}, 'Command menu');
  const hint = h('span', { class: 'menu-hint' });
  const body = h('div', { class: 'menu-body' });
  const card = h(
    'aside',
    {
      class: 'card menu-card',
      'aria-label': 'Command menu',
      'data-testid': 'menu',
      'data-open': 'false',
    },
    h('div', { class: 'menu-head' }, title, hint),
    body,
  );
  const row = (item: MenuItemView, scannedId: string | null): HTMLElement => {
    const button = h(
      'button',
      {
        type: 'button',
        class: 'menu-item' + (item.id === scannedId ? ' is-scanned' : ''),
        'data-item': item.id,
      },
      h('span', {}, item.label),
      item.value ? h('span', { class: 'value' }, item.value) : null,
    );
    button.addEventListener('click', () => onSelect(item.id));
    return h('li', {}, button);
  };
  return {
    card,
    render(view) {
      // Keep keyboard focus on the same row when the list is drawn again.
      const focused = (document.activeElement as HTMLElement | null)?.dataset?.item;
      const hadFocus = card.contains(document.activeElement) ? focused : undefined;
      title.textContent = view.title;
      hint.textContent = view.hint;
      card.dataset.open = String(view.open);
      const parts: HTMLElement[] = [];
      if (view.pinned.length) {
        parts.push(
          h('span', { class: 'smallcaps quiet' }, 'Pinned'),
          h(
            'ol',
            { class: 'menu-list pinned' },
            view.pinned.map((item) => row(item, view.scannedId)),
          ),
          h('span', { class: 'smallcaps quiet' }, 'All'),
        );
      }
      parts.push(
        h(
          'ul',
          { class: 'menu-list' },
          view.items.map((item) => row(item, view.scannedId)),
        ),
      );
      body.replaceChildren(...parts);
      if (hadFocus) {
        body.querySelector<HTMLElement>('[data-item="' + CSS.escape(hadFocus) + '"]')?.focus();
      }
      body.querySelector('.is-scanned')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    },
  };
}

export interface SummaryRow {
  term: string;
  value: string;
}

/** Settings summary: a dashed box with a two-column list. */
export function settingsSummary(): { box: HTMLElement; render(rows: SummaryRow[]): void } {
  const box = h('dl', { class: 'card dashed summary', 'data-testid': 'settings-summary' });
  return {
    box,
    render(rows) {
      box.replaceChildren(
        ...rows.flatMap((r) => [h('dt', {}, r.term), h('dd', { 'data-term': r.term }, r.value)]),
      );
    },
  };
}

/**
 * The details panel: in text, what the map shows in marks. The arrow picker previews the
 * target of the arrow on offer here, and shows a place's full information on landing.
 */
export function detailsPanel(): { card: HTMLElement; panel: InfoPanel } {
  const empty = (): HTMLElement => h('p', { class: 'empty' }, 'Nothing is selected.');
  const card = h(
    'section',
    { class: 'card panel', 'aria-label': 'Details', 'data-testid': 'panel' },
    empty(),
  );
  return {
    card,
    panel: {
      show(content) {
        if (!content) {
          card.replaceChildren(empty());
          return;
        }
        // Facts with no label (an address, say) are lines of their own.
        const plain = content.rows.filter((r) => !r.label);
        const labeled = content.rows.filter((r) => r.label);
        card.replaceChildren(
          h('span', { class: 'smallcaps quiet' }, content.kicker),
          h('h2', {}, content.title),
          ...plain.map((r) => h('p', {}, r.value)),
          labeled.length
            ? h(
                'dl',
                {},
                labeled.flatMap((r) => [h('dt', {}, r.label), h('dd', {}, r.value)]),
              )
            : '',
        );
      },
    },
  };
}

/**
 * The list of the list mode (docs/DESIGN.md section 5.4). It is ordinary page content: a
 * heading per group and numbered items, so a screen reader can read it by itself, outside the
 * map's application region. The current item is marked with the focus standard and
 * aria-current. A click on a line goes to that item; the keyboard does the same through the
 * mode's commands.
 *
 * `frame` is the element around the list and the map: it gets `data-list-view`, which the
 * style sheet uses to show the list, the map or both.
 */
export function listCard(
  frame: HTMLElement,
  onPick: (id: number) => void,
): { card: HTMLElement; view: ListView } {
  const title = h('h2', { class: 'list-title' });
  // Shown while the lines of a large layer are still arriving. It is plain text, not a live
  // region: the list is page content that fills in, and nothing about it is announced.
  const loading = h('p', { class: 'list-loading', hidden: true, 'data-testid': 'list-loading' });
  // The scrolling part can take focus, so it can be scrolled with the keyboard.
  const body = h('div', {
    class: 'list-body',
    tabindex: '0',
    role: 'group',
    'aria-label': 'List items',
  });
  const card = h(
    'section',
    { class: 'card list-card', 'aria-label': 'List', 'data-testid': 'list', hidden: true },
    title,
    loading,
    body,
  );
  let lines = new Map<number, HTMLElement>();
  let current: HTMLElement | null = null;
  body.addEventListener('click', (event) => {
    const line = (event.target as HTMLElement).closest<HTMLElement>('li[data-id]');
    if (line) onPick(Number(line.dataset.id));
  });
  return {
    card,
    view: {
      show(content) {
        lines = new Map();
        current = null;
        if (!content) {
          card.hidden = true;
          body.replaceChildren();
          return;
        }
        card.hidden = false;
        title.textContent = content.title;
        loading.hidden = !content.loading;
        loading.textContent = content.loading
          ? 'Loading the list: ' +
            content.loading.loaded.toLocaleString('en-US') +
            ' of ' +
            content.loading.total.toLocaleString('en-US') +
            ' lines so far.'
          : '';
        // The list is drawn again as lines arrive: keep it where the reader had scrolled it.
        const scrolled = body.scrollTop;
        const parts: HTMLElement[] = [];
        for (const group of content.groups) {
          if (group.header) parts.push(h('h3', {}, group.header));
          const list = h('ol', { start: group.start });
          for (const item of group.items) {
            // Each line carries its own number, so the numbers are right while some lines of
            // a group have not arrived yet.
            const line = h('li', { 'data-id': item.id, value: item.number }, item.text);
            lines.set(item.id, line);
            list.append(line);
          }
          parts.push(list);
        }
        body.replaceChildren(...parts);
        body.scrollTop = scrolled;
      },
      setCurrent(id) {
        if (current) {
          current.classList.remove('is-scanned');
          current.removeAttribute('aria-current');
        }
        current = id === null ? null : (lines.get(id) ?? null);
        if (!current) return;
        current.classList.add('is-scanned');
        current.setAttribute('aria-current', 'true');
        // Keep the current item in the middle of the list, with its neighbors above and
        // below. Only the list scrolls: the page around it stays where it is.
        const line = current.getBoundingClientRect();
        const frame = body.getBoundingClientRect();
        body.scrollTop += line.top - frame.top - (body.clientHeight - line.height) / 2;
      },
      setView(view) {
        if (view) frame.dataset.listView = view;
        else delete frame.dataset.listView;
      },
    },
  };
}

/** The menu card's view of the command menu's facts. */
export function menuViewOf(menu: MenuFacts, hint: string): MenuView {
  const toView = (item: MenuFacts['items'][number], n: number): MenuItemView => ({
    id: item.id,
    label: item.label,
    // A pinned item shows its number, which is also its key.
    value: item.pinned ? String(n + 1) : item.value,
  });
  return {
    title: menu.title,
    hint,
    open: menu.open,
    pinned: menu.items.slice(0, menu.pinnedCount).map(toView),
    items: menu.items.slice(menu.pinnedCount).map(toView),
    scannedId: menu.index >= 0 ? (menu.items[menu.index]?.id ?? null) : null,
  };
}

/** How to open the command menu with the current settings, for the card's corner. */
export function menuHint(settings: Settings, mode: Mode | null): string {
  if (settings.longHoldMs > 0 && settings.longHoldCommand === 'menu.open') return 'long press';
  if (settings.multiCount >= 2 && settings.multiCommand === 'menu.open') {
    return settings.multiCount + ' presses';
  }
  if (settings.profile === 'keyboard') return 'press M';
  return mode?.menuAccess ?? '';
}

/**
 * The filter that is on, always in sight on the stage, with the way to take it off
 * (docs/DESIGN.md section 13.3). "Clear the filter" is the same command the menu runs.
 */
export function filterCard(onClear: () => void): {
  card: HTMLElement;
  render(text: string | null): void;
} {
  const state = h('p', { class: 'filter-state', 'data-testid': 'filter-state' });
  const clear = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'filter-clear' },
    'Clear the filter',
  );
  clear.addEventListener('click', onClear);
  const card = h(
    'section',
    { class: 'card filter-card', 'aria-label': 'Filter', 'data-testid': 'filter' },
    h('span', { class: 'smallcaps quiet' }, 'Filter'),
    state,
    clear,
  );
  return {
    card,
    render(text) {
      state.textContent = text ?? 'None. Set one from the command menu.';
      card.dataset.on = String(text !== null);
      clear.disabled = text === null;
    },
  };
}
