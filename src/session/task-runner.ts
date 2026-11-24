// The task runner (docs/DESIGN.md section 12.3): pick a benchmark task, press Start, and the
// session marks where the task began and where it ended. A task ends when the target has the
// focus after an input of the tester's, or when the tester gives up.

import type { BenchmarkTask } from '../benchmark/tasks';
import type { CommandRegistry } from '../commands/registry';
import type { Session } from './session';
import type { TaskOutcome, TaskResult } from './recorder';

export interface TaskRunnerDeps {
  registry: CommandRegistry;
  session: Session;
  /** Put the mode at the start of the task: its layer and its start feature, clean state. */
  restart(task: BenchmarkTask): void;
  modeId(): string;
  profile(): string;
  now?(): number;
}

export type TaskEvent =
  { type: 'start'; task: BenchmarkTask } | { type: 'end'; task: BenchmarkTask; result: TaskResult };

export class TaskRunner {
  private running: {
    task: BenchmarkTask;
    startedAt: number;
    inputs: number;
    dropped: number;
    scanSteps: number;
  } | null = null;
  private readonly listeners = new Set<(event: TaskEvent) => void>();
  private readonly stopWatching: () => void;
  private readonly now: () => number;
  /** The result of the task that ended last. */
  last: TaskResult | null = null;

  constructor(private readonly deps: TaskRunnerDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.stopWatching = deps.registry.onResult((entry) => {
      const run = this.running;
      if (!run) return;
      if (entry.source?.auto) {
        // The scan passing over the target is not finding it: the tester has to act there.
        run.scanSteps++;
        return;
      }
      const { session } = this.deps;
      if (session.layerId === run.task.layer && session.focusId === run.task.target) {
        this.end('reached');
      }
    });
  }

  get current(): BenchmarkTask | null {
    return this.running?.task ?? null;
  }

  onEvent(listener: (event: TaskEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Start a task. A task that was still running is left unfinished. */
  start(task: BenchmarkTask): void {
    if (this.running) this.end('abandoned');
    this.deps.restart(task);
    const { registry } = this.deps;
    this.running = {
      task,
      startedAt: this.now(),
      inputs: registry.inputCount(),
      dropped: registry.ignored.length,
      scanSteps: 0,
    };
    for (const listener of [...this.listeners]) listener({ type: 'start', task });
  }

  /** The tester gives up. Null when no task is running. */
  giveUp(): TaskResult | null {
    return this.running ? this.end('gave-up') : null;
  }

  /** The page is being left with a task still running. */
  abandon(): TaskResult | null {
    return this.running ? this.end('abandoned') : null;
  }

  private end(outcome: TaskOutcome): TaskResult {
    const run = this.running!;
    this.running = null;
    const { registry } = this.deps;
    const result: TaskResult = {
      task: run.task.id,
      question: run.task.question,
      mode: this.deps.modeId(),
      profile: this.deps.profile(),
      outcome,
      ms: this.now() - run.startedAt,
      inputs: registry.inputCount() - run.inputs,
      scanSteps: run.scanSteps,
      droppedPresses: registry.ignored.length - run.dropped,
    };
    this.last = result;
    for (const listener of [...this.listeners]) listener({ type: 'end', task: run.task, result });
    return result;
  }

  dispose(): void {
    this.running = null;
    this.stopWatching();
    this.listeners.clear();
  }
}
