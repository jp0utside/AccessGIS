// The wells scenario: a layer of 5,673 points, over the service's limit of 2,000 features a
// request (docs/DESIGN.md section 12.7). What the focus region says at the limit, and whether
// the other modes still work at this size.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult } from '../../src/commands/types';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode } from '../../src/modes/focus-region';
import {
  liveRegionQuery,
  liveRegionQueryFor,
  regionQueryUrl,
} from '../../src/modes/focus-region/live-query';
import { createListMode } from '../../src/modes/list';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { compactResult } from '../../src/session/recorder';
import { snapshotQuery } from '../benchmark/solve';
import { makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => {
  h?.dispose();
  vi.unstubAllGlobals();
});

const lastResult = () => h.ctx.registry.log.at(-1)!.result;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const wellsHarness = (settings = {}, options = {}) =>
  makeHarness(settings, { scenario: 'wells', ...options });

describe('focus region at the record limit', () => {
  it('says how many the region holds, how many are missing, and what to do', async () => {
    h = await wellsHarness();
    const wells = [...h.ctx.session.layer.features.values()];
    h.manager.enter(createFocusRegionMode({ query: snapshotQuery(wells, 2000) }));
    expect(h.lastSaid()).toMatch(/^Focus region\. A square region 2\.5 miles wide/);
    // Grow the region until it covers the county.
    for (let i = 0; i < 4; i++) h.ctx.registry.run('region.resize', { delta: 1 });
    h.ctx.registry.run('region.open');
    expect(h.lastSaid()).toBe('Searching.');
    await settle();
    const cut = lastResult() as Extract<CommandResult, { kind: 'regionListed' }>;
    expect(cut).toMatchObject({ kind: 'regionListed', count: 2000, exceededLimit: true });
    // The region is 40 miles wide: it holds most of the 5,673 wells, far more than 2,000.
    const total = cut.total!;
    expect(total).toBeGreaterThan(5000);
    const n = (value: number): string => value.toLocaleString('en-US');
    expect(h.lastSaid()).toBe(
      'This region holds ' +
        n(total) +
        ' wells, but the service lists only 2,000 at a time. ' +
        n(total - 2000) +
        ' are missing from this list. Make the region smaller to reach them all. The first ' +
        '2,000: ' +
        cut.names.slice(0, 5).join(', ') +
        ' and 1,995 more.',
    );
    expect(h.lastSaid()).toMatch(/The first 2,000: Well \d+, Well \d+, /);
    // Only the wells that were listed can be stepped through.
    expect(h.ctx.session.scope).toHaveLength(2000);
    h.press('PageDown');
    expect(h.lastSaid()).toMatch(/^Well \d+.*\. 1 of 2000\.$/);
    // A smaller region is under the limit and is listed in full.
    for (let i = 0; i < 4; i++) h.ctx.registry.run('region.resize', { delta: -1 });
    h.ctx.registry.run('region.open');
    await settle();
    const listed = lastResult() as Extract<CommandResult, { kind: 'regionListed' }>;
    expect(listed.exceededLimit).toBe(false);
    expect(listed.count).toBeLessThan(2000);
    expect(h.lastSaid()).not.toContain('missing');
  });

  it('when the total is not known, it still says the list is short', async () => {
    h = await wellsHarness();
    const wells = [...h.ctx.session.layer.features.values()];
    const cut = snapshotQuery(wells, 2000);
    h.manager.enter(
      createFocusRegionMode({
        query: async (...args) => ({ ...(await cut(...args)), total: null }),
      }),
    );
    for (let i = 0; i < 4; i++) h.ctx.registry.run('region.resize', { delta: 1 });
    h.ctx.registry.run('region.open');
    await settle();
    await settle();
    expect(h.lastSaid()).toMatch(
      /^This region holds more than 2,000 wells, and the service lists only 2,000 at a time\. Some are missing from this list\. Make the region smaller to reach them all\. The first 2,000: /,
    );
  });

  it('the live query asks for the total when the list was cut, and only for the fields kept', async () => {
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      const body = url.searchParams.has('returnCountOnly')
        ? { count: 5104 }
        : {
            features: [{ attributes: { OBJECTID: 7, Type: 'Domestic' } }],
            exceededTransferLimit: true,
          };
      return { ok: true, json: async () => body } as Response;
    });
    const query = liveRegionQueryFor(['OBJECTID', 'Diameter', 'DTW', 'TD', 'Type']);
    const answer = await query(
      'https://example.test/Wells/FeatureServer/0',
      'OBJECTID',
      [-123, 37, -122, 38],
    );
    expect(answer).toEqual({
      features: [{ id: 7, attributes: { OBJECTID: 7, Type: 'Domestic' } }],
      exceededLimit: true,
      total: 5104,
    });
    expect(requests).toHaveLength(2);
    // The parcel number and the other fields left out of the snapshot are never asked for.
    expect(requests[0]!.searchParams.get('outFields')).toBe('OBJECTID,Diameter,DTW,TD,Type');
    expect(requests[1]!.searchParams.get('returnCountOnly')).toBe('true');
    expect(requests[1]!.searchParams.get('geometry')).toBe('-123,37,-122,38');
    expect(requests[1]!.searchParams.has('outFields')).toBe(false);
    // A layer with nothing left out is asked for everything, in one request when not cut.
    requests.length = 0;
    vi.stubGlobal('fetch', async (input: string) => {
      requests.push(new URL(input));
      return { ok: true, json: async () => ({ features: [] }) } as Response;
    });
    expect(
      await liveRegionQuery('https://example.test/L/FeatureServer/0', 'OBJECTID', [0, 0, 1, 1]),
    ).toEqual({
      features: [],
      exceededLimit: false,
      total: null,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.searchParams.get('outFields')).toBe('*');
    expect(regionQueryUrl('u', [0, 0, 1, 1], { countOnly: true })).toContain(
      'returnCountOnly=true',
    );
  });

  it('a failed count does not fail the search', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      if (new URL(input).searchParams.has('returnCountOnly')) throw new Error('offline');
      return {
        ok: true,
        json: async () => ({ features: [], exceededTransferLimit: true }),
      } as Response;
    });
    expect(
      await liveRegionQuery('https://example.test/L/FeatureServer/0', 'OBJECTID', [0, 0, 1, 1]),
    ).toEqual({
      features: [],
      exceededLimit: true,
      total: null,
    });
  });

  it('the wells mode asks the live service only for the kept fields', async () => {
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      requests.push(new URL(input));
      return { ok: true, json: async () => ({ features: [] }) } as Response;
    });
    h = await wellsHarness();
    h.manager.enter(createFocusRegionMode());
    h.ctx.registry.run('region.open');
    await settle();
    expect(requests[0]!.pathname).toContain('/Wells/FeatureServer/0/query');
    expect(requests[0]!.searchParams.get('outFields')).toBe('OBJECTID,Diameter,DTW,TD,Type');
    expect(h.lastSaid()).toBe('No wells here.');
  });

  it('a recording keeps a long region list as counts and its first names', async () => {
    const names = Array.from({ length: 2000 }, (_x, i) => 'Well ' + (i + 1));
    const compact = compactResult({
      kind: 'regionListed',
      command: 'region.open',
      count: 2000,
      exceededLimit: true,
      total: 5673,
      noun: { one: 'well', many: 'wells' },
      features: [],
      names,
    }) as { names: string[]; namesOmitted: number; featureCount: number; total: number };
    expect(compact.names).toHaveLength(20);
    expect(compact).toMatchObject({ namesOmitted: 1980, featureCount: 0, total: 5673 });
    expect(JSON.stringify(compact).length).toBeLessThan(600);
  });
});

describe('the other modes at 5,673 features', () => {
  it('reading order: 86 cells, and stepping carries on from cell to cell', async () => {
    h = await wellsHarness();
    const started = performance.now();
    h.manager.enter(createReadingOrderMode());
    expect(performance.now() - started).toBeLessThan(1000);
    expect(h.lastSaid()).toMatch(
      /^Reading order\. 5673 wells in 86 cells, read left to right, then top to bottom\. Cell 1 of 86: /,
    );
    h.press('Enter');
    expect(h.lastSaid()).toMatch(/^In the cell\. Well \d+/);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) h.press('ArrowRight');
    // 200 steps in well under a second: nothing is searched at run time.
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(h.lastSaid()).toMatch(/201 of 5673\.$/);
  });

  it('arrow picker: every well has arrows, and wells at one spot are a group of their own', async () => {
    h = await wellsHarness({ profile: 'switch2' });
    const neighbors = h.ctx.session.layer.neighbors;
    expect(neighbors.sectorsOmitted).toBe(true);
    for (const entry of Object.values(neighbors.features)) {
      expect(entry.adjacent.length).toBeGreaterThan(0);
    }
    // The well with the most arrows stands for a spot that 27 other wells share.
    const [busiest] = Object.entries(neighbors.features).sort(
      (a, b) => b[1].adjacent.length - a[1].adjacent.length,
    );
    const here = busiest![1].adjacent.filter((l) => l.distanceM < 1);
    expect(busiest![1].adjacent.length).toBe(33);
    expect(here.length).toBe(27);
    h.ctx.start = Number(busiest![0]);
    h.manager.enter(createArrowPickerMode());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'arrowGroup', direction: 'here', count: 27 });
    expect(h.lastSaid()).toMatch(/^At the same spot, 27 places\. Direction 1 of \d\.$/);
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'candidate', group: 'here', distanceM: 0 });
    expect(h.lastSaid()).toMatch(
      /^At the same spot: Well \d+, in .+\. Arrow 1 of 27 at the same spot\.$/,
    );
    expect(h.panel.content!.rows[0]).toEqual({ label: 'Where', value: 'At the same spot' });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved' });
    // From a well that shares its spot, the way back is one arrow.
    expect(h.lastSaid()).toMatch(/ 1 arrow\.$/);
  });

  it('list: all 5,673 lines are built once, and a step does not rebuild them', async () => {
    h = await wellsHarness();
    const started = performance.now();
    h.manager.enter(createListMode());
    expect(performance.now() - started).toBeLessThan(2000);
    const content = h.list.content!;
    expect(content.groups.flatMap((g) => g.items)).toHaveLength(5673);
    expect(content.title).toBe('Wells, in reading order');
    // Wells at one spot say so instead of giving a direction.
    const lines = content.groups.flatMap((g) => g.items.map((i) => i.text));
    expect(
      lines.filter((t) => t.endsWith('at the same spot as the previous')).length,
    ).toBeGreaterThan(50);
    expect(
      lines.some((t) => /^Well \d+, \d.* (north|south|east|west)\w* of the previous$/.test(t)),
    ).toBe(true);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) h.press('ArrowDown');
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(h.list.content).toBe(content);
    expect(h.lastSaid()).toMatch(/201 of 5673\.$/);
    h.press('PageDown');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'list.nextGroup' });
  });

  it('a well leads up to its city and district, and a city leads into its wells', async () => {
    h = await wellsHarness({}, { start: 453 });
    h.manager.enter(createReadingOrderMode());
    h.press('u');
    expect(h.lastSaid()).toMatch(/^Woodside, city or community, \d+ of \d+ in District 3\.$/);
    h.press('i');
    expect(h.lastSaid()).toMatch(/^Well \d+, well, 1 of 108 in Woodside\.$/);
    expect(h.ctx.session.scope).toHaveLength(108);
  });
});
