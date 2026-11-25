# Design: Accessible Map Navigation Lab

This is the working design for the code. The motivation document holds the research, evaluation method and full data catalog.

## 1. The five-layer model

Every navigation mode is one choice in each of five layers:

1. **Structure:** how features are organized (spatial cells, neighbor graph, flat list, quadrants, hierarchy).
2. **Navigation:** how the user moves (step next/previous, jump to neighbor, radar sweep, ask).
3. **Description:** what the user hears or reads (overview first, short, standard, full).
4. **Input:** which keys or switches act (1-switch scan, 2 switches, arrow keys, voice).
5. **Visual feedback:** what a sighted user sees (large highlight, zoom to next, high contrast, screen off).

## 2. Command model

A command says what happens. A mode chooses which commands it exposes, their bindings, and their announcements. The command set is the single vocabulary for keys, switches, voice and, later, AI.

### Core commands

| Group | Command | Does |
| --- | --- | --- |
| Focus | `focus.next`, `focus.prev` | Step along the current structure's order |
| Focus | `focus.neighbor(direction)` | Move to the linked neighbor in one of 8 directions (N, NE, E, SE, S, SW, W, NW), or across a shared border |
| Focus | `focus.parent`, `focus.child` | Move up or down a hierarchy, or from a zone to the features inside it |
| Focus | `focus.jumpTo(id)`, `focus.back` | Jump to a feature; return to the previous focus |
| Info | `info.describe(level)` | Describe the focused feature at `short`, `standard` or `full` |
| Info | `info.whereAmI` | Containing zones, nearest street, nearest neighbors |
| Info | `info.overview` | Summary of the current layer or view |
| Info | `info.around(layer)`, `info.containedBy(layers)` | Inspect queries |
| View | `view.zoom(dir)`, `view.pan(direction)`, `view.fitFocus` | Change the visible map |
| View | `view.setStep(size)` | Distance used by pan and stepped moves |
| Data | `layer.select(id)`, `layer.next`, `filter.set(filter)`, `filter.clear` | Change which data the focus moves through |
| Find | `find.open` | (M4) Move to the page's "Find by name" field (section 13.3) |
| Session | `mode.help`, `mode.settings`, `mode.exit` | Help, settings, leave the stage |
| Menu | `menu.open(page)`, `menu.close`, `menu.next`, `menu.prev`, `menu.select(itemId)`, `menu.pin(itemId)` | Open and work the command menu (section 2.1) |
| Scan | `scan.toggle`, `scan.speed(delta)` | Pause or resume one-switch auto-scan; make it faster or slower |

### Extensions for the modes

| Mode | Extension commands |
| --- | --- |
| `reading-order` | `cell.next`, `cell.prev`, `cell.enter`, `cell.exit` |
| `arrow-picker` | `arrow.next`, `arrow.prev`, `arrow.go` |
| `focus-region` | `region.move(direction)`, `region.resize(delta)`, `region.open`, `region.scan`, `region.act` |
| `list` (M3) | `list.nextGroup`, `list.prevGroup`, `list.first`, `list.last`, `list.view` |

`region.scan` and `region.act` let the baseline be used with switches: `region.scan` steps through a short list of actions (move north, east, south, west, bigger, smaller, list, next result, command menu) and `region.act` does the one just heard.

Milestone 2 removed `neighbor.cycle` and `neighbor.go` together with the `direction` mode they belonged to. `focus.neighbor(direction)` stays in the core set and keeps its handler, but no mode binds it now.

### Command status after Milestone 4

Every command of the vocabulary is built. New in Milestone 2: `info.around`, `info.containedBy`, `mode.settings`, the `menu.*` commands and the `scan.*` commands. New in Milestone 3: `focus.parent` and `focus.child` (section 12.5). New in Milestone 4: `filter.set` and `filter.clear`, the last two that were waiting, and one added command, `find.open` (section 13.3).

Some core commands need a running mode (its scan timer or its command menu), so `src/modes/base.ts` registers them when a mode starts and removes them when it stops: `scan.toggle`, `scan.speed`, `mode.settings` and the `menu.*` commands. Outside a mode they are `blocked`, like any command with no handler. `find.open` belongs to the page: the page that has a "Find by name" field registers it, and on a page without one it is `blocked`.

### Command results

Every command returns a typed result (for example `{ kind: 'moved', from, to, distanceM, bearingDeg }` or `{ kind: 'blocked', reason }`). Announcements are built from results by the mode's templates. Results are also logged with a timestamp, so input counts and steps per task can be measured.

How this is built (`src/commands/`):

- `types.ts` holds the command ids and the `CommandResult` union. A result carries every fact its announcement needs (labels, city, district, distance, bearing), so templates never look anything up.
- `registry.ts` runs commands and keeps the log. Each log entry has a sequence number, a time stamp, the command, its arguments, the result and the input that caused it (profile and key or switch). `inputCount()` counts entries that came from a physical input.
- A command with no handler is `blocked`, never an error.
- Commands are synchronous. A result that arrives later (the focus region's live query) is logged with `registry.emit()` and marked `deferred`. The command itself returns `{ kind: 'pending' }` at once.
- `registry.call()` lets one command run another's handler without a second log entry. Only `region.act` uses it, so one switch press is one logged input.
- Commands change the session and return facts. They do not announce or draw. The mode turns results into announcements (`announce`) and map feedback (`render`).
- `focus.next` and `focus.prev` wrap around and say so in the result. They move through the session's scope when one is set (a region's results), otherwise through the whole layer in the order chosen in the settings (reading order by default). The result carries the distance and bearing of the step, read from `order.json`.
- The input source of a log entry can also say `pattern` (`long-hold` or `multi-press`) with the number of `presses`, or `auto: true` for a step of the auto-scan timer. `inputCount()` leaves auto steps out. Presses that the input timing settings dropped run no command; they are kept in a second list (`registry.ignored`), and `pressCount()` is inputs plus dropped presses.
- `registry.call()` is also how the command menu and the switch "menu stops" run a command: `menu.select` on "Describe" logs one entry whose result is the `described` result.
- Milestone 3 added result kinds without changing any: `level` (a move up or down the hierarchy, section 12.5), `arrowGroup` (a compass group of arrows, section 5.3) and `listView` (what the list mode shows, section 5.4). A `blocked` result can carry the place and the kind of thing it is about (`about`, `noun`), a `candidate` can carry its `group`, and a `regionListed` its `total`.
- `inputCount()` counts every press of a multi-press pattern (Milestone 3), so one log entry made of three presses is three inputs. `registry.onIgnored()` lets the session recorder hear about dropped presses.
- **A command can wait for its data** (Milestone 4, section 13.2). Handlers are still synchronous. Before a command runs, the registry's gate (`setGate`) asks whether the files the command reads are loaded. If they are, nothing changes. If not, the log gets a `pending` entry now (`what: 'data'`), which carries the input, and the command's own result later, as a deferred entry whose `origin` is that input and whose `source` is null. So a press is counted once. Commands asked for while one waits run after it, in order. `registry.run(..., { urgent: true })` skips the wait and the queue: Escape uses it. `registry.settled()` resolves when nothing is waiting.
- Milestone 4 added two result kinds, `filter` and `find`, and optional fields: `filter` on an `overview` and on a `regionListed`, and `filterCleared` on a `layerChanged` and a `level`. The input source of a log entry can be `find`, with `presses` for the keys typed in the field; `inputCount()` counts them.

### 2.1 The command menu

One list of commands that every input profile can reach (`src/menu/menu.ts`). It replaces the "Inspect menu" proposed after Milestone 1.

- **Items, in a fixed order:** any items the mode adds (reading order adds "Back to the cells" while on a place; the list adds "Next header", "Previous header", "First item" and "Change what is shown"), then Describe (`info.describe`, full), Where am I (`info.whereAmI`), What is around (a page of layers, then `info.around(layer)`), Inside which zones (`info.containedBy`), Go up to the zone this is in (`focus.parent`) and Go inside this zone (`focus.child`) in the modes that expose them (Milestone 3), Change layer (a page of layers, then `layer.select`), Filter (pages of values, then `filter.set`; the row shows the filter that is on) and Find by name (`find.open`, where the page has the field) (Milestone 4, section 13.3), Settings (a page), Profiles (a page, section 11), Help (`mode.help`), any items the page adds for as long as they apply ("Give up the task" while a benchmark task runs, section 12.3), Close the menu, Leave (`mode.exit`).
- **The menu never reorders itself.** A user can pin commands to the top; pinned commands come first in the order they were pinned and get the numbers 1 to 9. Pins are a setting (`pinned`), so they are in profiles and in the URL.
- **State only.** The controller holds which page is open and where the cursor is. The `menu.*` commands change it and return a `menu` result that carries the whole menu (`MenuFacts`), so announcements and views need nothing else. The stage and the embedded map draw a card from those facts; every row is a real button, and a click runs `menu.select(itemId)` with the input `pointer`.
- **Pages:** main, What is around, Go inside this zone (Milestone 3, where a zone holds more than one kind of thing), Change layer, Filter and its pages of values (Milestone 4), Settings, Press timing, Pinned commands, Basemap key (Milestone 4, section 13.1), Profiles, Delete a profile. A page can be made when it is opened (`menu.addPages`), which the lists of filter values use, and a page can name the data it lists (`MenuPage.needs`), which is loaded before the page opens. Every page but the main one starts with Back. On a settings row, Select moves the setting to its next value and says it; the menu stays open. This is the settings screen, and because it is the menu it works with one switch.
- **How each profile gets in:** keyboard: M (and S for the settings page). Switch profiles have no spare input, so each mode gives them a stop: reading order opens the menu with Select on a place, the arrow picker has one more stop after the last arrow, and the focus region has "Command menu" as its last action. Any profile can also map a press pattern to it (section 11).
- **While the menu is open** only the menu bindings act (binding context `menu`), in every mode: next and previous item, select, close, pin, and digits for pinned items. The auto-scan steps through the items. M or Backspace closes the menu.
- **Escape closes one thing at a time** (Milestone 3). On a page that was opened from another page (Settings from the menu, Press timing from Settings) Escape goes back one page. On the first page it closes the menu. Only Escape with the menu closed leaves the stage or the embedded map. `MenuController.escapeStep()` says which command Escape runs (`menu.select` on Back, or `menu.close`), so it is logged like any other input. Settings opened straight from the map (S) is the only thing open, so Escape closes it. The stage controls and the menu card follow the same rule.
- **Announcements:** "Command menu. Describe. 1 of 11.", "Speech: Full.", "Pinned: Where am I.", "Menu closed."

## 3. Mode contract

The contract (`src/modes/types.ts`). Milestones 2, 3 and 4 only added to it; nothing a Milestone 1 mode relied on changed. Milestone 3 added two optional fields of the context: `start` (section 12.2) and `list` (section 5.4). Milestone 4 added two optional fields of the mode, `focusNeeds` and `needs`, with which a mode says what data it reads (section 13.2).

```ts
interface Mode {
  id: string;
  label: string;
  summary: string;                  // one or two sentences for the explainer page
  layers: FiveLayers;               // the mode's choice in each of the five layers
  commands: CommandId[];            // core and extension commands this mode exposes
  bindings: Binding[];              // input -> command, per input profile
  announce(result: CommandResult, ctx: ModeContext): string | null;
  enter(ctx: ModeContext): void;    // attach bindings, set initial focus, announce entry
  exit(): void;                     // remove everything enter() added
  context?(): string | undefined;   // current binding context, matched against Binding.when
  help(profile: InputProfileId): string;
  menuItems?(): MenuItemDef[];      // (M2) the mode's own commands for the command menu
  menuAccess?: string;              // (M2) how a switch user opens the menu, for the menu card
  embedded?: EmbeddedBehavior;      // how the mode behaves inside a page
  // (M4) Data the mode reads about a feature it shows as the focus, beyond the feature's own facts.
  focusNeeds?(layerId: string, id: FeatureId, ctx: ModeContext): Need[];
  // (M4) Data the mode reads for one of its own commands, on entering, and for its likely next steps.
  needs?(what: CommandId | 'enter' | 'ahead', args: CommandArgs, ctx: ModeContext): Need[];
}

interface ModeContext {
  session: Session;                 // scenario, focus layer, focus, history, scope, order
  registry: CommandRegistry;
  announcer: Announcer;
  surface: MapSurface;              // the visible map, or a stand-in
  panel: InfoPanel;                 // (M2) the details panel beside the map
  list?: ListView;                  // (M3) the list beside the map, for the list mode
  menu: MenuController;             // (M2) the command menu
  settings: SettingsStore;          // every stage setting (section 11)
  host: HTMLElement;                // the element that holds focus while the mode runs
  embedded: boolean;
  start?: FeatureId | null;         // (M3) start the mode at this feature (section 12.2)
}

interface Binding {
  profile: 'keyboard' | 'switch2' | 'switch1';
  input: string;                    // "ArrowUp", "Shift+d", "switch1", "switch2", "scan"
  command: CommandId;
  args?: CommandArgs;
  when?: string;                    // only in this context: "cells", "features", "menu"
  keyLabel: string;                 // shown to people: "Right arrow"
  does: string;                     // shown to people: "Next cell"
}
```

Rules that go with it:

- A mode calls `startMode()` (`src/modes/base.ts`) in `enter`. It sets the host to `role="application"`, registers the mode's extension commands and the mode-bound core commands (section 2), attaches `keydown`, `keyup`, `focusin` and `focusout` listeners to the host, starts the press interpreter and the scan timer, gives the command menu the mode's items, and subscribes to command results and to settings. `exit` calls the function `startMode()` returned, which undoes each of those, closes the menu, clears the session's scope (Milestone 3), empties the details panel and clears the map marks. The shared teardown test (`expectCleanTeardown` in `tests/unit/helpers.ts`) checks listeners, live regions, host attributes, registered commands, the panel, the menu, and that no key is captured after exit; a second test checks that no timer is left.
- **Data on demand (Milestone 4, section 13.2).** `enter` is still synchronous and still announces at once. What it reads is loaded before it is called: a page enters a mode with `manager.enterWhenReady(mode)`, which loads `enterNeeds(mode, ctx)` and then calls `enter`. With everything loaded (the unit tests, the benchmark) `manager.enter(mode)` works as before. `startMode()` also sets the registry's gate from `commandNeeds()` (`src/data/needs.ts`) and the mode's `needs`, holds presses made while a command waits and looks each one up when its turn comes (what Enter does depends on where the mode is by then), keeps the auto-scan still meanwhile, says "Loading." after 0.8 seconds of waiting, and after every result starts loading what the next steps will read. `exit` drops any command that was still waiting.
- Key listeners sit on the host only, never on the document. Keys typed in the stage controls do not reach the mode.
- Tab is never bound, so focus can always leave. Keys with Ctrl, Alt or Meta pass through to the browser.
- Escape acts at once in every mode and profile: press timing never delays or drops it, it never waits for data, and it drops any press that timing or a load was still holding back. It closes the innermost open thing (section 2.1) and, with nothing open, runs `mode.exit`. The mode manager (`src/modes/manager.ts`) sees the `exit` result, exits the mode and tells the page.
- A binding may only name a command listed in the mode's `commands`.
- Every mode includes `menuBindings()` in its bindings. While the menu is open only bindings with `when: 'menu'` act; while it is closed only the others do.
- The help text and the key tables on the explainer page are built from the bindings, so they cannot drift from what the keys do.
- The map is reached only through `MapSurface` (`src/map/surface.ts`). The real surface loads the ArcGIS SDK on demand. If the map cannot load, the mode still works by announcement. Milestone 2 added `arrows()` (the arrow picker's arrows), a `travel` argument to `fit()` and `setMotion()` (movement sensitivity, section 5.2), and a `cursor` argument to `outline()`.
- A mode never creates page elements. What it wants shown in text beside the map goes through `ctx.panel.show()`; the page owns the element. The list mode's list goes through `ctx.list` in the same way (section 5.4).

Input profiles (`src/input/profiles.ts`):

- `keyboard`: arrows and named keys.
- `switch2`: two keys stand in for two switches. Space moves, Enter selects. Every other key except Escape and Tab is ignored.
- `switch1`: one switch with auto-scan. (Milestone 3: the scan also stands still while press timing holds a press back, section 11.1.) Space or Enter is the switch. A timer (`src/input/scanner.ts`) fires the command the mode binds to the input `scan`; the switch fires the command bound to `switch1`. The time on each item is a setting (0.4 to 6 seconds), the first item waits twice as long, and a press starts the wait again. `scan.toggle` pauses and resumes; while paused, the switch only starts the scan again. The scan stops while the map does not have focus, so it never acts while the user is in the stage controls (WCAG 2.2.1: adjustable and pausable).

Press timing (hold duration, debounce, press patterns) sits between the keys and the bindings in every profile. It is described in section 11.

The announcer (`src/a11y/announcer.ts`) owns one polite and one assertive live region. A repeated message gets a trailing no-break space so screen readers speak it again. The stage and the embedded map show the last announcement in the "Said" card (hidden from assistive technology, which already has the live region).

## 4. Layer decoration (build step)

`scripts/decorate.ts` reads each snapshot in `public/data/<layer>/features.geojson` and writes JSON files beside it. All distances are geodesic, in meters; bearings are in degrees from true north.

| File | Contents |
| --- | --- |
| `neighbors.json` | Points: nearest feature in each of 8 compass sectors, with distance and bearing. Polygons: features that share a border, with shared border length, distance and bearing between centroids. Both (M2): `adjacent`, every feature next to each feature, for the arrow picker. |
| `order.json` | Grid cell for every feature at a cell size set per layer, and three orders of the cells and features (M2): reading, snake and Hilbert |
| `around.json` | (M2) For each feature, the 3 nearest features of every layer in the scenario, with distance and bearing |
| `containment.json` | For each feature, the IDs of zones from every other layer in the scenario that contain it (point-in-polygon; for polygons, the zone holding the centroid plus any zones it overlaps) |
| `context.json` | Containing city and supervisor district; nearest named neighbor from any loaded point layer |
| `salience.json` | A rank for which features to mention first in an overview (start simple: population or area for zones, distance from the layer's center for points) |
| `hierarchy.json` | (M3) Parent and child links between the layers of a scenario: for each feature, its parent in the parent layer and its children in each child layer |
| `filters.json` | (M4) What a filter can narrow the layer by: every value of each filter field, and every zone of each zone layer above the layer, each with the ids of its features. The distances of the filter by distance |
| `near.json` | (M4) For each feature, the features within the largest of those distances, nearest first, and how many are within each distance |
| `scenarios/<id>.json` | (M4) The manifest of a scenario: its layers, their folders, counts, extents and source facts. The one file a page reads first |

A layer marked `large` has no whole-layer `index.json`, `neighbors.json`, `around.json`, `containment.json`, `context.json`, `hierarchy.json` or `near.json`. It is split by cell (section 13.2): `order.json` is a skeleton, `cells/<cell>.json` holds the features' own facts, `cells/<cell>.neighbors.json`, `cells/<cell>.around.json` and `cells/<cell>.near.json` the rest, and `names.json` every label for find by name.

Descriptions come later, generated offline from these facts.

### Decoration decisions (Milestone 1)

- **A sixth file, `index.json`.** For every feature: id, label, a point (the point itself, or a point inside the polygon), bounding box and attributes. Modes read this and never load geometry. Only the map surface reads `features.geojson`.
- **Decoration is per scenario.** Zones and named points come from the scenario's other layers. With one scenario the files sit in `public/data/<layer>/`. A second scenario that shares a layer has its own output folder since Milestone 3 (see below).
- **Distances and bearings** use Turf's great-circle formulas (a sphere, not the ellipsoid; since Milestone 3 written out in `scripts/decorate-lib.ts` for speed, and tested to give exactly Turf's numbers). The difference is under 0.5 percent at county scale. Bearings are rounded to 0.1 degree without crossing a sector boundary.
- **Point neighbors:** sectors are 45 degrees wide, centered on the compass points (north is 337.5 to 22.5). Features closer than 1 meter have no direction between them and are skipped. A layer marked `large` has none (Milestone 3, section 12.7).
- **Polygon neighbors:** two features share a border where their boundaries run within 5 meters of each other; shared lengths under 30 meters (corner touches) are ignored. Distance and bearing are between inside points. `sectors` holds one neighbor per sector (longest shared border); `borders` holds all of them.
- **Order:** the grid is laid over the layer's extent. The cell size per layer is in `src/data/catalog.ts` (8 km for libraries, 10 km for zip points and cities, 12 km for zip areas, 15 km for Caltrain stations, 30 km for supervisor districts; Milestone 3: 10 km for census tracts, 6 km for block groups, 4 km for wells). Cells are ordered by a Hilbert curve over the grid; features inside a cell by a finer Hilbert index. A polygon belongs to the cell that holds its inside point. Each cell also stores `viewBbox` (the cell and the ring around it) and up to two place names (the cities most of its features are in).
- **Containment:** `{ primary, ids }` per zone layer. `primary` is the smallest zone that holds the feature's point, which is the most specific place when zones overlap. For polygons, overlap is estimated from a 24 by 24 grid of sample points; a zone counts when it holds at least 3 percent of them. It is an estimate, not an exact intersection.
- **Context:** city and district come from the `primary` zones of the layers marked `zoneRole` in the catalog. The nearest named neighbor comes from point layers marked `named` (libraries and zip code points; Caltrain stations have no name field).
- **Salience:** population for zip code areas, area for cities and districts, distance from the layer's center for points.
- **Labels** are built in `src/data/catalog.ts` from attributes: "Belmont Library", "Zip 94002, Belmont", "District 3", "Sky Londa (unincorporated)", "Caltrain station 12" (object id, because the layer has no names).

### Decoration decisions (Milestone 2)

- **Three orders in `order.json`** (`sequences.reading`, `sequences.snake`, `sequences.hilbert`). Each holds the cell ids in order, the features of each cell as rows, the flat feature order, and for every feature the distance and bearing of the step to the next and to the previous feature (`next`, `prev`). The steps are precomputed so an announcement can say "Southwest, 1.2 miles" without any geometry at run time. The Milestone 1 fields (`order`, `cells[].featureIds`, `hilbert`) are still there and equal the Hilbert sequence.
- **Reading order.** Cells are the non-empty cells of the grid, taken by rows from the top, and left to right in a row. Inside a cell the features are split into rows from north to south, and each row is read from west to east. Polygons use their label point (the inside point in `index.json`).
- **Row band.** Two points whose y values differ only slightly must be in the same row, or the order would zigzag. A row starts at its northernmost feature and takes every feature whose point lies no more than the row band south of it. The band is set per layer in `src/data/catalog.ts` as one eighth of the layer's cell size, and written to `order.json` as `rowBandM`:

  | Layer | Cell size | Row band |
  | --- | --- | --- |
  | Libraries | 8 km | 1,000 m |
  | Zip Code Points, City Boundaries | 10 km | 1,250 m |
  | Zip Code Areas | 12 km | 1,500 m |
  | Caltrain Railway Stations | 15 km | 2,000 m |
  | Supervisor Districts | 30 km | 4,000 m |

  A band of one eighth gives at most 8 rows in a cell. With it the 34 libraries fall into 24 rows; for example Westlake, John Daly and Bayshore (within 550 m north to south) read as one row from west to east. The rows are anchored, not chained: a feature joins the row only if it is within the band of the row's first feature, so a long diagonal line of points is cut into rows and cannot become one.
- **Snake order.** Rows of cells alternate direction: the first row runs west to east, the second east to west. The rows of features inside a cell alternate too, starting in the direction of their row of cells.
- **Each cell also stores its `center`**, so the view can follow a move between cells without computing it.
- **Adjacency (`adjacent` in `neighbors.json`).** Polygons: every feature that shares a border (the Milestone 1 `borders`). Points: natural neighbors, which are the pairs joined by an edge of the Delaunay triangulation, computed on a flat projection in meters. Very long links are trimmed: a link longer than 3 times the median link of the layer is dropped (the limit is written as `trimLinksOverM`: 12.6 km for libraries, 14.7 km for zip code points, 21.8 km for Caltrain stations). Then bridges are added until every feature can be reached from every other one: each bridge is the shortest link from one group to a feature outside it. Links are always mutual, are marked `border`, `natural` or `bridge`, and are sorted by bearing, so they read clockwise from north. The starter layers needed no bridges; the bridge step is tested with made-up points, and since Milestone 3 on the wells layer.
- **Around (`around.json`).** The 3 nearest features of each scenario layer, by distance between feature points (for polygons the inside point, so "nearest zip code area" means nearest label point, not nearest edge). The feature itself is left out of its own layer's list.

### Decoration decisions (Milestone 3)

- **Hierarchy (`hierarchy.json`).** A scenario lists pairs of parent layer and child layer (`hierarchy` in `src/data/catalog.ts`). The rule: a child belongs to the parent feature that contains its label point. Where zones of the parent layer overlap, it is the smallest one. That is the `primary` zone of `containment.json`, so the hierarchy is derived from containment and needs no new geometry. Each feature gets `parent` (one id in the layer's parent layer, or null) and `children` (ids per child layer). Links are mutual and every child has at most one parent; both are tested.
- **A layer can be the child of several layers, but has one parent layer.** The first pair that names a layer as child gives the layer `focus.parent` goes to. In the starter scenario: a district holds cities and zip code areas; a city holds libraries, Caltrain stations and zip code points; a zip code area holds zip code points, libraries and Caltrain stations. The parent of a library or a station is its city; the parent of a zip code point is its zip code area. Districts do not list points directly: the way down is district, city, library.
- **Features with no parent** stay that way: 20 Caltrain stations are outside the county, so they are in no city.
- **Decoration is written per scenario** (`decorationDir`). A layer's files are in `public/data/<layer>/` for the first scenario that lists it, and in `public/data/<layer>/in-<scenario>/` for a later scenario that uses the same layer. The snapshot (`features.geojson`, `meta.json`) is always in the layer's own folder. This did not move any Milestone 2 file. `npx tsx scripts/decorate.ts <scenario>` decorates one scenario; the script prints the time and the size of the files per layer, and warns about any file over 3 MB.
- **A large layer** (`large` in the catalog: wells) is built with the faster code described in section 12.7, gets no nearest neighbor per compass sector, and needs bridges: the wells have 779, of which 265 join wells at the same spot. The row band for the new layers is one eighth of the cell size, as before (1,250 m, 750 m and 500 m).
- **Label points are strictly inside their area.** Milestone 1 used the center of mass, and when that fell outside the area (an L shape, a ring around a bay) fell back to Turf's `pointOnFeature`, which returns a vertex on the border. A label point on the border makes "which zone holds this" a coin toss, and two block groups were put in the wrong census tract. The fallback is now `widestInsidePoint`: horizontal lines are laid across the largest part of the area at seven heights, and the point is the middle of the widest stretch of the area any of them crosses. This moved the label points of 3 zip code areas (94014, 94025, 94402) and 13 block groups. "Zip 94014, Daly City" is now in Daly City; before, it was in San Bruno Mountain Park. A test checks every area's label point, and another checks every block group's tract against its census id.

## 5. The modes

### 5.1 `focus-region` (baseline)

Uses the ArcGIS SDK keyboard focus region if the installed version provides it; otherwise a custom square region. Arrow keys move the region, plus and minus resize it, Enter lists the features inside. This mode queries live data on purpose, to show the record limit.

As built:

- The installed SDK (5.2) provides `view.focusRegionVisible`, a rectangle fixed in the middle of the view. The mode keeps the region as a geographic square (center and width) so commands can be tested without a map. The map surface turns the SDK focus region on and moves and scales the view until that rectangle covers the mode's square. If the SDK has no focus region, the surface draws the square itself.
- The SDK's own keys for the focus region are not used. The map element is inert, so every key goes through a command.
- The region starts 4 km wide in the middle of the layer. `region.move` shifts it by half its width and is blocked at the edge of the scenario. `region.resize` doubles or halves the width, between 500 m and 64 km.
- `region.open` sends an envelope query to the layer's county service and announces the count and up to five names. If the service reports `exceededTransferLimit`, the announcement says the list was cut at the record limit. An answer that arrives after the region moved or the mode exited is dropped.
- After a list arrives, `focus.next` and `focus.prev` (Page Down and Page Up) step through it.
- Two switches: Space runs `region.scan`, Enter runs `region.act`.

Milestone 3 additions to the baseline:

- Asked to start at a feature, the region starts centered on it (section 12.2).
- When the service cuts a list at its record limit, the mode asks it for the count alone and says how many the region holds, how many are missing from the list and what to do: "This region holds 5,635 wells, but the service lists only 2,000 at a time. 3,635 are missing from this list. Make the region smaller to reach them all." (section 12.7).
- The live query asks only for the fields the snapshot kept, so a field left out of a snapshot on purpose does not come back that way.

Milestone 2 additions to the baseline: the scan list ends with "Command menu", and with one switch the auto-scan reads the actions out and the switch does the one just heard. The feature highlighting is unchanged in shape and moved to the focus colors (section 8).

### 5.2 `reading-order`

Milestone 1's `segmentation`, reworked after hand testing: the Hilbert order was hard to follow. The old routes redirect here.

Structure: the grid cells and their features in the order chosen in the settings: reading order (the default), snake, or Hilbert (section 4). Navigation has two levels.

- **Cells.** The mode starts at the cell level, on the top left cell. `cell.next` and `cell.prev` move between non-empty cells. A move to another row of cells says "Next row." (or "Previous row.") first. Past the last cell it says "End of the layer. Back to the first cell." and wraps.
- **Features.** `cell.enter` (Select) focuses the first feature of the cell. `focus.next` and `focus.prev` then step through features, and do not stop at the end of the cell: the next step goes on into the next cell in order, and the cell outline and the view follow. `cell.exit` returns to the cell level, at the cell the focus had reached.
- **What a feature step says** (`readingStepText`). Inside a row: "Bayshore Library, in Daly City. 3 of 34." To a new row in the cell: "Next row. Southeast, 1.6 miles: Brisbane Library, in Brisbane. 4 of 34." Into a new cell: "Next cell. Cell 5 of 10: San Mateo and Burlingame. East, 4 miles: ..." or, when that cell is in another row of cells, "Next row. Cell 2 of 10: ...". Past the last feature: "End of the layer. Back to the start. Cell 1 of 10: ...". The row drop, the cell and the end of the layer are said at every verbosity, so there is never a silent dead end. The direction and distance come from the precomputed steps.
- **Movement sensitivity.** When a step moves the focus farther on screen than a set share of the view width (`jumpShare`, default 50 percent), the view zooms out until both ends are visible, pans, and zooms back in, so a sighted user can follow the jump. A shorter step glides. With motion off (the `motion` setting, or the system's `prefers-reduced-motion`), the view cuts straight to the new place; the announcement is the same in every case. The choice is made in the map surface (`planMove` in `src/map/surface.ts`) from the on-screen distance; the mode only passes the two ends of the move. The surface writes what it did to `data-last-move` (`travel`, `glide` or `cut`) for tests.
- **Bindings.** Keyboard: arrows move, Enter goes into a cell and describes a place once inside, Backspace goes back to the cells. Two switches: Space moves; Enter goes into a cell, and on a place opens the command menu (which then has "Back to the cells"). One switch: the scan steps through cells, the switch goes in, the scan steps through the places, and the switch opens the command menu.
- **Cursor.** While moving between cells the cell outline is the cursor and is drawn in the focus standard. Inside a cell the place has the cursor and the cell outline is plain ink.
- A cell is announced as "Cell 4 of 10: Redwood City and Belmont. 4 libraries." Changing layer starts again at that layer's first cell. Changing the order keeps the current cell and place.
- Every feature belongs to exactly one cell, and every order visits every feature once (tested).
- Milestone 3: asked to start at a feature, the mode starts on that place, inside its cell, at the feature level (section 12.2). U and I, and two menu items, move up and down the zone hierarchy (section 12.5).

### 5.3 `arrow-picker`

Replaces Milestone 1's `direction`, which jumped to the nearest feature in a compass sector. That was not the idea. The idea is "arrows to adjacent items", for views that show a feature's full information as soon as you land on it. The old routes redirect here.

- **Structure:** the `adjacent` links in `neighbors.json` (section 4): shared borders for polygons, trimmed natural neighbors for points, bridges where needed. Every feature of every layer can be reached; a test walks every arrow of every layer with the real commands. This fixes the Milestone 1 limit where the arrow keys could not reach 15 of the 55 city features.
- **Arrows.** From the focused feature a visible arrow is drawn to each adjacent feature. The arrows are ordered clockwise from north.
- **Scrolling.** `arrow.next` and `arrow.prev` move through the arrows and wrap. The arrow on offer previews its target without moving: it is announced ("Northeast, 2.4 miles: Redwood Shores Branch, in Redwood City. Arrow 1 of 5."), drawn thick with an arrowhead, its target is highlighted and labeled on the map, and the details panel shows the target's name, direction, distance, city and district.
- **Going.** `arrow.go` moves to the target. The `moved` result carries the target's attributes and the number of arrows that lead on, so the full information is shown in the panel and announced at once: "Belmont Library, in Belmont. 1110 Alameda de las Pulgas. Belmont. 5 arrows." There is no separate "open details" step. Verbosity sets how much is said (name only; standard attributes; everything); the panel always shows everything.
- **Bindings.** Keyboard: Right or Down arrow, or Space, for the next arrow; Left or Up for the previous one; Enter to go. Tab itself is never bound (section 3), so the "Tab-style" scroll is Space. Two switches: one scrolls, one goes. One switch: the scan scrolls, the switch goes.
- **Menu stop.** With a switch profile the scroll has one more stop after the last arrow, "Command menu"; Select there opens the menu. Keyboard users press M and have arrows only.
- **Yellow marks one thing.** With no arrow on offer the focused feature has the focus mark. While an arrow is on offer the cursor is on its target, and the focused feature rests in ink (solid ink, thin ink ring). `docs/UI.md` states the same rule: one yellow item at a time.
- The mode starts at the first feature of the layer's order, or at the feature it was asked to start at (section 12.2). The view fits the focus and every place an arrow leads to.
- **Two-step scanning** (Milestone 3). With a switch profile, a place with more arrows than the `arrowGroupOver` setting (default 8) is scanned in two steps.
  - Step 1 scans the compass directions that have arrows, clockwise from north: "North, 8 places. Direction 1 of 6." Every arrow of the direction on offer is drawn thick, the panel lists the places, and the place you are at keeps the focus mark, because no single place is on offer. The stop after the last direction is "Command menu", as before.
  - Select on a direction opens it. Step 2 scans the arrows of that direction, and the first one is on offer at once: "North, 2.4 miles: Woodside. Arrow 1 of 8 to the north." Select goes there. The stop after the last arrow of the direction is "Back to the directions"; Select there returns to step 1, on the direction that was open.
  - The direction of an arrow is the compass word for its precomputed bearing, so the groups need no geometry at run time.
  - A keyboard scrolls every arrow directly, as before: two steps would only add a press where either way round is one key.
  - The setting has the values Never, Always, and over 4, 6, 8, 12 or 16 arrows. It is in the settings object, in profiles and in the URL (`group`). Changing it, or the input profile, starts the scroll again.
  - The mode added no command: `arrow.next`, `arrow.prev` and `arrow.go` do both steps. There is one new result kind, `arrowGroup`, and `candidate` results carry `group` in step 2.
  - For the unincorporated area with 25 neighbors the scan goes from up to 25 stops to at most 6 directions and then at most 8 arrows. In the benchmark's polygon task this takes two switches from 23 presses to 17, and one switch from 33 seconds to 22.5 seconds at the cost of one more press (`docs/benchmark.md`).

### 5.4 `list` (Milestone 3)

List flattening: the features of a layer as one list, beside the map or alone. A plain list of the same data fails the equivalence criteria, because it throws away where things are. This list keeps that in words.

- **Structure:** the layer's features in the order chosen in the settings (reading order, snake or Hilbert, section 4). The list never has its own order, so every step in it is a step the build step has measured.
- **What an item carries:** its name, its containing city (or district, where there is no city), and the distance and direction from the item before it: "Belmont Library, Belmont, 1.2 miles south of the previous". The name is from `index.json`, the city or district from `context.json`, and the step from `order.json` (`sequences.<order>.next`). `listItemText` only joins the facts it is given. The first item has no step.
- **Headers** are a setting (`listGroups`): by city or district (the default), by grid cell, or none. Under a city header the city is not repeated on each line. The list keeps the layer's order, so a city can come up more than once; the later headers read "San Mateo, continued". Regrouping all of a city's items together would give steps that were never measured. A layer where no feature has a city or district (the nested scenario) gets cell headers. Cell headers read "Cell 4 of 10: Redwood City and Belmont".
- **Navigation:** `focus.next` and `focus.prev` step item by item and wrap, saying "End of the list. Back to the start." `list.nextGroup` and `list.prevGroup` jump to the first item under the next or previous header; from the middle of a group, back goes to that group's first item, as headings do. `list.first` and `list.last` go to the ends. `focus.jumpTo` goes to a line that was clicked.
- **What a step says:** the header and the size of its group when the header changed ("Belmont, 1 library."), then the item's line, then its number ("23 of 34."). Names only at the brief level; the nearest named place is added at the full level.
- **The list is real page content.** The mode says what the list holds through `ctx.list` (`ListView` in `src/modes/types.ts`: `show`, `setCurrent`, `setView`); the stage and the embedded map own the elements (`listCard` in `src/stage/widgets.ts`). It is a heading per group and numbered `ol` items, outside the map's application region, so a screen reader can read it by itself with its own heading and list commands. The current item has `aria-current` and wears the focus standard. A click on a line is `focus.jumpTo` with the input `pointer`. The scrolling part of the list can take focus, so it can be scrolled with the keyboard; keys typed there do not drive the map.
- **List, map or both** is a setting (`listView`), and `list.view` (V, or "Change what is shown" in the menu) steps through list and map, list only, map only. The focus is kept: the same item is current in the list and marked on the map, and the same keys move it in every view. In "list only" the map is not drawn and its frame shrinks to a note, but stays in the page, because it is the element that holds keyboard focus. In "map only" the list is still built, so switching back keeps the place. The view follows the item's grid cell and the ring around it, with the same movement rules as reading order.
- **Bindings.** Keyboard: Down or Right for the next item, Up or Left for the previous, Page Down and Page Up for headers, Home and End, Enter to describe, V for the view. Two switches: Space moves on; Enter opens the command menu, which starts with "Next header", "Previous header", "First item" and "Change what is shown". One switch: the scan steps through the items and the switch opens the menu, which also stops the scan on the item.
- **Embedded:** the list sits above the map on an example page. Using it with a pointer does not leave the map.
- **Benchmark:** the list is measured in all three orders (`docs/benchmark.md`). The cheapest path is a chain of item steps, header jumps and jumps to the ends.

## 6. Site structure

Since Milestone 4 the site can be served from a sub-path, and every address ends in a slash (section 13.1). The routes below are written without the base and without that slash.

- `/basemap-key`: (M4) the form for entering, changing or removing the basemap key. The same form stands before the first page of a visit.
- `/`: overview and the narrative pages (problem, equivalence, five layers, strategies, modes, compatibility grid, data types, county takeaways).
- `/modes/<mode-id>?scenario=<id>`: the explainer for one mode, with a button to open the test stage.
- `/modes/<mode-id>/stage?scenario=<id>`: the full-screen test stage.
- `/example-page?mode=<mode-id>`: an example page with an embedded map, labeled "Example page".
- Mode ids: `reading-order`, `arrow-picker`, `focus-region`, `list` (Milestone 3). The Milestone 1 ids redirect, with their query string kept: `segmentation` to `reading-order`, `direction` to `arrow-picker` (the explainer, the stage, and `?mode=` on the example page).
- Controls on every stage: "simulate my input" (keyboard, 2 switches, 1 switch), verbosity, "screen off" (hides the map visually, keeps it for assistive technology), and for one switch the seconds on each item and a pause button. Every other setting is in the command menu's Settings page. Since Milestone 3 the side column also has the "Test session" card (section 12.3).
- Scenario ids: `starter`, `nested`, `wells` (section 7). Every explainer page lists the scenarios as links.
- Milestone 3 parameters of a stage address, beside the settings: `layer` and `start` (where the mode starts, section 12.2), `task` and `record` (section 12.3). `layer` and `start` also work on the example page.
- Milestone 4: `filter` on a stage address puts a filter on from the first moment (section 13.3), and the stage keeps `filter` and `layer` in step with what is on. The side column of the stage starts with the filter card and the "Find by name" field, and ends with a short footer.

## 7. Scenarios

A scenario is a fixed bundle of layers with a default focus layer. The first scenario is `starter`: Zip Code Areas, Zip Code Points, Caltrain Railway Stations, Libraries, Supervisor Districts, City Boundaries. Scored tests use only fixed scenarios. A sandbox with up to four user-chosen layers comes later.

The default focus layer of `starter` is Libraries. `layer.next` (L on the keyboard) goes through all six layers.

Milestone 3 added `nested`: Census Tracts (173) and Census Block Groups (499), linked tract to block group, for zone navigation (section 12.5). Its default focus layer is Census Tracts. It has no city or district layer, so its places are announced without "in Belmont". Each scenario also lists its hierarchy (section 4). The explainer page of every mode links to each scenario.

Milestone 3 also added `wells`: the county Wells layer (5,673 points) with City Boundaries and Supervisor Districts for context and hierarchy (section 12.7). Its default focus layer is Wells. It is the first scenario with a layer over the service's limit of 2,000 features a request, and the first that shares layers with another scenario.

## 8. Site decisions (Milestone 1)

- **Routing.** One HTML file and a small router in `src/main.ts`. Links are ordinary links, so every route is a full page load and every mode starts clean. The dev server serves `index.html` for unknown paths. A host that cannot (GitHub Pages) gets a real page for every route from the build (Milestone 4, section 13.1).
- **Stage settings live in the URL**: `input=keyboard|switch2`, `verbosity=brief|standard|full`, `screen=off`. A setup can be linked, reloaded and tested. `map=off` skips the map, which most browser tests use for speed.
- **Stage controls**: input profile, verbosity and screen off. The scan speed control from section 6 waits for one-switch auto-scan, the first thing that has a speed.
- **Screen off** hides the map from sight (the map stays in the page). The application region, the announcements and the caption carry on. The caption stays visible because it stands in for speech when no screen reader is running.
- **The map takes no input of its own.** The ArcGIS map element is inert and hidden from assistive technology. What assistive technology gets is the host (an application region with a name) and the announcer.
- **Highlights** are a white stroke under a dark blue one, plus a shape: a ring for a focused point, a dashed diamond for a point on offer, a thick outline with diagonal hatching for a polygon. Layers differ by marker shape and line style as well as color.
- **No basemap without a key.** With a key the map uses the `arcgis/light-gray` basemap. Without one, the map shows the county layers on a plain background. Since Milestone 4 the key comes from the visitor, not from the build (section 13.1).
- **Embedded map.** The host is a focusable group until the user presses Enter. Escape leaves and keeps focus on the map. Moving focus out (Tab or a click) also exits the mode. A skip link sits before the map.
- **Example page** content is made up ("Places to read"), is labeled "Example page" at the top, and has no county branding. Every page footer says the site is a personal project and not an official county website.
- **Tests read a probe.** The stage and embedded map set `window.__lab` (command log, input count, announcements, focus). Browser tests and later measurements use it.

### Site decisions (Milestone 2)

- **The look is "Blueprint sketch"** (`docs/UI.md`). The tokens are CSS custom properties in `src/styles.css`. There is no UI framework and no Tailwind. Light theme only.
- **Fonts are self-hosted**: Space Grotesk (500, 700) and Lexend (400, 600), Latin subset, as woff2 files in `public/fonts/` with their SIL Open Font License files beside them. The footer links to the licenses. Nothing is requested from Google Fonts.
- **Header:** the site name with the mint marker under "Lab", and three rounded folder tabs: Overview, Modes, Example page. Each mode page has the mode selector (square segments, real buttons with `aria-pressed`; choosing one loads that mode's route) and the scenario chip.
- **The stage has no site tabs.** The design reference draws the stage inside the tabbed page, but rule 5 says the stage hides all other page content, so the stage keeps only a bar: its title, the mode selector, the scenario chip and the leave button. Choosing another mode on the stage opens that mode's stage with the same settings.
- **Stage layout:** the map frame and the "Said" card on the left; on the right the details panel, the command menu card, the settings summary (Input, Speech, Profile), the profile name field and, since Milestone 3, the "Test session" card. In the list mode the list sits to the left of the map frame (section 5.4). The cards of the side column keep their height and the column scrolls. On a wide screen the side column scrolls by itself so the map never moves; on a narrow one everything stacks.
- **One focus standard** (`docs/UI.md`): yellow `#FFDD00` and near-black `#0B0C0C`, at least 3 px. Keyboard focus (`:focus-visible`) and the scan cursor (`.is-scanned`) are the same CSS rules, so they cannot drift apart. The declarations are marked `!important` so that no component state (an active tab, a pressed segment) can override them. Yellow appears in the style sheet once, as the `--focus` token, and a unit test checks that.
- **The map uses the same standard.** `src/a11y/focus-style.ts` reads the colors and widths from the CSS custom properties, and the map surface builds its symbols from them: S4 for a point (near-black ring 4 px inside a yellow halo 8 px, plus solid ink), S5 for an area and for the cell cursor (yellow band 10 px under a near-black outline 3.5 px). The Milestone 1 shape cues stay: a ring for the focus, a diamond for a point on offer, hatching for a focused area. The surface writes what it drew to `data-focus-mark` and `data-candidate-mark`, and a browser test compares those with the computed style of a focused button and of a scanned button.
- **Contrast.** The indicator is two colors on purpose: near-black gives 3:1 or more on every light ground (white 19.4:1, tint 17.1:1, the light gray basemap's land and water), and yellow gives it on dark ground (dark imagery, the black "screen off" frame). A unit test computes the ratios. Map layers are drawn in ink (13.6:1 on the plain background) and each line lies on a paper-colored line so it holds on any basemap.
- **Map layers are ink only** and differ by shape, never by color: circle, square and triangle markers for the three point layers; short dots, dashes and long dash-dots for the three zone layers. Diamonds are kept for neighbors on offer in the arrow picker. The plain background (no basemap key) is white.
- **Cursor size** (S6) is a setting: `large` thickens the page focus (6 px outline, 4 px away) and scales the map marks by 1.5.
- **Details panel.** A card beside the map that shows in text what the map shows in marks. The arrow picker uses it for the preview and for the full information on landing.
- **Settings in the URL.** Every setting has a parameter and is left out when it is at its default (the input profile and verbosity are always written): `input`, `verbosity`, `screen=off`, `order`, `motion=off`, `jump`, `scan`, `cursor`, `group`, `view` and `headers` (Milestone 3), `pin`, `debounce`, `hold`, `longhold`, `longholddo`, `presses`, `presseswithin`, `pressesdo`, `presseson` (Milestone 4), and `profile` for the name of the profile in use. Values are checked on the way in: numbers are clamped and unknown choices are dropped.

## 9. Known limits after Milestone 4

Still true from Milestones 1 and 2:

- **Caltrain stations have no names** in the county service (object id only), and 20 of the 33 are outside the county, so they have no city or district. They are announced as "Caltrain station 12".
- **The live query needs the network.** If the county service is down, the focus region says the search did not work. Browser tests answer the query from the snapshot.
- **The ArcGIS SDK loads its workers and fonts from Esri's CDN** at run time. The map needs the network even though the data is local. The label on the arrow picker's target is drawn by the SDK, so it is in the SDK's sans-serif font, not Space Grotesk.
- **Polygon overlap is estimated** from sample points, and polygon neighbors depend on a 5 meter tolerance. Neither has been checked against an exact overlay.
- **"Where am I" has no nearest street.** No street layer is in any scenario.
- **Not tested with a real screen reader or real switches yet.** Milestone 3 built the tools for it (the recorder, the task runner and `docs/TESTING.md`), and Milestone 4 put the lab online so that testers can reach it, but nobody has listened to the lab. Auto-scan in particular will be chatty with speech. This is the most important open item.
- **The stage is not scanned inside the map canvas.** axe-core passes on every route with the map drawn, but the SDK's own markup is hidden from it.
- **Switch users reach the menu at set places only**, unless they turn on a press pattern: on a place in reading order (not at the cell level), on an item in the list, after the last arrow or direction in the arrow picker, as the last action in the focus region.
- **A multi-press pattern delays every press of the input it is set on.** By default that is every input, so with "3 presses within 1 second" on, each arrow key and each switch waits up to 1 second before it acts (section 11.1). Since Milestone 4 the pattern can be set on Space or on Enter alone, and then only that key waits. Only those two keys can be named. A long hold has no such cost, which is one reason it is the suggested pattern.
- **With hold timing on, a press counts when the key is let go**, not when it goes down, and keyboard auto-repeat is ignored. Holding an arrow key to repeat then does nothing.
- **Press patterns apply to inputs the mode uses in its current context.** A key with no binding is not timed and cannot start a pattern.
- **Naming a profile needs typing.** The name field is for keyboard and pointer users. A switch user saves from the menu and gets "Profile 1", "Profile 2".
- **Settings rows only step forward.** Select moves a setting to its next value and wraps; there is no "previous value". The Settings page now has 13 settings, so the one before the current one is 12 presses away.
- **Around uses label points for areas**, so "nearest zip code area" can differ from the area whose edge is nearest.
- **Movement sensitivity is measured when the step starts.** If the view is still moving from the step before, the distance is measured on the old view.
- **The embedded map shows the menu card only while it is open**, and a profile saved in another mode applies its settings there without changing the mode.
- **No dark theme.** It is not designed yet (`docs/UI.md`).
- **Not built yet:** the narrative pages beyond a placeholder; scoring and the compatibility grid.

No longer limits: Escape closing nothing but the stage, multi-press patterns acting on their first presses, input counts that could not be compared, the record limit never being reached, bridge links untested on real data, and `focus.parent` and `focus.child`. Since Milestone 4 also: all decoration being loaded when a stage opens, `filter.set` and `filter.clear` not being built, the benchmark never using zone moves, and a press pattern delaying every input.

New in Milestone 3, measurement:

- **The benchmark is a best case with assumptions.** The tester knows where the target is, never presses wrong, and presses count as instant. Seven tasks, chosen by the builder, are a small sample: several results swing on where the target happens to fall in an order.
- **The zone paths of the benchmark are one family** (section 13.4): up one or more levels, across to the zone the target is in, and down again. A path that goes up, across, down one level and across again at that level before going further down is tried; one that goes up a second time is not.
- **A filter task picks its filter knowing the target.** The benchmark tries every filter the target passes and keeps the cheapest. A person has to know, or guess, that Well 453 is in Woodside.
- **Find by name is measured on the field's own logic**, not through key events of a page: the keys are counted by the same counter the field uses, and the browser test checks that the page's count agrees.
- **The focus region's best case is searched in one family of plans**: resize first, then move along one axis, then the other, then list. A plan that resizes in the middle is not tried. Its stand-in for the service lists features in id order; the real service chooses its own order, so the position of the target in a real list will differ.
- **A task ends when the target has the focus after an input of the tester's.** Stepping across the target on the way somewhere else ends the task too.
- **Time in a recording is when text was sent to the live region**, not when a screen reader spoke it. "Replaced before it could be heard" in the summary is an estimate at 180 words a minute.
- **The end of a task repeats the place's announcement** with "Task done" added, as one update of the live region. How VoiceOver and NVDA speak that is not known yet.
- **A recording is kept in `sessionStorage`**, which holds about 5 MB. A very long session can outgrow it; the recording then stays in memory and the card says to save before leaving the page. A recording includes the browser's user agent text.

New in Milestone 3, modes:

- **Two-step arrow scanning is for switches only.** A keyboard still scrolls all 25 arrows of the unincorporated area, and the map still draws all 25. The groups can be uneven: 8 of its 25 arrows point north.
- **After `focus.child`, next and previous stay inside the zone, and nothing says so again** after the first announcement. In reading order the cell announcements still count the cells of the whole layer.
- **A layer has one parent layer.** A library's parent is its city, not its zip code area. A city that lies across two districts belongs to the one that holds its label point. `focus.back` does not cross levels.
- **The list keeps the layer's order, so a city can come up more than once** ("San Mateo, continued"). Each item's position is relative ("1.2 miles south of the previous"); there is no absolute bearing from a fixed place.
- **The list is read, not operated, from inside itself.** Keys act while focus is on the map's frame. With focus in the list a screen reader can read it and click a line, but arrow keys there only scroll. In "list only" the map's frame stays in the page as a strip, because it holds the focus.
- **With switches the list's header jumps are in the menu**, two presses or more each.
- **The list has not been read with a screen reader at 5,673 lines.**

New in Milestone 3, data:

- **Wells are numbers only.** Their names were left out because most are street addresses (section 12.7), so "Find Well 453" is as good as a wells task gets.
- **The arrow picker's arrows alone do not scale to a long hop** in a dense layer: about 9 miles is 144 arrows. With a zone move, a filter or find by name it does (sections 13.3 and 13.4). **Reading order's largest wells cell has 470 wells.**
- **265 wells are within a meter of another well.** They are announced "at the same spot", but the map draws them on top of each other.
- **A large layer has no nearest neighbor per compass sector**, so `focus.neighbor`, which no mode binds, has nothing to go on there.
- **A layer used by two scenarios is decorated twice** (cities and districts, for `starter` and `wells`).
- **The label point of an area whose center of mass is outside it** is found along horizontal lines only. For a thin upright sliver it can be close to an edge, though always inside.
- **No scenario has lines.** Roads, streams and fault traces (L1 to L3 in the motivation document) need their own structure and are not covered.

New in Milestone 4, hosting:

- **The deployed site has not been seen on GitHub Pages yet.** The build is tested on a stand-in that behaves like it (`scripts/serve-pages.ts`): a sub-path, no fallback page, `404.html`. The real thing needs a push and one setting (README, "Deploying").
- **The basemap key is checked with one request** to the basemap service's style address. A key that the service accepts there but that cannot load tiles (a key limited to other services) would draw no basemap and show no message. No real key was used in building this, so the accepted path is tested only against a stand-in answer.
- **The key is in `sessionStorage`, which every page of the same site address can read.** On GitHub Pages that address is `<user>.github.io`, shared by all of that user's project sites. Other projects there could read the key if the same tab went to them.
- **A browser that blocks storage is never asked for a key**, because it would be asked on every page. It runs without a basemap.
- **The browser tests are not run by the workflow.** They are run by hand (`npm run test:e2e`, `npm run test:deployed`).
- **Every address ends in a slash now.** Old addresses without it still work.

New in Milestone 4, loading:

- **A command can take a moment.** A key that needs a file acts when the file is here. "Loading." is said after 0.8 seconds. How that sounds with a screen reader, and whether held-back presses surprise anyone, is not known.
- **The log has two entries for a command that waited**: `pending` with the input, then the result, deferred. Counts are right, but a reader of a recording has to know.
- **A region search of a large layer loads many cells**, one for every cell that has a listed well, because the list is made of the snapshot's own facts. **The list mode loads the whole wells layer in the background** (about 4.3 MB, 0.5 MB as sent) to have its lines, and the card says how far it is.
- **The skeleton of the wells layer is 259 KB**, most of what a wells stage waits for. It holds the three orders of all 5,673 ids. A layer of a hundred thousand features would need that split too.
- **Only the layer marked `large` is split.** The block groups (499) load whole files, of which `around.json` and `neighbors.json` are several hundred KB each, but only when a command needs them.
- **`near` parts are the largest files**: up to 880 KB for the densest wells cell. They are loaded only when "Near this place" is opened there.
- **What is loaded ahead is a guess**: the next and previous place, the cell under the cursor, the places the arrows lead to. A jump elsewhere waits.

New in Milestone 4, find and filter:

- **With a filter on, a step that only the filter made says no distance or direction.** The build step measured the steps of the layer's own orders. Two places that follow each other because the ones between them were filtered out have no measured step, and nothing is computed at run time (AGENTS.md, rule 4). The list says "Well 703" where it would have said "Well 703, 0.2 miles south of the previous".
- **One filter at a time.** "Domestic wells in Woodside" cannot be asked for.
- **"In Pacifica" means the zone "Where am I" names**: the smallest zone that holds the label point. 94 wells are in no city, and no city filter finds them.
- **The filter by distance has four fixed distances per layer** (0.1 to 1 mile for wells, 1 to 10 miles for the others), measured between label points.
- **In the arrow picker a filter can cut places off**, because arrows lead only to places that pass. The menu then has "Next place in the filter" and "Previous place in the filter", and the mode says so, but that is the layer's order, not arrows.
- **The wells' types are listed as the county has them**: "Domestic" and "DOMESTIC", "Agriculture" and "Agricultur", and single letters. 3,672 wells are under "Not given".
- **A filter is not in a settings profile**, because it belongs to one layer of one scenario. It is in the page address.
- **Find by name takes typing**, so it is for keyboards. It searches the focus layer only, lists 8 results, and the focus region has no field. A switch user narrows with a filter.
- **The embedded map has the filter in its menu but no filter row and no find field.**
- **Changing layer or level clears the filter**, which is said ("Filter cleared.").
- **A cell's place names are of the whole cell**, not of the places that pass. With "in Woodside" on, a cell that holds 4 Woodside wells among many of Redwood City is still announced "Emerald Lake Hills (unincorporated) and Redwood City".

Input counts are in `docs/benchmark.md` (section 12.2). The Milestone 2 table that stood here measured each mode from a different start, so its numbers could not be compared; it is kept at the end of that file as history.

## 10. Milestone 2: what was built

Milestone 2 followed hand testing of the three Milestone 1 modes, and replaced the proposal that stood here.

1. **Interface design**: the Blueprint sketch look and one focus standard (section 8, `docs/UI.md`).
2. **Reading order mode**, a rework of `segmentation` (section 5.2).
3. **Arrow picker mode**, replacing `direction` (section 5.3).
4. **One-switch auto-scan**, the `switch1` profile (section 3).
5. **Input timing settings**: press patterns, debounce, hold duration (section 11).
6. **Command menu**, with `info.around`, `info.containedBy` and `mode.settings` (section 2.1).
7. **Settings profiles**: one settings object, named profiles, sharing as a URL (section 11).

`focus-region` was kept as it was, with its feature highlighting.

## 11. Input timing and settings profiles

### 11.1 Press timing

Press timing is treated as an ability, like sight or reach. A press interpreter (`src/input/timing.ts`) sits between the keys and the commands in every input profile. Everything is off by default, and every time is a setting.

| Setting | What it does | Range |
| --- | --- | --- |
| Hold duration (`holdMs`) | A press must last this long to count. Shorter presses are dropped. | 0 to 2 s |
| Debounce (`debounceMs`) | A press that starts within this time of the end of the last press that counted is dropped. For tremor. | 0 to 2 s |
| Long hold (`longHoldMs`, `longHoldCommand`) | A press held this long runs the mapped command, once, at that moment, instead of its normal action. | 0 to 5 s |
| Several presses (`multiCount`, `multiWindowMs`, `multiCommand`) | This many presses of one input inside the window run the mapped command, and nothing else. While it is on, a press waits for the window to close before it acts. | 2 to 5 presses in 0.3 to 5 s |
| Several presses count on (`multiInput`, Milestone 4) | The input the pattern is made on: every input, Space (switch 1) only, or Enter (switch 2) only. Only that input waits for the window. | `any`, `switch1`, `switch2` |

- **Commands a pattern can run:** open the menu, leave the map, describe, where am I, pause or resume scanning, help.
- **The suggested pattern is a long hold of 1 second for "open the menu"** (`longHoldCommand` defaults to `menu.open`; `longHoldMs` defaults to 0, which is off). It gives every profile one way into the menu from anywhere, and so gives switch users a way out of the stage.
- **Order of the checks:** debounce first, then hold duration, then patterns. Debounce is measured per input, from the end of the last press that counted, so a press that was too short does not hold back the next one.
- **When timing is on, a press is decided when the key is let go** if hold duration or long hold is in use, so a long hold does not also run the normal action. With all timing off, every key down is a press at once, as in Milestone 1.
- **A multi-press pattern holds presses back** (Milestone 3). The window opens at the first press of an input. If the pattern completes inside the window, only the pattern's command runs: the presses that made it up never act. If the window closes first, the presses that were held back act then, each once, in the order they were made (two presses that fall short of a three-press pattern are two actions). A press after the window starts a new window. Each input has its own window. With no pattern on, presses act at once, as before. The Press timing page says the cost plainly: turning the pattern on announces "Each press now waits up to 1 second before it acts, to see if more presses follow", and the row "Delay this adds to each press" shows it.
- **A pattern can be limited to one input** (Milestone 4). With the pattern on every input, which is still the default, each arrow key and each switch waits for the window. Set on one named input, only that input waits and only it can make the pattern; every other input acts at once, key repeat included, and a press of another input between two presses of the pattern does not break it. The named inputs are the two switch keys, Space and Enter, under every input profile: with two switches that is "only the select switch", with a keyboard "only Enter", and with one switch (where either key is the switch) it gives one key that acts at once and one that makes the pattern. Hold duration, debounce and the long hold still apply to every input. The Press timing page has the row "Several presses count on", says who waits when it changes ("Each press of Enter (switch 2) now waits up to 1 second before it acts, to see if more presses follow. Every other input acts at once."), and shows it on the row "Delay this adds to each press". The setting is in profiles and in the address (`presseson`). In the code the interpreter's `down()` takes a third argument, whether the pattern applies to this press (`patternApplies` in `src/session/settings.ts`).
- **The auto-scan stands still while a press is held back** (`Scanner.hold`), so the press acts on the item it was made on, not on the item the scan would have reached a second later.
- **Escape is not timed.** It acts at once, and drops presses that were being held back.
- **Honest counts.** A command run by a pattern is logged with the pattern's name and its number of presses, and `inputCount()` counts every press of a multi-press pattern. A dropped press is logged in `registry.ignored` with its reason (`debounce` or `too-short`). `inputCount()` counts commands that came from a physical input; `pressCount()` adds the dropped presses. The lab probe (`window.__lab`) gives both.
- A press in progress is forgotten when the map loses focus or the mode exits, so no timer outlives the mode.

### 11.2 One settings object

Every stage setting is one object (`Settings` in `src/session/settings.ts`): input profile, verbosity, screen off, order, map motion, the long-move share, the scan time, cursor size, the limit for two-step arrows (`arrowGroupOver`, Milestone 3), the list mode's view and headers (`listView`, `listGroups`, Milestone 3), pinned commands, and the eight press timing values. `sanitizeSettings()` makes any input into valid settings (numbers clamped, unknown choices replaced by the default), and it is used for the URL, for stored profiles and for every change.

All of it can be changed from the command menu's Settings and Press timing pages with any input profile. The stage bar keeps quick controls for the input profile, verbosity, screen off and scan speed.

### 11.3 Profiles

A profile is a named copy of the settings object plus the mode it was saved in (`src/session/profiles.ts`, `src/session/profile-menu.ts`).

- **Save:** type a name in the stage's "Profile name" field, or choose "Save these settings as a new profile" on the menu's Profiles page, which uses the next free name ("Profile 1"). Saving under an existing name replaces it.
- **Switch:** the Profiles page lists the saved profiles. Choosing one applies all its settings at once. A profile saved in another mode opens that mode's stage with the profile's settings, because each mode has its own route.
- **Share:** the stage keeps its address in step with the settings, so the address is the shareable form of a profile. "Copy a link to these settings" puts it on the clipboard. The link names the mode, every setting that is not at its default, and the profile's name. Opening it sets everything up and saves nothing.
- **Storage:** `localStorage`, under the key `map-lab.profiles.v1`. Every read and write is inside try and catch, because storage can be blocked, full or missing; even reading `window.localStorage` can throw. If a save fails, the user is told, the settings stay in use, and the address of the page is the fallback copy. Stored profiles are checked with `sanitizeSettings()` when they are read, and broken entries are skipped.
- The settings summary shows the profile in use, or "Commute, changed" after a setting was changed, or "Not saved". The address names the profile only while the settings are still the profile's.
- Nothing about a profile leaves the browser unless the user shares the link.

## 12. Milestone 3: what was built

Milestone 3 had two goals: make the measurements fair and get the lab ready for testing with real users; then add the next modes and a larger dataset. It replaced the proposal that stood here.

1. **Two fixes from review**: Escape closes one layer at a time; multi-press patterns hold back their presses (12.1).
2. **Fair measurement**: benchmark tasks with a common start, and a generated table (12.2).
3. **Session recording and a task runner** for hand tests, and `docs/TESTING.md` (12.3).
4. **Two-step arrow scanning** where a feature has many neighbors (12.4).
5. **Zone navigation**: `focus.parent` and `focus.child`, `hierarchy.json`, and the `nested` scenario (12.5).
6. **The list mode** (12.6).
7. **The `wells` scenario**: a layer over the record limit, and a build step that scales to it (12.7).
8. **Three things that were not asked for** (12.8).

### 12.1 Two fixes from review

- **Escape closes one layer at a time** (section 2.1 and section 3).
- **Multi-press patterns hold back their presses** (section 11.1).

### 12.2 Fair measurement

The Milestone 2 input counts could not be compared across modes, because each mode started from a different place.

- **Benchmark tasks** are data: `src/benchmark/tasks.json`, read through `src/benchmark/tasks.ts`. Each task has an id, a kind, a scenario, a layer, a start feature, a target feature and the question it stands for. The start and target labels are in the file for people who read it, and a test checks them against the data. The file lives in `src/` and not in `tests/` because the task runner on the stage reads it too (section 12.3).
- **The six starter tasks:** a short hop (Redwood City main library to Belmont Library), a long hop across the county (Westlake Branch in Daly City to Menlo Park Library), a target at the edge of the map (CSM Library to East Palo Alto Library), a polygon target (the city of San Mateo to the city of Half Moon Bay, which passes the unincorporated area with 25 neighbors), a target inside a crowded area (Millbrae Library to the Community Learning Center in South San Francisco) and a P0 target (Caltrain station 16 to Caltrain station 9, which have no names).
- **Every mode can be started at a feature.** `ModeContext.start` (an optional field) names a feature of the session's layer. Reading order starts on that place, inside its cell, at the feature level. The arrow picker starts on it. The focus region has no feature focus, so its region starts centered on it. An unknown id is ignored and the mode starts where it would by itself. On a stage or an example page the address gives it: `layer=<layer id>&start=<feature id>`. `layer` alone sets the focus layer.
- **The benchmark** (`tests/benchmark/`) finds, for each task, mode, order setting and input profile, the cheapest path the mode offers, plays it key by key on the real mode in the unit test harness, and reads the counts from the command log. Reading order compares stepping forward, stepping back, and going out to the cells and in again. The arrow picker takes the cheapest chain of arrows, where the cost of an arrow is the scrolling to reach it plus one Select. The focus region has no structure to plan on, so every plan of the shape "resize, move along one axis, move along the other, list, step to the result" that puts the target in the region is played, and the cheapest is kept.
- **What is recorded:** inputs (physical presses), scan steps that went by, and for one switch the total time at the default scan speed. The time is computed from the scan steps (steps times 1.5 seconds, plus one scan time when the task starts by waiting, because the first item waits twice as long); the benchmark checks the formula against the scan timer on a fake clock. Presses count as instant.
- **A task is done when the target has the focus and stays there.** With one switch in a mode where the scan moves the focus (reading order, the list), the last press is the one that stops the scan on the target.
- **The focus region's live query is answered from the snapshot** in the benchmark, so the table is the same on every run.
- **The table** is `docs/benchmark.md`. `npm run benchmark` writes it; `npm test` runs the same code and fails when the file no longer matches what the modes do. It is never edited by hand. The Milestone 2 Belmont table is at the end of that file as history.

### 12.3 Session recording and the task runner

For hand tests with a screen reader (VoiceOver, NVDA) and real switches. `docs/TESTING.md` is the script for a tester.

- **The "Test session" card** is on every stage, in the side column (`src/stage/session-card.ts`). It has the "Record this session" button, the task list, the question, Start and Give up, a note field, and the export buttons.
- **Recording is off by default.** While it is off nothing is kept. While it is on, the recorder (`src/session/recorder.ts`) keeps: every command log entry (command, arguments, result, the input that caused it, the time, whether it was deferred), every announcement with its time, every press that press timing dropped and why, every settings change, which stage was opened with which settings, the start and end of each task, and the tester's notes. A command menu result is kept without the full list of rows (the row the cursor is on and the number of rows are enough).
- **The task runner** (`src/session/task-runner.ts`): pick a benchmark task (section 12.2), read its question, press Start. Start exits the mode, sets the task's layer and start feature, and enters a fresh copy of the mode, so a task begins from the same clean state as a new page load; focus goes to the map. The task ends when the target has the focus after an input of the tester's, or when the tester gives up: with the Give up button, or with "Give up the task" in the command menu, which is there while a task runs and so works with every input profile. A scan step that passes over the target does not end the task; the press that stops there does. This is the same rule as the benchmark.
- **What a task result holds:** the outcome (reached, gave up, left unfinished), the time, the presses, the scan steps and the dropped presses. Unlike the benchmark, the time here is the real time of the session.
- **The end of a task is one announcement.** The mode announces the place; the runner then announces the same text followed by "Task done. Found Belmont Library in 14 s: 5 presses." so that the result does not cut the name of the place off.
- **Export:** "Save the session (JSON)" and "Save the summary (text)" hand the tester a file made in the page (a Blob and a download link). Nothing is sent anywhere, and a browser test checks that saving makes no request. The summary is also shown in the card after recording stops. It lists the stages opened, each task and what it took, totals, the longest announcement, announcements over 160 characters, and an estimate of the announcements that were replaced before they could have been heard at 180 words a minute (the question "did auto-scan talk over itself").
- **A recording survives a change of mode.** Every mode has its own route, so a session over several modes is several page loads. The recording is kept in the tab's `sessionStorage` (key `map-lab.recording.v1`), written when a task ends, when recording stops and when the page is left, and picked up by the next stage. Storage access is guarded as for profiles; if the browser will not keep it, the card says to save before leaving the page. Discard removes it; so does closing the tab.
- **In the address:** `task=<task id>` picks a task and puts the mode at its start; `record=on` turns recording on unless a recording is already there. The mode selector keeps both.
- The command menu got `setSessionItems()`: items the page adds after Help for as long as they apply. The mode contract did not change.

### 12.4 Fewer arrows where a feature has many neighbors

Two-step scanning in the arrow picker: section 5.3. The benchmark measures the arrow picker twice, with the default limit of 8 and with two-step scanning off.

### 12.5 Zone navigation (`focus.parent`, `focus.child`)

The two focus commands that were in the vocabulary since Milestone 1 are built. They read `hierarchy.json` (section 4).

- **`focus.parent`** moves to the zone that contains the focused feature. **`focus.child`** enters the focused zone: the focus goes to its first child in the layer's current order (reading, snake or Hilbert). With a `layerId` argument it enters that child layer; without one, the first child layer that has something in this zone.
- **Both change the focus layer.** The result is a new kind, `level`, with the place left, the place reached, its layer, its position, the zone it is in (`within`), what is inside it (`inside`) and, going down, what else the zone holds in other layers (`also`).
- **The level is announced.** At the top of the hierarchy: "District 3, 2 of 5 supervisor districts." Below it: "Belmont, city or community, 1 of 4 in District 3." Going in where the zone holds more than one kind of thing: "Belmont Library, library, 1 of 1 in Belmont. Also inside Belmont: 1 Caltrain station and 1 zip code point." At the full level, what is inside the new place is added. The arrow picker adds how many arrows lead on.
- **Siblings.** After either command, `focus.next` and `focus.prev` step through the siblings: the other children of the same zone, in order (the session's `scope`). At the top level they step through the whole layer. In reading order, going back to the cells ends the limit; in the arrow picker the arrows never had it.
- **Blocked moves name what is missing:** "Caltrain station 3 is not inside any city or community.", "Nothing is inside Princeton (unincorporated).", "There is no larger zone above the supervisor districts.", "Nothing is inside the Caltrain stations here."
- **Where they are exposed:** reading order and the arrow picker. Keyboard: U (up) and I (in). Every profile: "Go up to the zone this is in" and "Go inside this zone" in the command menu, after "Inside which zones". Where the focused zone holds more than one kind of thing, "Go inside" opens a page that lists the kinds with their counts. The menu shows the two items only in modes that expose the commands, so the focus region's menu is unchanged.
- **Modes handle the `level` result** like a change of layer plus a move: reading order rebuilds its cells for the new layer and puts the cell outline on the new place's cell; the arrow picker lands on the new place with its arrows.
- **A mode's exit now always clears the session's scope** (`startMode`'s stop function), whichever command set it.
- `focus.back` does not cross levels: it skips history from another layer, as before.

### 12.6 List flattening mode (`list`)

A fourth mode: section 5.4. It ships with the full checklist: its spec, unit tests for its commands and for what each item says (`tests/unit/list.test.ts`), the shared teardown test, a task test for every input profile and its embedded behavior (`tests/e2e/list.spec.ts`), the axe-core runs on its explainer, stage and example page routes, and its rows in the benchmark. The mode contract gained one optional field, `ctx.list`.

### 12.7 A large-layer scenario (`wells`)

The county Wells layer has 5,673 points, over the service's limit of 2,000 features for one request.

**Snapshot.** Paging as in `docs/DATA.md`: 3 requests, 5,673 features, which is the service's own count. `meta.json` now records the service's `maxRecordCount` and how many requests the snapshot took.

**Fields left out.** The brief said to leave out `APN` (a parcel number). The `Name` field turned out to be a street address in most records, and `Comments` is free text that sometimes names an owner. Those two, and `PermitNumber`, `Driller` and `TempLink`, are left out as well: a layer's `omitFields` in the catalog are never asked for, so they are in no file. The snapshot keeps `Type`, `Diameter`, `DTW` and `TD`. Wells are labeled "Well 1251" from the object id, like the Caltrain stations. The focus region's live query asks only for the kept fields too, so a field that was left out does not come back that way.

**Decoration time.** With the Milestone 2 build code, decorating 5,673 points did not finish in 10 minutes. It now takes about 8 seconds for the wells layer and under 10 for the scenario. What changed:

- Distance and bearing are Turf's formulas written out in `scripts/decorate-lib.ts`. Turf wraps each call in checks and objects, and a large layer needs tens of millions of calls. A test checks that the written-out formulas give exactly Turf's numbers, and the starter and nested files came out byte for byte the same.
- `nearestIn` keeps the nearest few while going through the others once, instead of sorting all of them for every feature.
- Bridges (section 4, adjacency) are first tried from the natural neighbor links that were trimmed as too long, shortest first. The shortest link out of any group of points is always a Delaunay edge, so these are the right candidates, and the search over all pairs has nothing left to do.
- Points at the same spot are bridged directly. 265 wells are within a meter of an earlier well (one spot has 28). The triangulation leaves such points out, and the old code then searched all pairs once for each of them. This was most of the 10 minutes.

**Decoration size.** `neighbors.json` came out at 3.9 MB, over the limit of "a few MB" (the script warns over 3 MB). It was not shipped like that. A layer marked `large` in the catalog now gets no nearest neighbor per compass sector (`sectors` is empty and the file says `sectorsOmitted`): finding them was the slowest step left, and no mode has moved by them since Milestone 2. The arrow picker's `adjacent` links are complete. Sizes now, uncompressed: `around.json` 2.65 MB, `order.json` 1.88 MB, `neighbors.json` 1.74 MB, `index.json` 1.06 MB, the rest under 1 MB each; about 9 MB for the scenario, and about 1.2 MB gzipped. A test keeps every decoration file of the scenario under 3 MB. All of it was loaded when the stage opened, which took 2 to 3.5 seconds on a laptop; since Milestone 4 the layer is split by cell and loaded as it is needed (section 13.2).

**The focus region hits the real record limit.** A region 40 miles wide over the county holds almost every well. The live service returns 2,000 features and `exceededTransferLimit`. The mode then asks the service for the count alone, and says:

> This region holds 5,635 wells, but the service lists only 2,000 at a time. 3,635 are missing from this list. Make the region smaller to reach them all. The first 2,000: Well 261, Well 925, Well 593, Well 1921, Well 1589 and 1,995 more.

That is the text from a live query on 2026-11-24 (`LIVE=1 npx playwright test tests/e2e/wells.spec.ts -g "real service"`; the test is skipped without `LIVE=1`, and the other tests answer the query from the snapshot, cut at 2,000 in the same way). If the count cannot be had, it says "This region holds more than 2,000 wells, and the service lists only 2,000 at a time. Some are missing from this list." Only the listed wells can be stepped through. The live service does not return features in the order of their ids, so which 2,000 come back is the service's choice.

**The other modes at this size.** Each stage opens in 2 to 3.5 seconds and draws a key press within one or two frames, because nothing is searched at run time (measured in the page by `tests/e2e/wells.spec.ts`). Whether they are usable is a different question, and the benchmark task `large-layer` (Well 1251 in Half Moon Bay to Well 453 in Woodside, about 9 miles) answers it:

| Mode | Keyboard | Two switches | One switch |
| --- | --- | --- | --- |
| Focus region | 27 | 35 | 27 presses, 8 scan steps, 13.5 s |
| Reading order (reading order) | 32 | 33 | 4 presses, 30 scan steps, 45 s |
| List (reading order) | 78 | 199 | 121 presses, 79 scan steps, 118.5 s |
| List (snake) | 34 | 37 | 7 presses, 31 scan steps, 46.5 s |
| Arrow picker | 362 | 421 | 154 presses, 267 scan steps, 402 s |

- **Reading order holds up.** 86 cells, then the wells of one cell. The cost is the largest cells: one has 470 wells, and a target late in it is hundreds of steps away.
- **The list works but is long.** 5,673 lines are real page content and stay responsive. The header jumps carry most of the way; how far depends on where the headers fall in the chosen order, which is why snake order is so much cheaper for this target.
- **The arrow picker does not scale to a long hop.** Every arrow goes to a next-door well, so 9 miles is 144 arrows. Two-step scanning does not help, because few wells have more than 8 arrows. It is still fine for looking around a well. It needs a way to travel far (section 13).
- **The focus region is the cheapest here**, which is the opposite of the small layers: with 5,673 points a region 2.5 miles wide already holds few enough to list. Its best case assumes the tester knows which way to go.

**Wells at the same spot.** Two features under a meter apart have no direction between them. Announcements say "at the same spot" instead of "50 feet north", and in two-step arrow scanning they are a group of their own, "At the same spot, 27 places", before the compass directions.

**Shared layers.** Cities and districts are decorated a second time for this scenario, in `public/data/cities/in-wells/` and `public/data/supervisor-districts/in-wells/`, because their `around.json` and `hierarchy.json` depend on the wells. The hierarchy is district, city, well; 94 wells are in no city.

### 12.8 Changes that were not in the brief

- **Label points.** The label point of an area whose center of mass is outside it was a vertex on its border. It is now well inside (section 4). This was found because two block groups landed in the wrong census tract, and it also corrected one starter fact: "Zip 94014, Daly City" is in Daly City, not in San Bruno Mountain Park. It moved the label points of 3 zip code areas.
- **The wells' `Name` and four more fields were left out**, not only `APN` (section 12.7).
- **`AGENTS.md` rule 5 and rule 6 were reworded** to match the new Escape behavior, which the brief asked for and the old wording ruled out.

## 13. Milestone 4: what was built

Milestone 4 exists mostly to make testing with real people possible: the site goes online, and the biggest problems testers would hit are fixed first. It replaced the proposal that stood here.

1. **Hosting without a key in the code** (13.1).
2. **Decoration loaded when it is needed**, and the wells layer split by cell (13.2).
3. **Find and filter**: `filter.set`, `filter.clear` and find by name (13.3).
4. **Benchmark paths that use zone moves** (13.4).
5. **A press pattern limited to one input** (13.5, section 11.1).
6. **Ready for the first test sessions** (13.6).
7. **Changes that were not in the brief** (13.7).

### 13.1 Hosting without a key in the code

The site is public on GitHub Pages. The ArcGIS basemap key is in no file of the repository, the build output or the deployed site.

- **The build-time key is gone.** `VITE_ARCGIS_API_KEY` and `.env.local.example` were removed. No setting is read from the build environment except the base path.
- **The key form.** The first page a visitor opens shows a labeled field, "Use this key" and "Continue without basemap" (`src/pages/key.ts`). The page that was asked for is shown after the choice, at the same address. It is a plain form on purpose; it is a stopgap.
- **Storage.** The choice is kept in the tab's `sessionStorage` (`map-lab.basemap.v1`, `src/site/basemap-key.ts`): a key, or "none". So the form shows once per visit. The key is not a setting, so it is in no settings object, no profile, no address, no recording and no saved file, and nothing logs it. A test checks each of these.
- **Changing or removing it.** Every footer has a link to `/basemap-key/`, which returns to the page it was opened from (only to an address inside the site). On a stage, Settings in the command menu has the row "Basemap key", with "Enter a key" or "Change the key", and "Remove the key", which takes the basemap off the map at once. The key is typed on the key page, because a menu cannot take text.
- **Without a key the site works.** The map draws the county layers on the plain background, as it could before. Every mode, the menu, recording and the tasks are the same.
- **A bad key.** Before the map is given a key, the basemap service is asked once whether it accepts it (`checkBasemapKey`, the style address of `arcgis/light-gray`). A key it refuses is removed and never reaches the map, so the map cannot fail on it; a plain message is shown under the map and announced after what was said last. If the service does not answer, the map goes on without a basemap and the key is kept for the next page. Error text that is logged has the key taken out of it.
- **A sub-path.** GitHub Pages serves a project at `/<repository>/`. Every address goes through `src/site/paths.ts` (`href`, `modeUrl`, `stageUrl`, `DATA_ROOT`), which adds the base Vite was built with (`BASE_PATH`, set by the workflow; `/` locally).
- **Deep links.** GitHub Pages serves files and has no fallback page. Two things were possible: the usual `404.html` that redirects, or pages that exist. Every link in this site is a full page load, so a redirect would have been taken on every navigation, with a "not found" status each time. So the build writes an `index.html` into a folder for every route (`vite.config.ts`, from the list in `src/site/routes.ts`), and `404.html` as one more copy for anything else: the site opens there too and shows the page, or "Page not found". Addresses end in a slash, which is the form such a host serves without a redirect; an address without it is completed in the address bar.
- **The workflow** (`.github/workflows/pages.yml`) runs lint, the type check, the unit tests and the build on every push, and deploys `main`. The browser tests are not run there: many wait for the map to draw, which hosted runners cannot be relied on for, and it could not be tried from here.
- **A key cannot ship by accident.** `npm run build` ends with `scripts/check-build.ts`, which reads every text file of the output and fails on a key-shaped string (`AAPK` or `AAPT` and 28 or more characters), on the old variable's name, and on the value of any variable in a local `.env` file. It names the file, never the match.
- **Public-site basics.** `<meta name="robots" content="noindex">`. The personal-project footer is on every page; on the stage it closes the side column, so it takes no height from the map. No analytics. Browser tests check that pages ask no one else for anything, and that a stage with the map drawn and no key asks only the ArcGIS SDK's own addresses and never the basemap service.
- **Tested as deployed.** `npm run test:deployed` builds for `/AccessGIS/` and tests on `scripts/serve-pages.ts`, a small server that behaves like GitHub Pages: a sub-path, folders served from their `index.html`, `404.html` with status 404 for the rest, text sent gzipped.

### 13.2 Decoration loaded when it is needed

A stage used to load every decoration file of its scenario before it said anything.

**The manifest.** `public/data/scenarios/<id>.json` is the one file a page reads first: the scenario's layers, their folders, counts, extents and source facts (so the attribution is shown at once). Everything else waits.

**Files on demand.** `src/data/store.ts` loads a file the first time something needs it and merges it into the same `LayerData` the modes have always read (`layer.context.features[id]`), so reading stays synchronous. A need is a kind of fact about some features of a layer:

| Kind | A small layer | A split layer |
| --- | --- | --- |
| `order` | `order.json` | `order.json`, a skeleton |
| `core` (name, place, attributes, city and district, the steps of each order) | `index.json`, `context.json` | `cells/<cell>.json` |
| `containment`, `hierarchy` | `containment.json`, `hierarchy.json` | in `cells/<cell>.json` |
| `neighbors` | `neighbors.json` | `cells/<cell>.neighbors.json` |
| `around` | `around.json` | `cells/<cell>.around.json` |
| `near` | `near.json` | `cells/<cell>.near.json` |
| `salience`, `filters` | `salience.json`, `filters.json` | the same |
| `names` | `index.json` | `names.json` |

**Split by cell.** A layer marked `large` (wells) is written by cell, using the cells `order.json` already had. The skeleton keeps the grid, the cells and the three orders of ids, and adds the city or district of every feature (`zones`), so that a list of the layer has its headers at once. It leaves out the per-feature entries and the steps, which are in the cell parts. Wells: 86 cells, four parts each; the largest part of a well's own facts is 330 KB.

**What a command reads.** `src/data/needs.ts` says, for each core command, which facts it reads; a mode adds its own with `needs` and `focusNeeds`. A function there never loads anything and never fails on data that has not arrived: it names what it can tell from what is loaded so far, and the store asks again after each load. So "the parent of this place" is first a need for the place's hierarchy entry and, on the next round, for the parent itself; and the arrow picker's "a place and the places its arrows lead to" is first the place's links.

**Waiting.** Section 2 (command results) and section 3 say how a command waits. In short: with its data loaded a command runs at once, exactly as before; otherwise it is logged as `pending`, runs when the data is here, and later presses queue behind it in order.

**What each mode needs to say where it starts:**

| Mode | Files before the first announcement |
| --- | --- |
| Reading order, focus region | The manifest and the layer's `order.json`. Cells are announced from the order alone. |
| List | Those, and the first item's facts (one cell part, or `index.json` and `context.json`). The rest of the list of a large layer is loaded after the announcement, in the list's order, four cells at a time; the card says "Loading the list: 1,200 of 5,673 lines so far." Each line carries its own number, so the numbers are right while lines are missing. |
| Arrow picker | Those, the place's links, and the facts of the places they lead to. |

**Ahead of time.** After each result the next steps are loaded in the background: the next and previous place where the mode has keys for them, the cell under the cursor in reading order, the places the arrows lead to in the arrow picker.

**The proof that nothing is missed.** A unit test plays the same keys on every mode twice, once with everything loaded first and once loaded on demand, in all three scenarios, and requires the same announcements (`tests/unit/loading.test.ts`). It found one fault: the focus region said "Searching." for any waiting command.

**Before and after.** Measured by `tests/deployed/loading.spec.ts` on the built site, served gzipped as GitHub Pages serves it, with the map off so that only decoration is counted. "Slow" is a connection of 10 megabits a second with 40 ms to the server. The ranges are over the four modes.

| | Before | After |
| --- | --- | --- |
| Starter: files before the first announcement | 54 | 2 to 6 |
| Starter: their size, and as sent | 537 KB, 91 KB | 20 to 59 KB, 4 to 10 KB |
| Starter: time to the first announcement, this machine | 124 to 180 ms | 109 to 166 ms |
| Starter: the same, slow connection | 702 to 710 ms | 331 to 393 ms |
| Wells: files before the first announcement | 27 | 2 to 5 |
| Wells: their size, and as sent | 9,127 KB, 1,222 KB | 259 to 287 KB, 63 to 67 KB |
| Wells: time to the first announcement, this machine | 245 to 430 ms | 101 to 163 ms |
| Wells: the same, slow connection | 1,301 to 1,492 ms | 397 to 534 ms |

The test now fails if a stage asks for more than 8 files, 400 KB (100 KB for starter) or 100 KB as sent before it speaks.

### 13.3 Find and filter

The benchmark showed that on a large layer every mode is slow over a long distance. The answer is to narrow the set first, or to name the place.

**What a filter is.** One of three (`FilterSpec` in `src/commands/types.ts`): the features with one value of an attribute ("type Domestic"), the features in one zone ("in Pacifica"), or the features within a distance of one feature ("within 1 mile of Well 453").

**Worked out in the build step.** `filters.json` lists every value of a layer's filter fields (`filterFields` in the catalog: the wells' Type, the libraries' City, the zip points' post office and type) and every zone of the layers above it (the layers it is a child of in the scenario's hierarchy, and for points the city and district layers), each with the ids of its features. A feature is in the zone that containment calls its primary one. `near.json` lists, for each feature, the features within the largest of four distances, nearest first, and how many are within each. So setting a filter is a lookup, and nothing spatial is computed at run time.

**What it changes.** `session.sequence()` is the order of the features that pass: fewer cells, fewer rows, a shorter list. `session.hop()` gives the distance and direction of a step only when the build step measured it, that is, when the two places follow each other in the layer's own order. Every mode then moves through the filtered layer:

- **Reading order** has only the cells with a place that passes, counted as filtered ("Filter: in Pacifica, 46 of 5,673 wells. Cell 1 of 3: Pacifica. 35 wells.").
- **The list** has only those lines, numbered from 1.
- **The arrow picker** draws only the arrows to places that pass. The places that pass may then not all be joined, so its menu gets "Next place in the filter" and "Previous place in the filter", and the mode says so when arrows alone do not reach everything.
- **The focus region** lists only what passes ("12 wells type Domestic: ...").

**What is said.** "Filter: in Pacifica, 46 of 5,673 wells." and then where the focus is. The focus stays where it is when that place passes; otherwise it goes to the first place that does. "Filter cleared. 5,673 wells." A filter belongs to one layer: changing layer or level takes it off, and says "Filter cleared." first. A mode entered with a filter on says it in its first sentence.

**Chosen from lists, never typed.** The command menu's Filter page lists "Clear the filter" (when one is on), "By type", "In a city or community", "In a supervisor district" and "Near this place". Each opens a list of values with how many features each holds. A list of more than 12 values is chosen from in two steps, a group and then a value, as the arrow picker does with directions and arrows: the 45 cities are 7 groups of at most 7, each named by its first and last value ("Atherton to Country Club Park (unincorporated): 7 values, 751 wells"). The groups are cut to about the same size, about as many groups as values in a group, so neither step is long. A unit test sets a filter with two switches only.

**Always in sight, said on request.** The stage's side column starts with the filter ("in Woodside, 108 of 5,673 wells.") and a "Clear the filter" button, which runs `filter.clear`. The overview (O) says the filter first, and the menu's Filter row shows it.

**In the address.** `filter=zone:cities:47`, `filter=attr:Type:Domestic`, `filter=near:453:805`. The stage keeps it in step, with `layer` when the layer is not the scenario's usual one. So a reload, another mode and a shared link keep the filter, and a task started while a filter is on starts filtered.

**Find by name** (`src/find/find.ts`, `src/stage/find-card.ts`). A labeled text field with a list of suggestions, built to the ARIA combobox pattern: `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`; the list is a `listbox` of `option`s. The first result is picked as you type. Up and Down pick another, Enter goes to it, and focus returns to the map. Escape closes the results, then goes back to the map; it never leaves the stage from the field. Slash on the map, or "Find by name" in the menu, moves to the field (`find.open`). Choosing a result runs `focus.jumpTo`, logged with the input `find` and the number of keys the search took. A whole name ranks first, then a whole word of it, then the start of the name, the start of a word, and anywhere: "453" finds "Well 453" before "Well 4530". With a filter on it finds only what passes. A large layer's names are one file (`names.json`, 106 KB), loaded when the field is first used. Reading order and the arrow picker now expose `focus.jumpTo`; the focus region has no place in focus, so its field is off and says why.

**How they compare** (`docs/benchmark.md`, Well 1251 in Half Moon Bay to Well 453 in Woodside):

| Mode | Keyboard: plain | with a filter | with find | Two switches: plain | with a filter | One switch: plain | with a filter |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Focus region | 27 | 32 | no field | 35 | 56 | 13.5 s | 43.5 s |
| Reading order (reading order) | 32 | 37 | 5 | 33 | 48 | 45 s | 64.5 s |
| List (reading order) | 78 | 38 | 5 | 199 | 49 | 118.5 s | 66 s |
| List (snake) | 34 | 28 | 5 | 37 | 37 | 46.5 s | 42 s |
| Arrow picker | 362 | 33 | 5 | 421 | 52 | 402 s | 61.5 s |

- **Find by name is 5 presses whatever the mode**: Slash, "453", Enter.
- **A filter costs about a dozen presses to set**, so it pays where the plain path is long: the arrow picker falls from 362 presses to 33, and the list from 78 to 38. Where the plain path was already short (reading order's cells, the focus region) the filter costs more than it saves for this target, because Woodside still has 108 wells.
- **With a filter the modes are close to each other**, which they were not before.

### 13.4 Benchmark paths that use zone moves

The benchmark was a best case that never used `focus.parent` and `focus.child`. It now also searches paths that do, in the modes that expose them (reading order and the arrow picker): up one level, two levels and so on, across to the zone the target is in by the mode's own moves on that level's layer, and down again level by level, moving at each level to the zone or place that leads to the target. Every such plan is played on the real mode and the cheapest is kept, which is the plain path where zones do not help. Up and in are U and I on a keyboard and rows of the command menu with switches, so with switches each costs opening the menu and moving to the row.

`docs/benchmark.md` has both numbers for every task, and the zone paths that won. For the wells task:

| Mode | Keyboard: without, with | Two switches | One switch time |
| --- | --- | --- | --- |
| Reading order (reading order) | 32, 31 | 33, 33 | 45 s, 45 s |
| Reading order (Hilbert) | 39, 30 | 135, 114 | 198 s, 160.5 s |
| Arrow picker | 362, 31 | 421, 60 | 402 s, 70.5 s |

- **The arrow picker's long hop is solved by zones**: up to Half Moon Bay, two arrows across the cities to Woodside, in, and seven arrows. 362 presses become 31.
- **On the small layers zones rarely help.** Three of the thirty rows of the six starter tasks get shorter, each for the keyboard only.
- **With switches the menu is the cost.** In reading order "Go up" and "Go inside" are the sixth and seventh rows of the menu, so with two switches a zone move is 7 presses or more. Pinning them would bring that down; the benchmark uses the default settings.

### 13.5 A press pattern limited to one input

Section 11.1. The setting is `multiInput`.

### 13.6 Ready for the first test sessions

- **`docs/TESTING.md`** is written for the hosted site: its address, the key form, the "Loading." a tester may hear, the three wells tasks (plain, with a filter, with find), what to note about filter and find, and how to send a session back: save the two files and email them. Nothing uploads.
- **Recording and export on a deployed build, in three browsers.** `tests/deployed/session.spec.ts` walks the script on the built site in Chromium, Firefox and WebKit, which is Safari's engine: the key form, a stage from a recording link, a task run to its end, a note, a change of mode, find by name, stopping, saving the JSON and the summary, and discarding. It reads the saved files, and checks that the page made no request but plain reads of the site's own files. All three pass. A second test opens a stage with the map on in each: the mode works whether or not that browser can draw the map there.
- **Not done:** the walk on the real hosted site, which waits for the first deploy, and a real Safari, as opposed to WebKit.

### 13.7 Changes that were not in the brief

- **Every address ends in a slash**, because of how a static host serves folders (13.1).
- **`AGENTS.md`: the "Secrets" line** named the build-time key. It now describes the visitor's key.
- **The key field is a password field**, so a key is not shown while it is typed or shared on a screen.
- **The stage footer is in the side column.** Under the map it took 50 pixels from the map, which changed the map's scale.
- **A log entry can be `pending` for data, followed by a deferred result** (section 2). Counts are unchanged; readers of the log see one more shape.
- **The focus region no longer says "Searching." for a command that only waits for data.**
- **Data requests are marked high priority**, so that a command's file is fetched before the map's own code and tiles.
- **Zone filters are limited to layers above the layer.** A census tract is not offered "in a block group".
- **The wells' filter distances are 0.1 to 1 mile**, not up to 2: at 2 miles the "near" files came to 12 MB.
- **`find.open`** is a new core command. The brief named find by name and `focus.jumpTo`; getting to the field from the map needed a command, because no input may be handled without one.
- **The benchmark got two tasks**, `large-layer-filter` and `large-layer-find`, with the start and target of `large-layer`, so the three can be compared.

## 14. Proposed Milestone 5

Already planned, once there are real sessions:

1. **Fixes from the first test sessions.** Expect work on announcement length, on text that is said twice or not at all, and on auto-scan talking over itself. Two things to listen for that are new: how "Loading." and held-back presses feel, and whether find by name reads well in VoiceOver and NVDA (which differ on `aria-activedescendant`).
2. **The compatibility grid and scoring page.** The benchmark gives the best case for each mode and input, now with and without zone moves, a filter and find; the sessions will give what people needed. The grid should show both and say which is which.
3. **The narrative pages**, which are still placeholders.

Proposed in addition, in the order of what the sessions are most likely to ask for:

4. **Distance and direction for filtered steps.** With a filter on, a step that only the filter made says neither, because nothing spatial is computed at run time. Two ways to give it back: allow that one computation at run time, from the two label points, in a data module and not in a phrase (a change to AGENTS.md rule 4, so the owner's call); or measure every pair inside each zone in the build step, which covers zone filters only.
5. **Two filters at once** ("domestic wells in Woodside"), and the filter by distance ordered nearest first, with the distance from the center said.
6. **A way to type with switches**: a scanning keyboard for find by name, which would give switch users the 5-press path.
7. **Zone moves that cost less with switches**: "Go up" and "Go inside" as stops of their own, or pinned by default in the modes that have them. The benchmark shows the menu is most of their cost.
8. **A scan that gives an item more time when more was said about it**, instead of the same time for every item.
9. **Split every layer over a size by cell**, and split the skeleton too, for a layer of a hundred thousand features (Building Footprints).
10. **Run the browser tests in the workflow**, once it is known which of them a hosted runner can draw.

Later: the radar sweep mode, a scenario with line features, a dark theme.

Questions for the owner: whether testers bring their own key or get a shared one restricted to the site's address; whether the lab should move to its own site address, so that the key's `sessionStorage` is not shared with the owner's other GitHub Pages projects; and whether the wells should get their names back, which would make find by name a far better test than "Well 453".
