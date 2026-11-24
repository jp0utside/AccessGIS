// Arrow picker, two-step scanning (docs/DESIGN.md section 5.3): with switches, a place with
// many arrows is scanned by compass direction first, then arrow by arrow in that direction.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult } from '../../src/commands/types';
import { DIRECTIONS } from '../../src/data/types';
import { bearingDirection } from '../../src/describe/phrases';
import { arrowGroupLabel } from '../../src/menu/menu';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { DEFAULT_SETTINGS, sanitizeSettings, settingsFromQuery } from '../../src/session/settings';
import { makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => {
  h?.dispose();
  vi.useRealTimers();
});

/** The unincorporated area with 25 neighbors. */
const BIG = 55;
const lastResult = () => h.ctx.registry.log.at(-1)!.result;
const arrows = (id = h.ctx.session.focusId!) =>
  h.ctx.session.layer.neighbors.features[String(id)]!.adjacent;
const groupsOf = (id: number) =>
  DIRECTIONS.map((direction) => ({
    direction,
    links: arrows(id).filter((l) => bearingDirection(l.bearingDeg) === direction),
  })).filter((g) => g.links.length > 0);

const atBig = async (settings = {}) => {
  h = await makeHarness({ profile: 'switch2', ...settings }, { layer: 'cities', start: BIG });
  h.manager.enter(createArrowPickerMode());
};

describe('two-step arrow scanning', () => {
  it('is on by default for places with more than 8 arrows', () => {
    expect(DEFAULT_SETTINGS.arrowGroupOver).toBe(8);
    expect(arrowGroupLabel(8)).toBe('Over 8 arrows');
    expect(arrowGroupLabel(0)).toBe('Never');
    expect(arrowGroupLabel(1)).toBe('Always');
  });

  it('step 1 scans the directions that have arrows, clockwise, then the command menu', async () => {
    await atBig();
    expect(arrows()).toHaveLength(25);
    const groups = groupsOf(BIG);
    expect(groups.map((g) => g.direction + g.links.length)).toEqual([
      'N8',
      'NE4',
      'E3',
      'SE1',
      'S2',
      'NW7',
    ]);
    h.press(' ');
    expect(lastResult()).toMatchObject({
      kind: 'arrowGroup',
      direction: 'N',
      count: 8,
      index: 1,
      total: 6,
    });
    expect(h.lastSaid()).toBe('North, 8 places. Direction 1 of 6.');
    // Every arrow of the direction is drawn thick; the place itself keeps the focus mark.
    const drawn = h.surface.last('arrows')![0] as { active: boolean }[];
    expect(drawn.filter((a) => a.active)).toHaveLength(8);
    expect(h.surface.last('candidate')).toEqual([null]);
    expect(h.panel.content).toMatchObject({ kicker: 'Direction 1 of 6', title: 'North' });
    expect(h.panel.content!.rows[0]).toEqual({ label: 'Places', value: '8' });
    const said: string[] = [];
    for (let i = 0; i < 6; i++) {
      h.press(' ');
      said.push(h.lastSaid());
    }
    expect(said).toEqual([
      'Northeast, 4 places. Direction 2 of 6.',
      'East, 3 places. Direction 3 of 6.',
      'Southeast, 1 place. Direction 4 of 6.',
      'South, 2 places. Direction 5 of 6.',
      'Northwest, 7 places. Direction 6 of 6.',
      'Command menu. Select to open it.',
    ]);
    // It wraps to the first direction, and the focus has not moved.
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'arrowGroup', direction: 'N' });
    expect(h.ctx.session.focusId).toBe(BIG);
  });

  it('step 2 scans the arrows of the chosen direction; Back returns to step 1', async () => {
    await atBig();
    const east = groupsOf(BIG).find((g) => g.direction === 'E')!;
    h.press(' ');
    h.press(' ');
    h.press(' ');
    h.press('Enter');
    // The first arrow of the direction is on offer at once.
    expect(lastResult()).toMatchObject({
      kind: 'candidate',
      command: 'arrow.go',
      target: { id: east.links[0]!.id },
      index: 1,
      total: 3,
      group: 'E',
    });
    expect(h.lastSaid()).toMatch(/: .+\. Arrow 1 of 3 to the east\.$/);
    expect(h.panel.content!.kicker).toBe('Arrow 1 of 3 to the east points to');
    const drawn = h.surface.last('arrows')![0] as { active: boolean }[];
    expect(drawn.filter((a) => a.active)).toHaveLength(1);
    expect(h.surface.last('candidate')![0]).toMatchObject({ id: east.links[0]!.id });
    h.press(' ');
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 3, total: 3 });
    // After the last arrow of the direction comes the way back.
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'scanItem', label: 'Back to the directions' });
    expect(h.lastSaid()).toBe('Back to the directions. Select to open it.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'arrowGroup', direction: 'E', index: 3 });
    expect(h.lastSaid()).toBe('East, 3 places. Direction 3 of 6.');
    // Carry on to the next direction, open it and go.
    h.press(' ');
    h.press('Enter');
    const target = groupsOf(BIG).find((g) => g.direction === 'SE')!.links[0]!.id;
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'moved', to: { id: target } });
    expect(h.ctx.session.focusId).toBe(target);
    // After a move the scroll starts again, with whatever the new place calls for.
    h.press(' ');
    expect((lastResult() as CommandResult).kind).toBe(
      arrows().length > 8 ? 'arrowGroup' : 'candidate',
    );
  });

  it('every arrow of the place can be reached in two steps', async () => {
    await atBig();
    const { registry, session } = h.ctx;
    const reached = new Set<number>();
    groupsOf(BIG).forEach((group, g) => {
      group.links.forEach((link, i) => {
        registry.run('focus.jumpTo', { id: BIG });
        for (let k = 0; k <= g; k++) registry.run('arrow.next');
        registry.run('arrow.go');
        for (let k = 0; k < i; k++) registry.run('arrow.next');
        expect(registry.run('arrow.go')).toMatchObject({ kind: 'moved', to: { id: link.id } });
        reached.add(session.focusId!);
      });
    });
    expect(reached.size).toBe(25);
  });

  it('a keyboard still scrolls every arrow directly', async () => {
    await atBig({ profile: 'keyboard' });
    h.press('ArrowRight');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1, total: 25 });
    expect(lastResult()).not.toHaveProperty('group');
    h.press('ArrowLeft');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 25, total: 25 });
  });

  it('the limit is a setting: places at or under it are scanned in one step', async () => {
    await atBig({ arrowGroupOver: 0 });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1, total: 25 });
    // Changing the setting takes effect at once and starts the scroll again.
    h.ctx.settings.set({ arrowGroupOver: 12 });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'arrowGroup', index: 1 });
    h.ctx.settings.set({ arrowGroupOver: 25 });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1, total: 25 });
    // "Always" groups any place that has more than one arrow.
    h.ctx.settings.set({ arrowGroupOver: 1 });
    h.ctx.registry.run('focus.jumpTo', { id: 27 });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'arrowGroup' });
    // A change of input profile also starts the scroll again.
    h.ctx.settings.set({ profile: 'keyboard' });
    h.press('ArrowRight');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1, total: arrows().length });
  });

  it('one switch: the scan steps through directions, then arrows; the switch chooses', async () => {
    await atBig({ profile: 'switch1', scanMs: 1000, verbosity: 'brief' });
    vi.useFakeTimers();
    h.manager.exit();
    h.manager.enter(createArrowPickerMode());
    vi.advanceTimersByTime(2000);
    expect(h.lastSaid()).toBe('North, 8');
    vi.advanceTimersByTime(1000);
    expect(h.lastSaid()).toBe('Northeast, 4');
    h.press(' ');
    const ne = groupsOf(BIG).find((g) => g.direction === 'NE')!;
    expect(lastResult()).toMatchObject({ kind: 'candidate', target: { id: ne.links[0]!.id } });
    vi.advanceTimersByTime(1000);
    expect(lastResult()).toMatchObject({ kind: 'candidate', target: { id: ne.links[1]!.id } });
    h.press(' ');
    expect(h.ctx.session.focusId).toBe(ne.links[1]!.id);
    // Two presses and three scan steps, where one step at a time took up to 25.
    expect(h.ctx.registry.inputCount()).toBe(2);
    expect(h.ctx.registry.log.filter((e) => e.source?.auto)).toHaveLength(3);
  });

  it('the full level names the places of a direction', async () => {
    await atBig({ verbosity: 'full' });
    for (let i = 0; i < 4; i++) h.press(' ');
    expect(h.lastSaid()).toMatch(/^Southeast, 1 place: .+\. Direction 4 of 6\.$/);
  });

  it('the setting is checked like every other, and travels in the URL', () => {
    expect(sanitizeSettings({ arrowGroupOver: 99 }).arrowGroupOver).toBe(30);
    expect(sanitizeSettings({ arrowGroupOver: -3 }).arrowGroupOver).toBe(0);
    expect(sanitizeSettings({ arrowGroupOver: 'x' }).arrowGroupOver).toBe(8);
    expect(settingsFromQuery(new URLSearchParams('group=4'))).toEqual({ arrowGroupOver: 4 });
  });
});
