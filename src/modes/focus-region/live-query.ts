// Live query for the focus region baseline. This is the only place the app talks to a county
// service at run time, and it does so on purpose: to show what a live region query returns,
// including the service's record limit (AGENTS.md, data rules).

import type { BBox, FeatureId } from '../../data/types';

export interface RegionQueryResult {
  features: { id: FeatureId | null; attributes: Record<string, unknown> }[];
  /** True when the service cut the answer short at its record limit. */
  exceededLimit: boolean;
}

export type RegionQuery = (
  layerUrl: string,
  objectIdField: string,
  bbox: BBox,
) => Promise<RegionQueryResult>;

export function regionQueryUrl(layerUrl: string, bbox: BBox): string {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: bbox.join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'false',
    f: 'json',
  });
  return layerUrl + '/query?' + params.toString();
}

export const liveRegionQuery: RegionQuery = async (layerUrl, objectIdField, bbox) => {
  const res = await fetch(regionQueryUrl(layerUrl, bbox));
  if (!res.ok) throw new Error('Region query failed: ' + res.status);
  const body = (await res.json()) as {
    error?: { message?: string };
    features?: { attributes: Record<string, unknown> }[];
    exceededTransferLimit?: boolean;
  };
  if (body.error) throw new Error('Region query failed: ' + (body.error.message ?? 'error'));
  return {
    features: (body.features ?? []).map((f) => {
      const id = f.attributes[objectIdField];
      return { id: typeof id === 'number' ? id : null, attributes: f.attributes };
    }),
    exceededLimit: body.exceededTransferLimit === true,
  };
};
