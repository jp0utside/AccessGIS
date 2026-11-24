// Mode: arrow-picker (docs/DESIGN.md section 5.3). It replaces Milestone 1's "direction".
// From the focused feature an arrow leads to every feature next to it. The user scrolls through
// the arrows; the arrow on offer previews its target; Select goes there, and the new feature's
// full information is shown and announced at once.

import { describeFacts } from '../commands/core';
import type {
  CommandHandler,
  CommandId,
  CommandResult,
  Fact,
  FeatureFacts,
} from '../commands/types';
import type { AdjacentLink } from '../data/types';
import {
  arrowCountText,
  bearingDirection,
  candidateText,
  capitalize,
  directionWord,
  distanceText,
  landedText,
} from '../describe/phrases';
import type { Binding } from '../input/profiles';
import {
  COMMON_COMMANDS,
  announceCore,
  commonKeyboardBindings,
  helpFromBindings,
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

const BINDINGS: Binding[] = [
  key('ArrowRight', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('ArrowDown', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('Space', 'arrow.next', NEXT_KEYS, 'Next arrow, clockwise'),
  key('ArrowLeft', 'arrow.prev', PREV_KEYS, 'Previous arrow'),
  key('ArrowUp', 'arrow.prev', PREV_KEYS, 'Previous arrow'),
  key('Enter', 'arrow.go', 'Enter', 'Go to the place the arrow points to'),
  ...commonKeyboardBindings({ zoomKeys: true }),
  {
    profile: 'switch2',
    input: 'switch1',
    command: 'arrow.next',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next arrow, clockwise',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    command: 'arrow.go',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Go to the place the arrow points to',
  },
  // One switch: the scan scrolls the arrows; the switch goes.
  ...scanBindings(
    undefined,
    { command: 'arrow.next', does: 'Next arrow, clockwise' },
    { command: 'arrow.go', does: 'Go to the place the arrow points to' },
  ),
  ...menuBindings(),
];

/** With switches, the scroll has one more stop after the last arrow: the command menu. */
const MENU_STOP = 'Command menu';

export function createArrowPickerMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  /** Index into arrows() of the arrow on offer, or -1 when none is. */
  let arrowIndex = -1;

  /** The features next to a feature, clockwise from north, from neighbors.json. */
  const arrowsOf = (id: number | null): AdjacentLink[] =>
    id === null ? [] : (ctx!.session.layer.neighbors.features[String(id)]?.adjacent ?? []);
  const arrows = (): AdjacentLink[] => arrowsOf(ctx!.session.focusId);

  /**
   * Switch users have no key for the command menu, so their scroll ends with a stop for it.
   * Keyboard users press M and their scroll has arrows only.
   */
  const hasMenuStop = (): boolean => ctx!.settings.get().profile !== 'keyboard';

  const offer = (command: 'arrow.next' | 'arrow.prev'): CommandResult => {
    const session = ctx!.session;
    if (session.focusId === null) return { kind: 'blocked', command, reason: 'no-focus' };
    const list = arrows();
    const stops = list.length + (hasMenuStop() ? 1 : 0);
    if (stops === 0) return { kind: 'blocked', command, reason: 'no-neighbor' };
    if (command === 'arrow.next') arrowIndex = (arrowIndex + 1) % stops;
    else arrowIndex = (arrowIndex <= 0 ? stops : arrowIndex) - 1;
    if (arrowIndex === list.length) {
      return { kind: 'scanItem', command, label: MENU_STOP, index: stops, total: stops };
    }
    const link = list[arrowIndex]!;
    return {
      kind: 'candidate',
      command,
      target: session.facts(link.id),
      direction: bearingDirection(link.bearingDeg),
      distanceM: link.distanceM,
      bearingDeg: link.bearingDeg,
      index: arrowIndex + 1,
      total: list.length,
    };
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'arrow.next': () => offer('arrow.next'),
    'arrow.prev': () => offer('arrow.prev'),
    'arrow.go': () => {
      const command = 'arrow.go';
      const session = ctx!.session;
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      if (hasMenuStop() && arrowIndex === arrows().length) {
        // The stop after the last arrow: open the command menu.
        arrowIndex = -1;
        return ctx!.registry.call('menu.open');
      }
      const link = arrows()[arrowIndex];
      if (!link) return { kind: 'blocked', command, reason: 'no-candidate' };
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

  const showOffer = (result: Candidate): void => {
    const c = ctx!;
    const focus = c.session.focusFacts();
    if (!focus) return;
    c.surface.arrows(
      arrows().map((link, i) => {
        const target = c.session.facts(link.id);
        return {
          from: focus.point,
          to: target.point,
          active: i === result.index - 1,
          label: target.label,
        };
      }),
    );
    c.surface.candidate(result.target);
    c.panel.show({
      kicker: 'Arrow ' + result.index + ' of ' + result.total + ' points to',
      title: result.target.label,
      rows: [
        { label: 'Direction', value: capitalize(directionWord(result.direction)) },
        { label: 'Distance', value: distanceText(result.distanceM) },
        ...placeRows(result.target),
      ],
    });
  };

  const render = (result: CommandResult): void => {
    switch (result.kind) {
      case 'moved':
        arrowIndex = -1;
        showLanding(result.to, result.from);
        break;
      case 'candidate':
        showOffer(result);
        break;
      case 'scanItem': {
        // The menu stop: no arrow is on offer.
        const focus = ctx!.session.focusFacts();
        if (focus) showLanding(focus, null, false);
        ctx!.panel.show({ kicker: 'After the last arrow', title: MENU_STOP, rows: [] });
        break;
      }
      case 'layerChanged':
        arrowIndex = -1;
        renderCore(result, ctx!);
        if (result.focus) showLanding(result.focus, null);
        else ctx!.panel.show(null);
        break;
      default:
        renderCore(result, ctx!);
    }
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
      navigation: 'Scroll through the arrows, clockwise from north. Go along the chosen arrow.',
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
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    help: (profile) => helpFromBindings(BINDINGS, profile),
    embedded: {
      hint: 'Map of places linked by arrows. Press Enter to use the map. Escape leaves it.',
    },
    menuAccess: 'after the last arrow',

    announce(result, c) {
      const { verbosity } = c.settings.get();
      switch (result.kind) {
        case 'candidate':
          return candidateText(result, verbosity);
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
        case 'blocked':
          if (result.reason === 'no-neighbor') return arrowCountText(0);
          if (result.reason === 'no-candidate') return 'No arrow is chosen yet.';
          return announceCore(result, c, mode);
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      arrowIndex = -1;
      c.session.scope = null;
      stop = startMode(mode, c, { extensions, render });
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
      c.announcer.announce(verbosity === 'brief' ? landed : 'Arrow picker. You are at ' + landed);
    },

    exit() {
      stop?.();
      stop = null;
      ctx = null;
    },
  };
  return mode;
}
