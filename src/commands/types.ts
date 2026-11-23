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
] as const;

/** Extension commands are namespaced by the mode that owns them. */
export const EXTENSION_COMMANDS = [
  // segmentation
  'cell.next',
  'cell.prev',
  'cell.enter',
  'cell.exit',
  // direction
  'neighbor.cycle',
  'neighbor.go',
  // focus-region
  'region.move',
  'region.resize',
  'region.open',
  'region.scan',
  'region.act',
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
}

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
  | 'bad-arguments';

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
    })
  | (Base & { kind: 'blocked'; reason: BlockedReason; direction?: Direction8 })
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
  | (Base & { kind: 'cell'; cell: CellFacts; wrapped: boolean })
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
    })
  | (Base & {
      kind: 'region';
      action: 'moved' | 'resized';
      direction?: Direction8;
      movedM?: number;
      widthM: number;
      bbox: BBox;
    })
  | (Base & { kind: 'pending'; what: 'region-query' })
  | (Base & {
      kind: 'regionListed';
      count: number;
      exceededLimit: boolean;
      noun: Noun;
      /** Listed features that are also in the snapshot, so they can be stepped through. */
      features: FeatureFacts[];
      /** Names from the live response, in service order. */
      names: string[];
    })
  | (Base & { kind: 'scanItem'; label: string; index: number; total: number });

export type ResultKind = CommandResult['kind'];

export type InputProfileId = 'keyboard' | 'switch2';

/** Which physical input caused a command, for counting inputs per task. */
export interface InputSource {
  profile: InputProfileId;
  input: string;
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
}

export type CommandHandler = (args: CommandArgs) => CommandResult;
