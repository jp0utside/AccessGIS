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
| Data | `layer.select(id)`, `layer.next`, `filter.set`, `filter.clear` | Change which data the focus moves through |
| Session | `mode.help`, `mode.settings`, `mode.exit` | Help, settings, leave the stage |

### Extensions for the first three modes

| Mode | Extension commands |
| --- | --- |
| `segmentation` | `cell.next`, `cell.prev`, `cell.enter`, `cell.exit` |
| `direction` | `neighbor.cycle`, `neighbor.go` |
| `focus-region` | `region.move(direction)`, `region.resize(delta)`, `region.open`, `region.scan`, `region.act` |

`region.scan` and `region.act` were added in Milestone 1 so the baseline can be used with two switches: `region.scan` steps through a short list of actions (move north, east, south, west, bigger, smaller, list, next result) and `region.act` does the one just heard.

### Command status after Milestone 1

Built: `focus.next`, `focus.prev`, `focus.neighbor`, `focus.jumpTo`, `focus.back`, `info.describe`, `info.whereAmI`, `info.overview`, `view.zoom`, `view.pan`, `view.fitFocus`, `view.setStep`, `layer.select`, `layer.next`, `mode.help`, `mode.exit`, and all extension commands above.

In the vocabulary but not built yet (they return `blocked` with reason `not-available`): `focus.parent`, `focus.child`, `info.around`, `info.containedBy`, `filter.set`, `filter.clear`, `mode.settings`.

### Command results

Every command returns a typed result (for example `{ kind: 'moved', from, to, distanceM, bearingDeg }` or `{ kind: 'blocked', reason }`). Announcements are built from results by the mode's templates. Results are also logged with a timestamp, so input counts and steps per task can be measured.

How this is built (`src/commands/`):

- `types.ts` holds the command ids and the `CommandResult` union. A result carries every fact its announcement needs (labels, city, district, distance, bearing), so templates never look anything up.
- `registry.ts` runs commands and keeps the log. Each log entry has a sequence number, a time stamp, the command, its arguments, the result and the input that caused it (profile and key or switch). `inputCount()` counts entries that came from a physical input.
- A command with no handler is `blocked`, never an error.
- Commands are synchronous. A result that arrives later (the focus region's live query) is logged with `registry.emit()` and marked `deferred`. The command itself returns `{ kind: 'pending' }` at once.
- `registry.call()` lets one command run another's handler without a second log entry. Only `region.act` uses it, so one switch press is one logged input.
- Commands change the session and return facts. They do not announce or draw. The mode turns results into announcements (`announce`) and map feedback (`render`).
- `focus.next` and `focus.prev` wrap around and say so in the result. They move through the session's scope when one is set (a cell's features, a region's results), otherwise through the whole layer in Hilbert order.

## 3. Mode contract

The contract as built in Milestone 1 (`src/modes/types.ts`):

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
  embedded?: EmbeddedBehavior;      // how the mode behaves inside a page
}

interface ModeContext {
  session: Session;                 // scenario, focus layer, focus, history, scope
  registry: CommandRegistry;
  announcer: Announcer;
  surface: MapSurface;              // the visible map, or a stand-in
  settings: SettingsStore;          // input profile, verbosity, screen off
  host: HTMLElement;                // the element that holds focus while the mode runs
  embedded: boolean;
}

interface Binding {
  profile: 'keyboard' | 'switch2';
  input: string;                    // "ArrowUp", "Shift+d", "switch1", "switch2"
  command: CommandId;
  args?: CommandArgs;
  when?: string;                    // only in this context, e.g. "cells" or "features"
  keyLabel: string;                 // shown to people: "Right arrow"
  does: string;                     // shown to people: "Next cell"
}
```

Rules that go with it:

- A mode calls `startMode()` (`src/modes/base.ts`) in `enter`. It sets the host to `role="application"`, registers the mode's extension commands, attaches one `keydown` listener to the host, and subscribes to command results. `exit` calls the function `startMode()` returned, which undoes each of those. The shared teardown test (`expectCleanTeardown` in `tests/unit/helpers.ts`) checks listeners, live regions, host attributes, registered commands and that no key is captured after exit.
- Key listeners sit on the host only, never on the document. Keys typed in the stage controls do not reach the mode.
- Tab is never bound, so focus can always leave. Keys with Ctrl, Alt or Meta pass through to the browser.
- Escape runs `mode.exit` in every mode and profile. The mode manager (`src/modes/manager.ts`) sees the `exit` result, exits the mode and tells the page.
- A binding may only name a command listed in the mode's `commands`.
- The help text and the key tables on the explainer page are built from the bindings, so they cannot drift from what the keys do.
- The map is reached only through `MapSurface` (`src/map/surface.ts`). The real surface loads the ArcGIS SDK on demand. If the map cannot load, the mode still works by announcement.

Input profiles (`src/input/profiles.ts`): `keyboard` (arrows and named keys) and `switch2` (two keys simulating two switches: Space moves, Enter selects). In `switch2` every other key except Escape and Tab is ignored. One-switch auto-scan comes later and must have adjustable speed.

The announcer (`src/a11y/announcer.ts`) owns one polite and one assertive live region. A repeated message gets a trailing no-break space so screen readers speak it again. The stage and the embedded map show the last announcement as a visible caption (hidden from assistive technology, which already has the live region).

## 4. Layer decoration (build step)

`scripts/decorate.ts` reads each snapshot in `public/data/<layer>/features.geojson` and writes JSON files beside it. All distances are geodesic, in meters; bearings are in degrees from true north.

| File | Contents |
| --- | --- |
| `neighbors.json` | Points: nearest feature in each of 8 compass sectors, with distance and bearing. Polygons: features that share a border, with shared border length, distance and bearing between centroids. |
| `order.json` | Hilbert curve index and grid cell for every feature, at a cell size set per layer |
| `containment.json` | For each feature, the IDs of zones from every other layer in the scenario that contain it (point-in-polygon; for polygons, the zone holding the centroid plus any zones it overlaps) |
| `context.json` | Containing city and supervisor district; nearest named neighbor from any loaded point layer |
| `salience.json` | A rank for which features to mention first in an overview (start simple: population or area for zones, distance from the layer's center for points) |

Descriptions come later, generated offline from these facts.

### Decoration decisions (Milestone 1)

- **A sixth file, `index.json`.** For every feature: id, label, a point (the point itself, or a point inside the polygon), bounding box and attributes. Modes read this and never load geometry. Only the map surface reads `features.geojson`.
- **Decoration is per scenario.** Zones and named points come from the scenario's other layers. With one scenario the files sit in `public/data/<layer>/`. A second scenario that shares a layer will need its own output folder.
- **Distances and bearings** use Turf's great-circle formulas (a sphere, not the ellipsoid). The difference is under 0.5 percent at county scale. Bearings are rounded to 0.1 degree without crossing a sector boundary.
- **Point neighbors:** sectors are 45 degrees wide, centered on the compass points (north is 337.5 to 22.5). Features closer than 1 meter have no direction between them and are skipped.
- **Polygon neighbors:** two features share a border where their boundaries run within 5 meters of each other; shared lengths under 30 meters (corner touches) are ignored. Distance and bearing are between inside points. `sectors` holds one neighbor per sector (longest shared border); `borders` holds all of them.
- **Order:** the grid is laid over the layer's extent. The cell size per layer is in `src/data/catalog.ts` (8 km for libraries, 10 km for zip points and cities, 12 km for zip areas, 15 km for Caltrain stations, 30 km for supervisor districts). Cells are ordered by a Hilbert curve over the grid; features inside a cell by a finer Hilbert index. A polygon belongs to the cell that holds its inside point. Each cell also stores `viewBbox` (the cell and the ring around it) and up to two place names (the cities most of its features are in).
- **Containment:** `{ primary, ids }` per zone layer. `primary` is the smallest zone that holds the feature's point, which is the most specific place when zones overlap. For polygons, overlap is estimated from a 24 by 24 grid of sample points; a zone counts when it holds at least 3 percent of them. It is an estimate, not an exact intersection.
- **Context:** city and district come from the `primary` zones of the layers marked `zoneRole` in the catalog. The nearest named neighbor comes from point layers marked `named` (libraries and zip code points; Caltrain stations have no name field).
- **Salience:** population for zip code areas, area for cities and districts, distance from the layer's center for points.
- **Labels** are built in `src/data/catalog.ts` from attributes: "Belmont Library", "Zip 94002, Belmont", "District 3", "Sky Londa (unincorporated)", "Caltrain station 12" (object id, because the layer has no names).

## 5. First three modes

### 5.1 `focus-region` (baseline)

Uses the ArcGIS SDK keyboard focus region if the installed version provides it; otherwise a custom square region. Arrow keys move the region, plus and minus resize it, Enter lists the features inside. This mode queries live data on purpose, to show the record limit.

As built:

- The installed SDK (5.2) provides `view.focusRegionVisible`, a rectangle fixed in the middle of the view. The mode keeps the region as a geographic square (center and width) so commands can be tested without a map. The map surface turns the SDK focus region on and moves and scales the view until that rectangle covers the mode's square. If the SDK has no focus region, the surface draws the square itself.
- The SDK's own keys for the focus region are not used. The map element is inert, so every key goes through a command.
- The region starts 4 km wide in the middle of the layer. `region.move` shifts it by half its width and is blocked at the edge of the scenario. `region.resize` doubles or halves the width, between 500 m and 64 km.
- `region.open` sends an envelope query to the layer's county service and announces the count and up to five names. If the service reports `exceededTransferLimit`, the announcement says the list was cut at the record limit. An answer that arrives after the region moved or the mode exited is dropped.
- After a list arrives, `focus.next` and `focus.prev` (Page Down and Page Up) step through it.
- Two switches: Space runs `region.scan`, Enter runs `region.act`.

### 5.2 `segmentation`

Structure: grid cells ordered along a Hilbert curve, from `order.json`. Navigation: `cell.next` and `cell.prev` move between non-empty cells; `cell.enter` lists the cell's features and `focus.next` and `focus.prev` step through them; `cell.exit` returns to cells. The view zooms to fit the current cell and its neighbors. Every feature must belong to exactly one cell (test this).

As built:

- Two binding contexts: `cells` and `features`. Keyboard: arrows move, Enter goes into a cell (and describes a place once inside), Backspace goes back to the cells. Two switches: Space moves, Enter goes in; inside a cell Space moves and Enter comes back out.
- A cell is announced as "Cell 4 of 10: Redwood City and Belmont. 4 libraries." The place names come from `order.json`.
- Changing layer starts again at that layer's first cell.

### 5.3 `direction`

Structure: the neighbor graph. Keyboard: arrow keys and the 4 diagonal keys (or a modifier with arrows) call `focus.neighbor`. Switch: `neighbor.cycle` scans the directions that have a neighbor, `neighbor.go` moves. Announcement (screen reader style): "Northeast, 0.4 miles: Belmont Library, in District 2." Announcement (visual switch style): the name only, plus the highlight.

As built:

- Keyboard: arrow keys for north, east, south and west; Home, Page Up, End and Page Down for the corners, as on a number pad. The digits 1 to 9 work the same way. Space and Enter also run `neighbor.cycle` and `neighbor.go`.
- The mode starts at the first feature in the layer's order.
- The two announcement styles are the verbosity setting: "Standard" is the screen reader style, "Names only" is the visual switch style. They are not tied to the input profile, so any pairing can be tested.
- The place in the standard style is the city when there is one ("in Belmont"), otherwise the supervisor district. "Full" gives both and the nearest named place.
- On polygon layers `neighbor.cycle` goes through every feature that shares a border, clockwise from north, because two neighbors can lie in the same sector and the arrow keys reach only one of them.
- The view fits the focus and every place one move away. The neighbor on offer gets a dashed diamond; the focus gets a solid ring.

## 6. Site structure

- `/`: overview and the narrative pages (problem, equivalence, five layers, strategies, modes, compatibility grid, data types, county takeaways).
- `/modes/<mode-id>?scenario=<id>`: the explainer for one mode, with a button to open the test stage.
- `/modes/<mode-id>/stage?scenario=<id>`: the full-screen test stage.
- `/example-page?mode=<mode-id>`: an example page with an embedded map, labeled "Example page".
- Global controls on every stage: "simulate my input" (keyboard, 2 switches), "screen off" (hides the map visually, keeps it for assistive technology), scan speed, and verbosity.

## 7. Scenarios

A scenario is a fixed bundle of layers with a default focus layer. The first scenario is `starter`: Zip Code Areas, Zip Code Points, Caltrain Railway Stations, Libraries, Supervisor Districts, City Boundaries. Scored tests use only fixed scenarios. A sandbox with up to four user-chosen layers comes later.

The default focus layer of `starter` is Libraries. `layer.next` (L on the keyboard) goes through all six layers.

## 8. Site decisions (Milestone 1)

- **Routing.** One HTML file and a small router in `src/main.ts`. Links are ordinary links, so every route is a full page load and every mode starts clean. The dev server and any host must serve `index.html` for unknown paths.
- **Stage settings live in the URL**: `input=keyboard|switch2`, `verbosity=brief|standard|full`, `screen=off`. A setup can be linked, reloaded and tested. `map=off` skips the map, which most browser tests use for speed.
- **Stage controls**: input profile, verbosity and screen off. The scan speed control from section 6 waits for one-switch auto-scan, the first thing that has a speed.
- **Screen off** hides the map from sight (the map stays in the page). The application region, the announcements and the caption carry on. The caption stays visible because it stands in for speech when no screen reader is running.
- **The map takes no input of its own.** The ArcGIS map element is inert and hidden from assistive technology. What assistive technology gets is the host (an application region with a name) and the announcer.
- **Highlights** are a white stroke under a dark blue one, plus a shape: a ring for a focused point, a dashed diamond for a point on offer, a thick outline with diagonal hatching for a polygon. Layers differ by marker shape and line style as well as color.
- **No basemap without a key.** With `VITE_ARCGIS_API_KEY` set, the map uses the `arcgis/light-gray` basemap. Without it, the map shows the county layers on a plain background.
- **Embedded map.** The host is a focusable group until the user presses Enter. Escape leaves and keeps focus on the map. Moving focus out (Tab or a click) also exits the mode. A skip link sits before the map.
- **Example page** content is made up ("Places to read"), is labeled "Example page" at the top, and has no county branding. Every page footer says the site is a personal project and not an official county website.
- **Tests read a probe.** The stage and embedded map set `window.__lab` (command log, input count, announcements, focus). Browser tests and later measurements use it.

## 9. Known limits after Milestone 1

- **Escape needs a third key.** With two real switches there is no Escape. Leaving the stage, changing layer, help and "where am I" are keyboard only for now. The Inspect menu in Milestone 2 should offer them to switch users.
- **Caltrain stations have no names** in the county service (object id only), and 20 of the 33 are outside the county, so they have no city or district. They are announced as "Caltrain station 12".
- **The record limit is not reached** by the starter layers (55 features at most, against a limit of 2,000). The code path is tested with a small pretend limit. A large layer is needed to show it for real.
- **The live query needs the network.** If the county service is down, the focus region says the search did not work. Browser tests answer the query from the snapshot.
- **The ArcGIS SDK loads its workers and fonts from Esri's CDN** at run time. The map needs the network even though the data is local.
- **Polygon overlap is estimated** from sample points, and polygon neighbors depend on a 5 meter tolerance. Neither has been checked against an exact overlay.
- **The arrow keys do not reach every polygon.** One neighbor per sector leaves 15 of 55 city features and 1 of 33 zip code areas unreachable by arrows alone when starting from the first feature. `neighbor.cycle` reaches them all. Point layers are fully connected.
- **"Where am I" has no nearest street.** No street layer is in the scenario.
- **Not tested with a real screen reader or real switches yet.** axe-core and keyboard tests pass, but nobody has listened to it.
- **The stage is not scanned inside the map canvas.** axe-core passes on every route with the map drawn, but the SDK's own markup is hidden from it.
- **Input counts are a best case.** The task tests take the shortest known path. They measure the mode, not a person finding their way.
- **Not built yet:** `focus.parent`, `focus.child`, `info.around`, `info.containedBy`, `filter.set`, `filter.clear`, `mode.settings`; the narrative pages beyond a placeholder; scoring.

Input counts measured by the task tests (reach Belmont Library):

| Mode | Keyboard | Two switches |
| --- | --- | --- |
| `focus-region` | 3 | 11 |
| `segmentation` | 6 | 6 |
| `direction` | 2 | 8 |

The focus region count is low because Belmont is near the middle of the map, where the region starts. A target far from the middle will cost more.

## 10. Proposed Milestone 2

1. **One-switch auto-scan** (`switch1` profile): a timer offers the next item and the single switch selects it. Speed is adjustable and scanning can be paused (WCAG 2.2.1). This brings back the scan speed control on the stage. It reuses `neighbor.cycle`, `cell.next` and `region.scan`.
2. **Inspect menu**, reachable from every profile: describe, where am I, around, contained by, change layer, help, leave. This removes the need for Escape and letter keys, and is where `info.around`, `info.containedBy` and `mode.settings` get built.
3. **List flattening mode**: the layer as one ordered list with headings by city, using `order.json` and `containment.json`. The plainest screen reader baseline.
4. **Radar sweep mode**: a bearing sweeps around the focus and announces neighbors as it passes them, with adjustable speed and pause.
5. **Zone navigation**: `focus.parent` and `focus.child`, to go from a city to the libraries inside it and back.
6. **A second scenario with a large layer** (for example Building Footprints), to show the record limit for real and to test the "too large to decorate" path.
7. **A first pass with a real screen reader** (VoiceOver and NVDA) on all three modes, and fixes from it.
