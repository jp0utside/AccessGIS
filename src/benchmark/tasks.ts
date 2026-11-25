// Benchmark tasks: one start and one target per task, the same for every mode, so input counts
// can be compared (docs/DESIGN.md section 12.2). The list is data, in tasks.json.

import type { FeatureId } from '../data/types';
import file from './tasks.json';

export interface BenchmarkTask {
  id: string;
  /** What kind of task this is, in a few words: "A short hop". */
  kind: string;
  scenario: string;
  layer: string;
  start: FeatureId;
  /** The label of the start feature, for people reading the file. A test checks it. */
  startLabel: string;
  target: FeatureId;
  targetLabel: string;
  /** The question the task stands for, as a tester reads it. */
  question: string;
  /**
   * (M4) What the task is to be done with, when it is not the mode's plain moves: a filter
   * set first, or find by name. The benchmark then measures that way of doing it.
   */
  uses?: 'filter' | 'find';
}

export const BENCHMARK_TASKS: readonly BenchmarkTask[] = file.tasks as BenchmarkTask[];

export function benchmarkTask(id: string | null | undefined): BenchmarkTask | null {
  return BENCHMARK_TASKS.find((task) => task.id === id) ?? null;
}

/** The tasks that can be run in a scenario. */
export function tasksFor(scenarioId: string): BenchmarkTask[] {
  return BENCHMARK_TASKS.filter((task) => task.scenario === scenarioId);
}
