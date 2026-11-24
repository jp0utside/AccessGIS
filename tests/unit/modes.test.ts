// The three modes: their commands, bindings for both input profiles, and teardown.

import { afterEach, describe, expect, it } from 'vitest';
import type { BBox } from '../../src/data/types';
import { createDirectionMode } from '../../src/modes/direction';
import {
  REGION_MAX_WIDTH_M,
  REGION_START_WIDTH_M,
  createFocusRegionMode,
  regionBBox,
  shiftCenter,
} from '../../src/modes/focus-region';
import { regionQueryUrl, type RegionQuery } from '../../src/modes/focus-region/live-query';
import { ModeManager } from '../../src/modes/manager';
import { createSegmentationMode } from '../../src/modes/segmentation';
import { expectCleanTeardown, loadStarter, makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => h?.dispose());

const focusLabel = (): string | null => h.ctx.session.focusFacts()?.label ?? null;
const lastResult = () => h.ctx.registry.log[h.ctx.registry.log.length - 1]!.result;

describe('segmentation', () => {
  it('starts on the first cell and announces the layer', async () => {
    h = await makeHarness();
    h.manager.enter(createSegmentationMode());
    expect(h.lastSaid()).toBe(
      'Segmentation. 34 libraries in 10 cells. Cell 1 of 10: Half Moon Bay. 1 library.',
    );
    expect(h.ctx.session.focusId).toBeNull();
    expect(h.surface.last('outline')![0]).toEqual(h.ctx.session.layer.order.cells[0]!.bbox);
    expect(h.surface.last('fit')![0]).toEqual([h.ctx.session.layer.order.cells[0]!.viewBbox]);
  });

  it('cell.next and cell.prev move between non-empty cells and wrap', async () => {
    h = await makeHarness();
    h.manager.enter(createSegmentationMode());
    const cells = h.ctx.session.layer.order.cells;
    expect(h.ctx.registry.run('cell.next')).toMatchObject({
      kind: 'cell',
      wrapped: false,
      cell: { index: 2, total: cells.length, id: cells[1]!.id },
    });
    h.ctx.registry.run('cell.prev');
    expect(h.ctx.registry.run('cell.prev')).toMatchObject({
      kind: 'cell',
      wrapped: true,
      cell: { index: cells.length },
    });
    expect(h.lastSaid()).toMatch(/^Back to the last cell\. Cell 10 of 10: /);
  });

  it('cell.enter lists the cell, focus.next stays inside it, cell.exit returns', async () => {
    h = await makeHarness();
    h.manager.enter(createSegmentationMode());
    const { registry, session } = h.ctx;
    expect(registry.run('cell.exit')).toMatchObject({ kind: 'blocked', reason: 'not-in-cell' });
    registry.run('cell.next');
    registry.run('cell.next');
    const cell = session.layer.order.cells[2]!;
    const entered = registry.run('cell.enter');
    expect(entered).toMatchObject({ kind: 'cellEntered', cell: { count: cell.featureIds.length } });
    expect(session.focusId).toBe(cell.featureIds[0]);
    expect(session.scope).toEqual(cell.featureIds);
    expect(registry.run('cell.enter')).toMatchObject({
      kind: 'blocked',
      reason: 'already-in-cell',
    });
    for (let i = 0; i < cell.featureIds.length; i++) {
      registry.run('focus.next');
      expect(cell.featureIds).toContain(session.focusId);
    }
    expect(lastResult()).toMatchObject({ kind: 'moved', wrapped: true });
    expect(registry.run('cell.exit')).toMatchObject({ kind: 'cellExited', cell: { index: 3 } });
    expect(session.scope).toBeNull();
    expect(session.focusId).toBeNull();
  });

  it('keyboard: reaches Belmont Library with arrows and Enter', async () => {
    h = await makeHarness({ profile: 'keyboard' });
    h.manager.enter(createSegmentationMode());
    let inputs = 0;
    const press = (k: string) => {
      inputs++;
      h.press(k);
    };
    const cells = h.ctx.session.layer.order.cells;
    const target = [...h.ctx.session.layer.features.values()].find(
      (f) => f.label === 'Belmont Library',
    )!.id;
    const cellAt = cells.findIndex((c) => c.featureIds.includes(target));
    for (let i = 0; i < cellAt; i++) press('ArrowRight');
    press('Enter');
    for (let i = 0; i < cells[cellAt]!.featureIds.indexOf(target); i++) press('ArrowDown');
    expect(focusLabel()).toBe('Belmont Library');
    expect(h.ctx.registry.inputCount()).toBe(inputs);
    expect(h.lastSaid()).toContain('Belmont Library, in Belmont.');
    // Enter inside a cell describes; Backspace goes back to cells.
    h.press('Enter');
    expect(h.lastSaid()).toBe('Belmont Library, in Belmont. 1110 Alameda de las Pulgas. Belmont.');
    h.press('Backspace');
    expect(lastResult().kind).toBe('cellExited');
  });

  it('two switches: Space moves, Enter goes in and comes back out', async () => {
    h = await makeHarness({ profile: 'switch2', verbosity: 'brief' });
    h.manager.enter(createSegmentationMode());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'cell', command: 'cell.next' });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellEntered' });
    // Names-only style.
    expect(h.lastSaid()).toBe(focusLabel());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellExited' });
    // Arrow keys do nothing in the switch profile.
    const before = h.ctx.registry.log.length;
    expect(h.press('ArrowRight').defaultPrevented).toBe(false);
    expect(h.ctx.registry.log.length).toBe(before);
  });

  it('changing layer starts again at that layer’s first cell', async () => {
    h = await makeHarness();
    h.manager.enter(createSegmentationMode());
    h.ctx.registry.run('cell.next');
    h.ctx.registry.run('cell.enter');
    h.press('l');
    expect(h.ctx.session.layerId).toBe('caltrain-stations');
    expect(h.ctx.session.scope).toBeNull();
    expect(h.lastSaid()).toMatch(
      /^Caltrain Railway Stations\. 33 Caltrain stations\. Cell 1 of 9: /,
    );
    expect(h.ctx.registry.run('cell.next')).toMatchObject({ cell: { index: 2, total: 9 } });
  });

  it('removes everything on exit', async () => {
    await expectCleanTeardown(createSegmentationMode);
    h = await makeHarness();
  });
});

describe('direction', () => {
  it('starts at the first feature and names the open directions', async () => {
    h = await makeHarness();
    h.manager.enter(createDirectionMode());
    const first = h.ctx.session.layer.order.order[0]!;
    expect(h.ctx.session.focusId).toBe(first);
    expect(h.lastSaid()).toMatch(
      /^Direction\. You are at Half Moon Bay Library\. Neighbors to the /,
    );
    expect(h.surface.last('highlight')![0]).toMatchObject({ id: first });
  });

  it('keyboard: arrows and corner keys call focus.neighbor', async () => {
    h = await makeHarness();
    h.manager.enter(createDirectionMode());
    const { registry } = h.ctx;
    const belmont = [...h.ctx.session.layer.features.values()].find(
      (f) => f.label === 'Belmont Library',
    )!.id;
    registry.run('focus.jumpTo', { id: belmont });
    h.press('ArrowRight');
    expect(lastResult()).toMatchObject({
      kind: 'moved',
      command: 'focus.neighbor',
      direction: 'E',
    });
    expect(focusLabel()).toBe('San Carlos Library');
    expect(h.lastSaid()).toBe('East, 1.7 miles: San Carlos Library, in San Carlos.');
    registry.run('focus.jumpTo', { id: belmont });
    h.press('PageUp');
    expect(lastResult()).toMatchObject({ direction: 'NE' });
    expect(focusLabel()).toBe('Redwood Shores Branch');
    registry.run('focus.jumpTo', { id: belmont });
    h.press('7');
    expect(lastResult()).toMatchObject({ direction: 'NW' });
    registry.run('focus.jumpTo', { id: belmont });
    h.press('ArrowLeft');
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'no-neighbor', direction: 'W' });
    expect(h.lastSaid()).toBe('Nothing to the west.');
    h.press('b');
    expect(lastResult()).toMatchObject({ kind: 'moved', via: 'back' });
  });

  it('neighbor.cycle scans only directions that have a neighbor; neighbor.go moves', async () => {
    h = await makeHarness();
    h.manager.enter(createDirectionMode());
    const { registry, session } = h.ctx;
    expect(registry.run('neighbor.go')).toMatchObject({ kind: 'blocked', reason: 'no-candidate' });
    const sectors = session.layer.neighbors.features[String(session.focusId)]!.sectors;
    const open = Object.keys(sectors);
    const seen: string[] = [];
    for (let i = 0; i < open.length; i++) {
      const r = registry.run('neighbor.cycle');
      if (r.kind !== 'candidate') throw new Error('expected a candidate');
      seen.push(r.direction);
      expect(r.total).toBe(open.length);
      expect(r.target.id).toBe(sectors[r.direction]!.id);
      expect(h.surface.last('candidate')![0]).toMatchObject({ id: r.target.id });
    }
    expect([...seen].sort()).toEqual([...open].sort());
    // The scan wraps to the first direction again.
    const again = registry.run('neighbor.cycle');
    expect(again).toMatchObject({ kind: 'candidate', direction: seen[0], index: 1 });
    const from = session.focusId;
    const went = registry.run('neighbor.go');
    expect(went).toMatchObject({ kind: 'moved', via: 'neighbor', direction: seen[0] });
    expect(session.focusId).toBe(sectors[seen[0] as keyof typeof sectors]!.id);
    expect(session.focusId).not.toBe(from);
    // The choice is cleared after a move.
    expect(registry.run('neighbor.go')).toMatchObject({ kind: 'blocked', reason: 'no-candidate' });
  });

  it('two switches: Space scans, Enter goes; styles differ by verbosity', async () => {
    h = await makeHarness({ profile: 'switch2', verbosity: 'standard' });
    h.manager.enter(createDirectionMode());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', command: 'neighbor.cycle' });
    expect(h.lastSaid()).toMatch(/^[A-Z][a-z]+, [\d.]+ miles: .+\. Choice 1 of \d\.$/);
    h.ctx.settings.set({ verbosity: 'brief' });
    h.press(' ');
    const r = lastResult();
    if (r.kind !== 'candidate') throw new Error('expected a candidate');
    expect(h.lastSaid()).toBe(r.target.label);
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'neighbor.go' });
    expect(h.lastSaid()).toBe(focusLabel());
  });

  it('on polygons every bordering feature can be scanned', async () => {
    h = await makeHarness();
    h.manager.enter(createDirectionMode());
    const { registry, session } = h.ctx;
    registry.run('layer.select', { layerId: 'cities' });
    const belmont = [...session.layer.features.values()].find((f) => f.label === 'Belmont')!.id;
    registry.run('focus.jumpTo', { id: belmont });
    const borders = session.layer.neighbors.features[String(belmont)]!.borders!;
    const offered = new Set<number>();
    for (let i = 0; i < borders.length; i++) {
      const r = registry.run('neighbor.cycle');
      if (r.kind !== 'candidate') throw new Error('expected a candidate');
      offered.add(r.target.id);
    }
    expect([...offered].sort()).toEqual(borders.map((b) => b.id).sort());
  });

  it('every library can be reached from the first one by direction moves', async () => {
    const scenario = await loadStarter();
    const layer = scenario.layers.get('libraries')!;
    const seen = new Set<number>([layer.order.order[0]!]);
    const queue = [...seen];
    while (queue.length) {
      const id = queue.pop()!;
      for (const link of Object.values(layer.neighbors.features[String(id)]!.sectors)) {
        if (!seen.has(link.id)) {
          seen.add(link.id);
          queue.push(link.id);
        }
      }
    }
    expect(seen.size).toBe(layer.features.size);
    h = await makeHarness();
  });

  it('removes everything on exit', async () => {
    await expectCleanTeardown(createDirectionMode);
    h = await makeHarness();
  });
});

describe('focus-region', () => {
  /** A stand-in for the county service: answers from the snapshot, with a small record limit. */
  const fakeService = (calls: BBox[] = [], limit = 1000): RegionQuery => {
    return async (_url, oidField, bbox) => {
      calls.push(bbox);
      const scenario = await loadStarter();
      const inside = [...scenario.layers.get('libraries')!.features.values()].filter(
        (f) =>
          f.point[0] >= bbox[0] &&
          f.point[0] <= bbox[2] &&
          f.point[1] >= bbox[1] &&
          f.point[1] <= bbox[3],
      );
      return {
        features: inside.slice(0, limit).map((f) => ({
          id: f.id,
          attributes: { ...f.properties, [oidField]: f.id },
        })),
        exceededLimit: inside.length > limit,
      };
    };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('starts with a square region in the middle of the layer', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    const center = h.ctx.session.layer.order.center;
    expect(h.surface.last('region')![0]).toEqual(regionBBox(center, REGION_START_WIDTH_M));
    expect(h.lastSaid()).toBe(
      'Focus region. A square region 2.5 miles wide, in the middle of the map. Arrow keys move it. Enter lists the libraries inside.',
    );
  });

  it('region.move shifts by half a width and stops at the edge of the map', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    const { registry, session } = h.ctx;
    const center = session.layer.order.center;
    const moved = registry.run('region.move', { direction: 'N' });
    expect(moved).toMatchObject({ kind: 'region', action: 'moved', direction: 'N', movedM: 2000 });
    if (moved.kind !== 'region') throw new Error('expected a region');
    expect(moved.bbox).toEqual(regionBBox(shiftCenter(center, 'N', 2000), REGION_START_WIDTH_M));
    expect(h.lastSaid()).toBe('North 1.2 miles.');
    let result = moved as ReturnType<typeof registry.run>;
    for (let i = 0; i < 200 && result.kind === 'region'; i++) {
      result = registry.run('region.move', { direction: 'N' });
    }
    expect(result).toMatchObject({ kind: 'blocked', reason: 'edge' });
    expect(h.lastSaid()).toBe('Edge of the map.');
  });

  it('region.resize doubles and halves within limits', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    const { registry } = h.ctx;
    expect(registry.run('region.resize', { delta: 1 })).toMatchObject({ widthM: 8000 });
    expect(registry.run('region.resize', { delta: -1 })).toMatchObject({ widthM: 4000 });
    let result = registry.run('region.resize', { delta: 1 });
    while (result.kind === 'region') result = registry.run('region.resize', { delta: 1 });
    expect(result).toMatchObject({ kind: 'blocked', reason: 'max-size' });
    result = registry.run('region.resize', { delta: -1 });
    while (result.kind === 'region') result = registry.run('region.resize', { delta: -1 });
    expect(result).toMatchObject({ kind: 'blocked', reason: 'min-size' });
    expect(REGION_MAX_WIDTH_M).toBeGreaterThan(REGION_START_WIDTH_M);
  });

  it('region.open queries the region, lists what is inside and lets focus.next step through', async () => {
    h = await makeHarness();
    const calls: BBox[] = [];
    h.manager.enter(createFocusRegionMode({ query: fakeService(calls) }));
    const { registry, session } = h.ctx;
    registry.run('region.resize', { delta: 1 });
    registry.run('region.resize', { delta: 1 });
    expect(registry.run('region.open')).toMatchObject({ kind: 'pending' });
    expect(h.lastSaid()).toBe('Searching.');
    await settle();
    const listed = lastResult();
    if (listed.kind !== 'regionListed') throw new Error('expected a list');
    expect(calls).toEqual([regionBBox(session.layer.order.center, 16000)]);
    expect(listed.count).toBeGreaterThan(1);
    expect(listed.exceededLimit).toBe(false);
    expect(h.lastSaid()).toMatch(new RegExp('^' + listed.count + ' libraries: '));
    expect(session.scope).toEqual(listed.features.map((f) => f.id));
    registry.run('focus.next');
    expect(session.focusId).toBe(listed.features[0]!.id);
    // Moving the region drops the old list.
    registry.run('region.move', { direction: 'S' });
    expect(session.scope).toEqual([]);
    expect(registry.run('focus.next')).toMatchObject({ kind: 'blocked', reason: 'empty' });
    expect(h.lastSaid()).toBe('No results yet. List what is inside first.');
  });

  it('says so when nothing is inside, when the service hits its limit, and when it fails', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService([], 2) }));
    const { registry } = h.ctx;
    registry.run('region.resize', { delta: -1 });
    registry.run('region.resize', { delta: -1 });
    registry.run('region.open');
    await settle();
    expect(h.lastSaid()).toBe('No libraries here.');
    for (let i = 0; i < 5; i++) registry.run('region.resize', { delta: 1 });
    registry.run('region.open');
    await settle();
    expect(lastResult()).toMatchObject({ kind: 'regionListed', count: 2, exceededLimit: true });
    expect(h.lastSaid()).toMatch(/The service stopped at its record limit\. There are more\.$/);
    h.manager.exit();
    h.manager.enter(
      createFocusRegionMode({
        query: () => Promise.reject(new Error('offline')),
      }),
    );
    registry.run('region.open');
    await settle();
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'query-failed' });
  });

  it('drops a late answer after the region moved or the mode exited', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    const { registry } = h.ctx;
    registry.run('region.open');
    registry.run('region.move', { direction: 'E' });
    await settle();
    expect(lastResult().kind).toBe('region');
    registry.run('region.open');
    h.manager.exit();
    const logged = registry.log.length;
    await settle();
    expect(registry.log.length).toBe(logged);
    expect(h.ctx.session.scope).toBeNull();
  });

  it('keyboard bindings: arrows, plus, minus, Enter, Page Down', async () => {
    h = await makeHarness();
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    h.press('ArrowLeft');
    expect(lastResult()).toMatchObject({ kind: 'region', direction: 'W' });
    h.press('+', { shiftKey: true });
    expect(lastResult()).toMatchObject({ kind: 'region', action: 'resized', widthM: 8000 });
    h.press('-');
    expect(lastResult()).toMatchObject({ widthM: 4000 });
    h.press('+');
    h.press('+');
    h.press('Enter');
    await settle();
    expect(lastResult().kind).toBe('regionListed');
    h.press('PageDown');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
  });

  it('two switches: Space scans the actions, Enter does the one just heard', async () => {
    h = await makeHarness({ profile: 'switch2' });
    h.manager.enter(createFocusRegionMode({ query: fakeService() }));
    expect(h.lastSaid()).toMatch(/Switch 1 steps through the actions\. Switch 2 does one\.$/);
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'no-candidate' });
    h.press(' ');
    expect(h.lastSaid()).toBe('Move north. 1 of 7.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'region', direction: 'N' });
    // One log entry per switch press, even though the action is a different command.
    expect(h.ctx.registry.inputCount()).toBe(3);
    for (let i = 0; i < 4; i++) h.press(' ');
    expect(h.lastSaid()).toBe('Bigger. 5 of 7.');
    h.press('Enter');
    h.press('Enter');
    h.press(' ');
    h.press(' ');
    expect(h.lastSaid()).toBe('List what is inside. 7 of 7.');
    h.press('Enter');
    await settle();
    expect(lastResult().kind).toBe('regionListed');
    // With results, the scan offers one more action.
    h.press(' ');
    expect(h.lastSaid()).toBe('Next result. 8 of 8.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
  });

  it('builds the live query URL for the county service', () => {
    const url = new URL(
      regionQueryUrl('https://example.test/FeatureServer/0', [-122.3, 37.5, -122.2, 37.6]),
    );
    expect(url.pathname).toBe('/FeatureServer/0/query');
    expect(url.searchParams.get('geometry')).toBe('-122.3,37.5,-122.2,37.6');
    expect(url.searchParams.get('geometryType')).toBe('esriGeometryEnvelope');
    expect(url.searchParams.get('inSR')).toBe('4326');
    expect(url.searchParams.get('f')).toBe('json');
  });

  it('removes everything on exit', async () => {
    await expectCleanTeardown(() => createFocusRegionMode({ query: fakeService() }));
    h = await makeHarness();
  });
});

describe('mode manager', () => {
  it('Escape leaves any mode, in both profiles, and tells the host page', async () => {
    for (const profile of ['keyboard', 'switch2'] as const) {
      h = await makeHarness({ profile });
      for (const make of [
        createSegmentationMode,
        createDirectionMode,
        () => createFocusRegionMode(),
      ]) {
        const mode = make();
        h.manager.enter(mode);
        expect(h.manager.current).toBe(mode);
        const event = h.press('Escape');
        expect(event.defaultPrevented).toBe(true);
        expect(h.manager.current).toBeNull();
        expect(h.left[h.left.length - 1]).toBe(mode);
      }
      h.dispose();
    }
    h = await makeHarness();
  });

  it('entering a second mode exits the first and starts a fresh log', async () => {
    h = await makeHarness();
    const manager: ModeManager = h.manager;
    manager.enter(createSegmentationMode());
    h.press('ArrowRight');
    expect(h.ctx.registry.has('cell.next')).toBe(true);
    manager.enter(createDirectionMode());
    expect(h.ctx.registry.has('cell.next')).toBe(false);
    expect(h.ctx.registry.has('neighbor.cycle')).toBe(true);
    expect(h.ctx.registry.log.length).toBe(0);
  });
});
