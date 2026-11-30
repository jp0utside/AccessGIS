// Find and filter on the stage (docs/DESIGN.md section 13.3): the filter that is always in
// sight, the filter in the page address, and the "Find by name" field.

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openStage, probe, readData } from './helpers';
import type { FiltersFile } from '../../src/data/types';

const cities = readData<FiltersFile>('wells', 'filters.json').zones.find(
  (z) => z.layerId === 'cities',
)!;
const WOODSIDE = cities.values.find((v) => v.label === 'Woodside')!;

const row = (page: Page, name: string | RegExp) =>
  page.getByTestId('menu').getByRole('button', { name });
const noViolations = async (page: Page): Promise<void> => {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
};

test.describe('filter', () => {
  test('is chosen from the menu, shown on the stage, kept in the address, and cleared', async ({
    page,
  }) => {
    await openStage(page, 'list', { scenario: 'wells' });
    const state = page.getByTestId('filter-state');
    const clear = page.getByTestId('filter-clear');
    await expect(state).toHaveText('None. Set one from the command menu.');
    await expect(clear).toBeVisible();
    await expect(clear).toBeDisabled();

    await row(page, 'Filter').click();
    await row(page, 'In a city or community').click();
    // 45 cities: a group first, then the city.
    await row(page, / to Woodside/).click();
    await row(page, 'Woodside').click();
    await expect(state).toHaveText('in Woodside, 108 of 5,673 wells.');
    await expect(clear).toBeEnabled();
    expect(await probe.lastSaid(page)).toMatch(/^Filter: in Woodside, 108 of 5,673 wells\. /);
    await expect(page).toHaveURL(new RegExp('filter=zone%3Acities%3A' + WOODSIDE.id));
    await expect(page.getByTestId('list').locator('li')).toHaveCount(108);
    await noViolations(page);

    // The address brings the filter back, and the first announcement says it.
    await page.reload();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(state).toHaveText('in Woodside, 108 of 5,673 wells.');
    expect((await probe.said(page))[0]).toMatch(
      /^List\. Filter: in Woodside, 108 of 5,673 wells\. /,
    );
    await expect(page.getByTestId('list').locator('li')).toHaveCount(108);

    // Another mode opens with the same filter.
    await page.getByTestId('mode-selector').getByRole('button', { name: 'Reading order' }).click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(state).toHaveText('in Woodside, 108 of 5,673 wells.');
    expect((await probe.said(page))[0]).toMatch(
      /^Reading order\. Filter: in Woodside, 108 of 5,673 wells\. 108 wells in \d+ cells/,
    );

    // "Clear the filter" is the same command the menu runs, and is counted as an input.
    await clear.click();
    await expect(state).toHaveText('None. Set one from the command menu.');
    await expect(page).not.toHaveURL(/filter=/);
    expect(await probe.lastSaid(page)).toMatch(/^Filter cleared\. 5,673 wells\./);
    const log = await probe.log(page);
    expect(log[log.length - 1]).toMatchObject({
      command: 'filter.clear',
      source: { input: 'pointer' },
    });
  });

  test('two switches set a filter with nothing typed', async ({ page }) => {
    await openStage(page, 'arrow-picker', { input: 'switch2', scenario: 'starter' });
    const onRow = async (name: RegExp): Promise<void> => {
      for (let i = 0; i < 40; i++) {
        const said = await probe.lastSaid(page);
        if (name.test(said)) return;
        await page.keyboard.press('Space');
      }
      throw new Error('The scan never reached ' + name);
    };
    // The stop after the last arrow opens the menu.
    await onRow(/^Command menu\. Select to open it\./);
    await page.keyboard.press('Enter');
    for (const step of [/Filter: None\./, /^In a supervisor district/, /^District 3/]) {
      await onRow(step);
      await page.keyboard.press('Enter');
    }
    await expect(page.getByTestId('filter-state')).toHaveText(
      /^in District 3, \d+ of 34 libraries\.$/,
    );
    for (const entry of await probe.log(page)) {
      if (entry.source) expect(['switch1', 'switch2']).toContain(entry.source.input);
    }
  });

  test('a task can start filtered: the filter in the address stays on when the task starts', async ({
    page,
  }) => {
    await openStage(page, 'list', {
      scenario: 'wells',
      query: { filter: 'zone:cities:' + WOODSIDE.id, task: 'large-layer' },
    });
    await expect(page.getByTestId('filter-state')).toHaveText('in Woodside, 108 of 5,673 wells.');
    await page.getByTestId('task-start').click();
    await expect(page.getByTestId('task-result')).toHaveText('The task is running.');
    await expect(page.getByTestId('filter-state')).toHaveText('in Woodside, 108 of 5,673 wells.');
    await expect(page.getByTestId('list').locator('li')).toHaveCount(108);
    // The task's start is in Half Moon Bay, which the filter leaves out: the list starts
    // at its first line.
    expect(await probe.lastSaid(page)).toMatch(/1 of 108\.$/);
  });

  test('a filter the layer does not have is ignored, and the stage still opens', async ({
    page,
  }) => {
    await openStage(page, 'reading-order', { query: { filter: 'zone:cities:99999' } });
    await expect(page.getByTestId('filter-state')).toHaveText(
      'None. Set one from the command menu.',
    );
    await expect(page).not.toHaveURL(/filter=/);
  });
});

test.describe('find by name', () => {
  test('is a combobox: Slash moves to it, typing lists places, Enter jumps to one', async ({
    page,
  }) => {
    await openStage(page, 'reading-order', { scenario: 'wells' });
    const field = page.getByRole('combobox', { name: 'Find by name' });
    const list = page.getByRole('listbox', { name: 'Places found' });
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await expect(field).toHaveAttribute('aria-autocomplete', 'list');
    await expect(field).toHaveAttribute('aria-controls', 'stage-find-list');
    await expect(list).toBeHidden();

    await page.keyboard.press('/');
    await expect(field).toBeFocused();
    expect(await probe.lastSaid(page)).toMatch(/^Find by name\. 5673 wells to search\./);

    await page.keyboard.type('453');
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(list).toBeVisible();
    const options = list.getByRole('option');
    await expect(options.first()).toHaveText('Well 453');
    // The first result is picked as you type, and the field points at it.
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveAttribute('aria-activedescendant', 'stage-find-option-0');
    await expect
      .poll(() => probe.lastSaid(page))
      .toMatch(/^\d+ results, the first 8 listed\. Well 453\.$/);
    await noViolations(page);

    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveAttribute('aria-activedescendant', 'stage-find-option-1');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');

    // The focus is on Well 453, and back on the map.
    await expect(page.getByTestId('map-host')).toBeFocused();
    expect(await probe.focus(page)).toMatchObject({ layerId: 'wells', label: 'Well 453' });
    expect(await probe.lastSaid(page)).toMatch(/^Well 453, in Woodside\./);
    await expect(field).toHaveValue('');
    await expect(list).toBeHidden();
    const log = await probe.log(page);
    // The jump is logged with the keys the search took. (Its data was loaded first, so its
    // result is the entry after it.)
    expect(log.find((entry) => entry.source?.input === 'find')).toMatchObject({
      command: 'focus.jumpTo',
      source: { input: 'find', presses: 6 },
    });
    expect(log[log.length - 1]).toMatchObject({
      command: 'focus.jumpTo',
      result: { kind: 'moved' },
    });
    // Slash, then 4, 5, 3, Down, Up and Enter.
    expect(await probe.inputCount(page)).toBe(7);
    // The map's keys work from there.
    await page.keyboard.press('ArrowRight');
    expect((await probe.lastResult(page))?.kind).toBe('moved');
  });

  test('Escape closes the results, then goes back to the map, and never leaves the stage', async ({
    page,
  }) => {
    await openStage(page, 'list');
    await page.keyboard.press('/');
    await page.keyboard.type('lib');
    const list = page.getByRole('listbox', { name: 'Places found' });
    await expect(list).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(page.getByRole('combobox', { name: 'Find by name' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('map-host')).toBeFocused();
    await expect(page).toHaveURL(/\/stage\/\?/);
    // Only now does Escape leave.
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/modes\/list\/\?scenario=starter$/);
  });

  test('a result can be clicked, and the menu has "Find by name" for a pointer or a switch', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker');
    await row(page, 'Find by name').click();
    const field = page.getByRole('combobox', { name: 'Find by name' });
    await expect(field).toBeFocused();
    await field.fill('belmont');
    await page.getByRole('option', { name: 'Belmont Library' }).click();
    expect(await probe.focus(page)).toMatchObject({ label: 'Belmont Library' });
    await expect(page.getByTestId('map-host')).toBeFocused();
  });

  test('with a filter on, finds only what passes it', async ({ page }) => {
    await openStage(page, 'list', {
      scenario: 'wells',
      query: { filter: 'zone:cities:' + WOODSIDE.id },
    });
    await page.keyboard.press('/');
    expect(await probe.lastSaid(page)).toMatch(/^Find by name\. 108 wells to search\./);
    await page.keyboard.type('1251');
    // Well 1251 is in Half Moon Bay.
    await expect.poll(() => probe.lastSaid(page)).toBe('No wells match.');
    await expect(page.getByRole('listbox', { name: 'Places found' })).toBeHidden();
  });

  test('the focus region has no place in focus, so its field is off and says why', async ({
    page,
  }) => {
    await openStage(page, 'focus-region');
    await expect(page.getByRole('combobox', { name: 'Find by name' })).toBeDisabled();
    await expect(page.getByTestId('find')).toContainText('nothing to find here');
    await page.keyboard.press('/');
    expect((await probe.lastResult(page))?.kind).toBe('blocked');
    await expect(page.getByTestId('map-host')).toBeFocused();
    await noViolations(page);
  });
});
