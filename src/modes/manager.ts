// The mode manager enters and exits modes. Only one mode runs at a time.

import { enterNeeds } from './base';
import type { Mode, ModeContext } from './types';

export interface ManagerOptions {
  /** Called after a mode has exited because the user asked to leave (mode.exit). */
  onLeave?(mode: Mode): void;
}

export class ModeManager {
  private active: Mode | null = null;
  private stopWatching: (() => void) | null = null;
  /** Goes up with every enter and exit, so a mode that was still loading is not entered late. */
  private turn = 0;

  constructor(
    private readonly ctx: ModeContext,
    private readonly options: ManagerOptions = {},
  ) {}

  get current(): Mode | null {
    return this.active;
  }

  /**
   * Enter a mode once the data it starts with has loaded (docs/DESIGN.md section 13.2). The
   * mode itself is entered in one go, as before; only the wait comes first. Rejects when the
   * data cannot be loaded.
   */
  async enterWhenReady(mode: Mode): Promise<void> {
    const turn = ++this.turn;
    const wait = this.ctx.session.scenario.store.ensure(() => enterNeeds(mode, this.ctx));
    if (wait) {
      await wait;
      // Something else was entered, or the map was left, while this was loading.
      if (turn !== this.turn) return;
    }
    this.enter(mode);
  }

  enter(mode: Mode): void {
    if (this.active) this.exit();
    this.turn++;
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
    this.turn++;
    const mode = this.active;
    if (!mode) return;
    this.active = null;
    this.stopWatching?.();
    this.stopWatching = null;
    mode.exit();
    this.ctx.announcer.clear();
  }
}
