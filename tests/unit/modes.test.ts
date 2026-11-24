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
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { planMove } from '../../src/map/surface';
import { expectCleanTeardown, loadStarter, makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => h?.dispose());

const focusLabel = (): string | null => h.ctx.session.focusFacts()?.label ?? null;
const lastResult = () => h.ctx.registry.log[h.ctx.registry.log.length - 1]!.result;
/** The cell the map last outlined, found by its box. */
const lastCellId = (): string | undefined => {
  const box = h.surface.last('outline')?.[0];
  return h.ctx.session.layer.order.cells.find((c) => c.bbox === box)?.id;
};

describe('reading-order', () => {
  const reading = () => h.ctx.session.layer.order.sequences.reading;
  const cellOf = (id: string) => h.ctx.session.layer.order.cells.find((c) => c.id === id)!;

  it('starts on the top left cell and announces the layer', async () => {
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    const first = cellOf(reading().cells[0]!);
    expect(h.lastSaid()).toBe(
      'Reading order. 34 libraries in 10 cells, read left to right, then top to bottom. ' +
        'Cell 1 of 10: Daly City and Brisbane. 4 libraries.',
    );
    // No other non-empty cell is higher, and none in the same row is farther left.
    for (const c of h.ctx.session.layer.order.cells) {
      expect(c.row < first.row || (c.row === first.row && c.col >= first.col)).toBe(true);
    }
    expect(h.ctx.session.focusId).toBeNull();
    expect(h.surface.last('outline')![0]).toEqual(first.bbox);
    expect(h.surface.last('fit')![0]).toEqual([first.viewBbox]);
  });

  it('cell.next reads the cells in rows, says each drop to a new row, and wraps aloud', async () => {
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    const ids = reading().cells;
    for (let i = 1; i < ids.length; i++) {
      const result = h.ctx.registry.run('cell.next');
      const dropped = cellOf(ids[i]!).row !== cellOf(ids[i - 1]!).row;
      expect(result).toMatchObject({
        kind: 'cell',
        wrapped: false,
        rowChanged: dropped,
        cell: { id: ids[i], index: i + 1, total: ids.length },
      });
      expect(h.lastSaid().startsWith('Next row. ')).toBe(dropped);
      expect(h.lastSaid()).toContain('Cell ' + (i + 1) + ' of ' + ids.length + ': ');
    }
    expect(h.ctx.registry.run('cell.next')).toMatchObject({ wrapped: true, cell: { index: 1 } });
    expect(h.lastSaid()).toMatch(/^End of the layer\. Back to the first cell\. Cell 1 of 10: /);
    expect(h.ctx.registry.run('cell.prev')).toMatchObject({ wrapped: true, cell: { index: 10 } });
    expect(h.lastSaid()).toMatch(/^Start of the layer\. Back to the last cell\. Cell 10 of 10: /);
    h.ctx.registry.run('cell.prev');
    expect(h.lastSaid()).toMatch(/^(Previous row\. )?Cell 9 of 10: /);
  });

  it('feature browsing runs on into the next cell, the view follows, and the layer end wraps', async () => {
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    const { registry, session } = h.ctx;
    const seq = reading();
    expect(registry.run('cell.exit')).toMatchObject({ kind: 'blocked', reason: 'not-in-cell' });
    expect(registry.run('cell.enter')).toMatchObject({ kind: 'cellEntered', cell: { index: 1 } });
    expect(session.focusId).toBe(seq.order[0]);
    // Feature browsing is not scoped to the cell.
    expect(session.scope).toBeNull();
    expect(registry.run('cell.enter')).toMatchObject({
      kind: 'blocked',
      reason: 'already-in-cell',
    });

    const cellAt = (id: number) => session.layer.order.features[String(id)]!.cell;
    const rowAt = (id: number) => seq.rows[cellAt(id)]!.findIndex((row) => row.includes(id));
    let cellChanges = 0;
    for (let i = 1; i < seq.order.length; i++) {
      const before = seq.order[i - 1]!;
      const id = seq.order[i]!;
      const result = registry.run('focus.next');
      expect(result).toMatchObject({ kind: 'moved', via: 'order', wrapped: false });
      expect(session.focusId).toBe(id);
      const said = h.lastSaid();
      if (cellAt(id) !== cellAt(before)) {
        cellChanges++;
        const cell = cellOf(cellAt(id));
        const dropped = cell.row !== cellOf(cellAt(before)).row;
        expect(said.startsWith(dropped ? 'Next row. Cell ' : 'Next cell. Cell ')).toBe(true);
        // The step says where it went: the cell, then the direction and distance.
        expect(said).toMatch(/Cell \d+ of 10: [^.]+\. [A-Z][a-z]+, [\d.]+ (miles?|feet): /);
        // The view follows the focus into the new cell.
        expect(h.surface.last('outline')![0]).toEqual(cell.bbox);
        expect(h.surface.last('fit')).toEqual([
          [cell.viewBbox],
          { from: session.facts(before).point, to: session.facts(id).point },
        ]);
      } else if (rowAt(id) !== rowAt(before)) {
        expect(said).toMatch(/^Next row\. [A-Z][a-z]+, [\d.]+ (miles?|feet): /);
      } else {
        expect(said.startsWith(session.facts(id).label)).toBe(true);
      }
    }
    expect(cellChanges).toBe(seq.cells.length - 1);
    // The end of the layer is said, and the next step is the first feature again.
    const wrapped = registry.run('focus.next');
    expect(wrapped).toMatchObject({ kind: 'moved', wrapped: true });
    expect(session.focusId).toBe(seq.order[0]);
    expect(h.lastSaid()).toMatch(/^End of the layer\. Back to the start\. Cell 1 of 10: /);
    registry.run('focus.prev');
    expect(session.focusId).toBe(seq.order[seq.order.length - 1]);
    expect(h.lastSaid()).toMatch(/^Start of the layer\. Back to the end\. Cell 10 of 10: /);
    // cell.exit goes back to the cells, at the cell the focus had reached.
    expect(registry.run('cell.exit')).toMatchObject({ kind: 'cellExited', cell: { index: 10 } });
    expect(session.focusId).toBeNull();
  });

  it('names-only style still says the row drop and the end of the layer', async () => {
    h = await makeHarness({ verbosity: 'brief' });
    h.manager.enter(createReadingOrderMode());
    const { registry, session } = h.ctx;
    const seq = reading();
    registry.run('cell.enter');
    const firstCellRows = seq.rows[seq.cells[0]!]!;
    for (let i = 1; i < firstCellRows[0]!.length; i++) registry.run('focus.next');
    registry.run('focus.next');
    expect(h.lastSaid()).toBe('Next row. ' + session.focusFacts()!.label);
    registry.run('focus.jumpTo', { id: seq.order[seq.order.length - 1] });
    registry.run('focus.next');
    expect(h.lastSaid()).toBe(
      'End of the layer. Back to the start. Cell 1. ' + session.focusFacts()!.label,
    );
  });

  it('keyboard: reaches Belmont Library with arrows and Enter', async () => {
    h = await makeHarness({ profile: 'keyboard' });
    h.manager.enter(createReadingOrderMode());
    let inputs = 0;
    const press = (k: string) => {
      inputs++;
      h.press(k);
    };
    const seq = reading();
    const target = [...h.ctx.session.layer.features.values()].find(
      (f) => f.label === 'Belmont Library',
    )!.id;
    const cell = h.ctx.session.layer.order.features[String(target)]!.cell;
    for (let i = 0; i < seq.cells.indexOf(cell); i++) press('ArrowRight');
    press('Enter');
    for (let i = 0; i < seq.rows[cell]!.flat().indexOf(target); i++) press('ArrowDown');
    expect(focusLabel()).toBe('Belmont Library');
    expect(h.ctx.registry.inputCount()).toBe(inputs);
    expect(h.lastSaid()).toContain('Belmont Library, in Belmont.');
    // Enter on a place describes it; Backspace goes back to the cells.
    h.press('Enter');
    expect(h.lastSaid()).toBe('Belmont Library, in Belmont. 1110 Alameda de las Pulgas. Belmont.');
    h.press('Backspace');
    expect(lastResult()).toMatchObject({ kind: 'cellExited', cell: { id: cell } });
  });

  it('two switches: Space moves, Enter goes in', async () => {
    h = await makeHarness({ profile: 'switch2', verbosity: 'brief' });
    h.manager.enter(createReadingOrderMode());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'cell', command: 'cell.next' });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellEntered' });
    // Names-only style.
    expect(h.lastSaid()).toBe(focusLabel());
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
    // Arrow keys do nothing in the switch profile.
    const before = h.ctx.registry.log.length;
    expect(h.press('ArrowRight').defaultPrevented).toBe(false);
    expect(h.ctx.registry.log.length).toBe(before);
  });

  it('the order setting chooses reading, snake or Hilbert order, and can change mid-way', async () => {
    for (const order of ['reading', 'snake', 'hilbert'] as const) {
      h = await makeHarness({ order });
      h.manager.enter(createReadingOrderMode());
      const seq = h.ctx.session.layer.order.sequences[order];
      expect(h.ctx.session.orderKind).toBe(order);
      const visited: string[] = [(lastCellId() ?? seq.cells[0])!];
      for (let i = 1; i < seq.cells.length; i++) {
        const r = h.ctx.registry.run('cell.next');
        if (r.kind === 'cell') visited.push(r.cell.id);
      }
      expect(visited).toEqual(seq.cells);
      h.ctx.registry.run('cell.next');
      h.ctx.registry.run('cell.enter');
      expect(h.ctx.session.focusId).toBe(seq.order[0]);
      h.ctx.registry.run('focus.next');
      expect(h.ctx.session.focusId).toBe(seq.order[1]);
      h.dispose();
    }
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    expect(h.lastSaid()).toContain('read left to right, then top to bottom');
    h.ctx.registry.run('cell.next');
    h.ctx.registry.run('cell.next');
    const here = reading().cells[2]!;
    h.ctx.settings.set({ order: 'snake' });
    const snake = h.ctx.session.layer.order.sequences.snake;
    // Same cell, new neighbors.
    const next = h.ctx.registry.run('cell.next');
    expect(next).toMatchObject({
      kind: 'cell',
      cell: { id: snake.cells[(snake.cells.indexOf(here) + 1) % snake.cells.length] },
    });
  });

  it('passes the motion settings to the map and follows changes', async () => {
    h = await makeHarness({ motion: false, jumpShare: 0.3 });
    h.manager.enter(createReadingOrderMode());
    expect(h.surface.last('setMotion')).toEqual([{ animate: false, jumpShare: 0.3 }]);
    h.ctx.settings.set({ motion: true });
    expect(h.surface.last('setMotion')).toEqual([{ animate: true, jumpShare: 0.3 }]);
    // The announcement says where the focus went whether or not the view animates.
    h.ctx.registry.run('cell.next');
    expect(h.lastSaid()).toMatch(/Cell 2 of 10: /);
  });

  it('changing layer starts again at that layer’s first cell', async () => {
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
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
    await expectCleanTeardown(createReadingOrderMode);
    h = await makeHarness();
  });
});

describe('movement sensitivity', () => {
  it('a move longer than the set share of the view width travels; motion off always cuts', () => {
    const base = { viewWidthPx: 1000, jumpShare: 0.5, animate: true };
    expect(planMove({ ...base, distancePx: 400 })).toBe('glide');
    expect(planMove({ ...base, distancePx: 501 })).toBe('travel');
    expect(planMove({ ...base, distancePx: 501, jumpShare: 0.8 })).toBe('glide');
    expect(planMove({ ...base, distancePx: null })).toBe('glide');
    expect(planMove({ ...base, distancePx: 5000, animate: false })).toBe('cut');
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
        createReadingOrderMode,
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
    manager.enter(createReadingOrderMode());
    h.press('ArrowRight');
    expect(h.ctx.registry.has('cell.next')).toBe(true);
    manager.enter(createDirectionMode());
    expect(h.ctx.registry.has('cell.next')).toBe(false);
    expect(h.ctx.registry.has('neighbor.cycle')).toBe(true);
    expect(h.ctx.registry.log.length).toBe(0);
  });
});
