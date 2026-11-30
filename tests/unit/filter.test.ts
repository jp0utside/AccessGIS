// Find and filter (docs/DESIGN.md section 13.3): what the build step works out for filters,
// the two commands, how every mode moves through a filtered layer, the menu pages a switch
// user chooses a filter from, the filter in the page address, and find by name.

import { afterEach, describe, expect, it } from 'vitest';
import type { CommandResult, FilterSpec } from '../../src/commands/types';
import { layerDef, nearRadiiM } from '../../src/data/catalog';
import type { FiltersFile, IndexFile, NearFile } from '../../src/data/types';
import { filterPhrase, filterStateText, radiusText } from '../../src/describe/phrases';
import { filterFromParam, filterToParam } from '../../src/filter/filter';
import { FILTER_GROUP_OVER, groupChoices } from '../../src/filter/filter-menu';
import { matchRank } from '../../src/find/find';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode } from '../../src/modes/focus-region';
import { createListMode } from '../../src/modes/list';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import type { Mode } from '../../src/modes/types';
import { distanceM } from '../../scripts/decorate-lib';
import { snapshotQuery } from '../benchmark/solve';
import { expectCleanTeardown, makeHarness, readDecoration, type Harness } from './helpers';

let h: Harness | null = null;
afterEach(() => {
  h?.dispose();
  h = null;
});

const wellsFilters = readDecoration<FiltersFile>('wells', 'filters.json');
const cityOf = (label: string) =>
  wellsFilters.zones.find((z) => z.layerId === 'cities')!.values.find((v) => v.label === label)!;
const WOODSIDE: FilterSpec = { kind: 'zone', layerId: 'cities', id: cityOf('Woodside').id };
const DOMESTIC: FilterSpec = { kind: 'attribute', field: 'Type', value: 'Domestic' };

const set = (harness: Harness, filter: FilterSpec): CommandResult =>
  harness.ctx.registry.run('filter.set', { filter });
const rows = (harness: Harness): string[] =>
  harness.ctx.menu.facts().items.map((i) => i.label + (i.value ? ': ' + i.value : ''));
const choose = (harness: Harness, label: string): CommandResult => {
  const item = harness.ctx.menu.facts().items.find((i) => i.label === label);
  if (!item) throw new Error('No row "' + label + '" among: ' + rows(harness).join(' | '));
  return harness.ctx.registry.run('menu.select', { itemId: item.id });
};

const MODES: [string, () => Mode][] = [
  ['reading-order', createReadingOrderMode],
  ['list', createListMode],
  ['arrow-picker', createArrowPickerMode],
];

describe('what the build step works out for filters', () => {
  it('lists every value of a filter field with the features that have it', () => {
    const type = wellsFilters.fields.find((f) => f.field === 'Type')!;
    expect(type.label).toBe('Type');
    expect(type.values.reduce((n, v) => n + v.ids.length, 0)).toBe(5673);
    expect(type.values.find((v) => v.value === 'Domestic')!.ids).toHaveLength(458);
    // A well with no type is listed too, under a name that says so.
    expect(type.values.find((v) => v.value === 'Not given')!.ids).toHaveLength(3672);
    const all = type.values.flatMap((v) => v.ids);
    expect(new Set(all).size).toBe(all.length);
    // The values are in the order they are listed in: by name.
    const names = type.values.map((v) => v.value);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('puts every feature in the zone that "Where am I" names for it', () => {
    const context = readDecoration<{
      features: Record<string, { city: { id: number; name: string } | null }>;
    }>('wells', 'context.json');
    const cities = wellsFilters.zones.find((z) => z.layerId === 'cities')!;
    let listed = 0;
    for (const zone of cities.values) {
      for (const id of zone.ids) {
        expect(context.features[String(id)]!.city).toEqual({ id: zone.id, name: zone.label });
        listed++;
      }
    }
    // 94 wells are in no city: they are in no city's list.
    expect(listed).toBe(5673 - 94);
    expect(wellsFilters.zones.map((z) => z.layerId)).toEqual(['cities', 'supervisor-districts']);
  });

  it('knows who is within each distance of a feature, nearest first', () => {
    const def = layerDef('libraries');
    const near = readDecoration<NearFile>('libraries', 'near.json');
    const index = readDecoration<IndexFile>('libraries', 'index.json').features;
    const at = new Map(index.map((f) => [f.id, f.point]));
    expect(near.radiiM).toEqual(nearRadiiM(def));
    expect(near.radiiM.map(radiusText)).toEqual(['1 mile', '2 miles', '5 miles', '10 miles']);
    for (const f of index) {
      const entry = near.features[String(f.id)]!;
      const distances = entry.ids.map((id) => distanceM(f.point, at.get(id)!));
      expect(distances).toEqual([...distances].sort((a, b) => a - b));
      expect(entry.ids).not.toContain(f.id);
      near.radiiM.forEach((radius, i) => {
        // Exactly the features within the distance, by the same measure as everywhere else.
        const want = index.filter((o) => o.id !== f.id && distanceM(f.point, o.point) <= radius);
        expect(entry.within[i]).toBe(want.length);
      });
      expect(entry.ids).toHaveLength(entry.within[entry.within.length - 1]!);
    }
    // A large layer is dense, so its distances are shorter.
    expect(nearRadiiM(layerDef('wells')).map(radiusText)).toEqual([
      '0.1 miles',
      '0.25 miles',
      '0.5 miles',
      '1 mile',
    ]);
  });
});

describe('filter.set and filter.clear', () => {
  it('narrow the layer, say how many remain, and give the layer back', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    const result = set(h, WOODSIDE);
    expect(result).toMatchObject({
      kind: 'filter',
      action: 'set',
      filter: { count: 108, total: 5673, facts: { kind: 'zone', name: 'Woodside' } },
      // Well 453 is in Woodside, so the focus stays on it.
      moved: false,
      focus: { id: 453 },
    });
    expect(h.lastSaid()).toMatch(/^Filter: in Woodside, 108 of 5,673 wells\. /);
    expect(h.ctx.session.orderIds()).toHaveLength(108);
    for (const id of h.ctx.session.orderIds()) expect(h.ctx.session.passes(id)).toBe(true);

    const cleared = h.ctx.registry.run('filter.clear');
    expect(cleared).toMatchObject({ kind: 'filter', action: 'cleared', focus: { id: 453 } });
    expect(h.lastSaid()).toMatch(/^Filter cleared\. 5,673 wells\. /);
    expect(h.ctx.session.orderIds()).toHaveLength(5673);
    expect(h.ctx.registry.run('filter.clear')).toMatchObject({
      kind: 'blocked',
      reason: 'no-filter',
    });
    expect(h.lastSaid()).toBe('No filter is on.');
  });

  it('move the focus to the first place that passes when the one it is on does not', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 1251 });
    h.manager.enter(createListMode());
    // Well 1251 is in Half Moon Bay.
    const result = set(h, WOODSIDE);
    const first = h.ctx.session.sequence().order[0]!;
    expect(result).toMatchObject({ kind: 'filter', moved: true, focus: { id: first } });
    expect(h.ctx.session.focusId).toBe(first);
    expect(h.lastSaid()).toContain('1 of 108.');
  });

  it('by attribute, by zone and by distance are said in plain words', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createReadingOrderMode());
    set(h, DOMESTIC);
    expect(h.lastSaid()).toMatch(/^Filter: type Domestic, 458 of 5,673 wells\. /);
    set(h, { kind: 'zone', layerId: 'supervisor-districts', id: 15018 });
    expect(h.lastSaid()).toMatch(/^Filter: in District 3, 2,367 of 5,673 wells\. /);
    const here = h.ctx.session.focusId!;
    const entry = h.ctx.session.layer.near.features[String(here)]!;
    const radius = h.ctx.session.layer.near.radiiM[2]!;
    set(h, { kind: 'near', id: here, radiusM: radius });
    // The place itself is within any distance of itself.
    expect(h.ctx.session.filter!.ids.size).toBe(entry.within[2]! + 1);
    expect(h.lastSaid()).toMatch(
      new RegExp('^Filter: within 0\\.5 miles of Well ' + here + ', \\d+ of 5,673 wells\\. '),
    );
    expect(filterPhrase(h.ctx.session.filter!.facts)).toBe('within 0.5 miles of Well ' + here);
  });

  it('refuse a filter the layer does not have, and say so', async () => {
    h = await makeHarness({}, { scenario: 'wells' });
    h.manager.enter(createListMode());
    for (const filter of [
      { kind: 'attribute', field: 'Type', value: 'No such type' },
      { kind: 'attribute', field: 'Owner', value: 'Anyone' },
      { kind: 'zone', layerId: 'cities', id: 99999 },
      { kind: 'near', id: 453, radiusM: 123 },
    ] as FilterSpec[]) {
      expect(set(h, filter)).toMatchObject({ kind: 'blocked', reason: 'bad-arguments' });
    }
    expect(h.ctx.registry.run('filter.set')).toMatchObject({ kind: 'blocked' });
    expect(h.ctx.session.filter).toBeNull();
  });

  it('a filter is of one layer: changing layer or level takes it off, and says so', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createReadingOrderMode());
    set(h, WOODSIDE);
    h.press('l');
    expect(h.ctx.session.filter).toBeNull();
    expect(h.lastSaid()).toMatch(/^Filter cleared\. City Boundaries SMC\. /);
    h.press('l');
    h.press('l');
    expect(h.ctx.session.layerId).toBe('wells');
    expect(h.lastSaid()).not.toContain('Filter cleared');
    h.press('Enter');
    set(h, WOODSIDE);
    h.press('u');
    expect(h.ctx.session.layerId).toBe('cities');
    expect(h.lastSaid()).toMatch(/^Filter cleared\. Woodside, /);
  });

  it('the filter is said on request: in the overview, and on the Filter row of the menu', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createArrowPickerMode());
    set(h, WOODSIDE);
    h.press('o');
    expect(h.lastSaid()).toMatch(
      /^Filter: in Woodside, 108 of 5,673 wells\. In the whole layer: 5673 wells in 86 cells\./,
    );
    h.press('m');
    expect(rows(h)).toContain('Filter: In Woodside');
    h.press('Escape');
    h.ctx.registry.run('filter.clear');
    h.press('o');
    expect(h.lastSaid()).toMatch(/^5673 wells in 86 cells\./);
    h.press('m');
    expect(rows(h)).toContain('Filter: None');
  });

  it('every mode exposes them, and exits clean with a filter on', async () => {
    for (const [, make] of [...MODES, ['focus-region', () => createFocusRegionMode()] as const]) {
      const mode = make();
      expect(mode.commands).toContain('filter.set');
      expect(mode.commands).toContain('filter.clear');
    }
    await expectCleanTeardown(createListMode);
  });
});

describe('every mode moves through the filtered layer only', () => {
  it.each(MODES)('%s: fifty steps never leave the filter', async (_id, make) => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(make());
    set(h, WOODSIDE);
    const seen = new Set<number>();
    for (let i = 0; i < 50; i++) {
      h.press('ArrowRight');
      h.press('Enter');
      const focus = h.ctx.session.focusId;
      if (focus !== null) {
        expect(h.ctx.session.passes(focus), 'well ' + focus).toBe(true);
        seen.add(focus);
      }
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('reading order: only the cells with a place that passes, counted as filtered', async () => {
    h = await makeHarness({}, { scenario: 'wells' });
    h.manager.enter(createReadingOrderMode());
    expect(h.lastSaid()).toMatch(/5673 wells in 86 cells/);
    set(h, WOODSIDE);
    const cells = h.ctx.session.sequence().cells;
    expect(cells.length).toBeLessThan(20);
    // Between cells no place has the focus, so the filter is followed by the cell.
    expect(h.lastSaid()).toMatch(
      new RegExp(
        '^Filter: in Woodside, 108 of 5,673 wells\\. Cell 1 of ' +
          cells.length +
          ': .*\\d+ wells?\\.$',
      ),
    );
    let total = 0;
    for (let i = 0; i < cells.length; i++) {
      const said = /(\d+) wells?\.$/.exec(h.lastSaid());
      total += Number(said![1]);
      h.press('ArrowRight');
    }
    expect(total).toBe(108);
    expect(h.lastSaid()).toMatch(/^End of the layer\. Back to the first cell\./);
  });

  it('a step the build step measured says its distance; a step only the filter made does not', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    set(h, WOODSIDE);
    const { session } = h.ctx;
    const base = session.baseSequence().order;
    const narrowed = session.sequence().order;
    let measured = 0;
    let unmeasured = 0;
    h.press('Home');
    for (let i = 1; i < narrowed.length; i++) {
      h.press('ArrowDown');
      const neighbors = base.indexOf(narrowed[i]!) - base.indexOf(narrowed[i - 1]!) === 1;
      const result = h.ctx.registry.log.at(-1)!.result as Extract<CommandResult, { kind: 'moved' }>;
      if (neighbors) {
        measured++;
        expect(result.distanceM, 'well ' + narrowed[i]).toBeDefined();
        expect(h.lastSaid()).toMatch(/of the previous|at the same spot/);
      } else {
        unmeasured++;
        // Nothing spatial is worked out at run time, so nothing is said.
        expect(result.distanceM, 'well ' + narrowed[i]).toBeUndefined();
        expect(h.lastSaid()).not.toMatch(/miles|feet|of the previous/);
      }
    }
    expect(measured).toBeGreaterThan(10);
    expect(unmeasured).toBeGreaterThan(0);
  });

  it('the list shows the filtered lines only, under their headers', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    expect(h.list.content!.groups.reduce((n, g) => n + g.items.length, 0)).toBe(5673);
    set(h, DOMESTIC);
    const groups = h.list.content!.groups;
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(458);
    // Numbered from 1 in the filtered list.
    expect(groups.flatMap((g) => g.items.map((item) => item.number))).toEqual(
      Array.from({ length: 458 }, (_x, i) => i + 1),
    );
    expect(h.list.current).toBe(h.ctx.session.focusId);
    h.ctx.registry.run('filter.clear');
    expect(h.list.content!.groups.reduce((n, g) => n + g.items.length, 0)).toBe(5673);
  });

  it('arrow picker: arrows lead only to places that pass, and the menu reaches the rest', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createArrowPickerMode());
    const before = h.surface.last('arrows')![0] as unknown[];
    set(h, DOMESTIC);
    const after = h.surface.last('arrows')![0] as unknown[];
    expect(after.length).toBeLessThan(before.length);
    // Domestic wells are scattered: the arrows between them do not join them all.
    expect(h.lastSaid()).toContain('The command menu has the next place in the filter.');
    h.press('m');
    expect(rows(h).slice(0, 2)).toEqual([
      'Next place in the filter',
      'Previous place in the filter',
    ]);
    const was = h.ctx.session.focusId!;
    choose(h, 'Next place in the filter');
    const order = h.ctx.session.sequence().order;
    expect(h.ctx.session.focusId).toBe(order[(order.indexOf(was) + 1) % order.length]);
    // Without a filter the menu does not have those rows.
    h.ctx.registry.run('filter.clear');
    h.press('m');
    expect(rows(h)).not.toContain('Next place in the filter');
  });

  it('focus region: the list of a region holds only what passes', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    const features = [...h.ctx.session.layer.features.values()];
    h.manager.enter(createFocusRegionMode({ query: snapshotQuery(features, 2000) }));
    // A region 10 miles wide, so that it holds wells of every type.
    h.press('+');
    h.press('+');
    h.press('Enter');
    await new Promise((done) => setTimeout(done, 0));
    const all = h.ctx.registry.log.at(-1)!.result as Extract<
      CommandResult,
      { kind: 'regionListed' }
    >;
    set(h, DOMESTIC);
    expect(h.lastSaid()).toBe(
      'Filter: type Domestic, 458 of 5,673 wells. List what is inside the region to hear them.',
    );
    h.press('Enter');
    await new Promise((done) => setTimeout(done, 0));
    const some = h.ctx.registry.log.at(-1)!.result as Extract<
      CommandResult,
      { kind: 'regionListed' }
    >;
    expect(some.count).toBeLessThan(all.count);
    expect(some.count).toBeGreaterThan(0);
    for (const f of some.features) expect(h.ctx.session.passes(f.id)).toBe(true);
    expect(h.lastSaid()).toMatch(/^\d+ wells? type Domestic: Well /);
    h.press('PageDown');
    expect(h.ctx.session.passes(h.ctx.session.focusId!)).toBe(true);
  });

  it('a mode entered with a filter on says the filter first, and starts inside it', async () => {
    for (const [id, make] of MODES) {
      h = await makeHarness({}, { scenario: 'wells', start: 1251 });
      h.ctx.registry.run('filter.set', { filter: WOODSIDE });
      h.manager.enter(make());
      expect(h.lastSaid(), id).toMatch(/Filter: in Woodside, 108 of 5,673 wells\. /);
      // Well 1251 does not pass, so it is not where the mode starts.
      expect(h.ctx.session.focusId, id).not.toBe(1251);
      if (h.ctx.session.focusId !== null) {
        expect(h.ctx.session.passes(h.ctx.session.focusId), id).toBe(true);
      }
      h.dispose();
      h = null;
    }
  });
});

describe('choosing a filter from the command menu', () => {
  it('the Filter page lists what the layer can be narrowed by', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    h.press('m');
    choose(h, 'Filter');
    expect(h.lastSaid()).toMatch(/^Filter\. /);
    expect(rows(h)).toEqual([
      'Back',
      'By type: 21 values',
      'In a city or community: 45',
      'In a supervisor district: 5',
      'Near this place: Well 453',
    ]);
    choose(h, 'In a supervisor district');
    // A short list is chosen from in one step, each value with how many it holds.
    expect(rows(h)).toEqual([
      'Back',
      'District 1: 742',
      'District 2: 708',
      'District 3: 2,367',
      'District 4: 1,384',
      'District 5: 378',
    ]);
    choose(h, 'District 5');
    expect(h.ctx.menu.isOpen).toBe(false);
    expect(h.lastSaid()).toMatch(/^Filter: in District 5, 378 of 5,673 wells\. /);
    h.press('m');
    choose(h, 'Filter');
    expect(rows(h)[1]).toBe('Clear the filter: In District 5');
    choose(h, 'Clear the filter');
    expect(h.ctx.session.filter).toBeNull();
  });

  it('a long list is chosen from in two steps: a group of values, then a value', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    h.press('m');
    choose(h, 'Filter');
    choose(h, 'In a city or community');
    const groups = rows(h).slice(1);
    // 45 cities in 7 groups of at most 7: neither step is long.
    expect(groups).toHaveLength(7);
    expect(groups[0]).toMatch(/^Atherton to .*: 7 values, \d+ wells$/);
    expect(groups.length).toBeLessThanOrEqual(FILTER_GROUP_OVER);
    const group = h.ctx.menu
      .facts()
      .items.find((i) => i.label.includes('Woodside') || / to W/.test(i.label));
    h.ctx.registry.run('menu.select', { itemId: group!.id });
    expect(h.lastSaid()).toMatch(/^Filter by city or community: .* to Woodside\. Back\./);
    expect(rows(h)).toContain('Woodside: 108');
    expect(rows(h).length).toBeLessThanOrEqual(8);
    choose(h, 'Woodside');
    expect(h.ctx.session.filter!.ids.size).toBe(108);
    // Escape goes back one page at a time through the two steps.
    h.press('m');
    choose(h, 'Filter');
    choose(h, 'By type');
    choose(h, rows(h)[1]!.split(':')[0]!);
    h.press('Escape');
    expect(h.ctx.menu.facts().title).toBe('Filter by type');
    h.press('Escape');
    expect(h.ctx.menu.facts().title).toBe('Filter');
  });

  it('cuts a list into groups of about equal size, and leaves a short list whole', () => {
    const list = (n: number) => Array.from({ length: n }, (_x, i) => i);
    expect(groupChoices(list(12))).toHaveLength(1);
    const cut = groupChoices(list(45));
    expect(cut.map((g) => g.length)).toEqual([7, 7, 7, 7, 7, 7, 3]);
    expect(cut.flat()).toEqual(list(45));
    for (const n of [13, 21, 60, 200]) {
      const groups = groupChoices(list(n));
      expect(groups.flat()).toEqual(list(n));
      expect(Math.max(...groups.map((g) => g.length))).toBeLessThanOrEqual(Math.ceil(Math.sqrt(n)));
    }
  });

  it('one switch sets a filter with the scan and nothing typed', async () => {
    h = await makeHarness({ profile: 'switch2' }, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    const until = (label: RegExp): void => {
      for (let i = 0; i < 40; i++) {
        const facts = h!.ctx.menu.facts();
        if (label.test(facts.items[facts.index]?.label ?? '')) return;
        h!.press(' ');
      }
      throw new Error('The menu never reached ' + label);
    };
    // Switch 2 opens the menu on an item of the list; switch 1 moves, switch 2 chooses.
    h.press('Enter');
    for (const step of [/^Filter$/, /^In a city/, /Woodside$/, /^Woodside$/]) {
      until(step);
      h.press('Enter');
    }
    expect(h.ctx.session.filter?.facts).toEqual({ kind: 'zone', name: 'Woodside' });
    expect(h.lastSaid()).toMatch(/^Filter: in Woodside, 108 of 5,673 wells\./);
    // Every press was a switch: Space or Enter.
    for (const entry of h.ctx.registry.log) {
      if (entry.source) expect(['switch1', 'switch2']).toContain(entry.source.input);
    }
  });

  it('"Near this place" offers the layer\'s distances, with how many are within each', async () => {
    h = await makeHarness({}, { scenario: 'starter', start: 6 });
    h.manager.enter(createReadingOrderMode());
    h.press('m');
    choose(h, 'Filter');
    expect(rows(h)).toEqual([
      'Back',
      expect.stringMatching(/^By city: \d+ values$/),
      expect.stringMatching(/^In a zip code area: \d+$/),
      expect.stringMatching(/^In a city or community: \d+$/),
      'In a supervisor district: 5',
      'Near this place: Belmont Library',
    ]);
    choose(h, 'Near this place');
    const offered = rows(h).slice(1);
    expect(offered.map((r) => r.split(':')[0])).toEqual([
      'Within 1 mile',
      'Within 2 miles',
      'Within 5 miles',
      'Within 10 miles',
    ]);
    const counts = offered.map((r) => Number(r.split(': ')[1]));
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    choose(h, 'Within 5 miles');
    expect(h.lastSaid()).toMatch(
      new RegExp(
        '^Filter: within 5 miles of Belmont Library, ' + counts[2] + ' of 34 libraries\\. ',
      ),
    );
    expect(h.ctx.session.orderIds()).toHaveLength(counts[2]!);
    expect(h.ctx.session.orderIds()).toContain(6);
  });

  it('a layer with nothing to filter by says so', async () => {
    h = await makeHarness({}, { scenario: 'nested' });
    h.manager.enter(createReadingOrderMode());
    h.press('m');
    choose(h, 'Filter');
    // Census tracts have no filter field and no zone layer above them, and between cells
    // no place has the focus.
    expect(rows(h)).toEqual(['Back', 'This layer has nothing to filter by']);
    // A block group can be narrowed to its tract, the layer above it.
    h.press('Escape');
    h.press('Escape');
    h.press('l');
    h.press('m');
    choose(h, 'Filter');
    expect(rows(h)).toEqual(['Back', 'In a census tract: 173']);
  });
});

describe('the filter in the page address', () => {
  it('goes to an address value and back, whatever the value holds', () => {
    const specs: FilterSpec[] = [
      WOODSIDE,
      DOMESTIC,
      { kind: 'near', id: 453, radiusM: 804.672 },
      { kind: 'attribute', field: 'PO_NAME', value: 'A: name, with & marks' },
    ];
    for (const spec of specs) {
      const params = new URLSearchParams({ filter: filterToParam(spec) });
      const back = filterFromParam(new URLSearchParams(params.toString()).get('filter'));
      if (spec.kind === 'near') expect(back).toEqual({ ...spec, radiusM: 805 });
      else expect(back).toEqual(spec);
    }
    expect(filterToParam(WOODSIDE)).toBe('zone:cities:' + WOODSIDE.id);
    for (const bad of [null, '', 'zone', 'zone:cities', 'zone:cities:x', 'near:1:0', 'other:a:b']) {
      expect(filterFromParam(bad), String(bad)).toBeNull();
    }
  });

  it("a distance from the address is matched to the layer's own", async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    const spec = filterFromParam(filterToParam({ kind: 'near', id: 453, radiusM: 804.672 }))!;
    expect(set(h, spec)).toMatchObject({ kind: 'filter', action: 'set' });
    expect(filterStateText(h.ctx.session.filterState()!)).toMatch(
      /^Filter: within 0\.5 miles of Well 453, /,
    );
  });
});

describe('find by name', () => {
  it('ranks a whole name first, then a whole word, then a start, then anywhere', () => {
    expect(matchRank('Well 453', 'well 453')).toBe(0);
    expect(matchRank('Well 453', '453')).toBe(1);
    expect(matchRank('Well 4530', '453')).toBe(3);
    expect(matchRank('Well 1453', '453')).toBe(4);
    expect(matchRank('Belmont Library', 'bel')).toBe(2);
    expect(matchRank('East Palo Alto Library', 'palo')).toBe(1);
    expect(matchRank('Belmont Library', 'xyz')).toBeNull();
    expect(matchRank('Belmont Library', '   ')).toBeNull();
  });

  it('finds a well by its number in a few keys, and jumps there with focus.jumpTo', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 1251 });
    h.manager.enter(createReadingOrderMode());
    h.ctx.registry.clearLog();
    // Slash moves to the field.
    h.press('/');
    expect(h.lastSaid()).toMatch(/^Find by name\. 5673 wells to search\./);
    for (const typed of ['4', '45', '453']) {
      h.find.key();
      h.find.setQuery(typed);
    }
    // The whole number comes before the longer numbers that hold it.
    expect(h.find.results[0]).toEqual({ id: 453, label: 'Well 453' });
    expect(h.find.active).toBe(0);
    expect(h.find.total).toBeGreaterThan(1);
    h.find.key();
    const result = h.find.choose();
    expect(result).toMatchObject({ kind: 'moved', command: 'focus.jumpTo', to: { id: 453 } });
    expect(h.ctx.session.focusId).toBe(453);
    expect(h.lastSaid()).toMatch(/^Well 453, in Woodside\./);
    expect(h.ctx.registry.log.at(-1)).toMatchObject({
      command: 'focus.jumpTo',
      source: { input: 'find', presses: 4 },
    });
    // Slash, three digits and Enter: five presses.
    expect(h.ctx.registry.inputCount()).toBe(5);
    // The field is empty again.
    expect(h.find.query).toBe('');
    expect(h.find.keys).toBe(0);
  });

  it('arrow keys pick among the results, and nothing is chosen where nothing matches', async () => {
    h = await makeHarness({}, { scenario: 'starter' });
    h.manager.enter(createListMode());
    h.find.setQuery('branch');
    expect(h.find.results.length).toBeGreaterThan(2);
    for (const r of h.find.results) expect(r.label.toLowerCase()).toContain('branch');
    h.find.move(1);
    h.find.move(1);
    expect(h.find.active).toBe(2);
    h.find.move(-1);
    const picked = h.find.results[1]!;
    h.find.choose();
    expect(h.ctx.session.focusId).toBe(picked.id);
    expect(h.list.current).toBe(picked.id);
    h.find.setQuery('no such place');
    expect(h.find.results).toEqual([]);
    expect(h.find.active).toBe(-1);
    expect(h.find.choose()).toBeNull();
  });

  it('with a filter on, finds only the places that pass it', async () => {
    h = await makeHarness({}, { scenario: 'wells', start: 453 });
    h.manager.enter(createListMode());
    h.find.setQuery('12');
    const all = h.find.total;
    set(h, WOODSIDE);
    expect(h.find.searchable).toBe(108);
    h.find.setQuery('12');
    expect(h.find.total).toBeLessThan(all);
    for (const r of h.find.results) expect(h.ctx.session.passes(r.id)).toBe(true);
  });

  it('works in every mode that has a place in focus; the focus region has none', async () => {
    for (const [id, make] of MODES) {
      h = await makeHarness({}, { scenario: 'starter' });
      const mode = make();
      expect(mode.commands, id).toContain('focus.jumpTo');
      h.manager.enter(mode);
      h.find.setQuery('belmont');
      h.find.choose();
      expect(h.ctx.session.focusFacts()?.label, id).toBe('Belmont Library');
      expect(h.lastSaid(), id).toContain('Belmont Library');
      h.dispose();
      h = null;
    }
    expect(createFocusRegionMode().commands).not.toContain('focus.jumpTo');
  });
});
