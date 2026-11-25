// Phrasing only. Every function here turns facts it is given into short, plain text.
// Nothing here measures, compares or looks up anything spatial (AGENTS.md, architecture rule 3).

import type {
  ArrowGroupKey,
  BlockedReason,
  CellFacts,
  CommandResult,
  Fact,
  FeatureFacts,
  FilterFacts,
  FilterState,
  Noun,
} from '../commands/types';
import { DIRECTIONS, type Direction8 } from '../data/types';
import type { Verbosity } from '../session/settings';

const DIRECTION_WORDS: Record<Direction8, string> = {
  N: 'north',
  NE: 'northeast',
  E: 'east',
  SE: 'southeast',
  S: 'south',
  SW: 'southwest',
  W: 'west',
  NW: 'northwest',
};

export function directionWord(direction: Direction8): string {
  return DIRECTION_WORDS[direction];
}

/** The compass word for a bearing: a way of saying the number, not a new fact. */
export function bearingDirection(bearingDeg: number): Direction8 {
  return DIRECTIONS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]!;
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;

/** "400 feet", "0.4 miles", "1 mile", "12 miles". */
export function distanceText(meters: number): string {
  const miles = meters / METERS_PER_MILE;
  if (miles < 0.1) {
    const feet = Math.max(50, Math.round((meters * FEET_PER_METER) / 50) * 50);
    return feet + ' feet';
  }
  if (miles < 10) {
    const rounded = Math.round(miles * 10) / 10;
    return rounded === 1 ? '1 mile' : rounded + ' miles';
  }
  return Math.round(miles) + ' miles';
}

/**
 * True when a precomputed distance says two features are at the same spot (under a meter).
 * They then have no direction between them, and "50 feet north" would be wrong.
 */
export function atSameSpot(distanceM: number): boolean {
  return distanceM < 1;
}

/** "1.2 miles south" or "at the same spot": how one place lies from another. */
export function offsetText(distanceM: number, bearingDeg: number): string {
  return atSameSpot(distanceM)
    ? 'at the same spot'
    : distanceText(distanceM) + ' ' + directionWord(bearingDirection(bearingDeg));
}

/** "North" or "At the same spot": the name of a group of arrows. */
export function arrowGroupWord(key: ArrowGroupKey): string {
  return key === 'here' ? 'At the same spot' : capitalize(directionWord(key));
}

export function countNoun(count: number, noun: Noun): string {
  return count + ' ' + (count === 1 ? noun.one : noun.many);
}

export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return items[0] + ' and ' + items[1];
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** ", in Belmont" or ", in Belmont, District 3" or "". */
export function placeText(feature: FeatureFacts, verbosity: Verbosity): string {
  if (verbosity === 'brief' || !feature.context) return '';
  const city = feature.context.city?.name;
  const district = feature.context.district?.name;
  if (verbosity === 'full') {
    const parts = [city, district].filter(Boolean);
    return parts.length ? ', in ' + parts.join(', ') : '';
  }
  const place = city ?? district;
  return place ? ', in ' + place : '';
}

export function nearestText(feature: FeatureFacts): string {
  const near = feature.context?.nearestNamed;
  if (!near) return '';
  return 'Nearest: ' + near.name + ', ' + offsetText(near.distanceM, near.bearingDeg) + '.';
}

export function factsText(facts: Fact[]): string {
  return facts.map((f) => (f.label ? f.label + ' ' + f.value : f.value) + '.').join(' ');
}

type Moved = Extract<CommandResult, { kind: 'moved' }>;

/**
 * Screen reader style: "Northeast, 0.4 miles: Belmont Library, in Belmont."
 * Names-only style: "Belmont Library".
 */
export function movedText(result: Moved, verbosity: Verbosity): string {
  const { to } = result;
  if (verbosity === 'brief') return to.label;
  const name = to.label + placeText(to, verbosity) + '.';
  const parts: string[] = [];
  if (result.wrapped) {
    parts.push(result.command === 'focus.prev' ? 'Back to the last.' : 'Back to the first.');
  }
  if (result.direction && result.distanceM !== undefined) {
    parts.push(
      capitalize(directionWord(result.direction)) +
        ', ' +
        distanceText(result.distanceM) +
        ': ' +
        name,
    );
  } else {
    parts.push(name);
  }
  if (result.position) parts.push(result.position.index + ' of ' + result.position.total + '.');
  if (verbosity === 'full') parts.push(nearestText(to));
  return parts.filter(Boolean).join(' ');
}

type Candidate = Extract<CommandResult, { kind: 'candidate' }>;

/** The arrow on offer: "Northeast, 0.4 miles: Belmont Library, in Belmont. Arrow 2 of 5." */
export function candidateText(result: Candidate, verbosity: Verbosity): string {
  if (verbosity === 'brief') return result.target.label;
  return (
    (atSameSpot(result.distanceM)
      ? 'At the same spot'
      : capitalize(directionWord(result.direction)) + ', ' + distanceText(result.distanceM)) +
    ': ' +
    result.target.label +
    placeText(result.target, verbosity) +
    '. Arrow ' +
    result.index +
    ' of ' +
    result.total +
    (result.group ? arrowGroupSuffix(result.group) : '') +
    '.'
  );
}

/** " to the north" or " at the same spot": which group an arrow is counted in. */
export function arrowGroupSuffix(key: ArrowGroupKey): string {
  return key === 'here' ? ' at the same spot' : ' to the ' + directionWord(key);
}

type ArrowGroup = Extract<CommandResult, { kind: 'arrowGroup' }>;

/**
 * Step 1 of two-step arrow scanning: "North, 3 places. Direction 1 of 5."
 * At the full level the places are named.
 */
export function arrowGroupText(result: ArrowGroup, verbosity: Verbosity): string {
  const word = arrowGroupWord(result.direction);
  if (verbosity === 'brief') return word + ', ' + result.count;
  const places = result.count === 1 ? '1 place' : result.count + ' places';
  return (
    word +
    ', ' +
    places +
    (verbosity === 'full' ? ': ' + joinList(result.names) : '') +
    '. Direction ' +
    result.index +
    ' of ' +
    result.total +
    '.'
  );
}

export function arrowCountText(count: number): string {
  if (count === 0) return 'No arrows from here.';
  return count === 1 ? '1 arrow.' : count + ' arrows.';
}

/**
 * Landing on a feature in the arrow picker: its full information at once.
 * "Belmont Library, in Belmont. 1110 Alameda de las Pulgas. Belmont. 5 arrows."
 */
export function landedText(
  feature: FeatureFacts,
  attributes: Fact[],
  arrows: number,
  verbosity: Verbosity,
): string {
  if (verbosity === 'brief') return feature.label;
  const parts = [feature.label + placeText(feature, verbosity) + '.', factsText(attributes)];
  if (verbosity === 'full') parts.push(nearestText(feature));
  parts.push(arrowCountText(arrows));
  return parts.filter(Boolean).join(' ');
}

export function cellText(cell: CellFacts, noun: Noun, verbosity: Verbosity): string {
  const where = cell.places.length ? joinList(cell.places) : 'no named place';
  if (verbosity === 'brief') return 'Cell ' + cell.index + ': ' + where;
  return (
    'Cell ' +
    cell.index +
    ' of ' +
    cell.total +
    ': ' +
    where +
    '. ' +
    countNoun(cell.count, noun) +
    '.'
  );
}

type CellMove = Extract<CommandResult, { kind: 'cell' }>;

/** A move between cells. A new row of cells and the end of the layer are always said. */
export function cellMoveText(result: CellMove, noun: Noun, verbosity: Verbosity): string {
  const forward = result.command !== 'cell.prev';
  let lead = '';
  if (result.wrapped) {
    lead = forward
      ? 'End of the layer. Back to the first cell. '
      : 'Start of the layer. Back to the last cell. ';
  } else if (result.rowChanged) {
    lead = forward ? 'Next row. ' : 'Previous row. ';
  }
  return lead + cellText(result.cell, noun, verbosity);
}

/** What a step in the reading order crossed, looked up from order.json by the mode. */
export interface StepTransition {
  forward: boolean;
  /** The step went past the end of the layer and started again. */
  wrapped: boolean;
  /** The cell the step entered, when it left the old one. */
  cell: CellFacts | null;
  /** The new cell is in another row of cells. */
  cellRowChanged: boolean;
  /** Same cell, another row of features. */
  rowChanged: boolean;
}

/**
 * A step from feature to feature in the reading order.
 * In a row: "Belmont Library, in Belmont. 21 of 34."
 * To a new row: "Next row. South, 1.4 miles: Redwood City Main Library, in Redwood City."
 * To a new cell: "Next cell. Cell 9 of 10: Menlo Park. East, 3 miles: ..."
 * The drop to a new row and the end of the layer are said at every verbosity.
 */
export function readingStepText(result: Moved, t: StepTransition, verbosity: Verbosity): string {
  const { to } = result;
  const brief = verbosity === 'brief';
  const parts: string[] = [];
  if (t.wrapped) {
    parts.push(
      t.forward ? 'End of the layer. Back to the start.' : 'Start of the layer. Back to the end.',
    );
  } else if (t.cellRowChanged || t.rowChanged) {
    parts.push(t.forward ? 'Next row.' : 'Previous row.');
  } else if (t.cell) {
    parts.push(t.forward ? 'Next cell.' : 'Previous cell.');
  }
  if (t.cell) {
    const where = t.cell.places.length ? joinList(t.cell.places) : 'no named place';
    parts.push(
      brief
        ? 'Cell ' + t.cell.index + '.'
        : 'Cell ' + t.cell.index + ' of ' + t.cell.total + ': ' + where + '.',
    );
  }
  if (brief) {
    parts.push(to.label);
    return parts.join(' ');
  }
  const name = to.label + placeText(to, verbosity) + '.';
  const jumped = t.wrapped || t.cell !== null || t.rowChanged;
  if (jumped && result.distanceM !== undefined && result.bearingDeg !== undefined) {
    parts.push(
      capitalize(directionWord(bearingDirection(result.bearingDeg))) +
        ', ' +
        distanceText(result.distanceM) +
        ': ' +
        name,
    );
  } else {
    parts.push(name);
  }
  if (result.position) parts.push(result.position.index + ' of ' + result.position.total + '.');
  if (verbosity === 'full') parts.push(nearestText(to));
  return parts.filter(Boolean).join(' ');
}

type Described = Extract<CommandResult, { kind: 'described' }>;

export function describedText(result: Described): string {
  const { feature, level } = result;
  if (level === 'short') return feature.label + '.';
  const parts = [
    feature.label + placeText(feature, level === 'full' ? 'full' : 'standard') + '.',
    factsText(result.attributes),
  ];
  if (level === 'full') parts.push(nearestText(feature));
  return parts.filter(Boolean).join(' ');
}

type Where = Extract<CommandResult, { kind: 'where' }>;

export function whereText(result: Where): string {
  const parts = [result.feature.label + '.'];
  if (result.zones.length === 0) parts.push('Not inside any zone in this scenario.');
  else parts.push('Inside ' + joinList(result.zones.map((z) => joinList(z.names))) + '.');
  parts.push(nearestText(result.feature));
  return parts.filter(Boolean).join(' ');
}

type Overview = Extract<CommandResult, { kind: 'overview' }>;

const BASIS_TEXT: Record<Overview['basis'], string> = {
  population: 'Largest by population',
  area: 'Largest by area',
  'distance-from-center': 'Nearest the middle',
};

export function overviewText(result: Overview): string {
  return (
    (result.filter ? filterStateText(result.filter) + ' In the whole layer: ' : '') +
    capitalize(countNoun(result.count, result.noun)) +
    ' in ' +
    result.cellCount +
    (result.cellCount === 1 ? ' cell. ' : ' cells. ') +
    BASIS_TEXT[result.basis] +
    ': ' +
    joinList(result.top) +
    '.'
  );
}

type LayerChanged = Extract<CommandResult, { kind: 'layerChanged' }>;

export function layerChangedText(result: LayerChanged): string {
  return (
    (result.filterCleared ? 'Filter cleared. ' : '') +
    result.layerName +
    '. ' +
    capitalize(countNoun(result.count, result.noun)) +
    '.'
  );
}

// ---------------------------------------------------------------------------
// Filters (docs/DESIGN.md section 13.3)
// ---------------------------------------------------------------------------

const numberText = (n: number): string => n.toLocaleString('en-US');

/** "0.25 miles", "1 mile": a filter's distance, as it is listed. */
export function radiusText(meters: number): string {
  const miles = Math.round((meters / METERS_PER_MILE) * 100) / 100;
  return miles === 1 ? '1 mile' : miles + ' miles';
}

/** "in Pacifica", "type Domestic", "within 1 mile of Well 453": a filter in a few words. */
export function filterPhrase(facts: FilterFacts): string {
  switch (facts.kind) {
    case 'zone':
      return 'in ' + facts.name;
    case 'attribute':
      return facts.label.toLowerCase() + ' ' + facts.value;
    case 'near':
      return 'within ' + radiusText(facts.radiusM) + ' of ' + facts.name;
  }
}

/** "Filter: in Pacifica, 212 of 5,673 wells." */
export function filterStateText(filter: FilterState): string {
  return (
    'Filter: ' +
    filterPhrase(filter.facts) +
    ', ' +
    numberText(filter.count) +
    ' of ' +
    numberText(filter.total) +
    ' ' +
    filter.noun.many +
    '.'
  );
}

type Filtered = Extract<CommandResult, { kind: 'filter' }>;

/** What is said when a filter is set or cleared, before the mode says where the focus is. */
export function filterText(result: Filtered): string {
  if (result.action === 'set') return filterStateText(result.filter);
  return 'Filter cleared. ' + numberText(result.filter.total) + ' ' + result.filter.noun.many + '.';
}

const BLOCKED_TEXT: Record<BlockedReason, string> = {
  'not-available': 'Not available yet.',
  empty: 'Nothing here.',
  'no-focus': 'Nothing is selected yet.',
  'no-neighbor': 'Nothing that way.',
  'no-history': 'No earlier place to go back to.',
  'unknown-feature': 'That place is not in this layer.',
  'unknown-layer': 'That layer is not in this scenario.',
  'no-candidate': 'Nothing is chosen yet.',
  'not-in-cell': 'You are not inside a cell.',
  'already-in-cell': 'You are already inside this cell.',
  edge: 'Edge of the map.',
  'min-size': 'The region cannot get smaller.',
  'max-size': 'The region cannot get bigger.',
  'no-results': 'No results to step through.',
  'query-failed': 'The search did not work. Try again.',
  'load-failed': 'That could not be loaded. Check the connection and try again.',
  'bad-arguments': 'That did not work.',
  'no-filter': 'No filter is on.',
  'filter-empty': 'Nothing in this layer passes that filter.',
  'menu-closed': 'The menu is closed.',
  'not-scanning': 'Scanning is only used with one switch.',
  'cannot-pin': 'This item cannot be pinned.',
  'no-parent-layer': 'There is no larger zone above this layer.',
  'no-parent': 'This place is not inside a larger zone here.',
  'no-child-layer': 'Nothing is inside the places of this layer here.',
  'no-children': 'Nothing is inside this place.',
  'no-groups': 'This list has no headers to jump between.',
};

type Blocked = Extract<CommandResult, { kind: 'blocked' }>;

export function blockedText(result: Blocked): string {
  if (result.reason === 'no-neighbor' && result.direction) {
    return 'Nothing to the ' + directionWord(result.direction) + '.';
  }
  // Zone navigation: name the place and the kind of zone when the result gives them.
  if (result.reason === 'no-parent' && result.about && result.noun) {
    return result.about + ' is not inside any ' + result.noun.one + '.';
  }
  if (result.reason === 'no-children' && result.about) {
    return 'Nothing is inside ' + result.about + '.';
  }
  if (result.reason === 'no-parent-layer' && result.noun) {
    return 'There is no larger zone above the ' + result.noun.many + '.';
  }
  if (result.reason === 'no-child-layer' && result.noun) {
    return 'Nothing is inside the ' + result.noun.many + ' here.';
  }
  return BLOCKED_TEXT[result.reason];
}

/**
 * One line of the list mode: the name, where it is, and how it lies from the item before it.
 * "Belmont Library, Belmont, 1.2 miles south of the previous"
 * Every part is a fact passed in: the place name comes from context.json and the step from
 * order.json. The first item of a list has no step.
 */
export function listItemText(
  label: string,
  place: string | null,
  fromPrevious: { distanceM: number; bearingDeg: number } | null,
): string {
  const parts = [label];
  if (place) parts.push(place);
  if (fromPrevious) {
    parts.push(
      offsetText(fromPrevious.distanceM, fromPrevious.bearingDeg) +
        (atSameSpot(fromPrevious.distanceM) ? ' as the previous' : ' of the previous'),
    );
  }
  return parts.join(', ');
}

const LIST_VIEW_TEXT = {
  both: 'List and map.',
  list: 'List only. The map is hidden.',
  map: 'Map only. The list is hidden.',
} as const;

export function listViewText(view: keyof typeof LIST_VIEW_TEXT, focusLabel: string | null): string {
  return LIST_VIEW_TEXT[view] + (focusLabel ? ' Still on ' + focusLabel + '.' : '');
}

type Level = Extract<CommandResult, { kind: 'level' }>;

/**
 * A move up or down the hierarchy, with its level.
 * At the top: "District 3, 2 of 5 supervisor districts."
 * Below it: "Belmont, city or community, 1 of 4 in District 3."
 * At the full level, what is inside is added: "Inside: 3 libraries and 1 Caltrain station."
 */
export function levelText(result: Level, verbosity: Verbosity): string {
  const text = levelPlaceText(result, verbosity);
  return result.filterCleared ? 'Filter cleared. ' + text : text;
}

function levelPlaceText(result: Level, verbosity: Verbosity): string {
  const { to, position, within } = result;
  if (verbosity === 'brief') return to.label;
  const head = within
    ? to.label +
      ', ' +
      result.noun.one +
      ', ' +
      position.index +
      ' of ' +
      position.total +
      ' in ' +
      within.label +
      '.'
    : to.label + ', ' + position.index + ' of ' + position.total + ' ' + result.noun.many + '.';
  const parts = [head];
  // Going in: say what else the zone holds, so the other layers are not a secret.
  if (result.also.length) {
    parts.push(
      'Also inside ' +
        result.from.label +
        ': ' +
        joinList(result.also.map((c) => countNoun(c.count, c.noun))) +
        '.',
    );
  }
  if (verbosity === 'full' && result.inside.length) {
    parts.push('Inside: ' + joinList(result.inside.map((c) => countNoun(c.count, c.noun))) + '.');
  }
  return parts.join(' ');
}

type View = Extract<CommandResult, { kind: 'view' }>;

export function viewText(result: View): string | null {
  switch (result.action) {
    case 'zoom':
      return result.dir === 'in' ? 'Zoomed in.' : 'Zoomed out.';
    case 'pan':
      return result.direction ? 'Map moved ' + directionWord(result.direction) + '.' : null;
    case 'fit':
      return result.target ? 'Map centered on ' + result.target.label + '.' : null;
    case 'step':
      return result.stepM ? 'Step is ' + distanceText(result.stepM) + '.' : null;
  }
}

type Scan = Extract<CommandResult, { kind: 'scan' }>;

/** "1.5 seconds", "1 second". */
export function secondsText(ms: number): string {
  const seconds = Math.round(ms / 100) / 10;
  return seconds === 1 ? '1 second' : seconds + ' seconds';
}

export function scanText(result: Scan): string {
  switch (result.action) {
    case 'paused':
      return 'Scanning paused. Press the switch to start it again.';
    case 'resumed':
      return 'Scanning.';
    case 'speed':
      return secondsText(result.scanMs) + ' on each item.';
  }
}

type Around = Extract<CommandResult, { kind: 'around' }>;

/** "Libraries around Belmont Library: San Carlos Library, 1.7 miles southeast; ..." */
export function aroundText(result: Around): string {
  if (result.items.length === 0) {
    return 'No ' + result.noun.many + ' around ' + result.feature.label + '.';
  }
  return (
    capitalize(result.noun.many) +
    ' around ' +
    result.feature.label +
    ': ' +
    result.items
      .map((item) => item.label + ', ' + offsetText(item.distanceM, item.bearingDeg))
      .join('; ') +
    '.'
  );
}

type ContainedBy = Extract<CommandResult, { kind: 'containedBy' }>;

/** How many zone names of one layer are said before "and N more". */
const ZONES_SPOKEN = 3;

/** "Belmont Library is inside: city or community Belmont; supervisor district District 3." */
export function containedByText(result: ContainedBy): string {
  if (result.zones.length === 0) {
    return result.feature.label + ' is not inside any zone in this scenario.';
  }
  return (
    result.feature.label +
    ' is inside: ' +
    result.zones
      .map((zone) => {
        const spoken = zone.names.slice(0, ZONES_SPOKEN);
        const more = zone.names.length - spoken.length;
        return zone.noun + ' ' + joinList(more > 0 ? [...spoken, more + ' more'] : spoken);
      })
      .join('; ') +
    '.'
  );
}

type MenuResult = Extract<CommandResult, { kind: 'menu' }>;

function menuItemText(result: MenuResult, verbosity: Verbosity): string {
  const item = result.item ?? result.menu.items[result.menu.index];
  if (!item) return '';
  const text = item.label + (item.value ? ': ' + item.value : '') + '.';
  if (verbosity === 'brief') return text;
  return text + ' ' + (result.menu.index + 1) + ' of ' + result.menu.items.length + '.';
}

/** What is said for a command menu result. The menu passes in everything that is said. */
export function menuText(result: MenuResult, verbosity: Verbosity): string {
  switch (result.action) {
    case 'opened':
    case 'page':
      return result.menu.title + '. ' + menuItemText(result, verbosity);
    case 'item':
      return menuItemText(result, verbosity);
    case 'changed':
      return result.item
        ? result.item.label +
            ': ' +
            (result.item.value ?? '') +
            '.' +
            (result.note ? ' ' + result.note : '')
        : '';
    case 'pinned':
      return 'Pinned: ' + (result.item?.label ?? '') + '.';
    case 'unpinned':
      return 'Not pinned any more: ' + (result.item?.label ?? '') + '.';
    case 'closed':
      return 'Menu closed.';
    case 'note':
      return result.note ?? '';
  }
}
