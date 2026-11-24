# AGENTS.md: Accessible Map Navigation Lab

You are the owner and long-term maintainer of this codebase, and its design is up to you.

Every few tool calls, give the user a one-line update on where things stand.

## What this project is

An exploration lab for alternative ways to navigate web maps. It is a single website that explains each idea, lets visitors try it on real San Mateo County data, and scores it for different abilities. It is not a proposed standard. It is a personal exploratory project by a county GIS analyst, built on public county data.

Read `docs/DESIGN.md` before changing architecture. Read `docs/DATA.md` before touching data. The full motivation document lives outside the repo; `docs/DESIGN.md` holds what the code needs from it.

## Stack

- Vite + TypeScript (strict mode), no UI framework unless a clear need appears.
- ArcGIS Maps SDK for JavaScript (current major version), using its web components where they fit.
- Turf.js for geometry in the build scripts.
- Vitest for unit tests; Playwright + axe-core for page and accessibility tests.
- Node scripts in `scripts/` for data snapshot and layer decoration.

## Architecture rules

1. **Commands are shared; modes choose.** Every user action is a named command from the shared command set (`src/commands/`). A mode decides which commands it exposes, how they are bound to inputs, and what is announced after them. Modes may add extension commands, namespaced by mode. Never handle an input event in a mode without routing it through a command.
2. **Modes follow the mode contract.** Each mode implements the `Mode` interface in `src/modes/types.ts`: it sets up its bindings, announcements and focus handling on `enter`, and removes all of them on `exit`. A test must confirm that no listeners, live regions or focus traps remain after `exit`.
3. **GIS computes facts; text only phrases them.** Distances, directions, containment and names come from data or the decoration files. Announcement templates and any generated text may only use facts passed in. Never compute a spatial fact inside a description function.
4. **No spatial work at run time if it can be precomputed.** Modes read the decoration files in `public/data/<layer>/`. Run-time spatial queries are allowed only for the focus region baseline and for layers marked too large to decorate.
5. **One route per mode.** Each mode has its own URL (`/modes/<mode-id>?scenario=<id>`) and loads with a clean state. The test stage is full screen, hides all other page content, and Escape always leaves it: Escape closes the innermost open thing first (a settings page, then the command menu), and Escape on the bare stage leaves.
6. **Embedded variant.** Every mode must also run inside an embedded map on an example page: no key capture until the user enters the map, Enter to enter, Escape to leave (after closing the command menu, if it is open), and a skip link past it.

## Accessibility rules (the site must practice what it argues)

- Every page outside the test stage meets WCAG 2.1 AA. Run axe-core in Playwright on every route.
- All announcements go through one announcer (`src/a11y/announcer.ts`) that owns the ARIA live regions. Modes never create their own live regions.
- Any timed behavior (auto-scan, sweeps) has an adjustable speed and can be paused (WCAG 2.2.1).
- Never rely on color alone. Focus highlights use shape and outline as well as color, and meet 3:1 contrast.
- Test keyboard behavior with a screen reader in mind: avoid single-letter keys that conflict with screen reader browse mode unless the mode is in an application role region and documents it.

## Data rules

- The app loads only static snapshots from `public/data/`. It never queries county services at run time, except the focus region baseline mode, which demonstrates live querying on purpose.
- Snapshots and decoration files are rebuilt with scripts, never edited by hand.
- Attribute all data to "County of San Mateo" with the source URL and snapshot date shown in the app.

## Safe defaults

- No county logos, seals or styling that could make the site look like an official county page. Example pages that contain an embedded map are labeled "Example page" at the top.
- No AI service calls and no server code until the user approves them. Generated descriptions, when they come, are produced offline and stored as files.
- Secrets: the site ships with no ArcGIS basemap key. Each visitor enters their own, and it is kept in the tab's `sessionStorage` only (`src/site/basemap-key.ts`). Never put a key in the code, a build variable, a settings profile, a shared link, a recording or an exported file, and never print it in logs.
- If a decision depends on whether this is county work or personal work, ask the user; otherwise choose the more conservative option.

## Working conventions

- Small, reviewable commits with clear messages.
- Every new mode ships with: its spec section in `docs/DESIGN.md`, unit tests for its commands, a teardown test, and an axe-core run on its route.
- Keep `docs/DESIGN.md` current when the command set or mode contract changes.
- Prefer plain, short announcement text. Write user-facing text in plain English.
