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
| `focus-region` | `region.move(direction)`, `region.resize(delta)`, `region.open` |

### Command results

Every command returns a typed result (for example `{ kind: 'moved', from, to, distanceM, bearingDeg }` or `{ kind: 'blocked', reason }`). Announcements are built from results by the mode's templates. Results are also logged with a timestamp, so input counts and steps per task can be measured.

## 3. Mode contract (sketch; the agent may refine it)

```ts
interface Mode {
  id: string;
  label: string;
  commands: CommandId[];            // core and extension commands this mode exposes
  bindings: Binding[];              // input -> command, per input profile
  announce(result: CommandResult, ctx: ModeContext): string | null;
  enter(ctx: ModeContext): void;    // attach bindings, set initial focus, announce entry
  exit(): void;                     // remove everything enter() added
  embedded?: EmbeddedBehavior;      // how the mode behaves inside a page
}
```

Input profiles for the first milestone: `keyboard` (arrows and named keys) and `switch2` (two keys simulating two switches: one moves, one selects). One-switch auto-scan comes later and must have adjustable speed.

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

## 5. First three modes

### 5.1 `focus-region` (baseline)

Uses the ArcGIS SDK keyboard focus region if the installed version provides it; otherwise a custom square region. Arrow keys move the region, plus and minus resize it, Enter lists the features inside. This mode queries live data on purpose, to show the record limit.

### 5.2 `segmentation`

Structure: grid cells ordered along a Hilbert curve, from `order.json`. Navigation: `cell.next` and `cell.prev` move between non-empty cells; `cell.enter` lists the cell's features and `focus.next` and `focus.prev` step through them; `cell.exit` returns to cells. The view zooms to fit the current cell and its neighbors. Every feature must belong to exactly one cell (test this).

### 5.3 `direction`

Structure: the neighbor graph. Keyboard: arrow keys and the 4 diagonal keys (or a modifier with arrows) call `focus.neighbor`. Switch: `neighbor.cycle` scans the directions that have a neighbor, `neighbor.go` moves. Announcement (screen reader style): "Northeast, 0.4 miles: Belmont Library, in District 2." Announcement (visual switch style): the name only, plus the highlight.

## 6. Site structure

- `/`: overview and the narrative pages (problem, equivalence, five layers, strategies, modes, compatibility grid, data types, county takeaways).
- `/modes/<mode-id>?scenario=<id>`: the explainer for one mode, with a button to open the test stage.
- `/modes/<mode-id>/stage?scenario=<id>`: the full-screen test stage.
- `/example-page?mode=<mode-id>`: an example page with an embedded map, labeled "Example page".
- Global controls on every stage: "simulate my input" (keyboard, 2 switches), "screen off" (hides the map visually, keeps it for assistive technology), scan speed, and verbosity.

## 7. Scenarios

A scenario is a fixed bundle of layers with a default focus layer. The first scenario is `starter`: Zip Code Areas, Zip Code Points, Caltrain Railway Stations, Libraries, Supervisor Districts, City Boundaries. Scored tests use only fixed scenarios. A sandbox with up to four user-chosen layers comes later.
