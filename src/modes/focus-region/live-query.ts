// Live query for the focus region baseline. This is the only place the app talks to a county
// service at run time, and it does so on purpose: to show what a live region query returns,
// including the service's record limit (AGENTS.md, data rules).

import type { BBox, FeatureId } from '../../data/types';

export interface RegionQueryResult {
  features: { id: FeatureId | null; attributes: Record<string, unknown> }[];
  /** True when the service cut the answer short at its record limit. */
  exceededLimit: boolean;
  /**
   * How many features are in the region in all, asked in a second request when the first
   * was cut short. Null or missing when it is not known.
   */
  total?: number | null;
}

export type RegionQuery = (
  layerUrl: string,
  objectIdField: string,
  bbox: BBox,
) => Promise<RegionQueryResult>;

export function regionQueryUrl(
  layerUrl: string,
  bbox: BBox,
  options: { outFields?: string; countOnly?: boolean } = {},
): string {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: bbox.join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    ...(options.countOnly
      ? { returnCountOnly: 'true' }
      : { outFields: options.outFields ?? '*', returnGeometry: 'false' }),
    f: 'json',
  });
  return layerUrl + '/query?' + params.toString();
}

/**
 * The live query, asking only for the fields the lab uses. A layer whose snapshot leaves
 * fields out (docs/DATA.md) must not get them back through the live query.
 */
export function liveRegionQueryFor(outFields: string[] | null): RegionQuery {
  return (layerUrl, objectIdField, bbox) =>
    queryRegion(layerUrl, objectIdField, bbox, outFields ? outFields.join(',') : '*');
}

export const liveRegionQuery: RegionQuery = (layerUrl, objectIdField, bbox) =>
  queryRegion(layerUrl, objectIdField, bbox, '*');

async function queryRegion(
  layerUrl: string,
  objectIdField: string,
  bbox: BBox,
  outFields: string,
): Promise<RegionQueryResult> {
  const res = await fetch(regionQueryUrl(layerUrl, bbox, { outFields }));
  if (!res.ok) throw new Error('Region query failed: ' + res.status);
  const body = (await res.json()) as {
    error?: { message?: string };
    features?: { attributes: Record<string, unknown> }[];
    exceededTransferLimit?: boolean;
  };
  if (body.error) throw new Error('Region query failed: ' + (body.error.message ?? 'error'));
  const exceededLimit = body.exceededTransferLimit === true;
  // The list was cut short: ask how many there are in all, so the person can be told.
  let total: number | null = null;
  if (exceededLimit) {
    try {
      const counted = await fetch(regionQueryUrl(layerUrl, bbox, { countOnly: true }));
      const answer = (await counted.json()) as { count?: unknown };
      if (counted.ok && typeof answer.count === 'number') total = answer.count;
    } catch {
      // Not knowing the total is not a failure: the list is still announced as cut short.
    }
  }
  return {
    features: (body.features ?? []).map((f) => {
      const id = f.attributes[objectIdField];
      return { id: typeof id === 'number' ? id : null, attributes: f.attributes };
    }),
    exceededLimit,
    total,
  };
}
