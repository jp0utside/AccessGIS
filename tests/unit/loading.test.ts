// Decoration loaded when it is needed (docs/DESIGN.md section 13.2): the files on disk, the
// store, what each mode reads before its first announcement, and commands that wait for data.

import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '../../src/commands/types';
import { SCENARIOS, decorationDir, layerDef } from '../../src/data/catalog';
import { openScenario, type ReadJSON } from '../../src/data/load';
import {
  CELL_FILES,
  type CellPart,
  type OrderFile,
  type ScenarioManifest,
} from '../../src/data/types';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode } from '../../src/modes/focus-region';
import { createListMode } from '../../src/modes/list';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import type { Mode } from '../../src/modes/types';
import { snapshotQuery } from '../benchmark/solve';
import { DATA_DIR, makeHarness, readDecoration, readFromDisk, type Harness } from './helpers';
import { readFileSync } from 'node:fs';

const onDisk = <T>(...parts: string[]): T =>
  JSON.parse(readFileSync(path.join(DATA_DIR, ...parts), 'utf8')) as T;

let h: Harness | null = null;
afterEach(() => {
  h?.dispose();
  h = null;
  vi.useRealTimers();
});

/** A reader that notes every file it is asked for, and can hold files back or fail them. */
function watchedReader() {
  const asked: string[] = [];
  let hold: Promise<void> | null = null;
  let release: (() => void) | null = null;
  let failing: RegExp | null = null;
  const read: ReadJSON = async (file) => {
    asked.push(file);
    if (failing?.test(file)) throw new Error('Could not load ' + file);
    if (hold) await hold;
    return readFromDisk(file);
  };
  return {
    read,
    asked,
    /** Files asked for since the last call. */
    take: (): string[] => asked.splice(0),
    /** Hold every file back until release() is called. */
    holdBack(): void {
      hold = new Promise((done) => (release = done));
    },
    release(): void {
      release?.();
      hold = null;
      release = null;
    },
    fail(pattern: RegExp | null): void {
      failing = pattern;
    },
  };
}

/** Let files arrive and the commands that waited for them run. */
async function settle(harness: Harness): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await harness.ctx.registry.settled();
    await new Promise((done) => setTimeout(done, 0));
  }
}

const MODES: Record<string, () => Mode> = {
  'reading-order': createReadingOrderMode,
  'arrow-picker': createArrowPickerMode,
  list: createListMode,
};

describe('decoration files on disk', () => {
  it('every scenario has a manifest that names its layers, their folders and their counts', () => {
    for (const scenario of SCENARIOS) {
      const manifest = onDisk<ScenarioManifest>('scenarios', scenario.id + '.json');
      expect(manifest.scenario).toBe(scenario.id);
      expect(Object.keys(manifest.layers).sort()).toEqual([...scenario.layerIds].sort());
      for (const id of scenario.layerIds) {
        const entry = manifest.layers[id]!;
        expect(entry.dir).toBe(decorationDir(scenario.id, id));
        expect(entry.count).toBe(layerDef(id).expectedCount);
        expect(entry.split).toBe(layerDef(id).large === true);
        expect(entry.meta.attribution).toBe('County of San Mateo');
        expect(entry.meta.sourceUrl).toBe(layerDef(id).url);
      }
      // The manifest is the one file every page waits for: it stays small.
      const bytes = statSync(path.join(DATA_DIR, 'scenarios', scenario.id + '.json')).size;
      expect(bytes).toBeLessThan(16 * 1024);
    }
  });

  it('a large layer is split by cell: a skeleton, and four parts for every cell', () => {
    const dir = path.join(DATA_DIR, 'wells');
    // The whole-layer files a small layer has are gone, so nothing can load them by mistake.
    for (const name of ['index.json', 'neighbors.json', 'around.json', 'context.json']) {
      expect(existsSync(path.join(dir, name)), name).toBe(false);
    }
    const skeleton = onDisk<OrderFile>('wells', 'order.json');
    expect(skeleton.split).toBe(true);
    expect(skeleton.cells).toHaveLength(86);
    expect(Object.keys(skeleton.features)).toHaveLength(0);
    for (const sequence of Object.values(skeleton.sequences)) {
      expect(sequence.order).toHaveLength(5673);
      expect(Object.keys(sequence.next)).toHaveLength(0);
      expect(Object.keys(sequence.prev)).toHaveLength(0);
    }
    // The city or district of every well, for the list's headers.
    expect(skeleton.zones!.of).toHaveLength(5673);
    expect(skeleton.zones!.names).toContain('Woodside');

    const files = readdirSync(path.join(dir, 'cells'));
    // Its own facts, its neighbors, what is around it, and what is near it.
    expect(files).toHaveLength(86 * 4);
    const seen = new Set<number>();
    for (const cell of skeleton.cells) {
      const part = onDisk<CellPart>('wells', CELL_FILES.core(cell.id));
      expect(part.index.map((f) => f.id).sort()).toEqual([...cell.featureIds].sort());
      for (const f of part.index) {
        expect(seen.has(f.id), 'well ' + f.id + ' is in one cell only').toBe(false);
        seen.add(f.id);
        // Everything about a well is in its own cell's part.
        expect(part.context[String(f.id)]).toBeDefined();
        expect(part.hierarchy[String(f.id)]).toBeDefined();
        expect(part.hops.reading.next[String(f.id)]).toBeDefined();
        expect(part.hops.hilbert.prev[String(f.id)]).toBeDefined();
      }
      for (const kind of ['neighbors', 'around', 'near'] as const) {
        const ids = Object.keys(
          onDisk<{ features: object }>('wells', CELL_FILES[kind](cell.id)).features,
        );
        expect(ids.map(Number).sort()).toEqual([...cell.featureIds].sort());
      }
    }
    expect(seen.size).toBe(5673);
  });

  it('no file a page loads is large: 1 MB at most for a part, 3 MB for anything', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    for (const file of walk(DATA_DIR)) {
      const name = path.relative(DATA_DIR, file);
      // The snapshots are what the map draws; they are not decoration.
      if (name.endsWith('features.geojson')) continue;
      const bytes = statSync(file).size;
      expect(bytes, name).toBeLessThan(3 * 1024 * 1024);
      // A part of the split layer. Who is near whom is the largest, and the rarest to load.
      if (name.startsWith('wells' + path.sep)) {
        expect(bytes, name).toBeLessThan((name.endsWith('.near.json') ? 1024 : 512) * 1024);
      }
    }
  });

  it('the parts put together are the whole layer', () => {
    const neighbors = readDecoration<{ features: Record<string, unknown> }>(
      'wells',
      'neighbors.json',
    );
    const order = readDecoration<OrderFile>('wells', 'order.json');
    expect(Object.keys(neighbors.features)).toHaveLength(5673);
    expect(Object.keys(order.features)).toHaveLength(5673);
    for (const sequence of Object.values(order.sequences)) {
      expect(Object.keys(sequence.next)).toHaveLength(5673);
      // Every step leads to the next feature of the order.
      expect(sequence.next[String(sequence.order[0])]).toMatchObject({
        distanceM: expect.any(Number),
        bearingDeg: expect.any(Number),
      });
    }
  });
});

describe('the data store', () => {
  it('opens a scenario by reading its manifest and nothing else', async () => {
    const files = watchedReader();
    const scenario = await openScenario('wells', files.read);
    expect(files.take()).toEqual(['scenarios/wells.json']);
    expect(scenario.layerIds).toEqual(['wells', 'cities', 'supervisor-districts']);
    const wells = scenario.layers.get('wells')!;
    // What a page shows at once is known: the count and the source of every layer.
    expect(wells.count).toBe(5673);
    expect(wells.meta.name).toBe('Wells');
    expect(wells.features.size).toBe(0);
    expect(scenario.bbox[0]).toBeLessThan(scenario.bbox[2]);
  });

  it('loads a file once, only when it is asked for, and answers at once after that', async () => {
    const files = watchedReader();
    const { store } = await openScenario('starter', files.read);
    files.take();
    const wanted = () => [{ layer: 'libraries', kind: 'core' as const, ids: [6] }];
    // Two askers at the same moment share one load.
    const [a, b] = [store.ensure(wanted), store.ensure(wanted)];
    expect(a).not.toBeNull();
    await Promise.all([a, b]);
    // The order comes first: everything else is found through it.
    expect(files.take()).toEqual([
      'libraries/order.json',
      'libraries/index.json',
      'libraries/context.json',
    ]);
    expect(store.ensure(wanted)).toBeNull();
    expect(store.has(wanted())).toBe(true);
    expect(files.take()).toEqual([]);
    // Another kind of fact is another file.
    await store.ensure(() => [{ layer: 'libraries', kind: 'around', ids: [6] }]);
    expect(files.take()).toEqual(['libraries/around.json']);
  });

  it('for a split layer loads only the cells of the features asked for', async () => {
    const files = watchedReader();
    const scenario = await openScenario('wells', files.read);
    const { store } = scenario;
    files.take();
    await store.ensure(() => [{ layer: 'wells', kind: 'core', ids: [1251] }]);
    const cell = scenario.layers.get('wells')!.order.features['1251']!.cell;
    expect(files.take()).toEqual(['wells/order.json', 'wells/' + CELL_FILES.core(cell)]);
    const wells = scenario.layers.get('wells')!;
    expect(wells.features.get(1251)!.label).toBe('Well 1251');
    expect(wells.features.size).toBeLessThan(5673);
    expect(wells.context.features['1251']).toBeDefined();
    // Neighbors and what is around are parts of their own.
    expect(wells.neighbors.features['1251']).toBeUndefined();
    await store.ensure(() => [{ layer: 'wells', kind: 'neighbors', ids: [1251] }]);
    expect(files.take()).toEqual(['wells/' + CELL_FILES.neighbors(cell)]);
    expect(wells.neighbors.features['1251']!.adjacent.length).toBeGreaterThan(0);
  });

  it('asks again after each load, because one file can say which others are needed', async () => {
    const files = watchedReader();
    const scenario = await openScenario('wells', files.read);
    const wells = scenario.layers.get('wells')!;
    files.take();
    // A well with its arrows: its links say which cells the arrows lead to.
    await scenario.store.ensure(() => [
      { layer: 'wells', kind: 'neighbors', ids: [1251] },
      {
        layer: 'wells',
        kind: 'core',
        ids: (wells.neighbors.features['1251']?.adjacent ?? []).map((link) => link.id),
      },
    ]);
    for (const link of wells.neighbors.features['1251']!.adjacent) {
      expect(wells.features.has(link.id), 'well ' + link.id).toBe(true);
    }
  });

  it('a file that fails to load fails the wait, and can be asked for again', async () => {
    const files = watchedReader();
    const { store } = await openScenario('starter', files.read);
    files.fail(/context\.json$/);
    const wanted = () => [{ layer: 'libraries', kind: 'core' as const, ids: [6] }];
    await expect(store.ensure(wanted)).rejects.toThrow('Could not load');
    files.fail(null);
    await store.ensure(wanted);
    expect(store.has(wanted())).toBe(true);
  });
});

describe('what a stage reads before its first announcement', () => {
  /** Enter a mode on a fresh page, and note the files asked for up to its first announcement. */
  const enter = async (mode: Mode, scenario: string, start?: number) => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read, scenario, start });
    let first: string[] | null = null;
    h.ctx.announcer.onAnnounce(() => (first ??= [...files.asked]));
    await h.manager.enterWhenReady(mode);
    expect(h.said()).toHaveLength(1);
    return { files: first!, reader: files };
  };

  it('reading order needs the order of one layer, whatever the size of the layer', async () => {
    expect((await enter(createReadingOrderMode(), 'starter')).files).toEqual([
      'scenarios/starter.json',
      'libraries/order.json',
    ]);
    h!.dispose();
    expect((await enter(createReadingOrderMode(), 'wells')).files).toEqual([
      'scenarios/wells.json',
      'wells/order.json',
    ]);
    expect(h!.lastSaid()).toMatch(/^Reading order\. 5673 wells in 86 cells/);
  });

  it('the focus region needs the same: it has no feature to describe yet', async () => {
    const mode = createFocusRegionMode({ query: snapshotQuery([]) });
    expect((await enter(mode, 'wells')).files).toEqual([
      'scenarios/wells.json',
      'wells/order.json',
    ]);
  });

  it('the list needs its first item, and the arrow picker a place and its neighbors', async () => {
    const list = await enter(createListMode(), 'wells');
    expect(list.files.slice(0, 2)).toEqual(['scenarios/wells.json', 'wells/order.json']);
    // One cell of 86 for the first line. The rest of the list comes after.
    expect(list.files.filter((f) => /cells\/c\d+r\d+\.json$/.test(f)).length).toBeLessThanOrEqual(
      2,
    );
    expect(h!.lastSaid()).toMatch(/^List\. 5673 wells, with headers by city or district\./);
    h!.dispose();

    const arrows = await enter(createArrowPickerMode(), 'wells', 1251);
    expect(arrows.files.slice(0, 2)).toEqual(['scenarios/wells.json', 'wells/order.json']);
    const parts = arrows.files.slice(2);
    expect(parts.length).toBeLessThanOrEqual(6);
    // Nothing that tells what is around a well: no command has asked for that.
    expect(parts.some((f) => f.endsWith('.around.json'))).toBe(false);
    expect(h!.lastSaid()).toMatch(/^Arrow picker\. You are at Well 1251/);
  });

  it('no stage reads a whole large layer to say where it starts', async () => {
    for (const [id, make] of Object.entries(MODES)) {
      const { files } = await enter(make(), 'wells', 1251);
      expect(files.length, id).toBeLessThanOrEqual(8);
      // Of the 258 cell parts, a handful at most.
      expect(files.filter((f) => f.includes('/cells/')).length, id).toBeLessThanOrEqual(6);
      h!.dispose();
      h = null;
    }
  });
});

describe('a command whose data has not loaded', () => {
  const entries = (harness: Harness): LogEntry[] => [...harness.ctx.registry.log];

  it('is logged as pending with its input, then runs and is logged with its result', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read });
    await h.manager.enterWhenReady(createArrowPickerMode());
    await settle(h);
    files.take();
    h.press('w');
    // "Where am I" reads the zones of the place, which no one had asked for yet.
    expect(entries(h).at(-1)).toMatchObject({
      command: 'info.whereAmI',
      result: { kind: 'pending', what: 'data' },
      source: { input: 'w' },
      deferred: false,
    });
    expect(h.ctx.registry.isWaiting).toBe(true);
    const said = h.said().length;
    await settle(h);
    expect(files.take()).toContain('libraries/containment.json');
    expect(entries(h).at(-1)).toMatchObject({
      command: 'info.whereAmI',
      result: { kind: 'where' },
      source: null,
      origin: { input: 'w' },
      deferred: true,
    });
    expect(h.said().length).toBe(said + 1);
    expect(h.lastSaid()).toMatch(/^Westlake Branch Library\. Inside /);
    // One press, counted once.
    expect(h.ctx.registry.inputCount()).toBe(1);
    // The second time everything is here, and the command runs at once.
    h.press('w');
    expect(entries(h).at(-1)).toMatchObject({ result: { kind: 'where' }, deferred: false });
    expect(h.ctx.registry.inputCount()).toBe(2);
  });

  it('holds later presses back and looks each one up when its turn comes', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read });
    await h.manager.enterWhenReady(createReadingOrderMode());
    await settle(h);
    h.press('Enter');
    await settle(h);
    expect(h.ctx.session.focusId).not.toBeNull();
    files.holdBack();
    // The next layer is not loaded. Enter is pressed before it arrives: in a place it would
    // describe the place, but by its turn the mode is between cells, where it goes in.
    h.press('l');
    h.press('Enter');
    expect(h.ctx.registry.isWaiting).toBe(true);
    expect(h.ctx.session.layerId).toBe('libraries');
    files.release();
    await settle(h);
    expect(h.ctx.session.layerId).toBe('caltrain-stations');
    const kinds = entries(h)
      .slice(-3)
      .map((e) => e.command + ':' + e.result.kind);
    expect(kinds).toEqual([
      'layer.next:pending',
      'layer.next:layerChanged',
      'cell.enter:cellEntered',
    ]);
    expect(h.lastSaid()).toMatch(/^In the cell\. Caltrain station/);
    // Three presses in all: Enter, L and Enter.
    expect(h.ctx.registry.inputCount()).toBe(3);
  });

  it('Escape never waits: it leaves at once and drops what was waiting', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read });
    await h.manager.enterWhenReady(createReadingOrderMode());
    await settle(h);
    files.holdBack();
    h.press('l');
    h.press('Enter');
    expect(h.ctx.registry.isWaiting).toBe(true);
    h.press('Escape');
    expect(h.left).toHaveLength(1);
    expect(h.manager.current).toBeNull();
    files.release();
    await settle(h);
    // The layer change that was waiting belonged to the mode that is gone.
    expect(h.ctx.session.layerId).toBe('libraries');
    expect(h.ctx.registry.log.filter((e) => e.result.kind === 'layerChanged')).toHaveLength(0);
  });

  it('says "Loading." when the wait goes on, and the auto-scan stands still meanwhile', async () => {
    // Only the timers of the page are faked: files are still read from disk as they come.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const arrive = async (): Promise<void> => {
      for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
    };
    const files = watchedReader();
    h = await makeHarness(
      { profile: 'switch1', scanMs: 1000 },
      { lazy: true, read: files.read, scenario: 'wells' },
    );
    await h.manager.enterWhenReady(createReadingOrderMode());
    await arrive();
    h.host.focus();
    files.holdBack();
    // The scan moves on to the second cell. Its wells have not loaded, and now cannot.
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.lastSaid()).toMatch(/Cell 2 of 86/);
    const scanned = (): number => h!.ctx.registry.log.filter((e) => e.source?.auto).length;
    expect(scanned()).toBe(1);
    // The switch goes into the cell.
    h.press(' ');
    expect(h.ctx.registry.isWaiting).toBe(true);
    await vi.advanceTimersByTimeAsync(700);
    expect(h.lastSaid()).toMatch(/Cell 2 of 86/);
    await vi.advanceTimersByTimeAsync(200);
    expect(h.lastSaid()).toBe('Loading.');
    // Five scan times go by and nothing more is offered: the scan waits for the data.
    await vi.advanceTimersByTimeAsync(5000);
    expect(scanned()).toBe(1);
    expect(h.lastSaid()).toBe('Loading.');
    files.release();
    await arrive();
    await h.ctx.registry.settled();
    expect(h.lastSaid()).toMatch(/^In the cell\. Well /);
    // With the data here the scan goes on, through the wells of the cell.
    await vi.advanceTimersByTimeAsync(1000);
    expect(scanned()).toBe(2);
  });

  it('a file that cannot be loaded is said, and the next try can work', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read });
    await h.manager.enterWhenReady(createArrowPickerMode());
    await settle(h);
    files.fail(/containment\.json$/);
    h.press('w');
    await settle(h);
    expect(entries(h).at(-1)).toMatchObject({
      result: { kind: 'blocked', reason: 'load-failed' },
      deferred: true,
    });
    expect(h.lastSaid()).toBe('That could not be loaded. Check the connection and try again.');
    files.fail(null);
    h.press('w');
    await settle(h);
    expect(h.lastSaid()).toMatch(/^Westlake Branch Library\. Inside /);
  });

  it('a mode that is still loading is not entered after the map was left', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read, scenario: 'wells' });
    files.holdBack();
    const entering = h.manager.enterWhenReady(createListMode());
    h.manager.exit();
    files.release();
    await entering;
    expect(h.manager.current).toBeNull();
    expect(h.said()).toEqual([]);
  });
});

/**
 * The same keys on the same mode must say the same things whether the data was all loaded
 * first or is loaded as it is needed. This is the check that every command names everything
 * it reads: a missing need shows up as a missing distance, a missing name or an error.
 */
describe('loading on demand changes nothing that is said', () => {
  type Step = string | { key: string; shiftKey?: boolean } | { run: string; itemId: string };

  const play = async (harness: Harness, steps: Step[]): Promise<void> => {
    for (const step of steps) {
      if (typeof step === 'string') harness.press(step);
      else if ('key' in step) harness.press(step.key, { shiftKey: step.shiftKey });
      else harness.ctx.registry.run('menu.select', { itemId: step.itemId });
      await settle(harness);
      // A search of the focus region answers later, like the county service. The next key is
      // pressed when the list is back, as a person would.
      const last = (): LogEntry | undefined => harness.ctx.registry.log.at(-1);
      if (last()?.result.kind === 'pending' && last()?.command === 'region.open') {
        await vi.waitFor(() => expect(last()!.result.kind).toBe('regionListed'), {
          timeout: 20_000,
          interval: 20,
        });
      }
    }
  };

  const both = async (
    make: () => Mode,
    options: { scenario: string; start?: number; layer?: string },
    steps: Step[],
  ): Promise<void> => {
    const full = await makeHarness({}, options);
    full.manager.enter(make());
    await play(full, steps);
    const expected = {
      said: full.said(),
      focus: full.ctx.session.focusId,
      layer: full.ctx.session.layerId,
    };
    full.dispose();

    h = await makeHarness({}, { ...options, lazy: true });
    await h.manager.enterWhenReady(make());
    await play(h, steps);
    expect(h.said()).toEqual(expected.said);
    expect(h.ctx.session.focusId).toBe(expected.focus);
    expect(h.ctx.session.layerId).toBe(expected.layer);
    expect(expected.said.length).toBeGreaterThan(steps.length / 2);
  };

  const D = { key: 'D', shiftKey: true };
  const around = (layer: string): Step[] => [
    'm',
    { run: 'menu', itemId: 'around' },
    { run: 'menu', itemId: 'around:' + layer },
  ];

  const READING: Step[] = [
    'ArrowRight',
    'ArrowRight',
    'ArrowLeft',
    'Enter',
    'ArrowRight',
    'ArrowRight',
    'ArrowRight',
    'ArrowLeft',
    'd',
    D,
    'w',
    'o',
    'h',
    'b',
    'Backspace',
    'ArrowRight',
    'Enter',
    'u',
    'ArrowRight',
    'w',
    'u',
    'i',
    'i',
    'ArrowRight',
    'b',
    'l',
    'Enter',
    'ArrowRight',
    'l',
    'l',
    'ArrowRight',
    'Enter',
    'd',
    'u',
    'i',
  ];
  const ARROWS: Step[] = [
    'ArrowRight',
    'ArrowRight',
    'Enter',
    'ArrowLeft',
    'Enter',
    ' ',
    'Enter',
    'd',
    D,
    'w',
    'o',
    'b',
    'u',
    'ArrowRight',
    'Enter',
    'u',
    'i',
    'i',
    'ArrowRight',
    'Enter',
    'l',
    'ArrowRight',
    'Enter',
    'l',
  ];
  const LIST: Step[] = [
    'ArrowDown',
    'ArrowDown',
    'ArrowUp',
    'PageDown',
    'PageDown',
    'PageUp',
    'End',
    'ArrowDown',
    'Home',
    'ArrowUp',
    'Enter',
    'd',
    D,
    'w',
    'o',
    'v',
    'v',
    'b',
    'l',
    'ArrowDown',
    'PageDown',
    'End',
  ];

  it.each(['starter', 'nested'])('reading order, %s scenario', async (scenario) => {
    await both(createReadingOrderMode, { scenario }, [
      ...READING,
      ...around(scenario === 'starter' ? 'cities' : 'block-groups'),
      'm',
      { run: 'menu', itemId: 'inside' },
    ]);
  });

  it('reading order, wells scenario, from the middle of the layer', async () => {
    await both(createReadingOrderMode, { scenario: 'wells', start: 1251 }, [
      'ArrowRight',
      'ArrowLeft',
      'ArrowLeft',
      'd',
      D,
      'w',
      'o',
      'Backspace',
      'ArrowRight',
      'ArrowRight',
      'Enter',
      'ArrowRight',
      'u',
      'ArrowRight',
      'i',
      'ArrowRight',
      'ArrowLeft',
      'b',
      ...around('wells'),
      ...around('cities'),
      'u',
      'u',
      'i',
      'l',
      'Enter',
    ]);
  });

  it.each(['starter', 'nested'])('arrow picker, %s scenario', async (scenario) => {
    await both(createArrowPickerMode, { scenario }, [
      ...ARROWS,
      ...around(scenario === 'starter' ? 'libraries' : 'census-tracts'),
    ]);
  });

  it('arrow picker, wells scenario, across cells', async () => {
    const hops: Step[] = [];
    for (let i = 0; i < 12; i++)
      hops.push('ArrowRight', i % 3 === 0 ? 'ArrowRight' : 'ArrowLeft', 'Enter');
    await both(createArrowPickerMode, { scenario: 'wells', start: 453 }, [
      ...hops,
      'd',
      'w',
      'u',
      'ArrowRight',
      'Enter',
      'i',
      'ArrowRight',
      'Enter',
      ...around('wells'),
    ]);
  });

  it('arrow picker with two switches, where a place is scanned in two steps', async () => {
    const steps: Step[] = [
      ' ',
      ' ',
      'Enter',
      ' ',
      'Enter',
      ' ',
      ' ',
      'Enter',
      ' ',
      'Enter',
      ' ',
      'Enter',
    ];
    const full = await makeHarness(
      { profile: 'switch2', arrowGroupOver: 1 },
      { scenario: 'wells', start: 1251 },
    );
    full.manager.enter(createArrowPickerMode());
    await play(full, steps);
    const expected = full.said();
    full.dispose();
    h = await makeHarness(
      { profile: 'switch2', arrowGroupOver: 1 },
      { scenario: 'wells', start: 1251, lazy: true },
    );
    await h.manager.enterWhenReady(createArrowPickerMode());
    await play(h, steps);
    expect(h.said()).toEqual(expected);
  });

  it.each(['starter', 'nested', 'wells'])('list, %s scenario', async (scenario) => {
    await both(createListMode, { scenario }, LIST);
  });

  it('list, wells scenario, from the middle of the layer, in snake order', async () => {
    const steps: Step[] = [
      'ArrowUp',
      'ArrowUp',
      'PageUp',
      'PageUp',
      'ArrowDown',
      'PageDown',
      'd',
      'End',
      'Home',
    ];
    const full = await makeHarness({ order: 'snake' }, { scenario: 'wells', start: 453 });
    full.manager.enter(createListMode());
    await play(full, steps);
    const expected = full.said();
    full.dispose();
    h = await makeHarness({ order: 'snake' }, { scenario: 'wells', start: 453, lazy: true });
    await h.manager.enterWhenReady(createListMode());
    await play(h, steps);
    expect(h.said()).toEqual(expected);
  });

  it('focus region: the list of a region, and stepping through it', async () => {
    const steps: Step[] = [
      '+',
      '+',
      'Enter',
      'PageDown',
      'PageDown',
      'PageUp',
      'd',
      'w',
      'ArrowRight',
      '-',
      'Enter',
      'PageDown',
    ];
    for (const scenario of ['starter', 'wells']) {
      const run = async (lazy: boolean): Promise<string[]> => {
        const harness = await makeHarness(
          {},
          { scenario, lazy, start: scenario === 'wells' ? 453 : 6 },
        );
        // The service is answered from the whole snapshot either way, as the real one would be.
        const all = await makeHarness({}, { scenario });
        const features = [...all.ctx.session.layer.features.values()];
        all.dispose();
        const mode = createFocusRegionMode({ query: snapshotQuery(features, 2000) });
        if (lazy) await harness.manager.enterWhenReady(mode);
        else harness.manager.enter(mode);
        await play(harness, steps);
        const said = harness.said();
        harness.dispose();
        return said;
      };
      const expected = await run(false);
      expect(await run(true), scenario).toEqual(expected);
      expect(expected.some((text) => /wells|libraries|library|well/i.test(text))).toBe(true);
    }
  });
});

describe('the list of a large layer fills in', () => {
  it('shows the lines that have loaded, numbered as in the whole list, then all of them', async () => {
    h = await makeHarness({}, { lazy: true, scenario: 'wells', start: 453 });
    await h.manager.enterWhenReady(createListMode());
    // The first announcement did not wait for the list.
    expect(h.lastSaid()).toMatch(/Well 453/);
    const first = h.list.content!;
    expect(first.loading).toBeDefined();
    expect(first.loading!.total).toBe(5673);
    expect(first.loading!.loaded).toBeLessThan(1000);
    // Every header is there from the start, with how many lines it will have.
    expect(first.groups.reduce((n, g) => n + g.count, 0)).toBe(5673);
    const shown = first.groups.flatMap((g) => g.items);
    expect(shown.find((item) => item.id === 453)).toBeDefined();
    const order = h.ctx.session.sequence().order;
    for (const item of shown) expect(order[item.number - 1]).toBe(item.id);
    expect(h.list.current).toBe(453);

    await vi.waitFor(() => expect(h!.list.content!.loading).toBeUndefined(), {
      timeout: 20_000,
      interval: 100,
    });
    const all = h.list.content!;
    expect(all.groups.flatMap((g) => g.items)).toHaveLength(5673);
    for (const group of all.groups) expect(group.items).toHaveLength(group.count);
    // The place in the list was kept while it filled in.
    expect(h.list.current).toBe(453);
    // And it is the same list a stage with everything loaded shows.
    const full = await makeHarness({}, { scenario: 'wells', start: 453 });
    full.manager.enter(createListMode());
    expect(all.groups).toEqual(full.list.content!.groups);
    full.dispose();
  });

  it('stops loading when the mode is left', async () => {
    const files = watchedReader();
    h = await makeHarness({}, { lazy: true, read: files.read, scenario: 'wells' });
    await h.manager.enterWhenReady(createListMode());
    h.manager.exit();
    await new Promise((done) => setTimeout(done, 400));
    const after = files.asked.length;
    await new Promise((done) => setTimeout(done, 400));
    expect(files.asked.length).toBe(after);
    expect(after).toBeLessThan(40);
    expect(h.list).toEqual({ content: null, current: null, view: null });
  });
});
