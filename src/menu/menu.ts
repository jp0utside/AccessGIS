// The command menu (docs/DESIGN.md section 2): one list of commands that every input profile
// can reach, including one switch. It holds state only: which page is open and where the cursor
// is. Commands (menu.open, menu.next, menu.select and so on) drive it, and the pages draw it
// from its facts. Settings and profiles are pages of the same menu, so they too work with
// every input profile.

import type { CommandRegistry } from '../commands/registry';
import type {
  CommandArgs,
  CommandId,
  CommandResult,
  MenuFacts,
  MenuItemFacts,
} from '../commands/types';
import { layerDef } from '../data/catalog';
import type { Need } from '../data/store';
import { ORDER_KINDS } from '../data/types';
import { capitalize, filterPhrase, secondsText } from '../describe/phrases';
import { PROFILES } from '../input/profiles';
import { timingIsOn } from '../input/timing';
import type { Session } from '../session/session';
import {
  LIST_GROUPS,
  LIST_GROUP_LABELS,
  LIST_VIEWS,
  LIST_VIEW_LABELS,
  ORDER_LABELS,
  PATTERN_COMMANDS,
  PATTERN_COMMAND_LABELS,
  PATTERN_INPUTS,
  PATTERN_INPUT_LABELS,
  VERBOSITIES,
  type Settings,
  type SettingsStore,
} from '../session/settings';

export type MenuAct =
  /** Close the menu and run a command. Its result is the result of menu.select. */
  | { type: 'command'; command: CommandId; args?: CommandArgs }
  | { type: 'page'; page: string }
  | { type: 'back' }
  | { type: 'close' }
  /**
   * Change something and stay on the page. The item's new value is read afterwards, then
   * `after`, when the change has a consequence the person should hear.
   */
  | { type: 'set'; apply(): void; after?(): string }
  /** Stay on the page and say something. */
  | { type: 'note'; text(): string }
  | { type: 'pin'; target: string };

export interface MenuItemDef {
  id: string;
  label: string;
  value?: string;
  /** True for the commands of the main page, which can be pinned to the top. */
  pinnable?: boolean;
  act: MenuAct;
}

/** A page of the menu that another part of the app adds (for example the profiles page). */
export interface MenuPage {
  title: string;
  items(): MenuItemDef[];
  /** The current value, when the page is listed as a row of another page. */
  value?(): string;
  /**
   * (M4) Data the page lists, which is loaded before the page opens (docs/DESIGN.md section
   * 13.2). The filter pages list values from filters.json.
   */
  needs?(): Need[];
}

export interface MenuDeps {
  session: Session;
  settings: SettingsStore;
  registry: CommandRegistry;
  /** True on an example page: "leave" then means leaving the map, not the stage. */
  embedded: boolean;
}

/** What the running mode adds to the menu. */
export interface ModeMenuHooks {
  /** Commands of the mode, shown first on the main page. */
  items?(): MenuItemDef[];
  /** True when the running mode exposes a command. The menu only offers those. */
  exposes?(command: CommandId): boolean;
  /** One-switch scan state, or null when the scan is not in use. */
  scanState?(): 'running' | 'paused' | null;
}

const SCAN_MS = [500, 750, 1000, 1500, 2000, 3000, 4000, 6000];
const JUMP_SHARES = [0.1, 0.25, 0.5, 0.75, 1];
const SHORT_MS = [0, 100, 200, 300, 500, 750, 1000];
const ARROW_GROUP_OVER = [0, 1, 4, 6, 8, 12, 16];

/** "Never", "Always" or "Over 8 arrows": when the arrow picker scans in two steps. */
export function arrowGroupLabel(over: number): string {
  if (over <= 0) return 'Never';
  if (over === 1) return 'Always';
  return 'Over ' + over + ' arrows';
}
const LONG_HOLD_MS = [0, 600, 800, 1000, 1500, 2000];
const MULTI_COUNTS = [0, 2, 3, 4, 5];
const MULTI_WINDOWS = [500, 1000, 1500, 2000, 3000];

/** The option after the current one. A value that is not on the list moves to the next higher. */
export function nextOption<T>(options: readonly T[], current: T): T {
  const at = options.indexOf(current);
  if (at !== -1) return options[(at + 1) % options.length]!;
  if (typeof current === 'number') {
    const higher = options.find((o) => (o as number) > current);
    if (higher !== undefined) return higher;
  }
  return options[0]!;
}

const offOr = (ms: number): string => (ms === 0 ? 'Off' : secondsText(ms));

const BUILT_IN_PAGES = ['main', 'layers', 'around', 'children', 'settings', 'timing', 'pins'];

const BACK: MenuItemDef = { id: 'back', label: 'Back', act: { type: 'back' } };

export class MenuController {
  private isOpenNow = false;
  private page = 'main';
  private index = 0;
  private readonly trail: { page: string; index: number }[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly extraPages = new Map<string, MenuPage>();
  /** Pages that are made when they are asked for: one per list of filter values, say. */
  private readonly pageMakers: ((id: string) => MenuPage | null)[] = [];
  private hooks: ModeMenuHooks = {};
  private sessionItems: () => MenuItemDef[] = () => [];

  constructor(private readonly deps: MenuDeps) {}

  get isOpen(): boolean {
    return this.isOpenNow;
  }

  /** Called by the running mode on enter, and with nothing on exit. */
  setModeHooks(hooks: ModeMenuHooks | null): void {
    this.hooks = hooks ?? {};
    if (!hooks) this.reset();
    this.changed();
  }

  /**
   * Items the page adds to the main page for as long as they apply, after Help: for example
   * "Give up the task" while a benchmark task is running.
   */
  setSessionItems(items: (() => MenuItemDef[]) | null): void {
    this.sessionItems = items ?? (() => []);
    this.changed();
  }

  /** Add a page, and optionally a main-page item that opens it. */
  addPage(id: string, page: MenuPage): void {
    this.extraPages.set(id, page);
  }

  /** Add a family of pages, made from the page's id when it is opened. */
  addPages(make: (id: string) => MenuPage | null): void {
    this.pageMakers.push(make);
  }

  private pageOf(id: string): MenuPage | null {
    const fixed = this.extraPages.get(id);
    if (fixed) return fixed;
    for (const make of this.pageMakers) {
      const page = make(id);
      if (page) return page;
    }
    return null;
  }

  /** What the page a row opens will list, so that it can be loaded before the row is chosen. */
  pageNeedsOf(itemId?: string): Need[] {
    if (itemId === undefined && !this.isOpenNow) return [];
    const act = this.find(itemId)?.act;
    return act?.type === 'page' ? (this.pageOf(act.page)?.needs?.() ?? []) : [];
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Tell the views to draw again (a setting shown in the menu changed elsewhere). */
  changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Close the menu without a command (the mode is leaving). */
  reset(): void {
    this.isOpenNow = false;
    this.page = 'main';
    this.index = 0;
    this.trail.length = 0;
  }

  /**
   * What Escape does while the menu is open. Escape closes one thing at a time: a page that
   * was opened from another page goes back to it, and the first page closes the menu. Null
   * when the menu is closed, which is when Escape leaves the map.
   */
  escapeStep(): { command: CommandId; args: CommandArgs } | null {
    if (!this.isOpenNow) return null;
    return this.trail.length > 0
      ? { command: 'menu.select', args: { itemId: BACK.id } }
      : { command: 'menu.close', args: {} };
  }

  // -------------------------------------------------------------------------
  // Pages
  // -------------------------------------------------------------------------

  private get pinned(): string[] {
    return this.deps.settings.get().pinned;
  }

  /** The commands of the main page, in their fixed order. The menu never reorders them. */
  private mainItems(): MenuItemDef[] {
    const { session, embedded } = this.deps;
    const command = (
      id: string,
      label: string,
      commandId: CommandId,
      args?: CommandArgs,
    ): MenuItemDef => ({
      id,
      label,
      pinnable: true,
      act: { type: 'command', command: commandId, args },
    });
    return [
      ...(this.hooks.items?.() ?? []).map((item) => ({ ...item, pinnable: true })),
      command('describe', 'Describe', 'info.describe', { level: 'full' }),
      command('where', 'Where am I', 'info.whereAmI'),
      {
        id: 'around',
        label: 'What is around',
        pinnable: true,
        act: { type: 'page', page: 'around' },
      },
      command('inside', 'Inside which zones', 'info.containedBy'),
      // Zone navigation, in the modes that expose it. Where a zone holds more than one kind of
      // thing, "Go inside" opens a page to choose which.
      ...(this.hooks.exposes?.('focus.parent')
        ? [command('up', 'Go up to the zone this is in', 'focus.parent')]
        : []),
      ...(this.hooks.exposes?.('focus.child')
        ? [
            this.childChoices().length > 1
              ? ({
                  id: 'into',
                  label: 'Go inside this zone',
                  pinnable: true,
                  act: { type: 'page', page: 'children' },
                } satisfies MenuItemDef)
              : command('into', 'Go inside this zone', 'focus.child'),
          ]
        : []),
      {
        id: 'layer',
        label: 'Change layer',
        value: layerDef(session.layerId).name,
        pinnable: true,
        act: { type: 'page', page: 'layers' },
      },
      // (M4) Narrow the layer. The row says the filter that is on, so it can be heard here.
      ...(this.extraPages.has('filter') && this.hooks.exposes?.('filter.set')
        ? [
            {
              id: 'filter',
              label: 'Filter',
              value: session.filter ? capitalize(filterPhrase(session.filter.facts)) : 'None',
              pinnable: true,
              act: { type: 'page', page: 'filter' },
            } satisfies MenuItemDef,
          ]
        : []),
      ...(this.hooks.exposes?.('find.open') && this.deps.registry.has('find.open')
        ? [command('find', 'Find by name', 'find.open')]
        : []),
      {
        id: 'settings',
        label: 'Settings',
        pinnable: true,
        act: { type: 'page', page: 'settings' },
      },
      ...(this.extraPages.has('profiles')
        ? [
            {
              id: 'profiles',
              label: 'Profiles',
              pinnable: true,
              act: { type: 'page', page: 'profiles' },
            } satisfies MenuItemDef,
          ]
        : []),
      command('help', 'Help', 'mode.help'),
      ...this.sessionItems().map((item) => ({ ...item, pinnable: true })),
      { id: 'close', label: 'Close the menu', act: { type: 'close' } },
      command('leave', embedded ? 'Leave the map' : 'Leave the stage', 'mode.exit'),
    ];
  }

  /** The child layers that have something inside the focused feature. */
  private childChoices(): { layerId: string; ids: number[] }[] {
    const { session } = this.deps;
    return session.focusId === null ? [] : session.childrenOf(session.focusId);
  }

  private settingsItems(): MenuItemDef[] {
    const { settings } = this.deps;
    const s = settings.get();
    const set = (patch: Partial<Settings>): MenuAct => ({
      type: 'set',
      apply: () => settings.set(patch),
    });
    const scan = this.hooks.scanState?.() ?? null;
    return [
      BACK,
      ...(scan
        ? [
            {
              id: 'scan-run',
              label: 'Auto-scan',
              value: scan === 'paused' ? 'Paused' : 'Running',
              act: {
                type: 'set',
                apply: () => void this.deps.registry.call('scan.toggle'),
              },
            } satisfies MenuItemDef,
          ]
        : []),
      {
        id: 'scan-speed',
        label: 'Time on each item',
        value: secondsText(s.scanMs),
        act: set({ scanMs: nextOption(SCAN_MS, s.scanMs) }),
      },
      {
        id: 'input',
        label: 'Input',
        value: PROFILES.find((p) => p.id === s.profile)!.label,
        act: set({
          profile: nextOption(
            PROFILES.map((p) => p.id),
            s.profile,
          ),
        }),
      },
      {
        id: 'verbosity',
        label: 'Speech',
        value: VERBOSITIES.find((v) => v.id === s.verbosity)!.label,
        act: set({
          verbosity: nextOption(
            VERBOSITIES.map((v) => v.id),
            s.verbosity,
          ),
        }),
      },
      {
        id: 'order',
        label: 'Order',
        value: ORDER_LABELS[s.order],
        act: set({ order: nextOption(ORDER_KINDS, s.order) }),
      },
      {
        id: 'motion',
        label: 'Map motion',
        value: s.motion ? 'On' : 'Off',
        act: set({ motion: !s.motion }),
      },
      {
        id: 'jump',
        label: 'Zoom out for moves longer than',
        value: Math.round(s.jumpShare * 100) + '% of the view',
        act: set({ jumpShare: nextOption(JUMP_SHARES, s.jumpShare) }),
      },
      {
        id: 'cursor',
        label: 'Cursor size',
        value: s.cursor === 'large' ? 'Large' : 'Standard',
        act: set({ cursor: s.cursor === 'large' ? 'standard' : 'large' }),
      },
      {
        id: 'arrow-groups',
        label: 'Arrows in two steps, by direction',
        value: arrowGroupLabel(s.arrowGroupOver),
        act: set({ arrowGroupOver: nextOption(ARROW_GROUP_OVER, s.arrowGroupOver) }),
      },
      {
        id: 'list-view',
        label: 'List mode shows',
        value: LIST_VIEW_LABELS[s.listView],
        act: set({ listView: nextOption(LIST_VIEWS, s.listView) }),
      },
      {
        id: 'list-groups',
        label: 'List headers',
        value: LIST_GROUP_LABELS[s.listGroups],
        act: set({ listGroups: nextOption(LIST_GROUPS, s.listGroups) }),
      },
      {
        id: 'screen',
        label: 'Screen',
        value: s.screenOff ? 'Off' : 'On',
        act: set({ screenOff: !s.screenOff }),
      },
      {
        id: 'timing',
        label: 'Press timing',
        value: timingIsOn(s) ? 'On' : 'Off',
        act: { type: 'page', page: 'timing' },
      },
      {
        id: 'pins',
        label: 'Pinned commands',
        value: String(s.pinned.length),
        act: { type: 'page', page: 'pins' },
      },
      // The basemap key is not a setting (it is in no profile and no link), but this is where
      // a visitor looks for it.
      ...(this.extraPages.has('basemap')
        ? [
            {
              id: 'basemap',
              label: 'Basemap key',
              value: this.extraPages.get('basemap')!.value?.(),
              act: { type: 'page', page: 'basemap' },
            } satisfies MenuItemDef,
          ]
        : []),
    ];
  }

  private timingItems(): MenuItemDef[] {
    const { settings } = this.deps;
    const s = settings.get();
    const set = (patch: Partial<Settings>, after?: () => string): MenuAct => ({
      type: 'set',
      apply: () => settings.set(patch),
      ...(after ? { after } : {}),
    });
    // A multi-press pattern holds presses back until its window closes: every press, or the
    // presses of the one input it is set on. Say so plainly.
    const delayNote = (): string => {
      const now = settings.get();
      if (now.multiCount < 2) return 'Presses act at once again.';
      const wait =
        ' now waits up to ' +
        secondsText(now.multiWindowMs) +
        ' before it acts, to see if more presses follow.';
      return now.multiInput === 'any'
        ? 'Each press' + wait
        : 'Each press of ' +
            PATTERN_INPUT_LABELS[now.multiInput].replace(' only', '') +
            wait +
            ' Every other input acts at once.';
    };
    return [
      BACK,
      {
        id: 'debounce',
        label: 'Ignore a press that follows within',
        value: offOr(s.debounceMs),
        act: set({ debounceMs: nextOption(SHORT_MS, s.debounceMs) }),
      },
      {
        id: 'hold',
        label: 'A press must last',
        value: offOr(s.holdMs),
        act: set({ holdMs: nextOption(SHORT_MS, s.holdMs) }),
      },
      {
        id: 'long-hold',
        label: 'Long hold',
        value: offOr(s.longHoldMs),
        act: set({ longHoldMs: nextOption(LONG_HOLD_MS, s.longHoldMs) }),
      },
      {
        id: 'long-hold-do',
        label: 'A long hold does',
        value: PATTERN_COMMAND_LABELS[s.longHoldCommand],
        act: set({ longHoldCommand: nextOption(PATTERN_COMMANDS, s.longHoldCommand) }),
      },
      {
        id: 'presses',
        label: 'Several presses',
        value: s.multiCount === 0 ? 'Off' : s.multiCount + ' presses',
        act: set({ multiCount: nextOption(MULTI_COUNTS, s.multiCount) }, delayNote),
      },
      {
        id: 'presses-within',
        label: 'Presses must come within',
        value: secondsText(s.multiWindowMs),
        act: set(
          { multiWindowMs: nextOption(MULTI_WINDOWS, s.multiWindowMs) },
          s.multiCount >= 2 ? delayNote : undefined,
        ),
      },
      {
        id: 'presses-on',
        label: 'Several presses count on',
        value: PATTERN_INPUT_LABELS[s.multiInput],
        act: set(
          { multiInput: nextOption(PATTERN_INPUTS, s.multiInput) },
          s.multiCount >= 2 ? delayNote : undefined,
        ),
      },
      {
        id: 'presses-delay',
        label: 'Delay this adds to each press',
        value:
          s.multiCount < 2
            ? 'None'
            : 'Up to ' +
              secondsText(s.multiWindowMs) +
              (s.multiInput === 'any'
                ? ''
                : ', on ' + PATTERN_INPUT_LABELS[s.multiInput].replace(' only', '') + ' only'),
        act: {
          type: 'note',
          text: () =>
            settings.get().multiCount >= 2
              ? delayNote()
              : 'Several presses are off, so presses act at once.',
        },
      },
      {
        id: 'presses-do',
        label: 'Several presses do',
        value: PATTERN_COMMAND_LABELS[s.multiCommand],
        act: set({ multiCommand: nextOption(PATTERN_COMMANDS, s.multiCommand) }),
      },
    ];
  }

  private itemsOf(page: string): { title: string; items: MenuItemDef[]; pinnedCount: number } {
    const { session } = this.deps;
    switch (page) {
      case 'layers':
        return {
          title: 'Change layer',
          pinnedCount: 0,
          items: [
            BACK,
            ...session.scenario.layerIds.map((layerId): MenuItemDef => ({
              id: 'layer:' + layerId,
              label: layerDef(layerId).name,
              value: layerId === session.layerId ? 'Current' : undefined,
              act: { type: 'command', command: 'layer.select', args: { layerId } },
            })),
          ],
        };
      case 'around':
        return {
          title: 'What is around',
          pinnedCount: 0,
          items: [
            BACK,
            // The layer the focus moves through comes first.
            ...[
              session.layerId,
              ...session.scenario.layerIds.filter((l) => l !== session.layerId),
            ].map((layerId): MenuItemDef => ({
              id: 'around:' + layerId,
              label: 'Nearby ' + layerDef(layerId).noun.many,
              act: { type: 'command', command: 'info.around', args: { layerId } },
            })),
          ],
        };
      case 'children':
        return {
          title: 'Go inside this zone',
          pinnedCount: 0,
          items: [
            BACK,
            ...this.childChoices().map((child): MenuItemDef => ({
              id: 'into:' + child.layerId,
              label: capitalize(layerDef(child.layerId).noun.many),
              value: String(child.ids.length),
              act: { type: 'command', command: 'focus.child', args: { layerId: child.layerId } },
            })),
          ],
        };
      case 'settings':
        return { title: 'Settings', pinnedCount: 0, items: this.settingsItems() };
      case 'timing':
        return { title: 'Press timing', pinnedCount: 0, items: this.timingItems() };
      case 'pins':
        return {
          title: 'Pinned commands',
          pinnedCount: 0,
          items: [
            BACK,
            ...this.mainItems()
              .filter((item) => item.pinnable)
              .map((item): MenuItemDef => ({
                id: 'pin:' + item.id,
                label: item.label,
                value: this.pinned.includes(item.id) ? 'Pinned' : 'Not pinned',
                act: { type: 'pin', target: item.id },
              })),
          ],
        };
      default: {
        const extra = this.pageOf(page);
        if (extra) return { title: extra.title, pinnedCount: 0, items: [BACK, ...extra.items()] };
        // The main page: pinned commands first, in the order they were pinned, then the rest
        // in their fixed order.
        const all = this.mainItems();
        const pinned = this.pinned
          .map((id) => all.find((item) => item.id === id && item.pinnable))
          .filter((item): item is MenuItemDef => item !== undefined);
        return {
          title: 'Command menu',
          pinnedCount: pinned.length,
          items: [...pinned, ...all.filter((item) => !pinned.includes(item))],
        };
      }
    }
  }

  private current(): { title: string; items: MenuItemDef[]; pinnedCount: number } {
    const view = this.itemsOf(this.page);
    if (this.index >= view.items.length) this.index = Math.max(0, view.items.length - 1);
    return view;
  }

  private static itemFacts(item: MenuItemDef, pinned = false): MenuItemFacts {
    return {
      id: item.id,
      label: item.label,
      ...(item.value !== undefined ? { value: item.value } : {}),
      ...(pinned ? { pinned: true } : {}),
    };
  }

  /** Everything a view or an announcement needs. A closed menu shows its main page. */
  facts(): MenuFacts {
    const view = this.current();
    return {
      open: this.isOpenNow,
      page: this.page,
      title: view.title,
      items: view.items.map((item, i) => MenuController.itemFacts(item, i < view.pinnedCount)),
      pinnedCount: view.pinnedCount,
      index: this.isOpenNow ? this.index : -1,
    };
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private result(
    command: CommandId,
    action: Extract<CommandResult, { kind: 'menu' }>['action'],
    extra: { item?: MenuItemFacts; note?: string } = {},
  ): CommandResult {
    this.changed();
    return { kind: 'menu', command, action, menu: this.facts(), ...extra };
  }

  private goTo(page: string): void {
    this.page = BUILT_IN_PAGES.includes(page) || this.pageOf(page) ? page : 'main';
    this.index = 0;
  }

  open(command: CommandId, page = 'main'): CommandResult {
    this.isOpenNow = true;
    this.trail.length = 0;
    this.goTo(page);
    return this.result(command, 'opened');
  }

  close(command: CommandId): CommandResult {
    if (!this.isOpenNow) return { kind: 'blocked', command, reason: 'menu-closed' };
    this.reset();
    return this.result(command, 'closed');
  }

  move(command: CommandId, delta: 1 | -1): CommandResult {
    if (!this.isOpenNow) return { kind: 'blocked', command, reason: 'menu-closed' };
    const count = this.current().items.length;
    this.index = (this.index + delta + count) % count;
    return this.result(command, 'item');
  }

  /** The item a command is about: the one named, or the one the cursor is on. */
  private find(itemId: string | undefined): MenuItemDef | null {
    const view = this.current();
    if (itemId === undefined) return this.isOpenNow ? (view.items[this.index] ?? null) : null;
    if (itemId.startsWith('#')) {
      // "#2" is the second pinned command. It works from any page.
      const main = this.itemsOf('main');
      const n = Number(itemId.slice(1));
      return n >= 1 && n <= main.pinnedCount ? main.items[n - 1]! : null;
    }
    return view.items.find((item) => item.id === itemId) ?? null;
  }

  /**
   * The command a row would run if it were chosen now, or null for a row that does something
   * else. Asked before `menu.select` runs, to load what that command reads.
   */
  commandOf(itemId?: string): { command: CommandId; args: CommandArgs } | null {
    if (itemId === undefined && !this.isOpenNow) return null;
    const act = this.find(itemId)?.act;
    return act?.type === 'command' ? { command: act.command, args: act.args ?? {} } : null;
  }

  select(command: CommandId, itemId?: string): CommandResult {
    if (itemId === undefined && !this.isOpenNow)
      return { kind: 'blocked', command, reason: 'menu-closed' };
    const item = this.find(itemId);
    if (!item) return { kind: 'blocked', command, reason: 'bad-arguments' };
    // The cursor goes to the chosen row (a row can be chosen by id, with a pointer or a digit).
    const at = this.current().items.findIndex((i) => i.id === item.id);
    if (at !== -1) this.index = at;
    const act = item.act;
    switch (act.type) {
      case 'command': {
        // The menu closes first, so the command runs in the mode as if it had been bound.
        this.reset();
        const inner = this.deps.registry.call(act.command, act.args ?? {});
        this.changed();
        return inner;
      }
      case 'page':
        this.trail.push({ page: this.page, index: this.index });
        this.isOpenNow = true;
        this.goTo(act.page);
        return this.result(command, 'page');
      case 'back': {
        const previous = this.trail.pop();
        this.page = previous?.page ?? 'main';
        this.index = previous?.index ?? 0;
        return this.result(command, 'page');
      }
      case 'close':
        return this.close(command);
      case 'set': {
        act.apply();
        const updated = this.current().items.find((i) => i.id === item.id) ?? item;
        const note = act.after?.();
        return this.result(command, 'changed', {
          item: MenuController.itemFacts(updated),
          ...(note ? { note } : {}),
        });
      }
      case 'note':
        return this.result(command, 'note', { note: act.text() });
      case 'pin':
        return this.togglePin(command, act.target);
    }
  }

  pin(command: CommandId, itemId?: string): CommandResult {
    const item = this.find(itemId);
    if (!item) {
      return { kind: 'blocked', command, reason: this.isOpenNow ? 'cannot-pin' : 'menu-closed' };
    }
    if (item.act.type === 'pin') return this.togglePin(command, item.act.target);
    if (!item.pinnable) return { kind: 'blocked', command, reason: 'cannot-pin' };
    return this.togglePin(command, item.id);
  }

  private togglePin(command: CommandId, target: string): CommandResult {
    const item = this.mainItems().find((i) => i.id === target && i.pinnable);
    if (!item) return { kind: 'blocked', command, reason: 'cannot-pin' };
    const onItem = this.current().items[this.index]?.id;
    const was = this.pinned.includes(target);
    this.deps.settings.set({
      pinned: was ? this.pinned.filter((id) => id !== target) : [...this.pinned, target],
    });
    // The cursor stays on the same item although its place in the list changed.
    const at = this.current().items.findIndex((i) => i.id === onItem);
    if (at !== -1) this.index = at;
    return this.result(command, was ? 'unpinned' : 'pinned', {
      item: MenuController.itemFacts(item),
    });
  }
}
