// Mode: list (docs/DESIGN.md section 5.4). Commands, what each item says, headers, the view
// toggle, every input profile, and teardown.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandArgs, CommandId } from '../../src/commands/types';
import { EXTENSION_COMMANDS } from '../../src/commands/types';
import { listItemText, listViewText } from '../../src/describe/phrases';
import { MODE_IDS, createMode } from '../../src/modes';
import { createListMode } from '../../src/modes/list';
import { sanitizeSettings, settingsFromQuery } from '../../src/session/settings';
import { expectCleanTeardown, makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => {
  h?.dispose();
  vi.useRealTimers();
});

const run = (command: CommandId, args: CommandArgs = {}) => h.ctx.registry.run(command, args);
const lastResult = () => h.ctx.registry.log.at(-1)!.result;
const lastEntry = () => h.ctx.registry.log.at(-1)!;
const focus = () => h.ctx.session.focusFacts();
const reading = () => h.ctx.session.layer.order.sequences.reading;
const items = () => h.list.content!.groups.flatMap((g) => g.items);

describe('list mode', () => {
  it('is a registered mode with its own commands', () => {
    expect(MODE_IDS).toContain('list');
    const mode = createMode('list')!;
    expect(mode.label).toBe('List');
    for (const command of [
      'list.nextGroup',
      'list.prevGroup',
      'list.first',
      'list.last',
      'list.view',
    ]) {
      expect(EXTENSION_COMMANDS).toContain(command);
      expect(mode.commands).toContain(command);
    }
  });

  it('shows every feature once, in the layer order, with headers by city', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    const content = h.list.content!;
    expect(content.title).toBe('Libraries, in reading order');
    expect(items().map((i) => i.id)).toEqual(reading().order);
    // Headers by city, in the order the list reaches them. Numbers run on across the groups.
    expect(content.groups[0]).toMatchObject({ header: 'Daly City', start: 1 });
    expect(content.groups[0]!.items.map((i) => i.text)).toEqual([
      'Westlake Branch Library',
      'John Daly Branch Library, 1.3 miles east of the previous',
      'Bayshore Library, 2.4 miles east of the previous',
    ]);
    expect(content.groups[1]).toMatchObject({ header: 'Brisbane', start: 4 });
    let n = 1;
    for (const group of content.groups) {
      expect(group.start).toBe(n);
      expect(group.items.length).toBeGreaterThan(0);
      n += group.items.length;
    }
    // The list keeps the layer's order, so a city can come up again; it then says so.
    const headers = content.groups.map((g) => g.header!);
    expect(new Set(headers).size).toBe(headers.length);
    expect(headers.filter((x) => x.endsWith(', continued')).length).toBeGreaterThan(0);
    // The mode starts on the first item, marked in the list and on the map.
    expect(focus()?.label).toBe('Westlake Branch Library');
    expect(h.list.current).toBe(reading().order[0]);
    expect(h.list.view).toBe('both');
    expect(h.surface.last('highlight')![0]).toMatchObject({ label: 'Westlake Branch Library' });
    expect(h.lastSaid()).toBe(
      'List. 34 libraries, with headers by city or district. Daly City, 3 libraries. ' +
        'Westlake Branch Library. 1 of 34.',
    );
    expect(h.panel.content).toMatchObject({
      kicker: 'Library 1 of 34',
      title: 'Westlake Branch Library',
    });
  });

  it('every item says how it lies from the item before it, from the build step', async () => {
    h = await makeHarness({ listGroups: 'none' });
    h.manager.enter(createListMode());
    expect(h.list.content!.groups).toHaveLength(1);
    expect(h.list.content!.groups[0]!.header).toBeNull();
    const order = reading().order;
    const lines = items();
    // With no header to carry it, the city is on the line.
    expect(lines[0]!.text).toBe('Westlake Branch Library, Daly City');
    order.forEach((id, i) => {
      if (i === 0) return;
      const hop = reading().next[String(order[i - 1])]!;
      const feature = h.ctx.session.facts(id);
      expect(lines[i]!.text).toBe(listItemText(feature.label, feature.context!.city!.name, hop));
    });
    const belmont = lines.find((l) => l.text.startsWith('Belmont Library'))!;
    expect(belmont.text).toMatch(
      /^Belmont Library, Belmont, \d+(\.\d)? miles? \w+ of the previous$/,
    );
  });

  it('listItemText only phrases what it is given', () => {
    expect(listItemText('A', 'Belmont', { distanceM: 1931, bearingDeg: 180 })).toBe(
      'A, Belmont, 1.2 miles south of the previous',
    );
    expect(listItemText('A', null, { distanceM: 100, bearingDeg: 45 })).toBe(
      'A, 350 feet northeast of the previous',
    );
    expect(listItemText('A', 'Belmont', null)).toBe('A, Belmont');
    expect(listItemText('A', null, { distanceM: 0, bearingDeg: 0 })).toBe(
      'A, at the same spot as the previous',
    );
    expect(listViewText('map', 'A')).toBe('Map only. The list is hidden. Still on A.');
    expect(listViewText('both', null)).toBe('List and map.');
  });

  it('keyboard: arrows step, a new header is said, and the end of the list wraps', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    h.press('ArrowDown');
    expect(lastEntry()).toMatchObject({ command: 'focus.next', result: { kind: 'moved' } });
    expect(h.lastSaid()).toBe('John Daly Branch Library, 1.3 miles east of the previous. 2 of 34.');
    expect(h.list.current).toBe(reading().order[1]);
    h.press('ArrowRight');
    h.press('ArrowDown');
    // Into the next group: its header and its size come first.
    expect(h.lastSaid()).toMatch(
      /^Brisbane, 1 library\. Brisbane Library, .+ of the previous\. 4 of 34\.$/,
    );
    h.press('ArrowUp');
    expect(h.lastSaid()).toMatch(/^Daly City, 3 libraries\. Bayshore Library, /);
    h.press('ArrowLeft');
    h.press('ArrowUp');
    h.press('ArrowUp');
    expect(lastResult()).toMatchObject({ kind: 'moved', wrapped: true });
    expect(h.lastSaid()).toMatch(/^Start of the list\. Back to the end\. .+ 34 of 34\.$/);
    h.press('ArrowDown');
    expect(h.lastSaid()).toBe(
      'End of the list. Back to the start. Daly City, 3 libraries. Westlake Branch Library. 1 of 34.',
    );
    // Enter describes the item; the view follows the item's cell on the map.
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'described', level: 'standard' });
    expect(h.surface.last('fit')).toBeDefined();
  });

  it('Page Down and Page Up jump from header to header; Home and End go to the ends', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    const groups = h.list.content!.groups;
    h.press('PageDown');
    expect(lastEntry()).toMatchObject({
      command: 'list.nextGroup',
      result: { kind: 'moved', via: 'jump' },
    });
    expect(focus()?.id).toBe(groups[1]!.items[0]!.id);
    expect(h.lastSaid()).toMatch(/^Brisbane, 1 library\. Brisbane Library, .+\. 4 of 34\.$/);
    h.press('PageDown');
    expect(focus()?.id).toBe(groups[2]!.items[0]!.id);
    h.press('PageUp');
    expect(focus()?.id).toBe(groups[1]!.items[0]!.id);
    // From the middle of a group, Page Up goes to that group's own first item.
    const big = groups.findIndex((g, i) => i > 0 && g.items.length >= 2);
    h.ctx.registry.run('focus.jumpTo', { id: groups[big]!.items[1]!.id });
    h.press('PageUp');
    expect(focus()?.id).toBe(groups[big]!.items[0]!.id);
    h.press('PageUp');
    expect(focus()?.id).toBe(groups[big - 1]!.items[0]!.id);
    h.press('End');
    expect(focus()?.id).toBe(reading().order.at(-1));
    expect(h.lastSaid()).toMatch(/34 of 34\.$/);
    h.press('PageDown');
    expect(lastResult()).toMatchObject({
      kind: 'moved',
      wrapped: true,
      to: { id: reading().order[0] },
    });
    h.press('PageUp');
    expect(lastResult()).toMatchObject({ kind: 'moved', wrapped: true });
    expect(focus()?.id).toBe(groups.at(-1)!.items[0]!.id);
    h.press('Home');
    expect(focus()?.id).toBe(reading().order[0]);
    // With no headers there is nothing to jump between, and it says so.
    h.ctx.settings.set({ listGroups: 'none' });
    h.press('PageDown');
    expect(lastResult()).toMatchObject({ kind: 'blocked', reason: 'no-groups' });
    expect(h.lastSaid()).toBe('This list has no headers to jump between.');
  });

  it('the order setting reorders the list and keeps the place; headers can be cells', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    for (let i = 0; i < 7; i++) h.press('ArrowDown');
    const at = focus()!.id;
    h.ctx.settings.set({ order: 'snake' });
    const snake = h.ctx.session.layer.order.sequences.snake;
    expect(h.list.content!.title).toBe('Libraries, in snake order');
    expect(items().map((i) => i.id)).toEqual(snake.order);
    expect(focus()?.id).toBe(at);
    expect(h.list.current).toBe(at);
    h.ctx.settings.set({ order: 'hilbert', listGroups: 'cell' });
    const hilbert = h.ctx.session.layer.order.sequences.hilbert;
    expect(h.list.content!.title).toBe('Libraries, in hilbert curve order');
    expect(h.list.content!.groups.map((g) => g.id)).toEqual(hilbert.cells);
    expect(h.list.content!.groups[0]!.header).toMatch(/^Cell 1 of 10: /);
    // Under cell headers the city is on each line again.
    expect(items().every((i) => i.text.split(', ').length >= 2)).toBe(true);
    h.press('ArrowDown');
    expect(focus()?.id).toBe(hilbert.order[hilbert.order.indexOf(at) + 1]);
  });

  it('a layer with no city or district falls back to cell headers', async () => {
    h = await makeHarness({}, { scenario: 'nested' });
    h.manager.enter(createListMode());
    expect(h.list.content!.groups[0]!.header).toMatch(/^Cell 1 of \d+/);
    expect(h.lastSaid()).toMatch(/^List\. 173 census tracts, with headers by cell\. Cell 1 of \d+/);
  });

  it('V switches between list and map, list only and map only, and keeps the focus', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    h.press('ArrowDown');
    const at = focus()!.id;
    h.press('v');
    expect(lastResult()).toMatchObject({ kind: 'listView', view: 'list', focus: { id: at } });
    expect(h.ctx.settings.get().listView).toBe('list');
    expect(h.list.view).toBe('list');
    expect(h.lastSaid()).toBe('List only. The map is hidden. Still on John Daly Branch Library.');
    h.press('v');
    expect(h.list.view).toBe('map');
    expect(h.lastSaid()).toBe('Map only. The list is hidden. Still on John Daly Branch Library.');
    // In every view the same keys move the same focus, and the map mark follows.
    h.press('ArrowDown');
    expect(h.surface.last('highlight')![0]).toMatchObject({ id: focus()!.id });
    expect(h.list.current).toBe(focus()!.id);
    h.press('ArrowUp');
    h.press('v');
    expect(h.list.view).toBe('both');
    expect(focus()?.id).toBe(at);
    // The view is a setting: it is in the menu, in profiles and in the URL.
    h.ctx.settings.set({ listView: 'map' });
    expect(h.list.view).toBe('map');
    expect(settingsFromQuery(new URLSearchParams('view=list&headers=cell'))).toEqual({
      listView: 'list',
      listGroups: 'cell',
    });
    expect(sanitizeSettings({ listView: 'x', listGroups: 'y' })).toMatchObject({
      listView: 'both',
      listGroups: 'zone',
    });
  });

  it('a mode that starts in another view says which', async () => {
    h = await makeHarness({ listView: 'list' }, { start: 6 });
    h.manager.enter(createListMode());
    expect(h.list.view).toBe('list');
    expect(focus()?.label).toBe('Belmont Library');
    expect(h.lastSaid()).toMatch(
      /^List\. 34 libraries, with headers by city or district\. List only\. Belmont, 1 library\. Belmont Library, .+ of the previous\. 23 of 34\.$/,
    );
  });

  it('a click on a line goes to that item, as a counted input', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    h.ctx.registry.run('focus.jumpTo', { id: 6 }, { profile: 'keyboard', input: 'pointer' });
    expect(focus()?.label).toBe('Belmont Library');
    expect(h.list.current).toBe(6);
    expect(h.lastSaid()).toMatch(/^Belmont, 1 library\. Belmont Library, .+ of the previous\.$/);
    expect(h.ctx.registry.inputCount()).toBe(1);
    // B goes back to where the focus was.
    h.press('b');
    expect(focus()?.label).toBe('Westlake Branch Library');
  });

  it('two switches: one steps, the other opens the menu, which has the header jumps', async () => {
    h = await makeHarness({ profile: 'switch2' });
    h.manager.enter(createListMode());
    h.press(' ');
    expect(lastEntry()).toMatchObject({ command: 'focus.next', source: { input: 'switch1' } });
    h.press('Enter');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    expect(
      h.ctx.menu
        .facts()
        .items.slice(0, 4)
        .map((i) => i.label),
    ).toEqual(['Next header', 'Previous header', 'First item', 'Change what is shown']);
    expect(h.lastSaid()).toBe('Command menu. Next header. 1 of 15.');
    h.press('Enter');
    expect(lastEntry()).toMatchObject({
      command: 'menu.select',
      result: { command: 'list.nextGroup' },
    });
    expect(focus()?.label).toBe('Brisbane Library');
    expect(h.ctx.menu.isOpen).toBe(false);
    // Other keys do nothing with switches.
    h.press('PageDown');
    h.press('v');
    expect(h.ctx.registry.inputCount()).toBe(3);
    // The menu shows the view, and changes it.
    run('menu.open');
    expect(h.ctx.menu.facts().items[3]).toMatchObject({ value: 'List and map' });
    run('menu.select', { itemId: 'list-view' });
    expect(h.list.view).toBe('list');
  });

  it('one switch: the scan steps through the items; the switch stops on one', async () => {
    h = await makeHarness({ profile: 'switch1', scanMs: 800, verbosity: 'brief' });
    vi.useFakeTimers();
    h.manager.enter(createListMode());
    expect(h.lastSaid()).toBe('Westlake Branch Library');
    vi.advanceTimersByTime(1600);
    expect(h.lastSaid()).toBe('John Daly Branch Library');
    vi.advanceTimersByTime(800);
    expect(focus()?.label).toBe('Bayshore Library');
    h.press(' ');
    expect(lastResult()).toMatchObject({ kind: 'menu', action: 'opened' });
    // While the menu is open the scan is in the menu, and the item keeps the focus.
    vi.advanceTimersByTime(800);
    expect(lastEntry()).toMatchObject({ command: 'menu.next', source: { auto: true } });
    expect(focus()?.label).toBe('Bayshore Library');
    expect(h.ctx.registry.inputCount()).toBe(1);
    h.manager.exit();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('changing layer rebuilds the list and starts at its first item', async () => {
    h = await makeHarness();
    h.manager.enter(createListMode());
    run('layer.select', { layerId: 'cities' });
    expect(h.list.content!.title).toBe('Cities and communities, in reading order');
    expect(items()).toHaveLength(55);
    // Cities have no city above them, so the headers are their districts.
    expect(h.list.content!.groups[0]!.header).toMatch(/^District \d$/);
    expect(h.list.current).toBe(h.ctx.session.sequence().order[0]);
    expect(h.lastSaid()).toMatch(
      /^City Boundaries SMC\. 55 cities and communities\. District \d, \d+ /,
    );
  });

  it('the help lists the keys of each profile', async () => {
    const mode = createListMode();
    expect(mode.help('keyboard')).toContain('Page Down: First item under the next header.');
    expect(mode.help('keyboard')).toContain('V: Change what is shown');
    expect(mode.help('switch2')).toContain('Switch 2 (Enter): Open the command menu for the item');
    expect(mode.help('switch1')).toContain('Auto-scan: Next item.');
  });

  it('removes everything on exit: listeners, commands, the list and the view', async () => {
    await expectCleanTeardown(createListMode);
    h = await makeHarness({ profile: 'switch1', listView: 'list' });
    vi.useFakeTimers();
    h.manager.enter(createListMode());
    expect(h.list.content).not.toBeNull();
    h.manager.exit();
    expect(h.list).toEqual({ content: null, current: null, view: null });
    expect(vi.getTimerCount()).toBe(0);
    // A setting changed after exit does not reach the list any more.
    h.ctx.settings.set({ listView: 'map', order: 'snake' });
    expect(h.list).toEqual({ content: null, current: null, view: null });
  });
});
