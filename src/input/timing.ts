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
  | { kind: 'ignored'; token: string; reason: IgnoredReason }
  /**
   * A press is being held back until the multi-press window closes. Anything timed that the
   * press would act on (the auto-scan) must stand still until it is settled.
   */
  | { kind: 'waiting'; token: string };

interface Held {
  /** True when a multi-press pattern can be made on this input. */
  patterned: boolean;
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
  /**
   * Presses of each input that are held back while a multi-press pattern could still complete:
   * how many, and the timer that ends the window.
   */
  private readonly series = new Map<
    string,
    { count: number; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(
    private readonly timing: () => TimingSettings,
    private readonly emit: (event: PressEvent) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * A key or switch went down. `repeat` is the keyboard's own auto-repeat. `patterned` is
   * false for an input the multi-press pattern is not set on (docs/DESIGN.md section 11.1):
   * its presses never wait for the pattern's window.
   */
  down(token: string, repeat = false, patterned = true): void {
    const t = this.timing();
    const multi = patterned && t.multiCount >= 2;
    if (!(t.debounceMs > 0 || t.holdMs > 0 || t.longHoldMs > 0 || multi)) {
      // Nothing times this input: every key down is a press, as in Milestone 1.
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
    const state: Held = { patterned, downAt: now, timer: null, fired: false };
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
    if (t.holdMs === 0 && t.longHoldMs === 0) this.accept(token, t, now, patterned);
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
    this.accept(token, t, now, state.patterned);
  }

  /** Forget everything in progress (the map lost focus, or the mode is leaving). */
  reset(): void {
    for (const state of this.held.values()) if (state.timer !== null) clearTimeout(state.timer);
    this.held.clear();
    this.dropped.clear();
    for (const run of this.series.values()) clearTimeout(run.timer);
    this.series.clear();
  }

  /** True while presses are held back, waiting for the multi-press window to close. */
  get waiting(): boolean {
    return this.series.size > 0;
  }

  private accept(token: string, t: TimingSettings, now: number, patterned: boolean): void {
    this.lastEnd.set(token, now);
    if (t.multiCount < 2 || !patterned) {
      this.emit({ kind: 'press', token });
      return;
    }
    // A multi-press pattern is on, so a press cannot act yet: more may follow. The window
    // opens at the first press. If the pattern completes inside it, only the pattern's
    // command runs. If the window closes first, the presses that were held back act then,
    // in the order they were made.
    let run = this.series.get(token);
    if (!run) {
      run = {
        count: 0,
        timer: setTimeout(() => {
          const ended = this.series.get(token);
          this.series.delete(token);
          for (let i = 0; i < (ended?.count ?? 0); i++) this.emit({ kind: 'press', token });
        }, t.multiWindowMs),
      };
      this.series.set(token, run);
    }
    run.count++;
    if (run.count >= t.multiCount) {
      clearTimeout(run.timer);
      this.series.delete(token);
      this.emit({
        kind: 'pattern',
        token,
        pattern: 'multi-press',
        command: t.multiCommand,
        presses: run.count,
      });
      return;
    }
    this.emit({ kind: 'waiting', token });
  }
}
