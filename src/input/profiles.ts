// Input profiles: how physical keys become input tokens that bindings name.
// keyboard: arrows and named keys. switch2: two keys that stand in for two switches.
// switch1: one switch; a timer (auto-scan) offers the choices and the switch takes one.

import type { CommandArgs, CommandId, InputProfileId } from '../commands/types';

export interface InputProfile {
  id: InputProfileId;
  label: string;
  description: string;
}

export const SWITCH_KEYS = { switch1: ' ', switch2: 'Enter' } as const;

export const PROFILES: InputProfile[] = [
  {
    id: 'keyboard',
    label: 'Keyboard',
    description: 'Arrow keys and named keys.',
  },
  {
    id: 'switch2',
    label: '2 switches',
    description: 'Space is switch 1 (move). Enter is switch 2 (select).',
  },
  {
    id: 'switch1',
    label: '1 switch',
    description:
      'The map steps through the choices by itself. Press Space or Enter when it reaches ' +
      'the one you want.',
  },
];

/**
 * The input token of an auto-scan step. A mode binds it like a key, for the switch1 profile:
 * the bound command runs each time the scan timer fires.
 */
export const SCAN_INPUT = 'scan';

export function isProfileId(value: string | null | undefined): value is InputProfileId {
  return PROFILES.some((p) => p.id === value);
}

export interface Binding {
  profile: InputProfileId;
  /**
   * Input token: a key name such as "ArrowUp", "Shift+ArrowUp" or "h"; "switch1" or "switch2";
   * or "scan" for a step of the auto-scan timer.
   */
  input: string;
  command: CommandId;
  args?: CommandArgs;
  /** Only active when the mode reports this context (for example "cells" or "features"). */
  when?: string;
  /** Name of the key as shown to people, for example "Right arrow". */
  keyLabel: string;
  /** What it does, in a few plain words. */
  does: string;
}

export type KeyLike = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/** Escape leaves the stage or the embedded map in every mode and every profile. */
export const EXIT_INPUT = 'Escape';

/**
 * The input token for a key press under a profile, or null when the profile ignores the key.
 * Tab is never captured, so focus can always leave. Browser shortcuts (Ctrl, Alt, Meta) pass.
 */
export function inputToken(e: KeyLike, profile: InputProfileId): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === 'Tab') return null;
  if (e.key === 'Escape') return EXIT_INPUT;
  if (profile === 'switch2') {
    if (e.key === SWITCH_KEYS.switch1) return 'switch1';
    if (e.key === SWITCH_KEYS.switch2) return 'switch2';
    return null;
  }
  if (profile === 'switch1') {
    // One switch: either key stands in for it.
    return e.key === SWITCH_KEYS.switch1 || e.key === SWITCH_KEYS.switch2 ? 'switch1' : null;
  }
  if (e.key === ' ') return 'Space';
  if (e.key.length === 1) {
    // Letters: lower case, with Shift spelled out. Symbols: as typed.
    if (/[a-z]/i.test(e.key)) return (e.shiftKey ? 'Shift+' : '') + e.key.toLowerCase();
    return e.key;
  }
  return (e.shiftKey ? 'Shift+' : '') + e.key;
}

export function findBinding(
  bindings: readonly Binding[],
  profile: InputProfileId,
  token: string,
  context: string | undefined,
): Binding | null {
  return (
    bindings.find(
      (b) =>
        b.profile === profile && b.input === token && (b.when === undefined || b.when === context),
    ) ?? null
  );
}
