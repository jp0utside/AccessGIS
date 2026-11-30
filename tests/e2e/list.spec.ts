// The list mode in the browser: the list as real page content, the view toggle, and one task
// per input profile (docs/DESIGN.md section 5.4).

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { Presser, TARGET, libraries, openStage, probe, reportInputs } from './helpers';

const current = (page: Page) => page.locator('[data-testid="list"] li[aria-current="true"]');
const views = (page: Page) => page.getByTestId('stage-views');

test.describe('list mode on the stage', () => {
  test('the list is real page content: a heading per group and numbered items', async ({
    page,
  }) => {
    await openStage(page, 'list');
    const list = page.getByTestId('list');
    await expect(list).toBeVisible();
    await expect(list.getByRole('heading', { level: 2 })).toHaveText('Libraries, in reading order');
    // Headings by city, which a screen reader can jump between outside the map.
    const headings = list.getByRole('heading', { level: 3 });
    await expect(headings.first()).toHaveText('Daly City');
    expect(await headings.count()).toBeGreaterThan(10);
    await expect(list.getByRole('listitem')).toHaveCount(34);
    await expect(list.getByRole('listitem').nth(1)).toHaveText(
      'John Daly Branch Library, 1.3 miles east of the previous',
    );
    // Numbering runs on from group to group.
    expect(await list.getByRole('list').nth(1).getAttribute('start')).toBe('4');
    // One item is the current one, and it wears the focus standard.
    await expect(current(page)).toHaveCount(1);
    await expect(current(page)).toHaveText('Westlake Branch Library');
    const style = await current(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return { background: s.backgroundColor, color: s.color, shadow: s.boxShadow };
    });
    expect(style.background).toBe('rgb(255, 221, 0)');
    expect(style.color).toBe('rgb(11, 12, 12)');
    expect(style.shadow).toContain('rgb(11, 12, 12)');
    // The other modes do not show a list.
    await openStage(page, 'reading-order');
    await expect(page.getByTestId('list')).toBeHidden();
    await expect(views(page)).not.toHaveAttribute('data-list-view');
  });

  test('keys move the current item; a click on a line goes there', async ({ page }) => {
    await openStage(page, 'list');
    await page.keyboard.press('ArrowDown');
    await expect(current(page)).toHaveText(/^John Daly Branch Library/);
    await expect(page.getByTestId('caption')).toHaveText(
      'John Daly Branch Library, 1.3 miles east of the previous. 2 of 34.',
    );
    await page.keyboard.press('PageDown');
    await expect(current(page)).toHaveText(/^Brisbane Library/);
    await expect(page.getByTestId('caption')).toHaveText(
      /^Brisbane, 1 library\. Brisbane Library, /,
    );
    await page
      .getByTestId('list')
      .getByText(/^Belmont Library/)
      .click();
    expect(await probe.focus(page)).toMatchObject({ label: TARGET });
    await expect(current(page)).toHaveText(/^Belmont Library/);
    await expect(current(page)).toBeInViewport();
    const log = await probe.log(page);
    expect(log[log.length - 1]).toMatchObject({
      command: 'focus.jumpTo',
      source: { input: 'pointer' },
    });
    await expect(page.getByTestId('panel')).toContainText('Belmont Library');
    // The list can be scrolled with the keyboard, and typing there does not drive the map.
    await page.getByRole('group', { name: 'List items' }).focus();
    await page.keyboard.press('ArrowDown');
    expect(await probe.inputCount(page)).toBe(3);
  });

  test('V switches between list and map, list only and map only, keeping the place', async ({
    page,
  }) => {
    await openStage(page, 'list', { map: 'on' });
    await page.keyboard.press('ArrowDown');
    await expect(views(page)).toHaveAttribute('data-list-view', 'both');
    await expect(page.locator('.map-view')).toBeVisible();
    await page.keyboard.press('v');
    await expect(views(page)).toHaveAttribute('data-list-view', 'list');
    await expect(page.locator('.map-view')).toBeHidden();
    await expect(page.getByText('The map is hidden. The list is shown.')).toBeVisible();
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByTestId('caption')).toHaveText(
      'List only. The map is hidden. Still on John Daly Branch Library.',
    );
    // Focus stays on the map's frame, which still takes the keys.
    await expect(page.getByTestId('map-host')).toBeFocused();
    await page.keyboard.press('v');
    await expect(views(page)).toHaveAttribute('data-list-view', 'map');
    await expect(page.getByTestId('list')).toBeHidden();
    await expect(page.locator('.map-view')).toBeVisible();
    expect(await probe.focus(page)).toMatchObject({ label: 'John Daly Branch Library' });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('v');
    await expect(views(page)).toHaveAttribute('data-list-view', 'both');
    await expect(current(page)).toHaveText(/^Bayshore Library/);
    await expect(page).not.toHaveURL(/view=/);
    // The view is also a row of the settings page.
    await page.keyboard.press('s');
    await page.getByTestId('menu').getByRole('button', { name: 'List mode shows' }).click();
    await expect(views(page)).toHaveAttribute('data-list-view', 'list');
    await page.getByTestId('menu').getByRole('button', { name: 'List headers' }).click();
    await expect(page.getByTestId('list').getByRole('heading', { level: 3 }).first()).toHaveText(
      /^Cell 1 of 10: /,
    );
  });

  test('on an example page the list sits with the embedded map', async ({ page }) => {
    await page.goto('/example-page?mode=list&map=off');
    const embed = page.getByTestId('embedded-map');
    await expect(embed).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('list')).toBeHidden();
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('list').getByRole('listitem')).toHaveCount(34);
    await page.keyboard.press('ArrowDown');
    await expect(current(page)).toHaveText(/^John Daly Branch Library/);
    // A click on a line does not leave the map.
    await page
      .getByTestId('list')
      .getByText(/^Belmont Library/)
      .click();
    await expect(embed).toHaveAttribute('data-active', 'true');
    expect(await probe.focus(page)).toMatchObject({ label: TARGET });
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Escape');
    await expect(embed).toHaveAttribute('data-active', 'false');
    await expect(page.getByTestId('list')).toBeHidden();
  });
});

// One task per input profile: reach Belmont Library from the top of the list.
test.describe('list: reach Belmont Library', () => {
  const expectAtTarget = async (page: Page): Promise<void> => {
    expect(await probe.focus(page)).toMatchObject({ layerId: 'libraries', label: TARGET });
    await expect(current(page)).toHaveText(/^Belmont Library/);
  };
  const atTarget = async (page: Page): Promise<boolean> =>
    (await probe.focus(page))?.label === TARGET;

  test('keyboard', async ({ page }, info) => {
    await openStage(page, 'list', { input: 'keyboard' });
    const keys = new Presser(page);
    // Belmont has one library, so it is the first item under its header.
    for (let i = 0; i < 30 && !(await atTarget(page)); i++) await keys.press('PageDown');
    await expectAtTarget(page);
    expect(await probe.lastSaid(page)).toMatch(
      /^Belmont, 1 library\. Belmont Library, .+ of the previous\. 23 of 34\.$/,
    );
    const position = libraries.order.sequences.reading.order.indexOf(6) + 1;
    expect(position).toBe(23);
    expect(keys.count).toBeLessThan(position - 1);
    await reportInputs(page, info, 'list (reading), keyboard', keys);
  });

  test('two switches', async ({ page }, info) => {
    await openStage(page, 'list', { input: 'switch2' });
    const keys = new Presser(page);
    // Switch 2 opens the menu on "Next header"; switch 2 again takes it.
    for (let i = 0; i < 30 && !(await atTarget(page)); i++) {
      await keys.press('Enter');
      await keys.press('Enter');
    }
    await expectAtTarget(page);
    const log = await probe.log(page);
    expect(new Set(log.map((e) => e.source?.input))).toEqual(new Set(['switch2']));
    await reportInputs(page, info, 'list (reading), two switches', keys);
  });

  test('one switch', async ({ page }, info) => {
    await openStage(page, 'list', { input: 'switch1', query: { scan: '2000' } });
    const keys = new Presser(page);
    // The switch opens the menu on "Next header"; pressed again at once, it takes it.
    for (let i = 0; i < 30 && !(await atTarget(page)); i++) {
      await keys.press('Space');
      await keys.press('Space');
    }
    await expectAtTarget(page);
    // The scan would carry the focus on: one more press stops on the item.
    await keys.press('Space');
    await expect(page.getByTestId('menu')).toHaveAttribute('data-open', 'true');
    await expectAtTarget(page);
    await reportInputs(page, info, 'list (reading), one switch', keys);
  });
});
