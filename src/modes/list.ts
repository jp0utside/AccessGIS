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
  filterText,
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
  filterNote,
  helpFromBindings,
  kitOf,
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
  /** The first item of every group, whether or not its line has loaded. */
  let groupFirst: FeatureId[] = [];
  /** The list's items in order. */
  let order: FeatureId[] = [];
  /** For every feature: its group and its place in the list, from 0. */
  let lines = new Map<FeatureId, { group: number; index: number }>();
  /** False while lines of a large layer are still loading (docs/DESIGN.md section 13.2). */
  let complete = true;
  /** Stops the loading of the rest of the list. */
  let stopFilling: (() => void) | null = null;
  /** What the group headers are. "zone" falls back to "cell" where no feature has a zone. */
  let grouping: ListGroups = 'zone';
  /** Where the view was last put, so the next change of view knows how far the move is. */
  let shownAt: LonLat | null = null;

  const list = (): ListView => ctx!.list ?? NULL_LIST;
  const seq = () => ctx!.session.sequence();
  const noun = () => layerDef(ctx!.session.layerId).noun;

  /** The city a feature is in, or failing that its district: the name a list reader expects. */
  const zoneOf = (id: FeatureId): string | null => ctx!.session.zoneName(id);

  /**
   * The line of an item: its name, its zone, and how it lies from the item before it. Null
   * while the item, or the item before it, has not loaded: the step from one to the other is
   * stored with the item it starts from.
   */
  const lineText = (id: FeatureId): string | null => {
    const { session } = ctx!;
    const index = lines.get(id)?.index;
    if (index === undefined || !session.isLoaded(id)) return null;
    const previous = index > 0 ? order[index - 1] : undefined;
    // The step from the item before, computed in the build step for this order. With a
    // filter on, the item before may not be the one the step was measured from: then the
    // line says no distance.
    const hop = previous === undefined ? null : session.hop(previous, id, true);
    if (previous !== undefined && !hop && !session.isLoaded(previous)) return null;
    return listItemText(
      session.facts(id).label,
      // Under a zone header the zone is already said.
      grouping === 'zone' ? null : zoneOf(id),
      hop,
    );
  };

  /** Build the list from the layer's order and its features' facts, for the current settings. */
  const build = (): void => {
    const { session, settings } = ctx!;
    order = seq().order;
    const wanted = settings.get().listGroups;
    grouping = wanted === 'zone' && !order.some((id) => zoneOf(id) !== null) ? 'cell' : wanted;
    groups = [];
    groupFirst = [];
    lines = new Map();
    let loaded = 0;
    const open = (id: string, header: string | null): ListGroup => {
      const group: ListGroup = { id, header, start: lines.size + 1, items: [], count: 0 };
      groups.push(group);
      return group;
    };
    const add = (group: ListGroup, id: FeatureId): void => {
      const index = lines.size;
      lines.set(id, { group: groups.length - 1, index });
      if (group.count++ === 0) groupFirst.push(id);
      const text = lineText(id);
      if (text === null) return;
      group.items.push({ id, text, number: index + 1 });
      loaded++;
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
    complete = loaded === lines.size;
    list().show({
      title:
        capitalize(noun().many) +
        ', in ' +
        ORDER_LABELS[settings.get().order].toLowerCase() +
        (settings.get().order === 'reading' ? '' : ' order'),
      groups,
      ...(complete ? {} : { loading: { loaded, total: lines.size } }),
    });
  };

  /**
   * A large layer arrives cell by cell. The item the focus is on is here already; the rest of
   * the list is loaded in the list's own order, a few cells at a time, and the lines are put
   * in as they arrive. Nothing is announced: the list is page content that fills in.
   */
  const fillInTheRest = (): void => {
    stopFilling?.();
    stopFilling = null;
    if (complete) return;
    const c = ctx!;
    const store = c.session.scenario.store;
    const layerId = c.session.layerId;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stillHere = (): boolean => !stopped && ctx === c && c.session.layerId === layerId;
    const stopListening = store.onLoad((loadedLayer) => {
      if (loadedLayer !== layerId || complete || timer !== null || !stillHere()) return;
      // Many cells arrive close together: the list is drawn again at most a few times a second.
      timer = setTimeout(() => {
        timer = null;
        if (!stillHere()) return;
        build();
        list().setCurrent(c.session.focusId);
      }, 300);
    });
    stopFilling = () => {
      stopped = true;
      stopListening();
      if (timer !== null) clearTimeout(timer);
    };
    void (async () => {
      const cells = seq().cells;
      const rows = seq().rows;
      for (let i = 0; i < cells.length && stillHere(); i += 4) {
        // One feature of a cell stands for the cell's part.
        const ids = cells.slice(i, i + 4).map((cell) => rows[cell]?.[0]?.[0]);
        await store.ensure(() => [{ layer: layerId, kind: 'core', ids }])?.catch(() => undefined);
      }
    })();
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

  /** The item a header jump goes to: the first item under the next or the previous header. */
  const groupTarget = (
    command: 'list.nextGroup' | 'list.prevGroup',
  ): { id: FeatureId | undefined; wrapped: boolean } => {
    const focusId = ctx!.session.focusId;
    const at = focusId === null ? -1 : (lines.get(focusId)?.group ?? -1);
    const forward = command === 'list.nextGroup';
    let next: number;
    if (forward) next = at + 1;
    // Back from the middle of a group goes to its own header first, as headings do.
    else next = at === -1 ? groups.length - 1 : groupFirst[at] === focusId ? at - 1 : at;
    const wrapped = next < 0 || next >= groups.length;
    return { id: groupFirst[(next + groups.length) % groups.length], wrapped };
  };

  const toGroup = (command: 'list.nextGroup' | 'list.prevGroup'): CommandResult => {
    if (groups.length === 0) return { kind: 'blocked', command, reason: 'empty' };
    if (groups.length === 1) return { kind: 'blocked', command, reason: 'no-groups' };
    const target = groupTarget(command);
    return jump(command, target.id, target.wrapped);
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
        fillInTheRest();
        if (result.focus) show(result.focus);
        else list().setCurrent(null);
        break;
      case 'filter':
        // The same list with fewer lines, or all of them again.
        shownAt = null;
        build();
        fillInTheRest();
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
      parts.push(group.header + ', ' + countNoun(group.count, noun()) + '.');
    }
    parts.push((lineText(to.id) ?? to.label) + '.');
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

    // An item's line says how it lies from the item before it, and that step is stored with
    // the item it starts from.
    focusNeeds(layerId, id, c) {
      const ids = c.session.sequence(layerId).order;
      const at = ids.indexOf(id);
      return at > 0 ? [{ layer: layerId, kind: 'core', ids: [ids[at - 1]] }] : [];
    },
    needs(what, _args, c) {
      const layer = c.session.layerId;
      const kit = kitOf(mode, c);
      const ids = c.session.sequence().order;
      switch (what) {
        case 'enter':
          return kit(layer, startFeature(c) ?? ids[0]);
        case 'list.first':
          return kit(layer, ids[0]);
        case 'list.last':
          return kit(layer, ids[ids.length - 1]);
        case 'list.nextGroup':
        case 'list.prevGroup':
          return ctx ? kit(layer, groupTarget(what).id) : [];
        default:
          return [];
      }
    },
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
        case 'filter':
          if (!result.focus) return filterText(result);
          return (
            filterText(result) +
            ' ' +
            itemText({
              kind: 'moved',
              command: 'focus.jumpTo',
              via: 'jump',
              from: null,
              to: result.focus,
              position: {
                index: (lines.get(result.focus.id)?.index ?? 0) + 1,
                total: lines.size,
              },
            })
          );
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
            fillInTheRest();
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
              filterNote(c) +
              countNoun(lines.size, noun()) +
              (groups.length > 1
                ? ', with headers ' + LIST_GROUP_LABELS[grouping].toLowerCase()
                : '') +
              '. ' +
              (listView === 'both' ? '' : LIST_VIEW_LABELS[listView] + '. ') +
              item,
      );
      // The rest of a large layer's list is asked for only now, after the announcement.
      fillInTheRest();
    },

    exit() {
      stopFilling?.();
      stopFilling = null;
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
