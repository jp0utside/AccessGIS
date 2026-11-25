// Core systems: command registry, core commands, announcer, input profiles, phrasing.

import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Announcer } from '../../src/a11y/announcer';
import { FOCUS_FALLBACK, contrast } from '../../src/a11y/focus-style';
import {
  NOT_YET_AVAILABLE,
  REGISTERED_BY_MODE,
  REGISTERED_BY_PAGE,
  registerCoreCommands,
} from '../../src/commands/core';
import { CommandRegistry } from '../../src/commands/registry';
import { CORE_COMMANDS } from '../../src/commands/types';
import {
  bearingDirection,
  blockedText,
  distanceText,
  joinList,
  movedText,
} from '../../src/describe/phrases';
import { findBinding, inputToken, type Binding } from '../../src/input/profiles';
import { MODE_IDS, createMode } from '../../src/modes';
import { Session } from '../../src/session/session';
import {
  DEFAULT_SETTINGS,
  SettingsStore,
  settingsFromQuery,
  settingsToQuery,
  type Settings,
} from '../../src/session/settings';
import { loadStarter } from './helpers';

const key = (k: string, extra: Partial<KeyboardEventInit> = {}) => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...extra,
});

async function setup() {
  const scenario = await loadStarter();
  let clock = 1000;
  const registry = new CommandRegistry(() => clock++);
  const session = new Session(scenario);
  const remove = registerCoreCommands(registry, session);
  const idOf = (label: string): number =>
    [...session.layer.features.values()].find((f) => f.label === label)!.id;
  return { registry, session, remove, idOf };
}

describe('command registry', () => {
  it('logs every result with a time stamp, sequence number and input source', async () => {
    const { registry } = await setup();
    registry.run('focus.next', {}, { profile: 'keyboard', input: 'ArrowRight' });
    registry.run('info.overview');
    expect(registry.log.map((e) => e.seq)).toEqual([1, 2]);
    expect(registry.log.map((e) => e.t)).toEqual([1000, 1001]);
    expect(registry.log[0]!.result.kind).toBe('moved');
    expect(registry.log[0]!.source).toEqual({ profile: 'keyboard', input: 'ArrowRight' });
    expect(registry.inputCount()).toBe(1);
    registry.clearLog();
    expect(registry.log.length).toBe(0);
  });

  it('blocks a command with no handler instead of throwing', async () => {
    const { registry } = await setup();
    expect(registry.run('cell.next')).toEqual({
      kind: 'blocked',
      command: 'cell.next',
      reason: 'not-available',
    });
    for (const id of NOT_YET_AVAILABLE) expect(registry.run(id).kind).toBe('blocked');
  });

  it('has a handler for every core command that is built', async () => {
    const { registry } = await setup();
    for (const id of CORE_COMMANDS) {
      // Some core commands need a running mode (the scan timer) and are registered with it.
      expect(registry.has(id), id).toBe(
        !NOT_YET_AVAILABLE.includes(id) &&
          !REGISTERED_BY_MODE.includes(id) &&
          !REGISTERED_BY_PAGE.includes(id),
      );
    }
  });

  it('refuses unknown or duplicate commands, and unregisters cleanly', async () => {
    const { registry, remove } = await setup();
    expect(() =>
      registry.register('focus.next', () => ({ kind: 'help', command: 'mode.help' })),
    ).toThrow();
    expect(() =>
      registry.register('made.up' as never, () => ({ kind: 'help', command: 'mode.help' })),
    ).toThrow();
    remove();
    expect(registry.registered()).toEqual([]);
  });

  it('tells listeners about results, including late ones', async () => {
    const { registry } = await setup();
    const kinds: string[] = [];
    const stop = registry.onResult((e) => kinds.push(e.result.kind + (e.deferred ? ':late' : '')));
    registry.run('mode.help');
    registry.emit({ kind: 'pending', command: 'region.open', what: 'region-query' });
    stop();
    registry.run('mode.help');
    expect(kinds).toEqual(['help', 'pending:late']);
    expect(registry.inputCount()).toBe(0);
  });
});

describe('core commands', () => {
  it('focus.next and focus.prev follow the layer order and wrap', async () => {
    const { registry, session } = await setup();
    const order = session.sequence().order;
    expect(order).toEqual(session.layer.order.sequences.reading.order);
    const first = registry.run('focus.next');
    expect(first).toMatchObject({ kind: 'moved', via: 'order', from: null });
    expect(session.focusId).toBe(order[0]);
    registry.run('focus.next');
    expect(session.focusId).toBe(order[1]);
    registry.run('focus.prev');
    const wrapped = registry.run('focus.prev');
    expect(session.focusId).toBe(order[order.length - 1]);
    expect(wrapped).toMatchObject({ wrapped: true, position: { index: order.length } });
  });

  it('focus.next stays inside a scope when one is set', async () => {
    const { registry, session } = await setup();
    const cell = session.layer.order.cells.find((c) => c.featureIds.length >= 2)!;
    session.scope = cell.featureIds;
    for (let i = 0; i < cell.featureIds.length + 1; i++) {
      registry.run('focus.next');
      expect(cell.featureIds).toContain(session.focusId);
    }
    expect(session.focusId).toBe(cell.featureIds[0]);
  });

  it('focus.neighbor moves along the neighbor graph with the stored distance and bearing', async () => {
    const { registry, session, idOf } = await setup();
    registry.run('focus.jumpTo', { id: idOf('Belmont Library') });
    const result = registry.run('focus.neighbor', { direction: 'E' });
    expect(result).toMatchObject({ kind: 'moved', via: 'neighbor', direction: 'E' });
    if (result.kind !== 'moved') throw new Error('expected a move');
    expect(result.to.label).toBe('San Carlos Library');
    const link = session.layer.neighbors.features[String(idOf('Belmont Library'))]!.sectors.E!;
    expect(result.distanceM).toBe(link.distanceM);
    expect(result.bearingDeg).toBe(link.bearingDeg);
  });

  it('focus.neighbor is blocked when there is no focus or no neighbor', async () => {
    const { registry, session, idOf } = await setup();
    expect(registry.run('focus.neighbor', { direction: 'N' })).toMatchObject({
      kind: 'blocked',
      reason: 'no-focus',
    });
    registry.run('focus.jumpTo', { id: idOf('Belmont Library') });
    const empty = (['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const).find(
      (d) => !session.layer.neighbors.features[String(session.focusId)]!.sectors[d],
    );
    expect(empty).toBeDefined();
    expect(registry.run('focus.neighbor', { direction: empty })).toMatchObject({
      kind: 'blocked',
      reason: 'no-neighbor',
      direction: empty,
    });
    expect(session.focusId).toBe(idOf('Belmont Library'));
  });

  it('focus.jumpTo and focus.back', async () => {
    const { registry, session, idOf } = await setup();
    expect(registry.run('focus.back')).toMatchObject({ kind: 'blocked', reason: 'no-history' });
    registry.run('focus.jumpTo', { id: idOf('Belmont Library') });
    registry.run('focus.jumpTo', { id: idOf('Millbrae Library') });
    expect(registry.run('focus.back')).toMatchObject({ kind: 'moved', via: 'back' });
    expect(session.focusId).toBe(idOf('Belmont Library'));
    expect(registry.run('focus.jumpTo', { id: 99999 })).toMatchObject({
      kind: 'blocked',
      reason: 'unknown-feature',
    });
  });

  it('info commands return facts from the data files', async () => {
    const { registry, idOf } = await setup();
    expect(registry.run('info.describe')).toMatchObject({ kind: 'blocked', reason: 'no-focus' });
    registry.run('focus.jumpTo', { id: idOf('Belmont Library') });
    const described = registry.run('info.describe', { level: 'standard' });
    if (described.kind !== 'described') throw new Error('expected a description');
    expect(described.attributes.map((a) => a.value)).toEqual([
      '1110 Alameda de las Pulgas',
      'Belmont',
    ]);
    const where = registry.run('info.whereAmI');
    if (where.kind !== 'where') throw new Error('expected where');
    expect(where.zones.find((z) => z.layerId === 'cities')!.names).toEqual(['Belmont']);
    const overview = registry.run('info.overview');
    expect(overview).toMatchObject({ kind: 'overview', count: 34, cellCount: 10 });
  });

  it('layer.next changes layer, focuses its first feature and clears any scope', async () => {
    const { registry, session } = await setup();
    session.scope = [1, 2];
    const result = registry.run('layer.next');
    expect(result).toMatchObject({ kind: 'layerChanged', layerId: 'caltrain-stations', count: 33 });
    expect(session.scope).toBeNull();
    expect(session.focusId).toBe(session.sequence().order[0]);
    expect(registry.run('layer.select', { layerId: 'nope' })).toMatchObject({ kind: 'blocked' });
  });

  it('view and session commands', async () => {
    const { registry, session } = await setup();
    expect(registry.run('view.zoom', { dir: 'in' })).toMatchObject({
      kind: 'view',
      action: 'zoom',
    });
    expect(registry.run('view.setStep', { size: 500 })).toMatchObject({ stepM: 500 });
    expect(session.stepM).toBe(500);
    expect(registry.run('view.pan', { direction: 'N' })).toMatchObject({ stepM: 500 });
    expect(registry.run('view.fitFocus')).toMatchObject({ kind: 'blocked' });
    expect(registry.run('mode.exit')).toEqual({ kind: 'exit', command: 'mode.exit' });
  });
});

describe('announcer', () => {
  let announcer: Announcer | null = null;
  afterEach(() => {
    announcer?.destroy();
    announcer = null;
  });

  it('owns one polite and one assertive live region', () => {
    const before = document.querySelectorAll('[aria-live]').length;
    announcer = new Announcer();
    expect(document.querySelectorAll('[aria-live]').length).toBe(before + 2);
    expect(announcer.elements.map((e) => e.getAttribute('aria-live'))).toEqual([
      'polite',
      'assertive',
    ]);
    announcer.destroy();
    expect(document.querySelectorAll('[aria-live]').length).toBe(before);
    announcer = null;
  });

  it('puts text in the right region and changes the text when a message repeats', () => {
    announcer = new Announcer();
    const [polite, assertive] = announcer.elements;
    announcer.announce('Belmont Library');
    expect(polite!.textContent).toBe('Belmont Library');
    announcer.announce('Belmont Library');
    expect(polite!.textContent).not.toBe('Belmont Library');
    expect(polite!.textContent!.trim()).toBe('Belmont Library');
    announcer.announce('Edge of the map.', 'assertive');
    expect(assertive!.textContent).toBe('Edge of the map.');
    announcer.announce('   ');
    expect(announcer.history.map((a) => a.text)).toEqual([
      'Belmont Library',
      'Belmont Library',
      'Edge of the map.',
    ]);
    announcer.clear();
    expect(polite!.textContent).toBe('');
  });

  it('tells listeners until they unsubscribe', () => {
    announcer = new Announcer();
    const heard: string[] = [];
    const stop = announcer.onAnnounce((a) => heard.push(a.text));
    announcer.announce('One');
    stop();
    announcer.announce('Two');
    expect(heard).toEqual(['One']);
  });
});

describe('input profiles', () => {
  it('keyboard: names keys, spells out Shift on letters, never takes Tab or browser shortcuts', () => {
    expect(inputToken(key('ArrowUp'), 'keyboard')).toBe('ArrowUp');
    expect(inputToken(key('D', { shiftKey: true }), 'keyboard')).toBe('Shift+d');
    expect(inputToken(key('h'), 'keyboard')).toBe('h');
    expect(inputToken(key('+', { shiftKey: true }), 'keyboard')).toBe('+');
    expect(inputToken(key(' '), 'keyboard')).toBe('Space');
    expect(inputToken(key('Tab'), 'keyboard')).toBeNull();
    expect(inputToken(key('l', { ctrlKey: true }), 'keyboard')).toBeNull();
    expect(inputToken(key('ArrowLeft', { altKey: true }), 'keyboard')).toBeNull();
  });

  it('switch2: only the two switch keys and Escape do anything', () => {
    expect(inputToken(key(' '), 'switch2')).toBe('switch1');
    expect(inputToken(key('Enter'), 'switch2')).toBe('switch2');
    expect(inputToken(key('Escape'), 'switch2')).toBe('Escape');
    expect(inputToken(key('ArrowUp'), 'switch2')).toBeNull();
    expect(inputToken(key('h'), 'switch2')).toBeNull();
    expect(inputToken(key('Tab'), 'switch2')).toBeNull();
  });

  it('findBinding respects profile and context', () => {
    const bindings: Binding[] = [
      {
        profile: 'keyboard',
        input: 'Enter',
        when: 'cells',
        command: 'cell.enter',
        keyLabel: '',
        does: '',
      },
      {
        profile: 'keyboard',
        input: 'Enter',
        when: 'features',
        command: 'info.describe',
        keyLabel: '',
        does: '',
      },
      { profile: 'switch2', input: 'switch1', command: 'cell.next', keyLabel: '', does: '' },
    ];
    expect(findBinding(bindings, 'keyboard', 'Enter', 'features')!.command).toBe('info.describe');
    expect(findBinding(bindings, 'keyboard', 'switch1', 'cells')).toBeNull();
    expect(findBinding(bindings, 'switch2', 'switch1', 'anything')!.command).toBe('cell.next');
  });

  it('every mode binds only commands it exposes, for every profile', () => {
    for (const id of MODE_IDS) {
      const mode = createMode(id)!;
      expect(mode.id).toBe(id);
      for (const b of mode.bindings)
        expect(mode.commands, id + ' ' + b.command).toContain(b.command);
      expect(mode.commands).toContain('mode.exit');
      for (const profile of ['keyboard', 'switch2', 'switch1'] as const) {
        expect(mode.bindings.some((b) => b.profile === profile)).toBe(true);
        expect(mode.help(profile)).toContain('Escape');
      }
      // Switch users have exactly two inputs.
      const switchInputs = new Set(
        mode.bindings.filter((b) => b.profile === 'switch2').map((b) => b.input),
      );
      expect([...switchInputs].sort()).toEqual(['switch1', 'switch2']);
      // One-switch users have the switch and the scan timer.
      const oneSwitch = new Set(
        mode.bindings.filter((b) => b.profile === 'switch1').map((b) => b.input),
      );
      expect([...oneSwitch].sort()).toEqual(['scan', 'switch1']);
      expect(mode.embedded?.hint).toBeTruthy();
    }
  });

  it('reads stage settings from the URL', () => {
    expect(
      settingsFromQuery(new URLSearchParams('input=switch2&verbosity=brief&screen=off')),
    ).toEqual({
      profile: 'switch2',
      verbosity: 'brief',
      screenOff: true,
    });
    expect(settingsFromQuery(new URLSearchParams('input=voice'))).toEqual({});
  });

  it('every setting goes to the URL and back; defaults stay out of it', () => {
    const custom: Settings = {
      profile: 'switch1',
      verbosity: 'full',
      screenOff: true,
      order: 'snake',
      motion: false,
      jumpShare: 0.3,
      scanMs: 900,
      cursor: 'large',
      arrowGroupOver: 4,
      listView: 'list',
      listGroups: 'cell',
      pinned: ['where', 'describe'],
      debounceMs: 250,
      holdMs: 120,
      longHoldMs: 1000,
      longHoldCommand: 'mode.exit',
      multiCount: 3,
      multiWindowMs: 1200,
      multiCommand: 'info.describe',
      multiInput: 'switch2',
    };
    const query = settingsToQuery(custom);
    expect(query.get('presseson')).toBe('switch2');
    expect(new SettingsStore(settingsFromQuery(query)).get()).toEqual(custom);
    expect(settingsToQuery(DEFAULT_SETTINGS).toString()).toBe('input=keyboard&verbosity=standard');
    // Other parameters are kept, and a setting back at its default is taken out.
    const kept = settingsToQuery(
      DEFAULT_SETTINGS,
      new URLSearchParams('scenario=starter&order=snake&map=off'),
    );
    expect(kept.toString()).toBe('scenario=starter&map=off&input=keyboard&verbosity=standard');
  });

  it('settings are checked: out-of-range numbers are clamped, unknown choices dropped', () => {
    const store = new SettingsStore(
      settingsFromQuery(
        new URLSearchParams('scan=5&jump=7&presses=1&order=spiral&longholddo=rm&debounce=abc'),
      ),
    );
    expect(store.get()).toMatchObject({
      scanMs: 400,
      jumpShare: 1,
      multiCount: 0,
      order: 'reading',
      longHoldCommand: 'menu.open',
      debounceMs: 0,
    });
    // Input timing is all off by default.
    expect(DEFAULT_SETTINGS).toMatchObject({
      debounceMs: 0,
      holdMs: 0,
      longHoldMs: 0,
      multiCount: 0,
    });
  });
});

describe('phrasing', () => {
  it('says distances in feet and miles', () => {
    expect(distanceText(60)).toBe('200 feet');
    expect(distanceText(643.7)).toBe('0.4 miles');
    expect(distanceText(1609.344)).toBe('1 mile');
    expect(distanceText(40000)).toBe('25 miles');
  });

  it('builds the two announcement styles from a move result', async () => {
    const { registry, idOf } = await setup();
    registry.run('focus.jumpTo', { id: idOf('San Carlos Library') });
    const result = registry.run('focus.neighbor', { direction: 'W' });
    if (result.kind !== 'moved') throw new Error('expected a move');
    expect(result.to.label).toBe('Belmont Library');
    // Screen reader style: direction, distance, name, place.
    expect(movedText(result, 'standard')).toBe('West, 1.7 miles: Belmont Library, in Belmont.');
    // Visual switch style: the name only.
    expect(movedText(result, 'brief')).toBe('Belmont Library');
    expect(movedText(result, 'full')).toMatch(
      /^West, 1.7 miles: Belmont Library, in Belmont, District \d\. Nearest: /,
    );
  });

  it('small phrases', () => {
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
    expect(bearingDirection(350)).toBe('N');
    expect(bearingDirection(135)).toBe('SE');
    expect(
      blockedText({
        kind: 'blocked',
        command: 'focus.neighbor',
        reason: 'no-neighbor',
        direction: 'N',
      }),
    ).toBe('Nothing to the north.');
  });
});

describe('focus standard colors', () => {
  const { focus, text, ink, paper } = FOCUS_FALLBACK;
  // Grounds a focus indicator can sit on: page, tint, the plain map, a light gray basemap
  // (land and water), dark imagery and black (screen off).
  const grounds = ['#ffffff', '#eaf1ff', '#f4f4f2', '#d6dadc', '#2b3a2e', '#000000'];

  it('the style sheet and the fallback agree on the tokens', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toContain('--focus: ' + focus);
    expect(css).toContain('--focus-text: ' + text);
    expect(css).toContain('--ink: ' + ink);
    expect(css).toContain('--map-ring: ' + FOCUS_FALLBACK.ringPx);
    expect(css).toContain('--map-halo: ' + FOCUS_FALLBACK.haloPx);
    expect(css).toContain('--map-band: ' + FOCUS_FALLBACK.bandPx);
    expect(css).toContain('--map-outline: ' + FOCUS_FALLBACK.outlinePx);
    // Yellow is the focus color and nothing else: it appears only through the token.
    expect(css.match(/#ffdd00/gi)).toHaveLength(1);
  });

  it('yellow and near-black together reach 3:1 on every ground, light or dark', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    // The two parts of the indicator against each other.
    expect(contrast(focus, text)).toBeGreaterThan(10);
    for (const ground of grounds) {
      const best = Math.max(contrast(focus, ground), contrast(text, ground));
      expect(best, 'on ' + ground).toBeGreaterThanOrEqual(3);
    }
    // On the lab's own light grounds the near-black part alone carries it, at 3 px or more.
    for (const ground of ['#ffffff', '#eaf1ff', '#f4f4f2', '#d6dadc']) {
      expect(contrast(text, ground)).toBeGreaterThanOrEqual(3);
    }
    expect(FOCUS_FALLBACK.ringPx).toBeGreaterThanOrEqual(3);
    expect(FOCUS_FALLBACK.outlinePx).toBeGreaterThanOrEqual(3);
  });

  it('ink lines and quiet text meet their contrast levels on paper and tint', () => {
    for (const ground of [paper, '#eaf1ff']) {
      expect(contrast(ink, ground)).toBeGreaterThanOrEqual(7);
      expect(contrast('#44506a', ground)).toBeGreaterThanOrEqual(4.5);
    }
    // Map layers are drawn in ink on the plain background and the light gray basemap.
    expect(contrast(ink, '#f4f4f2')).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, '#d6dadc')).toBeGreaterThanOrEqual(3);
  });
});
