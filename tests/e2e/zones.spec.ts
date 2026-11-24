// Zone navigation in the browser: up and down the hierarchy with the keyboard and from the
// command menu, in the starter and the nested scenario (docs/DESIGN.md section 12.5).

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { openStage, probe } from './helpers';

test.describe('zone navigation', () => {
  test('keyboard: U goes up to the zone, I goes in, and the level is said', async ({ page }) => {
    await openStage(page, 'reading-order', { query: { start: '6' } });
    await page.keyboard.press('u');
    expect(await probe.focus(page)).toMatchObject({ layerId: 'cities', label: 'Belmont' });
    await expect(page.getByTestId('caption')).toHaveText(
      /^Belmont, city or community, \d of 5 in District 2\.$/,
    );
    await expect(page.getByTestId('panel')).toContainText('Belmont');
    await page.keyboard.press('u');
    await expect(page.getByTestId('caption')).toHaveText(
      /^District 2, \d of 5 supervisor districts\.$/,
    );
    await page.keyboard.press('i');
    await expect(page.getByTestId('caption')).toHaveText(
      /, city or community, 1 of 5 in District 2\. Also inside District 2: 5 zip code areas\.$/,
    );
    // Stepping stays inside the district.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('caption')).toContainText('2 of 5.');
    expect(await probe.inputCount(page)).toBe(4);
    // The key tables on the explainer page list both keys.
    await page.goto('/modes/reading-order?scenario=starter');
    const table = page.getByRole('table').first();
    await expect(table.getByRole('row').filter({ hasText: 'Up: to the zone' })).toHaveCount(1);
    await expect(table.getByRole('row').filter({ hasText: 'In: to the places' })).toHaveCount(1);
  });

  test('two switches: the command menu goes up, and into a chosen kind of place', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker', {
      input: 'switch2',
      query: { layer: 'cities', start: '27' },
    });
    const menu = page.getByTestId('menu');
    await menu.getByRole('button', { name: 'Go inside this zone' }).click();
    await expect(menu.getByRole('heading')).toHaveText('Go inside this zone');
    await expect(menu.getByRole('button')).toHaveText([
      'Back',
      'Libraries1',
      'Caltrain stations1',
      'Zip code points1',
    ]);
    await menu.getByRole('button', { name: 'Libraries' }).click();
    expect(await probe.focus(page)).toMatchObject({ label: 'Belmont Library' });
    await expect(page.getByTestId('caption')).toHaveText(
      /^Belmont Library, library, 1 of 1 in Belmont\. Also inside Belmont: /,
    );
    await menu.getByRole('button', { name: 'Go up to the zone this is in' }).click();
    expect(await probe.focus(page)).toMatchObject({ layerId: 'cities', label: 'Belmont' });
  });

  test('the nested scenario: a census tract leads into its block groups', async ({ page }) => {
    await openStage(page, 'reading-order', { scenario: 'nested' });
    await expect(page.getByTestId('caption')).toHaveText(/^Reading order\. 173 census tracts in /);
    await expect(page.locator('.stage-bar .chip')).toHaveText('Nested');
    await page.keyboard.press('Enter');
    const tract = (await probe.focus(page))!;
    expect(tract.layerId).toBe('census-tracts');
    await page.keyboard.press('i');
    expect((await probe.focus(page))!.layerId).toBe('block-groups');
    await expect(page.getByTestId('caption')).toContainText(', block group, 1 of ');
    await expect(page.getByTestId('caption')).toContainText(' in ' + tract.label + '.');
    await page.keyboard.press('u');
    expect(await probe.focus(page)).toMatchObject({ layerId: 'census-tracts', id: tract.id });
    // The data is attributed with its own snapshot date.
    await expect(page.locator('.attribution')).toContainText('Data: County of San Mateo.');
    await page.locator('.attribution summary').click();
    await expect(page.locator('.attribution li')).toHaveText([
      'Census Tracts',
      'Census Block Groups',
    ]);
  });

  test('the nested scenario passes the accessibility scan, and is linked from the explainer', async ({
    page,
  }) => {
    const scan = async (): Promise<void> => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    };
    await page.goto('/modes/arrow-picker?scenario=starter');
    const scenarios = page.getByTestId('scenarios');
    await expect(scenarios.getByRole('listitem').first()).toContainText('(current)');
    await scenarios.getByRole('link', { name: /^Nested/ }).click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\?scenario=nested$/);
    await expect(page.locator('.chip')).toHaveText('Nested');
    await scan();
    await page.getByTestId('open-stage').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await page.waitForFunction(() => window.__lab && window.__lab.mapState() !== 'loading', null, {
      timeout: 45_000,
    });
    await page.keyboard.press('i');
    expect((await probe.focus(page))!.layerId).toBe('block-groups');
    await scan();
  });
});
