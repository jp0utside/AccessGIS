// One-switch auto-scan: a timer that offers the next item, again and again, until it is
// paused. The speed can be changed at any time and the scan can always be paused (WCAG 2.2.1).

export interface ScannerOptions {
  /** Milliseconds on each item. Read before every step, so a new speed applies at once. */
  intervalMs(): number;
  /** Offer the next item. */
  tick(): void;
}

export class Scanner {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private userPaused = false;
  private suspended = false;
  private held = false;

  constructor(private readonly options: ScannerOptions) {}

  /** True when the person paused the scan. It stays paused until they resume it. */
  get paused(): boolean {
    return this.userPaused;
  }

  /** True when the timer is counting down to the next item. */
  get active(): boolean {
    return this.running && !this.userPaused && !this.suspended && !this.held;
  }

  start(): void {
    this.running = true;
    this.userPaused = false;
    // The first item waits twice as long, so the entry announcement is not cut short.
    this.schedule(2);
  }

  stop(): void {
    this.running = false;
    this.userPaused = false;
    this.clear();
  }

  pause(): void {
    this.userPaused = true;
    this.clear();
  }

  resume(): void {
    this.userPaused = false;
    this.schedule();
  }

  /** Stop the clock while the map does not have focus, without changing the paused state. */
  suspend(on: boolean): void {
    this.suspended = on;
    if (on) this.clear();
    else this.schedule();
  }

  /**
   * Stand still on the current item while a press is being decided (a multi-press pattern
   * holds presses back), so the press acts on the item it was made on.
   */
  hold(on: boolean): void {
    if (this.held === on) return;
    this.held = on;
    if (on) this.clear();
    else this.schedule();
  }

  /** Start the wait again, for example after a press, so the next item gets its full time. */
  restart(): void {
    this.schedule();
  }

  private clear(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(factor = 1): void {
    this.clear();
    if (!this.active) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.active) return;
      this.options.tick();
      // The tick may have stopped or paused the scan.
      if (this.active && this.timer === null) this.schedule();
    }, this.options.intervalMs() * factor);
  }
}
