// Shared plumbing for modes: attaching bindings, wiring results to announcements and to the
// map, and undoing all of it. Each mode calls startMode() in enter() and the returned stop
// function in exit().

import type {
  CommandArgs,
  CommandHandler,
  CommandId,
  CommandResult,
  InputProfileId,
} from '../commands/types';
import {
  blockedText,
  describedText,
  layerChangedText,
  movedText,
  overviewText,
  scanText,
  viewText,
  whereText,
} from '../describe/phrases';
import { EXIT_INPUT, SCAN_INPUT, findBinding, inputToken, type Binding } from '../input/profiles';
import { Scanner } from '../input/scanner';
import { PressInterpreter } from '../input/timing';
import type { Settings } from '../session/settings';
import type { Mode, ModeContext } from './types';

/** Keyboard bindings every mode shares. The stage is an application region and lists them. */
export function commonKeyboardBindings(options: { zoomKeys: boolean }): Binding[] {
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
  ];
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

export const COMMON_COMMANDS: CommandId[] = [
  'mode.help',
  'mode.exit',
  'scan.toggle',
  'scan.speed',
  'info.whereAmI',
  'info.describe',
  'info.overview',
  'layer.next',
  'focus.back',
];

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
    if (b.when !== undefined && context !== undefined && b.when !== context) continue;
    const text = b.keyLabel + ': ' + b.does + '.';
    if (seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  if (profile === 'switch1') parts.push('While scanning is paused, the switch starts it again.');
  parts.push('Escape: leave the map.');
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
    case 'view':
      return viewText(result);
    case 'help':
      return mode.help(profile);
    case 'scan':
      return scanText(result);
    default:
      return null;
  }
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

/** Map feedback for the results of core commands. */
export function renderCore(result: CommandResult, ctx: ModeContext): void {
  const { surface } = ctx;
  switch (result.kind) {
    case 'moved':
      surface.candidate(null);
      surface.highlight(result.to);
      break;
    case 'layerChanged':
      surface.clear();
      surface.setFocusLayer(result.layerId);
      surface.fit([ctx.session.layer.order.bbox]);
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
  const { host, registry, announcer, settings } = ctx;
  const undo: (() => void)[] = [];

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

  // One-switch auto-scan: a timer runs the command bound to the "scan" input, and the one
  // switch runs the command bound to "switch1".
  const scanner = new Scanner({
    intervalMs: () => settings.get().scanMs,
    tick: () => {
      const binding = findBinding(mode.bindings, 'switch1', SCAN_INPUT, mode.context?.());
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
  // The scan only runs while the map has focus, so it never acts behind the person's back.
  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && host.contains(next)) return;
    scanner.suspend(true);
    // A press in progress is dropped: its key up will never arrive here.
    presses.reset();
  };
  const onFocusIn = (): void => scanner.suspend(false);
  host.addEventListener('focusout', onFocusOut);
  host.addEventListener('focusin', onFocusIn);
  undo.push(() => {
    host.removeEventListener('focusout', onFocusOut);
    host.removeEventListener('focusin', onFocusIn);
  });

  /** Run what an input is bound to, as a plain press. */
  const runBinding = (token: string): void => {
    const profile = settings.get().profile;
    if (profile === 'switch1' && scanner.paused) {
      // While the scan is paused the one switch starts it again, and does nothing else.
      registry.run('scan.toggle', {}, { profile, input: token });
      return;
    }
    const binding = findBinding(mode.bindings, profile, token, mode.context?.());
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
    return (
      (profile === 'switch1' && scanner.paused) ||
      findBinding(mode.bindings, profile, token, mode.context?.()) !== null
    );
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const profile = settings.get().profile;
    const token = inputToken(event, profile);
    if (!token) return;
    if (token === EXIT_INPUT) {
      // Escape always leaves, at once: it is never delayed or dropped by press timing.
      event.preventDefault();
      registry.run('mode.exit', {}, { profile, input: token });
      return;
    }
    if (!isBound(token)) return;
    event.preventDefault();
    presses.down(token, event.repeat);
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
    }),
  );

  return () => {
    while (undo.length) undo.pop()!();
    ctx.surface.clear();
    ctx.panel.show(null);
  };
}
