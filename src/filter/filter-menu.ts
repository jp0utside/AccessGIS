// The "Filter" pages of the command menu (docs/DESIGN.md section 13.3). A filter is chosen
// from lists, never typed, so it works with one switch. A long list of values is cut into
// groups, and a group is opened before a value is chosen: the same two steps as the arrow
// picker's directions and arrows.

import type { FilterSpec } from '../commands/types';
import { layerDef } from '../data/catalog';
import { capitalize, countNoun, filterPhrase, radiusText } from '../describe/phrases';
import type { MenuController, MenuItemDef, MenuPage } from '../menu/menu';
import type { Session } from '../session/session';

/** A list with more values than this is chosen from in two steps. */
export const FILTER_GROUP_OVER = 12;

interface Choice {
  label: string;
  count: number;
  spec: FilterSpec;
}

const numberText = (n: number): string => n.toLocaleString('en-US');

/**
 * Cut a long list into groups of about the same size, about as many groups as there are
 * values in a group, so that neither step is long. A group is named by its first and last
 * value: "Atherton to Burlingame".
 */
export function groupChoices<T>(choices: T[]): T[][] {
  if (choices.length <= FILTER_GROUP_OVER) return [choices];
  const groups = Math.ceil(Math.sqrt(choices.length));
  const size = Math.ceil(choices.length / groups);
  const out: T[][] = [];
  for (let i = 0; i < choices.length; i += size) out.push(choices.slice(i, i + size));
  return out;
}

export function setUpFilterMenu(menu: MenuController, session: Session): void {
  const filters = () => session.layer.filters;
  const noun = () => layerDef(session.layerId).noun;

  const choose = (id: string, choice: Choice): MenuItemDef => ({
    id,
    label: choice.label,
    value: numberText(choice.count),
    act: { type: 'command', command: 'filter.set', args: { filter: choice.spec } },
  });

  /** The choices of a list: the values of a field, or the zones of a zone layer. */
  const choicesOf = (kind: string, at: number): { title: string; choices: Choice[] } | null => {
    if (kind === 'attr') {
      const field = filters().fields[at];
      if (!field) return null;
      return {
        title: 'Filter by ' + field.label.toLowerCase(),
        choices: field.values.map((v) => ({
          label: v.value,
          count: v.ids.length,
          spec: { kind: 'attribute', field: field.field, value: v.value },
        })),
      };
    }
    if (kind === 'zone') {
      const zone = filters().zones[at];
      if (!zone) return null;
      return {
        title: 'Filter by ' + layerDef(zone.layerId).noun.one,
        choices: zone.values.map((v) => ({
          label: v.label,
          count: v.ids.length,
          spec: { kind: 'zone', layerId: zone.layerId, id: v.id },
        })),
      };
    }
    return null;
  };

  menu.addPage('filter', {
    title: 'Filter',
    needs: () => [{ layer: session.layerId, kind: 'filters' }],
    items(): MenuItemDef[] {
      const items: MenuItemDef[] = [];
      if (session.filter) {
        items.push({
          id: 'filter-clear',
          label: 'Clear the filter',
          value: capitalize(filterPhrase(session.filter.facts)),
          act: { type: 'command', command: 'filter.clear' },
        });
      }
      filters().fields.forEach((field, i) => {
        items.push({
          id: 'filter-attr-' + i,
          label: 'By ' + field.label.toLowerCase(),
          value: field.values.length + ' values',
          act: { type: 'page', page: 'filter:attr:' + i },
        });
      });
      filters().zones.forEach((zone, i) => {
        items.push({
          id: 'filter-zone-' + i,
          label: 'In a ' + layerDef(zone.layerId).noun.one,
          value: String(zone.values.length),
          act: { type: 'page', page: 'filter:zone:' + i },
        });
      });
      if (session.focusId !== null) {
        items.push({
          id: 'filter-near',
          label: 'Near this place',
          value: session.focusFacts()!.label,
          act: { type: 'page', page: 'filter:near' },
        });
      }
      if (items.length === 0) {
        items.push({
          id: 'filter-none',
          label: 'This layer has nothing to filter by',
          act: { type: 'note', text: () => 'This layer has nothing to filter by.' },
        });
      }
      return items;
    },
  });

  menu.addPages((id): MenuPage | null => {
    if (!id.startsWith('filter:')) return null;
    const [, kind, at, group] = id.split(':');
    if (kind === 'near') {
      const focus = session.focusId;
      return {
        title: 'Near this place',
        needs: () => [{ layer: session.layerId, kind: 'near', ids: [session.focusId] }],
        items(): MenuItemDef[] {
          const entry = focus === null ? undefined : session.layer.near.features[String(focus)];
          if (focus === null || !entry) return [];
          return session.layer.near.radiiM.map((radiusM, i) =>
            choose('filter-near-' + i, {
              label: 'Within ' + radiusText(radiusM),
              // The place itself counts.
              count: (entry.within[i] ?? 0) + 1,
              spec: { kind: 'near', id: focus, radiusM },
            }),
          );
        },
      };
    }
    const list = choicesOf(kind ?? '', Number(at));
    if (!list) return null;
    const groups = groupChoices(list.choices);
    if (group !== undefined) {
      // Step 2: the values of one group.
      const chosen = groups[Number(group)];
      if (!chosen) return null;
      return {
        title: list.title + ': ' + chosen[0]!.label + ' to ' + chosen[chosen.length - 1]!.label,
        items: () => chosen.map((choice, i) => choose('filter-value-' + i, choice)),
      };
    }
    return {
      title: list.title,
      items: (): MenuItemDef[] =>
        groups.length === 1
          ? list.choices.map((choice, i) => choose('filter-value-' + i, choice))
          : // Step 1: the groups, each said with how many values and features it holds. A
            // group of one value is that value.
            groups.map((members, i) =>
              members.length === 1
                ? choose('filter-group-' + i, members[0]!)
                : {
                    id: 'filter-group-' + i,
                    label: members[0]!.label + ' to ' + members[members.length - 1]!.label,
                    value:
                      members.length +
                      ' values, ' +
                      countNoun(
                        members.reduce((n, c) => n + c.count, 0),
                        noun(),
                      ),
                    act: { type: 'page', page: id + ':' + i },
                  },
            ),
    };
  });
}
