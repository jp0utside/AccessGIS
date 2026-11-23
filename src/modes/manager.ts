// The mode manager enters and exits modes. Only one mode runs at a time.

import type { Mode, ModeContext } from './types';

export interface ManagerOptions {
  /** Called after a mode has exited because the user asked to leave (mode.exit). */
  onLeave?(mode: Mode): void;
}

export class ModeManager {
  private active: Mode | null = null;
  private stopWatching: (() => void) | null = null;

  constructor(
    private readonly ctx: ModeContext,
    private readonly options: ManagerOptions = {},
  ) {}

  get current(): Mode | null {
    return this.active;
  }

  enter(mode: Mode): void {
    if (this.active) this.exit();
    this.active = mode;
    this.ctx.registry.clearLog();
    mode.enter(this.ctx);
    // Escape (mode.exit) always leaves, whatever the mode does with the result.
    this.stopWatching = this.ctx.registry.onResult((entry) => {
      if (entry.result.kind === 'exit') {
        const leaving = this.active;
        this.exit();
        if (leaving) this.options.onLeave?.(leaving);
      }
    });
  }

  exit(): void {
    const mode = this.active;
    if (!mode) return;
    this.active = null;
    this.stopWatching?.();
    this.stopWatching = null;
    mode.exit();
    this.ctx.announcer.clear();
  }
}
