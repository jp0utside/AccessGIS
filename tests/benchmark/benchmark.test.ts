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
import { PROFILE_IDS, VARIANTS, costOf, measure, measureWithZones } from './solve';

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
            const measures = {} as Row['measures'];
            const zones = {} as NonNullable<Row['zones']>;
            let zoned = false;
            for (const profile of PROFILE_IDS) {
              const plain = await measure(task, variant, profile, order);
              measures[profile] = plain;
              // The same task again, with zone moves allowed where the mode has them.
              const withZones =
                plain && !task.uses
                  ? await measureWithZones(task, variant, profile, order, plain)
                  : null;
              zones[profile] = withZones;
              zoned ||= withZones !== null;
            }
            rows.push({ task, variant, order, measures, zones: zoned ? zones : null });
          }
        }
      }
      for (const row of rows) {
        const where = row.task.id + ' ' + row.variant.id;
        const { keyboard, switch2, switch1 } = row.measures;
        if (row.task.uses === 'find') {
          // Find takes typing: a keyboard has it, switches do not, and the focus region has
          // no place in focus to jump to.
          expect(keyboard === null, where).toBe(row.variant.mode === 'focus-region');
          expect(switch2, where).toBeNull();
          expect(switch1, where).toBeNull();
          continue;
        }
        // Sanity: one switch never needs more presses than two, and only it has scan steps.
        expect(keyboard!.inputs, where).toBeGreaterThan(0);
        expect(keyboard!.inputs, where).toBeLessThanOrEqual(switch2!.inputs);
        expect(switch1!.seconds, where).not.toBeNull();
        for (const profile of PROFILE_IDS) {
          const zone = row.zones?.[profile];
          // Allowing zone moves never makes the best path longer.
          if (zone) expect(costOf(zone), where).toBeLessThanOrEqual(costOf(row.measures[profile]!));
        }
      }
      // The modes that move up and down the zones are measured both ways.
      expect(rows.filter((row) => row.zones).map((row) => row.variant.mode)).toEqual(
        expect.arrayContaining(['reading-order', 'arrow-picker']),
      );
      expect(rows.some((row) => row.zones && row.variant.mode === 'list')).toBe(false);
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
    600_000,
  );
});
