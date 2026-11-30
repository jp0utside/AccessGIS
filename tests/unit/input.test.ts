// Input: one-switch auto-scan, press timing, the command menu and settings profiles.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scanner } from '../../src/input/scanner';
import {
  PressInterpreter,
  timingIsOn,
  type PressEvent,
  type TimingSettings,
} from '../../src/input/timing';
import type { CommandArgs, CommandId } from '../../src/commands/types';
import { nextOption } from '../../src/menu/menu';
import { setUpProfiles } from '../../src/session/profile-menu';
import {
  PROFILES_KEY,
  ProfileStore,
  profileUrl,
  sameSettings,
  type Profile,
} from '../../src/session/profiles';
import {
  DEFAULT_SETTINGS,
  SUGGESTED_LONG_HOLD_MS,
  SettingsStore,
  settingsFromQuery,
  type Settings,
} from '../../src/session/settings';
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
    // On a place, the switch opens the command menu, which has the way back to the cells.
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    expect(h.ctx.menu.facts().items[0]).toMatchObject({ id: 'cells', label: 'Back to the cells' });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellExited' });
    expect(h.ctx.registry.inputCount()).toBe(3);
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
      e.kind === 'ignored' ? e.reason : e.kind === 'pattern' ? e.pattern : e.kind,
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

  it('a pattern limited to one input: the other inputs act at once, repeats included', () => {
    const { events, presses } = make({ multiCount: 3, multiWindowMs: 1000 });
    // The pattern is set on the select switch. The move switch is not held back.
    presses.down('switch1', false, false);
    presses.up('switch1');
    presses.down('switch1', false, false);
    presses.down('switch1', true, false);
    presses.up('switch1');
    expect(kinds(events)).toEqual(['press', 'press', 'press']);
    expect(presses.waiting).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // The select switch waits for its window, and makes the pattern.
    presses.down('switch2', false, true);
    presses.up('switch2');
    expect(kinds(events)).toEqual(['press', 'press', 'press', 'waiting']);
    expect(presses.waiting).toBe(true);
    // A press of the other switch in the meantime still acts at once, and is not counted
    // toward the pattern.
    presses.down('switch1', false, false);
    presses.up('switch1');
    expect(kinds(events).at(-1)).toBe('press');
    presses.down('switch2', false, true);
    presses.up('switch2');
    presses.down('switch2', false, true);
    presses.up('switch2');
    expect(events.at(-1)).toMatchObject({ kind: 'pattern', pattern: 'multi-press', presses: 3 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a pattern limited to one input keeps the other timing settings for every input', () => {
    const { events, presses, tap } = make({ multiCount: 2, multiWindowMs: 1000, holdMs: 200 });
    // Too short a press is dropped on any input, in the pattern or not.
    presses.down('switch1', false, false);
    vi.advanceTimersByTime(50);
    presses.up('switch1');
    expect(kinds(events)).toEqual(['too-short']);
    // Long enough: the input outside the pattern acts when it is let go, with no window.
    presses.down('switch1', false, false);
    vi.advanceTimersByTime(250);
    presses.up('switch1');
    expect(kinds(events)).toEqual(['too-short', 'press']);
    tap('switch2', 250);
    expect(kinds(events)).toEqual(['too-short', 'press', 'waiting']);
    vi.advanceTimersByTime(1000);
    expect(kinds(events)).toEqual(['too-short', 'press', 'waiting', 'press']);
  });

  it('a completed pattern runs only its command: the presses that made it up never act', () => {
    const { events, tap } = make({ multiCount: 3, multiWindowMs: 1000, multiCommand: 'mode.exit' });
    tap('switch1');
    vi.advanceTimersByTime(300);
    tap('switch1');
    // The first two presses are held back: nothing has acted yet.
    expect(kinds(events)).toEqual(['waiting', 'waiting']);
    vi.advanceTimersByTime(300);
    tap('switch1');
    expect(kinds(events)).toEqual(['waiting', 'waiting', 'multi-press']);
    expect(events[2]).toMatchObject({ command: 'mode.exit', presses: 3 });
    // No extra action turns up later, and no timer is left.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(kinds(events)).toEqual(['waiting', 'waiting', 'multi-press']);
  });

  it('a single press acts once, when the window closes and not before', () => {
    const { events, tap } = make({ multiCount: 3, multiWindowMs: 1000, multiCommand: 'mode.exit' });
    tap('switch1', 30);
    expect(kinds(events)).toEqual(['waiting']);
    // The window opened when the press was accepted (at key down, with no hold timing).
    vi.advanceTimersByTime(969);
    expect(kinds(events)).toEqual(['waiting']);
    vi.advanceTimersByTime(1);
    expect(kinds(events)).toEqual(['waiting', 'press']);
    vi.advanceTimersByTime(5000);
    expect(kinds(events)).toEqual(['waiting', 'press']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('presses that fall short of the pattern each act, in order, when the window closes', () => {
    const { events, tap, presses } = make({ multiCount: 3, multiWindowMs: 1000 });
    tap('switch1');
    vi.advanceTimersByTime(400);
    tap('switch1');
    expect(presses.waiting).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(kinds(events)).toEqual(['waiting', 'waiting', 'press', 'press']);
    expect(presses.waiting).toBe(false);
    // A press after the window starts a new one: it is not the third press of the old one.
    tap('switch1');
    expect(kinds(events).slice(-1)).toEqual(['waiting']);
    vi.advanceTimersByTime(1000);
    expect(kinds(events).slice(-1)).toEqual(['press']);
  });

  it('each input has its own window; an input acts at once when no pattern is on', () => {
    const on = make({ multiCount: 2, multiWindowMs: 1000 });
    on.tap('switch1');
    vi.advanceTimersByTime(100);
    on.tap('switch2');
    // One press of each switch is not two presses of one.
    expect(kinds(on.events)).toEqual(['waiting', 'waiting']);
    vi.advanceTimersByTime(1000);
    expect(on.events.slice(-2)).toEqual([
      { kind: 'press', token: 'switch1' },
      { kind: 'press', token: 'switch2' },
    ]);
    const off = make({ debounceMs: 50 });
    off.tap('switch1');
    expect(kinds(off.events)).toEqual(['press']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reset forgets presses that were held back', () => {
    const { events, tap, presses } = make({ multiCount: 3, multiWindowMs: 1000 });
    tap('switch1');
    presses.reset();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(kinds(events)).toEqual(['waiting']);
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
    expect(kinds(events)).toEqual(['too-short', 'waiting', 'debounce', 'multi-press']);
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

  it('three quick presses run the pattern and nothing else; each press is counted once', async () => {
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
    // Held back: no cell has moved.
    expect(log()).toHaveLength(0);
    vi.advanceTimersByTime(200);
    tap('ArrowRight');
    expect(log().map((e) => e.command)).toEqual(['mode.help']);
    expect(lastEntry().source).toMatchObject({ pattern: 'multi-press', presses: 3 });
    vi.advanceTimersByTime(5000);
    expect(log().map((e) => e.command)).toEqual(['mode.help']);
    // One log entry, three physical presses.
    expect(h.ctx.registry.inputCount()).toBe(3);
    expect(h.ctx.registry.pressCount()).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('with a pattern on, one press acts once, after the window', async () => {
    h = await makeHarness({ profile: 'keyboard', multiCount: 3, multiWindowMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.press('ArrowRight');
    vi.advanceTimersByTime(999);
    expect(log()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(log().map((e) => e.command)).toEqual(['cell.next']);
    vi.advanceTimersByTime(5000);
    expect(log()).toHaveLength(1);
    expect(h.ctx.registry.inputCount()).toBe(1);
    // With no pattern the same key acts at once.
    h.ctx.settings.set({ multiCount: 0 });
    h.press('ArrowRight');
    expect(log()).toHaveLength(2);
  });

  it('a pattern on the select switch only: the move switch acts at once, select waits', async () => {
    h = await makeHarness({
      profile: 'switch2',
      multiCount: 2,
      multiWindowMs: 1000,
      multiCommand: 'mode.help',
      multiInput: 'switch2',
    });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    // Switch 1 (Space) moves from cell to cell with no delay, however fast it is pressed.
    tap(' ');
    tap(' ');
    tap(' ');
    expect(log().map((e) => e.command)).toEqual(['cell.next', 'cell.next', 'cell.next']);
    expect(vi.getTimerCount()).toBe(0);
    // Switch 2 (Enter) waits for its window, then goes into the cell.
    tap('Enter');
    expect(log()).toHaveLength(3);
    // The window opened when the switch went down, 30 ms ago.
    vi.advanceTimersByTime(969);
    expect(log()).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(lastEntry().command).toBe('cell.enter');
    // Two presses of switch 2 make the pattern. A press of switch 1 between them acts at
    // once and does not break it.
    tap('Enter');
    tap(' ');
    expect(lastEntry().command).toBe('focus.next');
    tap('Enter');
    expect(lastEntry()).toMatchObject({
      command: 'mode.help',
      source: { input: 'switch2', pattern: 'multi-press', presses: 2 },
    });
    // 3 moves, 1 select, then 2 presses in the pattern and 1 move: every press is counted.
    expect(h.ctx.registry.inputCount()).toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a pattern on Enter only leaves the keyboard's other keys alone, key repeat included", async () => {
    h = await makeHarness({
      profile: 'keyboard',
      multiCount: 3,
      multiWindowMs: 1000,
      multiInput: 'switch2',
    });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.press('ArrowRight');
    h.press('ArrowRight', { repeat: true });
    h.press('ArrowRight', { repeat: true });
    h.release('ArrowRight');
    expect(log().map((e) => e.command)).toEqual(['cell.next', 'cell.next', 'cell.next']);
    h.press('w');
    expect(log()).toHaveLength(4);
    tap('Enter');
    expect(log()).toHaveLength(4);
    vi.advanceTimersByTime(1000);
    expect(lastEntry().command).toBe('cell.enter');
    // Set on every input again, an arrow key waits like the rest.
    h.ctx.settings.set({ multiInput: 'any' });
    tap('ArrowRight');
    const before = log().length;
    vi.advanceTimersByTime(969);
    expect(log()).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(log()).toHaveLength(before + 1);
  });

  it('one switch with the pattern on Enter: Space is the switch with no delay, Enter makes the pattern', async () => {
    h = await makeHarness({
      profile: 'switch1',
      scanMs: 500,
      multiCount: 2,
      multiWindowMs: 1000,
      multiCommand: 'scan.toggle',
      multiInput: 'switch2',
    });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    vi.advanceTimersByTime(1000);
    expect(lastResult()).toMatchObject({ kind: 'cell', cell: { index: 2 } });
    // Space goes into the cell at once: the scan was not held, and nothing waited.
    tap(' ');
    expect(lastEntry().command).toBe('cell.enter');
    // Enter twice pauses the scan.
    tap('Enter');
    tap('Enter');
    expect(lastEntry()).toMatchObject({
      command: 'scan.toggle',
      result: { action: 'paused' },
      source: { pattern: 'multi-press', presses: 2 },
    });
  });

  it('one switch: the scan stands still while a press is held back, so it acts on the item it was made on', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 500, multiCount: 2, multiWindowMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    // The first item waits twice as long; then the scan is on cell 2.
    vi.advanceTimersByTime(1000);
    expect(lastResult()).toMatchObject({ kind: 'cell', cell: { index: 2 } });
    h.press(' ');
    // For the whole window the scan does not move on.
    vi.advanceTimersByTime(999);
    expect(log().filter((e) => e.command === 'cell.next')).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(lastResult()).toMatchObject({ kind: 'cellEntered', cell: { index: 2 } });
    // Then the scan carries on, inside the cell.
    vi.advanceTimersByTime(500);
    expect(lastEntry()).toMatchObject({ command: 'focus.next', source: { auto: true } });
  });

  it('Escape drops presses that were held back', async () => {
    h = await makeHarness({ profile: 'keyboard', multiCount: 2, multiWindowMs: 1000 });
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    h.press('m');
    vi.advanceTimersByTime(1000);
    expect(h.ctx.menu.isOpen).toBe(true);
    h.press('ArrowDown');
    h.press('Escape');
    expect(h.ctx.menu.isOpen).toBe(false);
    vi.advanceTimersByTime(5000);
    // The held arrow press did not turn into a move on the map after the menu closed.
    expect(log().map((e) => e.command)).toEqual(['menu.open', 'menu.close']);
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

describe('command menu', () => {
  const menu = () => h.ctx.menu.facts();
  const ids = () => menu().items.map((i) => i.id);
  const run = (command: CommandId, args: CommandArgs = {}) => h.ctx.registry.run(command, args);
  const atBelmont = async (settings: Partial<Settings> = {}): Promise<void> => {
    h = await makeHarness(settings);
    h.manager.enter(createArrowPickerMode());
    const id = [...h.ctx.session.layer.features.values()].find(
      (f) => f.label === 'Belmont Library',
    )!.id;
    run('focus.jumpTo', { id });
  };

  it('holds the commands in a fixed order, shown even while it is closed', async () => {
    await atBelmont();
    expect(menu()).toMatchObject({ open: false, page: 'main', title: 'Command menu', index: -1 });
    expect(ids()).toEqual([
      'describe',
      'where',
      'around',
      'inside',
      'up',
      'into',
      'layer',
      // (M4) Narrow the layer, and find a place by name.
      'filter',
      'find',
      'settings',
      'help',
      'close',
      'leave',
    ]);
    expect(menu().items.map((i) => i.label)).toEqual([
      'Describe',
      'Where am I',
      'What is around',
      'Inside which zones',
      'Go up to the zone this is in',
      'Go inside this zone',
      'Change layer',
      'Filter',
      'Find by name',
      'Settings',
      'Help',
      'Close the menu',
      'Leave the stage',
    ]);
  });

  it('keyboard: M opens, arrows move, Enter runs the command and closes the menu', async () => {
    await atBelmont();
    h.press('m');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    expect(h.lastSaid()).toBe('Command menu. Describe. 1 of 13.');
    // While the menu is open the mode's own keys are the menu's.
    h.press('ArrowRight');
    expect(lastEntry().command).toBe('menu.next');
    expect(h.lastSaid()).toBe('Where am I. 2 of 13.');
    h.press('ArrowUp');
    h.press('ArrowUp');
    expect(h.lastSaid()).toBe('Leave the stage. 13 of 13.');
    h.press('ArrowDown');
    h.press('ArrowDown');
    h.press('Enter');
    // One input, one log entry: the entry carries the result of the command that ran.
    expect(lastEntry()).toMatchObject({
      command: 'menu.select',
      result: { kind: 'where', command: 'info.whereAmI', feature: { label: 'Belmont Library' } },
    });
    expect(h.ctx.menu.isOpen).toBe(false);
    expect(h.lastSaid()).toMatch(/^Belmont Library\. Inside /);
    // Back in the mode: the arrow keys scroll arrows again.
    h.press('ArrowRight');
    expect(lastEntry().command).toBe('arrow.next');
    expect(h.ctx.registry.inputCount()).toBe(8);
  });

  it('M or Backspace closes it; Escape closes one thing at a time and then leaves', async () => {
    await atBelmont();
    expect(run('menu.close')).toMatchObject({ kind: 'blocked', reason: 'menu-closed' });
    expect(run('menu.next')).toMatchObject({ kind: 'blocked', reason: 'menu-closed' });
    h.press('m');
    h.press('m');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'closed' });
    expect(h.lastSaid()).toBe('Menu closed.');
    h.press('m');
    h.press('Backspace');
    expect(h.ctx.menu.isOpen).toBe(false);
    h.press('m');
    run('menu.select', { itemId: 'close' });
    expect(h.ctx.menu.isOpen).toBe(false);
    // Escape with the menu open closes the menu and stays on the map.
    h.press('m');
    expect(h.press('Escape').defaultPrevented).toBe(true);
    expect(lastEntry()).toMatchObject({ command: 'menu.close', source: { input: 'Escape' } });
    expect(h.ctx.menu.isOpen).toBe(false);
    expect(h.manager.current).not.toBeNull();
    expect(h.lastSaid()).toBe('Menu closed.');
    // A page reached from the menu goes back to the menu first: settings, then the menu.
    h.press('m');
    run('menu.select', { itemId: 'settings' });
    run('menu.select', { itemId: 'timing' });
    h.press('Escape');
    expect(menu()).toMatchObject({ open: true, page: 'settings' });
    h.press('Escape');
    expect(menu()).toMatchObject({ open: true, page: 'main' });
    expect(h.lastSaid()).toMatch(/^Command menu\. Settings\./);
    h.press('Escape');
    expect(h.ctx.menu.isOpen).toBe(false);
    expect(h.manager.current).not.toBeNull();
    // Settings opened straight from the map (S) is the only thing open, so Escape closes it.
    h.press('s');
    expect(menu()).toMatchObject({ open: true, page: 'settings' });
    h.press('Escape');
    expect(h.ctx.menu.isOpen).toBe(false);
    expect(h.manager.current).not.toBeNull();
    // Only Escape on the bare map leaves.
    h.press('Escape');
    expect(h.manager.current).toBeNull();
  });

  it('Escape closes the menu at once whatever the press timing, for every profile', async () => {
    for (const profile of ['keyboard', 'switch2', 'switch1'] as const) {
      h = await makeHarness({
        profile,
        holdMs: 500,
        debounceMs: 1000,
        longHoldMs: 900,
        multiCount: 3,
        scanMs: 6000,
      });
      const mode = createArrowPickerMode();
      h.manager.enter(mode);
      run('menu.open', { page: 'settings' });
      h.press('Escape');
      expect(h.ctx.menu.isOpen, profile).toBe(false);
      expect(h.manager.current, profile).toBe(mode);
      h.press('Escape');
      expect(h.manager.current, profile).toBeNull();
      // The help of each context says what Escape does there.
      expect(mode.help(profile)).toContain('Escape: leave the map.');
      h.dispose();
    }
  });

  it('describe gives the full description; help reads the menu keys while it is open', async () => {
    await atBelmont();
    h.press('m');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'described', level: 'full' });
    expect(h.lastSaid()).toMatch(/^Belmont Library, in Belmont, District \d\. .* Website /);
    h.press('m');
    h.press('h');
    // H is not a menu key, so nothing happened; the Help item is.
    expect(lastEntry().command).toBe('menu.open');
    run('mode.help');
    expect(h.lastSaid()).toContain('Enter or Space: Choose the item.');
    expect(h.lastSaid()).not.toContain('Next arrow');
  });

  it('around: nearby features of any layer, from the build step', async () => {
    await atBelmont();
    h.press('m');
    run('menu.select', { itemId: 'around' });
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'page' });
    expect(h.lastSaid()).toBe('What is around. Back. 1 of 7.');
    // The layer the focus moves through comes first.
    expect(menu().items.map((i) => i.label)).toEqual([
      'Back',
      'Nearby libraries',
      'Nearby Caltrain stations',
      'Nearby zip code points',
      'Nearby zip code areas',
      'Nearby cities and communities',
      'Nearby supervisor districts',
    ]);
    h.press('ArrowDown');
    h.press('Enter');
    const result = lastResult();
    expect(result).toMatchObject({ kind: 'around', layerId: 'libraries' });
    const focus = h.ctx.session.focusId!;
    const stored = h.ctx.session.layer.around.features[String(focus)]!.libraries!;
    expect(result.kind === 'around' && result.items.map((i) => i.distanceM)).toEqual(
      stored.map((l) => l.distanceM),
    );
    expect(stored.map((l) => l.distanceM)).toEqual(
      [...stored.map((l) => l.distanceM)].sort((a, b) => a - b),
    );
    expect(stored).toHaveLength(3);
    expect(stored.some((l) => l.id === focus)).toBe(false);
    expect(h.lastSaid()).toBe(
      'Libraries around Belmont Library: San Carlos Library, 1.7 miles east; ' +
        'Hillsdale Branch, 1.8 miles north; Redwood Shores Branch, 2.4 miles northeast.',
    );
    expect(h.ctx.menu.isOpen).toBe(false);
    // Another layer, by the command itself.
    expect(run('info.around', { layerId: 'caltrain-stations' })).toMatchObject({
      kind: 'around',
      layerName: 'Caltrain Railway Stations',
    });
    expect(h.lastSaid()).toMatch(
      /^Caltrain stations around Belmont Library: Caltrain station \d+, [\d.]+ miles? \w+; /,
    );
    expect(run('info.around', { layerId: 'nope' })).toMatchObject({ reason: 'unknown-layer' });
  });

  it('contained by: the zones of every zone layer', async () => {
    await atBelmont();
    h.press('m');
    run('menu.select', { itemId: 'inside' });
    expect(lastResult()).toMatchObject({ kind: 'containedBy' });
    expect(h.lastSaid()).toBe(
      'Belmont Library is inside: zip code area Zip 94002, Belmont; ' +
        'city or community Belmont; supervisor district District 3.',
    );
    expect(run('info.containedBy', { layerId: 'cities' })).toMatchObject({
      zones: [{ layerId: 'cities', names: ['Belmont'] }],
    });
    // With nothing selected, both say so.
    h.dispose();
    h = await makeHarness();
    h.manager.enter(createReadingOrderMode());
    expect(run('info.containedBy')).toMatchObject({ kind: 'blocked', reason: 'no-focus' });
    expect(run('info.around')).toMatchObject({ kind: 'blocked', reason: 'no-focus' });
  });

  it('change layer: a page of layers; choosing one changes the layer in the mode', async () => {
    await atBelmont();
    h.press('m');
    expect(menu().items.find((i) => i.id === 'layer')).toMatchObject({ value: 'Libraries' });
    run('menu.select', { itemId: 'layer' });
    expect(menu()).toMatchObject({ page: 'layers', title: 'Change layer' });
    expect(menu().items.find((i) => i.id === 'layer:libraries')).toMatchObject({
      value: 'Current',
    });
    // Back returns to the main page, on the item it was opened from.
    run('menu.select', { itemId: 'back' });
    expect(menu()).toMatchObject({ page: 'main', index: ids().indexOf('layer') });
    h.press('Enter');
    run('menu.select', { itemId: 'layer:cities' });
    expect(lastResult()).toMatchObject({ kind: 'layerChanged', layerId: 'cities' });
    expect(h.ctx.session.layerId).toBe('cities');
    expect(h.lastSaid()).toMatch(/^City Boundaries SMC\. 55 cities and communities\. /);
    expect(h.ctx.menu.isOpen).toBe(false);
  });

  it('settings: every row changes its setting when chosen, and says the new value', async () => {
    await atBelmont();
    h.press('s');
    expect(lastEntry().command).toBe('mode.settings');
    expect(h.lastSaid()).toBe('Settings. Back. 1 of 14.');
    const before = h.ctx.settings.get();
    const rows: [string, keyof Settings, string][] = [
      ['verbosity', 'verbosity', 'Speech: Full.'],
      ['order', 'order', 'Order: Snake.'],
      ['motion', 'motion', 'Map motion: Off.'],
      ['jump', 'jumpShare', 'Zoom out for moves longer than: 75% of the view.'],
      ['cursor', 'cursor', 'Cursor size: Large.'],
      ['arrow-groups', 'arrowGroupOver', 'Arrows in two steps, by direction: Over 12 arrows.'],
      ['list-view', 'listView', 'List mode shows: List only.'],
      ['list-groups', 'listGroups', 'List headers: By cell.'],
      ['screen', 'screenOff', 'Screen: Off.'],
      ['scan-speed', 'scanMs', 'Time on each item: 2 seconds.'],
    ];
    for (const [itemId, key, said] of rows) {
      expect(run('menu.select', { itemId })).toMatchObject({ kind: 'menu', action: 'changed' });
      expect(h.ctx.settings.get()[key], itemId).not.toEqual(before[key]);
      expect(h.lastSaid()).toBe(said);
      // The menu stays open on the same row.
      expect(menu().items[menu().index]!.id).toBe(itemId);
    }
    // Press timing is a page of its own. All of it starts off.
    run('menu.select', { itemId: 'timing' });
    expect(menu().title).toBe('Press timing');
    expect(
      menu()
        .items.filter((i) => i.value === 'Off')
        .map((i) => i.id),
    ).toEqual(['debounce', 'hold', 'long-hold', 'presses']);
    const timing: [string, keyof Settings, unknown, string][] = [
      ['debounce', 'debounceMs', 100, 'Ignore a press that follows within: 0.1 seconds.'],
      ['hold', 'holdMs', 100, 'A press must last: 0.1 seconds.'],
      ['long-hold', 'longHoldMs', 600, 'Long hold: 0.6 seconds.'],
      ['long-hold-do', 'longHoldCommand', 'mode.exit', 'A long hold does: Leave the map.'],
      [
        'presses',
        'multiCount',
        2,
        'Several presses: 2 presses. Each press now waits up to 1 second before it acts, to ' +
          'see if more presses follow.',
      ],
      [
        'presses-within',
        'multiWindowMs',
        1500,
        'Presses must come within: 1.5 seconds. Each press now waits up to 1.5 seconds before ' +
          'it acts, to see if more presses follow.',
      ],
      ['presses-do', 'multiCommand', 'mode.exit', 'Several presses do: Leave the map.'],
    ];
    for (const [itemId, key, value, said] of timing) {
      run('menu.select', { itemId });
      expect(h.ctx.settings.get()[key], itemId).toBe(value);
      expect(h.lastSaid()).toBe(said);
    }
    // The delay a pattern adds is also a row of its own, shown and said.
    // The pattern can be set on one input, and the page says who then waits.
    expect(menu().items.find((i) => i.id === 'presses-on')).toMatchObject({
      label: 'Several presses count on',
      value: 'Every input',
    });
    run('menu.select', { itemId: 'presses-on' });
    expect(h.ctx.settings.get().multiInput).toBe('switch1');
    run('menu.select', { itemId: 'presses-on' });
    expect(h.ctx.settings.get().multiInput).toBe('switch2');
    expect(h.lastSaid()).toBe(
      'Several presses count on: Enter (switch 2) only. Each press of Enter (switch 2) now ' +
        'waits up to 1.5 seconds before it acts, to see if more presses follow. Every other ' +
        'input acts at once.',
    );
    expect(menu().items.find((i) => i.id === 'presses-delay')!.value).toBe(
      'Up to 1.5 seconds, on Enter (switch 2) only',
    );
    run('menu.select', { itemId: 'presses-on' });
    expect(h.ctx.settings.get().multiInput).toBe('any');
    expect(menu().items.find((i) => i.id === 'presses-delay')).toMatchObject({
      label: 'Delay this adds to each press',
      value: 'Up to 1.5 seconds',
    });
    run('menu.select', { itemId: 'presses-delay' });
    expect(h.lastSaid()).toMatch(/^Each press now waits up to 1\.5 seconds/);
    run('menu.select', { itemId: 'back' });
    expect(menu().items.find((i) => i.id === 'timing')).toMatchObject({ value: 'On' });
    // The input row goes round all three profiles.
    run('menu.select', { itemId: 'input' });
    expect(h.ctx.settings.get().profile).toBe('switch2');
    run('menu.select', { itemId: 'input' });
    expect(h.ctx.settings.get().profile).toBe('switch1');
    run('menu.select', { itemId: 'input' });
    expect(h.ctx.settings.get().profile).toBe('keyboard');
  });

  it('nextOption steps through a list and takes an off-list value to the next higher one', () => {
    expect(nextOption([1, 2, 3], 1)).toBe(2);
    expect(nextOption([1, 2, 3], 3)).toBe(1);
    expect(nextOption([500, 1000, 1500], 900)).toBe(1000);
    expect(nextOption([500, 1000, 1500], 4000)).toBe(500);
    expect(nextOption(['a', 'b'], 'z')).toBe('a');
  });

  it('pinning: favorites go to the top in the order pinned; nothing else ever moves', async () => {
    await atBelmont();
    const fixed = ids();
    h.press('m');
    for (let i = 0; i < 3; i++) h.press('ArrowDown');
    expect(menu().items[menu().index]!.id).toBe('inside');
    h.press('p');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'pinned', item: { id: 'inside' } });
    expect(h.lastSaid()).toBe('Pinned: Inside which zones.');
    expect(h.ctx.settings.get().pinned).toEqual(['inside']);
    expect(ids()).toEqual(['inside', ...fixed.filter((id) => id !== 'inside')]);
    expect(menu().pinnedCount).toBe(1);
    expect(menu().items[0]).toMatchObject({ id: 'inside', pinned: true });
    // The cursor stayed on the item that was pinned.
    expect(menu().index).toBe(0);
    run('menu.pin', { itemId: 'where' });
    expect(ids().slice(0, 2)).toEqual(['inside', 'where']);
    // A digit chooses the pinned command with that number.
    h.press('2');
    expect(lastEntry()).toMatchObject({ command: 'menu.select', result: { kind: 'where' } });
    // Using commands, opening and closing: the order never changes by itself.
    const order = ids();
    for (let i = 0; i < 5; i++) {
      h.press('m');
      h.press('ArrowDown');
      h.press('Enter');
      if (h.ctx.menu.isOpen) h.press('m');
    }
    expect(ids()).toEqual(order);
    // Items that are not commands cannot be pinned; a number with no pin does nothing.
    h.press('m');
    expect(run('menu.pin', { itemId: 'close' })).toMatchObject({ reason: 'cannot-pin' });
    expect(run('menu.select', { itemId: '#7' })).toMatchObject({ reason: 'bad-arguments' });
    // The pins page lists every command, for input profiles with no P key.
    run('menu.select', { itemId: 'settings' });
    run('menu.select', { itemId: 'pins' });
    expect(
      menu()
        .items.filter((i) => i.value === 'Pinned')
        .map((i) => i.id),
    ).toEqual(['pin:where', 'pin:inside']);
    run('menu.select', { itemId: 'pin:inside' });
    expect(h.lastSaid()).toBe('Not pinned any more: Inside which zones.');
    run('menu.select', { itemId: 'pin:leave' });
    expect(h.ctx.settings.get().pinned).toEqual(['where', 'leave']);
    run('menu.close');
    expect(ids()).toEqual([
      'where',
      'leave',
      ...fixed.filter((id) => !['where', 'leave'].includes(id)),
    ]);
  });

  it('a pointer can choose a row while the menu is closed', async () => {
    await atBelmont();
    const result = h.ctx.registry.run(
      'menu.select',
      { itemId: 'describe' },
      { profile: 'keyboard', input: 'pointer' },
    );
    expect(result).toMatchObject({ kind: 'described' });
    expect(h.ctx.menu.isOpen).toBe(false);
    // A row that leads to a page opens the menu there.
    run('menu.select', { itemId: 'settings' });
    expect(menu()).toMatchObject({ open: true, page: 'settings' });
    expect(run('menu.select')).toMatchObject({ kind: 'menu' });
  });

  it('two switches reach the menu in every mode', async () => {
    // Reading order: on a place, switch 2 opens the menu, which has the way back.
    h = await makeHarness({ profile: 'switch2' });
    h.manager.enter(createReadingOrderMode());
    h.press('Enter');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    expect(h.lastSaid()).toBe('Command menu. Back to the cells. 1 of 14.');
    h.press(' ');
    expect(h.lastSaid()).toBe('Describe. 2 of 14.');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'described' });
    h.press('Enter');
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'cellExited' });
    // At the cells the menu has no "back to the cells".
    expect(ids()).not.toContain('cells');
    h.dispose();

    // Arrow picker: one more stop after the last arrow.
    h = await makeHarness({ profile: 'switch2' });
    h.manager.enter(createArrowPickerMode());
    const arrows = h.ctx.session.layer.neighbors.features[String(h.ctx.session.focusId)]!.adjacent;
    for (let i = 0; i < arrows.length; i++) h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: arrows.length });
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'scanItem', label: 'Command menu' });
    expect(h.lastSaid()).toBe('Command menu. Select to open it.');
    h.press('Enter');
    expect(lastEntry()).toMatchObject({
      command: 'arrow.go',
      result: { kind: 'menu', action: 'opened' },
    });
    // Leave is the last item: one step back from the first.
    run('menu.prev');
    h.press('Enter');
    expect(h.manager.current).toBeNull();
    h.dispose();

    // Keyboard users press M, so their arrows have no extra stop.
    h = await makeHarness({ profile: 'keyboard' });
    h.manager.enter(createArrowPickerMode());
    for (let i = 0; i <= arrows.length; i++) h.press('ArrowRight');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1 });
  });

  it('one switch: the scan steps through the menu, the switch chooses, and there is a way out', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 1000 });
    vi.useFakeTimers();
    const mode = createReadingOrderMode();
    h.manager.enter(mode);
    h.press(' ');
    h.press(' ');
    expect(h.ctx.menu.isOpen).toBe(true);
    // The scan now moves the menu cursor, not the map.
    const focus = h.ctx.session.focusId;
    vi.advanceTimersByTime(3000);
    expect(lastEntry()).toMatchObject({ command: 'menu.next', source: { auto: true } });
    expect(menu().index).toBe(3);
    expect(h.ctx.session.focusId).toBe(focus);
    // Settings work with one switch: pause the scan from the settings page.
    run('menu.select', { itemId: 'settings' });
    expect(menu().items[1]).toMatchObject({ id: 'scan-run', value: 'Running' });
    vi.advanceTimersByTime(1000);
    h.press(' ');
    expect(lastResult()).toMatchObject({
      kind: 'menu',
      action: 'changed',
      item: { value: 'Paused' },
    });
    vi.advanceTimersByTime(10_000);
    expect(menu().index).toBe(1);
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'scan', action: 'resumed' });
    // Scan round to "Back", then to "Leave the stage" on the main page.
    const scanTo = (id: string): void => {
      for (let i = 0; i < 40 && menu().items[menu().index]?.id !== id; i++) {
        vi.advanceTimersByTime(1000);
      }
      expect(menu().items[menu().index]?.id).toBe(id);
    };
    scanTo('back');
    h.press(' ');
    expect(menu().page).toBe('main');
    scanTo('leave');
    h.press(' ');
    expect(h.manager.current).toBeNull();
    expect(h.left).toEqual([mode]);
    // Presses: into the cell, open the menu, pause, resume, back, leave. The settings row
    // was chosen by the test directly.
    expect(h.ctx.registry.inputCount()).toBe(6);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the suggested long hold opens the menu from anywhere, in any profile', async () => {
    for (const profile of ['keyboard', 'switch2', 'switch1'] as const) {
      h = await makeHarness({ profile, longHoldMs: SUGGESTED_LONG_HOLD_MS, scanMs: 6000 });
      vi.useFakeTimers();
      h.manager.enter(
        createFocusRegionMode({ query: async () => ({ features: [], exceededLimit: false }) }),
      );
      expect(DEFAULT_SETTINGS.longHoldCommand).toBe('menu.open');
      h.press('Enter');
      vi.advanceTimersByTime(SUGGESTED_LONG_HOLD_MS);
      h.release('Enter');
      expect(lastEntry()).toMatchObject({
        command: 'menu.open',
        source: { profile, pattern: 'long-hold', presses: 1 },
        result: { kind: 'menu', action: 'opened' },
      });
      expect(h.ctx.registry.inputCount()).toBe(1);
      h.dispose();
      vi.useRealTimers();
    }
    h = await makeHarness();
  });
});

describe('settings profiles', () => {
  const memory = (): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
    };
  };
  const custom: Settings = {
    ...DEFAULT_SETTINGS,
    profile: 'switch1',
    scanMs: 2000,
    order: 'snake',
    pinned: ['where'],
    longHoldMs: 1000,
    cursor: 'large',
  };

  it('saves, lists, replaces and removes named profiles', () => {
    const storage = memory();
    const store = new ProfileStore(
      () => storage,
      () => new Date('2026-11-23T12:00:00Z'),
    );
    expect(store.list()).toEqual([]);
    expect(store.nextName()).toBe('Profile 1');
    expect(store.save('  Commute  ', 'arrow-picker', custom)).toMatchObject({
      name: 'Commute',
      mode: 'arrow-picker',
      savedAt: '2026-11-23T12:00:00.000Z',
    });
    store.save('Profile 1', 'reading-order', DEFAULT_SETTINGS);
    expect(store.nextName()).toBe('Profile 2');
    expect(store.list().map((p) => p.name)).toEqual(['Commute', 'Profile 1']);
    // A profile holds every setting.
    expect(store.get('Commute')!.settings).toEqual(custom);
    // Saving under the same name replaces; the order of the list does not change.
    store.save('Commute', 'reading-order', { ...custom, scanMs: 3000 });
    expect(store.list().map((p) => p.name)).toEqual(['Commute', 'Profile 1']);
    expect(store.get('Commute')).toMatchObject({
      mode: 'reading-order',
      settings: { scanMs: 3000 },
    });
    expect(store.remove('Commute')).toBe(true);
    expect(store.remove('Commute')).toBe(false);
    expect(store.save('   ', 'x', custom)).toBeNull();
    expect(JSON.parse(storage.data.get(PROFILES_KEY)!)).toHaveLength(1);
  });

  it('never throws when storage is blocked, full, missing or holds rubbish', () => {
    const blocked = new ProfileStore(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(blocked.list()).toEqual([]);
    expect(blocked.save('A', 'm', custom)).toBeNull();
    expect(blocked.remove('A')).toBe(false);
    expect(blocked.nextName()).toBe('Profile 1');

    const full = new ProfileStore(() => ({
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    }));
    expect(full.save('A', 'm', custom)).toBeNull();
    expect(new ProfileStore(() => null).save('A', 'm', custom)).toBeNull();

    const storage = memory();
    const store = new ProfileStore(() => storage);
    storage.data.set(PROFILES_KEY, '{not json');
    expect(store.list()).toEqual([]);
    storage.data.set(PROFILES_KEY, '{"a":1}');
    expect(store.list()).toEqual([]);
    // Stored settings are checked like any other input, and bad entries are skipped.
    storage.data.set(
      PROFILES_KEY,
      JSON.stringify([
        { name: 'Odd', mode: 7, settings: { scanMs: 1, order: 'spiral', profile: 'switch2' } },
        { name: '', settings: {} },
        null,
        { name: 'Odd', settings: {} },
      ]),
    );
    expect(store.list()).toEqual([
      {
        name: 'Odd',
        mode: '',
        savedAt: '',
        settings: { ...DEFAULT_SETTINGS, profile: 'switch2', scanMs: 400 },
      },
    ]);
  });

  it('a profile link carries every setting, the mode and the name', () => {
    const url = new URL(
      profileUrl('https://example.org', 'arrow-picker', 'starter', custom, 'My commute'),
    );
    expect(url.pathname).toBe('/modes/arrow-picker/stage/');
    expect(url.searchParams.get('scenario')).toBe('starter');
    expect(url.searchParams.get('profile')).toBe('My commute');
    expect(new SettingsStore(settingsFromQuery(url.searchParams)).get()).toEqual(custom);
    expect(sameSettings(custom, { ...custom })).toBe(true);
    expect(sameSettings(custom, { ...custom, scanMs: 2100 })).toBe(false);
  });

  /** A harness with the Profiles page, as the stage sets it up. */
  const withProfiles = async (
    options: { storage?: () => Pick<Storage, 'getItem' | 'setItem'> | null } = {},
  ) => {
    h = await makeHarness();
    const storage = memory();
    const opened: Profile[] = [];
    const copied: string[] = [];
    const store = new ProfileStore(options.storage ?? (() => storage));
    const mode = createReadingOrderMode();
    const session = setUpProfiles({
      menu: h.ctx.menu,
      store,
      settings: h.ctx.settings,
      modeId: () => mode.id,
      modeLabel: (id) => (id === 'arrow-picker' ? 'Arrow picker' : 'Reading order'),
      shareUrl: (name) =>
        profileUrl('https://example.org', mode.id, 'starter', h.ctx.settings.get(), name),
      copy: async (text) => {
        copied.push(text);
        return true;
      },
      openMode: (profile) => void opened.push(profile),
    });
    h.manager.enter(mode);
    const select = (itemId: string) => h.ctx.registry.run('menu.select', { itemId });
    return { store, session, opened, copied, select };
  };

  it('the Profiles page saves, switches, shares and deletes, all through menu commands', async () => {
    const { store, session, opened, copied, select } = await withProfiles();
    expect(session.summary()).toBe('Not saved');
    h.press('m');
    expect(h.ctx.menu.facts().items.map((i) => i.id)).toContain('profiles');
    select('profiles');
    expect(h.lastSaid()).toMatch(/^Profiles\. Back\. 1 of 3\.$/);
    // Save: the profile gets the next free name, so no typing is needed.
    h.ctx.settings.set({ verbosity: 'full', scanMs: 2000 });
    select('profile-save');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'note' });
    expect(h.lastSaid()).toBe('Saved as Profile 1.');
    expect(store.get('Profile 1')).toMatchObject({
      mode: 'reading-order',
      settings: { verbosity: 'full', scanMs: 2000 },
    });
    expect(session.summary()).toBe('Profile 1');
    // Changing a setting marks the profile as changed and offers to save the change.
    h.ctx.settings.set({ verbosity: 'brief' });
    expect(session.summary()).toBe('Profile 1, changed');
    expect(h.ctx.menu.facts().items.find((i) => i.id === 'profile:Profile 1')).toMatchObject({
      label: 'Use Profile 1',
      value: 'In use, changed',
    });
    select('profile-update');
    expect(store.get('Profile 1')!.settings.verbosity).toBe('brief');
    expect(session.summary()).toBe('Profile 1');
    // Switch: choosing a saved profile applies all its settings at once.
    session.save('Quiet');
    h.ctx.settings.set({ verbosity: 'standard', order: 'hilbert', pinned: ['help'] });
    select('profile:Profile 1');
    expect(h.lastSaid()).toBe('Profile Profile 1.');
    expect(h.ctx.settings.get()).toMatchObject({
      verbosity: 'brief',
      order: 'reading',
      pinned: [],
    });
    expect(session.summary()).toBe('Profile 1');
    // A profile from another mode opens that mode instead.
    store.save('Arrows', 'arrow-picker', { ...DEFAULT_SETTINGS, profile: 'switch2' });
    select('profile:Arrows');
    expect(opened.map((p) => p.name)).toEqual(['Arrows']);
    expect(h.lastSaid()).toBe('Opening Arrows in Arrow picker.');
    expect(h.ctx.settings.get().profile).toBe('keyboard');
    // Share: the link names the mode, the settings and the profile.
    select('profile-link');
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain('/modes/reading-order/stage/?');
    expect(copied[0]).toContain('verbosity=brief');
    expect(copied[0]).toContain('profile=Profile+1');
    // Delete, on its own page.
    select('profile-delete');
    expect(h.ctx.menu.facts().title).toBe('Delete a profile');
    select('profile-delete:Profile 1');
    expect(h.lastSaid()).toBe('Deleted Profile 1.');
    expect(store.list().map((p) => p.name)).toEqual(['Quiet', 'Arrows']);
    expect(session.summary()).toBe('Not saved');
  });

  it('falls back to the page address when the browser will not store profiles', async () => {
    const { session, select } = await withProfiles({
      storage: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    h.press('m');
    select('profiles');
    select('profile-save');
    expect(h.lastSaid()).toBe(
      'This browser did not save the profile. The address of this page holds these settings. ' +
        'Copy the link to keep them.',
    );
    // The settings are still named for this visit, and the mode carries on.
    expect(session.summary()).toBe('Profile 1');
    expect(h.ctx.menu.facts().items.map((i) => i.id)).toEqual([
      'back',
      'profile-save',
      'profile-link',
    ]);
    h.ctx.registry.run('menu.close');
    h.press('ArrowRight');
    expect(lastResult()).toMatchObject({ kind: 'cell' });
  });

  it('one switch can save and switch profiles', async () => {
    const { store } = await withProfiles();
    store.save('Slow', 'reading-order', { ...DEFAULT_SETTINGS, profile: 'switch1', scanMs: 3000 });
    vi.useFakeTimers();
    h.ctx.settings.set({ profile: 'switch1', scanMs: 1000 });
    h.ctx.registry.run('menu.open', { page: 'profiles' });
    const at = () => h.ctx.menu.facts().items[h.ctx.menu.facts().index]!.id;
    for (let i = 0; i < 20 && at() !== 'profile:Slow'; i++) vi.advanceTimersByTime(1000);
    expect(at()).toBe('profile:Slow');
    h.press(' ');
    expect(h.ctx.settings.get().scanMs).toBe(3000);
    expect(lastEntry()).toMatchObject({ command: 'menu.select', source: { input: 'switch1' } });
  });
});
