// Session recording and the task runner (docs/DESIGN.md section 12.3).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { benchmarkTask } from '../../src/benchmark/tasks';
import { createArrowPickerMode } from '../../src/modes/arrow-picker';
import { createReadingOrderMode } from '../../src/modes/reading-order';
import {
  RECORDING_KEY,
  SessionRecorder,
  compactResult,
  recordingFileName,
  summarize,
  talkedOver,
  taskResultText,
  watchStage,
  type RecordedEvent,
  type Recording,
} from '../../src/session/recorder';
import { TaskRunner, type TaskEvent } from '../../src/session/task-runner';
import { makeHarness, type Harness } from './helpers';

let h: Harness;
afterEach(() => {
  h?.dispose();
  vi.useRealTimers();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('session recorder', () => {
  it('is off by default and keeps nothing until it is turned on', async () => {
    h = await makeHarness();
    const storage = memoryStorage();
    const recorder = new SessionRecorder(() => storage);
    watchStage(recorder, h.ctx);
    h.manager.enter(createArrowPickerMode());
    h.press('ArrowRight');
    expect(recorder.state).toBe('off');
    expect(recorder.recording).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('records commands with their input and time, announcements, dropped presses and settings', async () => {
    h = await makeHarness({ profile: 'keyboard', debounceMs: 500 });
    const recorder = new SessionRecorder(() => memoryStorage());
    const stop = watchStage(recorder, h.ctx);
    vi.useFakeTimers({ now: Date.parse('2026-11-24T10:00:00Z') });
    recorder.start();
    h.manager.enter(createArrowPickerMode());
    h.press('ArrowRight');
    h.release('ArrowRight');
    vi.advanceTimersByTime(100);
    h.press('ArrowRight');
    h.release('ArrowRight');
    h.ctx.settings.set({ verbosity: 'brief', debounceMs: 0 });
    h.press('m');
    recorder.add({ type: 'note', text: 'The first announcement was long.' });
    const events = recorder.recording!.events;
    expect(events.map((e) => e.type)).toEqual([
      'announcement',
      'command',
      'announcement',
      'ignored',
      'settings',
      'command',
      'announcement',
      'note',
    ]);
    const command = events[1] as Extract<RecordedEvent, { type: 'command' }>;
    expect(command).toMatchObject({
      command: 'arrow.next',
      source: { profile: 'keyboard', input: 'ArrowRight' },
      result: { kind: 'candidate', index: 1 },
      deferred: false,
    });
    expect(command.t).toBe(Date.parse('2026-11-24T10:00:00Z'));
    expect(events[3]).toMatchObject({ reason: 'debounce', t: command.t + 100 });
    expect(events[4]).toMatchObject({ changed: { verbosity: 'brief', debounceMs: 0 } });
    // A menu result is kept without the whole list of rows.
    const menu = events[5] as Extract<RecordedEvent, { type: 'command' }>;
    expect(menu.result).toMatchObject({ kind: 'menu', menu: { itemCount: 11, on: 'Describe' } });
    expect((menu.result as { menu: object }).menu).not.toHaveProperty('items');
    // Stopping ends the recording; later events are not added.
    recorder.stop();
    expect(recorder.state).toBe('stopped');
    expect(recorder.recording!.endedAt).toBe('2026-11-24T10:00:00.100Z');
    h.press('ArrowDown');
    expect(recorder.eventCount).toBe(8);
    // Unsubscribing leaves no listener behind.
    const before = h.ctx.registry.listenerCount();
    stop();
    expect(h.ctx.registry.listenerCount()).toBe(before - 2);
  });

  it('other results are recorded whole', () => {
    const result = { kind: 'help', command: 'mode.help' } as const;
    expect(compactResult(result)).toBe(result);
  });

  it('carries on across pages through sessionStorage, and survives storage that fails', () => {
    const storage = memoryStorage();
    const first = new SessionRecorder(() => storage);
    first.start();
    first.add({ type: 'note', text: 'on the first stage' });
    expect(first.persist()).toBe(true);
    // The next stage page: a new recorder finds the recording and is still on.
    const second = new SessionRecorder(() => storage);
    expect(second.state).toBe('on');
    second.add({ type: 'note', text: 'on the second stage' });
    second.stop();
    const third = new SessionRecorder(() => storage);
    expect(third.state).toBe('stopped');
    expect(third.recording!.events.map((e) => (e as { text: string }).text)).toEqual([
      'on the first stage',
      'on the second stage',
    ]);
    third.discard();
    expect(storage.data.has(RECORDING_KEY)).toBe(false);
    expect(new SessionRecorder(() => storage).state).toBe('off');

    // Storage that throws, is missing, or holds something else never breaks the recorder.
    const broken = new SessionRecorder(() => {
      throw new Error('blocked');
    });
    expect(broken.state).toBe('off');
    broken.start();
    broken.add({ type: 'note', text: 'kept in memory' });
    expect(broken.persist()).toBe(false);
    expect(broken.kept).toBe(false);
    expect(broken.eventCount).toBe(1);
    broken.discard();
    expect(new SessionRecorder(() => null).state).toBe('off');
    expect(
      new SessionRecorder(() => memoryStorage({ [RECORDING_KEY]: '{"version":7}' })).state,
    ).toBe('off');
    expect(new SessionRecorder(() => memoryStorage({ [RECORDING_KEY]: 'not json' })).state).toBe(
      'off',
    );
  });
});

describe('task runner', () => {
  const setUp = async (settings = {}, modeMaker = createArrowPickerMode) => {
    h = await makeHarness(settings);
    const events: TaskEvent[] = [];
    let clock = 1000;
    const runner = new TaskRunner({
      registry: h.ctx.registry,
      session: h.ctx.session,
      modeId: () => 'arrow-picker',
      profile: () => h.ctx.settings.get().profile,
      now: () => clock,
      restart: (task) => {
        h.manager.exit();
        h.ctx.session.setLayer(task.layer);
        h.ctx.start = task.start;
        h.manager.enter(modeMaker());
      },
    });
    runner.onEvent((e) => events.push(e));
    return { runner, events, tick: (ms: number) => void (clock += ms) };
  };
  const task = benchmarkTask('short-hop')!;

  it('starts the mode at the start feature and ends when the target is focused', async () => {
    const { runner, events, tick } = await setUp();
    h.manager.enter(createArrowPickerMode());
    h.press('ArrowRight');
    runner.start(task);
    expect(runner.current).toBe(task);
    expect(h.ctx.session.focusFacts()?.label).toBe(task.startLabel);
    expect(h.ctx.registry.inputCount()).toBe(0);
    // Go to Belmont by asking the mode's own data which arrow leads there.
    const hop = (to: number): void => {
      const arrows =
        h.ctx.session.layer.neighbors.features[String(h.ctx.session.focusId)]!.adjacent;
      const at = arrows.findIndex((a) => a.id === to);
      for (let i = 0; i <= at; i++) h.press('ArrowRight');
      h.press('Enter');
    };
    tick(4000);
    hop(17);
    expect(runner.current).toBe(task);
    tick(5000);
    hop(task.target);
    expect(runner.current).toBeNull();
    expect(events.map((e) => e.type)).toEqual(['start', 'end']);
    expect(runner.last).toMatchObject({
      task: 'short-hop',
      mode: 'arrow-picker',
      profile: 'keyboard',
      outcome: 'reached',
      ms: 9000,
      scanSteps: 0,
      droppedPresses: 0,
    });
    expect(runner.last!.inputs).toBe(h.ctx.registry.inputCount());
    expect(taskResultText(runner.last!, task.targetLabel)).toMatch(
      /^Found Belmont Library in 9 s: \d+ presses\.$/,
    );
    runner.dispose();
  });

  it('giving up ends the task; starting again leaves the old one unfinished', async () => {
    const { runner, events, tick } = await setUp();
    h.manager.enter(createArrowPickerMode());
    expect(runner.giveUp()).toBeNull();
    runner.start(task);
    h.press('ArrowRight');
    tick(2500);
    expect(runner.giveUp()).toMatchObject({ outcome: 'gave-up', inputs: 1, ms: 2500 });
    expect(taskResultText(runner.last!)).toBe('Gave up after 3 s: 1 press.');
    runner.start(task);
    runner.start(benchmarkTask('edge')!);
    expect(events.map((e) => (e.type === 'end' ? e.result.outcome : e.task.id))).toEqual([
      'short-hop',
      'gave-up',
      'short-hop',
      'abandoned',
      'edge',
    ]);
    expect(runner.abandon()).toMatchObject({ outcome: 'abandoned', task: 'edge' });
    runner.dispose();
  });

  it('one switch: the scan passing over the target does not end the task; a press on it does', async () => {
    const { runner } = await setUp({ profile: 'switch1', scanMs: 1000 }, createReadingOrderMode);
    vi.useFakeTimers();
    h.manager.enter(createReadingOrderMode());
    // Belmont is two places before the Redwood City main library, so start one before it.
    const order = h.ctx.session.sequence().order;
    const before = order[order.indexOf(task.target) - 1]!;
    runner.start({ ...task, start: before });
    vi.advanceTimersByTime(2000);
    expect(h.ctx.session.focusId).toBe(task.target);
    expect(runner.current).not.toBeNull();
    h.press(' ');
    expect(runner.current).toBeNull();
    expect(runner.last).toMatchObject({ outcome: 'reached', inputs: 1, scanSteps: 1 });
    runner.dispose();
  });
});

describe('summary of a recording', () => {
  const t0 = Date.parse('2026-11-24T10:00:00Z');
  const recording: Recording = {
    version: 1,
    startedAt: '2026-11-24T10:00:00.000Z',
    endedAt: '2026-11-24T10:02:05.000Z',
    userAgent: 'TestBrowser/1.0',
    events: [
      {
        t: t0,
        type: 'page',
        mode: 'reading-order',
        scenario: 'starter',
        layer: 'libraries',
        settings: { profile: 'switch1', verbosity: 'standard', scanMs: 1500 } as never,
      },
      { t: t0, type: 'task-start', task: 'short-hop', question: 'Find it.', mode: 'reading-order' },
      {
        t: t0 + 1000,
        type: 'announcement',
        text: 'one two three four five six',
        priority: 'polite',
      },
      { t: t0 + 1500, type: 'announcement', text: 'Cell 2.', priority: 'polite' },
      { t: t0 + 9000, type: 'announcement', text: 'Cell 2. Task done.', priority: 'polite' },
      {
        t: t0 + 2000,
        type: 'command',
        seq: 1,
        command: 'cell.next',
        args: {},
        result: {},
        source: { profile: 'switch1', input: 'scan', auto: true },
        deferred: false,
      },
      {
        t: t0 + 3000,
        type: 'command',
        seq: 2,
        command: 'mode.help',
        args: {},
        result: {},
        source: { profile: 'switch1', input: 'switch1', pattern: 'multi-press', presses: 3 },
        deferred: false,
      },
      {
        t: t0 + 3500,
        type: 'ignored',
        source: { profile: 'switch1', input: 'switch1' },
        reason: 'debounce',
      },
      {
        t: t0 + 9000,
        type: 'task-end',
        task: 'short-hop',
        question: 'Find it.',
        mode: 'reading-order',
        profile: 'switch1',
        outcome: 'reached',
        ms: 9000,
        inputs: 3,
        scanSteps: 1,
        droppedPresses: 1,
      },
      { t: t0 + 60000, type: 'note', text: 'Auto-scan talked over the cell name.' },
    ],
  };

  it('lists stages, tasks, totals, long or cut-off announcements and notes', () => {
    const text = summarize(recording);
    expect(text).toContain('Length: 2 min 5 s.');
    expect(text).toContain('Browser: TestBrowser/1.0.');
    expect(text).toContain(
      '- 10:00:00 reading-order, scenario starter, layer libraries, input switch1, speech standard, scan 1.5 s',
    );
    expect(text).toContain(
      '1. 10:00:09 short-hop, reading-order, switch1: Found the target in 9 s: 3 presses, 1 scan steps, 1 dropped presses.',
    );
    expect(text).toContain('Commands run: 2. Presses: 3.');
    expect(text).toContain('Scan steps: 1.');
    expect(text).toContain('Dropped presses: 1.');
    expect(text).toContain('Announcements: 3.');
    expect(text).toContain('Longest (27 characters): "one two three four five six"');
    expect(text).toContain('Announcements replaced before they could have been heard: 1');
    expect(text).toContain(
      '- 10:00:01 replaced after 0.5 s, needed about 2.0 s: "one two three four five six"',
    );
    expect(text).toContain('- 10:01:00 Auto-scan talked over the cell name.');
  });

  it('an announcement that is repeated in full by the next one was not talked over', () => {
    expect(talkedOver(recording.events).map((o) => o.text)).toEqual([
      'one two three four five six',
    ]);
  });

  it('an empty recording still has a summary, and files are named by the start time', () => {
    const empty: Recording = { ...recording, endedAt: null, events: [] };
    expect(summarize(empty)).toContain('No task was finished.');
    expect(recordingFileName(recording, 'json')).toBe('map-lab-session-2026-11-24T10-00-00.json');
    expect(recordingFileName(recording, 'txt')).toBe('map-lab-session-2026-11-24T10-00-00.txt');
  });
});
