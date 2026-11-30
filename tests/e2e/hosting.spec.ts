// Hosting without a key in the code (docs/DESIGN.md section 13.1): the key form on the first
// page, where the key is kept and where it never goes, a refused key, and what a public site
// must and must not do.

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { KEY_STORAGE, expect, test } from './fixtures';
import { openStage, probe } from './helpers';

/** A made-up key of the right shape. It is put together here so no file holds one. */
const FAKE_KEY = 'AAPK' + 'f4k3'.repeat(12) + '-not-a-real-key';
const BASEMAP_SERVICE = '**/basemapstyles-api.arcgis.com/**';

const storedChoice = (page: Page) =>
  page.evaluate((name) => JSON.parse(sessionStorage.getItem(name) ?? 'null'), KEY_STORAGE);

/**
 * Start the visit with a key already entered. The key is put in once: when a test removes it,
 * the next page of the same tab does not bring it back.
 */
async function withKey(page: Page): Promise<void> {
  await page.addInitScript(
    ([name, key]) => {
      if (sessionStorage.getItem('test.key-seeded')) return;
      sessionStorage.setItem('test.key-seeded', 'yes');
      sessionStorage.setItem(name!, JSON.stringify({ choice: 'key', key }));
    },
    [KEY_STORAGE, FAKE_KEY],
  );
}

test.describe('the key form on the first page', () => {
  test.use({ keyChoice: 'ask' });

  test('is a plain labeled form, and passes the accessibility scan', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Basemap key' })).toBeVisible();
    await expect(page.getByLabel('ArcGIS basemap key')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use this key' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue without basemap' })).toBeVisible();
    await expect(page.locator('footer')).toContainText('not an official County of San Mateo');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('"Continue without basemap" shows the page that was asked for, and is not asked again', async ({
    page,
  }) => {
    await page.goto('/modes/list/?scenario=starter');
    await expect(page.getByRole('heading', { level: 1, name: 'Basemap key' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue without basemap' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'List' })).toBeVisible();
    await expect(page.locator('#main')).toBeFocused();
    expect(await storedChoice(page)).toEqual({ choice: 'none' });
    // The next page of the visit opens at once.
    await page.getByTestId('open-stage').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  });

  test('a deep link to a stage opens the stage after the form, with the map focused', async ({
    page,
  }) => {
    await page.goto('/modes/list/stage/?scenario=starter&map=off&input=switch2');
    await page.getByRole('button', { name: 'Continue without basemap' }).click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('map-host')).toBeFocused();
    await expect(page.getByLabel('Simulate my input')).toHaveValue('switch2');
  });

  test('a key is kept in the tab only: not in the address, and not in lasting storage', async ({
    page,
  }) => {
    await page.goto('/modes/reading-order/stage/?scenario=starter&map=off');
    // An empty field is not a key.
    await page.getByRole('button', { name: 'Use this key' }).click();
    await expect(page.locator('#basemap-key-status')).toContainText('Enter a key first');
    await page.getByLabel('ArcGIS basemap key').fill(FAKE_KEY);
    await page.getByRole('button', { name: 'Use this key' }).click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    expect(await storedChoice(page)).toEqual({ choice: 'key', key: FAKE_KEY });
    expect(page.url()).not.toContain(FAKE_KEY);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(FAKE_KEY);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    // The page says a key is in use, without showing it.
    await expect(page.locator('footer')).toContainText('your ArcGIS key is in use');
    expect(await page.content()).not.toContain(FAKE_KEY);
  });
});

test.describe('a key in use', () => {
  test('never reaches a profile, the address, a recording or a saved file', async ({ page }) => {
    await withKey(page);
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    await openStage(page, 'reading-order', { query: { record: 'on' } });
    expect(await storedChoice(page)).toEqual({ choice: 'key', key: FAKE_KEY });

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('s');
    await page.keyboard.press('Escape');
    await page.getByLabel('Profile name').fill('Keyed');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page).toHaveURL(/profile=Keyed/);
    expect(page.url()).not.toContain(FAKE_KEY);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(FAKE_KEY);

    await page.getByTestId('record-toggle').click();
    const recording = JSON.stringify(await page.evaluate(() => window.__lab!.recording!()));
    expect(recording.length).toBeGreaterThan(200);
    expect(recording).not.toContain(FAKE_KEY);
    for (const button of ['save-json', 'save-summary']) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId(button).click(),
      ]);
      expect(readFileSync((await download.path())!, 'utf8')).not.toContain(FAKE_KEY);
    }
    await expect(page.getByTestId('session-summary')).not.toHaveValue(new RegExp(FAKE_KEY));
    expect(await page.evaluate(() => sessionStorage.getItem('map-lab.recording.v1'))).not.toContain(
      FAKE_KEY,
    );
    expect(logged.join('\n')).not.toContain(FAKE_KEY);
  });

  test('can be removed from the Settings page of the command menu, with any input', async ({
    page,
  }) => {
    await withKey(page);
    await openStage(page, 'list', { input: 'switch2' });
    const row = (label: string) => page.getByTestId('menu').getByRole('button', { name: label });
    await row('Settings').click();
    await expect(row('Basemap key')).toContainText('In use');
    await row('Basemap key').click();
    await expect(row('Change the key')).toBeVisible();
    await row('Remove the key').click();
    expect(await probe.lastSaid(page)).toContain('The key was removed');
    expect(await storedChoice(page)).toEqual({ choice: 'none' });
    await expect(row('Enter a key')).toBeVisible();
    await expect(row('Remove the key')).toHaveCount(0);
  });

  test('can be changed or removed from the link in the footer, which comes back to the page', async ({
    page,
  }) => {
    await withKey(page);
    await openStage(page, 'arrow-picker', { input: 'switch2' });
    const stage = page.url();
    await page.getByTestId('key-link').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Basemap key' })).toBeVisible();
    await expect(page.getByTestId('key-in-use')).toBeVisible();
    await page.getByRole('button', { name: 'Remove the key and continue without basemap' }).click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    expect(page.url()).toBe(stage);
    expect(await storedChoice(page)).toEqual({ choice: 'none' });
    await expect(page.locator('footer')).toContainText('Basemap: none');
  });

  test('the key page only goes back to an address inside the site', async ({ page }) => {
    await page.goto('/basemap-key/?return=' + encodeURIComponent('//example.org/'));
    await page.getByRole('button', { name: 'Continue without basemap' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Accessible Map Navigation Lab' }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
  });
});

test.describe('a key the basemap service accepts', () => {
  test('goes to the map, which draws with a basemap; removing it takes the basemap off', async ({
    page,
  }) => {
    await withKey(page);
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    const asked: URL[] = [];
    // The basemap service, answered here with an empty style: nothing to draw, nothing refused.
    await page.route(BASEMAP_SERVICE, async (route) => {
      asked.push(new URL(route.request().url()));
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
      });
    });
    await openStage(page, 'reading-order', { map: 'on' });
    const map = page.locator('.map-view');
    await expect(map).toHaveAttribute('data-map-state', 'ready', { timeout: 45_000 });
    await expect(map).toHaveAttribute('data-basemap', 'on');
    await expect(page.getByTestId('basemap-note')).toBeHidden();
    expect(await storedChoice(page)).toEqual({ choice: 'key', key: FAKE_KEY });
    // The key went to the basemap service and to no one else.
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0]!.searchParams.get('token')).toBe(FAKE_KEY);
    // Removing the key from the menu takes the basemap off at once.
    const row = (label: string) => page.getByTestId('menu').getByRole('button', { name: label });
    await row('Settings').click();
    await row('Basemap key').click();
    await row('Remove the key').click();
    await expect(map).toHaveAttribute('data-basemap', 'none');
    expect(logged.join('\n')).not.toContain(FAKE_KEY);
  });
});

test.describe('a key the basemap service will not take', () => {
  test('refused: a plain message, the key is removed, and the stage carries on', async ({
    page,
  }) => {
    await withKey(page);
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    const asked: string[] = [];
    await page.route(BASEMAP_SERVICE, async (route) => {
      asked.push(route.request().url());
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 401, message: 'Invalid token.' } }),
      });
    });
    await openStage(page, 'reading-order', { map: 'on' });
    await expect(page.getByTestId('basemap-note')).toHaveText(
      'The basemap key was not accepted by the basemap service, so it was removed. ' +
        'The map shows the county layers without a basemap.',
    );
    expect(await storedChoice(page)).toEqual({ choice: 'none' });
    expect(await probe.lastSaid(page)).toContain('The basemap key was not accepted');
    // The service was asked once, and the refused key was never given to the map.
    expect(asked).toHaveLength(1);
    await expect(page.locator('.map-view')).toHaveAttribute('data-basemap', 'rejected');
    // The stage works, and the map still draws the county layers.
    await page.keyboard.press('ArrowRight');
    expect((await probe.lastResult(page))?.kind).toBe('cell');
    await expect(page.locator('.map-view')).toHaveAttribute('data-map-state', 'ready', {
      timeout: 45_000,
    });
    expect(logged.join('\n')).not.toContain(FAKE_KEY);
    expect(asked).toHaveLength(1);
  });

  test('no answer: a plain message, the key is kept for the next page, and the stage carries on', async ({
    page,
  }) => {
    await withKey(page);
    await page.route(BASEMAP_SERVICE, (route) => route.abort());
    await openStage(page, 'list', { map: 'on' });
    await expect(page.getByTestId('basemap-note')).toContainText(
      'The basemap service could not be reached.',
    );
    expect(await storedChoice(page)).toEqual({ choice: 'key', key: FAKE_KEY });
    await page.keyboard.press('ArrowDown');
    expect((await probe.lastResult(page))?.kind).toBe('moved');
  });

  test('on an example page the message is shown under the map', async ({ page }) => {
    await withKey(page);
    await page.route(BASEMAP_SERVICE, (route) => route.fulfill({ status: 403, body: '{}' }));
    await page.goto('/example-page/?mode=reading-order');
    await expect(page.getByTestId('basemap-note')).toContainText('was not accepted');
    expect(await storedChoice(page)).toEqual({ choice: 'none' });
  });
});

test.describe('a public site', () => {
  const pages = [
    '/',
    '/modes/reading-order/?scenario=starter',
    '/example-page/?mode=list&map=off',
    '/modes/list/stage/?scenario=starter&map=off',
    '/basemap-key/',
    '/no-such-page',
  ];

  test('every page asks search engines to stay away, and says what the site is', async ({
    page,
  }) => {
    for (const address of pages) {
      await page.goto(address);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
      await expect(page.locator('footer')).toContainText(
        'A personal, exploratory project. It is not an official County of San Mateo website',
      );
    }
  });

  test('pages make no request to anyone else', async ({ page, baseURL }) => {
    const elsewhere: string[] = [];
    const own = new URL(baseURL!).origin;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== own) elsewhere.push(request.url());
    });
    for (const address of pages) {
      await page.goto(address);
      await page.waitForLoadState('networkidle');
    }
    await openStage(page, 'arrow-picker');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForLoadState('networkidle');
    expect(elsewhere).toEqual([]);
  });

  test('with the map drawn and no key, requests go to the ArcGIS SDK only, never the basemap service', async ({
    page,
    baseURL,
  }) => {
    const hosts = new Set<string>();
    const own = new URL(baseURL!).origin;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== own) hosts.add(url.hostname);
    });
    await openStage(page, 'reading-order', { map: 'on' });
    await expect(page.locator('.map-view')).toHaveAttribute('data-map-state', 'ready', {
      timeout: 45_000,
    });
    await expect(page.locator('.map-view')).toHaveAttribute('data-basemap', 'none');
    await page.waitForLoadState('networkidle');
    for (const host of hosts) {
      expect(host, 'only the ArcGIS SDK may be asked').toMatch(/(^|\.)arcgis\.com$/);
      expect(host).not.toMatch(/basemap/);
    }
  });
});
