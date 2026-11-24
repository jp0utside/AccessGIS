// Phrasing only. Every function here turns facts it is given into short, plain text.
// Nothing here measures, compares or looks up anything spatial (AGENTS.md, architecture rule 3).

import type {
  BlockedReason,
  CellFacts,
  CommandResult,
  Fact,
  FeatureFacts,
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
  return (
    'Nearest: ' +
    near.name +
    ', ' +
    distanceText(near.distanceM) +
    ' ' +
    directionWord(bearingDirection(near.bearingDeg)) +
    '.'
  );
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

export function candidateText(result: Candidate, verbosity: Verbosity): string {
  if (verbosity === 'brief') return result.target.label;
  return (
    capitalize(directionWord(result.direction)) +
    ', ' +
    distanceText(result.distanceM) +
    ': ' +
    result.target.label +
    placeText(result.target, verbosity) +
    '. Choice ' +
    result.index +
    ' of ' +
    result.total +
    '.'
  );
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
  return result.layerName + '. ' + capitalize(countNoun(result.count, result.noun)) + '.';
}

const BLOCKED_TEXT: Record<BlockedReason, string> = {
  'not-available': 'Not available yet.',
  empty: 'Nothing here.',
  'no-focus': 'Nothing is selected yet.',
  'no-neighbor': 'Nothing that way.',
  'no-history': 'No earlier place to go back to.',
  'unknown-feature': 'That place is not in this layer.',
  'unknown-layer': 'That layer is not in this scenario.',
  'no-candidate': 'No direction chosen yet.',
  'not-in-cell': 'You are not inside a cell.',
  'already-in-cell': 'You are already inside this cell.',
  edge: 'Edge of the map.',
  'min-size': 'The region cannot get smaller.',
  'max-size': 'The region cannot get bigger.',
  'no-results': 'No results to step through.',
  'query-failed': 'The search did not work. Try again.',
  'bad-arguments': 'That did not work.',
};

type Blocked = Extract<CommandResult, { kind: 'blocked' }>;

export function blockedText(result: Blocked): string {
  if (result.reason === 'no-neighbor' && result.direction) {
    return 'Nothing to the ' + directionWord(result.direction) + '.';
  }
  return BLOCKED_TEXT[result.reason];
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
