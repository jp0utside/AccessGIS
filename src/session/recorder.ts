// Session recording for manual tests (docs/DESIGN.md section 12.3). While it is on, the
// recorder keeps every command result, every announcement, every press that was dropped, the
// settings in use and which benchmark task is running. Nothing leaves the browser: a recording
// is held in memory, kept in sessionStorage so it survives the move from one mode's stage to
// the next, and handed to the tester as a file they save themselves.

import type { Announcer } from '../a11y/announcer';
import type { CommandRegistry } from '../commands/registry';
import type {
  CommandArgs,
  CommandId,
  CommandResult,
  IgnoredPress,
  InputSource,
} from '../commands/types';
import type { Settings, SettingsStore } from './settings';

export type TaskOutcome = 'reached' | 'gave-up' | 'abandoned';

/** What a finished task took. */
export interface TaskResult {
  task: string;
  question: string;
  mode: string;
  profile: string;
  outcome: TaskOutcome;
  /** Milliseconds from Start to the end. */
  ms: number;
  /** Physical presses that ran a command. */
  inputs: number;
  /** Steps of the one-switch auto-scan that went by. */
  scanSteps: number;
  /** Presses the press timing settings dropped. */
  droppedPresses: number;
}

export type RecordedEvent =
  /** A stage was opened while recording. */
  | { t: number; type: 'page'; mode: string; scenario: string; layer: string; settings: Settings }
  | {
      t: number;
      type: 'command';
      seq: number;
      command: CommandId;
      args: CommandArgs;
      result: unknown;
      source: InputSource | null;
      deferred: boolean;
    }
  | { t: number; type: 'ignored'; source: InputSource; reason: IgnoredPress['reason'] }
  | { t: number; type: 'announcement'; text: string; priority: string }
  | { t: number; type: 'settings'; changed: Partial<Settings> }
  | { t: number; type: 'task-start'; task: string; question: string; mode: string }
  | ({ t: number; type: 'task-end' } & TaskResult)
  | { t: number; type: 'note'; text: string };

export interface Recording {
  version: 1;
  /** ISO date and time. */
  startedAt: string;
  endedAt: string | null;
  userAgent: string;
  events: RecordedEvent[];
}

export type RecorderState = 'off' | 'on' | 'stopped';

export const RECORDING_KEY = 'map-lab.recording.v1';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** How many names of a long region list a recording keeps. */
const LISTED_KEPT = 20;

/**
 * A command menu result carries the whole menu, row by row, so that views can draw it. A
 * recording keeps what was chosen and how long the list was, not every row every time.
 */
export function compactResult(result: CommandResult): unknown {
  if (result.kind === 'regionListed' && result.names.length > LISTED_KEPT) {
    // A region of a large layer lists up to 2,000 features. The recording keeps the counts
    // and the first few names.
    const { features, names, ...rest } = result;
    return {
      ...rest,
      names: names.slice(0, LISTED_KEPT),
      namesOmitted: names.length - LISTED_KEPT,
      featureCount: features.length,
    };
  }
  if (result.kind !== 'menu') return result;
  const { items, ...menu } = result.menu;
  return { ...result, menu: { ...menu, itemCount: items.length, on: items[menu.index]?.label } };
}

export class SessionRecorder {
  private current: Recording | null = null;
  private active = false;
  private readonly listeners = new Set<() => void>();
  /** False after the browser would not keep the recording: the tester is told to save it. */
  kept = true;

  /**
   * @param storage Returns the storage to use. A function, because even reading
   *   `window.sessionStorage` can throw when storage is blocked.
   */
  constructor(
    private readonly storage: () => StorageLike | null = () => globalThis.sessionStorage ?? null,
    private readonly now: () => number = () => Date.now(),
    private readonly userAgent: () => string = () => globalThis.navigator?.userAgent ?? '',
  ) {
    this.restore();
  }

  get state(): RecorderState {
    return this.active ? 'on' : this.current ? 'stopped' : 'off';
  }

  get recording(): Recording | null {
    return this.current;
  }

  get eventCount(): number {
    return this.current?.events.length ?? 0;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Start a new recording. An earlier one that was not saved is replaced. */
  start(): void {
    this.current = {
      version: 1,
      startedAt: new Date(this.now()).toISOString(),
      endedAt: null,
      userAgent: this.userAgent(),
      events: [],
    };
    this.active = true;
    this.persist();
    this.changed();
  }

  stop(): void {
    if (!this.active || !this.current) return;
    this.active = false;
    this.current.endedAt = new Date(this.now()).toISOString();
    this.persist();
    this.changed();
  }

  /** Throw the recording away. */
  discard(): void {
    this.active = false;
    this.current = null;
    try {
      this.storage()?.removeItem(RECORDING_KEY);
    } catch {
      // Nothing was kept, so there is nothing to remove.
    }
    this.changed();
  }

  /** Add an event. Does nothing unless recording is on. */
  add(event: RecordedEvent | Omit<RecordedEvent, 't'>): void {
    if (!this.active || !this.current) return;
    this.current.events.push({ t: this.now(), ...event } as RecordedEvent);
    this.changed();
  }

  /**
   * Keep the recording for the next page of this browser tab. False when the browser would not
   * (storage blocked or full); the recording is then still in memory until the page is left.
   */
  persist(): boolean {
    if (!this.current) return true;
    try {
      const storage = this.storage();
      if (!storage) throw new Error('no storage');
      storage.setItem(RECORDING_KEY, JSON.stringify({ active: this.active, ...this.current }));
      this.kept = true;
    } catch {
      this.kept = false;
    }
    return this.kept;
  }

  private restore(): void {
    try {
      const raw = this.storage()?.getItem(RECORDING_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Recording> & { active?: boolean };
      if (parsed.version !== 1 || !Array.isArray(parsed.events)) return;
      this.current = {
        version: 1,
        startedAt: String(parsed.startedAt ?? ''),
        endedAt: typeof parsed.endedAt === 'string' ? parsed.endedAt : null,
        userAgent: String(parsed.userAgent ?? ''),
        events: parsed.events,
      };
      this.active = parsed.active === true && this.current.endedAt === null;
    } catch {
      // A recording that cannot be read is treated as none.
    }
  }
}

/** What the recorder listens to on a stage. */
export interface RecorderSources {
  registry: CommandRegistry;
  announcer: Announcer;
  settings: SettingsStore;
}

/** Feed a recorder from a stage's commands, announcements and settings. Returns the undo. */
export function watchStage(recorder: SessionRecorder, sources: RecorderSources): () => void {
  const undo = [
    sources.registry.onResult((entry) =>
      recorder.add({
        t: entry.t,
        type: 'command',
        seq: entry.seq,
        command: entry.command,
        args: entry.args,
        result: compactResult(entry.result),
        source: entry.source,
        deferred: entry.deferred,
      }),
    ),
    sources.registry.onIgnored((press) =>
      recorder.add({ t: press.t, type: 'ignored', source: press.source, reason: press.reason }),
    ),
    sources.announcer.onAnnounce((a) =>
      recorder.add({ t: a.t, type: 'announcement', text: a.text, priority: a.priority }),
    ),
    sources.settings.subscribe((next, previous) => {
      const changed: Partial<Settings> = {};
      for (const key of Object.keys(next) as (keyof Settings)[]) {
        if (JSON.stringify(next[key]) !== JSON.stringify(previous[key])) {
          (changed as Record<string, unknown>)[key] = next[key];
        }
      }
      if (Object.keys(changed).length) recorder.add({ type: 'settings', changed });
    }),
  ];
  return () => undo.forEach((remove) => remove());
}

// ---------------------------------------------------------------------------
// The readable summary
// ---------------------------------------------------------------------------

/** Speech rate used to estimate whether an announcement could be heard before the next one. */
export const WORDS_PER_MINUTE = 180;
/** An announcement longer than this is listed as long. */
export const LONG_ANNOUNCEMENT_CHARS = 160;

const clock = (t: number): string => new Date(t).toISOString().slice(11, 19);

export function durationText(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return seconds + ' s';
  return Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
}

export function taskResultText(result: TaskResult, targetLabel?: string): string {
  const presses = result.inputs + (result.inputs === 1 ? ' press' : ' presses');
  const extras = [
    result.scanSteps > 0 ? result.scanSteps + ' scan steps' : '',
    result.droppedPresses > 0 ? result.droppedPresses + ' dropped presses' : '',
  ].filter(Boolean);
  const cost = presses + (extras.length ? ', ' + extras.join(', ') : '');
  const time = durationText(result.ms);
  switch (result.outcome) {
    case 'reached':
      return 'Found ' + (targetLabel ?? 'the target') + ' in ' + time + ': ' + cost + '.';
    case 'gave-up':
      return 'Gave up after ' + time + ': ' + cost + '.';
    case 'abandoned':
      return 'Left unfinished after ' + time + ': ' + cost + '.';
  }
}

/** Announcements that were replaced by the next one before they could have been spoken. */
export function talkedOver(
  events: readonly RecordedEvent[],
): { t: number; text: string; afterMs: number; neededMs: number }[] {
  const said = events.filter((e) => e.type === 'announcement');
  const out: { t: number; text: string; afterMs: number; neededMs: number }[] = [];
  for (let i = 0; i < said.length - 1; i++) {
    const a = said[i]!;
    const words = a.text.split(/\s+/).filter(Boolean).length;
    const neededMs = Math.round((words / WORDS_PER_MINUTE) * 60_000);
    const next = said[i + 1]!;
    // The next announcement repeats this one in full and adds to it: nothing was lost.
    if (next.text.startsWith(a.text)) continue;
    const afterMs = next.t - a.t;
    if (afterMs < neededMs) out.push({ t: a.t, text: a.text, afterMs, neededMs });
  }
  return out;
}

/** A short text a tester can read, paste into notes or attach to a report. */
export function summarize(recording: Recording): string {
  const { events } = recording;
  const first = events[0]?.t ?? Date.parse(recording.startedAt);
  const last = recording.endedAt ? Date.parse(recording.endedAt) : (events.at(-1)?.t ?? first);
  const commands = events.filter((e) => e.type === 'command');
  const pressed = commands.filter((e) => e.source && !e.source.auto);
  const presses = pressed.reduce(
    (n, e) => n + (e.source?.pattern === 'multi-press' ? (e.source.presses ?? 1) : 1),
    0,
  );
  const said = events.filter((e) => e.type === 'announcement');
  const long = said.filter((e) => e.text.length > LONG_ANNOUNCEMENT_CHARS);
  const longest = said.reduce<(typeof said)[number] | null>(
    (best, e) => (!best || e.text.length > best.text.length ? e : best),
    null,
  );
  const over = talkedOver(events);
  const pages = events.filter((e) => e.type === 'page');
  const tasks = events.filter((e) => e.type === 'task-end');
  const notes = events.filter((e) => e.type === 'note');

  const lines: string[] = [
    'Accessible Map Navigation Lab: test session',
    'Started ' +
      recording.startedAt +
      (recording.endedAt ? ', ended ' + recording.endedAt : '') +
      '.',
    'Length: ' + durationText(last - first) + '. Times below are UTC.',
    'Browser: ' + (recording.userAgent || 'not known') + '.',
    '',
    'Stages opened',
    ...(pages.length
      ? pages.map(
          (p) =>
            '- ' +
            clock(p.t) +
            ' ' +
            p.mode +
            ', scenario ' +
            p.scenario +
            ', layer ' +
            p.layer +
            ', input ' +
            p.settings.profile +
            ', speech ' +
            p.settings.verbosity +
            (p.settings.profile === 'switch1' ? ', scan ' + p.settings.scanMs / 1000 + ' s' : ''),
        )
      : ['- none']),
    '',
    'Tasks',
    ...(tasks.length
      ? tasks.map(
          (t, i) =>
            i +
            1 +
            '. ' +
            clock(t.t) +
            ' ' +
            t.task +
            ', ' +
            t.mode +
            ', ' +
            t.profile +
            ': ' +
            taskResultText(t),
        )
      : ['No task was finished.']),
    '',
    'Totals',
    'Commands run: ' + commands.length + '. Presses: ' + presses + '.',
    'Scan steps: ' + commands.filter((e) => e.source?.auto).length + '.',
    'Dropped presses: ' + events.filter((e) => e.type === 'ignored').length + '.',
    'Announcements: ' + said.length + '.',
    'Announcements longer than ' + LONG_ANNOUNCEMENT_CHARS + ' characters: ' + long.length + '.',
    ...(longest
      ? ['Longest (' + longest.text.length + ' characters): "' + longest.text + '"']
      : []),
    'Announcements replaced before they could have been heard: ' +
      over.length +
      ' (an estimate, at ' +
      WORDS_PER_MINUTE +
      ' words a minute).',
    ...over
      .slice(0, 10)
      .map(
        (o) =>
          '- ' +
          clock(o.t) +
          ' replaced after ' +
          (o.afterMs / 1000).toFixed(1) +
          ' s, needed about ' +
          (o.neededMs / 1000).toFixed(1) +
          ' s: "' +
          o.text +
          '"',
      ),
    ...(over.length > 10 ? ['- and ' + (over.length - 10) + ' more, in the JSON file.'] : []),
    '',
    'Notes',
    ...(notes.length ? notes.map((n) => '- ' + clock(n.t) + ' ' + n.text) : ['- none']),
    '',
  ];
  return lines.join('\n');
}

/** "map-lab-session-2026-11-24T09-15-00" plus an extension. */
export function recordingFileName(recording: Recording, extension: 'json' | 'txt'): string {
  const stamp = recording.startedAt.slice(0, 19).replace(/:/g, '-');
  return 'map-lab-session-' + stamp + '.' + extension;
}
