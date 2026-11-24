// The "Test session" card on the stage (docs/DESIGN.md section 12.3): turn recording on, run a
// benchmark task, add a note, and save the session as a file. Everything stays in the browser.

import type { Announcer } from '../a11y/announcer';
import type { BenchmarkTask } from '../benchmark/tasks';
import { h } from '../pages/dom';
import {
  recordingFileName,
  summarize,
  taskResultText,
  type SessionRecorder,
} from '../session/recorder';
import type { TaskRunner } from '../session/task-runner';

export interface SessionCardDeps {
  recorder: SessionRecorder;
  runner: TaskRunner;
  announcer: Announcer;
  /** The tasks that can be run in this scenario. */
  tasks: BenchmarkTask[];
  /** The task named in the page address, if any. */
  initialTask: BenchmarkTask | null;
  /** Called when another task (or none) is picked, so the page address can follow. */
  onTaskPicked(task: BenchmarkTask | null): void;
  /** Called when recording is turned on, so the stage can note which page this is. */
  onRecordingStarted(): void;
}

/** Hand a text to the person as a file. Nothing is sent anywhere. */
function saveFile(holder: HTMLElement, name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h('a', { href: url, download: name, hidden: true });
  holder.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function sessionCard(deps: SessionCardDeps): { card: HTMLElement; taskId(): string } {
  const { recorder, runner, announcer, tasks } = deps;
  let picked: BenchmarkTask | null = deps.initialTask;

  const record = h(
    'button',
    {
      type: 'button',
      class: 'button small',
      'aria-pressed': 'false',
      'data-testid': 'record-toggle',
    },
    'Record this session',
  );
  const status = h('p', { 'data-testid': 'record-status' });
  const select = h(
    'select',
    { id: 'stage-task', class: 'field', 'data-testid': 'task-select' },
    h('option', { value: '' }, 'No task'),
    tasks.map((task) => h('option', { value: task.id }, task.kind)),
  );
  const question = h('p', { class: 'task-question', 'data-testid': 'task-question' });
  const start = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'task-start' },
    'Start the task',
  );
  const giveUp = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'task-give-up' },
    'Give up',
  );
  const result = h('p', { 'data-testid': 'task-result' });
  const note = h('input', {
    type: 'text',
    id: 'stage-note',
    class: 'field',
    maxlength: 300,
    autocomplete: 'off',
  });
  const noteForm = h(
    'form',
    { class: 'row', 'data-testid': 'note-form' },
    h('label', { for: 'stage-note' }, 'Note for the recording'),
    note,
    h('button', { type: 'submit', class: 'button small' }, 'Add note'),
  );
  const saveJson = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'save-json' },
    'Save the session (JSON)',
  );
  const saveText = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'save-summary' },
    'Save the summary (text)',
  );
  const discard = h(
    'button',
    { type: 'button', class: 'button small', 'data-testid': 'discard-recording' },
    'Discard the recording',
  );
  const summary = h('textarea', {
    id: 'stage-summary',
    class: 'field',
    readonly: true,
    rows: 8,
    'data-testid': 'session-summary',
  });
  const saved = h(
    'div',
    { class: 'session-saved', hidden: true },
    h('div', { class: 'row' }, saveJson, saveText, discard),
    h('label', { for: 'stage-summary' }, 'Summary of the recording'),
    summary,
  );
  const card = h(
    'section',
    { class: 'card session-card', 'aria-labelledby': 'session-title', 'data-testid': 'session' },
    h('h2', { id: 'session-title' }, 'Test session'),
    h('div', { class: 'row' }, record),
    status,
    h('label', { for: 'stage-task' }, 'Task'),
    select,
    question,
    h('div', { class: 'row' }, start, giveUp),
    result,
    noteForm,
    saved,
  );

  const draw = (): void => {
    const state = recorder.state;
    record.setAttribute('aria-pressed', String(state === 'on'));
    record.textContent = state === 'on' ? 'Stop recording' : 'Record this session';
    const count = recorder.eventCount;
    status.textContent =
      state === 'on'
        ? 'Recording. ' +
          count +
          ' events so far.' +
          (recorder.kept
            ? ''
            : ' Save it before you leave this page: this browser will not keep it.')
        : state === 'stopped'
          ? 'Recording stopped, with ' + count + ' events. Save it below.'
          : 'Not recording. Nothing is kept.';
    noteForm.hidden = state !== 'on';
    saved.hidden = state === 'off';
    // The summary is rebuilt when the recording stops, not on every event.
    if (state === 'off') summary.value = '';
    select.value = picked?.id ?? '';
    question.textContent = picked
      ? picked.question
      : 'Pick a task to see its question. Without a task you can explore freely.';
    const running = runner.current;
    start.disabled = !picked;
    start.textContent = running ? 'Start again' : 'Start the task';
    giveUp.disabled = !running;
    result.textContent = running
      ? 'The task is running.'
      : runner.last
        ? taskResultText(runner.last, tasks.find((t) => t.id === runner.last!.task)?.targetLabel)
        : '';
  };

  const refreshSummary = (): void => {
    summary.value = recorder.recording ? summarize(recorder.recording) : '';
  };

  record.addEventListener('click', () => {
    if (recorder.state === 'on') {
      runner.abandon();
      recorder.stop();
      refreshSummary();
      announcer.announce('Recording stopped. Save the session from the Test session card.');
    } else {
      recorder.start();
      deps.onRecordingStarted();
      announcer.announce(
        'Recording this session. It stays in this browser until you save it as a file.',
      );
    }
  });
  select.addEventListener('change', () => {
    picked = tasks.find((task) => task.id === select.value) ?? null;
    deps.onTaskPicked(picked);
    draw();
    announcer.announce(picked ? 'Task: ' + picked.question : 'No task.');
  });
  start.addEventListener('click', () => {
    if (picked) runner.start(picked);
  });
  giveUp.addEventListener('click', () => {
    const ended = runner.giveUp();
    if (ended) announcer.announce('Task ended. ' + taskResultText(ended));
  });
  noteForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = note.value.replace(/\s+/g, ' ').trim();
    if (!text) return;
    recorder.add({ type: 'note', text });
    note.value = '';
    announcer.announce('Note added.');
  });
  saveJson.addEventListener('click', () => {
    const recording = recorder.recording;
    if (!recording) return;
    saveFile(
      card,
      recordingFileName(recording, 'json'),
      JSON.stringify(recording, null, 2),
      'application/json',
    );
    announcer.announce('Session saved as a JSON file.');
  });
  saveText.addEventListener('click', () => {
    const recording = recorder.recording;
    if (!recording) return;
    saveFile(card, recordingFileName(recording, 'txt'), summarize(recording), 'text/plain');
    announcer.announce('Summary saved as a text file.');
  });
  discard.addEventListener('click', () => {
    recorder.discard();
    announcer.announce('Recording discarded.');
  });

  recorder.onChange(draw);
  runner.onEvent(draw);
  if (recorder.state === 'stopped') refreshSummary();
  draw();
  return { card, taskId: () => picked?.id ?? '' };
}
