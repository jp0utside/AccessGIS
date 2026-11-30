// Shared test helpers: load the real starter scenario from public/data and build a mode context.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, vi } from 'vitest';
import { Announcer } from '../../src/a11y/announcer';
import { registerCoreCommands } from '../../src/commands/core';
import { CommandRegistry } from '../../src/commands/registry';
import { loadScenario, openScenario, type ReadJSON } from '../../src/data/load';
import type { ScenarioData } from '../../src/data/types';
import { setUpFilterMenu } from '../../src/filter/filter-menu';
import { FindController } from '../../src/find/find';
import { layerDef } from '../../src/data/catalog';
import { RecordingSurface } from '../../src/map/surface';
import { MenuController } from '../../src/menu/menu';
import { ModeManager } from '../../src/modes/manager';
import type { ListContent, Mode, ModeContext, PanelContent } from '../../src/modes/types';
import { Session } from '../../src/session/session';
import { SettingsStore, type Settings } from '../../src/session/settings';

import { DATA_DIR, readDecoration } from '../support/data';

export { DATA_DIR, readDecoration };

export const readFromDisk: ReadJSON = async (relativePath) =>
  JSON.parse(await readFile(path.join(DATA_DIR, relativePath), 'utf8'));

let cached: Promise<ScenarioData> | null = null;
export function loadStarter(): Promise<ScenarioData> {
  cached ??= loadScenario('starter', readFromDisk);
  return cached;
}

export interface Harness {
  ctx: ModeContext;
  surface: RecordingSurface;
  /** What the details panel was last asked to show. */
  panel: { content: PanelContent | null };
  /** What the list beside the map was last asked to show (the list mode). */
  list: { content: ListContent | null; current: number | null; view: string | null };
  manager: ModeManager;
  /** Find by name, as the stage sets it up: the Slash key (`find.open`) "moves to the field". */
  find: FindController;
  host: HTMLElement;
  left: Mode[];
  /** Press a key on the host, as the current input profile would see it. */
  press(key: string, init?: KeyboardEventInit): KeyboardEvent;
  /** Let a key go. */
  release(key: string): void;
  lastSaid(): string;
  said(): string[];
  dispose(): void;
}

export interface HarnessOptions {
  /**
   * Open the scenario the way a page does: only its manifest, with every other file loaded
   * when it is needed (docs/DESIGN.md section 13.2). Without this the whole scenario is
   * loaded first, so that every command runs at once.
   */
  lazy?: boolean;
  /** How files are read, for a lazy harness: to count them, slow them down or fail them. */
  read?: ReadJSON;
  /** The scenario to load. The starter scenario by default. */
  scenario?: string;
  /** The layer the focus moves through at the start. */
  layer?: string;
  /** Start the mode at this feature (ModeContext.start). */
  start?: number;
}

const scenarios = new Map<string, Promise<ScenarioData>>();
export function loadTestScenario(id: string): Promise<ScenarioData> {
  if (id === 'starter') return loadStarter();
  let loading = scenarios.get(id);
  if (!loading) scenarios.set(id, (loading = loadScenario(id, readFromDisk)));
  return loading;
}

export async function makeHarness(
  settings: Partial<Settings> = {},
  options: HarnessOptions = {},
): Promise<Harness> {
  const scenario = options.lazy
    ? await openScenario(options.scenario ?? 'starter', options.read ?? readFromDisk)
    : await loadTestScenario(options.scenario ?? 'starter');
  const host = document.createElement('div');
  document.body.append(host);
  const registry = new CommandRegistry();
  const session = new Session(scenario);
  if (options.layer) session.setLayer(options.layer);
  const announcer = new Announcer();
  const surface = new RecordingSurface();
  const removeCore = registerCoreCommands(registry, session);
  const panel: Harness['panel'] = { content: null };
  const list: Harness['list'] = { content: null, current: null, view: null };
  const store = new SettingsStore(settings);
  const menu = new MenuController({ session, settings: store, registry, embedded: false });
  const ctx: ModeContext = {
    session,
    registry,
    announcer,
    surface,
    menu,
    panel: { show: (content) => void (panel.content = content) },
    list: {
      show: (content) => void (list.content = content),
      setCurrent: (id) => void (list.current = id),
      setView: (view) => void (list.view = view),
    },
    settings: store,
    host,
    embedded: false,
    start: options.start ?? null,
  };
  const left: Mode[] = [];
  const manager = new ModeManager(ctx, { onLeave: (m) => left.push(m) });
  setUpFilterMenu(menu, session);
  const find = new FindController({ session, registry, profile: () => store.get().profile });
  const removeFind = registry.register('find.open', () => {
    find.reset();
    return {
      kind: 'find',
      command: 'find.open',
      noun: layerDef(session.layerId).noun,
      count: find.searchable,
    };
  });
  return {
    ctx,
    find,
    surface,
    panel,
    list,
    manager,
    host,
    left,
    press(key, init = {}) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      host.dispatchEvent(event);
      return event;
    },
    release(key) {
      host.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
    },
    lastSaid: () => announcer.history[announcer.history.length - 1]?.text ?? '',
    said: () => announcer.history.map((a) => a.text),
    dispose() {
      manager.exit();
      removeCore();
      removeFind();
      announcer.destroy();
      host.remove();
    },
  };
}

/**
 * The teardown check every mode must pass (AGENTS.md, architecture rule 2):
 * after exit no listeners, live regions or focus traps remain.
 */
export async function expectCleanTeardown(make: () => Mode): Promise<void> {
  const h = await makeHarness();
  const targets: [string, EventTarget][] = [
    ['host', h.host],
    ['document', document],
    ['window', window],
    ['body', document.body],
  ];
  const added: string[] = [];
  const removed: string[] = [];
  const spies = targets.flatMap(([name, target]) => [
    vi.spyOn(target, 'addEventListener').mockImplementation(function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      added.push(name + ':' + type);
      EventTarget.prototype.addEventListener.call(this, type, listener, options);
    }),
    vi.spyOn(target, 'removeEventListener').mockImplementation(function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      removed.push(name + ':' + type);
      EventTarget.prototype.removeEventListener.call(this, type, listener, options);
    }),
  ]);

  const liveBefore = document.querySelectorAll('[aria-live]').length;
  const attrsBefore = h.host.getAttributeNames().sort().join(',');
  const handlersBefore = h.ctx.registry.registered().sort().join(',');
  const listenersBefore = h.ctx.registry.listenerCount();
  const nodesBefore = document.body.querySelectorAll('*').length;

  const mode = make();
  h.manager.enter(mode);
  expect(added.length, 'the mode attaches at least its key listener').toBeGreaterThan(0);
  expect(h.host.getAttribute('role')).toBe('application');
  // Use the mode a little so lazily created things exist before exit.
  h.press('ArrowRight');
  h.press('Enter');
  h.press('h');
  // Leave with the command menu open on a sub page.
  h.press('m');
  h.ctx.registry.run('menu.select', { itemId: 'settings' });
  expect(h.ctx.menu.isOpen).toBe(true);
  h.manager.exit();

  // Listeners: everything added was removed.
  expect(removed.sort()).toEqual(added.sort());
  // Commands and result listeners are back to the core set.
  expect(h.ctx.registry.registered().sort().join(',')).toBe(handlersBefore);
  expect(h.ctx.registry.listenerCount()).toBe(listenersBefore);
  // Live regions: only the announcer's, and they are empty.
  expect(document.querySelectorAll('[aria-live]').length).toBe(liveBefore);
  for (const el of h.ctx.announcer.elements) expect(el.textContent).toBe('');
  // The details panel is empty again, and the command menu is closed.
  expect(h.panel.content).toBeNull();
  // The list beside the map is empty, and the page shows the map as usual.
  expect(h.list).toEqual({ content: null, current: null, view: null });
  expect(h.ctx.menu.isOpen).toBe(false);
  // The host is as it was, and nothing was left in the page.
  expect(h.host.getAttributeNames().sort().join(',')).toBe(attrsBefore);
  expect(document.body.querySelectorAll('*').length).toBe(nodesBefore);
  // No focus trap: Tab and other keys are not captured, and no command runs.
  const logBefore = h.ctx.registry.log.length;
  expect(h.press('Tab').defaultPrevented).toBe(false);
  expect(h.press('ArrowRight').defaultPrevented).toBe(false);
  expect(h.press('Escape').defaultPrevented).toBe(false);
  expect(h.ctx.registry.log.length).toBe(logBefore);
  // The session is not left scoped to a cell or a result list.
  expect(h.ctx.session.scope).toBeNull();

  spies.forEach((s) => s.mockRestore());
  h.dispose();
}
