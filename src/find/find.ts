// Find by name (docs/DESIGN.md section 13.3): type part of a name, pick a result, and the
// focus jumps there with `focus.jumpTo`. This file is the part with no page in it: what
// matches a query, which result is picked, and how many keys it took. The field itself is in
// src/stage/find-card.ts.
//
// It searches the places every mode moves through: the focus layer, and with a filter on,
// only the places that pass it.

import type { CommandRegistry } from '../commands/registry';
import type { CommandResult, InputProfileId } from '../commands/types';
import type { FeatureId } from '../data/types';
import type { Session } from '../session/session';

export interface FindResult {
  id: FeatureId;
  label: string;
}

/** How many results are offered at a time. */
export const FIND_SHOWN = 8;

const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * How well a label answers a query: 0 the whole name, 1 one whole word of it, 2 the start of
 * the name, 3 the start of a word, 4 anywhere in it. Null when it does not match at all. So
 * "453" finds "Well 453" before "Well 4530" and "Well 1453".
 */
export function matchRank(label: string, query: string): number | null {
  const name = plain(label);
  const q = plain(query);
  if (!q) return null;
  if (name === q) return 0;
  const words = name.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.includes(q)) return 1;
  if (name.startsWith(q)) return 2;
  if (words.some((word) => word.startsWith(q))) return 3;
  return name.includes(q) ? 4 : null;
}

export interface FindDeps {
  session: Session;
  registry: CommandRegistry;
  profile(): InputProfileId;
}

export class FindController {
  query = '';
  /** The best results, at most FIND_SHOWN of them. */
  results: FindResult[] = [];
  /** How many places match in all. */
  total = 0;
  /** The result that Enter would choose, or -1. The first one is picked as soon as there is one. */
  active = -1;
  /** Keys pressed in the field since it was last emptied: what a result costs. */
  keys = 0;

  constructor(private readonly deps: FindDeps) {}

  /** How many places can be found: the layer, or what passes the filter. */
  get searchable(): number {
    const { session } = this.deps;
    return session.filter ? session.filter.ids.size : session.layer.count;
  }

  /** Count one key pressed in the field. */
  key(): void {
    this.keys++;
  }

  setQuery(query: string): void {
    this.query = query;
    const { session } = this.deps;
    const at = new Map(session.sequence().order.map((id, i) => [id, i]));
    const found: { id: FeatureId; label: string; rank: number; at: number }[] = [];
    for (const [id, label] of session.layer.labels) {
      if (!session.passes(id)) continue;
      const rank = matchRank(label, query);
      if (rank !== null) found.push({ id, label, rank, at: at.get(id) ?? 0 });
    }
    // Better matches first, then shorter names, then the layer's own order.
    found.sort((a, b) => a.rank - b.rank || a.label.length - b.label.length || a.at - b.at);
    this.total = found.length;
    this.results = found.slice(0, FIND_SHOWN).map(({ id, label }) => ({ id, label }));
    this.active = this.results.length ? 0 : -1;
  }

  /** Move to the next or previous result, around the ends. */
  move(delta: 1 | -1): void {
    const n = this.results.length;
    if (n === 0) return;
    this.active = (this.active + delta + n) % n;
  }

  /**
   * Go to a result: the one given, or the one that is picked. It is a `focus.jumpTo` like any
   * other, logged with the number of keys the search took. Null when there is nothing to choose.
   */
  choose(index = this.active): CommandResult | null {
    const result = this.results[index];
    if (!result) return null;
    const presses = Math.max(1, this.keys);
    this.reset();
    return this.deps.registry.run(
      'focus.jumpTo',
      { id: result.id },
      { profile: this.deps.profile(), input: 'find', presses },
    );
  }

  reset(): void {
    this.query = '';
    this.results = [];
    this.total = 0;
    this.active = -1;
    this.keys = 0;
  }
}
