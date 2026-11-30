// Helpers for the browser tests.

import { readDecoration } from '../support/data';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { IndexFile, NeighborsFile, OrderFile } from '../../src/data/types';

export const MODES = ['focus-region', 'reading-order', 'arrow-picker', 'list'] as const;
export const PROFILES = ['keyboard', 'switch2', 'switch1'] as const;
export type ModeId = (typeof MODES)[number];
export type ProfileId = (typeof PROFILES)[number];

/** A decoration file of a layer. A layer that is split by cell is put together from its parts. */
export const readData = <T>(layer: string, file: string): T => readDecoration<T>(layer, file);

export const libraries = {
  index: readData<IndexFile>('libraries', 'index.json'),
  neighbors: readData<NeighborsFile>('libraries', 'neighbors.json'),
  order: readData<OrderFile>('libraries', 'order.json'),
};

export const TARGET = 'Belmont Library';
export const targetFeature = libraries.index.features.find((f) => f.label === TARGET)!;

interface LogEntry {
  command: string;
  source: { profile: string; input: string } | null;
  result: { kind: string; [key: string]: unknown };
}

/**
 * Wait until no command is waiting for data. Decoration is loaded when it is needed, so a key
 * press can take effect a moment later; every read of the probe waits for that first.
 */
const settled = (page: Page) => page.evaluate(() => window.__lab?.settled());

export const probe = {
  settled,
  log: async (page: Page) => {
    await settled(page);
    return page.evaluate(() => window.__lab!.log() as unknown) as Promise<LogEntry[]>;
  },
  lastResult: async (page: Page) => {
    const log = await probe.log(page);
    return log[log.length - 1]?.result ?? null;
  },
  inputCount: async (page: Page) => {
    await settled(page);
    return page.evaluate(() => window.__lab!.inputCount());
  },
  said: async (page: Page) => {
    await settled(page);
    return page.evaluate(() => window.__lab!.announcements());
  },
  lastSaid: async (page: Page) => {
    const all = await probe.said(page);
    return all[all.length - 1] ?? '';
  },
  focus: async (page: Page) => {
    await settled(page);
    return page.evaluate(() => window.__lab!.focus());
  },
  mode: (page: Page) => page.evaluate(() => window.__lab?.mode() ?? null),
};

export async function openStage(
  page: Page,
  mode: ModeId,
  options: {
    input?: ProfileId;
    map?: 'on' | 'off';
    verbosity?: string;
    query?: Record<string, string>;
    scenario?: string;
  } = {},
): Promise<void> {
  const params = new URLSearchParams({
    scenario: options.scenario ?? 'starter',
    map: options.map ?? 'off',
  });
  if (options.input) params.set('input', options.input);
  if (options.verbosity) params.set('verbosity', options.verbosity);
  for (const [name, value] of Object.entries(options.query ?? {})) params.set(name, value);
  await page.goto('/modes/' + mode + '/stage?' + params.toString());
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('map-host')).toBeFocused();
}

/** The keys a profile uses for "move" and "select" in tests. */
export const SWITCH = { move: 'Space', select: 'Enter' } as const;

/** Counts key presses so the test can compare its count with the command log. */
export class Presser {
  count = 0;
  constructor(private readonly page: Page) {}
  async press(key: string): Promise<void> {
    this.count++;
    await this.page.keyboard.press(key);
  }
}

/**
 * One switch: wait until the scan says what is wanted, then press the switch at once, before
 * the scan moves on.
 */
export async function pressWhenSaid(page: Page, keys: Presser, wanted: RegExp): Promise<void> {
  await page.waitForFunction(
    (source) => {
      const all = window.__lab!.announcements();
      return new RegExp(source).test(all[all.length - 1] ?? '');
    },
    wanted.source,
    { polling: 40, timeout: 30_000 },
  );
  await keys.press('Space');
}

export const exactly = (text: string): RegExp =>
  new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');

/** Record how many inputs a task took, in the test report and on the console. */
export async function reportInputs(
  page: Page,
  info: TestInfo,
  task: string,
  presser: Presser,
): Promise<number> {
  const logged = await probe.inputCount(page);
  expect(logged, 'every key press became exactly one logged command').toBe(presser.count);
  // With one switch the cost is also time: the scan steps that went by while waiting.
  const steps = (await probe.log(page)).filter((e) => e.source?.input === 'scan').length;
  const line = task + ': ' + logged + ' inputs' + (steps ? ' and ' + steps + ' scan steps' : '');
  info.annotations.push({ type: 'inputs', description: line });
  console.log('[inputs] ' + info.project.name + ' | ' + line);
  return logged;
}

/**
 * Answer the focus region's live query from the snapshot, so the test does not depend on the
 * county service being up. The request and response have the service's real shape.
 */
export async function mockCountyService(page: Page): Promise<{ requests: URL[] }> {
  const requests: URL[] = [];
  await page.route('**/services.arcgis.com/**', async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const [w, s, e, n] = (url.searchParams.get('geometry') ?? '').split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const inside = libraries.index.features.filter(
      (f) => f.point[0] >= w && f.point[0] <= e && f.point[1] >= s && f.point[1] <= n,
    );
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        objectIdFieldName: 'OBJECTID',
        features: inside.map((f) => ({ attributes: f.properties })),
      }),
    });
  });
  return { requests };
}

/** Shortest chain of arrows from the first library in reading order to the target. */
export function arrowRoute(): { to: number; label: string }[] {
  const start = libraries.order.sequences.reading.order[0]!;
  const previous = new Map<number, number>();
  const queue = [start];
  const seen = new Set([start]);
  while (queue.length) {
    const id = queue.shift()!;
    if (id === targetFeature.id) break;
    for (const link of libraries.neighbors.features[String(id)]!.adjacent) {
      if (seen.has(link.id)) continue;
      seen.add(link.id);
      previous.set(link.id, id);
      queue.push(link.id);
    }
  }
  const route: { to: number; label: string }[] = [];
  for (let id = targetFeature.id; id !== start; id = previous.get(id)!) {
    route.unshift({ to: id, label: libraries.index.features.find((f) => f.id === id)!.label });
  }
  return route;
}
