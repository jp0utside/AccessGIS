// The mode contract (docs/DESIGN.md section 3).
// A mode chooses commands, binds them to inputs and phrases their results. On enter it attaches
// everything it needs; on exit it removes all of it.

import type { Announcer } from '../a11y/announcer';
import type { CommandRegistry } from '../commands/registry';
import type { CommandId, CommandResult, Fact, InputProfileId } from '../commands/types';
import type { FeatureId } from '../data/types';
import type { Binding } from '../input/profiles';
import type { MapSurface } from '../map/surface';
import type { MenuController, MenuItemDef } from '../menu/menu';
import type { Session } from '../session/session';
import type { SettingsStore } from '../session/settings';

/** What the details panel shows: a small heading, a title and rows of facts. */
export interface PanelContent {
  kicker: string;
  title: string;
  rows: Fact[];
}

/**
 * The details panel beside the map. It shows in text what the map shows in marks, for example
 * the target of the arrow on offer. The page owns the element; a mode only says what to show.
 */
export interface InfoPanel {
  show(content: PanelContent | null): void;
}

export const NULL_PANEL: InfoPanel = { show: () => undefined };

export interface ModeContext {
  session: Session;
  registry: CommandRegistry;
  announcer: Announcer;
  surface: MapSurface;
  panel: InfoPanel;
  /** The command menu. Its commands are registered while a mode runs. */
  menu: MenuController;
  settings: SettingsStore;
  /** The element that holds keyboard focus while the mode runs. Bindings listen here only. */
  host: HTMLElement;
  /** True when the mode runs inside an embedded map on a page, not on the full-screen stage. */
  embedded: boolean;
  /**
   * (M3) Start the mode at this feature of the session's layer, instead of where the mode
   * would start by itself. Benchmark tasks use it so every mode starts from the same place.
   * A mode with no feature focus (the focus region) centers itself on the feature.
   */
  start?: FeatureId | null;
}

/** The feature a mode was asked to start at, when it is in the session's layer. */
export function startFeature(ctx: ModeContext): FeatureId | null {
  const id = ctx.start;
  return id !== undefined && id !== null && ctx.session.has(id) ? id : null;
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
  /** Commands of this mode to offer on the command menu, for the current state. */
  menuItems?(): MenuItemDef[];
  /** How a switch user opens the command menu in this mode, in a few words, for the menu card. */
  menuAccess?: string;
  embedded?: EmbeddedBehavior;
}

export type ModeFactory = () => Mode;
