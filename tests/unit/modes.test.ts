// The three modes: their commands, bindings for both input profiles, and teardown.

import { afterEach, describe, expect, it } from 'vitest';
import type { BBox } from '../../src/data/types';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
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

  it('the details panel shows the cell, then the place, in text', async () => {
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    expect(h.panel.content).toEqual({
      kicker: 'Cell 1 of 10',
      title: 'Daly City and Brisbane',
      rows: [{ label: 'Libraries', value: '4' }],
    });
    h.ctx.registry.run('cell.enter');
    expect(h.panel.content).toMatchObject({
      kicker: 'Library 1 of 34',
      title: 'Westlake Branch Library',
    });
    expect(h.panel.content!.rows.map((r) => r.value)).toEqual([
      'Daly City',
      'District 5',
      '275 Southgate Avenue',
      'Daly City',
    ]);
    h.ctx.registry.run('focus.next');
    expect(h.panel.content).toMatchObject({ kicker: 'Library 2 of 34' });
    h.ctx.registry.run('cell.exit');
    expect(h.panel.content).toMatchObject({ kicker: 'Cell 1 of 10' });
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

describe('arrow-picker', () => {
  const adjacent = (id: number, layerId = h.ctx.session.layerId) =>
    h.ctx.session.layerOf(layerId).neighbors.features[String(id)]!.adjacent;
  const idOf = (label: string): number =>
    [...h.ctx.session.layer.features.values()].find((f) => f.label === label)!.id;

  it('starts at the first feature, with its information and its arrows', async () => {
    h = await makeHarness();
    h.manager.enter(createArrowPickerMode());
    const first = h.ctx.session.sequence().order[0]!;
    expect(h.ctx.session.focusId).toBe(first);
    expect(h.lastSaid()).toBe(
      'Arrow picker. You are at Westlake Branch Library, in Daly City. 275 Southgate Avenue. ' +
        'Daly City. ' +
        adjacent(first).length +
        ' arrows.',
    );
    // One arrow is drawn to each adjacent feature, none of them on offer yet.
    const drawn = h.surface.last('arrows')![0] as { to: number[]; active: boolean }[];
    expect(drawn.map((a) => a.to)).toEqual(
      adjacent(first).map((l) => h.ctx.session.facts(l.id).point),
    );
    expect(drawn.every((a) => !a.active)).toBe(true);
    expect(h.panel.content).toMatchObject({
      kicker: 'You are at',
      title: 'Westlake Branch Library',
    });
    expect(h.ctx.registry.run('arrow.go')).toMatchObject({
      kind: 'blocked',
      reason: 'no-candidate',
    });
    expect(h.lastSaid()).toBe('No arrow is chosen yet.');
  });

  it('arrow.next and arrow.prev scroll the arrows clockwise from north and preview the target', async () => {
    h = await makeHarness();
    h.manager.enter(createArrowPickerMode());
    const { registry, session } = h.ctx;
    registry.run('focus.jumpTo', { id: idOf('Belmont Library') });
    const links = adjacent(session.focusId!);
    expect(links.map((l) => l.bearingDeg)).toEqual(
      [...links.map((l) => l.bearingDeg)].sort((x, y) => x - y),
    );
    links.forEach((link, i) => {
      const r = registry.run('arrow.next');
      expect(r).toMatchObject({
        kind: 'candidate',
        target: { id: link.id },
        distanceM: link.distanceM,
        bearingDeg: link.bearingDeg,
        index: i + 1,
        total: links.length,
      });
      // The focus does not move while arrows are scrolled.
      expect(focusLabel()).toBe('Belmont Library');
    });
    // The preview is announced, drawn and shown in the panel.
    expect(h.lastSaid()).toMatch(
      /^North, 1\.8 miles: Hillsdale Branch, in San Mateo\. Arrow 5 of 5\.$/,
    );
    expect(h.panel.content).toEqual({
      kicker: 'Arrow 5 of 5 points to',
      title: 'Hillsdale Branch',
      rows: [
        { label: 'Direction', value: 'North' },
        { label: 'Distance', value: '1.8 miles' },
        { label: 'City', value: 'San Mateo' },
        { label: 'District', value: 'District 2' },
      ],
    });
    expect((h.surface.last('candidate')![0] as { label: string }).label).toBe('Hillsdale Branch');
    const drawn = h.surface.last('arrows')![0] as { active: boolean; label: string }[];
    expect(drawn.filter((a) => a.active).map((a) => a.label)).toEqual(['Hillsdale Branch']);
    // Scrolling wraps both ways.
    expect(registry.run('arrow.next')).toMatchObject({ index: 1 });
    expect(registry.run('arrow.prev')).toMatchObject({ index: links.length });
    expect(registry.run('arrow.prev')).toMatchObject({ index: links.length - 1 });
  });

  it('arrow.go lands on the target and gives its full information at once', async () => {
    h = await makeHarness();
    h.manager.enter(createArrowPickerMode());
    const { registry, session } = h.ctx;
    registry.run('focus.jumpTo', { id: idOf('San Carlos Library') });
    for (let i = 0; i < 9; i++) {
      const r = registry.run('arrow.next');
      if (r.kind === 'candidate' && r.target.label === 'Belmont Library') break;
    }
    const went = registry.run('arrow.go');
    expect(went).toMatchObject({
      kind: 'moved',
      via: 'neighbor',
      from: { label: 'San Carlos Library' },
      to: { label: 'Belmont Library' },
      choices: 5,
    });
    expect(went.kind === 'moved' && went.attributes!.map((f) => f.value)).toEqual([
      '1110 Alameda de las Pulgas',
      'Belmont',
      '94002',
      expect.stringContaining('smcl.org'),
    ]);
    // No separate "open details" step: the landing announcement carries the information.
    expect(h.lastSaid()).toBe(
      'Belmont Library, in Belmont. 1110 Alameda de las Pulgas. Belmont. 5 arrows.',
    );
    expect(h.panel.content).toMatchObject({ kicker: 'You are at', title: 'Belmont Library' });
    expect(h.panel.content!.rows.map((r) => r.label)).toEqual([
      'City',
      'District',
      '',
      '',
      'Zip',
      'Website',
      'Arrows',
    ]);
    expect(session.focusId).toBe(idOf('Belmont Library'));
    expect(h.surface.last('candidate')).toEqual([null]);
    expect((h.surface.last('highlight')![0] as { label: string }).label).toBe('Belmont Library');
    // The arrow on offer is forgotten after a move.
    expect(registry.run('arrow.go')).toMatchObject({ kind: 'blocked', reason: 'no-candidate' });
    expect(registry.run('arrow.next')).toMatchObject({ kind: 'candidate', index: 1 });
  });

  it('verbosity: names only, or everything', async () => {
    h = await makeHarness({ verbosity: 'brief' });
    h.manager.enter(createArrowPickerMode());
    h.ctx.registry.run('arrow.next');
    const offered = lastResult();
    expect(h.lastSaid()).toBe(offered.kind === 'candidate' ? offered.target.label : '');
    h.ctx.registry.run('arrow.go');
    expect(h.lastSaid()).toBe(focusLabel());
    h.ctx.settings.set({ verbosity: 'full' });
    h.ctx.registry.run('arrow.next');
    h.ctx.registry.run('arrow.go');
    expect(h.lastSaid()).toMatch(/Zip \d{5}\. Website .+ Nearest: .+ \d+ arrows?\.$/);
  });

  it('keyboard: arrows and Space scroll, Enter goes', async () => {
    h = await makeHarness({ profile: 'keyboard' });
    h.manager.enter(createArrowPickerMode());
    for (const k of ['ArrowRight', 'ArrowDown', ' ']) {
      h.press(k);
      expect(lastResult()).toMatchObject({ kind: 'candidate', command: 'arrow.next' });
    }
    for (const k of ['ArrowLeft', 'ArrowUp']) {
      h.press(k);
      expect(lastResult()).toMatchObject({ kind: 'candidate', command: 'arrow.prev' });
    }
    const offered = lastResult();
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'arrow.go' });
    expect(focusLabel()).toBe(offered.kind === 'candidate' ? offered.target.label : '');
    expect(h.ctx.registry.inputCount()).toBe(6);
    // Tab is never bound.
    expect(h.press('Tab').defaultPrevented).toBe(false);
  });

  it('two switches: one scrolls, one goes', async () => {
    h = await makeHarness({ profile: 'switch2' });
    h.manager.enter(createArrowPickerMode());
    h.press(' ');
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 2 });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'arrow.go' });
    const before = h.ctx.registry.log.length;
    expect(h.press('ArrowRight').defaultPrevented).toBe(false);
    expect(h.ctx.registry.log.length).toBe(before);
  });

  it('every feature of every layer can be reached with arrow.next and arrow.go', async () => {
    h = await makeHarness();
    h.manager.enter(createArrowPickerMode());
    const { registry, session } = h.ctx;
    for (const layerId of session.scenario.layerIds) {
      registry.run('layer.select', { layerId });
      const start = session.focusId!;
      const reached = new Set<number>([start]);
      const queue = [start];
      while (queue.length) {
        const at = queue.shift()!;
        const count = adjacent(at).length;
        expect(count, 'arrows from ' + session.facts(at).label).toBeGreaterThan(0);
        for (let i = 0; i < count; i++) {
          // Go back to the feature, scroll to arrow i and take it.
          registry.run('focus.jumpTo', { id: at });
          for (let k = 0; k <= i; k++) registry.run('arrow.next');
          expect(registry.run('arrow.go')).toMatchObject({ kind: 'moved' });
          const landed = session.focusId!;
          if (!reached.has(landed)) {
            reached.add(landed);
            queue.push(landed);
          }
        }
      }
      // Milestone 1 could not reach 15 of the 55 city features with the arrow keys.
      expect(reached.size, layerId).toBe(session.layer.features.size);
    }
    expect(h.ctx.session.layerOf('cities').features.size).toBe(55);
  });

  it('changing layer lands on that layer’s first feature with its arrows', async () => {
    h = await makeHarness();
    h.manager.enter(createArrowPickerMode());
    h.ctx.registry.run('arrow.next');
    h.press('l');
    expect(h.ctx.session.layerId).toBe('caltrain-stations');
    expect(h.lastSaid()).toMatch(
      /^Caltrain Railway Stations\. 33 Caltrain stations\. Caltrain station \d+.* \d+ arrows?\.$/,
    );
    expect(h.ctx.registry.run('arrow.go')).toMatchObject({
      kind: 'blocked',
      reason: 'no-candidate',
    });
  });

  it('removes everything on exit', async () => {
    await expectCleanTeardown(createArrowPickerMode);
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
    // The person is told the list is short, by how much if that is known, and what to do.
    expect(h.lastSaid()).toMatch(
      /^This region holds more than 2 libraries, and the service lists only 2 at a time\. Some are missing from this list\. Make the region smaller to reach them all\. The first 2: .+ and .+\.$/,
    );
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
    expect(h.lastSaid()).toBe('Move north. 1 of 8.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'region', direction: 'N' });
    // One log entry per switch press, even though the action is a different command.
    expect(h.ctx.registry.inputCount()).toBe(3);
    for (let i = 0; i < 4; i++) h.press(' ');
    expect(h.lastSaid()).toBe('Bigger. 5 of 8.');
    h.press('Enter');
    h.press('Enter');
    h.press(' ');
    h.press(' ');
    expect(h.lastSaid()).toBe('List what is inside. 7 of 8.');
    h.press('Enter');
    await settle();
    expect(lastResult().kind).toBe('regionListed');
    // With results, the scan offers one more action.
    h.press(' ');
    expect(h.lastSaid()).toBe('Next result. 8 of 9.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
    // The last action is the command menu, the switch user's way to everything else.
    h.press(' ');
    expect(h.lastSaid()).toBe('Command menu. 9 of 9.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    expect(h.ctx.menu.isOpen).toBe(true);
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
        createArrowPickerMode,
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
    manager.enter(createArrowPickerMode());
    expect(h.ctx.registry.has('cell.next')).toBe(false);
    expect(h.ctx.registry.has('arrow.next')).toBe(true);
    expect(h.ctx.registry.log.length).toBe(0);
  });
});
