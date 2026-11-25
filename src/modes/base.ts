// Shared plumbing for modes: attaching bindings, wiring results to announcements and to the
// map, and undoing all of it. Each mode calls startMode() in enter() and the returned stop
// function in exit().

import type {
  CommandArgs,
  CommandHandler,
  CommandId,
  CommandResult,
  Fact,
  FeatureFacts,
  InputProfileId,
} from '../commands/types';
import {
  aroundText,
  blockedText,
  capitalize,
  containedByText,
  countNoun,
  describedText,
  filterStateText,
  filterText,
  layerChangedText,
  levelText,
  menuText,
  movedText,
  overviewText,
  scanText,
  viewText,
  whereText,
} from '../describe/phrases';
import { commandNeeds, type Kit, type NeedsContext } from '../data/needs';
import type { Need } from '../data/store';
import { EXIT_INPUT, SCAN_INPUT, findBinding, inputToken, type Binding } from '../input/profiles';
import { Scanner } from '../input/scanner';
import { PressInterpreter } from '../input/timing';
import { patternApplies, type Settings } from '../session/settings';
import type { Mode, ModeContext } from './types';

/** Keyboard bindings every mode shares. The stage is an application region and lists them. */
export function commonKeyboardBindings(options: {
  zoomKeys: boolean;
  /** Bind zone navigation: up to the zone a place is in, and into a zone. */
  zones?: boolean;
}): Binding[] {
  const k = (input: string, command: CommandId, keyLabel: string, does: string, args = {}) => ({
    profile: 'keyboard' as const,
    input,
    command,
    args,
    keyLabel,
    does,
  });
  const bindings: Binding[] = [
    k('h', 'mode.help', 'H', 'Help'),
    k('w', 'info.whereAmI', 'W', 'Where am I'),
    k('d', 'info.describe', 'D', 'Describe', { level: 'standard' }),
    k('Shift+d', 'info.describe', 'Shift + D', 'Describe in full', { level: 'full' }),
    k('o', 'info.overview', 'O', 'Overview of the layer'),
    k('l', 'layer.next', 'L', 'Next layer'),
    k('b', 'focus.back', 'B', 'Back to the previous place'),
    k('m', 'menu.open', 'M', 'Open the command menu'),
    k('s', 'mode.settings', 'S', 'Open the settings'),
    k('/', 'find.open', 'Slash', 'Find a place by name'),
  ];
  if (options.zones) {
    bindings.push(
      k('u', 'focus.parent', 'U', 'Up: to the zone this place is in'),
      k('i', 'focus.child', 'I', 'In: to the places inside this zone'),
    );
  }
  if (options.zoomKeys) {
    bindings.push(
      k('+', 'view.zoom', 'Plus', 'Zoom in', { dir: 'in' }),
      k('=', 'view.zoom', 'Plus', 'Zoom in', { dir: 'in' }),
      k('-', 'view.zoom', 'Minus', 'Zoom out', { dir: 'out' }),
      k('f', 'view.fitFocus', 'F', 'Center the map on the selected place'),
    );
  }
  return bindings;
}

/** The binding context while the command menu is open. Only menu bindings act then. */
export const MENU_CONTEXT = 'menu';

/**
 * How each input profile works the command menu once it is open. Every mode includes these, so
 * the menu behaves the same everywhere and shows up in each mode's key tables and help.
 */
export function menuBindings(): Binding[] {
  const k = (input: string, command: CommandId, keyLabel: string, does: string, args = {}) =>
    ({ profile: 'keyboard', input, when: MENU_CONTEXT, command, args, keyLabel, does }) as const;
  const NEXT = 'Down or Right arrow';
  const PREV = 'Up or Left arrow';
  return [
    k('ArrowDown', 'menu.next', NEXT, 'Next item'),
    k('ArrowRight', 'menu.next', NEXT, 'Next item'),
    k('ArrowUp', 'menu.prev', PREV, 'Previous item'),
    k('ArrowLeft', 'menu.prev', PREV, 'Previous item'),
    k('Enter', 'menu.select', 'Enter or Space', 'Choose the item'),
    k('Space', 'menu.select', 'Enter or Space', 'Choose the item'),
    k('p', 'menu.pin', 'P', 'Pin the item to the top, or take the pin off'),
    k('m', 'menu.close', 'M or Backspace', 'Close the menu'),
    k('Backspace', 'menu.close', 'M or Backspace', 'Close the menu'),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
      k(String(n), 'menu.select', '1 to 9', 'Choose the pinned item with that number', {
        itemId: '#' + n,
      }),
    ),
    {
      profile: 'switch2',
      input: 'switch1',
      when: MENU_CONTEXT,
      command: 'menu.next',
      keyLabel: 'Switch 1 (Space)',
      does: 'Next item',
    },
    {
      profile: 'switch2',
      input: 'switch2',
      when: MENU_CONTEXT,
      command: 'menu.select',
      keyLabel: 'Switch 2 (Enter)',
      does: 'Choose the item',
    },
    ...scanBindings(
      MENU_CONTEXT,
      { command: 'menu.next', does: 'Next item' },
      { command: 'menu.select', does: 'Choose the item' },
    ),
  ];
}

export const COMMON_COMMANDS: CommandId[] = [
  'mode.help',
  'mode.exit',
  'mode.settings',
  'menu.open',
  'menu.close',
  'menu.next',
  'menu.prev',
  'menu.select',
  'menu.pin',
  'info.around',
  'info.containedBy',
  'layer.select',
  'scan.toggle',
  'scan.speed',
  'info.whereAmI',
  'info.describe',
  'info.overview',
  'layer.next',
  'focus.back',
  // (M4) Narrow the layer, and find a place by its name (docs/DESIGN.md section 13.3).
  'filter.set',
  'filter.clear',
  'find.open',
];

/** "Filter: in Pacifica, 212 of 5,673 wells. " when a filter is on, for a mode's first words. */
export function filterNote(ctx: ModeContext): string {
  const filter = ctx.session.filterState();
  return filter ? filterStateText(filter) + ' ' : '';
}

/** Spoken help built from the bindings: "Right arrow: next cell. Enter: open the cell." */
export function helpFromBindings(
  bindings: readonly Binding[],
  profile: InputProfileId,
  context?: string,
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const b of bindings) {
    if (b.profile !== profile) continue;
    // Menu bindings are only read out in the menu, and only they are read out there.
    if ((b.when === MENU_CONTEXT) !== (context === MENU_CONTEXT)) continue;
    if (b.when !== undefined && context !== undefined && b.when !== context) continue;
    const text = b.keyLabel + ': ' + b.does + '.';
    if (seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  if (profile === 'switch1') parts.push('While scanning is paused, the switch starts it again.');
  parts.push(
    context === MENU_CONTEXT
      ? 'Escape: go back one page, or close the menu.'
      : 'Escape: leave the map.',
  );
  return parts.join(' ');
}

/** Announcement text for the results of core commands. Modes fall back to this. */
export function announceCore(result: CommandResult, ctx: ModeContext, mode: Mode): string | null {
  const { verbosity, profile } = ctx.settings.get();
  switch (result.kind) {
    case 'moved':
      return movedText(result, verbosity);
    case 'blocked':
      return blockedText(result);
    case 'described':
      return describedText(result);
    case 'where':
      return whereText(result);
    case 'overview':
      return overviewText(result);
    case 'layerChanged':
      return layerChangedText(result);
    case 'level':
      return levelText(result, verbosity);
    case 'view':
      return viewText(result);
    case 'help':
      return ctx.menu.isOpen
        ? helpFromBindings(mode.bindings, profile, MENU_CONTEXT)
        : mode.help(profile);
    case 'scan':
      return scanText(result);
    case 'around':
      return aroundText(result);
    case 'containedBy':
      return containedByText(result);
    case 'menu':
      return menuText(result, verbosity);
    case 'filter':
      // The filter, then where the focus is now.
      return (
        filterText(result) +
        (result.focus ? ' ' + movedText(jumpTo(result.focus, ctx), verbosity) : '')
      );
    case 'find':
      return (
        'Find by name. ' +
        capitalize(countNoun(result.count, result.noun)) +
        ' to search. Type a name, pick a result with the arrow keys, and press Enter.'
      );
    default:
      return null;
  }
}

/** A place as a move to it with no step: where the focus is, and its number in the order. */
export function jumpTo(
  to: FeatureFacts,
  ctx: ModeContext,
): Extract<CommandResult, { kind: 'moved' }> {
  const ids = ctx.session.orderIds();
  const at = ids.indexOf(to.id);
  return {
    kind: 'moved',
    command: 'focus.jumpTo',
    via: 'jump',
    from: null,
    to,
    ...(at === -1 ? {} : { position: { index: at + 1, total: ids.length } }),
  };
}

/** The two bindings of a one-switch mode: what the scan timer does and what the switch does. */
export function scanBindings(
  when: string | undefined,
  step: { command: CommandId; does: string; args?: CommandArgs },
  select: { command: CommandId; does: string; args?: CommandArgs },
): Binding[] {
  return [
    { profile: 'switch1', input: SCAN_INPUT, when, keyLabel: 'Auto-scan', ...step },
    { profile: 'switch1', input: 'switch1', when, keyLabel: 'Switch (Space or Enter)', ...select },
  ];
}

/** Show a feature in the details panel: its name, where it is, and any facts given. */
export function showFeature(
  ctx: ModeContext,
  feature: FeatureFacts,
  kicker: string,
  facts: Fact[] = [],
): void {
  const rows: Fact[] = [];
  if (feature.context?.city) rows.push({ label: 'City', value: feature.context.city.name });
  if (feature.context?.district) {
    rows.push({ label: 'District', value: feature.context.district.name });
  }
  ctx.panel.show({ kicker, title: feature.label, rows: [...rows, ...facts] });
}

type Level = Extract<CommandResult, { kind: 'level' }>;

/** The small heading of the details panel after a move up or down the hierarchy. */
export function levelKicker(result: Level): string {
  const { position, within } = result;
  return (
    capitalize(result.noun.one) +
    ' ' +
    position.index +
    ' of ' +
    position.total +
    (within ? ' in ' + within.label : '')
  );
}

/** Map feedback for the results of core commands. */
export function renderCore(result: CommandResult, ctx: ModeContext): void {
  const { surface } = ctx;
  switch (result.kind) {
    case 'moved':
      surface.candidate(null);
      surface.highlight(result.to);
      showFeature(
        ctx,
        result.to,
        result.position
          ? capitalize(result.to.noun) +
              ' ' +
              result.position.index +
              ' of ' +
              result.position.total
          : 'Selected ' + result.to.noun,
      );
      break;
    case 'layerChanged':
      ctx.panel.show(null);
      surface.clear();
      surface.setFocusLayer(result.layerId);
      surface.fit([ctx.session.layer.order.bbox]);
      break;
    case 'level':
      // Another layer of the hierarchy: draw it, and mark the place the focus went to.
      surface.clear();
      surface.setFocusLayer(result.layerId);
      surface.highlight(result.to);
      surface.fit([result.to.bbox], { from: result.from.point, to: result.to.point });
      showFeature(ctx, result.to, levelKicker(result));
      break;
    case 'filter':
      surface.candidate(null);
      surface.highlight(result.focus);
      if (result.focus) showFeature(ctx, result.focus, 'Selected ' + result.focus.noun);
      else ctx.panel.show(null);
      break;
    case 'view':
      if (result.action === 'zoom' && result.dir) surface.zoom(result.dir);
      else if (result.action === 'pan' && result.direction && result.stepM)
        surface.pan(result.direction, result.stepM);
      else if (result.action === 'fit' && result.target) surface.fit([result.target.bbox]);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Data on demand (docs/DESIGN.md section 13.2)
// ---------------------------------------------------------------------------

/**
 * What a mode must have loaded about a feature before it can show it as the focus: the
 * feature's own facts, its place in the zone hierarchy when the mode can move up and down
 * it (the command menu says what is inside), and whatever the mode adds.
 */
export function kitOf(mode: Mode, ctx: ModeContext): Kit {
  const zones = mode.commands.includes('focus.child') || mode.commands.includes('focus.parent');
  return (layerId, id) => {
    if (id === null || id === undefined) return [];
    const needs: Need[] = [
      { layer: layerId, kind: 'order' },
      { layer: layerId, kind: 'core', ids: [id] },
    ];
    if (zones) needs.push({ layer: layerId, kind: 'hierarchy', ids: [id] });
    return [...needs, ...(mode.focusNeeds?.(layerId, id, ctx) ?? [])];
  };
}

/** Everything a mode needs to say what a command reads. */
export function needsContext(mode: Mode, ctx: ModeContext): NeedsContext {
  return {
    session: ctx.session,
    kit: kitOf(mode, ctx),
    menuCommand: (itemId) => ctx.menu.commandOf(itemId),
    menuPageNeeds: (itemId) => ctx.menu.pageNeedsOf(itemId),
    modeNeeds: (command, args) => mode.needs?.(command, args, ctx) ?? [],
  };
}

/** What must have loaded before a mode is entered: its layer's order, and what it adds. */
export function enterNeeds(mode: Mode, ctx: ModeContext): Need[] {
  return [{ layer: ctx.session.layerId, kind: 'order' }, ...(mode.needs?.('enter', {}, ctx) ?? [])];
}

/** Commands whose data is loaded ahead of time, because they are the likely next steps. */
const STEPS: CommandId[] = ['focus.next', 'focus.prev'];

/** Said when a command has been waiting for its data this long. */
const LOADING_SAID_AFTER_MS = 800;

export interface StartOptions {
  /** Handlers for the mode's extension commands. Registered on start, removed on stop. */
  extensions?: Partial<Record<CommandId, CommandHandler>>;
  /** Map feedback for a result. Runs before the announcement. */
  render?(result: CommandResult): void;
  /** Called after a setting changed and the shared plumbing has taken it in. */
  onSettings?(settings: Settings, previous: Settings): void;
}

const HOST_ATTRIBUTES = ['role', 'aria-label', 'aria-roledescription', 'tabindex'] as const;

/**
 * Attach a mode to its host: key bindings, extension commands, result handling and the
 * application role. Returns a function that removes every one of them.
 */
export function startMode(mode: Mode, ctx: ModeContext, options: StartOptions = {}): () => void {
  const { host, registry, announcer, settings, menu } = ctx;
  const undo: (() => void)[] = [];

  /**
   * The binding for an input now. While the command menu is open only the menu bindings act;
   * otherwise only the mode's own.
   */
  const bindingFor = (profile: InputProfileId, token: string): Binding | null => {
    const inMenu = menu.isOpen;
    return findBinding(
      mode.bindings.filter((b) => (b.when === MENU_CONTEXT) === inMenu),
      profile,
      token,
      inMenu ? MENU_CONTEXT : mode.context?.(),
    );
  };

  for (const b of mode.bindings) {
    if (!mode.commands.includes(b.command)) {
      throw new Error(mode.id + ' binds ' + b.command + ' but does not expose it');
    }
  }

  // The host becomes an application region: keys go to the mode, and the bindings are
  // documented in help and on the explainer page.
  const saved = HOST_ATTRIBUTES.map((name) => [name, host.getAttribute(name)] as const);
  host.setAttribute('role', 'application');
  host.setAttribute('aria-roledescription', 'map');
  host.setAttribute('aria-label', mode.label + ' map. Press H for help. Escape leaves the map.');
  if (!host.hasAttribute('tabindex')) host.setAttribute('tabindex', '0');
  undo.push(() => {
    for (const [name, value] of saved) {
      if (value === null) host.removeAttribute(name);
      else host.setAttribute(name, value);
    }
  });

  // Settings every mode shares: the order of the layer and how the view moves.
  const takeSettings = (s: Settings): void => {
    ctx.session.orderKind = s.order;
    ctx.surface.setMotion({ animate: s.motion, jumpShare: s.jumpShare });
  };
  takeSettings(settings.get());
  undo.push(
    settings.subscribe((s, previous) => {
      takeSettings(s);
      options.onSettings?.(s, previous);
    }),
  );

  for (const [id, handler] of Object.entries(options.extensions ?? {})) {
    undo.push(registry.register(id as CommandId, handler!));
  }

  // Data on demand: before a command runs, the files it reads are loaded if they are not
  // here yet. With everything loaded this costs a lookup and the command runs at once.
  const store = ctx.session.scenario.store;
  const needs = needsContext(mode, ctx);
  registry.setGate((id, args) => store.ensure(() => commandNeeds(needs, id, args)));
  undo.push(() => registry.setGate(null));
  /** Start loading what the next steps will read, so that they do not have to wait. */
  const loadAhead = (): void => {
    store.prefetch(() => [
      // Only the steps the mode has a key or a switch for.
      ...STEPS.filter((id) => mode.bindings.some((b) => b.command === id)).flatMap((id) =>
        commandNeeds(needs, id),
      ),
      ...(mode.needs?.('ahead', {}, ctx) ?? []),
    ]);
  };

  // One-switch auto-scan: a timer runs the command bound to the "scan" input, and the one
  // switch runs the command bound to "switch1".
  const scanner = new Scanner({
    intervalMs: () => settings.get().scanMs,
    tick: () => {
      const binding = bindingFor('switch1', SCAN_INPUT);
      if (!binding) return;
      registry.run(binding.command, binding.args ?? {}, {
        profile: 'switch1',
        input: SCAN_INPUT,
        auto: true,
      });
    },
  });
  const syncScanner = (s: Settings, previous?: Settings): void => {
    if (s.profile !== 'switch1') scanner.stop();
    else if (previous?.profile !== 'switch1') scanner.start();
  };
  syncScanner(settings.get());
  undo.push(settings.subscribe(syncScanner));
  undo.push(() => scanner.stop());
  undo.push(
    registry.register('scan.toggle', () => {
      const command = 'scan.toggle';
      const { profile, scanMs } = settings.get();
      if (profile !== 'switch1') return { kind: 'blocked', command, reason: 'not-scanning' };
      if (scanner.paused) scanner.resume();
      else scanner.pause();
      return { kind: 'scan', command, action: scanner.paused ? 'paused' : 'resumed', scanMs };
    }),
    registry.register('scan.speed', ({ delta }) => {
      const command = 'scan.speed';
      if (!delta) return { kind: 'blocked', command, reason: 'bad-arguments' };
      // A positive delta is faster: less time on each item.
      const next = settings.get().scanMs * (delta > 0 ? 0.8 : 1.25);
      settings.set({ scanMs: Math.round(next / 50) * 50 });
      return { kind: 'scan', command, action: 'speed', scanMs: settings.get().scanMs };
    }),
  );
  // The command menu: its commands exist while a mode runs, and the mode adds its own items.
  menu.setModeHooks({
    items: () => mode.menuItems?.() ?? [],
    exposes: (command) => mode.commands.includes(command),
    scanState: () =>
      settings.get().profile === 'switch1' ? (scanner.paused ? 'paused' : 'running') : null,
  });
  undo.push(() => menu.setModeHooks(null));
  undo.push(
    registry.register('menu.open', ({ page }) => menu.open('menu.open', page)),
    registry.register('mode.settings', () => menu.open('mode.settings', 'settings')),
    registry.register('menu.close', () => menu.close('menu.close')),
    registry.register('menu.next', () => menu.move('menu.next', 1)),
    registry.register('menu.prev', () => menu.move('menu.prev', -1)),
    registry.register('menu.select', ({ itemId }) => menu.select('menu.select', itemId)),
    registry.register('menu.pin', ({ itemId }) => menu.pin('menu.pin', itemId)),
  );

  // The scan only runs while the map has focus, so it never acts behind the person's back.
  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && host.contains(next)) return;
    scanner.suspend(true);
    // A press in progress is dropped: its key up will never arrive here.
    presses.reset();
    queued.length = 0;
    scanner.hold(registry.isWaiting);
  };
  const onFocusIn = (): void => scanner.suspend(false);
  host.addEventListener('focusout', onFocusOut);
  host.addEventListener('focusin', onFocusIn);
  undo.push(() => {
    host.removeEventListener('focusout', onFocusOut);
    host.removeEventListener('focusin', onFocusIn);
  });

  /**
   * Presses made while a command is waiting for its data. What a press does depends on where
   * the mode is (Enter goes into a cell, or describes a place), so a press is not looked up
   * until the command before it has run. They then act one by one, in the order they came.
   */
  const queued: string[] = [];
  const QUEUE_LIMIT = 16;

  /** Run what an input is bound to, as a plain press. */
  const runBinding = (token: string): void => {
    if (registry.isWaiting) {
      if (queued.length < QUEUE_LIMIT) queued.push(token);
      return;
    }
    const profile = settings.get().profile;
    if (profile === 'switch1' && scanner.paused) {
      // While the scan is paused the one switch starts it again, and does nothing else.
      registry.run('scan.toggle', {}, { profile, input: token });
      return;
    }
    const binding = bindingFor(profile, token);
    if (!binding) return;
    registry.run(binding.command, binding.args ?? {}, { profile, input: token });
    // After a press the next item gets its full time.
    if (profile === 'switch1') scanner.restart();
  };

  // Press timing sits between the keys and the commands (docs/DESIGN.md section 11).
  const presses = new PressInterpreter(
    () => settings.get(),
    (event) => {
      const profile = settings.get().profile;
      if (event.kind === 'waiting') {
        // The press is held back until the multi-press window closes. The scan stands still
        // meanwhile, so the press acts on the item it was made on.
        scanner.hold(true);
        return;
      }
      scanner.hold(presses.waiting || registry.isWaiting);
      if (event.kind === 'press') {
        runBinding(event.token);
      } else if (event.kind === 'pattern') {
        // The log says which pattern ran the command, and how many presses it took.
        registry.run(
          event.command,
          {},
          { profile, input: event.token, pattern: event.pattern, presses: event.presses },
        );
        if (profile === 'switch1') scanner.restart();
      } else {
        registry.noteIgnored({ profile, input: event.token }, event.reason);
      }
    },
  );
  undo.push(() => presses.reset());

  /** True when the mode uses this input now, so the key is the mode's and not the page's. */
  const isBound = (token: string): boolean => {
    const profile = settings.get().profile;
    return (profile === 'switch1' && scanner.paused) || bindingFor(profile, token) !== null;
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const profile = settings.get().profile;
    const token = inputToken(event, profile);
    if (!token) return;
    if (token === EXIT_INPUT) {
      // Escape acts at once: it is never delayed or dropped by press timing. It closes one
      // thing at a time (a menu page, then the menu) and leaves the map when nothing is open.
      event.preventDefault();
      presses.reset();
      queued.length = 0;
      scanner.hold(registry.isWaiting);
      const step = menu.escapeStep();
      registry.run(
        step?.command ?? 'mode.exit',
        step?.args ?? {},
        { profile, input: token },
        { urgent: true },
      );
      if (step && profile === 'switch1') scanner.restart();
      return;
    }
    if (!isBound(token)) return;
    event.preventDefault();
    // A multi-press pattern can be set on one input. The others then act at once.
    presses.down(token, event.repeat, patternApplies(settings.get(), event.key));
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    const token = inputToken(event, settings.get().profile);
    if (token && token !== EXIT_INPUT) presses.up(token);
  };
  host.addEventListener('keydown', onKeyDown);
  host.addEventListener('keyup', onKeyUp);
  undo.push(() => {
    host.removeEventListener('keydown', onKeyDown);
    host.removeEventListener('keyup', onKeyUp);
  });

  undo.push(
    registry.onResult((entry) => {
      (options.render ?? ((r) => renderCore(r, ctx)))(entry.result);
      const text = mode.announce(entry.result, ctx);
      if (text) announcer.announce(text);
      // A command that is still waiting has not moved anything yet.
      if (!(entry.result.kind === 'pending' && entry.result.what === 'data')) loadAhead();
    }),
  );

  // While a command waits for its data the auto-scan stands still, so the next press acts on
  // what was last said. A wait that goes on is said, once.
  let loadingNote: ReturnType<typeof setTimeout> | null = null;
  const clearLoadingNote = (): void => {
    if (loadingNote !== null) clearTimeout(loadingNote);
    loadingNote = null;
  };
  undo.push(
    registry.onWaiting((waiting) => {
      // The presses that were held back act now. One of them may have to wait in turn.
      while (!waiting && queued.length > 0 && !registry.isWaiting) runBinding(queued.shift()!);
      if (!waiting && registry.isWaiting) return;
      scanner.hold(waiting || presses.waiting);
      clearLoadingNote();
      if (waiting) {
        loadingNote = setTimeout(() => {
          loadingNote = null;
          announcer.announce('Loading.');
        }, LOADING_SAID_AFTER_MS);
      }
    }),
    clearLoadingNote,
    () => void (queued.length = 0),
  );

  // Once the mode has said where it starts, load what its first steps will read.
  let stopped = false;
  queueMicrotask(() => {
    if (!stopped) loadAhead();
  });

  return () => {
    stopped = true;
    // A command that was still waiting for its data does not run after the mode has gone.
    registry.cancelWaiting();
    while (undo.length) undo.pop()!();
    // No mode leaves the session limited to a result list or to the children of a zone.
    ctx.session.scope = null;
    ctx.surface.clear();
    ctx.panel.show(null);
  };
}
