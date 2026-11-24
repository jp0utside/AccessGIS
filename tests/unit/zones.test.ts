// Zone navigation: focus.parent and focus.child move up and down the hierarchy
// (docs/DESIGN.md section 12.5), in reading order and in the arrow picker.

import { afterEach, describe, expect, it } from 'vitest';
import type { CommandArgs, CommandId } from '../../src/commands/types';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createFocusRegionMode } from '../../src/modes/focus-region';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import { expectCleanTeardown, makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => h?.dispose());

const run = (command: CommandId, args: CommandArgs = {}) => h.ctx.registry.run(command, args);
const lastResult = () => h.ctx.registry.log.at(-1)!.result;
const focus = () => h.ctx.session.focusFacts();
const idOf = (layer: string, label: string): number =>
  [...h.ctx.session.layerOf(layer).features.values()].find((f) => f.label === label)!.id;

const BELMONT_LIBRARY = 6;

describe('focus.parent and focus.child in the starter scenario', () => {
  it('go from a library up to its city, up to the district, and back down, saying the level', async () => {
    h = await makeHarness({}, { start: BELMONT_LIBRARY });
    h.manager.enter(createArrowPickerMode());
    // Up: the city that holds the library, with its place among the cities of its district.
    h.press('u');
    expect(lastResult()).toMatchObject({
      kind: 'level',
      command: 'focus.parent',
      direction: 'up',
      from: { label: 'Belmont Library' },
      to: { layerId: 'cities', label: 'Belmont' },
      within: { label: 'District 2' },
    });
    expect(h.ctx.session.layerId).toBe('cities');
    expect(h.lastSaid()).toMatch(
      /^Belmont, city or community, \d of 5 in District 2\. 7 arrows\.$/,
    );
    expect(h.surface.last('setFocusLayer')).toEqual(['cities']);
    expect(h.panel.content).toMatchObject({ kicker: 'You are at', title: 'Belmont' });
    // Up again: the district, at the top, counted among all districts.
    h.press('u');
    expect(lastResult()).toMatchObject({
      kind: 'level',
      to: { label: 'District 2' },
      within: null,
    });
    expect(h.lastSaid()).toMatch(/^District 2, \d of 5 supervisor districts\. 3 arrows\.$/);
    // There is nothing above a district.
    h.press('u');
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'no-parent-layer' });
    expect(h.lastSaid()).toBe('There is no larger zone above the supervisor districts.');
    expect(focus()?.label).toBe('District 2');

    // In: the first city of the district in reading order. The zip code areas are named too.
    h.press('i');
    const cities = h.ctx.session.inOrder(
      h.ctx.session.layerOf('supervisor-districts').hierarchy.features[
        String(idOf('supervisor-districts', 'District 2'))
      ]!.children['cities']!,
      'cities',
    );
    expect(cities).toHaveLength(5);
    expect(lastResult()).toMatchObject({
      kind: 'level',
      command: 'focus.child',
      direction: 'down',
      to: { layerId: 'cities', id: cities[0] },
      position: { index: 1, total: 5 },
      within: { label: 'District 2' },
      also: [{ layerId: 'zip-areas', count: 5 }],
    });
    expect(h.lastSaid()).toMatch(
      /^.+, city or community, 1 of 5 in District 2\. Also inside District 2: 5 zip code areas\. \d+ arrows?\.$/,
    );
    // The same six keys worked in the arrow picker throughout: its arrows still scroll.
    h.press('ArrowRight');
    expect(lastResult()).toMatchObject({ kind: 'candidate', index: 1 });
  });

  it('reading order: next and previous step through the children of the zone, in reading order', async () => {
    h = await makeHarness({}, { layer: 'supervisor-districts' });
    h.manager.enter(createReadingOrderMode());
    run('focus.jumpTo', { id: idOf('supervisor-districts', 'District 2') });
    h.press('i');
    const mode = h.manager.current!;
    expect(mode.context?.()).toBe('features');
    const cities = [...h.ctx.session.scope!];
    expect(cities).toHaveLength(5);
    // The children are in the layer's reading order.
    const order = h.ctx.session.sequence('cities').order;
    expect([...cities].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(cities);
    expect(focus()?.id).toBe(cities[0]);
    expect(h.lastSaid()).toMatch(/, city or community, 1 of 5 in District 2\./);
    // The view and the cell outline follow into the new layer.
    expect(h.surface.last('setFocusLayer')).toEqual(['cities']);
    expect(h.surface.last('highlight')![0]).toMatchObject({ id: cities[0] });
    const seen = [focus()!.id];
    for (let i = 0; i < 4; i++) {
      h.press('ArrowRight');
      seen.push(focus()!.id);
      expect(h.lastSaid()).toContain(i + 2 + ' of 5.');
    }
    expect(seen).toEqual(cities);
    // Past the last child it wraps inside the zone and says so.
    h.press('ArrowRight');
    expect(focus()?.id).toBe(cities[0]);
    expect(h.lastSaid()).toMatch(/^End of the layer\. Back to the start\./);
    // Going out to the cells ends the limit to this zone.
    h.press('Backspace');
    expect(h.ctx.session.scope).toBeNull();
    expect(lastResult()).toMatchObject({ kind: 'cellExited' });
  });

  it('a zone with more than one kind of thing inside: the layer can be named', async () => {
    h = await makeHarness({}, { layer: 'cities', start: 27 });
    h.manager.enter(createArrowPickerMode());
    // Belmont holds a library, a Caltrain station and a zip code point.
    expect(h.ctx.session.childrenOf(27).map((c) => c.layerId + ':' + c.ids.length)).toEqual([
      'libraries:1',
      'caltrain-stations:1',
      'zip-points:1',
    ]);
    expect(run('focus.child', { layerId: 'caltrain-stations' })).toMatchObject({
      kind: 'level',
      to: { layerId: 'caltrain-stations', label: 'Caltrain station 14' },
      position: { index: 1, total: 1 },
      within: { label: 'Belmont' },
      also: [
        { layerId: 'libraries', count: 1 },
        { layerId: 'zip-points', count: 1 },
      ],
    });
    expect(h.lastSaid()).toBe(
      'Caltrain station 14, Caltrain station, 1 of 1 in Belmont. Also inside Belmont: 1 library ' +
        'and 1 zip code point. 3 arrows.',
    );
    // A layer that has nothing in this zone is blocked, and the focus stays.
    run('focus.parent');
    expect(run('focus.child', { layerId: 'zip-areas' })).toMatchObject({
      kind: 'blocked',
      reason: 'no-children',
    });
    expect(focus()?.label).toBe('Belmont');
  });

  it('blocked moves name what is missing', async () => {
    h = await makeHarness({}, { layer: 'caltrain-stations', start: 3 });
    h.manager.enter(createArrowPickerMode());
    // A station south of the county is in no city.
    h.press('u');
    expect(h.lastSaid()).toBe('Caltrain station 3 is not inside any city or community.');
    // Nothing is inside a point layer.
    h.press('i');
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'no-child-layer' });
    expect(h.lastSaid()).toBe('Nothing is inside the Caltrain stations here.');
    expect(focus()?.label).toBe('Caltrain station 3');
    // A city with nothing inside it.
    run('layer.select', { layerId: 'cities' });
    run('focus.jumpTo', { id: idOf('cities', 'Princeton (unincorporated)') });
    h.press('i');
    expect(h.lastSaid()).toBe('Nothing is inside Princeton (unincorporated).');
    // With nothing focused, both say so.
    h.manager.exit();
    h.ctx.start = null;
    h.manager.enter(createReadingOrderMode());
    expect(run('focus.parent')).toMatchObject({ kind: 'blocked', reason: 'no-focus' });
    expect(run('focus.child')).toMatchObject({ kind: 'blocked', reason: 'no-focus' });
  });

  it('names only the place at the brief level, and what is inside at the full level', async () => {
    h = await makeHarness({ verbosity: 'brief' }, { start: BELMONT_LIBRARY });
    h.manager.enter(createReadingOrderMode());
    h.press('u');
    expect(h.lastSaid()).toBe('Belmont');
    h.ctx.settings.set({ verbosity: 'full' });
    h.press('u');
    expect(h.lastSaid()).toMatch(
      /^District 2, \d of 5 supervisor districts\. Inside: 5 cities and communities and 5 zip code areas\.$/,
    );
  });

  it('the command menu offers both, and a page to choose what to go into', async () => {
    h = await makeHarness({ profile: 'switch2' }, { layer: 'cities', start: 27 });
    h.manager.enter(createArrowPickerMode());
    run('menu.open');
    const items = () => h.ctx.menu.facts().items;
    expect(items().map((i) => i.id)).toContain('up');
    expect(items().find((i) => i.id === 'into')).toMatchObject({ label: 'Go inside this zone' });
    // Belmont holds three kinds of thing, so "Go inside" opens a page.
    run('menu.select', { itemId: 'into' });
    expect(h.ctx.menu.facts()).toMatchObject({ page: 'children', title: 'Go inside this zone' });
    expect(items().map((i) => i.label + ' ' + (i.value ?? ''))).toEqual([
      'Back ',
      'Libraries 1',
      'Caltrain stations 1',
      'Zip code points 1',
    ]);
    run('menu.select', { itemId: 'into:libraries' });
    expect(lastResult()).toMatchObject({ kind: 'level', to: { label: 'Belmont Library' } });
    expect(h.ctx.menu.isOpen).toBe(false);
    // From the library, "Go up" is one menu choice.
    run('menu.open');
    run('menu.select', { itemId: 'up' });
    expect(focus()?.label).toBe('Belmont');
  });

  it('the focus region does not expose zone navigation', async () => {
    h = await makeHarness();
    const mode = createFocusRegionMode({ query: () => new Promise(() => undefined) });
    h.manager.enter(mode);
    expect(mode.commands).not.toContain('focus.parent');
    expect(h.ctx.menu.facts().items.map((i) => i.id)).not.toContain('up');
    h.press('u');
    expect(h.ctx.registry.log).toHaveLength(0);
  });

  it('both modes still clean up after a move between levels', async () => {
    for (const make of [createReadingOrderMode, createArrowPickerMode]) {
      h = await makeHarness({}, { start: BELMONT_LIBRARY });
      h.manager.enter(make());
      h.press('u');
      h.press('i');
      h.manager.exit();
      expect(h.ctx.session.scope).toBeNull();
      expect(h.panel.content).toBeNull();
      h.dispose();
    }
    await expectCleanTeardown(createReadingOrderMode);
  });
});

describe('the nested scenario: census tracts and block groups', () => {
  it('loads, and a tract leads into its block groups and back', async () => {
    h = await makeHarness({}, { scenario: 'nested' });
    h.manager.enter(createReadingOrderMode());
    expect(h.ctx.session.scenario.layerIds).toEqual(['census-tracts', 'block-groups']);
    expect(h.lastSaid()).toMatch(/^Reading order\. 173 census tracts in \d+ cells/);
    h.press('Enter');
    const tract = focus()!;
    expect(tract.label).toMatch(/^Tract \d+/);
    const groups = h.ctx.session.inOrder(
      h.ctx.session.layer.hierarchy.features[String(tract.id)]!.children['block-groups']!,
      'block-groups',
    );
    h.press('i');
    expect(lastResult()).toMatchObject({
      kind: 'level',
      to: { layerId: 'block-groups', id: groups[0] },
      position: { index: 1, total: groups.length },
      within: { label: tract.label },
    });
    expect(h.lastSaid()).toBe(
      focus()!.label + ', block group, 1 of ' + groups.length + ' in ' + tract.label + '.',
    );
    // Every block group of the tract is named for the tract.
    for (const id of groups) {
      expect(h.ctx.session.facts(id, 'block-groups').label).toMatch(
        new RegExp(', tract ' + tract.label.replace('Tract ', '').replace('.', '\\.') + '$'),
      );
    }
    h.press('u');
    expect(focus()).toMatchObject({ layerId: 'census-tracts', id: tract.id });
    expect(h.lastSaid()).toMatch(new RegExp('^' + tract.label + ', \\d+ of 173 census tracts\\.$'));
  });

  it('the arrow picker walks tracts by shared borders, and goes in and out', async () => {
    h = await makeHarness({ profile: 'switch2' }, { scenario: 'nested' });
    h.manager.enter(createArrowPickerMode());
    const tract = focus()!;
    run('focus.child');
    expect(focus()?.layerId).toBe('block-groups');
    expect(h.lastSaid()).toMatch(/, block group, 1 of \d in Tract .+\. \d+ arrows\.$/);
    run('focus.parent');
    expect(focus()?.id).toBe(tract.id);
    // A tract holds one kind of thing, so "Go inside" in the menu goes straight in.
    run('menu.open');
    expect(run('menu.select', { itemId: 'into' })).toMatchObject({
      kind: 'level',
      command: 'focus.child',
    });
    expect(h.ctx.menu.isOpen).toBe(false);
  });
});
