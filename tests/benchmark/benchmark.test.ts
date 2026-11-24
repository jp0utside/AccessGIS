// Runs the benchmark and keeps docs/benchmark.md in step with it.
//   npm run benchmark   writes the file
//   npm test            fails when the file no longer matches what the modes do

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BENCHMARK_TASKS } from '../../src/benchmark/tasks';
import { SCENARIOS } from '../../src/data/catalog';
import { loadTestScenario } from '../unit/helpers';
import { renderBenchmark, type Row } from './report';
import { PROFILE_IDS, VARIANTS, measure, type Measure } from './solve';

const FILE = path.resolve(process.cwd(), 'docs/benchmark.md');
const WRITE = process.env.BENCHMARK_WRITE === '1';

describe('benchmark tasks', () => {
  it('name features that exist, with the labels the data gives them', async () => {
    expect(BENCHMARK_TASKS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(BENCHMARK_TASKS.map((t) => t.id)).size).toBe(BENCHMARK_TASKS.length);
    for (const task of BENCHMARK_TASKS) {
      expect(
        SCENARIOS.map((s) => s.id),
        task.id,
      ).toContain(task.scenario);
      const scenario = await loadTestScenario(task.scenario);
      const layer = scenario.layers.get(task.layer)!;
      expect(layer, task.id + ': layer').toBeDefined();
      expect(layer.features.get(task.start)?.label, task.id + ': start').toBe(task.startLabel);
      expect(layer.features.get(task.target)?.label, task.id + ': target').toBe(task.targetLabel);
      expect(task.start).not.toBe(task.target);
      expect(task.question).toMatch(/\.$/);
    }
  });
});

describe('benchmark', () => {
  it(
    WRITE ? 'writes docs/benchmark.md' : 'docs/benchmark.md matches what the modes do',
    async () => {
      const rows: Row[] = [];
      for (const task of BENCHMARK_TASKS) {
        for (const variant of VARIANTS) {
          for (const order of variant.orders ?? [null]) {
            const measures = {} as Record<(typeof PROFILE_IDS)[number], Measure>;
            for (const profile of PROFILE_IDS) {
              measures[profile] = await measure(task, variant, profile, order);
            }
            rows.push({ task, variant, order, measures });
          }
        }
      }
      // Sanity: one switch never needs more presses than two, and only it has scan steps.
      for (const row of rows) {
        const where = row.task.id + ' ' + row.variant.id;
        expect(row.measures.keyboard.inputs, where).toBeGreaterThan(0);
        expect(row.measures.keyboard.inputs, where).toBeLessThanOrEqual(
          row.measures.switch2.inputs,
        );
        expect(row.measures.switch1.seconds, where).not.toBeNull();
      }
      const text = renderBenchmark(rows);
      if (WRITE) {
        writeFileSync(FILE, text);
        return;
      }
      expect(existsSync(FILE), 'docs/benchmark.md is missing: run "npm run benchmark"').toBe(true);
      expect(
        readFileSync(FILE, 'utf8'),
        'docs/benchmark.md is out of date: run "npm run benchmark"',
      ).toBe(text);
    },
    120_000,
  );
});
