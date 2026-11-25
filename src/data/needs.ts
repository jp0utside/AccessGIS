// What each command reads (docs/DESIGN.md section 13.2). Decoration files are loaded when
// they are needed, so before a command runs the registry's gate asks here which facts the
// command will read, and the store loads the ones that are missing.
//
// A function here never loads anything and never fails on data that has not arrived: it
// names what it can tell is needed from what is loaded so far. The store asks again after
// every load, until nothing is missing. So "the parent of this feature" is first a need for
// the feature's hierarchy entry, and on the next round, a need for the parent itself.

import type { CommandArgs, CommandId } from '../commands/types';
import { filterNeeds, resolveFilter } from '../filter/filter';
import type { Session } from '../session/session';
import type { Need } from './store';
import type { FeatureId } from './types';

/** What the running mode must have loaded about a feature before it can show it as the focus. */
export type Kit = (layerId: string, id: FeatureId | null | undefined) => Need[];

export interface NeedsContext {
  session: Session;
  kit: Kit;
  /** The command a row of the command menu would run, for `menu.select`. */
  menuCommand?(itemId: string | undefined): { command: CommandId; args: CommandArgs } | null;
  /** What a page of the command menu lists, when a row of the menu opens that page. */
  menuPageNeeds?(itemId: string | undefined): Need[];
  /** What the running mode's own commands need. */
  modeNeeds?(command: CommandId, args: CommandArgs): Need[];
}

/** The feature `focus.next` or `focus.prev` would move to, as the command itself finds it. */
export function peekStep(session: Session, forward: boolean): FeatureId | null {
  const ids = session.orderIds();
  if (ids.length === 0) return null;
  const current = session.focusId === null ? -1 : ids.indexOf(session.focusId);
  if (current === -1) return ids[forward ? 0 : ids.length - 1]!;
  return ids[(current + (forward ? 1 : -1) + ids.length) % ids.length]!;
}

/** Everything a command will read, as far as it can be told from what is loaded now. */
export function commandNeeds(c: NeedsContext, id: CommandId, args: CommandArgs = {}): Need[] {
  const { session, kit } = c;
  const layer = session.layerId;
  const focus = session.focusId;
  const data = session.layer;
  const own = c.modeNeeds?.(id, args) ?? [];
  const order: Need = { layer, kind: 'order' };

  switch (id) {
    case 'focus.next':
    case 'focus.prev':
      return [
        order,
        ...kit(layer, peekStep(session, id === 'focus.next')),
        // Inside a result list or a zone the step is not one of the layer's order, so its
        // distance is looked up among the links of the feature it starts from.
        ...(session.scope && focus !== null
          ? [{ layer, kind: 'neighbors', ids: [focus] } satisfies Need]
          : []),
        ...own,
      ];

    case 'focus.jumpTo': {
      const target =
        args.layerId && session.scenario.layers.has(args.layerId) ? args.layerId : layer;
      return [{ layer: target, kind: 'order' }, ...kit(target, args.id), ...own];
    }

    case 'focus.back': {
      const previous = session.peekHistory();
      return [...(previous ? kit(previous.layerId, previous.id) : []), ...own];
    }

    case 'focus.parent': {
      const needs: Need[] = [{ layer, kind: 'hierarchy', ids: [focus] }];
      const up = data.hierarchy.parentLayer;
      const parent =
        focus === null ? null : (data.hierarchy.features[String(focus)]?.parent ?? null);
      if (up && parent !== null) needs.push(...levelNeeds(c, up, parent));
      return [...needs, ...own];
    }

    case 'focus.child': {
      const needs: Need[] = [{ layer, kind: 'hierarchy', ids: [focus] }];
      const children = focus === null ? [] : session.childrenOf(focus);
      const chosen = args.layerId ? children.find((x) => x.layerId === args.layerId) : children[0];
      if (chosen) {
        needs.push({ layer: chosen.layerId, kind: 'order' });
        // The first child in the child layer's order, once that order has loaded.
        const first = session.inOrder(chosen.ids, chosen.layerId)[0];
        if (session.layerOf(chosen.layerId).order.order.length > 0) {
          needs.push(...levelNeeds(c, chosen.layerId, first));
        }
      }
      return [...needs, ...own];
    }

    case 'info.whereAmI':
    case 'info.containedBy': {
      const needs: Need[] = [{ layer, kind: 'containment', ids: [focus] }];
      const hits = focus === null ? {} : (data.containment.features[String(focus)] ?? {});
      for (const [zoneLayer, hit] of Object.entries(hits)) {
        if (session.scenario.layers.has(zoneLayer)) {
          needs.push({ layer: zoneLayer, kind: 'core', ids: hit.ids });
        }
      }
      return [...needs, ...own];
    }

    case 'info.overview':
      return [
        { layer, kind: 'salience' },
        { layer, kind: 'core', ids: data.salience.order.slice(0, 3) },
        ...own,
      ];

    case 'info.around': {
      const target = args.layerId ?? layer;
      const needs: Need[] = [{ layer, kind: 'around', ids: [focus] }];
      const nearest = focus === null ? [] : (data.around.features[String(focus)]?.[target] ?? []);
      if (session.scenario.layers.has(target)) {
        needs.push({ layer: target, kind: 'core', ids: nearest.map((link) => link.id) });
      }
      return [...needs, ...own];
    }

    case 'layer.select':
    case 'layer.next': {
      const ids = session.scenario.layerIds;
      const next =
        id === 'layer.next' ? ids[(ids.indexOf(layer) + 1) % ids.length] : (args.layerId ?? '');
      if (!next || !session.scenario.layers.has(next)) return own;
      return [
        { layer: next, kind: 'order' },
        ...kit(next, session.sequence(next).order[0]),
        ...own,
      ];
    }

    case 'filter.set': {
      if (!args.filter) return own;
      const needs = filterNeeds(session, args.filter);
      // The focus goes to the first place that passes, when the one it is on does not.
      const filter = resolveFilter(session, args.filter);
      if (filter && focus !== null && !filter.ids.has(focus)) {
        needs.push(
          ...kit(
            layer,
            session.baseSequence().order.find((x) => filter.ids.has(x)),
          ),
        );
      }
      return [order, ...needs, ...own];
    }

    case 'find.open':
      return [order, { layer, kind: 'names' }, ...own];

    case 'menu.select': {
      // A row that opens a page needs what the page lists.
      const page = c.menuPageNeeds?.(args.itemId) ?? [];
      if (page.length) return [...page, ...own];
      // A row that runs a command needs what that command needs.
      const inner = c.menuCommand?.(args.itemId);
      return inner ? [...commandNeeds(c, inner.command, inner.args), ...own] : own;
    }

    default:
      return own;
  }
}

/**
 * What `focus.parent` and `focus.child` read about the place they move to, on another layer
 * of the hierarchy: the place itself, its own parent, and the brothers and sisters it is
 * announced among ("1 of 4 in District 3").
 */
function levelNeeds(c: NeedsContext, layer: string, id: FeatureId | undefined): Need[] {
  if (id === undefined) return [];
  const { session } = c;
  const data = session.layerOf(layer);
  const needs: Need[] = [
    { layer, kind: 'order' },
    ...c.kit(layer, id),
    { layer, kind: 'hierarchy', ids: [id] },
  ];
  const up = data.hierarchy.parentLayer;
  const parent = data.hierarchy.features[String(id)]?.parent ?? null;
  if (up && parent !== null && session.scenario.layers.has(up)) {
    needs.push(
      { layer: up, kind: 'order' },
      { layer: up, kind: 'core', ids: [parent] },
      { layer: up, kind: 'hierarchy', ids: [parent] },
    );
  }
  return needs;
}
