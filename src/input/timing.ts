// Press timing as an ability (docs/DESIGN.md section 11). Between a key and a command sits
// this interpreter. It can require a press to last a minimum time (hold duration), ignore
// presses that follow too closely (debounce, for tremor), and recognize press patterns:
// a long hold, or several presses inside a time window. Everything is off by default.

import type { PatternCommand, Settings } from '../session/settings';

export type TimingSettings = Pick<
  Settings,
  | 'debounceMs'
  | 'holdMs'
  | 'longHoldMs'
  | 'longHoldCommand'
  | 'multiCount'
  | 'multiWindowMs'
  | 'multiCommand'
>;

export type IgnoredReason = 'debounce' | 'too-short';

export type PressEvent =
  /** A plain press: run whatever the input is bound to. */
  | { kind: 'press'; token: string }
  /** A press pattern: run the command the pattern is mapped to. */
  | {
      kind: 'pattern';
      token: string;
      pattern: 'long-hold' | 'multi-press';
      command: PatternCommand;
      /** How many physical presses made up the pattern. */
      presses: number;
    }
  /** A physical press that was dropped on purpose. */
  | { kind: 'ignored'; token: string; reason: IgnoredReason };

interface Held {
  downAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** True when the long hold has already run its command. */
  fired: boolean;
}

export function timingIsOn(t: TimingSettings): boolean {
  return t.debounceMs > 0 || t.holdMs > 0 || t.longHoldMs > 0 || t.multiCount >= 2;
}

export class PressInterpreter {
  private readonly held = new Map<string, Held>();
  /** Presses dropped at key down, whose key up must be dropped too. */
  private readonly dropped = new Set<string>();
  /** When the last accepted press of each input ended. */
  private readonly lastEnd = new Map<string, number>();
  /** Times of recent accepted presses of each input, for the multi-press pattern. */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly timing: () => TimingSettings,
    private readonly emit: (event: PressEvent) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A key or switch went down. `repeat` is the keyboard's own auto-repeat. */
  down(token: string, repeat = false): void {
    const t = this.timing();
    if (!timingIsOn(t)) {
      // Nothing is timed: every key down is a press, as in Milestone 1.
      this.emit({ kind: 'press', token });
      return;
    }
    // Auto-repeat is the keyboard pressing, not the person. So is a second "down" with no "up".
    if (repeat || this.held.has(token) || this.dropped.has(token)) return;
    const now = this.now();
    const last = this.lastEnd.get(token);
    if (t.debounceMs > 0 && last !== undefined && now - last < t.debounceMs) {
      this.dropped.add(token);
      this.emit({ kind: 'ignored', token, reason: 'debounce' });
      return;
    }
    const state: Held = { downAt: now, timer: null, fired: false };
    this.held.set(token, state);
    if (t.longHoldMs > 0) {
      state.timer = setTimeout(() => {
        state.timer = null;
        state.fired = true;
        this.emit({
          kind: 'pattern',
          token,
          pattern: 'long-hold',
          command: t.longHoldCommand,
          presses: 1,
        });
      }, t.longHoldMs);
    }
    // With no hold timing the press counts at once. Otherwise it waits for the release, so a
    // long hold does not also run the plain command.
    if (t.holdMs === 0 && t.longHoldMs === 0) this.accept(token, t, now);
  }

  up(token: string): void {
    if (this.dropped.delete(token)) return;
    const state = this.held.get(token);
    if (!state) return;
    const t = this.timing();
    const now = this.now();
    this.held.delete(token);
    if (state.timer !== null) clearTimeout(state.timer);
    // Debounce is measured from the end of the last press that counted.
    const counted = (): void => void this.lastEnd.set(token, now);
    if (t.holdMs === 0 && t.longHoldMs === 0) return counted();
    if (state.fired) return counted();
    if (now - state.downAt < t.holdMs) {
      this.emit({ kind: 'ignored', token, reason: 'too-short' });
      return;
    }
    this.accept(token, t, now);
  }

  /** Forget everything in progress (the map lost focus, or the mode is leaving). */
  reset(): void {
    for (const state of this.held.values()) if (state.timer !== null) clearTimeout(state.timer);
    this.held.clear();
    this.dropped.clear();
    this.recent.clear();
  }

  private accept(token: string, t: TimingSettings, now: number): void {
    this.lastEnd.set(token, now);
    if (t.multiCount >= 2) {
      const times = (this.recent.get(token) ?? []).filter((at) => now - at <= t.multiWindowMs);
      times.push(now);
      if (times.length >= t.multiCount) {
        this.recent.delete(token);
        this.emit({
          kind: 'pattern',
          token,
          pattern: 'multi-press',
          command: t.multiCommand,
          presses: t.multiCount,
        });
        return;
      }
      this.recent.set(token, times);
    }
    this.emit({ kind: 'press', token });
  }
}
