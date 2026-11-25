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

Every mode can be narrowed with a **filter**, chosen from lists in the command menu, so it works with one switch: by an attribute value ("type Domestic"), by a zone ("in Pacifica") or by distance from the place in focus. The stage always shows the filter that is on. With a keyboard, **find by name** jumps to a place: press Slash on the map, type part of the name, press Enter.

Three input profiles (keyboard, two switches, one switch with auto-scan), press timing settings (a press pattern can be set on every input or on one), a command menu that every profile can reach, and settings profiles that can be saved and shared as a link. Escape closes the menu if it is open, and leaves the map if it is not.

Three scenarios:

| Scenario | Layers | For |
| --- | --- | --- |
| `starter` | Libraries, Caltrain stations, zip code points and areas, cities, supervisor districts | Everyday tasks; six of the nine benchmark tasks |
| `nested` | Census tracts and block groups | Zones inside zones |
| `wells` | 5,673 wells, with cities and districts | A layer over the service's limit of 2,000 features a request |

Open a mode with another scenario from the list at the bottom of its explainer page, or with `?scenario=<id>` in the address.

## Measuring and testing

- `docs/benchmark.md` has the best case for every benchmark task, mode, order and input profile: presses, scan steps, and time with one switch. It also has the same tasks with zone moves allowed, and the wells task done with a filter and with find by name. It is generated; do not edit it.
- `docs/TESTING.md` is a script for a test session with a screen reader or switches, on the hosted lab. Every stage has a "Test session" card that records the session, runs the benchmark tasks and saves the result as a file, which the tester sends by email. Nothing is uploaded.

## Using the hosted lab

The lab is online at https://jp0utside.github.io/AccessGIS/ once it has been deployed (see "Deploying").

- **The first page asks for a basemap key.** The site ships without an ArcGIS key. Paste your own into the form and choose "Use this key", or choose "Continue without basemap".
- **Without a key everything still works.** The map draws the county layers on a plain background. Every mode, the command menu, recording and the tasks are the same. The key only adds the background map.
- **The key stays in your browser tab.** It is kept in the tab's session storage until you close the tab, so you are asked once per visit. It is never put in a settings profile, a shared link, a recording or a saved file, and it is not logged.
- **To change or remove the key**, use the link in the footer of any page, or Settings, "Basemap key" in the command menu on a stage.
- **A key the basemap service refuses** is removed, a message says so, and the map carries on without a basemap.
- If you share your own key with testers rather than having them bring their own, restrict it to the site's address (`https://jp0utside.github.io/AccessGIS/`) in your ArcGIS account, under the key's allowed referrers.

Every address in the site ends in a slash (`/modes/list/stage/?scenario=wells`). An address without it still opens the same page.

## Deploying

The workflow in `.github/workflows/pages.yml` runs lint, the type check, the unit tests and the build on every push, and puts the `main` branch on GitHub Pages.

One thing to do once: in the repository on GitHub, open Settings, then Pages, and set "Source" to "GitHub Actions". After that every push to `main` deploys.

- The build is made for the address GitHub Pages gives the project (`/<repository>/`). The workflow passes that as `BASE_PATH`; locally the base is `/`.
- GitHub Pages serves files and has no fallback page, so the build writes an `index.html` for every route (`modes/list/stage/index.html` and so on) and a `404.html`.
- The build ends with a check of its own output for anything shaped like an ArcGIS key (`npm run check:build`), and fails if it finds one.
- The browser tests are not run in the workflow, because many of them wait for the map to draw and hosted runners cannot be relied on for that. Run `npm run test:e2e` and `npm run test:deployed` locally before merging.
- `npm run test:deployed` builds the site for `/AccessGIS/` and tests it on a small server that behaves like GitHub Pages (`scripts/serve-pages.ts`).

## Run it

```sh
npm install
npm run dev
```

There is no key in the code or in any local file. Enter one in the form the site opens with, or continue without a basemap.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the site locally |
| `npm test` | Unit tests (Vitest), and a check that `docs/benchmark.md` is up to date |
| `npm run test:e2e` | Browser tests and axe-core scans (Playwright; run `npx playwright install chromium` once) |
| `npm run test:deployed` | Build for the hosted address and test that build on a stand-in for GitHub Pages |
| `npm run benchmark` | Run the benchmark and write `docs/benchmark.md` |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm run build` | Type-check, build, and check the build output for anything shaped like a key |
| `npm run snapshot` | Re-download the layer snapshots from the county services (`npx tsx scripts/snapshot.ts <layer-id>` for one layer) |
| `npm run decorate` | Rebuild the decoration files from the snapshots (`npx tsx scripts/decorate.ts <scenario-id>` for one scenario) |
| `npm run test:deployed -- loading --workers=1` | Print what each stage loads before its first announcement, and how long that takes |
| `LIVE=1 npx playwright test tests/e2e/wells.spec.ts -g "real service"` | Ask the real county service, to see the record limit. Skipped otherwise |

After changing a mode, run `npm run benchmark` and commit the new table with the change.

## Fonts

Space Grotesk and Lexend are self-hosted in `public/fonts/`, each under the SIL Open Font License 1.1. The license files are beside the font files.

## Data

Data: County of San Mateo. Sources and snapshot dates are in `public/data/<layer>/meta.json` and are shown in the app wherever a layer is displayed. `docs/DATA.md` lists the layers and says which fields of the wells layer are left out of the snapshot, and why.
