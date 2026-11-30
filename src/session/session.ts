// Navigation state shared by commands: the scenario, the focus layer, the focus and its history.
// It only reads the decoration files; it never does spatial work.

import { layerDef } from '../data/catalog';
import type { FeatureFacts, FilterState } from '../commands/types';
import type { ActiveFilter } from '../filter/filter';
import type {
  FeatureId,
  FeatureRef,
  LayerData,
  Hop,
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
  /**
   * (M4) The filter that is on, or null. It narrows the focus layer: every order, every cell
   * and every step is then of the features that pass it (docs/DESIGN.md section 13.3).
   */
  private active: ActiveFilter | null = null;
  private readonly narrowed = new Map<OrderKind, OrderSequence>();
  private readonly places = new WeakMap<OrderSequence, Map<FeatureId, number>>();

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

  /**
   * True when the layer has this feature. It is answered from the layer's order, which lists
   * every feature, so it is right for a feature whose own facts have not loaded yet.
   */
  has(id: FeatureId, layerId = this.layerId): boolean {
    return this.scenario.layers.get(layerId)?.order.features[String(id)] !== undefined;
  }

  /** True when a feature's own facts (name, place, attributes) have loaded. */
  isLoaded(id: FeatureId, layerId = this.layerId): boolean {
    return this.scenario.layers.get(layerId)?.features.has(id) ?? false;
  }

  /**
   * The city a feature is in, or failing that its district: the name a list groups it under.
   * A split layer has this for every feature in its order file; the others in context.json.
   */
  zoneName(id: FeatureId, layerId = this.layerId): string | null {
    const layer = this.layerOf(layerId);
    const zones = layer.order.zones;
    if (zones) {
      let at = this.zoneIndex.get(layer.order);
      if (!at || at.size !== layer.order.order.length) {
        at = new Map(layer.order.order.map((featureId, i) => [featureId, zones.of[i] ?? -1]));
        this.zoneIndex.set(layer.order, at);
      }
      return zones.names[at.get(id) ?? -1] ?? null;
    }
    const context = layer.context.features[String(id)];
    return context?.city?.name ?? context?.district?.name ?? null;
  }
  private readonly zoneIndex = new WeakMap<object, Map<FeatureId, number>>();

  get filter(): ActiveFilter | null {
    return this.active;
  }

  /** Put a filter on the focus layer, or take it off with null. */
  setFilter(filter: ActiveFilter | null): void {
    this.active = filter;
    this.narrowed.clear();
    // Brothers and sisters, or a list of results, were of the layer as it was.
    this.scope = null;
  }

  /** True when a feature of the focus layer passes the filter, or no filter is on. */
  passes(id: FeatureId): boolean {
    return this.active === null || this.active.ids.has(id);
  }

  /** The filter that is on, as a command result carries it. */
  filterState(filter: ActiveFilter | null = this.active): FilterState | null {
    if (!filter) return null;
    return {
      spec: filter.spec,
      facts: filter.facts,
      count: filter.ids.size,
      total: this.layer.count,
      noun: layerDef(this.layerId).noun,
    };
  }

  /** The order of a layer as the build step made it, whatever filter is on. */
  baseSequence(layerId = this.layerId): OrderSequence {
    return this.layerOf(layerId).order.sequences[this.orderKind];
  }

  /**
   * The current order of a layer: its cells, rows and steps. With a filter on, the focus
   * layer's order holds only the features that pass, and only the cells that have some.
   */
  sequence(layerId = this.layerId): OrderSequence {
    const base = this.baseSequence(layerId);
    const filter = this.active;
    if (!filter || layerId !== this.layerId) return base;
    let narrowed = this.narrowed.get(this.orderKind);
    // The order of a layer arrives in one piece, so one built before it loaded is empty.
    if (!narrowed || (narrowed.order.length === 0 && base.order.length > 0)) {
      const rows: OrderSequence['rows'] = {};
      const cells = base.cells.filter((cell) => {
        const kept = (base.rows[cell] ?? [])
          .map((row) => row.filter((id) => filter.ids.has(id)))
          .filter((row) => row.length > 0);
        if (kept.length > 0) rows[cell] = kept;
        return kept.length > 0;
      });
      narrowed = {
        cells,
        rows,
        order: base.order.filter((id) => filter.ids.has(id)),
        // The steps are the layer's own: see hop().
        next: base.next,
        prev: base.prev,
      };
      this.narrowed.set(this.orderKind, narrowed);
    }
    return narrowed;
  }

  /**
   * The distance and direction of a step from one feature to another, when the build step
   * measured it: that is, when the two follow each other in the layer's own order. With a
   * filter on, two features that follow each other only because the ones between them were
   * filtered out have no measured step, and nothing is worked out here in its place.
   */
  hop(from: FeatureId, to: FeatureId, forward: boolean): Hop | null {
    const base = this.baseSequence();
    let at = this.places.get(base);
    if (!at || at.size !== base.order.length) {
      at = new Map(base.order.map((id, i) => [id, i]));
      this.places.set(base, at);
    }
    const a = at.get(from);
    const b = at.get(to);
    const n = base.order.length;
    if (a === undefined || b === undefined) return null;
    if ((a + (forward ? 1 : -1) + n) % n !== b) return null;
    return (forward ? base.next : base.prev)[String(from)] ?? null;
  }

  /** Ids of one layer put in that layer's current order. */
  inOrder(ids: readonly FeatureId[], layerId = this.layerId): FeatureId[] {
    const at = new Map(this.baseSequence(layerId).order.map((id, i) => [id, i]));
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
    // Not loaded is a mistake in what the command said it needs (src/data/needs.ts).
    if (!entry)
      throw new Error('Feature ' + id + ' of ' + layerId + ' is not loaded, or not there');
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

  /** Where focus.back would go: the last place of this layer in the history. */
  peekHistory(): FeatureRef | null {
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i]!.layerId === this.layerId) return this.history[i]!;
    }
    return null;
  }

  setLayer(id: string): void {
    this.layerOf(id);
    this.layerId = id;
    this.scope = null;
    this.focusId = null;
    // A filter is of one layer.
    this.active = null;
    this.narrowed.clear();
  }
}
