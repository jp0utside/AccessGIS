# Accessible Map Navigation Lab

An exploration lab for alternative ways to navigate web maps, tried on public San Mateo County data. A personal, exploratory project. It is not an official County of San Mateo website and not a proposed standard.

Read `docs/DESIGN.md` for the design, `docs/UI.md` for the look and the focus standard, and `docs/DATA.md` for the data.

## What is in it

Four modes, each with an explainer page, a full-screen test stage and an example page with an embedded map:

- **Reading order**: the map as a grid of cells read left to right, then top to bottom.
- **Arrow picker**: arrows from the place you are at to the places next to it. With switches, a place with many arrows is scanned by direction first.
- **Focus region**: the baseline, a movable square that is searched on request.
- **List**: the layer as a list, beside the map or alone, where each item says where it is and how it lies from the item before it.

Reading order and the arrow picker can also go up to the zone a place is in and into a zone (district, city, library).

Three input profiles (keyboard, two switches, one switch with auto-scan), press timing settings, a command menu that every profile can reach, and settings profiles that can be saved and shared as a link. Escape closes the menu if it is open, and leaves the map if it is not.

Three scenarios:

| Scenario | Layers | For |
| --- | --- | --- |
| `starter` | Libraries, Caltrain stations, zip code points and areas, cities, supervisor districts | Everyday tasks; six of the seven benchmark tasks |
| `nested` | Census tracts and block groups | Zones inside zones |
| `wells` | 5,673 wells, with cities and districts | A layer over the service's limit of 2,000 features a request |

Open a mode with another scenario from the list at the bottom of its explainer page, or with `?scenario=<id>` in the address.

## Measuring and testing

- `docs/benchmark.md` has the best case for every benchmark task, mode, order and input profile: presses, scan steps, and time with one switch. It is generated; do not edit it.
- `docs/TESTING.md` is a script for a test session with a screen reader or switches. Every stage has a "Test session" card that records the session, runs the benchmark tasks and saves the result as a file. Nothing leaves the browser.

## Run it

```sh
npm install
cp .env.local.example .env.local   # optional: add an ArcGIS basemap key
npm run dev
```

Without a key the map shows the county layers on a plain background.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the site locally |
| `npm test` | Unit tests (Vitest), and a check that `docs/benchmark.md` is up to date |
| `npm run test:e2e` | Browser tests and axe-core scans (Playwright; run `npx playwright install chromium` once) |
| `npm run benchmark` | Run the benchmark and write `docs/benchmark.md` |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm run build` | Type-check and build |
| `npm run snapshot` | Re-download the layer snapshots from the county services (`npx tsx scripts/snapshot.ts <layer-id>` for one layer) |
| `npm run decorate` | Rebuild the decoration files from the snapshots (`npx tsx scripts/decorate.ts <scenario-id>` for one scenario) |
| `LIVE=1 npx playwright test tests/e2e/wells.spec.ts -g "real service"` | Ask the real county service, to see the record limit. Skipped otherwise |

After changing a mode, run `npm run benchmark` and commit the new table with the change.

## Fonts

Space Grotesk and Lexend are self-hosted in `public/fonts/`, each under the SIL Open Font License 1.1. The license files are beside the font files.

## Data

Data: County of San Mateo. Sources and snapshot dates are in `public/data/<layer>/meta.json` and are shown in the app wherever a layer is displayed. `docs/DATA.md` lists the layers and says which fields of the wells layer are left out of the snapshot, and why.
