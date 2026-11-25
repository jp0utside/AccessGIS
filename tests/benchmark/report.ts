// Turns benchmark measurements into docs/benchmark.md. The file is build output: it is written
// by `npm run benchmark` and checked by `npm test`, never edited by hand.

import { BENCHMARK_TASKS, type BenchmarkTask } from '../../src/benchmark/tasks';
import type { InputProfileId } from '../../src/commands/types';
import type { OrderKind } from '../../src/data/types';
import { layerDef } from '../../src/data/catalog';
import { DEFAULT_SETTINGS, ORDER_LABELS } from '../../src/session/settings';
import type { Measure, Variant } from './solve';

export interface Row {
  task: BenchmarkTask;
  variant: Variant;
  order: OrderKind | null;
  /** Null where the mode or the input profile has no such path (find takes typing). */
  measures: Record<InputProfileId, Measure | null>;
  /**
   * The same task with zone moves allowed, for the modes that have them: the cheaper of the
   * plain path and the paths that go up to a zone and down again. Null for the other modes.
   */
  zones: Record<InputProfileId, Measure | null> | null;
}

const NONE = 'n/a';
const inputs = (m: Measure | null | undefined): string => (m ? String(m.inputs) : NONE);
const timed = (m: Measure | null | undefined): string =>
  m ? m.inputs + ' presses, ' + m.scanSteps + ' steps, ' + seconds(m.seconds ?? 0) : NONE;
const modeCells = (row: Row): string[] => [
  row.variant.label,
  row.order ? ORDER_LABELS[row.order] : 'Any',
];
const line = (cells: (string | number)[]): string => '| ' + cells.join(' | ') + ' |';

/** The Milestone 2 table, kept as history. Its numbers cannot be compared across modes. */
const HISTORY = `## History: the Milestone 2 table

Kept for the record only. Each mode started from a different place (the focus region in the
middle of the map, reading order at the first cell, the arrow picker at the first library), so
these counts cannot be compared across modes. The task was "reach Belmont Library from where
the mode starts". Scan steps lasted 0.4 to 1 second in those tests.

| Mode | Keyboard | Two switches | One switch |
| --- | --- | --- | --- |
| \`focus-region\` | 3 | 11 | 3, and 8 scan steps |
| \`reading-order\`, reading order | 8 | 8 | 1, and 7 scan steps |
| \`reading-order\`, snake order | 9 | 9 | 1, and 8 scan steps |
| \`reading-order\`, Hilbert order | 6 | 6 | 1, and 5 scan steps |
| \`arrow-picker\` | 21 | 21 | 5, and 16 scan steps |
`;

/**
 * Zone moves (docs/DESIGN.md section 13.4): the same tasks, with going up to the zone a place
 * is in, and into a zone, allowed in the modes that have those moves.
 */
function zoneSection(rows: Row[]): string[] {
  const zoned = rows.filter((row) => row.zones);
  if (zoned.length === 0) return [];
  const pair = (row: Row, profile: InputProfileId): string => {
    const plain = row.measures[profile];
    const zone = row.zones![profile];
    if (!plain || !zone) return NONE;
    return profile === 'switch1'
      ? seconds(plain.seconds ?? 0) + ' / ' + seconds(zone.seconds ?? 0)
      : plain.inputs + ' / ' + zone.inputs;
  };
  const changed = (row: Row, profile: InputProfileId): boolean =>
    row.zones![profile]?.route !== row.measures[profile]?.route;
  return [
    '## With zone moves',
    '',
    'Reading order and the arrow picker can go up to the zone a place is in (U, or "Go up to',
    'the zone this is in" in the menu) and into a zone (I, or "Go inside this zone"). The',
    'results above do not use those moves. Here the search may: it tries going up one level,',
    'two levels and so on, across to the zone the target is in, and down again, and keeps the',
    'cheapest path, which is the plain one where the zones do not help. With switches, up and',
    'in are rows of the command menu, so each costs opening the menu and moving to the row.',
    '',
    'Each cell is "without zone moves / with zone moves": presses for the keyboard and for two',
    'switches, time for one switch.',
    '',
    '| Task | Mode | Order | Keyboard | Two switches | One switch time |',
    '| --- | --- | --- | --- | --- | --- |',
    ...zoned.map((row) =>
      line([
        '`' + row.task.id + '`',
        ...modeCells(row),
        pair(row, 'keyboard'),
        pair(row, 'switch2'),
        pair(row, 'switch1'),
      ]),
    ),
    '',
    'The zone paths that were cheaper than the plain ones:',
    '',
    '| Task | Mode | Order | Input | Path | Presses | Scan steps |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...zoned.flatMap((row) =>
      (['keyboard', 'switch2', 'switch1'] as const)
        .filter((profile) => changed(row, profile))
        .map((profile) =>
          line([
            '`' + row.task.id + '`',
            ...modeCells(row),
            { keyboard: 'Keyboard', switch2: 'Two switches', switch1: 'One switch' }[profile],
            row.zones![profile]!.route,
            row.zones![profile]!.inputs,
            row.zones![profile]!.scanSteps,
          ]),
        ),
    ),
    '',
  ];
}

/** Filter and find set beside the plain task they were made from (section 13.3). */
function filterSection(rows: Row[]): string[] {
  const special = rows.filter((row) => row.task.uses);
  if (special.length === 0) return [];
  const of = (row: Row, id: string): Row | undefined =>
    rows.find(
      (other) =>
        other.task.id === id && other.variant.id === row.variant.id && other.order === row.order,
    );
  const base = [...new Set(special.map((row) => row.task.id.replace(/-(filter|find)$/, '')))];
  return base.flatMap((id) => {
    const plain = rows.filter((row) => row.task.id === id);
    return [
      '## Filter and find compared with `' + id + '`',
      '',
      "The same start and the same target, done three ways: with the mode's plain moves, with",
      'a filter set first, and with find by name. Presses, and for one switch the time.',
      '',
      '| Mode | Order | Keyboard: plain | with a filter | with find | Two switches: plain | with a filter | One switch: plain | with a filter |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...plain.map((row) => {
        const filter = of(row, id + '-filter');
        const find = of(row, id + '-find');
        return line([
          ...modeCells(row),
          inputs(row.measures.keyboard),
          inputs(filter?.measures.keyboard),
          inputs(find?.measures.keyboard),
          inputs(row.measures.switch2),
          inputs(filter?.measures.switch2),
          timed(row.measures.switch1),
          timed(filter?.measures.switch1),
        ]);
      }),
      '',
    ];
  });
}

const seconds = (value: number): string =>
  (Number.isInteger(value) ? String(value) : value.toFixed(1)) + ' s';

export function renderBenchmark(rows: Row[], extra: string[] = []): string {
  const scan = DEFAULT_SETTINGS.scanMs / 1000;
  const lines: string[] = [
    '# Benchmark',
    '',
    'Generated by `npm run benchmark`. Do not edit this file by hand: `npm test` fails when it',
    'no longer matches what the modes do.',
    '',
    '## What is measured',
    '',
    'Every task has one start feature and one target feature, the same for every mode, so the',
    'counts can be compared across modes. A mode with a feature focus starts on the start',
    'feature. The focus region has no feature focus, so its region starts centered on it.',
    '',
    'For each task, mode, order setting and input profile the benchmark finds the cheapest path',
    'the mode offers, plays it key by key on the real mode, and reads the counts from the',
    'command log.',
    '',
    '- **Inputs** are physical presses of a key or a switch.',
    '- **Scan steps** are steps of the one-switch auto-scan that went by before a press.',
    '- **Time** is for one switch only. It is computed, not measured: scan steps times the',
    '  default scan time (' + scan + ' seconds), plus one more scan time when the task starts',
    '  by waiting, because the first item waits twice as long. Presses are counted as instant.',
    '- A task is done when the target has the focus and stays there. With one switch in a mode',
    '  where the scan moves the focus, the last press is the one that stops the scan on the',
    '  target.',
    '- These are best cases: the shortest path, pressed without a mistake, by someone who',
    '  knows where the target is. They measure the mode, not a person finding their way.',
    '- The focus region asks the county service in the app. Here its query is answered from',
    '  the snapshot, so the result is the same every time.',
    '- The order setting only changes the modes that follow the layer order.',
    "- The results below use the mode's plain moves only. Paths that may also go up to a zone",
    '  and into a zone are in "With zone moves".',
    '- A task marked "with a filter" is done by setting a filter from the command menu first,',
    '  and every press of that is counted. Each filter the menu offers that the target passes',
    '  is tried, and the cheapest path is kept. A task marked "with find by name" is done with',
    '  the Slash key, the fewest letters that list the target, and Enter. Find takes typing, so',
    '  it is measured for the keyboard only, and "' +
      NONE +
      '" stands where there is no such path.',
    '',
    '## Tasks',
    '',
    '| Task | Kind | Layer | Start | Target | Question |',
    '| --- | --- | --- | --- | --- | --- |',
    ...BENCHMARK_TASKS.map(
      (t) =>
        '| `' +
        [t.id + '`', t.kind, layerDef(t.layer).name, t.startLabel, t.targetLabel, t.question].join(
          ' | ',
        ) +
        ' |',
    ),
    '',
    '## Results',
    '',
    '| Task | Mode | Order | Keyboard inputs | Two switches inputs | One switch inputs | One switch scan steps | One switch time |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => {
      const one = row.measures.switch1;
      return line([
        '`' + row.task.id + '`',
        ...modeCells(row),
        inputs(row.measures.keyboard),
        inputs(row.measures.switch2),
        inputs(one),
        one ? one.scanSteps : NONE,
        one ? seconds(one.seconds ?? 0) : NONE,
      ]);
    }),
    '',
    '## The paths taken',
    '',
    'The route behind each number, so a result that looks odd can be checked by hand.',
    '',
    '| Task | Mode | Order | Keyboard | Two switches | One switch |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) =>
      line([
        '`' + row.task.id + '`',
        ...modeCells(row),
        row.measures.keyboard?.route ?? NONE,
        row.measures.switch2?.route ?? NONE,
        row.measures.switch1?.route ?? NONE,
      ]),
    ),
    '',
    ...zoneSection(rows),
    ...filterSection(rows),
    ...extra,
    HISTORY,
  ];
  return lines.join('\n');
}
