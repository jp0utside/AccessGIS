# Accessible Map Navigation Lab

An exploration lab for alternative ways to navigate web maps, tried on public San Mateo County data. A personal, exploratory project. It is not an official County of San Mateo website and not a proposed standard.

Read `docs/DESIGN.md` for the design and `docs/DATA.md` for the data.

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
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests and axe-core scans (Playwright; run `npx playwright install chromium` once) |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm run build` | Type-check and build |
| `npm run snapshot` | Re-download the layer snapshots from the county services |
| `npm run decorate` | Rebuild the decoration files from the snapshots |

## Data

Data: County of San Mateo. Sources and snapshot dates are in `public/data/<layer>/meta.json` and are shown in the app wherever a layer is displayed.
