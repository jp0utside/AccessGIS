// Input: one-switch auto-scan, press timing, the command menu and settings profiles.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scanner } from '../../src/input/scanner';
import { inputToken } from '../../src/input/profiles';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode } from '../../src/modes/focus-region';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => {
  h?.dispose();
  vi.useRealTimers();
});

const log = () => h.ctx.registry.log;
const lastEntry = () => log()[log().length - 1]!;
const lastResult = () => lastEntry().result;

describe('scanner', () => {
  it('ticks at the set speed, waits longer before the first item, and follows speed changes', () => {
    vi.useFakeTimers();
    let ms = 1000;
    const tick = vi.fn();
    const scanner = new Scanner({ intervalMs: () => ms, tick });
    scanner.start();
    vi.advanceTimersByTime(1999);
    expect(tick).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(tick).toHaveBeenCalledTimes(4);
    // A new speed applies from the next item on.
    ms = 500;
    vi.advanceTimersByTime(1000);
    expect(tick).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(1000);
    expect(tick).toHaveBeenCalledTimes(7);
    scanner.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can be paused, resumed, suspended and restarted', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const scanner = new Scanner({ intervalMs: () => 1000, tick });
    scanner.start();
    vi.advanceTimersByTime(2000);
    scanner.pause();
    expect(scanner.paused).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(tick).toHaveBeenCalledTimes(1);
    scanner.resume();
    vi.advanceTimersByTime(1000);
    expect(tick).toHaveBeenCalledTimes(2);
    // Suspended (the map lost focus): no ticks, and the paused state is untouched.
    scanner.suspend(true);
    vi.advanceTimersByTime(5000);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(scanner.paused).toBe(false);
    scanner.suspend(false);
    vi.advanceTimersByTime(600);
    // A restart gives the next item its full time again.
    scanner.restart();
    vi.advanceTimersByTime(600);
    expect(tick).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(400);
    expect(tick).toHaveBeenCalledTimes(3);
    scanner.stop();
  });
});

describe('one switch (switch1 profile)', () => {
  it('either key is the switch; nothing else is', () => {
    const key = (k: string) => ({
      key: k,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    });
    expect(inputToken(key(' '), 'switch1')).toBe('switch1');
    expect(inputToken(key('Enter'), 'switch1')).toBe('switch1');
    expect(inputToken(key('ArrowRight'), 'switch1')).toBeNull();
    expect(inputToken(key('Escape'), 'switch1')).toBe('Escape');
    expect(inputToken(key('Tab'), 'switch1')).toBeNull();
  });

  it('reading order: the scan steps through cells, then places; the switch selects', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    const seq = h.ctx.session.sequence();
    vi.advanceTimersByTime(2000);
    expect(lastEntry()).toMatchObject({
      command: 'cell.next',
      source: { profile: 'switch1', input: 'scan', auto: true },
      result: { kind: 'cell', cell: { index: 2 } },
    });
    vi.advanceTimersByTime(2000);
    expect(lastResult()).toMatchObject({ kind: 'cell', cell: { index: 4 } });
    // Scan steps are logged but are not inputs.
    expect(h.ctx.registry.inputCount()).toBe(0);
    h.press(' ');
    expect(lastEntry()).toMatchObject({
      command: 'cell.enter',
      source: { profile: 'switch1', input: 'switch1' },
    });
    expect(h.ctx.registry.inputCount()).toBe(1);
    const first = seq.rows[seq.cells[3]!]![0]![0]!;
    expect(h.ctx.session.focusId).toBe(first);
    // The press restarts the wait; then the scan carries on through the places, cell after cell.
    vi.advanceTimersByTime(999);
    expect(h.ctx.session.focusId).toBe(first);
    vi.advanceTimersByTime(1);
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'focus.next' });
    vi.advanceTimersByTime(3000);
    expect(h.ctx.session.focusId).toBe(seq.order[seq.order.indexOf(first) + 4]);
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellExited' });
    expect(h.ctx.registry.inputCount()).toBe(2);
    // Other keys do nothing.
    const before = log().length;
    expect(h.press('ArrowRight').defaultPrevented).toBe(false);
    expect(log().length).toBe(before);
  });

  it('arrow picker: the scan scrolls the arrows; the switch goes', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 800 });
    vi.useFakeTimers();
    h.manager.enter(createArrowPickerMode());
    vi.advanceTimersByTime(1600 + 800);
    const offered = lastResult();
    expect(offered).toMatchObject({ kind: 'candidate', command: 'arrow.next', index: 2 });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'moved', command: 'arrow.go' });
    expect(h.ctx.session.focusFacts()!.label).toBe(
      offered.kind === 'candidate' ? offered.target.label : '',
    );
    expect(h.ctx.registry.inputCount()).toBe(1);
    // After landing the scan starts on the new place's arrows.
    vi.advanceTimersByTime(800);
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1 });
  });

  it('focus region: the scan reads the actions; the switch does the one just heard', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(
      createFocusRegionMode({ query: async () => ({ features: [], exceededLimit: false }) }),
    );
    expect(h.lastSaid()).toContain('Press the switch to do one.');
    vi.advanceTimersByTime(2000);
    expect(lastResult()).toMatchObject({ kind: 'scanItem', label: 'Move north' });
    vi.advanceTimersByTime(1000);
    expect(lastResult()).toMatchObject({ kind: 'scanItem', label: 'Move east' });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'region', action: 'moved', direction: 'E' });
  });

  it('scan.toggle pauses; while paused the switch only starts the scan again', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    vi.advanceTimersByTime(2000);
    expect(h.ctx.registry.run('scan.toggle')).toMatchObject({ kind: 'scan', action: 'paused' });
    expect(h.lastSaid()).toBe('Scanning paused. Press the switch to start it again.');
    const steps = log().length;
    vi.advanceTimersByTime(20_000);
    expect(log().length).toBe(steps);
    h.press(' ');
    // The press did not select anything.
    expect(lastEntry()).toMatchObject({ command: 'scan.toggle', result: { action: 'resumed' } });
    expect(h.ctx.session.focusId).toBeNull();
    expect(h.lastSaid()).toBe('Scanning.');
    vi.advanceTimersByTime(1000);
    expect(lastResult()).toMatchObject({ kind: 'cell', cell: { index: 3 } });
  });

  it('scan.speed changes the speed within limits and says the new one', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    expect(h.ctx.registry.run('scan.speed', { delta: 1 })).toMatchObject({ scanMs: 800 });
    expect(h.lastSaid()).toBe('0.8 seconds on each item.');
    expect(h.ctx.settings.get().scanMs).toBe(800);
    expect(h.ctx.registry.run('scan.speed', { delta: -1 })).toMatchObject({ scanMs: 1000 });
    for (let i = 0; i < 20; i++) h.ctx.registry.run('scan.speed', { delta: 1 });
    expect(h.ctx.settings.get().scanMs).toBe(400);
    for (let i = 0; i < 30; i++) h.ctx.registry.run('scan.speed', { delta: -1 });
    expect(h.ctx.settings.get().scanMs).toBe(6000);
    expect(h.ctx.registry.run('scan.speed')).toMatchObject({ kind: 'blocked' });
  });

  it('the scan stops while the map does not have focus', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.host.dispatchEvent(new FocusEvent('focusout', { relatedTarget: document.body }));
    const steps = log().length;
    vi.advanceTimersByTime(10_000);
    expect(log().length).toBe(steps);
    h.host.dispatchEvent(new FocusEvent('focusin'));
    vi.advanceTimersByTime(1000);
    expect(log().length).toBe(steps + 1);
  });

  it('starts and stops with the input profile, and leaves no timer behind on exit', async () => {
    h = await makeHarness({ profile: 'keyboard', scanMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    vi.advanceTimersByTime(10_000);
    expect(log().length).toBe(0);
    expect(h.ctx.registry.run('scan.toggle')).toMatchObject({
      kind: 'blocked',
      reason: 'not-scanning',
    });
    h.ctx.settings.set({ profile: 'switch1' });
    vi.advanceTimersByTime(2000);
    expect(lastResult()).toMatchObject({ kind: 'cell' });
    h.ctx.settings.set({ profile: 'switch2' });
    const steps = log().length;
    vi.advanceTimersByTime(10_000);
    expect(log().length).toBe(steps);
    h.ctx.settings.set({ profile: 'switch1' });
    h.manager.exit();
    expect(vi.getTimerCount()).toBe(0);
    expect(h.ctx.registry.has('scan.toggle')).toBe(false);
  });

  it('Escape still leaves', async () => {
    h = await makeHarness({ profile: 'switch1' });
    h.manager.enter(createArrowPickerMode());
    expect(h.press('Escape').defaultPrevented).toBe(true);
    expect(h.manager.current).toBeNull();
  });
});
