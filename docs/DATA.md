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

| `wells` | Wells | `wells` | Point | 5,673 | Type, Diameter, DTW, TD | https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Wells/FeatureServer/0 |

Notes:

- **Wells: fields left out.** The service has 11 fields. The snapshot asks for 5 and leaves out `APN` (a parcel number), `Name` (a street address in most records), `Comments` (free text, sometimes naming an owner), `PermitNumber`, `Driller` and `TempLink`. They are listed in the layer's `omitFields` in `src/data/catalog.ts` and in `omittedFields` in `meta.json`; the snapshot script never requests them, and a test checks that no file contains them. The lab needs where the wells are, not whose they are. To bring a field back, take it off `omitFields` and run the snapshot again.
- **Wells: over the record limit.** 5,673 features against a limit of 2,000 a request, so the snapshot takes 3 requests (`pages` in `meta.json`).
- **Wells: stacked points.** 265 wells are within a meter of another well; one spot has 28.
- **Wells: messy types.** `Type` mixes words and single letters ("Domestic", "M", "Y") and is empty for most wells. It is shown as it is.
- The `wells` scenario also uses City Boundaries SMC and Supervisor Districts from the starter snapshot.
- Tract labels are built from `TRACTCE` the census way: `600100` is "Tract 6001", `601902` is "Tract 6019.02". A block group is "Block group 2, tract 6019.02".
- A block group's census id (`GEOID`) starts with its tract's. The lab does not use that to link them: it uses the label point rule (docs/DESIGN.md section 4), and a test checks the rule against the ids.

## Snapshot procedure

1. Query each layer with `<url>/query?where=1=1&outFields=*&outSR=4326&f=geojson`, paging with `resultOffset` and `resultRecordCount` (the services cap one request at 2,000 features). For a layer with `omitFields` in the catalog, `outFields` names the other fields instead of `*`.
2. Check the feature count against the service's count (`<url>/query?where=1=1&returnCountOnly=true&f=json`) and against the table above.
3. Write `public/data/<layer-id>/features.geojson` and `public/data/<layer-id>/meta.json` (name, source URL, snapshot date, feature count, field list, the service's record limit, the number of requests, and any fields left out).
4. If GeoJSON export fails for a layer, fall back to `f=json` and convert Esri JSON to GeoJSON in the script. Record which path each layer used in `meta.json`.

Run it with `npm run snapshot` (all layers) or `npx tsx scripts/snapshot.ts <layer-id>`. The script exits with an error if a layer fails both export paths or its count is off by more than 3 features. Then run `npm run decorate` to rebuild the decoration files (see `docs/DESIGN.md` section 4). `npm run data` does both.

Notes from the first snapshot:

- Caltrain Railway Stations has no name field, and 20 of its 33 stations lie outside the county (the line runs to Gilroy).
- City Boundaries SMC names are upper case with stray trailing spaces. Labels are tidied in `src/data/catalog.ts`; the snapshot keeps the source values.
- The services add `Shape__Area` and `Shape__Length` fields to polygon layers. They are in web mercator units and are not used.

## Files a page loads

Since Milestone 4 a page loads a file only when a mode or a command needs it (`docs/DESIGN.md` section 13.2). All of these are written by `npm run decorate`.

- `public/data/scenarios/<scenario>.json`: the manifest, read first. It lists the scenario's layers with their folders, counts, extents and the source facts shown in the attribution.
- `public/data/<layer>/`: the snapshot (`features.geojson`, `meta.json`) and, for most layers, one decoration file per kind of fact (`docs/DESIGN.md` section 4), now also `filters.json` and `near.json`.
- `public/data/wells/`: the large layer is split by cell. `order.json` is a skeleton, `cells/<cell>.json`, `cells/<cell>.neighbors.json`, `cells/<cell>.around.json` and `cells/<cell>.near.json` hold the rest for the wells of one cell, and `names.json` has every label. There is no `index.json` there.

Filters use only what the snapshot kept. The wells' filter field is `Type`, whose values are listed as the county has them; a well with no type is under "Not given".

## Later layers

The motivation document lists one layer per data type (P0 to P6, L1 to L3, A1 to A7), including Building Footprints, FEMA Zones, Fault Traces, Streams, County Roads and Census Tracts, Block Groups and Blocks. Add them by scenario, not all at once.

## Attribution

Show "Data: County of San Mateo" with the source URL and snapshot date wherever a layer is displayed.
