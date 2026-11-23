// The mode contract (docs/DESIGN.md section 3).
// A mode chooses commands, binds them to inputs and phrases their results. On enter it attaches
// everything it needs; on exit it removes all of it.

import type { Announcer } from '../a11y/announcer';
import type { CommandRegistry } from '../commands/registry';
import type { CommandId, CommandResult, InputProfileId } from '../commands/types';
import type { Binding } from '../input/profiles';
import type { MapSurface } from '../map/surface';
import type { Session } from '../session/session';
import type { SettingsStore } from '../session/settings';

export interface ModeContext {
  session: Session;
  registry: CommandRegistry;
  announcer: Announcer;
  surface: MapSurface;
  settings: SettingsStore;
  /** The element that holds keyboard focus while the mode runs. Bindings listen here only. */
  host: HTMLElement;
  /** True when the mode runs inside an embedded map on a page, not on the full-screen stage. */
  embedded: boolean;
}

/** How a mode behaves inside an embedded map on a page (AGENTS.md, architecture rule 6). */
export interface EmbeddedBehavior {
  /** Read and shown before the user enters the map. No keys are captured until they do. */
  hint: string;
}

/** The mode's choice in each of the five layers (docs/DESIGN.md section 1). */
export interface FiveLayers {
  structure: string;
  navigation: string;
  description: string;
  input: string;
  visual: string;
}

export interface Mode {
  id: string;
  label: string;
  /** One or two plain sentences for the explainer page. */
  summary: string;
  layers: FiveLayers;
  /** Core and extension commands this mode exposes. Every binding names one of these. */
  commands: CommandId[];
  /** Input to command, per input profile. */
  bindings: Binding[];
  /** The text to announce for a result, or null to stay silent. */
  announce(result: CommandResult, ctx: ModeContext): string | null;
  /** Attach bindings, set the initial focus, announce entry. */
  enter(ctx: ModeContext): void;
  /** Remove everything enter() added. */
  exit(): void;
  /** The current binding context, matched against Binding.when. */
  context?(): string | undefined;
  /** Short spoken help for an input profile. */
  help(profile: InputProfileId): string;
  embedded?: EmbeddedBehavior;
}

export type ModeFactory = () => Mode;
