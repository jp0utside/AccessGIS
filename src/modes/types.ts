// The mode contract (docs/DESIGN.md section 3).
// A mode chooses commands, binds them to inputs and phrases their results. On enter it attaches
// everything it needs; on exit it removes all of it.

import type { Announcer } from '../a11y/announcer';
import type { CommandRegistry } from '../commands/registry';
import type {
  CommandArgs,
  CommandId,
  CommandResult,
  Fact,
  InputProfileId,
} from '../commands/types';
import type { Need } from '../data/store';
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

/** One line of the list mode's list: a feature, with its place among the others in words. */
export interface ListItem {
  id: FeatureId;
  /** "Belmont Library, Belmont, 1.2 miles south of the previous". */
  text: string;
  /** (M4) The item's number in the whole list, starting at 1. */
  number: number;
}

export interface ListGroup {
  id: string;
  /** The header above the group, or null when the list has no headers. */
  header: string | null;
  /** The number of the group's first item in the whole list, starting at 1. */
  start: number;
  /**
   * The items of the group whose facts have loaded. In a large layer the lines arrive cell by
   * cell (docs/DESIGN.md section 13.2), so this can be fewer than `count` for a moment.
   */
  items: ListItem[];
  /** (M4) How many items the group has in all. */
  count: number;
}

export interface ListContent {
  /** "Libraries, in reading order". */
  title: string;
  groups: ListGroup[];
  /** (M4) Set while lines are still loading: how many are here, out of how many. */
  loading?: { loaded: number; total: number };
}

/**
 * (M3) The list beside the map, for the list mode. Like the details panel, the page owns the
 * elements; a mode only says what the list holds, which item is the current one, and whether
 * the list, the map or both are shown.
 */
export interface ListView {
  show(content: ListContent | null): void;
  setCurrent(id: FeatureId | null): void;
  /** Null: no mode is using the list, so the page shows the map as usual. */
  setView(view: 'both' | 'list' | 'map' | null): void;
}

export const NULL_LIST: ListView = {
  show: () => undefined,
  setCurrent: () => undefined,
  setView: () => undefined,
};

export interface ModeContext {
  session: Session;
  registry: CommandRegistry;
  announcer: Announcer;
  surface: MapSurface;
  panel: InfoPanel;
  /** (M3) The list beside the map. Only the list mode uses it. */
  list?: ListView;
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
  // With a filter on, a place that does not pass it is not a place to start at.
  return id !== undefined && id !== null && ctx.session.has(id) && ctx.session.passes(id)
    ? id
    : null;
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
  /**
   * (M4) Data the mode reads about a feature it shows as the focus, beyond the feature's own
   * facts: the arrow picker reads its neighbors, the list the item before it. Decoration is
   * loaded when it is needed (docs/DESIGN.md section 13.2), and this is how a mode says what
   * it needs. Called before the mode is entered too, so it uses the context it is given.
   */
  focusNeeds?(layerId: string, id: FeatureId, ctx: ModeContext): Need[];
  /**
   * (M4) Data the mode reads when one of its own commands runs, when it is entered ("enter"),
   * and what its next steps are likely to read, to load ahead of time ("ahead"). A function
   * here must not fail on data that has not arrived: it names what it can tell so far, and is
   * asked again after each load.
   */
  needs?(what: CommandId | 'enter' | 'ahead', args: CommandArgs, ctx: ModeContext): Need[];
}

export type ModeFactory = () => Mode;
