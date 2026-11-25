// Mode: focus-region, the baseline (docs/DESIGN.md section 5.1).
// A square region sits in the middle of the view. Arrow keys move it, plus and minus resize
// it, Enter lists what is inside. The list comes from a live query of the county service.
// On the map it is drawn with the ArcGIS SDK focus region when the SDK provides one.

import { layerDef } from '../../data/catalog';
import type {
  CommandArgs,
  CommandHandler,
  CommandId,
  CommandResult,
  FeatureFacts,
} from '../../commands/types';
import type { BBox, Direction8, FeatureId, LonLat } from '../../data/types';
import {
  capitalize,
  countNoun,
  directionWord,
  distanceText,
  filterPhrase,
  filterText,
  joinList,
} from '../../describe/phrases';
import type { Binding } from '../../input/profiles';
import { commandNeeds } from '../../data/needs';
import {
  COMMON_COMMANDS,
  announceCore,
  commonKeyboardBindings,
  filterNote,
  helpFromBindings,
  kitOf,
  menuBindings,
  needsContext,
  renderCore,
  scanBindings,
  showFeature,
  startMode,
} from '../base';
import { startFeature, type Mode, type ModeContext } from '../types';
import { liveRegionQueryFor, type RegionQuery } from './live-query';

export const REGION_START_WIDTH_M = 4000;
export const REGION_MIN_WIDTH_M = 500;
export const REGION_MAX_WIDTH_M = 64000;
const RESIZE_FACTOR = 2;
/** How many names are read out before "and N more". */
const NAMES_SPOKEN = 5;
/** "5,673": a count as it is written. */
const numberText = (n: number): string => n.toLocaleString('en-US');

const M_PER_DEG_LAT = 111320;
const UNIT: Record<Direction8, [east: number, north: number]> = {
  N: [0, 1],
  NE: [1, 1],
  E: [1, 0],
  SE: [1, -1],
  S: [0, -1],
  SW: [-1, -1],
  W: [-1, 0],
  NW: [-1, 1],
};

// The region is the one place the app does geometry at run time (AGENTS.md, rule 4).
export function shiftCenter(center: LonLat, direction: Direction8, meters: number): LonLat {
  const [east, north] = UNIT[direction];
  const mPerDegLon = M_PER_DEG_LAT * Math.cos((center[1] * Math.PI) / 180);
  return [center[0] + (east * meters) / mPerDegLon, center[1] + (north * meters) / M_PER_DEG_LAT];
}

export function regionBBox(center: LonLat, widthM: number): BBox {
  const half = widthM / 2;
  const [w, s] = shiftCenter(center, 'SW', half);
  const [e, n] = shiftCenter(center, 'NE', half);
  return [w, s, e, n];
}

interface ScanAction {
  label: string;
  command: CommandId;
  args?: CommandArgs;
  /** Only offered when the last search found something. */
  needsResults?: boolean;
}

const SCAN_ACTIONS: ScanAction[] = [
  { label: 'Move north', command: 'region.move', args: { direction: 'N' } },
  { label: 'Move east', command: 'region.move', args: { direction: 'E' } },
  { label: 'Move south', command: 'region.move', args: { direction: 'S' } },
  { label: 'Move west', command: 'region.move', args: { direction: 'W' } },
  { label: 'Bigger', command: 'region.resize', args: { delta: 1 } },
  { label: 'Smaller', command: 'region.resize', args: { delta: -1 } },
  { label: 'List what is inside', command: 'region.open' },
  { label: 'Next result', command: 'focus.next', needsResults: true },
  // Switch users have no key for the command menu, so it is the last action.
  { label: 'Command menu', command: 'menu.open' },
];

const key = (input: string, command: CommandId, keyLabel: string, does: string, args = {}) =>
  ({ profile: 'keyboard', input, command, keyLabel, does, args }) satisfies Binding;

const BINDINGS: Binding[] = [
  key('ArrowUp', 'region.move', 'Arrow keys', 'Move the region', { direction: 'N' }),
  key('ArrowRight', 'region.move', 'Arrow keys', 'Move the region', { direction: 'E' }),
  key('ArrowDown', 'region.move', 'Arrow keys', 'Move the region', { direction: 'S' }),
  key('ArrowLeft', 'region.move', 'Arrow keys', 'Move the region', { direction: 'W' }),
  key('+', 'region.resize', 'Plus', 'Make the region bigger', { delta: 1 }),
  key('=', 'region.resize', 'Plus', 'Make the region bigger', { delta: 1 }),
  key('-', 'region.resize', 'Minus', 'Make the region smaller', { delta: -1 }),
  key('Enter', 'region.open', 'Enter', 'List what is inside the region'),
  key('PageDown', 'focus.next', 'Page Down', 'Next result'),
  key('PageUp', 'focus.prev', 'Page Up', 'Previous result'),
  ...commonKeyboardBindings({ zoomKeys: false }),
  {
    profile: 'switch2',
    input: 'switch1',
    command: 'region.scan',
    keyLabel: 'Switch 1 (Space)',
    does: 'Next action: move, resize, list or next result',
  },
  {
    profile: 'switch2',
    input: 'switch2',
    command: 'region.act',
    keyLabel: 'Switch 2 (Enter)',
    does: 'Do the action you just heard',
  },
  // One switch: the scan steps through the actions; the switch does the one just heard.
  ...scanBindings(
    undefined,
    { command: 'region.scan', does: 'Next action: move, resize, list or next result' },
    { command: 'region.act', does: 'Do the action you just heard' },
  ),
  ...menuBindings(),
];

export interface FocusRegionOptions {
  /** Replace the live query (tests). */
  query?: RegionQuery;
}

export function createFocusRegionMode(options: FocusRegionOptions = {}): Mode {
  let ctx: ModeContext | null = null;
  let stop: (() => void) | null = null;
  let center: LonLat = [0, 0];
  let widthM = REGION_START_WIDTH_M;
  let scanIndex = -1;
  let hasResults = false;
  /** Goes up whenever the region changes, so a late answer for an old region is dropped. */
  let generation = 0;

  const bbox = (): BBox => regionBBox(center, widthM);

  const clearResults = (): void => {
    hasResults = false;
    generation++;
    if (ctx) {
      // An empty scope: there is nothing to step through until a search has run.
      ctx.session.scope = [];
      ctx.session.setFocus(null, false);
    }
  };

  const resetRegion = (): void => {
    center = [...ctx!.session.layer.order.center];
    widthM = REGION_START_WIDTH_M;
    scanIndex = -1;
    clearResults();
  };

  const actions = (): ScanAction[] => SCAN_ACTIONS.filter((a) => !a.needsResults || hasResults);

  const runQuery = (): void => {
    const c = ctx!;
    const asked = ++generation;
    const layerId = c.session.layerId;
    const def = layerDef(layerId);
    const meta = c.session.layer.meta;
    // The live query asks only for the fields the snapshot has, so a field that was left
    // out of the snapshot on purpose does not come back this way.
    const query =
      options.query ??
      liveRegionQueryFor(meta.omittedFields?.length ? meta.fields.map((f) => f.name) : null);
    const listed = query(def.url, meta.objectIdField, bbox()).then((answer) => {
      // The list is made of the snapshot's own facts, so those are loaded first.
      const ids = answer.features
        .map((f) => f.id)
        .filter((id): id is FeatureId => id !== null && c.session.has(id, layerId));
      const wait = c.session.scenario.store.ensure(() => [{ layer: layerId, kind: 'core', ids }]);
      return wait ? wait.then(() => answer) : answer;
    });
    listed.then(
      (answer) => {
        if (ctx !== c || asked !== generation) return;
        const features: FeatureFacts[] = [];
        const names: string[] = [];
        // With a filter on, the list holds only what passes it.
        const filter = c.session.filter;
        const listed = filter
          ? answer.features.filter((f) => f.id !== null && filter.ids.has(f.id))
          : answer.features;
        for (const f of listed) {
          names.push(def.label(f.attributes, f.id ?? 0));
          if (f.id !== null && c.session.has(f.id, layerId)) {
            features.push(c.session.facts(f.id, layerId));
          }
        }
        const ids: FeatureId[] = features.map((f) => f.id);
        c.session.scope = ids;
        c.session.setFocus(null, false);
        hasResults = ids.length > 0;
        c.registry.emit({
          kind: 'regionListed',
          command: 'region.open',
          count: listed.length,
          exceededLimit: answer.exceededLimit,
          ...(filter ? { filter: filter.facts } : {}),
          total: answer.total ?? null,
          noun: def.noun,
          features,
          names,
        });
      },
      () => {
        if (ctx !== c || asked !== generation) return;
        c.registry.emit({ kind: 'blocked', command: 'region.open', reason: 'query-failed' });
      },
    );
  };

  const extensions: Partial<Record<CommandId, CommandHandler>> = {
    'region.move': ({ direction }) => {
      const command = 'region.move';
      if (!direction) return { kind: 'blocked', command, reason: 'bad-arguments' };
      // One move is half the region's width, so each step overlaps the last.
      const movedM = widthM / 2;
      const next = shiftCenter(center, direction, movedM);
      const [w, s, e, n] = ctx!.session.scenario.bbox;
      if (next[0] < w || next[0] > e || next[1] < s || next[1] > n) {
        return { kind: 'blocked', command, reason: 'edge' };
      }
      center = next;
      clearResults();
      return { kind: 'region', command, action: 'moved', direction, movedM, widthM, bbox: bbox() };
    },
    'region.resize': ({ delta }) => {
      const command = 'region.resize';
      if (!delta) return { kind: 'blocked', command, reason: 'bad-arguments' };
      const next = delta > 0 ? widthM * RESIZE_FACTOR : widthM / RESIZE_FACTOR;
      if (next < REGION_MIN_WIDTH_M) return { kind: 'blocked', command, reason: 'min-size' };
      if (next > REGION_MAX_WIDTH_M) return { kind: 'blocked', command, reason: 'max-size' };
      widthM = next;
      clearResults();
      return { kind: 'region', command, action: 'resized', widthM, bbox: bbox() };
    },
    'region.open': () => {
      runQuery();
      return { kind: 'pending', command: 'region.open', what: 'region-query' };
    },
    'region.scan': () => {
      const list = actions();
      scanIndex = (scanIndex + 1) % list.length;
      return {
        kind: 'scanItem',
        command: 'region.scan',
        label: list[scanIndex]!.label,
        index: scanIndex + 1,
        total: list.length,
      };
    },
    'region.act': () => {
      const action = actions()[scanIndex];
      if (!action) return { kind: 'blocked', command: 'region.act', reason: 'no-candidate' };
      // After the menu the scan starts from the first action again.
      if (action.command === 'menu.open') scanIndex = -1;
      return ctx!.registry.call(action.command, action.args ?? {});
    },
  };

  const render = (result: CommandResult): void => {
    const surface = ctx!.surface;
    switch (result.kind) {
      case 'moved':
        // Stepping through results: mark the place but keep the view on the region.
        surface.highlight(result.to);
        showFeature(ctx!, result.to, 'Result');
        break;
      case 'region':
        ctx!.panel.show(null);
        surface.highlight(null);
        surface.region(result.bbox);
        break;
      case 'filter':
        // What a list holds changed, so the last list is dropped.
        ctx!.panel.show(null);
        surface.highlight(null);
        clearResults();
        break;
      case 'layerChanged':
        surface.clear();
        surface.setFocusLayer(result.layerId);
        resetRegion();
        surface.region(bbox());
        break;
      default:
        renderCore(result, ctx!);
    }
  };

  const mode: Mode = {
    id: 'focus-region',
    label: 'Focus region',
    summary:
      'The baseline. A square region sits on the map. You move and resize it, then ask what ' +
      'is inside. You only learn what is there after you ask.',
    layers: {
      structure: 'None: the map is searched one square at a time.',
      navigation: 'Move the region, resize it, list what is inside, step through the list.',
      description: 'How far the region moved, its size, then the names found.',
      input: 'Arrow keys, plus, minus and Enter; or two switches (scan actions, do).',
      visual: 'The region is drawn in the middle of the view; the map moves under it.',
    },
    commands: [
      ...COMMON_COMMANDS,
      'region.move',
      'region.resize',
      'region.open',
      'region.scan',
      'region.act',
      'focus.next',
      'focus.prev',
    ],
    bindings: BINDINGS,
    help: (profile) => helpFromBindings(BINDINGS, profile),
    embedded: {
      hint: 'Map with a movable search region. Press Enter to use the map. Escape leaves it.',
    },
    menuAccess: 'the last action',

    needs(what, _args, c) {
      // The region starts on a feature when asked to: that feature's place is read.
      if (what === 'enter') return kitOf(mode, c)(c.session.layerId, startFeature(c));
      if (what === 'region.act' && ctx) {
        // The switch does the action that was just heard, so it needs what that needs.
        const action = actions()[scanIndex];
        return action ? commandNeeds(needsContext(mode, c), action.command, action.args) : [];
      }
      return [];
    },

    announce(result, c) {
      const { verbosity } = c.settings.get();
      const brief = verbosity === 'brief';
      switch (result.kind) {
        case 'region':
          if (result.action === 'moved' && result.direction) {
            const word = capitalize(directionWord(result.direction));
            return brief ? word : word + ' ' + distanceText(result.movedM ?? 0) + '.';
          }
          return 'Region ' + distanceText(result.widthM) + ' wide.';
        case 'pending':
          // A command that only waits for its data says nothing unless the wait goes on.
          return result.what === 'region-query' ? 'Searching.' : null;
        case 'regionListed': {
          if (result.filter) {
            // The service lists everything in the region; what is said is what passes.
            const passing = result.noun.many + ' ' + filterPhrase(result.filter);
            if (result.count === 0) return 'No ' + passing + ' here.';
            const spoken = result.names.slice(0, NAMES_SPOKEN);
            const more = result.names.length - spoken.length;
            return (
              numberText(result.count) +
              ' ' +
              (result.count === 1 ? result.noun.one : result.noun.many) +
              ' ' +
              filterPhrase(result.filter) +
              ': ' +
              joinList(more > 0 ? [...spoken, numberText(more) + ' more'] : spoken) +
              '.' +
              (result.exceededLimit
                ? ' The service cut its list short, so some may be missing. Make the region smaller.'
                : '')
            );
          }
          if (result.count === 0) return 'No ' + result.noun.many + ' here.';
          const spoken = result.names.slice(0, NAMES_SPOKEN);
          const more = result.names.length - spoken.length;
          const names = joinList(more > 0 ? [...spoken, numberText(more) + ' more'] : spoken);
          if (!result.exceededLimit) {
            return capitalize(countNoun(result.count, result.noun)) + ': ' + names + '.';
          }
          // The service returns only so many features for one request. Say how many are
          // missing when that is known, and what to do about it.
          const limit = numberText(result.count);
          const total = result.total;
          const head =
            total && total > result.count
              ? 'This region holds ' +
                numberText(total) +
                ' ' +
                result.noun.many +
                ', but the service lists only ' +
                limit +
                ' at a time. ' +
                numberText(total - result.count) +
                ' are missing from this list.'
              : 'This region holds more than ' +
                limit +
                ' ' +
                result.noun.many +
                ', and the service lists only ' +
                limit +
                ' at a time. Some are missing from this list.';
          return (
            head +
            ' Make the region smaller to reach them all. The first ' +
            limit +
            ': ' +
            names +
            '.'
          );
        }
        case 'scanItem':
          return brief
            ? result.label
            : result.label + '. ' + result.index + ' of ' + result.total + '.';
        case 'layerChanged':
          return (announceCore(result, c, mode) ?? '') + ' Region back in the middle.';
        case 'filter':
          return filterText(result) + ' List what is inside the region to hear them.';
        case 'blocked':
          if (result.reason === 'empty') return 'No results yet. List what is inside first.';
          return announceCore(result, c, mode);
        default:
          return announceCore(result, c, mode);
      }
    },

    enter(c) {
      ctx = c;
      stop = startMode(mode, c, { extensions, render });
      c.surface.setFocusLayer(c.session.layerId);
      resetRegion();
      // This mode has no feature focus: asked to start at a feature, the region starts on it.
      const start = startFeature(c);
      if (start !== null) center = [...c.session.facts(start).point];
      c.surface.region(bbox());
      const { verbosity, profile } = c.settings.get();
      const noun = layerDef(c.session.layerId).noun;
      const size =
        'A square region ' +
        distanceText(widthM) +
        ' wide, ' +
        (start !== null
          ? 'centered on ' + c.session.facts(start).label + '.'
          : 'in the middle of the map.');
      c.announcer.announce(
        verbosity === 'brief'
          ? 'Focus region.'
          : 'Focus region. ' +
              filterNote(c) +
              size +
              (profile === 'keyboard'
                ? ' Arrow keys move it. Enter lists the ' + noun.many + ' inside.'
                : profile === 'switch2'
                  ? ' Switch 1 steps through the actions. Switch 2 does one.'
                  : ' The actions are read out in turn. Press the switch to do one.'),
      );
    },

    exit() {
      // A query still in flight is dropped: its answer checks ctx before doing anything.
      generation++;
      stop?.();
      stop = null;
      if (ctx) ctx.session.scope = null;
      ctx = null;
    },
  };
  return mode;
}
