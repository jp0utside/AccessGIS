// Mode: arrow-picker (docs/DESIGN.md section 5.3). It replaces Milestone 1's "direction".
// From the focused feature an arrow leads to every feature next to it. The user scrolls through
// the arrows; the arrow on offer previews its target; Select goes there, and the new feature's
// full information is shown and announced at once.

import { describeFacts } from '../commands/core';
import type {
  ArrowGroupKey,
  CommandHandler,
  CommandId,
  CommandResult,
  Fact,
  FeatureFacts,
} from '../commands/types';
import { DIRECTIONS, type AdjacentLink } from '../data/types';
import {
  arrowCountText,
  arrowGroupSuffix,
  arrowGroupText,
  arrowGroupWord,
  atSameSpot,
  bearingDirection,
  candidateText,
  capitalize,
  directionWord,
  distanceText,
  filterText,
  landedText,
} from '../describe/phrases';
import type { Binding } from '../input/profiles';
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
  startMode,
} from './base';
import { startFeature, type Mode, type ModeContext } from './types';

const key = (input: string, command: CommandId, keyLabel: string, does: string): Binding => ({
  profile: 'keyboard',
  input,
  command,
  keyLabel,
  does,
});

const NEXT_KEYS = 'Right or Down arrow, or Space';
const PREV_KEYS = 'Left or Up arrow';

// With switches a place with many arrows is scanned in two steps: directions, then arrows.
const SWITCH_NEXT = 'Next arrow, clockwise. Where there are many arrows: next direction first';
const SWITCH_GO = 'Go to the place the arrow points to, or open the direction to hear its arrows';

const BINDINGS: Binding[] = [
  key('ArrowRight', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('ArrowDown', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('Space', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('ArrowLeft', 'arrow.prev', PREV_KEYS, 'Previous arrow'),
  key('ArrowUp', 'arrow.prev', PREV_KEYS, 'Previous arrow'),
  key('Enter', 'arrow.go', 'Enter', 'Go to the place the arrow points to'),
  ...commonKeyboardBindings({ zoomKeys: true, zones: true }),
  {
    profile: 'switch2',
    input: 'switch1',
    command: 'arrow.next',
    keyLabel: 'Switch 1 (Space)',
    does: SWITCH_NEXT,
  },
  {
    profile: 'switch2',
    input: 'switch2',
    command: 'arrow.go',
    keyLabel: 'Switch 2 (Enter)',
    does: SWITCH_GO,
  },
  // One switch: the scan scrolls the arrows; the switch goes.
  ...scanBindings(
    undefined,
    { command: 'arrow.next', does: SWITCH_NEXT },
    { command: 'arrow.go', does: SWITCH_GO },
  ),
  ...menuBindings(),
];

/** With switches, the scroll has one more stop after the last arrow: the command menu. */
const MENU_STOP = 'Command menu';
/** Two-step scanning: the stop after the last arrow of a direction. */
const BACK_STOP = 'Back to the directions';

/** One thing the scroll can stop on. */
type Stop =
  | { kind: 'arrow'; link: AdjacentLink }
  | { kind: 'group'; direction: ArrowGroupKey; links: AdjacentLink[] }
  | { kind: 'menu' }
  | { kind: 'back' };

export function createArrowPickerMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  /** Index into stops() of the stop on offer, or -1 when none is. */
  let arrowIndex = -1;
  /** Two-step scanning: the direction whose arrows are being scrolled, or null in step 1. */
  let openGroup: ArrowGroupKey | null = null;

  /**
   * The features next to a feature, clockwise from north, from neighbors.json. With a filter
   * on, only the arrows that lead to a place that passes it.
   */
  const arrowsOf = (id: number | null): AdjacentLink[] =>
    id === null
      ? []
      : (ctx!.session.layer.neighbors.features[String(id)]?.adjacent ?? []).filter((link) =>
          ctx!.session.passes(link.id),
        );
  const arrows = (): AdjacentLink[] => arrowsOf(ctx!.session.focusId);

  /**
   * Switch users have no key for the command menu, so their scroll ends with a stop for it.
   * Keyboard users press M and their scroll has arrows only.
   */
  const hasMenuStop = (): boolean => ctx!.settings.get().profile !== 'keyboard';

  /**
   * Two-step scanning (docs/DESIGN.md section 5.3): with a switch profile, a place with more
   * arrows than the setting allows is scanned by compass direction first. A keyboard scrolls
   * every arrow directly, as before.
   */
  const twoStep = (): boolean => {
    const { profile, arrowGroupOver } = ctx!.settings.get();
    return profile !== 'keyboard' && arrowGroupOver > 0 && arrows().length > arrowGroupOver;
  };

  /**
   * The group an arrow belongs to: the compass word for its bearing, or "here" for a place at
   * the very spot of this one. Both the bearing and the distance come from the build step.
   */
  const groupOf = (link: AdjacentLink): ArrowGroupKey =>
    atSameSpot(link.distanceM) ? 'here' : bearingDirection(link.bearingDeg);

  /**
   * The arrows by group: places at the same spot first, then the compass directions clockwise
   * from north. Only groups that have arrows.
   */
  const groups = (): { direction: ArrowGroupKey; links: AdjacentLink[] }[] => {
    const byGroup = new Map<ArrowGroupKey, AdjacentLink[]>();
    for (const link of arrows()) {
      const key = groupOf(link);
      byGroup.set(key, [...(byGroup.get(key) ?? []), link]);
    }
    return (['here', ...DIRECTIONS] as ArrowGroupKey[])
      .filter((key) => byGroup.has(key))
      .map((direction) => ({ direction, links: byGroup.get(direction)! }));
  };

  /** What the scroll stops on now, in order. */
  const stops = (): Stop[] => {
    const arrow = (link: AdjacentLink): Stop => ({ kind: 'arrow', link });
    if (!twoStep()) {
      return [...arrows().map(arrow), ...(hasMenuStop() ? [{ kind: 'menu' } as const] : [])];
    }
    const all = groups();
    const open = all.find((g) => g.direction === openGroup);
    if (!open) return [...all.map((g) => ({ kind: 'group', ...g }) as const), { kind: 'menu' }];
    return [...open.links.map(arrow), { kind: 'back' }];
  };

  const resetScroll = (): void => {
    arrowIndex = -1;
    openGroup = null;
  };

  /** The result for the stop the scroll is on. */
  const offered = (command: 'arrow.next' | 'arrow.prev' | 'arrow.go'): CommandResult => {
    const session = ctx!.session;
    const list = stops();
    const stop = list[arrowIndex]!;
    switch (stop.kind) {
      case 'menu':
        return {
          kind: 'scanItem',
          command,
          label: MENU_STOP,
          index: list.length,
          total: list.length,
        };
      case 'back':
        return {
          kind: 'scanItem',
          command,
          label: BACK_STOP,
          index: list.length,
          total: list.length,
        };
      case 'group':
        return {
          kind: 'arrowGroup',
          command,
          direction: stop.direction,
          count: stop.links.length,
          names: stop.links.map((link) => session.facts(link.id).label),
          index: arrowIndex + 1,
          total: list.filter((s) => s.kind === 'group').length,
        };
      case 'arrow':
        return {
          kind: 'candidate',
          command,
          target: session.facts(stop.link.id),
          direction: bearingDirection(stop.link.bearingDeg),
          distanceM: stop.link.distanceM,
          bearingDeg: stop.link.bearingDeg,
          index: arrowIndex + 1,
          total: list.filter((s) => s.kind === 'arrow').length,
          ...(openGroup ? { group: openGroup } : {}),
        };
    }
  };

  const offer = (command: 'arrow.next' | 'arrow.prev'): CommandResult => {
    const session = ctx!.session;
    if (session.focusId === null) return { kind: 'blocked', command, reason: 'no-focus' };
    const count = stops().length;
    if (count === 0) return { kind: 'blocked', command, reason: 'no-neighbor' };
    if (command === 'arrow.next') arrowIndex = (arrowIndex + 1) % count;
    else arrowIndex = (arrowIndex <= 0 ? count : arrowIndex) - 1;
    return offered(command);
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'arrow.next': () => offer('arrow.next'),
    'arrow.prev': () => offer('arrow.prev'),
    'arrow.go': () => {
      const command = 'arrow.go';
      const session = ctx!.session;
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      const stop = stops()[arrowIndex];
      if (!stop) return { kind: 'blocked', command, reason: 'no-candidate' };
      switch (stop.kind) {
        case 'menu':
          // The stop after the last arrow: open the command menu.
          resetScroll();
          return ctx!.registry.call('menu.open');
        case 'group':
          // Step 2: the arrows of this direction. The first one is on offer at once.
          openGroup = stop.direction;
          arrowIndex = 0;
          return offered(command);
        case 'back': {
          // Back to step 1, on the direction that was open.
          const was = openGroup;
          openGroup = null;
          arrowIndex = Math.max(
            0,
            groups().findIndex((g) => g.direction === was),
          );
          return offered(command);
        }
        case 'arrow': {
          const link = stop.link;
          resetScroll();
          session.setFocus(link.id);
          return {
            kind: 'moved',
            command,
            via: 'neighbor',
            from,
            to: session.facts(link.id),
            direction: bearingDirection(link.bearingDeg),
            distanceM: link.distanceM,
            bearingDeg: link.bearingDeg,
            // Everything about the new place travels with the move: no separate "open details".
            attributes: describeFacts(session, link.id, 'full'),
            choices: arrowsOf(link.id).length,
          };
        }
      }
    },
  };

  const placeRows = (feature: FeatureFacts): Fact[] => {
    const rows: Fact[] = [];
    if (feature.context?.city) rows.push({ label: 'City', value: feature.context.city.name });
    if (feature.context?.district) {
      rows.push({ label: 'District', value: feature.context.district.name });
    }
    return rows;
  };

  /** Draw the focused feature, its arrows and its full information. */
  const showLanding = (focus: FeatureFacts, cameFrom: FeatureFacts | null, fit = true): void => {
    const c = ctx!;
    const { session, surface } = c;
    const list = arrows();
    surface.candidate(null);
    surface.highlight(focus);
    surface.arrows(
      list.map((link) => {
        const target = session.facts(link.id);
        return { from: focus.point, to: target.point, active: false, label: target.label };
      }),
    );
    // The view holds the focus and every place an arrow leads to.
    if (fit) {
      surface.fit(
        [focus.bbox, ...list.map((link) => session.facts(link.id).bbox)],
        cameFrom ? { from: cameFrom.point, to: focus.point } : undefined,
      );
    }
    c.panel.show({
      kicker: 'You are at',
      title: focus.label,
      rows: [
        ...placeRows(focus),
        ...describeFacts(session, focus.id, 'full'),
        { label: 'Arrows', value: String(list.length) },
      ],
    });
  };

  type Candidate = Extract<CommandResult, { kind: 'candidate' }>;
  type ArrowGroup = Extract<CommandResult, { kind: 'arrowGroup' }>;

  /** Draw the arrows again, thick for the ones that are on offer. */
  const drawArrows = (isActive: (link: AdjacentLink) => boolean): void => {
    const c = ctx!;
    const focus = c.session.focusFacts();
    if (!focus) return;
    c.surface.arrows(
      arrows().map((link) => {
        const target = c.session.facts(link.id);
        return { from: focus.point, to: target.point, active: isActive(link), label: target.label };
      }),
    );
  };

  /** Step 1 of two-step scanning: every arrow of the direction on offer is drawn thick. */
  const showGroup = (result: ArrowGroup): void => {
    const c = ctx!;
    const focus = c.session.focusFacts();
    if (!focus) return;
    // No single place is on offer, so the place you are at keeps the focus mark.
    c.surface.candidate(null);
    c.surface.highlight(focus);
    drawArrows((link) => groupOf(link) === result.direction);
    c.panel.show({
      kicker: 'Direction ' + result.index + ' of ' + result.total,
      title: arrowGroupWord(result.direction),
      rows: [
        { label: 'Places', value: String(result.count) },
        ...result.names.map((name) => ({ label: '', value: name })),
      ],
    });
  };

  const showOffer = (result: Candidate): void => {
    const c = ctx!;
    const focus = c.session.focusFacts();
    if (!focus) return;
    drawArrows((link) => link.id === result.target.id);
    c.surface.candidate(result.target);
    c.panel.show({
      kicker:
        'Arrow ' +
        result.index +
        ' of ' +
        result.total +
        (result.group ? arrowGroupSuffix(result.group) : '') +
        ' points to',
      title: result.target.label,
      rows: [
        ...(atSameSpot(result.distanceM)
          ? [{ label: 'Where', value: 'At the same spot' }]
          : [
              { label: 'Direction', value: capitalize(directionWord(result.direction)) },
              { label: 'Distance', value: distanceText(result.distanceM) },
            ]),
        ...placeRows(result.target),
      ],
    });
  };

  const render = (result: CommandResult): void => {
    switch (result.kind) {
      case 'moved':
        resetScroll();
        showLanding(result.to, result.from);
        break;
      case 'candidate':
        showOffer(result);
        break;
      case 'arrowGroup':
        showGroup(result);
        break;
      case 'scanItem': {
        // The menu stop or the way back to the directions: no arrow is on offer.
        const focus = ctx!.session.focusFacts();
        if (focus) showLanding(focus, null, false);
        ctx!.panel.show({
          kicker:
            result.label === BACK_STOP ? 'After the last arrow this way' : 'After the last arrow',
          title: result.label,
          rows: [],
        });
        break;
      }
      case 'filter':
        // Other arrows: only those that lead to a place that passes.
        resetScroll();
        if (result.focus) showLanding(result.focus, null);
        else ctx!.panel.show(null);
        break;
      case 'level':
        // Up or down the hierarchy: the same landing as after an arrow, on the other layer.
        resetScroll();
        ctx!.surface.clear();
        ctx!.surface.setFocusLayer(result.layerId);
        showLanding(result.to, null);
        break;
      case 'layerChanged':
        resetScroll();
        renderCore(result, ctx!);
        if (result.focus) showLanding(result.focus, null);
        else ctx!.panel.show(null);
        break;
      default:
        renderCore(result, ctx!);
    }
  };

  /**
   * With a filter on, the places that pass may not all be linked by arrows. The command menu
   * then has the next and the previous place of the filter, so that none is out of reach.
   */
  const filterHint = (): string => {
    const session = ctx!.session;
    if (!session.filter || session.focusId === null) return '';
    const reachable = arrows().length;
    const others = session.filter.ids.size - 1;
    return others > reachable ? 'The command menu has the next place in the filter.' : '';
  };

  const mode: Mode = {
    id: 'arrow-picker',
    label: 'Arrow picker',
    summary:
      'From the place you are at, an arrow leads to each place next to it. You scroll through ' +
      'the arrows, hear where each one goes, and pick one. When you land, everything about ' +
      'the new place is shown and said at once.',
    layers: {
      structure:
        'Adjacency: areas that share a border; for points, natural neighbors with very long ' +
        'links removed. Every place can be reached.',
      navigation:
        'Scroll through the arrows, clockwise from north. Go along the chosen arrow. With ' +
        'switches, a place with many arrows is scanned in two steps: the direction, then the ' +
        'arrows that point that way.',
      description:
        'Arrow on offer: direction, distance, name and city. On landing: the full ' +
        'information for the place, and how many arrows lead on.',
      input: 'Arrow keys or Space to scroll, Enter to go; two switches; or one switch.',
      visual:
        'Arrows are drawn from the place to its neighbors. The arrow on offer is thick, and ' +
        'its target is highlighted and labeled. A panel shows the same in text.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'arrow.next',
      'arrow.prev',
      'arrow.go',
      'focus.next',
      'focus.prev',
      'focus.jumpTo',
      'focus.parent',
      'focus.child',
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    help: (profile) => helpFromBindings(BINDINGS, profile),
    embedded: {
      hint: 'Map of places linked by arrows. Press Enter to use the map. Escape leaves it.',
    },
    menuAccess: 'after the last arrow',
    // With a filter on, the places that pass are also reached in the layer's order, because
    // the arrows between them may not join them all.
    menuItems: () =>
      ctx?.session.filter
        ? [
            {
              id: 'filter-next',
              label: 'Next place in the filter',
              act: { type: 'command', command: 'focus.next' },
            },
            {
              id: 'filter-prev',
              label: 'Previous place in the filter',
              act: { type: 'command', command: 'focus.prev' },
            },
          ]
        : [],

    // A place is shown with its arrows, so it needs its links and the places they lead to.
    focusNeeds: (layerId, id, c) => [
      { layer: layerId, kind: 'neighbors', ids: [id] },
      {
        layer: layerId,
        kind: 'core',
        ids: (c.session.layerOf(layerId).neighbors.features[String(id)]?.adjacent ?? []).map(
          (link) => link.id,
        ),
      },
    ],
    needs(what, _args, c) {
      const layer = c.session.layerId;
      const kit = kitOf(mode, c);
      if (what === 'enter') return kit(layer, startFeature(c) ?? c.session.sequence().order[0]);
      if (!ctx) return [];
      if (what === 'arrow.go') {
        const stop = stops()[arrowIndex];
        return stop?.kind === 'arrow' ? kit(layer, stop.link.id) : [];
      }
      // Ahead of time: the places the arrows lead to, with their own arrows.
      if (what === 'ahead') return arrows().flatMap((link) => kit(layer, link.id));
      return [];
    },

    announce(result, c) {
      const { verbosity } = c.settings.get();
      switch (result.kind) {
        case 'candidate':
          return candidateText(result, verbosity);
        case 'arrowGroup':
          return arrowGroupText(result, verbosity);
        case 'scanItem':
          return verbosity === 'brief' ? result.label : result.label + '. Select to open it.';
        case 'moved':
          return result.attributes
            ? landedText(
                result.to,
                verbosity === 'full'
                  ? result.attributes
                  : describeFacts(c.session, result.to.id, 'standard', result.to.layerId),
                result.choices ?? 0,
                verbosity,
              )
            : announceCore(result, c, mode);
        case 'level': {
          // The level, then how many arrows lead on from the new place.
          const head = announceCore(result, c, mode) ?? '';
          return verbosity === 'brief' ? head : head + ' ' + arrowCountText(arrows().length);
        }
        case 'layerChanged': {
          const head = announceCore(result, c, mode) ?? '';
          if (!result.focus) return head;
          return (
            head +
            ' ' +
            landedText(
              result.focus,
              describeFacts(c.session, result.focus.id, 'standard'),
              arrows().length,
              verbosity,
            )
          );
        }
        case 'filter': {
          if (!result.focus) return filterText(result);
          const landed = landedText(
            result.focus,
            describeFacts(c.session, result.focus.id, 'standard'),
            arrows().length,
            verbosity,
          );
          return filterText(result) + ' ' + landed + ' ' + filterHint();
        }
        case 'blocked':
          if (result.reason === 'no-neighbor') return arrowCountText(0) + ' ' + filterHint();
          if (result.reason === 'no-candidate') return 'No arrow is chosen yet.';
          return announceCore(result, c, mode);
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      resetScroll();
      c.session.scope = null;
      stop = startMode(mode, c, {
        extensions,
        render,
        onSettings(settings, previous) {
          // Another input profile or another limit changes what the scroll stops on.
          if (
            settings.profile !== previous.profile ||
            settings.arrowGroupOver !== previous.arrowGroupOver
          ) {
            resetScroll();
          }
        },
      });
      c.surface.setFocusLayer(c.session.layerId);
      // Start from the feature asked for, or the first feature in the layer's order.
      const first = startFeature(c) ?? c.session.sequence().order[0];
      if (first === undefined) {
        c.announcer.announce('Arrow picker. This layer is empty.');
        return;
      }
      c.session.setFocus(first, false);
      const focus = c.session.facts(first);
      showLanding(focus, null);
      const { verbosity } = c.settings.get();
      const landed = landedText(
        focus,
        describeFacts(c.session, first, verbosity === 'full' ? 'full' : 'standard'),
        arrows().length,
        verbosity,
      );
      c.announcer.announce(
        verbosity === 'brief' ? landed : 'Arrow picker. ' + filterNote(c) + 'You are at ' + landed,
      );
    },

    exit() {
      stop?.();
      stop = null;
      ctx = null;
    },
  };
  return mode;
}
