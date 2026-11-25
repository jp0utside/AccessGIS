// The shared command vocabulary and the typed results commands return.
// docs/DESIGN.md section 2. Keep this file and the design in step.

import type { BBox, ContextEntry, Direction8, FeatureId, LonLat } from '../data/types';

export const CORE_COMMANDS = [
  'focus.next',
  'focus.prev',
  'focus.neighbor',
  'focus.parent',
  'focus.child',
  'focus.jumpTo',
  'focus.back',
  'info.describe',
  'info.whereAmI',
  'info.overview',
  'info.around',
  'info.containedBy',
  'view.zoom',
  'view.pan',
  'view.fitFocus',
  'view.setStep',
  'layer.select',
  'layer.next',
  'filter.set',
  'filter.clear',
  'mode.help',
  'mode.settings',
  'mode.exit',
  // The command menu (docs/DESIGN.md section 2).
  'menu.open',
  'menu.close',
  'menu.next',
  'menu.prev',
  'menu.select',
  'menu.pin',
  // One-switch auto-scan.
  'scan.toggle',
  'scan.speed',
] as const;

/** Extension commands are namespaced by the mode that owns them. */
export const EXTENSION_COMMANDS = [
  // segmentation
  'cell.next',
  'cell.prev',
  'cell.enter',
  'cell.exit',
  // arrow-picker
  'arrow.next',
  'arrow.prev',
  'arrow.go',
  // focus-region
  'region.move',
  'region.resize',
  'region.open',
  'region.scan',
  'region.act',
  // list
  'list.nextGroup',
  'list.prevGroup',
  'list.first',
  'list.last',
  'list.view',
] as const;

export type CoreCommandId = (typeof CORE_COMMANDS)[number];
export type ExtensionCommandId = (typeof EXTENSION_COMMANDS)[number];
export type CommandId = CoreCommandId | ExtensionCommandId;

export type DescribeLevel = 'short' | 'standard' | 'full';

export interface CommandArgs {
  direction?: Direction8;
  level?: DescribeLevel;
  id?: FeatureId;
  layerId?: string;
  /** view.zoom: 'in' or 'out'. */
  dir?: 'in' | 'out';
  /** region.resize: +1 grows, -1 shrinks. */
  delta?: number;
  /** view.setStep: meters. */
  size?: number;
  /** menu.select and menu.pin: act on this item instead of the one the cursor is on. */
  itemId?: string;
  /** menu.open: the page to open on. */
  page?: string;
}

/** Facts about one feature, taken from the snapshot and decoration files. */
export interface FeatureFacts {
  layerId: string;
  id: FeatureId;
  label: string;
  noun: string;
  point: LonLat;
  bbox: BBox;
  context: ContextEntry | null;
}

export interface Fact {
  /** Empty when the value is said alone. */
  label: string;
  value: string;
}

export interface CellFacts {
  id: string;
  /** 1-based position among the non-empty cells. */
  index: number;
  total: number;
  count: number;
  places: string[];
  bbox: BBox;
  viewBbox: BBox;
  center: LonLat;
  /** Row of cells, counted from the top, starting at 1. */
  gridRow: number;
}

/** One row of the command menu as it is shown and said. */
export interface MenuItemFacts {
  id: string;
  label: string;
  /** The current value, for a setting. */
  value?: string;
  pinned?: boolean;
}

/** The whole state of the command menu after a menu command. Views draw from this. */
export interface MenuFacts {
  open: boolean;
  page: string;
  title: string;
  /** Pinned items first, then the rest, in the order they are scanned. */
  items: MenuItemFacts[];
  pinnedCount: number;
  /** Index into items of the item the cursor is on, or -1. */
  index: number;
}

/**
 * A group of arrows in two-step scanning: a compass direction, or "here" for places at the
 * very spot of the focused one, which have no direction.
 */
export type ArrowGroupKey = Direction8 | 'here';

export type BlockedReason =
  | 'not-available'
  | 'empty'
  | 'no-focus'
  | 'no-neighbor'
  | 'no-history'
  | 'unknown-feature'
  | 'unknown-layer'
  | 'no-candidate'
  | 'not-in-cell'
  | 'already-in-cell'
  | 'edge'
  | 'min-size'
  | 'max-size'
  | 'no-results'
  | 'query-failed'
  // (M4) A file the command reads could not be loaded.
  | 'load-failed'
  | 'bad-arguments'
  | 'menu-closed'
  | 'not-scanning'
  | 'cannot-pin'
  // Zone navigation (focus.parent, focus.child).
  | 'no-parent-layer'
  | 'no-parent'
  | 'no-child-layer'
  | 'no-children'
  // The list mode.
  | 'no-groups';

interface Base {
  command: CommandId;
}

export interface Noun {
  one: string;
  many: string;
}

export type CommandResult =
  | (Base & {
      kind: 'moved';
      via: 'order' | 'neighbor' | 'jump' | 'back';
      from: FeatureFacts | null;
      to: FeatureFacts;
      distanceM?: number;
      bearingDeg?: number;
      direction?: Direction8;
      position?: { index: number; total: number };
      wrapped?: boolean;
      /** Attribute facts, when the mode shows full information on landing. */
      attributes?: Fact[];
      /** How many ways lead on from the new place (arrows in the arrow picker). */
      choices?: number;
    })
  | (Base & {
      kind: 'blocked';
      reason: BlockedReason;
      direction?: Direction8;
      /** The place the command was about, when the text should name it. */
      about?: string;
      /** The kind of thing that was missing, when the text should name it. */
      noun?: Noun;
    })
  | (Base & {
      // focus.parent and focus.child: the focus moved to another layer of the hierarchy.
      kind: 'level';
      direction: 'up' | 'down';
      from: FeatureFacts;
      to: FeatureFacts;
      layerId: string;
      layerName: string;
      noun: Noun;
      /** Where `to` is among its siblings, or in its whole layer when it has no parent. */
      position: { index: number; total: number };
      /** The zone `to` and its siblings are in, or null at the top level. */
      within: FeatureFacts | null;
      /** What is inside `to`, per child layer that has something. */
      inside: { layerId: string; noun: Noun; count: number }[];
      /** focus.child only: what else is inside the zone that was left, in other layers. */
      also: { layerId: string; noun: Noun; count: number }[];
      /** How many ways lead on from the new place (arrows in the arrow picker). */
      choices?: number;
    })
  | (Base & { kind: 'described'; feature: FeatureFacts; level: DescribeLevel; attributes: Fact[] })
  | (Base & {
      kind: 'where';
      feature: FeatureFacts;
      zones: { layerId: string; noun: string; names: string[] }[];
    })
  | (Base & {
      kind: 'overview';
      layerName: string;
      noun: Noun;
      count: number;
      cellCount: number;
      top: string[];
      basis: 'population' | 'area' | 'distance-from-center';
    })
  | (Base & {
      kind: 'layerChanged';
      layerId: string;
      layerName: string;
      noun: Noun;
      count: number;
      focus: FeatureFacts | null;
    })
  | (Base & {
      kind: 'view';
      action: 'zoom' | 'pan' | 'fit' | 'step';
      dir?: 'in' | 'out';
      direction?: Direction8;
      stepM?: number;
      target?: FeatureFacts;
    })
  | (Base & { kind: 'help' })
  | (Base & { kind: 'exit' })
  | (Base & { kind: 'cell'; cell: CellFacts; wrapped: boolean; rowChanged: boolean })
  | (Base & { kind: 'cellEntered'; cell: CellFacts; first: FeatureFacts })
  | (Base & { kind: 'cellExited'; cell: CellFacts })
  | (Base & {
      kind: 'candidate';
      target: FeatureFacts;
      direction: Direction8;
      distanceM: number;
      bearingDeg: number;
      index: number;
      total: number;
      /**
       * Set in two-step scanning: the arrow is one of the arrows of this compass group, and
       * index and total count inside the group.
       */
      group?: ArrowGroupKey;
    })
  | (Base & {
      // Two-step arrow scanning, step 1: a compass direction that has arrows.
      kind: 'arrowGroup';
      direction: ArrowGroupKey;
      /** How many arrows point this way. */
      count: number;
      /** The places they lead to, clockwise. */
      names: string[];
      index: number;
      total: number;
    })
  | (Base & {
      kind: 'region';
      action: 'moved' | 'resized';
      direction?: Direction8;
      movedM?: number;
      widthM: number;
      bbox: BBox;
    })
  // The command has not run yet. region-query: the focus region asked the county service.
  // data (M4): files the command reads are still loading; it runs when they have arrived, and
  // its real result follows as a deferred log entry.
  | (Base & { kind: 'pending'; what: 'region-query' | 'data' })
  | (Base & {
      kind: 'regionListed';
      count: number;
      exceededLimit: boolean;
      /** How many are in the region in all, when the list was cut short and that is known. */
      total?: number | null;
      noun: Noun;
      /** Listed features that are also in the snapshot, so they can be stepped through. */
      features: FeatureFacts[];
      /** Names from the live response, in service order. */
      names: string[];
    })
  | (Base & { kind: 'scanItem'; label: string; index: number; total: number })
  | (Base & {
      kind: 'around';
      feature: FeatureFacts;
      layerId: string;
      layerName: string;
      noun: Noun;
      items: { label: string; distanceM: number; bearingDeg: number }[];
    })
  | (Base & {
      kind: 'containedBy';
      feature: FeatureFacts;
      zones: { layerId: string; noun: string; names: string[] }[];
    })
  | (Base & {
      kind: 'menu';
      action: 'opened' | 'closed' | 'item' | 'page' | 'changed' | 'pinned' | 'unpinned' | 'note';
      menu: MenuFacts;
      /** The item the action was about. */
      item?: MenuItemFacts;
      /** Extra text for the action, already phrased by the menu from its own facts. */
      note?: string;
    })
  | (Base & { kind: 'scan'; action: 'paused' | 'resumed' | 'speed'; scanMs: number })
  // The list mode: what is shown changed (the list, the map, or both).
  | (Base & { kind: 'listView'; view: 'both' | 'list' | 'map'; focus: FeatureFacts | null });

export type ResultKind = CommandResult['kind'];

export type InputProfileId = 'keyboard' | 'switch2' | 'switch1';

/** Which input caused a command, for counting inputs per task. */
export interface InputSource {
  profile: InputProfileId;
  /** The input token: a key name, "switch1", "switch2", "pointer", or "scan" for a scan tick. */
  input: string;
  /** Set when a press pattern, not a plain press, ran the command. */
  pattern?: 'long-hold' | 'multi-press';
  /** For a multi-press pattern: how many presses made it up. */
  presses?: number;
  /** True for the auto-scan timer: the command ran with no physical input. */
  auto?: boolean;
}

/** A physical press the input timing settings dropped. */
export interface IgnoredPress {
  t: number;
  source: InputSource;
  reason: 'debounce' | 'too-short';
}

export interface LogEntry {
  seq: number;
  /** Milliseconds since the epoch. */
  t: number;
  command: CommandId;
  args: CommandArgs;
  result: CommandResult;
  source: InputSource | null;
  /** True for results that arrive after the command returned (for example a live query). */
  deferred: boolean;
  /**
   * (M4) For a deferred result of a command that waited for data: the input that asked for
   * it. `source` stays null there, so that the press is counted once, on the pending entry.
   */
  origin?: InputSource | null;
}

export type CommandHandler = (args: CommandArgs) => CommandResult;
