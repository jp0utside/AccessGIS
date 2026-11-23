// Mode: segmentation (docs/DESIGN.md section 5.2).
// Structure: grid cells along a Hilbert curve, read from order.json.
// Two levels: move between non-empty cells, then enter a cell and step through its features.

import { layerDef } from '../data/catalog';
import type { CellFacts, CommandHandler, CommandId, CommandResult } from '../commands/types';
import { cellText, movedText } from '../describe/phrases';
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

type Level = 'cells' | 'features';

const key = (
  input: string,
  when: Level,
  command: CommandId,
  keyLabel: string,
  does: string,
  args = {},
): Binding => ({ profile: 'keyboard', input, when, command, keyLabel, does, args });

const BINDINGS: Binding[] = [
  key('ArrowRight', 'cells', 'cell.next', 'Right or Down arrow', 'Next cell'),
  key('ArrowDown', 'cells', 'cell.next', 'Right or Down arrow', 'Next cell'),
  key('ArrowLeft', 'cells', 'cell.prev', 'Left or Up arrow', 'Previous cell'),
  key('ArrowUp', 'cells', 'cell.prev', 'Left or Up arrow', 'Previous cell'),
  key('Enter', 'cells', 'cell.enter', 'Enter', 'Go into the cell'),
  key('ArrowRight', 'features', 'focus.next', 'Right or Down arrow', 'Next place in the cell'),
  key('ArrowDown', 'features', 'focus.next', 'Right or Down arrow', 'Next place in the cell'),
  key('ArrowLeft', 'features', 'focus.prev', 'Left or Up arrow', 'Previous place in the cell'),
  key('ArrowUp', 'features', 'focus.prev', 'Left or Up arrow', 'Previous place in the cell'),
  key('Enter', 'features', 'info.describe', 'Enter', 'Describe the place', { level: 'standard' }),
  key('Backspace', 'features', 'cell.exit', 'Backspace', 'Back to the cells'),
  ...commonKeyboardBindings({ zoomKeys: true }),
  {
    profile: 'switch2',
    input: 'switch1',
    when: 'cells',
    command: 'cell.next',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next cell',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    when: 'cells',
    command: 'cell.enter',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Go into the cell',
  },
  {
    profile: 'switch2',
    input: 'switch1',
    when: 'features',
    command: 'focus.next',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next place in the cell',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    when: 'features',
    command: 'cell.exit',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Back to the cells',
  },
];

export function createSegmentationMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  let level: Level = 'cells';
  let cellIndex = 0;

  const cells = () => ctx!.session.layer.order.cells;

  const cellFacts = (): CellFacts => {
    const all = cells();
    const cell = all[cellIndex]!;
    return {
      id: cell.id,
      index: cellIndex + 1,
      total: all.length,
      count: cell.featureIds.length,
      places: cell.places,
      bbox: cell.bbox,
      viewBbox: cell.viewBbox,
    };
  };

  const toCells = (): void => {
    level = 'cells';
    ctx!.session.scope = null;
    ctx!.session.setFocus(null, false);
  };

  const moveCell = (command: 'cell.next' | 'cell.prev'): CommandResult => {
    const total = cells().length;
    if (total === 0) return { kind: 'blocked', command, reason: 'empty' };
    if (level === 'features') toCells();
    const next = cellIndex + (command === 'cell.next' ? 1 : -1);
    const wrapped = next < 0 || next >= total;
    cellIndex = (next + total) % total;
    return { kind: 'cell', command, cell: cellFacts(), wrapped };
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'cell.next': () => moveCell('cell.next'),
    'cell.prev': () => moveCell('cell.prev'),
    'cell.enter': () => {
      const command = 'cell.enter';
      if (level === 'features') return { kind: 'blocked', command, reason: 'already-in-cell' };
      const cell = cells()[cellIndex];
      const first = cell?.featureIds[0];
      if (!cell || first === undefined) return { kind: 'blocked', command, reason: 'empty' };
      const session = ctx!.session;
      level = 'features';
      session.scope = cell.featureIds;
      session.setFocus(first, false);
      return { kind: 'cellEntered', command, cell: cellFacts(), first: session.facts(first) };
    },
    'cell.exit': () => {
      const command = 'cell.exit';
      if (level === 'cells') return { kind: 'blocked', command, reason: 'not-in-cell' };
      toCells();
      return { kind: 'cellExited', command, cell: cellFacts() };
    },
  };

  const showCell = (cell: CellFacts): void => {
    const surface = ctx!.surface;
    surface.outline(cell.bbox);
    // The view holds the cell and the ring of cells around it.
    surface.fit([cell.viewBbox]);
  };

  const render = (result: CommandResult): void => {
    const surface = ctx!.surface;
    switch (result.kind) {
      case 'cell':
      case 'cellExited':
        surface.highlight(null);
        showCell(result.cell);
        break;
      case 'cellEntered':
        showCell(result.cell);
        surface.highlight(result.first);
        break;
      case 'layerChanged':
        // A new layer has its own cells: start again at the first one.
        cellIndex = 0;
        toCells();
        renderCore(result, ctx!);
        if (cells().length) showCell(cellFacts());
        break;
      default:
        renderCore(result, ctx!);
    }
  };

  const mode: Mode = {
    id: 'segmentation',
    label: 'Segmentation',
    summary:
      'The map is cut into a grid of cells. You step through the cells that hold something, ' +
      'go into one, and step through the places inside it.',
    layers: {
      structure: 'Grid cells ordered along a Hilbert curve, so the next cell is usually nearby.',
      navigation: 'Next and previous cell; go into a cell; next and previous place; back out.',
      description: 'Cell: where it is and how many places. Place: name and city.',
      input: 'Arrow keys, Enter and Backspace; or two switches (move, select).',
      visual: 'The cell is outlined and the view fits it and the cells around it.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'cell.next',
      'cell.prev',
      'cell.enter',
      'cell.exit',
      'focus.next',
      'focus.prev',
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    context: () => level,
    help: (profile) => helpFromBindings(BINDINGS, profile, level),
    embedded: {
      hint: 'Map of places in a grid of cells. Press Enter to use the map. Escape leaves it.',
    },

    announce(result, c) {
      const { verbosity } = c.settings.get();
      const noun = layerDef(c.session.layerId).noun;
      switch (result.kind) {
        case 'cell':
          return (
            (result.wrapped && verbosity !== 'brief'
              ? result.command === 'cell.next'
                ? 'Back to the first cell. '
                : 'Back to the last cell. '
              : '') + cellText(result.cell, noun, verbosity)
          );
        case 'cellEntered': {
          const first = movedText(
            {
              kind: 'moved',
              command: 'cell.enter',
              via: 'order',
              from: null,
              to: result.first,
              position: { index: 1, total: result.cell.count },
            },
            verbosity,
          );
          return verbosity === 'brief' ? first : 'In the cell. ' + first;
        }
        case 'cellExited':
          return (
            (verbosity === 'brief' ? '' : 'Back to the cells. ') +
            cellText(result.cell, noun, verbosity)
          );
        case 'layerChanged': {
          const head = announceCore(result, c, mode) ?? '';
          return cells().length ? head + ' ' + cellText(cellFacts(), noun, verbosity) : head;
        }
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      level = 'cells';
      cellIndex = 0;
      c.session.scope = null;
      c.session.setFocus(null, false);
      stop = startMode(mode, c, { extensions, render });
      c.surface.setFocusLayer(c.session.layerId);
      const noun = layerDef(c.session.layerId).noun;
      const total = cells().length;
      if (total === 0) {
        c.announcer.announce('Segmentation. This layer is empty.');
        return;
      }
      const cell = cellFacts();
      showCell(cell);
      const { verbosity } = c.settings.get();
      c.announcer.announce(
        verbosity === 'brief'
          ? cellText(cell, noun, verbosity)
          : 'Segmentation. ' +
              c.session.layer.features.size +
              ' ' +
              noun.many +
              ' in ' +
              total +
              ' cells. ' +
              cellText(cell, noun, verbosity),
      );
    },

    exit() {
      stop?.();
      stop = null;
      if (ctx) ctx.session.scope = null;
      ctx = null;
    },
  };
  return mode;
}
