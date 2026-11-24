// Mode: list (docs/DESIGN.md section 5.4). The features of a layer as one list, shown beside
// the map or alone. A plain list throws the map away; this one keeps it in words: every item
// says where it is and how it lies from the item before it. The order is the layer's order
// (reading, snake or Hilbert), and headers group the items by city or by cell.

import { describeFacts } from '../commands/core';
import type { CommandHandler, CommandId, CommandResult, FeatureFacts } from '../commands/types';
import { layerDef } from '../data/catalog';
import type { FeatureId, LonLat } from '../data/types';
import {
  capitalize,
  countNoun,
  joinList,
  listItemText,
  listViewText,
  nearestText,
} from '../describe/phrases';
import type { Binding } from '../input/profiles';
import {
  LIST_GROUP_LABELS,
  LIST_VIEWS,
  LIST_VIEW_LABELS,
  ORDER_LABELS,
  type ListGroups,
} from '../session/settings';
import {
  COMMON_COMMANDS,
  announceCore,
  commonKeyboardBindings,
  helpFromBindings,
  menuBindings,
  renderCore,
  scanBindings,
  showFeature,
  startMode,
} from './base';
import {
  NULL_LIST,
  startFeature,
  type ListGroup,
  type ListView,
  type Mode,
  type ModeContext,
} from './types';

const key = (
  input: string,
  command: CommandId,
  keyLabel: string,
  does: string,
  args = {},
): Binding => ({ profile: 'keyboard', input, command, keyLabel, does, args });

const NEXT_KEYS = 'Down or Right arrow';
const PREV_KEYS = 'Up or Left arrow';
const SWITCH_MENU = 'Open the command menu for the item: next header, describe, change view, leave';

const BINDINGS: Binding[] = [
  key('ArrowDown', 'focus.next', NEXT_KEYS, 'Next item'),
  key('ArrowRight', 'focus.next', NEXT_KEYS, 'Next item'),
  key('ArrowUp', 'focus.prev', PREV_KEYS, 'Previous item'),
  key('ArrowLeft', 'focus.prev', PREV_KEYS, 'Previous item'),
  key('PageDown', 'list.nextGroup', 'Page Down', 'First item under the next header'),
  key('PageUp', 'list.prevGroup', 'Page Up', 'First item under the previous header'),
  key('Home', 'list.first', 'Home', 'First item of the list'),
  key('End', 'list.last', 'End', 'Last item of the list'),
  key('Enter', 'info.describe', 'Enter', 'Describe the item', { level: 'standard' }),
  key('v', 'list.view', 'V', 'Change what is shown: list and map, list only, map only'),
  ...commonKeyboardBindings({ zoomKeys: true }),
  {
    profile: 'switch2',
    input: 'switch1',
    command: 'focus.next',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next item',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    command: 'menu.open',
    keyLabel: 'Switch 2 (Enter)',
    does: SWITCH_MENU,
  },
  // One switch: the scan steps through the items; the switch stops on one and opens the menu.
  ...scanBindings(
    undefined,
    { command: 'focus.next', does: 'Next item' },
    { command: 'menu.open', does: SWITCH_MENU },
  ),
  ...menuBindings(),
];

type Moved = Extract<CommandResult, { kind: 'moved' }>;

export function createListMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  let groups: ListGroup[] = [];
  /** For every feature: its group, its line of text and its number in the list. */
  let lines = new Map<FeatureId, { group: number; text: string; index: number }>();
  /** What the group headers are. "zone" falls back to "cell" where no feature has a zone. */
  let grouping: ListGroups = 'zone';
  /** Where the view was last put, so the next change of view knows how far the move is. */
  let shownAt: LonLat | null = null;

  const list = (): ListView => ctx!.list ?? NULL_LIST;
  const seq = () => ctx!.session.sequence();
  const noun = () => layerDef(ctx!.session.layerId).noun;

  /** The city a feature is in, or failing that its district: the name a list reader expects. */
  const zoneOf = (id: FeatureId): string | null => {
    const context = ctx!.session.layer.context.features[String(id)];
    return context?.city?.name ?? context?.district?.name ?? null;
  };

  /** Build the list from order.json and context.json for the current layer and settings. */
  const build = (): void => {
    const { session, settings } = ctx!;
    const order = seq().order;
    const wanted = settings.get().listGroups;
    grouping = wanted === 'zone' && !order.some((id) => zoneOf(id) !== null) ? 'cell' : wanted;
    groups = [];
    lines = new Map();
    const open = (id: string, header: string | null): ListGroup => {
      const group: ListGroup = { id, header, start: lines.size + 1, items: [] };
      groups.push(group);
      return group;
    };
    const add = (group: ListGroup, id: FeatureId): void => {
      const index = lines.size;
      const previous = order[index - 1];
      // The step from the item before, computed in the build step for this order.
      const hop = previous === undefined ? null : (seq().next[String(previous)] ?? null);
      const text = listItemText(
        session.facts(id).label,
        // Under a zone header the zone is already said.
        grouping === 'zone' ? null : zoneOf(id),
        hop,
      );
      group.items.push({ id, text });
      lines.set(id, { group: groups.length - 1, text, index });
    };
    if (grouping === 'cell') {
      const cells = new Map(session.layer.order.cells.map((c) => [c.id, c]));
      seq().cells.forEach((cellId, i) => {
        const places = cells.get(cellId)?.places ?? [];
        const group = open(
          cellId,
          'Cell ' +
            (i + 1) +
            ' of ' +
            seq().cells.length +
            (places.length ? ': ' + joinList(places) : ''),
        );
        for (const id of seq().rows[cellId]!.flat()) add(group, id);
      });
    } else if (grouping === 'zone') {
      // The list keeps the layer's order, so a zone can come up more than once.
      const seen = new Set<string>();
      let current: ListGroup | null = null;
      let currentZone: string | null | undefined;
      for (const id of order) {
        const zone = zoneOf(id);
        if (!current || zone !== currentZone) {
          const name = zone ?? 'Not in a city or district';
          current = open('zone-' + groups.length, seen.has(name) ? name + ', continued' : name);
          seen.add(name);
          currentZone = zone;
        }
        add(current, id);
      }
    } else {
      const group = open('all', null);
      for (const id of order) add(group, id);
    }
    list().show({
      title:
        capitalize(noun().many) +
        ', in ' +
        ORDER_LABELS[settings.get().order].toLowerCase() +
        (settings.get().order === 'reading' ? '' : ' order'),
      groups,
    });
  };

  /** Move the focus to an item, as a jump: Home, End, a header jump or a click on a line. */
  const jump = (command: CommandId, id: FeatureId | undefined, wrapped = false): CommandResult => {
    const session = ctx!.session;
    if (id === undefined) return { kind: 'blocked', command, reason: 'empty' };
    const from = session.focusFacts();
    session.setFocus(id);
    return {
      kind: 'moved',
      command,
      via: 'jump',
      from,
      to: session.facts(id),
      position: { index: lines.get(id)!.index + 1, total: lines.size },
      wrapped,
    };
  };

  const toGroup = (command: 'list.nextGroup' | 'list.prevGroup'): CommandResult => {
    if (groups.length === 0) return { kind: 'blocked', command, reason: 'empty' };
    if (groups.length === 1) return { kind: 'blocked', command, reason: 'no-groups' };
    const focusId = ctx!.session.focusId;
    const at = focusId === null ? -1 : (lines.get(focusId)?.group ?? -1);
    const forward = command === 'list.nextGroup';
    let next: number;
    if (forward) next = at + 1;
    // Back from the middle of a group goes to its own header first, as headings do.
    else next = at === -1 ? groups.length - 1 : groups[at]!.items[0]!.id === focusId ? at - 1 : at;
    const wrapped = next < 0 || next >= groups.length;
    const group = groups[(next + groups.length) % groups.length]!;
    return jump(command, group.items[0]?.id, wrapped);
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'list.nextGroup': () => toGroup('list.nextGroup'),
    'list.prevGroup': () => toGroup('list.prevGroup'),
    'list.first': () => jump('list.first', seq().order[0]),
    'list.last': () => jump('list.last', seq().order[seq().order.length - 1]),
    'list.view': () => {
      const { settings, session } = ctx!;
      const now = settings.get().listView;
      const view = LIST_VIEWS[(LIST_VIEWS.indexOf(now) + 1) % LIST_VIEWS.length]!;
      settings.set({ listView: view });
      return { kind: 'listView', command: 'list.view', view, focus: session.focusFacts() };
    },
  };

  /** Mark the item in the list and on the map, and bring its part of the map into view. */
  const show = (feature: FeatureFacts): void => {
    const c = ctx!;
    list().setCurrent(feature.id);
    c.surface.candidate(null);
    c.surface.highlight(feature);
    // The view holds the feature's grid cell and the ring of cells around it.
    const cellId = c.session.layer.order.features[String(feature.id)]?.cell;
    const cell = c.session.layer.order.cells.find((entry) => entry.id === cellId);
    c.surface.fit(
      [cell?.viewBbox ?? feature.bbox],
      shownAt ? { from: shownAt, to: feature.point } : undefined,
    );
    shownAt = feature.point;
    const line = lines.get(feature.id);
    showFeature(
      c,
      feature,
      capitalize(feature.noun) + ' ' + ((line?.index ?? 0) + 1) + ' of ' + lines.size,
      describeFacts(c.session, feature.id, 'standard'),
    );
  };

  const render = (result: CommandResult): void => {
    switch (result.kind) {
      case 'moved':
        show(result.to);
        break;
      case 'layerChanged':
        shownAt = null;
        renderCore(result, ctx!);
        build();
        if (result.focus) show(result.focus);
        else list().setCurrent(null);
        break;
      case 'listView':
        // The settings listener has already told the page what to show.
        break;
      default:
        renderCore(result, ctx!);
    }
  };

  /** What is said on arriving at an item: its header when that changed, then its line. */
  const itemText = (result: Moved): string => {
    const { verbosity } = ctx!.settings.get();
    const { to, from } = result;
    if (verbosity === 'brief') return to.label;
    const line = lines.get(to.id);
    const parts: string[] = [];
    if (result.wrapped) {
      parts.push(
        result.command === 'focus.prev' || result.command === 'list.prevGroup'
          ? 'Start of the list. Back to the end.'
          : 'End of the list. Back to the start.',
      );
    }
    const group = line ? groups[line.group] : undefined;
    const cameFrom = from ? lines.get(from.id)?.group : undefined;
    if (group?.header && line!.group !== cameFrom) {
      parts.push(group.header + ', ' + countNoun(group.items.length, noun()) + '.');
    }
    parts.push((line?.text ?? to.label) + '.');
    if (result.position) parts.push(result.position.index + ' of ' + result.position.total + '.');
    if (verbosity === 'full') parts.push(nearestText(to));
    return parts.filter(Boolean).join(' ');
  };

  const mode: Mode = {
    id: 'list',
    label: 'List',
    summary:
      'The places of a layer as one list, beside the map or alone. Each item says where it ' +
      'is and how far and which way it lies from the item before it, so the list keeps what ' +
      'a plain table of the same data loses.',
    layers: {
      structure:
        'A flat list in the layer’s order (reading order, snake or Hilbert curve), with ' +
        'headers by city or district, or by grid cell.',
      navigation:
        'Next and previous item; jump from header to header; first and last item. The list ' +
        'is also real page content, with headings, that a screen reader can read by itself.',
      description:
        'Item: name, city or district, and distance and direction from the previous item. ' +
        'A new header and the end of the list are always said.',
      input: 'Arrow keys, Page Up and Page Down, Home and End; two switches; or one switch.',
      visual:
        'The list beside the map, the list alone or the map alone. The current item is ' +
        'marked in the list and on the map, and switching keeps your place.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'focus.next',
      'focus.prev',
      'focus.jumpTo',
      'list.nextGroup',
      'list.prevGroup',
      'list.first',
      'list.last',
      'list.view',
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    help: (profile) => helpFromBindings(BINDINGS, profile),
    embedded: {
      hint: 'List of places with a map. Press Enter to use it. Escape leaves it.',
    },
    menuAccess: 'Select on an item',
    // Switch users have these in the menu; a keyboard has a key for each.
    menuItems: () => [
      {
        id: 'next-group',
        label: 'Next header',
        act: { type: 'command', command: 'list.nextGroup' },
      },
      {
        id: 'prev-group',
        label: 'Previous header',
        act: { type: 'command', command: 'list.prevGroup' },
      },
      { id: 'first', label: 'First item', act: { type: 'command', command: 'list.first' } },
      {
        id: 'list-view',
        label: 'Change what is shown',
        value: LIST_VIEW_LABELS[ctx?.settings.get().listView ?? 'both'],
        act: { type: 'command', command: 'list.view' },
      },
    ],

    announce(result, c) {
      switch (result.kind) {
        case 'moved':
          return itemText(result);
        case 'listView':
          return listViewText(result.view, result.focus?.label ?? null);
        case 'layerChanged': {
          const head = announceCore(result, c, mode) ?? '';
          if (!result.focus) return head;
          return (
            head +
            ' ' +
            itemText({
              kind: 'moved',
              command: 'focus.jumpTo',
              via: 'jump',
              from: null,
              to: result.focus,
              position: { index: 1, total: lines.size },
            })
          );
        }
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      shownAt = null;
      c.session.scope = null;
      stop = startMode(mode, c, {
        extensions,
        render,
        onSettings(settings, previous) {
          if (settings.order !== previous.order || settings.listGroups !== previous.listGroups) {
            // Another order or other headers: the same items, the same place, a new list.
            build();
            list().setCurrent(c.session.focusId);
          }
          if (settings.listView !== previous.listView) list().setView(settings.listView);
        },
      });
      c.surface.setFocusLayer(c.session.layerId);
      list().setView(c.settings.get().listView);
      build();
      const first = startFeature(c) ?? seq().order[0];
      if (first === undefined) {
        c.announcer.announce('List. This layer is empty.');
        return;
      }
      c.session.setFocus(first, false);
      const focus = c.session.facts(first);
      show(focus);
      const { verbosity, listView } = c.settings.get();
      const item = itemText({
        kind: 'moved',
        command: 'focus.jumpTo',
        via: 'jump',
        from: null,
        to: focus,
        position: { index: lines.get(first)!.index + 1, total: lines.size },
      });
      c.announcer.announce(
        verbosity === 'brief'
          ? item
          : 'List. ' +
              countNoun(lines.size, noun()) +
              (groups.length > 1
                ? ', with headers ' + LIST_GROUP_LABELS[grouping].toLowerCase()
                : '') +
              '. ' +
              (listView === 'both' ? '' : LIST_VIEW_LABELS[listView] + '. ') +
              item,
      );
    },

    exit() {
      stop?.();
      stop = null;
      // The page shows the map as usual again, and the list is emptied.
      list().show(null);
      list().setCurrent(null);
      list().setView(null);
      ctx = null;
    },
  };
  return mode;
}
