// What a stage loads, and how long the first announcement takes (docs/DESIGN.md section 13.2).
// Measured on the built site, served gzipped as GitHub Pages serves it, with the map off so
// that only the data the modes read is counted. Each case is measured twice: on this machine
// as it is, and on a slowed connection that stands for a tester at home.
//
// The numbers are written to test-results/loading.json and printed. Set LOADING_REPORT=1 to
// run this file alone and read them:  LOADING_REPORT=1 npm run test:deployed -- loading

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const KEY_STORAGE = 'map-lab.basemap.v1';
const MODES = ['reading-order', 'arrow-picker', 'list', 'focus-region'] as const;
const SCENARIOS = ['starter', 'wells'] as const;

/** A home connection: 10 megabits a second down, 40 ms to the server. */
const SLOW = {
  downloadThroughput: (10 * 1024 * 1024) / 8,
  uploadThroughput: 1024 * 1024,
  latency: 40,
};

export interface LoadMeasure {
  scenario: string;
  mode: string;
  connection: 'local' | 'slow';
  /** Data files asked for before the first announcement, and after it. */
  filesFirst: number;
  /** Their size as files, and as sent (gzip). */
  bytesFirst: number;
  sentFirst: number;
  /** Everything loaded once the stage has been idle for a moment. */
  filesAll: number;
  bytesAll: number;
  sentAll: number;
  /** Milliseconds from the start of navigation to the first announcement. */
  firstAnnouncementMs: number;
}

async function measure(
  page: Page,
  scenario: string,
  mode: string,
  connection: LoadMeasure['connection'],
): Promise<LoadMeasure> {
  await page.addInitScript((name) => {
    sessionStorage.setItem(name, '{"choice":"none"}');
    performance.setResourceTimingBufferSize(5000);
    // When the announcer's live region first says something.
    const w = window as unknown as { __firstSaidAt?: number };
    const look = (): void => {
      if (w.__firstSaidAt !== undefined) return;
      for (const region of document.querySelectorAll('[data-announcer-region]')) {
        if (region.textContent?.trim()) w.__firstSaidAt = performance.now();
      }
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, KEY_STORAGE);
  if (connection === 'slow') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, ...SLOW });
  }
  await page.goto('./modes/' + mode + '/stage/?scenario=' + scenario + '&map=off');
  await page.waitForFunction(() => '__firstSaidAt' in window, null, { timeout: 120_000 });
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true', {
    timeout: 120_000,
  });
  await page.waitForLoadState('networkidle');
  // The browser's own record of what it loaded: when each file had arrived, its size as a
  // file and its size as sent.
  const { firstAnnouncementMs, loads } = await page.evaluate(() => ({
    firstAnnouncementMs: (window as unknown as { __firstSaidAt: number }).__firstSaidAt,
    loads: (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((entry) => new URL(entry.name).pathname.includes('/data/'))
      .map((entry) => ({
        done: entry.responseEnd,
        bytes: entry.decodedBodySize,
        sent: entry.encodedBodySize,
      })),
  }));
  const first = loads.filter((l) => l.done <= firstAnnouncementMs);
  const sum = (list: typeof loads, key: 'bytes' | 'sent'): number =>
    list.reduce((n, l) => n + l[key], 0);
  return {
    scenario,
    mode,
    connection,
    filesFirst: first.length,
    bytesFirst: sum(first, 'bytes'),
    sentFirst: sum(first, 'sent'),
    filesAll: loads.length,
    bytesAll: sum(loads, 'bytes'),
    sentAll: sum(loads, 'sent'),
    firstAnnouncementMs: Math.round(firstAnnouncementMs),
  };
}

const results: LoadMeasure[] = [];

// One at a time, so the measurements do not slow each other down.
test.describe.configure({ mode: 'serial' });

for (const scenario of SCENARIOS) {
  for (const mode of MODES) {
    for (const connection of ['local', 'slow'] as const) {
      test(scenario + ', ' + mode + ', ' + connection + ' connection', async ({ page }) => {
        test.setTimeout(180_000);
        const m = await measure(page, scenario, mode, connection);
        results.push(m);
        expect(m.filesFirst).toBeGreaterThan(0);
        expect(m.firstAnnouncementMs).toBeGreaterThan(0);
        // The first announcement waits for little, whatever the size of the layer. Before
        // Milestone 4 the wells stage loaded 9,127 KB (1,222 KB as sent) before it spoke.
        expect(m.filesFirst).toBeLessThanOrEqual(8);
        expect(m.bytesFirst).toBeLessThan((scenario === 'wells' ? 400 : 100) * 1024);
        expect(m.sentFirst).toBeLessThan(100 * 1024);
        // Only the list goes on to load the whole layer, for its lines.
        if (mode !== 'list') expect(m.bytesAll).toBeLessThan(1024 * 1024);
      });
    }
  }
}

test.afterAll(() => {
  if (results.length === 0) return;
  const dir = path.resolve(process.cwd(), 'test-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'loading.json'), JSON.stringify(results, null, 2) + '\n');
  const kb = (n: number): string => (n / 1024).toFixed(0) + ' KB';
  console.log(
    '\n[loading] scenario | mode | connection | files, size, sent before the first announcement | all | first announcement',
  );
  for (const m of results) {
    console.log(
      '[loading] ' +
        [
          m.scenario,
          m.mode,
          m.connection,
          m.filesFirst + ' files, ' + kb(m.bytesFirst) + ', ' + kb(m.sentFirst) + ' sent',
          m.filesAll + ' files, ' + kb(m.bytesAll) + ', ' + kb(m.sentAll) + ' sent',
          m.firstAnnouncementMs + ' ms',
        ].join(' | '),
    );
  }
});
