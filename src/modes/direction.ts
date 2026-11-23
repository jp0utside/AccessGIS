// Mode: direction (docs/DESIGN.md section 5.3).
// Structure: the neighbor graph from neighbors.json.
// Keyboard: a key per compass direction. Switches: scan the available directions, then go.

import type { CommandHandler, CommandId, CommandResult, FeatureFacts } from '../commands/types';
import { DIRECTIONS, type Direction8, type NeighborLink } from '../data/types';
import { bearingDirection, candidateText, directionWord } from '../describe/phrases';
import type { Binding } from '../input/profiles';
import {
  COMMON_COMMANDS,
  announceCore,
  commonKeyboardBindings,
  helpFromBindings,
  renderCore,
  startMode,
} from './base';
import type { Mode, ModeContext } from './types';

interface Choice {
  direction: Direction8;
  link: NeighborLink;
}

// The eight directions sit on the keys of a number pad: arrows for the four sides, and
// Home, Page Up, End, Page Down for the corners. The digits work too.
const DIRECTION_KEYS: { direction: Direction8; inputs: string[]; keyLabel: string }[] = [
  { direction: 'N', inputs: ['ArrowUp', '8'], keyLabel: 'Up arrow' },
  { direction: 'NE', inputs: ['PageUp', '9'], keyLabel: 'Page Up' },
  { direction: 'E', inputs: ['ArrowRight', '6'], keyLabel: 'Right arrow' },
  { direction: 'SE', inputs: ['PageDown', '3'], keyLabel: 'Page Down' },
  { direction: 'S', inputs: ['ArrowDown', '2'], keyLabel: 'Down arrow' },
  { direction: 'SW', inputs: ['End', '1'], keyLabel: 'End' },
  { direction: 'W', inputs: ['ArrowLeft', '4'], keyLabel: 'Left arrow' },
  { direction: 'NW', inputs: ['Home', '7'], keyLabel: 'Home' },
];

const BINDINGS: Binding[] = [
  ...DIRECTION_KEYS.flatMap(({ direction, inputs, keyLabel }) =>
    inputs.map(
      (input): Binding => ({
        profile: 'keyboard',
        input,
        command: 'focus.neighbor',
        args: { direction },
        keyLabel,
        does: 'Go ' + directionWord(direction),
      }),
    ),
  ),
  {
    profile: 'keyboard',
    input: 'Space',
    command: 'neighbor.cycle',
    keyLabel: 'Space',
    does: 'Hear the next direction that has a neighbor',
  },
  {
    profile: 'keyboard',
    input: 'Enter',
    command: 'neighbor.go',
    keyLabel: 'Enter',
    does: 'Go to the neighbor you just heard',
  },
  ...commonKeyboardBindings({ zoomKeys: true }),
  {
    profile: 'switch2',
    input: 'switch1',
    command: 'neighbor.cycle',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next direction that has a neighbor',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    command: 'neighbor.go',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Go to that neighbor',
  },
];

export function createDirectionMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  /** Index into choices() of the neighbor on offer, or -1. */
  let choiceIndex = -1;

  /**
   * The neighbors that can be scanned from the focus, clockwise from north.
   * Points: one per compass sector. Polygons: every feature that shares a border, so each one
   * can be reached even when two lie in the same sector.
   */
  const choices = (): Choice[] => {
    const session = ctx!.session;
    if (session.focusId === null) return [];
    const entry = session.layer.neighbors.features[String(session.focusId)];
    if (!entry) return [];
    if (entry.borders && entry.borders.length > 0) {
      return entry.borders
        .map((link) => ({ direction: bearingDirection(link.bearingDeg), link }))
        .sort((a, b) => a.link.bearingDeg - b.link.bearingDeg);
    }
    return DIRECTIONS.flatMap((direction) => {
      const link = entry.sectors[direction];
      return link ? [{ direction, link }] : [];
    });
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'neighbor.cycle': () => {
      const command = 'neighbor.cycle';
      if (ctx!.session.focusId === null) return { kind: 'blocked', command, reason: 'no-focus' };
      const list = choices();
      if (list.length === 0) return { kind: 'blocked', command, reason: 'no-neighbor' };
      choiceIndex = (choiceIndex + 1) % list.length;
      const choice = list[choiceIndex]!;
      return {
        kind: 'candidate',
        command,
        target: ctx!.session.facts(choice.link.id),
        direction: choice.direction,
        distanceM: choice.link.distanceM,
        bearingDeg: choice.link.bearingDeg,
        index: choiceIndex + 1,
        total: list.length,
      };
    },
    'neighbor.go': () => {
      const command = 'neighbor.go';
      const session = ctx!.session;
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      const choice = choices()[choiceIndex];
      if (!choice) return { kind: 'blocked', command, reason: 'no-candidate' };
      session.setFocus(choice.link.id);
      return {
        kind: 'moved',
        command,
        via: 'neighbor',
        from,
        to: session.facts(choice.link.id),
        direction: choice.direction,
        distanceM: choice.link.distanceM,
        bearingDeg: choice.link.bearingDeg,
      };
    },
  };

  /** Boxes of the focus and its neighbors: the view holds every place one move away. */
  const neighborhood = (focus: FeatureFacts): FeatureFacts['bbox'][] => {
    const session = ctx!.session;
    return [focus.bbox, ...choices().map((c) => session.facts(c.link.id).bbox)];
  };

  const render = (result: CommandResult): void => {
    const surface = ctx!.surface;
    switch (result.kind) {
      case 'moved':
        choiceIndex = -1;
        renderCore(result, ctx!);
        surface.fit(neighborhood(result.to));
        break;
      case 'candidate':
        surface.candidate(result.target);
        break;
      case 'layerChanged': {
        choiceIndex = -1;
        renderCore(result, ctx!);
        if (result.focus) {
          surface.highlight(result.focus);
          surface.fit(neighborhood(result.focus));
        }
        break;
      }
      default:
        renderCore(result, ctx!);
    }
  };

  const mode: Mode = {
    id: 'direction',
    label: 'Direction',
    summary:
      'Every place is linked to its nearest neighbor in each compass direction. ' +
      'You move from place to place by choosing a direction.',
    layers: {
      structure: 'The neighbor graph: nearest place in each of 8 directions, or shared borders.',
      navigation: 'Jump to the neighbor in a direction.',
      description: 'Direction, distance, name and city. Or the name only.',
      input: 'Arrow keys and corner keys; or two switches (scan directions, go).',
      visual: 'The place is ringed; the neighbor on offer gets a dashed ring.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'focus.neighbor',
      'neighbor.cycle',
      'neighbor.go',
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    help: (profile) => helpFromBindings(BINDINGS, profile),
    embedded: {
      hint: 'Map of places linked by direction. Press Enter to use the map. Escape leaves it.',
    },

    announce(result, c) {
      const { verbosity } = c.settings.get();
      switch (result.kind) {
        case 'candidate':
          return candidateText(result, verbosity);
        case 'layerChanged': {
          const head = announceCore(result, c, mode) ?? '';
          return result.focus ? head + ' ' + result.focus.label + '.' : head;
        }
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      choiceIndex = -1;
      c.session.scope = null;
      stop = startMode(mode, c, { extensions, render });
      c.surface.setFocusLayer(c.session.layerId);
      // Start from the first feature in the layer's order.
      const first = c.session.layer.order.order[0];
      if (first === undefined) {
        c.announcer.announce('Direction. This layer is empty.');
        return;
      }
      c.session.setFocus(first, false);
      const focus = c.session.facts(first);
      c.surface.highlight(focus);
      c.surface.fit(neighborhood(focus));
      const { verbosity } = c.settings.get();
      const open = choices().map((ch) => directionWord(ch.direction));
      c.announcer.announce(
        verbosity === 'brief'
          ? focus.label
          : 'Direction. You are at ' +
              focus.label +
              '. ' +
              (open.length
                ? 'Neighbors to the ' + [...new Set(open)].join(', ') + '.'
                : 'No neighbors.'),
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
