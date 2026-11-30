// Filters (docs/DESIGN.md section 13.3). A filter narrows the focus layer to the features
// with one value of an attribute, in one zone, or near one feature. Which features those are
// was worked out in the build step (filters.json, near.json): here it is a lookup.

import type { FilterFacts, FilterSpec } from '../commands/types';
import type { Need } from '../data/store';
import type { FeatureId } from '../data/types';
import type { Session } from '../session/session';

export const FILTER_PARAM = 'filter';

/** The filter that is on: what it is, how it is said, and the features that pass it. */
export interface ActiveFilter {
  spec: FilterSpec;
  facts: FilterFacts;
  ids: ReadonlySet<FeatureId>;
}

/** What must be loaded to find the features a filter stands for. */
export function filterNeeds(session: Session, spec: FilterSpec): Need[] {
  const layer = session.layerId;
  if (spec.kind === 'near') {
    return [
      { layer, kind: 'near', ids: [spec.id] },
      // The place the distance is measured from is named in the filter.
      { layer, kind: 'core', ids: [spec.id] },
    ];
  }
  return [{ layer, kind: 'filters' }];
}

/**
 * Find the features a filter stands for. Null when the layer has no such filter (an unknown
 * field, value, zone or distance), or when the files it reads have not loaded.
 */
export function resolveFilter(session: Session, spec: FilterSpec): ActiveFilter | null {
  const data = session.layer;
  switch (spec.kind) {
    case 'attribute': {
      const field = data.filters.fields.find((f) => f.field === spec.field);
      const value = field?.values.find((v) => v.value === spec.value);
      if (!field || !value) return null;
      return {
        spec,
        facts: { kind: 'attribute', label: field.label, value: value.value },
        ids: new Set(value.ids),
      };
    }
    case 'zone': {
      const zone = data.filters.zones.find((z) => z.layerId === spec.layerId);
      const value = zone?.values.find((v) => v.id === spec.id);
      if (!value) return null;
      return { spec, facts: { kind: 'zone', name: value.label }, ids: new Set(value.ids) };
    }
    case 'near': {
      const entry = data.near.features[String(spec.id)];
      const at = data.near.radiiM.findIndex((r) => Math.abs(r - spec.radiusM) < 1);
      const center = data.features.get(spec.id);
      if (!entry || at === -1 || !center) return null;
      return {
        spec: { ...spec, radiusM: data.near.radiiM[at]! },
        facts: { kind: 'near', radiusM: data.near.radiiM[at]!, name: center.label },
        // The place itself is within any distance of itself.
        ids: new Set([spec.id, ...entry.ids.slice(0, entry.within[at])]),
      };
    }
  }
}

/** A filter as one value of the page address: "attr:Type:Domestic", "zone:cities:12", "near:453:1609". */
export function filterToParam(spec: FilterSpec): string {
  switch (spec.kind) {
    case 'attribute':
      return 'attr:' + spec.field + ':' + spec.value;
    case 'zone':
      return 'zone:' + spec.layerId + ':' + spec.id;
    case 'near':
      return 'near:' + spec.id + ':' + Math.round(spec.radiusM);
  }
}

export function filterFromParam(value: string | null | undefined): FilterSpec | null {
  if (!value) return null;
  const first = value.indexOf(':');
  const second = value.indexOf(':', first + 1);
  if (first === -1 || second === -1) return null;
  const kind = value.slice(0, first);
  const a = value.slice(first + 1, second);
  // A value can hold a colon of its own.
  const b = value.slice(second + 1);
  if (!a || !b) return null;
  if (kind === 'attr') return { kind: 'attribute', field: a, value: b };
  if (kind === 'zone' && Number.isInteger(Number(b))) {
    return { kind: 'zone', layerId: a, id: Number(b) };
  }
  if (kind === 'near' && Number.isInteger(Number(a)) && Number(b) > 0) {
    return { kind: 'near', id: Number(a), radiusM: Number(b) };
  }
  return null;
}
