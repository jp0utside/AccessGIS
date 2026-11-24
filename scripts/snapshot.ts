// Snapshot the starter layers from the County of San Mateo services into public/data/.
// Procedure: docs/DATA.md. Run with: npm run snapshot  (or: npx tsx scripts/snapshot.ts [layer-id ...])
//
// Exit code 0: every layer was written and its count is within tolerance.
// Exit code 1: at least one layer failed both export paths or its count is off.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAYERS, type LayerDef } from '../src/data/catalog';
import { esriToGeoJSON, type EsriFeatureSet } from './esri-to-geojson';

const PAGE_SIZE = 2000;
/** "More than a few features" (the kickoff brief): a difference above this fails the run. */
const COUNT_TOLERANCE = 3;
const OUT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/data');

interface GeoJSONFeature {
  type: 'Feature';
  id?: string | number;
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown> | null;
}

interface FieldInfo {
  name: string;
  type: string;
  alias: string;
}

interface LayerReport {
  id: string;
  ok: boolean;
  exportPath: 'geojson' | 'esri-json' | 'failed';
  count: number;
  serviceCount: number | null;
  expectedCount: number;
  /** Requests made: more than one when the layer is over the service's record limit. */
  pages: number;
  notes: string[];
}

async function getJSON(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': 'map-navigation-lab-snapshot' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const body = await res.json();
  // ArcGIS REST reports errors with HTTP 200 and an error object.
  if (body && body.error) {
    throw new Error(`Service error ${body.error.code}: ${body.error.message}`);
  }
  return body;
}

function queryUrl(layer: LayerDef, params: Record<string, string>): string {
  const q = new URLSearchParams({ where: '1=1', ...params });
  return `${layer.url}/query?${q.toString()}`;
}

interface Paging {
  /** How many requests it took. */
  pages: number;
}

async function fetchGeoJSON(
  layer: LayerDef,
  oidField: string,
  outFields: string,
  paging: Paging,
): Promise<GeoJSONFeature[]> {
  const features: GeoJSONFeature[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    paging.pages++;
    const page = await getJSON(
      queryUrl(layer, {
        outFields,
        outSR: '4326',
        f: 'geojson',
        orderByFields: oidField,
        resultOffset: String(offset),
        resultRecordCount: String(PAGE_SIZE),
      }),
    );
    if (page.type !== 'FeatureCollection' || !Array.isArray(page.features)) {
      throw new Error('Response is not a GeoJSON FeatureCollection');
    }
    features.push(...page.features);
    const more =
      page.exceededTransferLimit === true || page.properties?.exceededTransferLimit === true;
    if (!more || page.features.length === 0) break;
  }
  return features;
}

async function fetchEsriJSON(
  layer: LayerDef,
  oidField: string,
  outFields: string,
  paging: Paging,
): Promise<GeoJSONFeature[]> {
  const features: GeoJSONFeature[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    paging.pages++;
    const page = (await getJSON(
      queryUrl(layer, {
        outFields,
        outSR: '4326',
        f: 'json',
        orderByFields: oidField,
        resultOffset: String(offset),
        resultRecordCount: String(PAGE_SIZE),
      }),
    )) as EsriFeatureSet;
    if (!Array.isArray(page.features)) throw new Error('Response has no features array');
    features.push(...(esriToGeoJSON(page, oidField) as GeoJSONFeature[]));
    if (!page.exceededTransferLimit || page.features.length === 0) break;
  }
  return features;
}

/** Give every feature a stable id (the service object id) and check geometry is present. */
function normalize(features: GeoJSONFeature[], oidField: string, notes: string[]): void {
  const seen = new Set<string | number>();
  let missingGeometry = 0;
  for (const f of features) {
    const oid = f.properties?.[oidField];
    if (f.id === undefined || f.id === null) {
      if (typeof oid === 'number' || typeof oid === 'string') f.id = oid;
    }
    if (f.id === undefined || f.id === null) throw new Error('A feature has no id');
    if (seen.has(f.id)) throw new Error(`Duplicate feature id ${f.id}`);
    seen.add(f.id);
    if (!f.geometry) missingGeometry++;
  }
  if (missingGeometry > 0) notes.push(`${missingGeometry} feature(s) have no geometry`);
}

async function snapshotLayer(layer: LayerDef, snapshotDate: string): Promise<LayerReport> {
  const notes: string[] = [];
  const report: LayerReport = {
    id: layer.id,
    ok: false,
    exportPath: 'failed',
    count: 0,
    serviceCount: null,
    expectedCount: layer.expectedCount,
    pages: 0,
    notes,
  };

  let info: any;
  try {
    info = await getJSON(`${layer.url}?f=json`);
    const countBody = await getJSON(queryUrl(layer, { returnCountOnly: 'true', f: 'json' }));
    report.serviceCount = countBody.count;
  } catch (err) {
    notes.push(`Could not read layer info or count: ${(err as Error).message}`);
    return report;
  }

  const oidField: string =
    info.objectIdField ??
    info.fields?.find((f: any) => f.type === 'esriFieldTypeOID')?.name ??
    'OBJECTID';

  // Fields the catalog says to leave out are never asked for, so they reach no file.
  const omit = new Set(layer.omitFields ?? []);
  const unknown = [...omit].filter((name) => !info.fields?.some((f: any) => f.name === name));
  if (unknown.length) notes.push(`omitFields not in the service: ${unknown.join(', ')}`);
  const kept: any[] = (info.fields ?? []).filter((f: any) => !omit.has(f.name));
  const outFields = omit.size ? kept.map((f) => f.name).join(',') : '*';

  let features: GeoJSONFeature[];
  let paging: Paging = { pages: 0 };
  try {
    features = await fetchGeoJSON(layer, oidField, outFields, paging);
    report.exportPath = 'geojson';
  } catch (err) {
    notes.push(`GeoJSON export failed: ${(err as Error).message}`);
    try {
      paging = { pages: 0 };
      features = await fetchEsriJSON(layer, oidField, outFields, paging);
      report.exportPath = 'esri-json';
    } catch (err2) {
      notes.push(`Esri JSON export failed: ${(err2 as Error).message}`);
      return report;
    }
  }

  report.pages = paging.pages;
  // Belt and braces: a field that was left out must not be in any feature.
  for (const f of features) {
    for (const name of omit) {
      if (f.properties && name in f.properties) delete f.properties[name];
    }
  }
  try {
    normalize(features, oidField, notes);
  } catch (err) {
    notes.push((err as Error).message);
    report.exportPath = 'failed';
    return report;
  }
  report.count = features.length;

  if (report.serviceCount !== null && features.length !== report.serviceCount) {
    notes.push(`Snapshot has ${features.length}, service reports ${report.serviceCount}`);
  }
  if (features.length !== layer.expectedCount) {
    notes.push(`Snapshot has ${features.length}, docs/DATA.md says ${layer.expectedCount}`);
  }
  const geometryTypes = [...new Set(features.map((f) => f.geometry?.type ?? 'none'))].sort();
  const wanted = layer.geometry === 'point' ? ['Point'] : ['MultiPolygon', 'Polygon'];
  if (!geometryTypes.every((t) => wanted.includes(t))) {
    notes.push(`Unexpected geometry types: ${geometryTypes.join(', ')}`);
  }

  const fields: FieldInfo[] = kept.map((f: any) => ({
    name: f.name,
    type: f.type,
    alias: f.alias,
  }));

  const dir = path.join(OUT_ROOT, layer.id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'features.geojson'),
    JSON.stringify({ type: 'FeatureCollection', features }) + '\n',
  );
  await writeFile(
    path.join(dir, 'meta.json'),
    JSON.stringify(
      {
        id: layer.id,
        name: layer.name,
        sourceUrl: layer.url,
        attribution: 'County of San Mateo',
        snapshotDate,
        exportPath: report.exportPath,
        geometry: layer.geometry,
        geometryTypes,
        featureCount: features.length,
        serviceCount: report.serviceCount,
        objectIdField: oidField,
        fields,
        // What one request to the service returns at most, and how many requests this took.
        maxRecordCount: typeof info.maxRecordCount === 'number' ? info.maxRecordCount : null,
        pages: paging.pages,
        ...(omit.size ? { omittedFields: [...omit] } : {}),
      },
      null,
      2,
    ) + '\n',
  );

  const offBy = Math.max(
    Math.abs(features.length - layer.expectedCount),
    report.serviceCount === null ? 0 : Math.abs(features.length - report.serviceCount),
  );
  report.ok = offBy <= COUNT_TOLERANCE;
  return report;
}

async function main(): Promise<void> {
  const only = process.argv.slice(2);
  const layers = only.length ? LAYERS.filter((l) => only.includes(l.id)) : LAYERS;
  if (layers.length === 0) {
    console.error(`No matching layers. Known ids: ${LAYERS.map((l) => l.id).join(', ')}`);
    process.exit(1);
  }
  const snapshotDate = new Date().toISOString().slice(0, 10);
  const reports: LayerReport[] = [];
  for (const layer of layers) {
    reports.push(await snapshotLayer(layer, snapshotDate));
  }

  console.log('\nSnapshot report');
  for (const r of reports) {
    const status = r.ok ? 'ok  ' : 'FAIL';
    console.log(
      `${status} ${r.id.padEnd(22)} path=${r.exportPath.padEnd(9)} snapshot=${r.count} service=${r.serviceCount ?? '?'} expected=${r.expectedCount} requests=${r.pages}`,
    );
    for (const n of r.notes) console.log(`       - ${n}`);
  }
  if (reports.some((r) => !r.ok)) process.exit(1);
}

await main();
