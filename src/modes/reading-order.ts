// Mode: reading-order (docs/DESIGN.md section 5.2). It replaces Milestone 1's "segmentation".
// Structure: grid cells in rows, read left to right and top to bottom, from order.json.
// Two levels: move between non-empty cells, then go into a cell and step through features.
// Feature steps do not stop at the end of a cell: they carry on into the next cell.

import { layerDef } from '../data/catalog';
import { describeFacts } from '../commands/core';
import type {
  CellFacts,
  CommandHandler,
  CommandId,
  CommandResult,
  FeatureFacts,
} from '../commands/types';
import type { CellEntry, FeatureId, LonLat } from '../data/types';
import {
  capitalize,
  cellMoveText,
  cellText,
  filterText,
  joinList,
  movedText,
  readingStepText,
  type StepTransition,
} from '../describe/phrases';
import type { Binding } from '../input/profiles';
import { ORDER_LABELS } from '../session/settings';
import {
  COMMON_COMMANDS,
  announceCore,
  commonKeyboardBindings,
  filterNote,
  helpFromBindings,
  kitOf,
  levelKicker,
  menuBindings,
  renderCore,
  scanBindings,
  showFeature,
  startMode,
} from './base';
import { startFeature, type Mode, type ModeContext } from './types';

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
  key('ArrowRight', 'features', 'focus.next', 'Right or Down arrow', 'Next place'),
  key('ArrowDown', 'features', 'focus.next', 'Right or Down arrow', 'Next place'),
  key('ArrowLeft', 'features', 'focus.prev', 'Left or Up arrow', 'Previous place'),
  key('ArrowUp', 'features', 'focus.prev', 'Left or Up arrow', 'Previous place'),
  key('Enter', 'features', 'info.describe', 'Enter', 'Describe the place', { level: 'standard' }),
  key('Backspace', 'features', 'cell.exit', 'Backspace', 'Back to the cells'),
  ...commonKeyboardBindings({ zoomKeys: true, zones: true }),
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
    does: 'Next place',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    when: 'features',
    command: 'menu.open',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Open the command menu for the place: describe, back to the cells, leave',
  },
  // One switch: the scan steps through the cells; the switch goes in. Inside, the scan steps
  // through the places, on into the next cells, and the switch opens the command menu.
  ...scanBindings(
    'cells',
    { command: 'cell.next', does: 'Next cell' },
    { command: 'cell.enter', does: 'Go into the cell' },
  ),
  ...scanBindings(
    'features',
    { command: 'focus.next', does: 'Next place' },
    {
      command: 'menu.open',
      does: 'Open the command menu for the place: describe, back to the cells, leave',
    },
  ),
  ...menuBindings(),
];

export function createReadingOrderMode(): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  let level: Level = 'cells';
  /** The current cell. Cell ids are the same in every order, so this survives an order change. */
  let cellId = '';
  /** Where the view was last put, so the next change of view knows how far the move is. */
  let shownAt: LonLat | null = null;
  // Lookups built from order.json for the current layer and order.
  let cellById = new Map<string, CellEntry>();
  let place = new Map<FeatureId, { cell: string; row: number }>();
  let gridRowFromTop = new Map<number, number>();

  const seq = () => ctx!.session.sequence();

  const sync = (): void => {
    const order = ctx!.session.layer.order;
    cellById = new Map(order.cells.map((c) => [c.id, c]));
    const rowsTopDown = [...new Set(order.cells.map((c) => c.row))].sort((a, b) => b - a);
    gridRowFromTop = new Map(rowsTopDown.map((row, i) => [row, i + 1]));
    place = new Map();
    for (const [cell, rows] of Object.entries(seq().rows)) {
      rows.forEach((ids, row) => ids.forEach((id) => place.set(id, { cell, row })));
    }
    // With a filter on, only the cells that have a place that passes are there.
    if (!seq().cells.includes(cellId)) cellId = seq().cells[0] ?? '';
  };

  const cellFacts = (id = cellId): CellFacts => {
    const cell = cellById.get(id)!;
    const ids = seq().cells;
    return {
      id: cell.id,
      index: ids.indexOf(id) + 1,
      total: ids.length,
      // The places of the cell in the current order: with a filter on, those that pass.
      count: (seq().rows[id] ?? []).reduce((n, row) => n + row.length, 0),
      places: cell.places,
      bbox: cell.bbox,
      viewBbox: cell.viewBbox,
      center: cell.center,
      gridRow: gridRowFromTop.get(cell.row) ?? 1,
    };
  };

  const toCells = (): void => {
    level = 'cells';
    ctx!.session.scope = null;
    ctx!.session.setFocus(null, false);
  };

  const moveCell = (command: 'cell.next' | 'cell.prev'): CommandResult => {
    const ids = seq().cells;
    const total = ids.length;
    if (total === 0) return { kind: 'blocked', command, reason: 'empty' };
    if (level === 'features') toCells();
    const from = cellById.get(cellId)!;
    const next = ids.indexOf(cellId) + (command === 'cell.next' ? 1 : -1);
    const wrapped = next < 0 || next >= total;
    cellId = ids[(next + total) % total]!;
    const rowChanged = !wrapped && cellById.get(cellId)!.row !== from.row;
    return { kind: 'cell', command, cell: cellFacts(), wrapped, rowChanged };
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'cell.next': () => moveCell('cell.next'),
    'cell.prev': () => moveCell('cell.prev'),
    'cell.enter': () => {
      const command = 'cell.enter';
      if (level === 'features') return { kind: 'blocked', command, reason: 'already-in-cell' };
      const first = seq().rows[cellId]?.[0]?.[0];
      if (first === undefined) return { kind: 'blocked', command, reason: 'empty' };
      const session = ctx!.session;
      level = 'features';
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

  /** The details panel says in text what the map marks: the cell, or the place inside it. */
  const panelCell = (cell: CellFacts): void => {
    const noun = layerDef(ctx!.session.layerId).noun;
    ctx!.panel.show({
      kicker: 'Cell ' + cell.index + ' of ' + cell.total,
      title: cell.places.length ? joinList(cell.places) : 'No named place',
      rows: [{ label: capitalize(noun.many), value: String(cell.count) }],
    });
  };
  const panelPlace = (feature: FeatureFacts): void => {
    const order = seq().order;
    showFeature(
      ctx!,
      feature,
      capitalize(feature.noun) + ' ' + (order.indexOf(feature.id) + 1) + ' of ' + order.length,
      describeFacts(ctx!.session, feature.id, 'standard'),
    );
  };

  /** Outline a cell and bring it into view, following the focus from where the view was. */
  const showCell = (cell: CellFacts, target: LonLat = cell.center): void => {
    const surface = ctx!.surface;
    // While moving between cells the cell is the cursor. Inside it, a place is.
    surface.outline(cell.bbox, level === 'cells');
    // The view holds the cell and the ring of cells around it.
    surface.fit([cell.viewBbox], shownAt ? { from: shownAt, to: target } : undefined);
    shownAt = target;
  };

  type Moved = Extract<CommandResult, { kind: 'moved' }>;

  /** What a step crossed: a row of features, a cell, a row of cells, or the end of the layer. */
  const transition = (result: Moved): StepTransition => {
    const forward = result.command !== 'focus.prev';
    const a = result.from ? place.get(result.from.id) : undefined;
    const b = place.get(result.to.id);
    if (!a || !b) {
      return { forward, wrapped: false, cell: null, cellRowChanged: false, rowChanged: false };
    }
    const cellChanged = a.cell !== b.cell;
    return {
      forward,
      wrapped: result.wrapped === true,
      cell: cellChanged ? cellFacts(b.cell) : null,
      cellRowChanged: cellChanged && cellById.get(a.cell)!.row !== cellById.get(b.cell)!.row,
      rowChanged: !cellChanged && a.row !== b.row,
    };
  };

  const render = (result: CommandResult): void => {
    const surface = ctx!.surface;
    switch (result.kind) {
      case 'cell':
      case 'cellExited':
        surface.highlight(null);
        showCell(result.cell);
        panelCell(result.cell);
        break;
      case 'cellEntered':
        showCell(result.cell, result.first.point);
        surface.highlight(result.first);
        panelPlace(result.first);
        break;
      case 'moved': {
        // Any move to a feature is feature browsing, and the view follows it into its cell.
        level = 'features';
        surface.highlight(result.to);
        const to = place.get(result.to.id);
        if (to && to.cell !== cellId) {
          cellId = to.cell;
          showCell(cellFacts(), result.to.point);
        } else if (!shownAt) {
          showCell(cellFacts(), result.to.point);
        } else {
          shownAt = result.to.point;
        }
        panelPlace(result.to);
        break;
      }
      case 'level': {
        // Up or down the hierarchy: another layer with its own cells. The focus is on a place
        // of it, so this is feature browsing inside that place's cell.
        cellId = '';
        shownAt = null;
        sync();
        level = 'features';
        cellId = place.get(result.to.id)?.cell ?? cellId;
        surface.clear();
        surface.setFocusLayer(result.layerId);
        showCell(cellFacts(), result.to.point);
        surface.highlight(result.to);
        showFeature(
          ctx!,
          result.to,
          levelKicker(result),
          describeFacts(ctx!.session, result.to.id, 'standard'),
        );
        break;
      }
      case 'filter':
        // Other places, and so other cells. The focus is on a place that passes, or the
        // cursor is on a cell that has one.
        shownAt = null;
        sync();
        if (result.focus) {
          level = 'features';
          cellId = place.get(result.focus.id)?.cell ?? cellId;
          showCell(cellFacts(), result.focus.point);
          surface.highlight(result.focus);
          panelPlace(result.focus);
        } else if (seq().cells.length) {
          surface.highlight(null);
          showCell(cellFacts());
          panelCell(cellFacts());
        }
        break;
      case 'layerChanged':
        // A new layer has its own cells: start again at the first one.
        cellId = '';
        shownAt = null;
        sync();
        toCells();
        renderCore(result, ctx!);
        if (seq().cells.length) {
          showCell(cellFacts());
          panelCell(cellFacts());
        }
        break;
      default:
        renderCore(result, ctx!);
    }
  };

  const mode: Mode = {
    id: 'reading-order',
    label: 'Reading order',
    summary:
      'The map is cut into a grid of cells and read like a page: left to right, then top to ' +
      'bottom. You step through the cells, go into one, and step through the places in the ' +
      'same order. Steps carry on from one cell into the next.',
    layers: {
      structure:
        'Grid cells in rows. Cells, and the places inside a cell, are ordered left to right, ' +
        'then top to bottom. Places at nearly the same height count as one row.',
      navigation:
        'Next and previous cell; go into a cell; next and previous place, carrying on into ' +
        'the next cell; back out to the cells.',
      description:
        'Cell: where it is and how many places. Place: name and city. A new row, a new cell ' +
        'and the end of the layer are always said.',
      input: 'Arrow keys, Enter and Backspace; two switches (move, select); or one switch.',
      visual:
        'The cell is outlined and the view follows it. A long move zooms out, pans and zooms ' +
        'back in.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'cell.next',
      'cell.prev',
      'cell.enter',
      'cell.exit',
      'focus.next',
      'focus.prev',
      'focus.jumpTo',
      'focus.parent',
      'focus.child',
      'view.zoom',
      'view.fitFocus',
    ],
    bindings: BINDINGS,
    context: () => level,
    help: (profile) => helpFromBindings(BINDINGS, profile, level),
    embedded: {
      hint: 'Map of places, read in rows. Press Enter to use the map. Escape leaves it.',
    },
    menuAccess: 'Select on a place',

    // Moving between cells reads the layer's order only. A place needs its own facts, and
    // going into a cell needs the first place of that cell.
    needs(what, _args, c) {
      const layer = c.session.layerId;
      const kit = kitOf(mode, c);
      if (what === 'enter') return kit(layer, startFeature(c));
      const first = ctx ? seq().rows[cellId]?.[0]?.[0] : undefined;
      if (what === 'cell.enter') return kit(layer, first);
      // Ahead of time: the cell the cursor is on, so that going in does not wait.
      if (what === 'ahead' && level === 'cells') return kit(layer, first);
      return [];
    },
    // Inside a cell the menu offers the way back out, which the switches then no longer need.
    menuItems: () =>
      level === 'features'
        ? [
            {
              id: 'cells',
              label: 'Back to the cells',
              act: { type: 'command', command: 'cell.exit' },
            },
          ]
        : [],

    announce(result, c) {
      const { verbosity } = c.settings.get();
      const noun = layerDef(c.session.layerId).noun;
      switch (result.kind) {
        case 'cell':
          return cellMoveText(result, noun, verbosity);
        case 'cellEntered': {
          const first = movedText(
            {
              kind: 'moved',
              command: 'cell.enter',
              via: 'order',
              from: null,
              to: result.first,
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
        case 'moved':
          return result.via === 'order'
            ? readingStepText(result, transition(result), verbosity)
            : announceCore(result, c, mode);
        case 'layerChanged': {
          const head = announceCore(result, c, mode) ?? '';
          return seq().cells.length ? head + ' ' + cellText(cellFacts(), noun, verbosity) : head;
        }
        case 'filter':
          if (result.focus) return announceCore(result, c, mode);
          return (
            filterText(result) +
            (seq().cells.length ? ' ' + cellText(cellFacts(), noun, verbosity) : '')
          );
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      level = 'cells';
      cellId = '';
      shownAt = null;
      c.session.scope = null;
      c.session.setFocus(null, false);
      stop = startMode(mode, c, {
        extensions,
        render,
        onSettings(settings, previous) {
          // A new order keeps the current cell and place; only what comes next changes.
          if (settings.order !== previous.order) sync();
        },
      });
      sync();
      c.surface.setFocusLayer(c.session.layerId);
      const noun = layerDef(c.session.layerId).noun;
      const total = seq().cells.length;
      if (total === 0) {
        c.announcer.announce('Reading order. This layer is empty.');
        return;
      }
      const { verbosity, order } = c.settings.get();
      const start = startFeature(c);
      if (start !== null) {
        // Start on a given place: inside its cell, at the feature level.
        level = 'features';
        cellId = place.get(start)!.cell;
        c.session.setFocus(start, false);
        const feature = c.session.facts(start);
        const at = cellFacts();
        showCell(at, feature.point);
        c.surface.highlight(feature);
        panelPlace(feature);
        const ids = seq().order;
        const here = movedText(
          {
            kind: 'moved',
            command: 'focus.jumpTo',
            via: 'jump',
            from: null,
            to: feature,
            position: { index: ids.indexOf(start) + 1, total: ids.length },
          },
          verbosity,
        );
        c.announcer.announce(
          verbosity === 'brief'
            ? here
            : 'Reading order. ' +
                filterNote(c) +
                'Starting at ' +
                here +
                ' ' +
                cellText(at, noun, verbosity),
        );
        return;
      }
      const cell = cellFacts();
      showCell(cell);
      panelCell(cell);
      c.announcer.announce(
        verbosity === 'brief'
          ? cellText(cell, noun, verbosity)
          : 'Reading order. ' +
              filterNote(c) +
              seq().order.length +
              ' ' +
              noun.many +
              ' in ' +
              total +
              ' cells' +
              (order === 'reading'
                ? ', read left to right, then top to bottom. '
                : ', in the order: ' + ORDER_LABELS[order].toLowerCase() + '. ') +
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
