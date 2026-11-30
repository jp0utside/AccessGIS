// The wells scenario in the browser: 5,673 points, over the service's limit of 2,000 features
// a request (docs/DESIGN.md section 12.7).
//
// The last test asks the real county service, to show the real record limit. It only runs
// with LIVE=1, because the other tests must not depend on the service being up:
//   LIVE=1 npx playwright test tests/e2e/wells.spec.ts -g "real service"

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import type { IndexFile } from '../../src/data/types';
import { MODES, openStage, probe, readData } from './helpers';

const wells = readData<IndexFile>('wells', 'index.json').features;

/** Answer the live query from the snapshot, cut at 2,000 as the real service cuts it. */
async function mockWellsService(page: Page): Promise<{ requests: URL[] }> {
  const requests: URL[] = [];
  const byId = [...wells].sort((a, b) => a.id - b.id);
  await page.route('**/services.arcgis.com/**', async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const [w, s, e, n] = (url.searchParams.get('geometry') ?? '').split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const inside = byId.filter(
      (f) => f.point[0] >= w && f.point[0] <= e && f.point[1] >= s && f.point[1] <= n,
    );
    const body = url.searchParams.has('returnCountOnly')
      ? { count: inside.length }
      : {
          objectIdFieldName: 'OBJECTID',
          features: inside.slice(0, 2000).map((f) => ({ attributes: f.properties })),
          ...(inside.length > 2000 ? { exceededTransferLimit: true } : {}),
        };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { requests };
}

const LIMIT_TEXT =
  /^This region holds ([\d,]+) wells, but the service lists only 2,000 at a time\. ([\d,]+) are missing from this list\. Make the region smaller to reach them all\. The first 2,000: Well \d+, .+ and 1,995 more\.$/;

test.describe('wells: a layer over the record limit', () => {
  for (const mode of MODES) {
    test(mode + ': the stage opens and moves at 5,673 features', async ({ page }) => {
      await mockWellsService(page);
      const started = Date.now();
      await openStage(page, mode, { scenario: 'wells' });
      const loadMs = Date.now() - started;
      await expect(page.locator('.stage-bar .chip')).toHaveText('Wells');
      await expect(page.getByTestId('caption')).not.toBeEmpty();
      // Timed inside the page: 20 key presses, each given a frame to be drawn. (Timing
      // page.keyboard.press would mostly measure the test tool on a page this size.)
      const stepMs = await page.evaluate(async () => {
        const host = document.querySelector<HTMLElement>('[data-testid="map-host"]')!;
        const t0 = performance.now();
        for (let i = 0; i < 20; i++) {
          host.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
          );
          await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
        }
        return (performance.now() - t0) / 20;
      });
      expect(await probe.inputCount(page)).toBe(20);
      console.log(
        '[wells] ' +
          mode +
          ': stage ready in ' +
          loadMs +
          ' ms, ' +
          stepMs.toFixed(0) +
          ' ms a key press, drawn',
      );
      // Generous limits: this is a check that nothing is searched at run time, not a race.
      expect(loadMs).toBeLessThan(15_000);
      expect(stepMs).toBeLessThan(250);
      await expect(page.locator('.attribution')).toContainText('Data: County of San Mateo.');
    });
  }

  test('list: all 5,673 lines are in the page, and the current one stays in view', async ({
    page,
  }) => {
    await openStage(page, 'list', { scenario: 'wells' });
    const list = page.getByTestId('list');
    await expect(list.getByRole('listitem')).toHaveCount(5673);
    await page.keyboard.press('End');
    const current = list.locator('li[aria-current="true"]');
    await expect(current).toHaveCount(1);
    await expect(current).toBeInViewport();
    await expect(page.getByTestId('caption')).toContainText('5673 of 5673.');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  test('focus region: a region over the limit says what is missing and what to do', async ({
    page,
  }) => {
    const { requests } = await mockWellsService(page);
    await openStage(page, 'focus-region', { scenario: 'wells' });
    // Grow the region from 2.5 miles to 40 miles wide.
    for (let i = 0; i < 4; i++) await page.keyboard.press('+');
    await expect(page.getByTestId('caption')).toHaveText('Region 40 miles wide.');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toHaveText(LIMIT_TEXT);
    const said = await page.getByTestId('caption').textContent();
    const [, total, missing] = LIMIT_TEXT.exec(said!)!;
    expect(Number(total!.replace(/,/g, '')) - Number(missing!.replace(/,/g, ''))).toBe(2000);
    // Two requests: the list, then the count. Neither asks for the fields that were left out.
    expect(requests).toHaveLength(2);
    expect(requests[0]!.searchParams.get('outFields')).toBe('OBJECTID,Diameter,DTW,TD,Type');
    expect(requests[1]!.searchParams.get('returnCountOnly')).toBe('true');
    for (const request of requests) expect(request.toString()).not.toMatch(/APN|Name/);
    // Only the listed wells can be stepped through.
    await page.keyboard.press('PageDown');
    await expect(page.getByTestId('caption')).toContainText('1 of 2000.');
    // A small region is under the limit and is listed in full.
    for (let i = 0; i < 5; i++) await page.keyboard.press('-');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).not.toContainText('missing');
    await expect(page.getByTestId('caption')).toHaveText(/^(\d+ wells?: |No wells here\.)/);
  });

  test('the map draws the wells, and the stage passes the accessibility scan', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openStage(page, 'arrow-picker', { scenario: 'wells', map: 'on' });
    await page.waitForFunction(() => window.__lab && window.__lab.mapState() !== 'loading', null, {
      timeout: 45_000,
    });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    expect((await probe.lastResult(page))?.kind).toBe('moved');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the real service cuts a large region at 2,000 wells', async ({ page }, info) => {
    test.skip(process.env.LIVE !== '1', 'Asks the real county service. Run with LIVE=1.');
    await openStage(page, 'focus-region', { scenario: 'wells' });
    for (let i = 0; i < 4; i++) await page.keyboard.press('+');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toHaveText(LIMIT_TEXT, { timeout: 30_000 });
    const said = (await page.getByTestId('caption').textContent())!;
    expect(await probe.lastResult(page)).toMatchObject({
      kind: 'regionListed',
      count: 2000,
      exceededLimit: true,
    });
    info.annotations.push({ type: 'said', description: said });
    console.log('[live] ' + said);
  });
});
