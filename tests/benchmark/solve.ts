// The benchmark: for a task, a mode and an input profile, find the best path the mode offers,
// run it on the real mode with the real commands, and count what it took
// (docs/DESIGN.md section 12.2). Nothing here is estimated: a path is chosen from the data, then
// played key by key, and the counts are read from the command log.

import { vi } from 'vitest';
import type { BenchmarkTask } from '../../src/benchmark/tasks';
import type { ArrowGroupKey, CommandResult, InputProfileId } from '../../src/commands/types';
import {
  DIRECTIONS,
  type Direction8,
  type FeatureId,
  type IndexEntry,
  type OrderKind,
} from '../../src/data/types';
import type { FilterSpec } from '../../src/commands/types';
import { atSameSpot, bearingDirection } from '../../src/describe/phrases';
import { groupChoices } from '../../src/filter/filter-menu';
import { matchRank } from '../../src/find/find';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import {
  REGION_MAX_WIDTH_M,
  REGION_MIN_WIDTH_M,
  REGION_START_WIDTH_M,
  createFocusRegionMode,
  regionBBox,
  shiftCenter,
} from '../../src/modes/focus-region';
import type { RegionQuery } from '../../src/modes/focus-region/live-query';
import { createListMode } from '../../src/modes/list';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import type { Mode } from '../../src/modes/types';
import { DEFAULT_SETTINGS, type Settings } from '../../src/session/settings';
import { makeHarness, type Harness } from '../unit/helpers';

export const PROFILE_IDS: InputProfileId[] = ['keyboard', 'switch2', 'switch1'];

export interface Measure {
  /** Physical presses, read from the command log. */
  inputs: number;
  /** Steps of the auto-scan that went by. Zero unless the profile is one switch. */
  scanSteps: number;
  /**
   * One switch only: seconds from the start to the last press at the default scan speed,
   * computed from the scan steps. Null for the other profiles.
   */
  seconds: number | null;
  /** How the path went, in a few words, for the notes under the table. */
  route: string;
}

/** One row group of the benchmark: a mode, and a setting it is measured with. */
export interface Variant {
  id: string;
  mode: string;
  /** Shown in the Mode column. */
  label: string;
  /** The order settings to measure, or null when the order does not change the mode. */
  orders: readonly OrderKind[] | null;
  settings?: Partial<Settings>;
  /**
   * Get from where the focus is to a place of the layer it is on: the task's target unless
   * another is given. `last` is false when more of the path follows.
   */
  solve(d: Driver, target?: FeatureId, last?: boolean): Promise<string>;
  make(d: { features: IndexEntry[]; recordLimit: number }): Mode;
}

const SCAN_MS = DEFAULT_SETTINGS.scanMs;

/** Plays inputs into a running mode the way a person with that input profile would. */
export class Driver {
  /** What happened first: a press, or a wait for the scan. The first wait is twice as long. */
  private first: 'press' | 'tick' | null = null;
  private readonly startedAt = Date.now();
  private lastPressAt = Date.now();

  constructor(
    readonly h: Harness,
    readonly profile: InputProfileId,
    readonly task: BenchmarkTask,
    /** The mode that is running: how the command menu is reached depends on it. */
    readonly modeId = '',
  ) {}

  /**
   * Open the command menu the way this profile does in this mode: M on a keyboard; with
   * switches, Select on a place or an item, or the "Command menu" stop of the scroll.
   */
  openMenu(): void {
    if (this.profile === 'keyboard') return this.key('m');
    if (this.modeId === 'arrow-picker' || this.modeId === 'focus-region') {
      this.seek(() => {
        const log = this.h.ctx.registry.log;
        // The last thing the scroll stopped on.
        for (let i = log.length - 1; i >= 0; i--) {
          const r = log[i]!.result;
          if (r.kind === 'scanItem') return r.label === 'Command menu';
          if (r.kind !== 'pending') return false;
        }
        return false;
      });
    }
    this.select();
    if (!this.h.ctx.menu.isOpen) throw new Error('The command menu did not open.');
  }

  /** Move to a row of the open menu and choose it. A keyboard takes the shorter way round. */
  menuChoose(itemId: string): void {
    const facts = () => this.h.ctx.menu.facts();
    const at = facts().items.findIndex((item) => item.id === itemId);
    if (at === -1) {
      throw new Error(
        'No menu row ' +
          itemId +
          ' among ' +
          facts()
            .items.map((i) => i.id)
            .join(', '),
      );
    }
    const n = facts().items.length;
    const down = (at - facts().index + n) % n;
    const up = this.profile === 'keyboard' && n - down < down;
    this.seek(
      () => facts().index === at,
      this.profile === 'keyboard' ? (up ? 'ArrowUp' : 'ArrowDown') : undefined,
    );
    this.select();
  }

  get session() {
    return this.h.ctx.session;
  }

  get focusId(): FeatureId | null {
    return this.session.focusId;
  }

  get atTarget(): boolean {
    return this.focusId === this.task.target;
  }

  lastResult(): CommandResult | null {
    const log = this.h.ctx.registry.log;
    return log[log.length - 1]?.result ?? null;
  }

  /** Press a key. With a switch profile only Space and Enter mean anything. */
  key(key: string, times = 1): void {
    for (let i = 0; i < times; i++) {
      this.first ??= 'press';
      this.h.press(key);
      this.lastPressAt = Date.now();
    }
  }

  /** "Move" for the profile: the next item. */
  move(times = 1): void {
    if (this.profile === 'switch1') throw new Error('One switch cannot move: the scan does.');
    this.key(this.profile === 'keyboard' ? 'ArrowRight' : ' ', times);
  }

  /** "Select" for the profile. */
  select(): void {
    this.key(this.profile === 'switch1' ? ' ' : 'Enter');
  }

  /** Let one step of the auto-scan go by. */
  tick(): void {
    this.first ??= 'tick';
    vi.advanceTimersToNextTimer();
  }

  /**
   * Bring the scan cursor to what is wanted: with one switch by waiting, with two switches or
   * a keyboard by pressing "move". Stops as soon as `there()` is true.
   */
  seek(there: () => boolean, moveKey?: string, limit = 400): void {
    for (let n = 0; !there(); n++) {
      if (n > limit) throw new Error('The scan never reached what was wanted.');
      if (this.profile === 'switch1') this.tick();
      else if (moveKey) this.key(moveKey);
      else this.move();
    }
  }

  /** Let promises settle (the focus region's query answers through one). */
  async settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  }

  measure(route: string): Measure {
    const registry = this.h.ctx.registry;
    const scanSteps = registry.log.filter((e) => e.source?.auto).length;
    if (this.profile !== 'switch1') {
      if (scanSteps > 0) throw new Error('Scan steps without the one-switch profile.');
      return { inputs: registry.inputCount(), scanSteps: 0, seconds: null, route };
    }
    // Time is computed, not measured: every scan step lasts the scan time, and the first one
    // lasts twice as long when the task starts by waiting.
    const seconds =
      ((scanSteps + (this.first === 'tick' && scanSteps > 0 ? 1 : 0)) * SCAN_MS) / 1000;
    // The fake clock agrees, which checks the formula against the real scan timer.
    const clock = (this.lastPressAt - this.startedAt) / 1000;
    if (Math.abs(clock - seconds) > 1e-6) {
      throw new Error('Computed time ' + seconds + ' s, but the scan timer took ' + clock + ' s.');
    }
    return { inputs: registry.inputCount(), scanSteps, seconds, route };
  }
}

// ---------------------------------------------------------------------------
// Reading order
// ---------------------------------------------------------------------------

/**
 * From a place, the ways to another place are: step forward, step back (keyboard), or go out
 * to the cells, move to the target's cell, go in and step to the place. The cheapest is taken.
 * With one switch the cost of a path is its scan steps plus its presses.
 */
export async function solveReadingOrder(
  d: Driver,
  target: FeatureId = d.task.target,
  /** False when more follows: with one switch the last press, which stops the scan, is left out. */
  last = true,
): Promise<string> {
  const seq = d.session.sequence();
  // Next and previous step through the zone's places after a zone move, else the layer.
  const order = d.session.orderIds();
  const n = order.length;
  const at = order.indexOf(d.focusId!);
  const to = order.indexOf(target);
  const there = (): boolean => d.focusId === target;
  const forward = to === -1 || at === -1 ? Infinity : (to - at + n) % n;
  const back = to === -1 || at === -1 ? Infinity : (at - to + n) % n;
  const cells = seq.cells;
  const cellOf = (id: FeatureId): number =>
    cells.findIndex((cell) => seq.rows[cell]!.some((row) => row.includes(id)));
  const fromCell = cellOf(d.focusId!);
  const toCell = cellOf(target);
  const inCell = seq.rows[cells[toCell]!]!.flat();
  const place = inCell.indexOf(target);
  const cellsForward = (toCell - fromCell + cells.length) % cells.length;
  const cellsBack = (fromCell - toCell + cells.length) % cells.length;
  const cellIndex = (): number | null => {
    const r = d.lastResult();
    return r && (r.kind === 'cell' || r.kind === 'cellExited' || r.kind === 'cellEntered')
      ? r.cell.index - 1
      : null;
  };

  if (d.profile === 'keyboard') {
    // Into the cell after the target's and back one step lands on the target cell's last place.
    const nextCell = (toCell + 1) % cells.length;
    const toNextForward = (nextCell - fromCell + cells.length) % cells.length;
    const toNextBack = (fromCell - nextCell + cells.length) % cells.length;
    const options: { cost: number; route: string; run(): void }[] = [
      {
        cost: forward,
        route: 'forward through the places',
        run: () => d.key('ArrowRight', forward),
      },
      { cost: back, route: 'back through the places', run: () => d.key('ArrowLeft', back) },
      {
        cost: 2 + Math.min(cellsForward, cellsBack) + place,
        route: 'out to the cells, to the cell, in, forward',
        run: () => {
          d.key('Backspace');
          if (cellsForward <= cellsBack) d.key('ArrowRight', cellsForward);
          else d.key('ArrowLeft', cellsBack);
          d.key('Enter');
          d.key('ArrowRight', place);
        },
      },
      {
        cost: 2 + Math.min(toNextForward, toNextBack) + (inCell.length - place),
        route: 'out to the cells, to the cell after, in, back',
        run: () => {
          d.key('Backspace');
          if (toNextForward <= toNextBack) d.key('ArrowRight', toNextForward);
          else d.key('ArrowLeft', toNextBack);
          d.key('Enter');
          d.key('ArrowLeft', inCell.length - place);
        },
      },
    ];
    const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
    best.run();
    return best.route;
  }

  // Switches only move forward. "Back to the cells" is the first item of the command menu.
  // Going out and in again is also the way to a place earlier in the same cell.
  const stop = d.profile === 'switch1' && last;
  const viaCells = 3 + cellsForward + place + (stop ? 1 : 0);
  const direct = forward + (stop ? 1 : 0);
  if (direct <= viaCells) {
    d.seek(there);
    // With one switch the scan would carry the focus on, so the last press stops on the place.
    if (stop) d.select();
    return 'forward through the places';
  }
  d.select();
  d.select();
  if (d.lastResult()?.kind !== 'cellExited')
    throw new Error('The menu did not go back to the cells.');
  d.seek(() => cellIndex() === toCell);
  d.select();
  d.seek(there);
  if (stop) d.select();
  return 'menu, back to the cells, to the cell, in, forward';
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

type ListAction = 'next' | 'prev' | 'nextGroup' | 'prevGroup' | 'first' | 'last';

const LIST_KEY: Record<ListAction, string> = {
  next: 'ArrowDown',
  prev: 'ArrowUp',
  nextGroup: 'PageDown',
  prevGroup: 'PageUp',
  first: 'Home',
  last: 'End',
};
/** With switches the jumps are the first items of the command menu, in this order. */
const LIST_MENU_PLACE: Partial<Record<ListAction, number>> = {
  nextGroup: 0,
  prevGroup: 1,
  first: 2,
};

/**
 * The list is a line of items with headers. From an item the ways on are: the next item, the
 * previous one (keyboard), the first item under the next or previous header, and the ends of
 * the list. The cheapest chain of those is taken.
 */
export async function solveList(d: Driver): Promise<string> {
  const groups = d.h.list.content!.groups;
  const order = groups.flatMap((g) => g.items.map((item) => item.id));
  const starts = groups.map((g) => g.start - 1);
  const n = order.length;
  const groupOf = (i: number): number => starts.findLastIndex((start) => start <= i);
  const step = (i: number, action: ListAction): number => {
    const g = groupOf(i);
    switch (action) {
      case 'next':
        return (i + 1) % n;
      case 'prev':
        return (i - 1 + n) % n;
      case 'nextGroup':
        return starts[(g + 1) % starts.length]!;
      case 'prevGroup':
        // From the middle of a group: its own first item. From a first item: the group before.
        return i === starts[g] ? starts[(g - 1 + starts.length) % starts.length]! : starts[g]!;
      case 'first':
        return 0;
      case 'last':
        return n - 1;
    }
  };
  const keyboard = d.profile === 'keyboard';
  // What each action costs: presses, and with one switch the scan steps as well.
  const cost = (action: ListAction): number => {
    if (keyboard) return 1;
    if (action === 'next') return 1;
    // Open the menu, move to the item, choose it.
    return 2 + LIST_MENU_PLACE[action]!;
  };
  const actions: ListAction[] = keyboard
    ? ['next', 'prev', 'nextGroup', 'prevGroup', 'first', 'last']
    : groups.length > 1
      ? ['next', 'nextGroup', 'prevGroup', 'first']
      : ['next', 'first'];
  const from = order.indexOf(d.focusId!);
  const to = order.indexOf(d.task.target);
  const best = new Map<number, number>([[from, 0]]);
  const via = new Map<number, { from: number; action: ListAction }>();
  const done = new Set<number>();
  for (;;) {
    let at = -1;
    for (const [i, c] of best) if (!done.has(i) && (at === -1 || c < best.get(at)!)) at = i;
    if (at === -1 || at === to) break;
    done.add(at);
    for (const action of actions) {
      const next = step(at, action);
      const total = best.get(at)! + cost(action);
      if (total < (best.get(next) ?? Infinity)) {
        best.set(next, total);
        via.set(next, { from: at, action });
      }
    }
  }
  const path: ListAction[] = [];
  for (let i = to; i !== from; i = via.get(i)!.from) path.unshift(via.get(i)!.action);

  let at = from;
  for (const action of path) {
    at = step(at, action);
    if (keyboard) d.key(LIST_KEY[action]);
    else if (action === 'next') d.seek(() => d.focusId === order[at]);
    else {
      // The menu opens on its first item; the scan or switch 1 moves down it.
      d.select();
      const place = LIST_MENU_PLACE[action]!;
      d.seek(() => d.h.ctx.menu.facts().index === place);
      d.select();
    }
    if (d.focusId !== order[at]) throw new Error('The list did not go where the plan said.');
  }
  // With one switch the scan would carry the focus on, so the last press stops on the item.
  if (d.profile === 'switch1') d.select();
  const count = (wanted: ListAction[]): number => path.filter((a) => wanted.includes(a)).length;
  const jumps = count(['nextGroup', 'prevGroup', 'first', 'last']);
  const steps = count(['next', 'prev']);
  return (
    [
      jumps ? jumps + (jumps === 1 ? ' jump' : ' jumps') + ' by header or to an end' : '',
      steps ? steps + (steps === 1 ? ' step' : ' steps') + ' item by item' : '',
    ]
      .filter(Boolean)
      .join(', then ') || 'already there'
  );
}

// ---------------------------------------------------------------------------
// Arrow picker
// ---------------------------------------------------------------------------

/** The arrows of a feature, clockwise from north: the order they are scrolled in. */
export const arrowsOf = (d: Driver, id: FeatureId) =>
  // With a filter on, the mode offers only the arrows to places that pass it.
  (d.session.layer.neighbors.features[String(id)]?.adjacent ?? []).filter((link) =>
    d.session.passes(link.id),
  );

/**
 * Cheapest chain of arrows from one feature to another. `hopCost` is what it costs to choose
 * arrow number `index` (from 0) out of `count` and go along it.
 */
export function cheapestArrows(
  d: Driver,
  from: FeatureId,
  to: FeatureId,
  hopCost: (index: number, count: number, at: FeatureId) => number,
): FeatureId[] {
  const cost = new Map<FeatureId, number>([[from, 0]]);
  const previous = new Map<FeatureId, FeatureId>();
  const done = new Set<FeatureId>();
  for (;;) {
    let at: FeatureId | null = null;
    for (const [id, c] of cost) {
      if (!done.has(id) && (at === null || c < cost.get(at)!)) at = id;
    }
    if (at === null) throw new NoPath('No chain of arrows reaches the target.');
    if (at === to) break;
    done.add(at);
    const list = arrowsOf(d, at);
    list.forEach((link, index) => {
      const next = cost.get(at!)! + hopCost(index, list.length, at!);
      if (next < (cost.get(link.id) ?? Infinity)) {
        cost.set(link.id, next);
        previous.set(link.id, at!);
      }
    });
  }
  const chain: FeatureId[] = [];
  for (let id = to; id !== from; id = previous.get(id)!) chain.unshift(id);
  return chain;
}

/** Thrown when a way of getting there does not exist, so that another way is tried. */
export class NoPath extends Error {}

const offered = (d: Driver): FeatureId | null => {
  const r = d.lastResult();
  return r?.kind === 'candidate' ? r.target.id : null;
};

/**
 * Where an arrow sits when a place is scanned in two steps: the position of its direction
 * among the directions that have arrows, and its position among that direction's arrows.
 */
function groupPlace(d: Driver, at: FeatureId, index: number) {
  const list = arrowsOf(d, at);
  // The mode's own grouping: places at the same spot first, then the directions clockwise.
  const keyOf = (link: (typeof list)[number]): ArrowGroupKey =>
    atSameSpot(link.distanceM) ? 'here' : bearingDirection(link.bearingDeg);
  const keys = (['here', ...DIRECTIONS] as ArrowGroupKey[]).filter((key) =>
    list.some((link) => keyOf(link) === key),
  );
  const direction = keyOf(list[index]!);
  const inGroup = list.filter((link) => keyOf(link) === direction);
  return {
    direction,
    group: keys.indexOf(direction),
    place: inGroup.indexOf(list[index]!),
  };
}

export async function solveArrowPicker(
  d: Driver,
  target: FeatureId = d.task.target,
): Promise<string> {
  const keyboard = d.profile === 'keyboard';
  const over = d.h.ctx.settings.get().arrowGroupOver;
  /** True when the mode scans this place in two steps (switch profiles, many arrows). */
  const twoStep = (at: FeatureId): boolean =>
    !keyboard && over > 0 && arrowsOf(d, at).length > over;
  const chain = cheapestArrows(d, d.focusId!, target, (index, count, at) => {
    // A keyboard can scroll either way round; switches and the scan only go clockwise.
    if (keyboard) return Math.min(index + 1, count - index) + 1;
    if (!twoStep(at)) return index + 2;
    // To the direction, Select, on to the arrow (the first is on offer at once), Select.
    const { group, place } = groupPlace(d, at, index);
    return group + 1 + 1 + place + 1;
  });
  let grouped = 0;
  for (const next of chain) {
    const at = d.focusId!;
    const list = arrowsOf(d, at);
    const index = list.findIndex((link) => link.id === next);
    if (twoStep(at)) {
      grouped++;
      const { direction } = groupPlace(d, at, index);
      d.seek(() => {
        const r = d.lastResult();
        return r?.kind === 'arrowGroup' && r.direction === direction;
      });
      d.select();
      d.seek(() => offered(d) === next);
      d.select();
      continue;
    }
    const backwards = keyboard && list.length - index < index + 1;
    d.seek(() => offered(d) === next, backwards ? 'ArrowLeft' : undefined);
    d.select();
  }
  return (
    chain.length +
    (chain.length === 1 ? ' arrow' : ' arrows') +
    (grouped ? ', ' + grouped + ' chosen in two steps' : '')
  );
}

// ---------------------------------------------------------------------------
// Focus region
// ---------------------------------------------------------------------------

/**
 * The live query, answered from the snapshot: the features whose point is in the box, in the
 * order of their ids, cut at the service's record limit as the real service cuts them.
 */
export function snapshotQuery(features: IndexEntry[], limit = Infinity): RegionQuery {
  const byId = [...features].sort((a, b) => a.id - b.id);
  return (_url, _oid, [w, s, e, n]) => {
    const inside = byId.filter(
      (f) => f.point[0] >= w && f.point[0] <= e && f.point[1] >= s && f.point[1] <= n,
    );
    return Promise.resolve({
      features: inside.slice(0, limit).map((f) => ({ id: f.id, attributes: f.properties })),
      exceededLimit: inside.length > limit,
      total: inside.length > limit ? inside.length : null,
    });
  };
}

interface RegionPlan {
  /** Doublings of the region's width (negative: halvings), done first. */
  resize: number;
  moves: { direction: Direction8; times: number }[];
}

const SCAN_LABEL: Record<string, string> = {
  N: 'Move north',
  E: 'Move east',
  S: 'Move south',
  W: 'Move west',
  bigger: 'Bigger',
  smaller: 'Smaller',
  list: 'List what is inside',
  next: 'Next result',
};
const REGION_KEY: Record<string, string> = {
  N: 'ArrowUp',
  E: 'ArrowRight',
  S: 'ArrowDown',
  W: 'ArrowLeft',
  bigger: '+',
  smaller: '-',
  list: 'Enter',
  next: 'PageDown',
};

/**
 * Plans worth trying: resize first, then move along one axis, then the other, so that the
 * target ends up inside the region. Every plan is then played, and the cheapest one is kept.
 */
export function regionPlans(start: IndexEntry, target: IndexEntry): RegionPlan[] {
  const plans: RegionPlan[] = [];
  for (let resize = -3; resize <= 4; resize++) {
    const width = REGION_START_WIDTH_M * 2 ** resize;
    if (width < REGION_MIN_WIDTH_M || width > REGION_MAX_WIDTH_M) continue;
    const step = width / 2;
    for (let east = -40; east <= 40; east++) {
      for (let north = -40; north <= 40; north++) {
        for (const eastFirst of [true, false]) {
          const moves: RegionPlan['moves'] = [];
          const ew = { direction: (east >= 0 ? 'E' : 'W') as Direction8, times: Math.abs(east) };
          const ns = { direction: (north >= 0 ? 'N' : 'S') as Direction8, times: Math.abs(north) };
          for (const m of eastFirst ? [ew, ns] : [ns, ew]) if (m.times > 0) moves.push(m);
          if (!eastFirst && moves.length < 2) continue;
          // Play the moves with the mode's own arithmetic to see where the region ends up.
          let center = start.point;
          for (const m of moves) {
            for (let i = 0; i < m.times; i++) center = shiftCenter(center, m.direction, step);
          }
          const [w, s, e, n] = regionBBox(center, width);
          const [x, y] = target.point;
          if (x >= w && x <= e && y >= s && y <= n) plans.push({ resize, moves });
        }
      }
    }
  }
  return plans;
}

/** Play one plan. Returns false when the region was blocked or the target was not listed. */
export async function playRegionPlan(d: Driver, plan: RegionPlan): Promise<boolean> {
  /** The action the scan is on, for the switch profiles. */
  const scanOn = (): string | null => {
    const log = d.h.ctx.registry.log;
    for (let i = log.length - 1; i >= 0; i--) {
      const entry = log[i]!;
      if (entry.command === 'region.scan' && entry.result.kind === 'scanItem') {
        return entry.result.label;
      }
    }
    return null;
  };
  const act = (what: string): CommandResult | null => {
    if (d.profile === 'keyboard') d.key(REGION_KEY[what]!);
    else {
      d.seek(() => scanOn() === SCAN_LABEL[what]);
      d.select();
    }
    return d.lastResult();
  };
  for (let i = 0; i < Math.abs(plan.resize); i++) {
    if (act(plan.resize > 0 ? 'bigger' : 'smaller')?.kind === 'blocked') return false;
  }
  for (const m of plan.moves) {
    for (let i = 0; i < m.times; i++) {
      if (act(m.direction)?.kind === 'blocked') return false;
    }
  }
  act('list');
  await d.settle();
  const listed = d.lastResult();
  if (listed?.kind !== 'regionListed') return false;
  if (!listed.features.some((f) => f.id === d.task.target)) return false;
  for (let i = 0; i < listed.features.length && !d.atTarget; i++) act('next');
  return d.atTarget;
}

// ---------------------------------------------------------------------------
// Running a variant
// ---------------------------------------------------------------------------

export const VARIANTS: Variant[] = [
  {
    id: 'focus-region',
    mode: 'focus-region',
    label: 'Focus region',
    orders: null,
    make: ({ features, recordLimit }) =>
      createFocusRegionMode({ query: snapshotQuery(features, recordLimit) }),
    // The focus region is solved by playing every plan: see measure().
    solve: async () => '',
  },
  {
    id: 'reading-order',
    mode: 'reading-order',
    label: 'Reading order',
    orders: ['reading', 'snake', 'hilbert'],
    make: () => createReadingOrderMode(),
    solve: solveReadingOrder,
  },
  {
    id: 'list',
    mode: 'list',
    label: 'List',
    orders: ['reading', 'snake', 'hilbert'],
    make: () => createListMode(),
    solve: solveList,
  },
  {
    // The default: with switches, a place with more than 8 arrows is scanned in two steps.
    id: 'arrow-picker',
    mode: 'arrow-picker',
    label: 'Arrow picker, two steps over ' + DEFAULT_SETTINGS.arrowGroupOver + ' arrows',
    orders: null,
    make: () => createArrowPickerMode(),
    solve: solveArrowPicker,
  },
  {
    id: 'arrow-picker-one-step',
    mode: 'arrow-picker',
    label: 'Arrow picker, one step',
    orders: null,
    settings: { arrowGroupOver: 0 },
    make: () => createArrowPickerMode(),
    solve: solveArrowPicker,
  },
];

async function withMode<T>(
  task: BenchmarkTask,
  variant: Variant,
  profile: InputProfileId,
  order: OrderKind | null,
  run: (d: Driver) => Promise<T>,
): Promise<T> {
  const h = await makeHarness(
    { ...variant.settings, profile, ...(order ? { order } : {}) },
    { scenario: task.scenario, layer: task.layer, start: task.start },
  );
  vi.useFakeTimers();
  try {
    h.manager.enter(
      variant.make({
        features: [...h.ctx.session.layer.features.values()],
        recordLimit: h.ctx.session.layer.meta.maxRecordCount ?? Infinity,
      }),
    );
    return await run(new Driver(h, profile, task, variant.mode));
  } finally {
    h.dispose();
    vi.useRealTimers();
  }
}

/** The cost a path is chosen by: presses, and for one switch the scan steps as well. */
export const costOf = (m: Measure): number => m.inputs + m.scanSteps;

const cheaper = (a: Measure | null, b: Measure | null): Measure | null =>
  !a ? b : !b ? a : costOf(b) < costOf(a) ? b : a;

// ---------------------------------------------------------------------------
// Filters (docs/DESIGN.md section 13.3)
// ---------------------------------------------------------------------------

interface FilterChoice {
  spec: FilterSpec;
  /** How it is said in the route: "in Woodside". */
  label: string;
  /** The rows of the menu that lead to it, after "Filter". */
  rows: string[];
}

/**
 * Every filter the menu offers that the target passes: its value of each filter field, and
 * its zone in each zone layer. Each is tried, and the cheapest path is kept.
 */
export function filtersWith(d: Driver, target: FeatureId): FilterChoice[] {
  const filters = d.session.layer.filters;
  const out: FilterChoice[] = [];
  /** A list of more than a dozen values is chosen from in two steps. */
  const rowsFor = (first: string, count: number, at: number): string[] => {
    const groups = groupChoices(Array.from({ length: count }, (_x, i) => i));
    if (groups.length === 1) return [first, 'filter-value-' + at];
    const g = groups.findIndex((members) => members.includes(at));
    // A group of one value is that value.
    if (groups[g]!.length === 1) return [first, 'filter-group-' + g];
    return [first, 'filter-group-' + g, 'filter-value-' + groups[g]!.indexOf(at)];
  };
  filters.zones.forEach((zone, i) => {
    const at = zone.values.findIndex((v) => v.ids.includes(target));
    if (at === -1) return;
    out.push({
      spec: { kind: 'zone', layerId: zone.layerId, id: zone.values[at]!.id },
      label: 'in ' + zone.values[at]!.label,
      rows: rowsFor('filter-zone-' + i, zone.values.length, at),
    });
  });
  filters.fields.forEach((field, i) => {
    const at = field.values.findIndex((v) => v.ids.includes(target));
    if (at === -1) return;
    out.push({
      spec: { kind: 'attribute', field: field.field, value: field.values[at]!.value },
      label: field.label.toLowerCase() + ' ' + field.values[at]!.value,
      rows: rowsFor('filter-attr-' + i, field.values.length, at),
    });
  });
  return out;
}

/** Set a filter through the command menu, row by row, as a person with this profile would. */
export function setFilterByMenu(d: Driver, choice: FilterChoice): void {
  d.openMenu();
  d.menuChoose('filter');
  for (const row of choice.rows) d.menuChoose(row);
  const on = d.session.filter?.spec;
  if (JSON.stringify(on) !== JSON.stringify(choice.spec)) {
    throw new Error('The menu did not set the filter ' + choice.label);
  }
}

// ---------------------------------------------------------------------------
// Find by name (docs/DESIGN.md section 13.3)
// ---------------------------------------------------------------------------

/**
 * Find the target by name: Slash, the fewest letters that put it among the results, Down
 * arrows to it, and Enter. Every part of the name is tried as what to type. Keyboard only:
 * the field takes typing.
 */
export function solveFind(d: Driver): string {
  const label = d.session.layer.labels.get(d.task.target)!;
  const words = [label, ...label.split(/\s+/)].map((w) => w.toLowerCase());
  let best: { typed: string; downs: number } | null = null;
  for (const word of new Set(words)) {
    for (let length = 1; length <= word.length; length++) {
      const typed = word.slice(0, length);
      if (matchRank(label, typed) === null) continue;
      d.h.find.setQuery(typed);
      const at = d.h.find.results.findIndex((r) => r.id === d.task.target);
      if (at === -1) continue;
      if (!best || typed.length + at < best.typed.length + best.downs) best = { typed, downs: at };
    }
  }
  if (!best) throw new NoPath('Find by name does not list ' + label);
  d.key('/');
  const find = d.h.find;
  for (let i = 1; i <= best.typed.length; i++) {
    find.key();
    find.setQuery(best.typed.slice(0, i));
  }
  for (let i = 0; i < best.downs; i++) {
    find.key();
    find.move(1);
  }
  find.key();
  find.choose();
  return (
    'Slash, type "' + best.typed + '"' + (best.downs ? ', ' + best.downs + ' down' : '') + ', Enter'
  );
}

// ---------------------------------------------------------------------------
// Zone moves (docs/DESIGN.md section 13.4)
// ---------------------------------------------------------------------------

/** A feature and the zones above it: itself, its parent, its parent's parent. */
function lineage(d: Driver, layerId: string, id: FeatureId): { layerId: string; id: FeatureId }[] {
  const out = [{ layerId, id }];
  for (;;) {
    const here = out[out.length - 1]!;
    const hierarchy = d.session.layerOf(here.layerId).hierarchy;
    const parent = hierarchy.features[String(here.id)]?.parent ?? null;
    if (!hierarchy.parentLayer || parent === null) return out;
    out.push({ layerId: hierarchy.parentLayer, id: parent });
  }
}

/** How many levels a path could go up: as far as the start and the target both have zones. */
export function zoneDepth(d: Driver): number {
  const from = lineage(d, d.task.layer, d.task.start);
  const to = lineage(d, d.task.layer, d.task.target);
  let depth = 0;
  while (
    depth + 1 < from.length &&
    depth + 1 < to.length &&
    from[depth + 1]!.layerId === to[depth + 1]!.layerId
  ) {
    depth++;
  }
  return depth;
}

/**
 * A path that uses the zones: go up `levels` levels, move across to the zone the target is
 * in, and come down into it level by level. Up and in are U and I on a keyboard, and rows of
 * the command menu with switches. Moving across, and to the target at the end, is the mode's
 * own way of getting about, on the layer of that level.
 */
export async function solveByZones(d: Driver, variant: Variant, levels: number): Promise<string> {
  const to = lineage(d, d.task.layer, d.task.target);
  const keyboard = d.profile === 'keyboard';
  const expectAt = (layerId: string): void => {
    if (d.session.layerId !== layerId) throw new NoPath('The zone move did not reach ' + layerId);
  };
  for (let level = 1; level <= levels; level++) {
    if (keyboard) d.key('u');
    else {
      d.openMenu();
      d.menuChoose('up');
    }
    expectAt(to[level]!.layerId);
  }
  const parts: string[] = [levels + ' up'];
  for (let level = levels; level >= 0; level--) {
    const want = to[level]!;
    if (d.focusId !== want.id) {
      // More follows unless this is the target itself.
      parts.push((await variant.solve(d, want.id, level === 0)) + (level ? ' to the zone' : ''));
    } else if (level === 0 && d.profile === 'switch1' && variant.mode === 'reading-order') {
      // Already there, with the scan about to carry the focus on: one press stops it.
      d.select();
    }
    if (level === 0) break;
    const below = to[level - 1]!.layerId;
    // I goes into the first kind of place the zone holds. Another kind is chosen in the menu.
    const kinds = d.session.childrenOf(want.id).map((c) => c.layerId);
    if (!kinds.includes(below)) throw new NoPath('Nothing of that kind is inside the zone.');
    if (keyboard && kinds[0] === below) d.key('i');
    else {
      d.openMenu();
      d.menuChoose('into');
      if (d.h.ctx.menu.isOpen) d.menuChoose('into:' + below);
    }
    expectAt(below);
    parts.push('in');
  }
  return parts.join(', ');
}

// ---------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------

export interface MeasureOptions {
  /** Go up this many zone levels first (section 13.4). */
  zoneLevels?: number;
}

/**
 * What the task takes in one mode with one input profile: the cheapest path of the kind the
 * task asks for. Null when the mode or the profile has no such path (find takes typing).
 */
export async function measure(
  task: BenchmarkTask,
  variant: Variant,
  profile: InputProfileId,
  order: OrderKind | null,
  options: MeasureOptions = {},
): Promise<Measure | null> {
  if (task.uses === 'find') {
    if (profile !== 'keyboard' || variant.mode === 'focus-region') return null;
    return withMode(task, variant, profile, order, async (d) => {
      const route = solveFind(d);
      if (!d.atTarget) throw new Error('Find did not reach ' + task.targetLabel);
      return d.measure(route);
    });
  }

  /** The filters to try first: none, or for a filter task every one the target passes. */
  const filters: (FilterChoice | null)[] =
    task.uses === 'filter'
      ? await withMode(task, variant, profile, order, async (d) => filtersWith(d, task.target))
      : [null];

  let best: Measure | null = null;
  for (const filter of filters) {
    const prefix = filter ? 'filter ' + filter.label + '; ' : '';
    if (variant.mode === 'focus-region') {
      // No structure to plan on: play every plan that could work and keep the cheapest.
      const { start, target } = await withMode(task, variant, profile, order, async (d) => ({
        start: d.session.layer.features.get(task.start)!,
        target: d.session.layer.features.get(task.target)!,
      }));
      for (const plan of regionPlans(start, target)) {
        // A plan that already has more moves than the best path has presses cannot win.
        const least = Math.abs(plan.resize) + plan.moves.reduce((n, m) => n + m.times, 0) + 2;
        if (best && least >= costOf(best)) continue;
        const result = await withMode(task, variant, profile, order, async (d) => {
          if (filter) setFilterByMenu(d, filter);
          if (!(await playRegionPlan(d, plan))) return null;
          const size =
            plan.resize === 0
              ? 'no resize'
              : Math.abs(plan.resize) + (plan.resize > 0 ? ' bigger' : ' smaller');
          const moves = plan.moves.map((m) => m.times + ' ' + m.direction).join(', ') || 'no move';
          return d.measure(prefix + size + '; ' + moves + '; list; step to the result');
        });
        best = cheaper(best, result);
      }
      continue;
    }
    const result = await withMode(task, variant, profile, order, async (d) => {
      if (d.focusId !== task.start) throw new Error(variant.id + ' did not start at the start.');
      try {
        if (filter) setFilterByMenu(d, filter);
        const route = options.zoneLevels
          ? await solveByZones(d, variant, options.zoneLevels)
          : d.atTarget
            ? 'already there'
            : await variant.solve(d);
        if (!d.atTarget) throw new Error(variant.id + ' did not reach ' + task.targetLabel);
        return d.measure(prefix + route);
      } catch (error) {
        // This way does not exist here (no chain of arrows inside the filter, say).
        if (error instanceof NoPath) return null;
        throw error;
      }
    });
    best = cheaper(best, result);
  }
  if (!best && !options.zoneLevels && task.uses !== 'filter') {
    throw new Error('No path of ' + variant.id + ' reached ' + task.targetLabel);
  }
  return best;
}

/**
 * The cheapest path when zone moves may be used: the plain path, or going up one level, two
 * levels and so on, whichever is cheapest. Null for a mode that does not expose zone moves.
 */
export async function measureWithZones(
  task: BenchmarkTask,
  variant: Variant,
  profile: InputProfileId,
  order: OrderKind | null,
  plain: Measure,
): Promise<Measure | null> {
  const info = await withMode(task, variant, profile, order, async (d) => ({
    exposed: d.h.manager.current!.commands.includes('focus.parent'),
    depth: zoneDepth(d),
  }));
  if (!info.exposed) return null;
  let best: Measure = plain;
  for (let levels = 1; levels <= info.depth; levels++) {
    const result = await measure(task, variant, profile, order, { zoneLevels: levels });
    if (result && costOf(result) < costOf(best)) best = result;
  }
  return best;
}
