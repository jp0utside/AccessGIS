// Handlers for the core commands. They change the session and return facts; they never
// announce, draw or compute spatial facts. Everything spatial comes from the decoration files.

import { layerDef } from '../data/catalog';
import { resolveFilter } from '../filter/filter';
import type { Session } from '../session/session';
import type { CommandRegistry } from './registry';
import type { FeatureId } from '../data/types';
import type {
  CommandArgs,
  CommandId,
  CommandResult,
  DescribeLevel,
  Fact,
  FeatureFacts,
} from './types';

const formatValue = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return value;
};

/** The attribute facts of a feature at a description level, read from the snapshot. */
export function describeFacts(
  session: Session,
  id: FeatureId,
  level: DescribeLevel,
  layerId = session.layerId,
): Fact[] {
  if (level === 'short') return [];
  const props = session.layerOf(layerId).features.get(id)?.properties ?? {};
  return layerDef(layerId)
    .describe[level].map((s) => ({ label: s.label, value: formatValue(props[s.field]) }))
    .filter((f) => f.value !== '');
}

/** Core commands that are in the vocabulary but not built yet. They report "not available". */
export const NOT_YET_AVAILABLE: CommandId[] = [];

/**
 * Core commands whose handlers belong to a running mode, not to the session: they need its
 * scan timer or its command menu. src/modes/base.ts registers them.
 */
export const REGISTERED_BY_MODE: CommandId[] = [
  'scan.toggle',
  'scan.speed',
  'mode.settings',
  'menu.open',
  'menu.close',
  'menu.next',
  'menu.prev',
  'menu.select',
  'menu.pin',
];

/**
 * (M4) Core commands whose handler belongs to the page: `find.open` moves to the page's "Find
 * by name" field, so the page that has the field registers it (src/find/find.ts).
 */
export const REGISTERED_BY_PAGE: CommandId[] = ['find.open'];

export function registerCoreCommands(registry: CommandRegistry, session: Session): () => void {
  const step = (command: 'focus.next' | 'focus.prev'): CommandResult => {
    const ids = session.orderIds();
    if (ids.length === 0) return { kind: 'blocked', command, reason: 'empty' };
    const forward = command === 'focus.next';
    const current = session.focusId === null ? -1 : ids.indexOf(session.focusId);
    let next: number;
    let wrapped = false;
    if (current === -1) next = forward ? 0 : ids.length - 1;
    else {
      next = current + (forward ? 1 : -1);
      if (next >= ids.length) {
        next = 0;
        wrapped = true;
      } else if (next < 0) {
        next = ids.length - 1;
        wrapped = true;
      }
    }
    const from = session.focusFacts();
    const toId = ids[next]!;
    // The step's distance and bearing were computed in the build step, for the layer's order
    // or for a neighbor link. A step that only a filter made has neither, and says neither.
    const hop = from && !session.scope ? session.hop(from.id, toId, forward) : null;
    const link = from ? (hop ?? (session.scope ? session.linkBetween(from.id, toId) : null)) : null;
    session.setFocus(toId);
    return {
      kind: 'moved',
      command,
      via: 'order',
      from,
      to: session.facts(toId),
      position: { index: next + 1, total: ids.length },
      wrapped,
      ...(link ? { distanceM: link.distanceM, bearingDeg: link.bearingDeg } : {}),
    };
  };

  function changeLayer(command: 'layer.select' | 'layer.next', layerId?: string): CommandResult {
    if (!layerId || !session.scenario.layers.has(layerId))
      return { kind: 'blocked', command, reason: 'unknown-layer' };
    const filterCleared = session.filter !== null;
    session.setLayer(layerId);
    const first = session.sequence().order[0];
    if (first !== undefined) session.setFocus(first, false);
    const def = layerDef(layerId);
    return {
      kind: 'layerChanged',
      command,
      layerId,
      layerName: def.name,
      noun: def.noun,
      count: session.layer.count,
      focus: session.focusFacts(),
      ...(filterCleared ? { filterCleared } : {}),
    };
  }

  /**
   * Move the focus to a feature of another layer of the hierarchy (focus.parent, focus.child).
   * The new place is announced with its level: where it is among the zones of its own parent,
   * or in its whole layer when it has none. Next and previous then step through those siblings.
   */
  function toLevel(
    command: 'focus.parent' | 'focus.child',
    direction: 'up' | 'down',
    from: FeatureFacts,
    layerId: string,
    id: FeatureId,
    also: { layerId: string; ids: FeatureId[] }[] = [],
  ): CommandResult {
    const counts = (list: { layerId: string; ids: FeatureId[] }[]) =>
      list.map((c) => ({
        layerId: c.layerId,
        noun: layerDef(c.layerId).noun,
        count: c.ids.length,
      }));
    const filterCleared = session.filter !== null;
    session.setLayer(layerId);
    const hierarchy = session.layer.hierarchy;
    const parentId = hierarchy.features[String(id)]?.parent ?? null;
    let position: { index: number; total: number };
    let within: FeatureFacts | null = null;
    if (hierarchy.parentLayer && parentId !== null) {
      // Siblings: the other children of the same zone, in the layer's order.
      const siblings = session.inOrder(
        session.layerOf(hierarchy.parentLayer).hierarchy.features[String(parentId)]?.children[
          layerId
        ] ?? [id],
      );
      session.scope = siblings;
      position = { index: siblings.indexOf(id) + 1, total: siblings.length };
      within = session.facts(parentId, hierarchy.parentLayer);
    } else {
      const order = session.sequence().order;
      position = { index: order.indexOf(id) + 1, total: order.length };
    }
    session.setFocus(id, false);
    const def = layerDef(layerId);
    return {
      kind: 'level',
      command,
      direction,
      from,
      to: session.facts(id),
      layerId,
      layerName: def.name,
      noun: def.noun,
      position,
      within,
      inside: counts(session.childrenOf(id)),
      also: counts(also),
      ...(filterCleared ? { filterCleared } : {}),
    };
  }

  const handlers: Partial<Record<CommandId, (args: CommandArgs) => CommandResult>> = {
    'focus.next': () => step('focus.next'),
    'focus.prev': () => step('focus.prev'),

    'focus.neighbor': ({ direction }) => {
      const command = 'focus.neighbor';
      if (!direction) return { kind: 'blocked', command, reason: 'bad-arguments' };
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      const link = session.layer.neighbors.features[String(from.id)]?.sectors[direction];
      if (!link) return { kind: 'blocked', command, reason: 'no-neighbor', direction };
      session.setFocus(link.id);
      return {
        kind: 'moved',
        command,
        via: 'neighbor',
        from,
        to: session.facts(link.id),
        direction,
        distanceM: link.distanceM,
        bearingDeg: link.bearingDeg,
      };
    },

    'focus.parent': () => {
      const command = 'focus.parent';
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      const hierarchy = session.layer.hierarchy;
      const noun = layerDef(session.layerId).noun;
      if (!hierarchy.parentLayer)
        return { kind: 'blocked', command, reason: 'no-parent-layer', noun };
      // The zone that holds this feature's label point, found in the build step.
      const parent = hierarchy.features[String(from.id)]?.parent ?? null;
      if (parent === null) {
        return {
          kind: 'blocked',
          command,
          reason: 'no-parent',
          about: from.label,
          noun: layerDef(hierarchy.parentLayer).noun,
        };
      }
      return toLevel(command, 'up', from, hierarchy.parentLayer, parent);
    },

    'focus.child': ({ layerId }) => {
      const command = 'focus.child';
      const from = session.focusFacts();
      if (!from) return { kind: 'blocked', command, reason: 'no-focus' };
      const noun = layerDef(session.layerId).noun;
      if (session.layer.hierarchy.childLayers.length === 0) {
        return { kind: 'blocked', command, reason: 'no-child-layer', noun };
      }
      const children = session.childrenOf(from.id);
      // The layer asked for, or the first child layer that has something in this zone.
      const chosen = layerId ? children.find((c) => c.layerId === layerId) : children[0];
      if (!chosen) return { kind: 'blocked', command, reason: 'no-children', about: from.label };
      const first = session.inOrder(chosen.ids, chosen.layerId)[0]!;
      return toLevel(
        command,
        'down',
        from,
        chosen.layerId,
        first,
        children.filter((c) => c !== chosen),
      );
    },

    'focus.jumpTo': ({ id, layerId }) => {
      const command = 'focus.jumpTo';
      if (id === undefined) return { kind: 'blocked', command, reason: 'bad-arguments' };
      if (layerId && layerId !== session.layerId) {
        if (!session.scenario.layers.has(layerId))
          return { kind: 'blocked', command, reason: 'unknown-layer' };
        if (!session.has(id, layerId))
          return { kind: 'blocked', command, reason: 'unknown-feature' };
        session.setLayer(layerId);
        session.setFocus(id, false);
        return { kind: 'moved', command, via: 'jump', from: null, to: session.facts(id) };
      }
      if (!session.has(id)) return { kind: 'blocked', command, reason: 'unknown-feature' };
      const from = session.focusFacts();
      session.setFocus(id);
      return { kind: 'moved', command, via: 'jump', from, to: session.facts(id) };
    },

    'focus.back': () => {
      const command = 'focus.back';
      let previous = session.popHistory();
      // History entries from another layer are skipped.
      while (previous && previous.layerId !== session.layerId) previous = session.popHistory();
      if (!previous) return { kind: 'blocked', command, reason: 'no-history' };
      const from = session.focusFacts();
      session.setFocus(previous.id, false);
      return { kind: 'moved', command, via: 'back', from, to: session.facts(previous.id) };
    },

    'info.describe': ({ level = 'standard' }) => {
      const command = 'info.describe';
      const feature = session.focusFacts();
      if (!feature) return { kind: 'blocked', command, reason: 'no-focus' };
      const attributes = describeFacts(session, feature.id, level);
      return { kind: 'described', command, feature, level, attributes };
    },

    'info.whereAmI': () => {
      const command = 'info.whereAmI';
      const feature = session.focusFacts();
      if (!feature) return { kind: 'blocked', command, reason: 'no-focus' };
      const hits = session.layer.containment.features[String(feature.id)] ?? {};
      const zones = Object.entries(hits)
        .filter(([, hit]) => hit.ids.length > 0)
        .map(([layerId, hit]) => ({
          layerId,
          noun: layerDef(layerId).noun.one,
          names: hit.ids
            .slice(0, 3)
            .map((id) => session.layerOf(layerId).features.get(id)?.label ?? '')
            .filter(Boolean),
        }));
      return { kind: 'where', command, feature, zones };
    },

    'info.overview': () => {
      const layer = session.layer;
      const def = layerDef(session.layerId);
      return {
        kind: 'overview',
        command: 'info.overview',
        layerName: def.name,
        noun: def.noun,
        count: layer.count,
        cellCount: layer.order.cells.length,
        top: layer.salience.order.slice(0, 3).map((id) => layer.features.get(id)?.label ?? ''),
        basis: layer.salience.basis,
        // The filter is said on request: here, and on the Filter row of the command menu.
        ...(session.filter ? { filter: session.filterState()! } : {}),
      };
    },

    'info.around': ({ layerId = session.layerId }) => {
      const command = 'info.around';
      const feature = session.focusFacts();
      if (!feature) return { kind: 'blocked', command, reason: 'no-focus' };
      if (!session.scenario.layers.has(layerId))
        return { kind: 'blocked', command, reason: 'unknown-layer' };
      // The nearest features were found in the build step (around.json).
      const nearest = session.layer.around.features[String(feature.id)]?.[layerId] ?? [];
      const def = layerDef(layerId);
      return {
        kind: 'around',
        command,
        feature,
        layerId,
        layerName: def.name,
        noun: def.noun,
        items: nearest.map((link) => ({
          label: session.layerOf(layerId).features.get(link.id)?.label ?? '',
          distanceM: link.distanceM,
          bearingDeg: link.bearingDeg,
        })),
      };
    },

    'info.containedBy': ({ layerId }) => {
      const command = 'info.containedBy';
      const feature = session.focusFacts();
      if (!feature) return { kind: 'blocked', command, reason: 'no-focus' };
      if (layerId && !session.scenario.layers.has(layerId))
        return { kind: 'blocked', command, reason: 'unknown-layer' };
      const hits = session.layer.containment.features[String(feature.id)] ?? {};
      const zones = Object.entries(hits)
        .filter(([zoneLayer, hit]) => hit.ids.length > 0 && (!layerId || zoneLayer === layerId))
        .map(([zoneLayer, hit]) => ({
          layerId: zoneLayer,
          noun: layerDef(zoneLayer).noun.one,
          names: hit.ids
            .map((id) => session.layerOf(zoneLayer).features.get(id)?.label ?? '')
            .filter(Boolean),
        }));
      return { kind: 'containedBy', command, feature, zones };
    },

    'view.zoom': ({ dir }) =>
      dir
        ? { kind: 'view', command: 'view.zoom', action: 'zoom', dir }
        : { kind: 'blocked', command: 'view.zoom', reason: 'bad-arguments' },

    'view.pan': ({ direction }) =>
      direction
        ? { kind: 'view', command: 'view.pan', action: 'pan', direction, stepM: session.stepM }
        : { kind: 'blocked', command: 'view.pan', reason: 'bad-arguments' },

    'view.fitFocus': () => {
      const target = session.focusFacts();
      if (!target) return { kind: 'blocked', command: 'view.fitFocus', reason: 'no-focus' };
      return { kind: 'view', command: 'view.fitFocus', action: 'fit', target };
    },

    'view.setStep': ({ size }) => {
      if (!size || size <= 0)
        return { kind: 'blocked', command: 'view.setStep', reason: 'bad-arguments' };
      session.stepM = size;
      return { kind: 'view', command: 'view.setStep', action: 'step', stepM: size };
    },

    'layer.select': ({ layerId }) => changeLayer('layer.select', layerId),
    'layer.next': () => {
      const ids = session.scenario.layerIds;
      const next = ids[(ids.indexOf(session.layerId) + 1) % ids.length];
      return changeLayer('layer.next', next);
    },

    'filter.set': ({ filter: spec }) => {
      const command = 'filter.set';
      if (!spec) return { kind: 'blocked', command, reason: 'bad-arguments' };
      // Which features pass was worked out in the build step (filters.json, near.json).
      const filter = resolveFilter(session, spec);
      if (!filter) return { kind: 'blocked', command, reason: 'bad-arguments' };
      if (filter.ids.size === 0) return { kind: 'blocked', command, reason: 'filter-empty' };
      const was = session.focusId;
      session.setFilter(filter);
      // The focus stays where it is when that place passes. Otherwise it goes to the first
      // place that does. A mode with no place in focus (between cells) keeps none.
      const moved = was !== null && !filter.ids.has(was);
      if (moved) session.setFocus(session.sequence().order[0] ?? null, false);
      return {
        kind: 'filter',
        command,
        action: 'set',
        filter: session.filterState()!,
        focus: session.focusFacts(),
        moved,
      };
    },

    'filter.clear': () => {
      const command = 'filter.clear';
      const was = session.filterState();
      if (!was) return { kind: 'blocked', command, reason: 'no-filter' };
      session.setFilter(null);
      return {
        kind: 'filter',
        command,
        action: 'cleared',
        filter: was,
        focus: session.focusFacts(),
        moved: false,
      };
    },

    'mode.help': () => ({ kind: 'help', command: 'mode.help' }),
    'mode.exit': () => ({ kind: 'exit', command: 'mode.exit' }),
  };

  const removers = Object.entries(handlers).map(([id, handler]) =>
    registry.register(id as CommandId, handler!),
  );
  return () => removers.forEach((remove) => remove());
}
