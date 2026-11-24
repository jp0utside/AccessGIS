# Data

All layers below are public items on the County of San Mateo ArcGIS portal (smcmaps.maps.arcgis.com), owned by the county's main GIS account and updated in November 2026. They were readable without a sign-in in a survey on 2026-11-23. GeoJSON export was verified on 2026-11-23 with `scripts/snapshot.ts`: all six starter layers export as GeoJSON (no Esri JSON fallback needed), and every count matches both the service's own count and the table below.

## Starter scenario layers

| Layer id | Name | Type in the lab | Geometry | Features | Fields | Service layer URL |
| --- | --- | --- | --- | --- | --- | --- |
| `zip-areas` | Zip Code Areas | A1 lookup zones | Polygon | 33 | ZIP_CODE, PO_NAME, POPULATION, POP_SQMI, SQMI | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Zip_Code_Areas/FeatureServer/0 |
| `zip-points` | Zip Code Points | P1 name only | Point | 38 | ZIP_CODE, PO_NAME, ZIP_TYPE, POPULATION, POP_SQMI, SQMI | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Zip_Code_Points/FeatureServer/0 |
| `caltrain-stations` | Caltrain Railway Stations | P0 location only | Point | 33 | OBJECTID only | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Caltrain_Railway_Stations/FeatureServer/0 |
| `libraries` | Libraries | P2 with attributes | Point | 34 | Name, Address, Zip, City, Website | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Libraries/FeatureServer/0 |
| `supervisor-districts` | Supervisor Districts | A1 lookup zones (context) | Polygon | 5 | District, Supervisor, LandArea | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Supervisor_Districts/FeatureServer/0 |
| `cities` | City Boundaries SMC | A3 overlapping zones (context) | Polygon | 55 | ABBREVIATION, COMMONNAME, NAME, UNINCORPORATED | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/City_Boundaries_SMC/FeatureServer/0 |

## Later scenario layers

Added in Milestone 3, snapshotted on 2026-11-24. Counts match the services.

| Layer id | Name | Scenario | Geometry | Features | Fields used | Service layer URL |
| --- | --- | --- | --- | --- | --- | --- |
| `census-tracts` | Census Tracts | `nested` | Polygon | 173 | TRACTCE, GEOID | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Census_Tracts/FeatureServer/0 |
| `block-groups` | Census Block Groups | `nested` | Polygon | 499 | BLKGRPCE, TRACTCE, GEOID | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Census_Block_Groups/FeatureServer/0 |

Notes:

- Tract labels are built from `TRACTCE` the census way: `600100` is "Tract 6001", `601902` is "Tract 6019.02". A block group is "Block group 2, tract 6019.02".
- A block group's census id (`GEOID`) starts with its tract's. The lab does not use that to link them: it uses the label point rule (docs/DESIGN.md section 4), and a test checks the rule against the ids.

## Snapshot procedure

1. Query each layer with `<url>/query?where=1=1&outFields=*&outSR=4326&f=geojson`, paging with `resultOffset` and `resultRecordCount` (the services cap one request at 2,000 features).
2. Check the feature count against the service's count (`<url>/query?where=1=1&returnCountOnly=true&f=json`) and against the table above.
3. Write `public/data/<layer-id>/features.geojson` and `public/data/<layer-id>/meta.json` (name, source URL, snapshot date, feature count, field list).
4. If GeoJSON export fails for a layer, fall back to `f=json` and convert Esri JSON to GeoJSON in the script. Record which path each layer used in `meta.json`.

Run it with `npm run snapshot` (all layers) or `npx tsx scripts/snapshot.ts <layer-id>`. The script exits with an error if a layer fails both export paths or its count is off by more than 3 features. Then run `npm run decorate` to rebuild the decoration files (see `docs/DESIGN.md` section 4). `npm run data` does both.

Notes from the first snapshot:

- Caltrain Railway Stations has no name field, and 20 of its 33 stations lie outside the county (the line runs to Gilroy).
- City Boundaries SMC names are upper case with stray trailing spaces. Labels are tidied in `src/data/catalog.ts`; the snapshot keeps the source values.
- The services add `Shape__Area` and `Shape__Length` fields to polygon layers. They are in web mercator units and are not used.

## Later layers

The motivation document lists one layer per data type (P0 to P6, L1 to L3, A1 to A7), including Building Footprints, FEMA Zones, Fault Traces, Streams, County Roads and Census Tracts, Block Groups and Blocks. Add them by scenario, not all at once.

## Attribution

Show "Data: County of San Mateo" with the source URL and snapshot date wherever a layer is displayed.
