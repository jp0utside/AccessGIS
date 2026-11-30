// The deployed build (docs/DESIGN.md section 13.1): the site under a sub-path, on a host that
// serves files and nothing else. Addresses here are relative to the base of the site.

import path from 'node:path';
import { expect, test } from '@playwright/test';
import { localSecrets, scanBuild } from '../../scripts/check-build';
import { DEPLOY_BASE } from '../../playwright.deployed.config';

const KEY_STORAGE = 'map-lab.basemap.v1';

test.beforeEach(async ({ page }) => {
  // Past the key form: these tests are about the pages behind it.
  await page.addInitScript((name) => {
    if (!sessionStorage.getItem(name)) sessionStorage.setItem(name, '{"choice":"none"}');
  }, KEY_STORAGE);
});

test('the build output holds no key-shaped string', () => {
  const root = process.cwd();
  expect(scanBuild(path.join(root, 'dist'), localSecrets(root))).toEqual([]);
});

test('every request stays under the base of the site, and none fails', async ({ page }) => {
  const outside: string[] = [];
  const failed: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (!url.protocol.startsWith('http')) return;
    if (url.hostname !== 'localhost' || !url.pathname.startsWith(DEPLOY_BASE)) {
      outside.push(response.url());
    }
    if (response.status() >= 400) failed.push(response.status() + ' ' + response.url());
  });
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Accessible Map Navigation Lab');
  // The fonts are the site's own, and they load.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('700 16px "Space Grotesk"'))).toBe(true);
  // Overview, explainer, stage: by the site's own links.
  await page.getByRole('link', { name: 'List', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + 'modes/list/\\?scenario=starter$'));
  await page.getByTestId('open-stage').click();
  await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + 'modes/list/stage/\\?'));
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await page.keyboard.press('ArrowDown');
  expect(await page.evaluate(() => window.__lab!.focus()?.label)).toBeTruthy();
  // Escape leaves to the explainer, inside the site.
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + 'modes/list/\\?scenario=starter$'));
  expect(failed).toEqual([]);
  // The map loads the ArcGIS SDK's own files from Esri; nothing else leaves the site.
  expect(outside.filter((url) => !/^https:\/\/[a-z0-9.-]*arcgis\.com\//.test(url))).toEqual([]);
});

test('a deep link to a stage is a real page: status 200, no redirect', async ({ page }) => {
  const response = await page.goto(
    './modes/reading-order/stage/?scenario=starter&map=off&input=switch2&task=short-hop',
  );
  expect(response!.status()).toBe(200);
  expect(response!.request().redirectedFrom()).toBeNull();
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByLabel('Simulate my input')).toHaveValue('switch2');
  await expect(page.getByTestId('task-select')).toHaveValue('short-hop');
});

test('an address without the closing slash still opens the page and keeps its settings', async ({
  page,
}) => {
  await page.goto('./modes/arrow-picker/stage?scenario=wells&map=off&input=switch1&scan=3000');
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page).toHaveURL(/\/modes\/arrow-picker\/stage\/\?.*scan=3000/);
  await expect(page.getByLabel('Simulate my input')).toHaveValue('switch1');
  expect(await page.evaluate(() => window.__lab!.focus()?.layerId)).toBe('wells');
});

test('the example page, the key page and an old mode address work as deep links', async ({
  page,
}) => {
  await page.goto('./example-page/?mode=list&map=off');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Places to read');
  await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-ready', 'true');
  await page.goto('./basemap-key/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Basemap key');
  await page.goto('./modes/segmentation/stage/?scenario=starter&map=off&input=switch2');
  await expect(page).toHaveURL(/\/modes\/reading-order\/stage\/\?.*input=switch2/);
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
});

test('an address with no page shows "Page not found" inside the site', async ({ page }) => {
  for (const address of ['./no-such-page', './modes/no-such-mode/', './modes/list/stage/extra/']) {
    const response = await page.goto(address);
    expect(response!.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await page.getByRole('link', { name: 'Go to the overview' }).click();
    await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + '$'));
  }
});

test('the first page of a visit is the key form, also on a deep link', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('./modes/list/stage/?scenario=starter&map=off');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Basemap key');
  await page.getByRole('button', { name: 'Continue without basemap' }).click();
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  // The link to the key page comes back to the same stage.
  await page.getByTestId('key-link').click();
  await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + 'basemap-key/\\?return='));
  await page.getByRole('button', { name: 'Continue without basemap' }).click();
  await expect(page).toHaveURL(new RegExp(DEPLOY_BASE + 'modes/list/stage/\\?scenario=starter'));
  await context.close();
});
