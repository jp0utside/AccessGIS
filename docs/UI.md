# UI design: Blueprint sketch

The chosen look for the lab, from the design canvas "AccessGIS interface options" (option B, with the alternatives the user picked). Reference markup is in `docs/design/`: `blueprint.reference.html` (the stage screen) and `alternatives.reference.html` (mode selector, tabs, focus standard). Those files are in a canvas format that needs its own runtime, so read them for layout, values and markup; do not load them in the app.

## Principles

- Minimal and line-drawn: a wire-frame, physical-file feel, but light-hearted, not formal.
- Strong type and clear contrast first. Color is used sparingly: a light tint for the active folder and its panel, one mint marker for emphasis, and yellow only for focus.
- Every corner is rounded, except where a panel joins its active tab.
- Active things are solid; inactive things are dashed.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--ink` | `#13213C` | Text, lines, borders, icons |
| `--ink-quiet` | `#44506A` | Secondary text (passes 4.5:1 on paper and tint) |
| `--paper` | `#FFFFFF` | Page and card background |
| `--grid-dot` | `#C9D3E6` | Dotted page background (radial dots on a 20 px grid), thin row dividers |
| `--tint` | `#EAF1FF` | Active section tab and its panel, active mode segment. Alternatives: `#E9F7EF`, `#FFF4DC`, `#F3ECFF` |
| `--marker` | `#9EE6CF` | Decorative emphasis only (the highlighter swipe under "Lab" in the title). Never for state |
| `--focus` | `#FFDD00` | Focus and scan highlight only. Never used for anything else |
| `--focus-text` | `#0B0C0C` | Text and the black part of every focus indicator |
| `--line-active` | `2px solid var(--ink)` | Active tabs, panels, cards, map frame |
| `--line-inactive` | `1.5px dashed var(--ink)` | Inactive tabs, unpinned menu items, settings box, row separators |
| Radius | tabs `14px 14px 0 0`; panel under tabs `18px 0 18px 18px` (square where it meets the last tab); cards and map frame `14px`; buttons and menu items `10px`; mode control `8px` outer and `5px` segments; chips `999px` | |

## Type

- Headings, labels, tabs, mode segments, the caption: **Space Grotesk**, 700 (500 for lighter labels).
- Body: **Lexend**, 400 and 600, 16 px base, line height 1.5.
- Self-host both fonts (SIL Open Font License) with their license files; no runtime Google Fonts requests.
- Small caps labels ("MODE", "PINNED", "SAID"): Space Grotesk 700, 12 to 13 px, letter spacing 0.1em, uppercase.

## Components

**Section tabs (T1, rounded folder).** Top-right of the header. Inactive: dashed border, no bottom border, white. Active: solid 2 px border, tint background, overlaps the panel by 2 px so it joins it. Uses `aria-current="page"`.

**Mode selector (square segments).** One bordered group (`role="group"`, labeled "Mode"), 4 px inner padding and gap. Each segment is a `<button>` at least 52 px tall (56 px on explainer pages), Space Grotesk 700 at 17 to 18 px. Active segment: tint fill, solid 2 px ink border, a check mark icon, `aria-pressed="true"`. Inactive: white with a transparent border, so the layout does not shift.

**Command menu.** A card with the title "Command menu" and the hint for how to open it (for example "long press"). A "Pinned" group of numbered items (dashed borders), then an "All" group of plain rows split by thin `--grid-dot` lines. Every row is a real button at least 44 px tall.

**Caption ("Said").** A card under the map: small caps "SAID", then the last announcement in Space Grotesk 700 at about 21 px. This stands in for speech when no screen reader is running.

**Settings summary.** A dashed box with a two-column definition list: Input, Speech, Profile.

**Scenario chip.** Pill with a 1.5 px solid border.

**List (Milestone 3, the list mode).** A card to the left of the map frame on the stage, above it on an example page. Title in Space Grotesk 700 at 18 px; group headers as `h3` at 15 px with a thin `--grid-dot` line under them; numbered items in Lexend. The current item wears S1 (yellow fill, near-black text, 5 px near-black base line, 2 px near-black border) and is kept in the middle of the list. The mark must not change the size of the line, so no bold: in a list of thousands of lines a change of size makes the browser lay the whole list out again on every step. Not designed on the canvas; built from the existing tokens.

**Test session card (Milestone 3).** A card at the end of the stage's side column: "Record this session" (a button with `aria-pressed`, tint fill while on), the task list, the question in Lexend 600, Start and Give up, a note field, and the save buttons with the summary in a read-only text area. Unavailable buttons are dashed and quiet. Not designed on the canvas; built from the existing tokens.

**Filter card and "Find by name" (Milestone 4).** The first two cards of the stage's side column. The filter card has small caps "FILTER", the filter in Lexend 600 ("in Woodside, 108 of 5,673 wells.") and a "Clear the filter" button; with no filter the card is dashed and the button is dashed and quiet. The find card has a label in Space Grotesk 700, a field (S3 when focused), and under it the list of results as a bordered box, where the picked result wears S1. Not designed on the canvas; built from the existing tokens.

**Basemap key form (Milestone 4).** A plain form in the page frame: label, field, a quiet line saying where the key is kept, two buttons, and a line for messages. It is a stopgap and is not styled beyond the tokens.

## Focus and scan highlight (one standard everywhere)

Follows the GOV.UK and NHS.UK approach: yellow and black together, so it shows on light and dark ground, at least 3 px thick (meets WCAG 1.4.11 and 2.4.13). Keyboard focus and the switch scan cursor look the same.

| Element | Focused look |
| --- | --- |
| S1 buttons, menu items, mode segments | Yellow fill, near-black text, 2 px near-black border, 5 px near-black base line (`box-shadow: inset 0 -5px 0 var(--focus-text)`) |
| S2 text links | Yellow behind the words, 4 px near-black underline, no text underline |
| S3 fields and cards | Border becomes 3 px near-black with a 3 px yellow outline outside it |
| S4 map point | Near-black ring (4 px) inside a yellow halo (8 px) |
| S5 map area | Wide yellow band (about 10 px) under a near-black outline (about 3.5 px); no fill |
| S6 large cursor (setting) | S1 plus a 6 px near-black outline offset 4 px. Exposed as a "cursor size" setting in profiles |

Use `:focus-visible` for keyboard focus and a class (for example `.is-scanned`) for the scan cursor, both mapped to the same styles. The existing Milestone 1 map highlight shapes (ring, diamond, hatching) stay as shape cues; their colors move to this standard.

## Map styling

- Zones: 1.25 px dashed ink outlines, no fill.
- Points: white circles with a 2 px ink stroke. Neighbors on offer in the arrow picker: white diamonds with rounded corners.
- Arrow picker: arrows 2 px ink; the arrow currently offered is 5 px with an arrowhead. The target it points to gets the S4 halo and a label in a yellow box with a near-black border.
- The focused feature: solid ink fill plus the S4 halo. While an arrow is on offer in the arrow picker, the focused feature rests in ink with no yellow (solid ink, thin ink ring) and only the offered target is yellow. One yellow item at a time is the rule.

## Not designed yet

A dark theme. Until it is designed, ship light only; the focus standard already works on dark ground.
