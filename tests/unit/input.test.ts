// Input: one-switch auto-scan, press timing, the command menu and settings profiles.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scanner } from '../../src/input/scanner';
import {
  PressInterpreter,
  timingIsOn,
  type PressEvent,
  type TimingSettings,
} from '../../src/input/timing';
import { DEFAULT_SETTINGS } from '../../src/session/settings';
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

describe('press timing interpreter', () => {
  const OFF: TimingSettings = {
    debounceMs: 0,
    holdMs: 0,
    longHoldMs: 0,
    longHoldCommand: 'menu.open',
    multiCount: 0,
    multiWindowMs: 1000,
    multiCommand: 'menu.open',
  };
  const make = (timing: Partial<TimingSettings>) => {
    vi.useFakeTimers();
    const events: PressEvent[] = [];
    const settings = { ...OFF, ...timing };
    const presses = new PressInterpreter(
      () => settings,
      (e) => events.push(e),
    );
    /** Press and let go after `heldMs`. */
    const tap = (token: string, heldMs = 30): void => {
      presses.down(token);
      vi.advanceTimersByTime(heldMs);
      presses.up(token);
    };
    return { events, presses, tap, settings };
  };
  const kinds = (events: PressEvent[]) =>
    events.map((e) =>
      e.kind === 'ignored' ? e.reason : e.kind === 'pattern' ? e.pattern : 'press',
    );

  it('all off by default: every key down is a press, repeats included', () => {
    expect(timingIsOn(DEFAULT_SETTINGS)).toBe(false);
    const { events, presses } = make({});
    presses.down('switch1');
    presses.down('switch1', true);
    presses.up('switch1');
    expect(kinds(events)).toEqual(['press', 'press']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('debounce ignores presses that follow the last one too closely', () => {
    const { events, tap } = make({ debounceMs: 300 });
    tap('switch1', 40);
    // A tremor: two more touches 100 ms apart.
    vi.advanceTimersByTime(100);
    tap('switch1', 40);
    vi.advanceTimersByTime(100);
    tap('switch1', 40);
    expect(kinds(events)).toEqual(['press', 'debounce', 'debounce']);
    // After a quiet gap, measured from the end of the last press that counted.
    vi.advanceTimersByTime(300);
    tap('switch1', 40);
    expect(kinds(events)).toEqual(['press', 'debounce', 'debounce', 'press']);
    // Another input is not held back by this one.
    tap('switch2', 40);
    expect(kinds(events).slice(-1)).toEqual(['press']);
  });

  it('hold duration: a press must last long enough to count, and counts on release', () => {
    const { events, presses, tap } = make({ holdMs: 200 });
    tap('switch1', 199);
    expect(kinds(events)).toEqual(['too-short']);
    presses.down('switch1');
    vi.advanceTimersByTime(200);
    // Nothing happens until the key is let go.
    expect(events).toHaveLength(1);
    presses.up('switch1');
    expect(kinds(events)).toEqual(['too-short', 'press']);
    // Keyboard auto-repeat while holding is not another press.
    presses.down('Enter');
    presses.down('Enter', true);
    presses.down('Enter', true);
    vi.advanceTimersByTime(250);
    presses.up('Enter');
    expect(kinds(events)).toEqual(['too-short', 'press', 'press']);
  });

  it('long hold runs its command once, at the set time, instead of the plain press', () => {
    const { events, presses, tap } = make({ longHoldMs: 800, longHoldCommand: 'mode.help' });
    presses.down('switch1');
    vi.advanceTimersByTime(799);
    expect(events).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(events).toEqual([
      { kind: 'pattern', token: 'switch1', pattern: 'long-hold', command: 'mode.help', presses: 1 },
    ]);
    vi.advanceTimersByTime(5000);
    presses.up('switch1');
    expect(events).toHaveLength(1);
    // A shorter press is a plain press, when it is let go.
    tap('switch1', 300);
    expect(kinds(events)).toEqual(['long-hold', 'press']);
  });

  it('several presses inside the window are a pattern; slower presses are not', () => {
    const { events, tap } = make({ multiCount: 3, multiWindowMs: 1000, multiCommand: 'mode.exit' });
    tap('switch1');
    vi.advanceTimersByTime(300);
    tap('switch1');
    vi.advanceTimersByTime(300);
    tap('switch1');
    expect(kinds(events)).toEqual(['press', 'press', 'multi-press']);
    expect(events[2]).toMatchObject({ command: 'mode.exit', presses: 3 });
    // The count starts again after a pattern.
    vi.advanceTimersByTime(100);
    tap('switch1');
    expect(kinds(events).slice(-1)).toEqual(['press']);
    // Three presses spread over more than a second are three plain presses.
    vi.advanceTimersByTime(2000);
    tap('switch1');
    vi.advanceTimersByTime(600);
    tap('switch1');
    vi.advanceTimersByTime(600);
    tap('switch1');
    expect(kinds(events).slice(-3)).toEqual(['press', 'press', 'press']);
  });

  it('settings combine: debounce, then hold duration, then patterns', () => {
    const { events, presses, tap } = make({
      debounceMs: 200,
      holdMs: 100,
      longHoldMs: 1000,
      multiCount: 2,
      multiWindowMs: 1500,
    });
    tap('switch1', 50);
    expect(kinds(events)).toEqual(['too-short']);
    tap('switch1', 150);
    vi.advanceTimersByTime(50);
    tap('switch1', 150);
    vi.advanceTimersByTime(300);
    tap('switch1', 150);
    expect(kinds(events)).toEqual(['too-short', 'press', 'debounce', 'multi-press']);
    vi.advanceTimersByTime(300);
    presses.down('switch1');
    vi.advanceTimersByTime(1000);
    expect(kinds(events).slice(-1)).toEqual(['long-hold']);
    // reset drops a press in progress and its timer.
    presses.up('switch1');
    vi.advanceTimersByTime(500);
    presses.down('switch1');
    presses.reset();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(kinds(events).slice(-1)).toEqual(['long-hold']);
  });
});

describe('press timing in a mode', () => {
  /** Press a key on the host and let go after `heldMs`. */
  const tap = (key: string, heldMs = 30): void => {
    h.press(key);
    vi.advanceTimersByTime(heldMs);
    h.release(key);
  };

  it('a long hold runs its command and the log says which pattern did it', async () => {
    h = await makeHarness({ profile: 'switch2', longHoldMs: 800, longHoldCommand: 'mode.help' });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    tap(' ', 100);
    expect(lastEntry()).toMatchObject({
      command: 'cell.next',
      source: { profile: 'switch2', input: 'switch1' },
    });
    expect(lastEntry().source!.pattern).toBeUndefined();
    tap(' ', 900);
    expect(lastEntry()).toMatchObject({
      command: 'mode.help',
      source: { profile: 'switch2', input: 'switch1', pattern: 'long-hold', presses: 1 },
    });
    // The long hold did not also move to the next cell.
    expect(log().filter((e) => e.command === 'cell.next')).toHaveLength(1);
    expect(h.ctx.registry.inputCount()).toBe(2);
  });

  it('a long hold mapped to "leave" gives switch users a way out of the stage', async () => {
    h = await makeHarness({ profile: 'switch1', longHoldMs: 1000, longHoldCommand: 'mode.exit' });
    vi.useFakeTimers();
    const mode = createArrowPickerMode();
    h.manager.enter(mode);
    h.press(' ');
    vi.advanceTimersByTime(1000);
    expect(h.manager.current).toBeNull();
    expect(h.left).toEqual([mode]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('three quick presses run the pattern; each press is counted once', async () => {
    h = await makeHarness({
      profile: 'keyboard',
      multiCount: 3,
      multiWindowMs: 1000,
      multiCommand: 'mode.help',
    });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    tap('ArrowRight');
    vi.advanceTimersByTime(200);
    tap('ArrowRight');
    vi.advanceTimersByTime(200);
    tap('ArrowRight');
    expect(log().map((e) => e.command)).toEqual(['cell.next', 'cell.next', 'mode.help']);
    expect(lastEntry().source).toMatchObject({ pattern: 'multi-press', presses: 3 });
    expect(h.ctx.registry.inputCount()).toBe(3);
    expect(h.ctx.registry.pressCount()).toBe(3);
  });

  it('debounce and hold duration drop presses, and the dropped presses are still counted', async () => {
    h = await makeHarness({ profile: 'switch2', debounceMs: 400, holdMs: 150 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    tap(' ', 60);
    expect(log()).toHaveLength(0);
    tap(' ', 200);
    vi.advanceTimersByTime(100);
    tap(' ', 200);
    expect(log().map((e) => e.command)).toEqual(['cell.next']);
    expect(h.ctx.registry.ignored.map((i) => i.reason)).toEqual(['too-short', 'debounce']);
    expect(h.ctx.registry.inputCount()).toBe(1);
    expect(h.ctx.registry.pressCount()).toBe(3);
    // A timing setting can be changed while the mode runs.
    h.ctx.settings.set({ debounceMs: 0, holdMs: 0 });
    h.press(' ');
    expect(log()).toHaveLength(2);
  });

  it('Escape is never delayed or dropped', async () => {
    h = await makeHarness({ profile: 'keyboard', holdMs: 500, debounceMs: 1000, longHoldMs: 900 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.press('Escape');
    expect(h.manager.current).toBeNull();
  });

  it('a press in progress is dropped when the map loses focus, and on exit', async () => {
    h = await makeHarness({ profile: 'switch2', longHoldMs: 800, longHoldCommand: 'mode.help' });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.press(' ');
    h.host.dispatchEvent(new FocusEvent('focusout', { relatedTarget: document.body }));
    vi.advanceTimersByTime(5000);
    expect(log()).toHaveLength(0);
    h.press(' ');
    h.manager.exit();
    expect(vi.getTimerCount()).toBe(0);
  });
});
