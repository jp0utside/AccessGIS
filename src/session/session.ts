// Navigation state shared by commands: the scenario, the focus layer, the focus and its history.
// It only reads the decoration files; it never does spatial work.

import { layerDef } from '../data/catalog';
import type { FeatureFacts } from '../commands/types';
import type {
  FeatureId,
  FeatureRef,
  LayerData,
  NeighborLink,
  OrderKind,
  OrderSequence,
  ScenarioData,
} from '../data/types';

export const DEFAULT_STEP_M = 2000;

export class Session {
  layerId: string;
  focusId: FeatureId | null = null;
  /** When set, focus.next and focus.prev step through this list instead of the whole layer. */
  scope: FeatureId[] | null = null;
  stepM = DEFAULT_STEP_M;
  /** Which of the layer's orders focus.next and focus.prev follow. Set from the settings. */
  orderKind: OrderKind = 'reading';
  private readonly history: FeatureRef[] = [];

  constructor(readonly scenario: ScenarioData) {
    this.layerId = scenario.defaultFocusLayer;
  }

  get layer(): LayerData {
    return this.layerOf(this.layerId);
  }

  layerOf(id: string): LayerData {
    const layer = this.scenario.layers.get(id);
    if (!layer) throw new Error('Layer not in scenario: ' + id);
    return layer;
  }

  has(id: FeatureId, layerId = this.layerId): boolean {
    return this.scenario.layers.get(layerId)?.features.has(id) ?? false;
  }

  /** The current order of a layer: its cells, rows and steps. */
  sequence(layerId = this.layerId): OrderSequence {
    return this.layerOf(layerId).order.sequences[this.orderKind];
  }

  /** Ids of one layer put in that layer's current order. */
  inOrder(ids: readonly FeatureId[], layerId = this.layerId): FeatureId[] {
    const at = new Map(this.sequence(layerId).order.map((id, i) => [id, i]));
    return [...ids].sort((a, b) => (at.get(a) ?? 0) - (at.get(b) ?? 0));
  }

  /**
   * The children of a feature in each child layer that has some, in the scenario's order of
   * child layers. Read from hierarchy.json.
   */
  childrenOf(id: FeatureId, layerId = this.layerId): { layerId: string; ids: FeatureId[] }[] {
    const hierarchy = this.layerOf(layerId).hierarchy;
    const entry = hierarchy.features[String(id)];
    return hierarchy.childLayers
      .map((child) => ({ layerId: child, ids: entry?.children[child] ?? [] }))
      .filter((c) => c.ids.length > 0);
  }

  /** The ids focus.next and focus.prev move through. */
  orderIds(): FeatureId[] {
    return this.scope ?? this.sequence().order;
  }

  facts(id: FeatureId, layerId = this.layerId): FeatureFacts {
    const layer = this.layerOf(layerId);
    const entry = layer.features.get(id);
    if (!entry) throw new Error('Feature ' + id + ' not in ' + layerId);
    return {
      layerId,
      id,
      label: entry.label,
      noun: layerDef(layerId).noun.one,
      point: entry.point,
      bbox: entry.bbox,
      context: layer.context.features[String(id)] ?? null,
    };
  }

  focusFacts(): FeatureFacts | null {
    return this.focusId === null ? null : this.facts(this.focusId);
  }

  /** The precomputed link from one feature to another, if the neighbor file has one. */
  linkBetween(from: FeatureId, to: FeatureId): NeighborLink | null {
    const entry = this.layer.neighbors.features[String(from)];
    if (!entry) return null;
    const all = [...Object.values(entry.sectors), ...(entry.borders ?? []), ...entry.adjacent];
    return all.find((l) => l.id === to) ?? null;
  }

  setFocus(id: FeatureId | null, remember = true): void {
    if (remember && this.focusId !== null && this.focusId !== id) {
      this.history.push({ layerId: this.layerId, id: this.focusId });
      if (this.history.length > 50) this.history.shift();
    }
    this.focusId = id;
  }

  popHistory(): FeatureRef | null {
    return this.history.pop() ?? null;
  }

  setLayer(id: string): void {
    this.layerOf(id);
    this.layerId = id;
    this.scope = null;
    this.focusId = null;
  }
}
