// Fallback converter: Esri JSON feature set (already in WGS84) to GeoJSON features.
// Handles the geometry types in the starter scenario: points and polygons.

type Position = [number, number];

export interface EsriFeature {
  attributes: Record<string, unknown>;
  geometry?: { x?: number; y?: number; rings?: number[][][] } | null;
}

export interface EsriFeatureSet {
  features: EsriFeature[];
  exceededTransferLimit?: boolean;
}

export interface ConvertedFeature {
  type: 'Feature';
  id?: string | number;
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown>;
}

/** Shoelace sum. Positive means clockwise in lon/lat (x right, y up). */
function signedArea(ring: number[][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    sum += (b[0]! - a[0]!) * (b[1]! + a[1]!);
  }
  return sum;
}

function pointInRing(pt: number[], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (
      a[1]! > pt[1]! !== b[1]! > pt[1]! &&
      pt[0]! < ((b[0]! - a[0]!) * (pt[1]! - a[1]!)) / (b[1]! - a[1]!) + a[0]!
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Esri rings: clockwise rings are outer rings, counterclockwise rings are holes.
 * GeoJSON (RFC 7946): outer rings counterclockwise, holes clockwise, grouped per polygon.
 */
export function ringsToGeometry(rings: number[][][]): { type: string; coordinates: unknown } {
  const outers: Position[][] = [];
  const holes: Position[][] = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    const coords = ring.map((p) => [p[0]!, p[1]!] as Position);
    if (signedArea(ring) >= 0) outers.push(coords);
    else holes.push(coords);
  }
  const polygons: Position[][][] = outers.map((o) => [o.slice().reverse()]);
  for (const hole of holes) {
    const owner = outers.findIndex((o) => pointInRing(hole[0]!, o));
    const fixed = hole.slice().reverse();
    if (owner >= 0) polygons[owner]!.push(fixed);
    // A hole with no outer ring is treated as its own polygon rather than dropped.
    else polygons.push([hole]);
  }
  if (polygons.length === 1) return { type: 'Polygon', coordinates: polygons[0] };
  return { type: 'MultiPolygon', coordinates: polygons };
}

export function esriToGeoJSON(set: EsriFeatureSet, oidField: string): ConvertedFeature[] {
  return set.features.map((f) => {
    let geometry: ConvertedFeature['geometry'] = null;
    const g = f.geometry;
    if (g && typeof g.x === 'number' && typeof g.y === 'number') {
      geometry = { type: 'Point', coordinates: [g.x, g.y] };
    } else if (g && Array.isArray(g.rings)) {
      geometry = ringsToGeometry(g.rings);
    }
    const oid = f.attributes[oidField];
    return {
      type: 'Feature',
      ...(typeof oid === 'number' || typeof oid === 'string' ? { id: oid } : {}),
      geometry,
      properties: { ...f.attributes },
    };
  });
}
