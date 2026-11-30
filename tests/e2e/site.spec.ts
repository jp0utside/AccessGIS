// Routes, the stage, the embedded map and accessibility scans.

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { continueWithoutBasemap, expect, test } from './fixtures';
import { MODES, mockCountyService, openStage, probe } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function expectNoViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const summary = results.violations.map(
    (v) => v.id + ': ' + v.help + ' (' + v.nodes.map((n) => n.target.join(' ')).join('; ') + ')',
  );
  expect(summary).toEqual([]);
}

const mapSettled = (page: Page) =>
  page.waitForFunction(() => window.__lab && window.__lab.mapState() !== 'loading', null, {
    timeout: 45_000,
  });

test.describe('accessibility scans (axe-core, WCAG 2.1 A and AA)', () => {
  test('home page', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Accessible Map Navigation Lab',
    );
    await expectNoViolations(page);
  });

  test('page not found', async ({ page }) => {
    await page.goto('/nowhere');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await expectNoViolations(page);
  });

  for (const mode of MODES) {
    test(mode + ': explainer page', async ({ page }) => {
      await page.goto('/modes/' + mode + '?scenario=starter');
      await expect(page.getByTestId('open-stage')).toBeVisible();
      await expectNoViolations(page);
    });

    test(mode + ': test stage, with the map drawn', async ({ page }) => {
      await mockCountyService(page);
      await openStage(page, mode, { map: 'on' });
      await mapSettled(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await expectNoViolations(page);
    });

    test(mode + ': test stage with one switch and its scan controls', async ({ page }) => {
      await mockCountyService(page);
      await openStage(page, mode, { input: 'switch1', query: { scan: '6000' } });
      await expect(page.getByTestId('scan-pause')).toBeVisible();
      await expectNoViolations(page);
    });

    test(mode + ': example page, before and after entering the map', async ({ page }) => {
      await mockCountyService(page);
      await page.goto('/example-page?mode=' + mode);
      await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-ready', 'true');
      await mapSettled(page);
      await expectNoViolations(page);
      await page.getByTestId('map-host').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-active', 'true');
      await expectNoViolations(page);
    });
  }
});

test.describe('routes', () => {
  test('home links to every mode, and the explainer opens the stage', async ({ page }) => {
    await page.goto('/');
    for (const label of ['Focus region', 'Reading order', 'Arrow picker']) {
      await expect(page.getByRole('heading', { level: 3, name: label })).toBeVisible();
    }
    await page.getByRole('heading', { level: 3, name: 'Reading order' }).getByRole('link').click();
    await expect(page).toHaveURL(/\/modes\/reading-order\/\?scenario=starter$/);
    // One table of keys for each input profile.
    await expect(page.getByRole('table')).toHaveCount(3);
    await page.getByTestId('open-stage').click();
    await expect(page).toHaveURL(/\/modes\/reading-order\/stage\/\?/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  });

  test('pages say they are not an official county site and carry no county logo', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('contentinfo')).toContainText(
      'not an official County of San Mateo website',
    );
    await expect(page.locator('img')).toHaveCount(0);
  });

  test('the old segmentation routes redirect to reading order and keep the query', async ({
    page,
  }) => {
    await page.goto('/modes/segmentation?scenario=starter');
    await expect(page).toHaveURL(/\/modes\/reading-order\/\?scenario=starter$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reading order');
    await page.goto('/modes/segmentation/stage?scenario=starter&map=off&input=switch2');
    await expect(page).toHaveURL(/\/modes\/reading-order\/stage\/\?.*input=switch2/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await page.goto('/example-page?mode=segmentation&map=off');
    await expect(page).toHaveURL(/example-page\/\?mode=reading-order&map=off$/);
    // Milestone 1's direction mode was replaced by the arrow picker.
    await page.goto('/modes/direction/stage?scenario=starter&map=off');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/stage\/\?/);
  });

  test('an unknown mode is a not-found page', async ({ page }) => {
    await page.goto('/modes/teleport/stage');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  });
});

test.describe('test stage', () => {
  for (const mode of MODES) {
    test(mode + ': fills the screen, hides other content, and Escape leaves', async ({ page }) => {
      await openStage(page, mode);
      // Nothing but the stage and the announcer is on the page.
      const others = await page.evaluate(() =>
        [...document.body.children]
          .filter((el) => !(el instanceof HTMLScriptElement) && el.tagName !== 'NOSCRIPT')
          .flatMap((el) => (el.id === 'app' ? [...el.children] : [el]))
          .filter((el) => !el.matches('[data-testid="stage"], [data-announcer]'))
          .map((el) => el.tagName),
      );
      expect(others).toEqual([]);
      await expect(page.getByRole('navigation')).toHaveCount(0);
      const box = await page.getByTestId('stage').boundingBox();
      const viewport = page.viewportSize()!;
      expect(box).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
      // The map is an application region with a name.
      const host = page.getByTestId('map-host');
      await expect(host).toHaveAttribute('role', 'application');
      await expect(host).toHaveAttribute('aria-label', /Escape leaves the map/);
      // The entry announcement is in the announcer's live region and in the caption.
      await expect(page.locator('[data-announcer-region="polite"]')).not.toBeEmpty();
      await expect(page.locator('[aria-live]')).toHaveCount(2);
      await page.keyboard.press('Escape');
      await expect(page).toHaveURL(new RegExp('/modes/' + mode + '/\\?scenario=starter$'));
    });
  }

  test('Escape leaves from the controls too, and so does the leave link', async ({ page }) => {
    await openStage(page, 'arrow-picker');
    await page.getByLabel('Verbosity').focus();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/\?scenario=starter$/);
    await openStage(page, 'arrow-picker');
    await page.getByTestId('leave-stage').click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/\?scenario=starter$/);
  });

  test('Escape closes one thing at a time: settings, then the menu, then the stage', async ({
    page,
  }) => {
    await openStage(page, 'reading-order');
    const menu = page.getByTestId('menu');
    await page.keyboard.press('m');
    await menu.getByRole('button', { name: 'Settings' }).click();
    await expect(menu.getByRole('heading')).toHaveText('Settings');
    // From the map: back to the menu, then the menu closes, and the stage is still there.
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('heading')).toHaveText('Command menu');
    await expect(menu).toHaveAttribute('data-open', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('data-open', 'false');
    await expect(page.getByTestId('caption')).toHaveText('Menu closed.');
    await expect(page).toHaveURL(/\/stage\/\?/);
    await expect(page.getByTestId('map-host')).toHaveAttribute('role', 'application');
    // The same from the stage controls and from a row of the menu card.
    await page.keyboard.press('s');
    await expect(menu).toHaveAttribute('data-open', 'true');
    await page.getByLabel('Verbosity').focus();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('data-open', 'false');
    await expect(page).toHaveURL(/\/stage\/\?/);
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('m');
    await menu.getByRole('button', { name: 'Help' }).focus();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('data-open', 'false');
    await expect(page).toHaveURL(/\/stage\/\?/);
    // Every Escape was logged as the command it ran.
    const escapes = (await probe.log(page)).filter((e) => e.source?.input === 'Escape');
    expect(escapes.map((e) => e.command)).toEqual([
      'menu.select',
      'menu.close',
      'menu.close',
      'menu.close',
    ]);
    // With nothing open, Escape leaves.
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/modes\/reading-order\/\?scenario=starter$/);
  });

  test('the explainer key tables say what Escape does in each place', async ({ page }) => {
    await page.goto('/modes/arrow-picker?scenario=starter');
    for (const table of await page.getByRole('table').all()) {
      const rows = table.getByRole('row').filter({ hasText: 'Escape' });
      await expect(rows).toHaveText([
        'EscapeGo back one page, or close the menuIn the command menu',
        'EscapeLeave the mapWhen the menu is closed',
      ]);
    }
  });

  test('a stage can start at a given feature of a given layer', async ({ page }) => {
    await mockCountyService(page);
    const query = { layer: 'libraries', start: '6' };
    await openStage(page, 'reading-order', { query });
    expect(await probe.focus(page)).toMatchObject({ layerId: 'libraries', id: 6 });
    await expect(page.getByTestId('caption')).toContainText('Starting at Belmont Library');
    await openStage(page, 'arrow-picker', { query });
    expect(await probe.focus(page)).toMatchObject({ label: 'Belmont Library' });
    await expect(page.getByTestId('panel')).toContainText('Belmont Library');
    // Another mode chosen on the stage starts at the same feature.
    await page.getByTestId('mode-selector').getByRole('button', { name: 'Focus region' }).click();
    await expect(page).toHaveURL(/\/modes\/focus-region\/stage\/\?.*start=6/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('caption')).toContainText('centered on Belmont Library');
    // The region is on Belmont: listing what is inside finds it without a move.
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toContainText('Belmont Library');
    // A layer alone changes the focus layer.
    await openStage(page, 'arrow-picker', { query: { layer: 'cities', start: '27' } });
    expect(await probe.focus(page)).toMatchObject({ layerId: 'cities', label: 'Belmont' });
  });

  test('two switches: a place with many arrows is scanned by direction first', async ({ page }) => {
    await openStage(page, 'arrow-picker', {
      input: 'switch2',
      query: { layer: 'cities', start: '55' },
    });
    await expect(page.getByTestId('panel')).toContainText('Arrows25');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('caption')).toHaveText('North, 8 places. Direction 1 of 6.');
    await expect(page.getByTestId('panel')).toContainText('Direction 1 of 6');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toHaveText(/Arrow 1 of 8 to the north\.$/);
    await page.keyboard.press('Enter');
    expect((await probe.lastResult(page))?.kind).toBe('moved');
    expect(await probe.inputCount(page)).toBe(3);
    // The setting is in the menu and in the address.
    await page.getByTestId('menu').getByRole('button', { name: 'Settings' }).click();
    await page
      .getByTestId('menu')
      .getByRole('button', { name: 'Arrows in two steps, by direction' })
      .click();
    await expect(page).toHaveURL(/group=12/);
    await expect(page.getByTestId('caption')).toHaveText(
      'Arrows in two steps, by direction: Over 12 arrows.',
    );
  });

  test('typing in the controls does not drive the map', async ({ page }) => {
    await openStage(page, 'arrow-picker');
    await page.getByLabel('Screen off').focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('h');
    expect(await probe.inputCount(page)).toBe(0);
  });

  test('input profile control switches the bindings and is kept in the URL', async ({ page }) => {
    await openStage(page, 'reading-order');
    await page.getByLabel('Simulate my input').selectOption('switch2');
    await expect(page).toHaveURL(/input=switch2/);
    expect(await probe.lastSaid(page)).toBe(
      'Input: 2 switches. Space is switch 1 (move). Enter is switch 2 (select).',
    );
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('ArrowRight');
    expect(await probe.inputCount(page)).toBe(0);
    await page.keyboard.press('Space');
    expect((await probe.lastResult(page))?.kind).toBe('cell');
    await page.reload();
    await expect(page.getByLabel('Simulate my input')).toHaveValue('switch2');
  });

  test('one switch: scan speed and pause controls appear, work and are kept in the URL', async ({
    page,
  }) => {
    await openStage(page, 'reading-order');
    const speed = page.getByLabel('Seconds on each item');
    const pause = page.getByTestId('scan-pause');
    await expect(speed).toBeHidden();
    await page.getByLabel('Simulate my input').selectOption('switch1');
    await expect(speed).toBeVisible();
    await expect(page).toHaveURL(/input=switch1/);
    // Pause first, so nothing moves while the controls are used.
    await pause.click();
    await expect(pause).toHaveAttribute('aria-pressed', 'true');
    await expect(pause).toHaveText('Resume scanning');
    expect(await probe.lastSaid(page)).toBe('Scanning paused. Press the switch to start it again.');
    await speed.fill('0.5');
    await expect(page).toHaveURL(/scan=500/);
    expect(await probe.lastSaid(page)).toBe('0.5 seconds on each item.');
    // Paused: nothing is offered however long we wait.
    const steps = (await probe.log(page)).length;
    await page.getByTestId('map-host').focus();
    await page.waitForTimeout(1300);
    expect((await probe.log(page)).length).toBe(steps);
    // The switch starts the scan again, and the scan then steps by itself at the new speed.
    await page.keyboard.press('Space');
    await expect(pause).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await probe.lastResult(page))?.kind).toBe('cell');
    expect(await probe.inputCount(page)).toBe(2);
    await page.reload();
    await expect(page.getByLabel('Simulate my input')).toHaveValue('switch1');
    await expect(page.getByLabel('Seconds on each item')).toHaveValue('0.5');
  });

  test('verbosity control changes what is announced', async ({ page }) => {
    await openStage(page, 'reading-order');
    await page.keyboard.press('ArrowRight');
    expect(await probe.lastSaid(page)).toMatch(/^(Next row\. )?Cell 2 of 10: .+\. \d+ librar/);
    await page.getByLabel('Verbosity').selectOption('brief');
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('ArrowRight');
    expect(await probe.lastSaid(page)).toMatch(/^(Next row\. )?Cell 3: [^.]+$/);
  });

  test('screen off hides the map from sight but the mode keeps working', async ({ page }) => {
    await openStage(page, 'arrow-picker', { map: 'on' });
    await mapSettled(page);
    await expect(page.locator('.map-view canvas').first()).toBeVisible();
    await page.getByLabel('Screen off').check();
    await expect(page).toHaveURL(/screen=off/);
    await expect(page.locator('.map-view')).toHaveCSS('opacity', '0');
    await expect(page.locator('.screen-off-note')).toBeVisible();
    // The map is still in the page, and the application region and announcements still work.
    await expect(page.locator('.map-view arcgis-map')).toHaveCount(1);
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('ArrowRight');
    expect((await probe.lastResult(page))?.kind).toBe('candidate');
    await expect(page.getByTestId('caption')).toContainText('miles:');
  });

  test('movement sensitivity: a long step travels, a short one glides, motion off cuts', async ({
    page,
  }) => {
    // Four stage loads with the real map.
    test.slow();
    const lastMove = () => page.locator('.map-view').getAttribute('data-last-move');
    // Step through the places until the long step west from Millbrae into the fourth cell.
    const stepToNextCell = async (): Promise<void> => {
      await page.keyboard.press('Enter');
      for (let i = 0; i < 20; i++) {
        // Let the view settle first: the length of a step is measured on screen.
        if (/Cell \d+ of 10/.test(await probe.lastSaid(page))) await page.waitForTimeout(900);
        await page.keyboard.press('ArrowRight');
        if (/Cell 4 of 10: /.test(await probe.lastSaid(page))) return;
      }
      throw new Error('never reached the fourth cell');
    };
    // A low threshold: the step is far longer than a tenth of the view.
    await openStage(page, 'reading-order', { map: 'on', query: { jump: '0.1' } });
    await mapSettled(page);
    await stepToNextCell();
    await expect.poll(lastMove).toBe('travel');
    // The highest threshold: the same step is short, so the view only glides.
    await openStage(page, 'reading-order', { map: 'on', query: { jump: '1' } });
    await mapSettled(page);
    await stepToNextCell();
    await expect.poll(lastMove).toBe('glide');
    // Motion off in the settings: the view cuts, and the announcement still says where.
    await openStage(page, 'reading-order', { map: 'on', query: { jump: '0.1', motion: 'off' } });
    await mapSettled(page);
    await stepToNextCell();
    await expect.poll(lastMove).toBe('cut');
    expect(await probe.lastSaid(page)).toMatch(/Cell \d+ of 10: .+ [A-Z][a-z]+, [\d.]+ miles?: /);
    // The system setting "reduce motion" does the same without the stage setting.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openStage(page, 'reading-order', { map: 'on', query: { jump: '0.1' } });
    await mapSettled(page);
    await stepToNextCell();
    await expect.poll(lastMove).toBe('cut');
  });

  test('the map draws and is closed to input of its own', async ({ page }) => {
    await openStage(page, 'reading-order', { map: 'on' });
    await mapSettled(page);
    expect(await page.evaluate(() => window.__lab!.mapState())).toBe('ready');
    const map = page.locator('.map-view arcgis-map');
    await expect(map).toHaveAttribute('aria-hidden', 'true');
    expect(await map.evaluate((el) => (el as HTMLElement).inert)).toBe(true);
    await expect(page.getByText('Data: County of San Mateo. Snapshot taken')).toBeVisible();
  });
});

test.describe('focus standard', () => {
  const rgb = (hex: string): string => {
    const n = parseInt(hex.slice(1), 16);
    return 'rgb(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')';
  };
  const look = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => {
      const css = getComputedStyle(el);
      return {
        background: css.backgroundColor,
        color: css.color,
        shadow: css.boxShadow,
        outline: css.outlineWidth + ' ' + css.outlineStyle + ' ' + css.outlineColor,
        outlineOffset: css.outlineOffset,
      };
    });
  const mark = async (page: Page, name: string) =>
    JSON.parse((await page.locator('.map-view').getAttribute(name)) ?? 'null') as {
      halo: string;
      haloPx: number;
      ring: string;
      ringPx: number;
      shape: string;
    } | null;
  const DESCRIBE = '[data-testid="menu"] [data-item="describe"]';
  const YELLOW = 'rgb(255, 221, 0)';
  const NEAR_BLACK = 'rgb(11, 12, 12)';

  /** Tab from the map until the Describe row has keyboard focus. */
  const tabToDescribe = async (page: Page): Promise<void> => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      if (await page.locator(DESCRIBE).evaluate((el) => el === document.activeElement)) return;
    }
    throw new Error('Tab never reached the Describe row');
  };

  test('keyboard focus and the scan cursor look the same, on a button and on a map feature', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker', { map: 'on' });
    await mapSettled(page);
    // A button with keyboard focus.
    await tabToDescribe(page);
    await expect(page.locator(DESCRIBE)).toBeFocused();
    const focused = await look(page, DESCRIBE);
    expect(focused.background).toBe(YELLOW);
    expect(focused.color).toBe(NEAR_BLACK);
    expect(focused.shadow).toContain(NEAR_BLACK + ' 0px -5px 0px 0px inset');
    // The same button under the scan cursor, with focus back on the map.
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('m');
    await expect(page.locator(DESCRIBE)).toHaveClass(/is-scanned/);
    await expect(page.locator(DESCRIBE)).not.toBeFocused();
    expect(await look(page, DESCRIBE)).toEqual(focused);
    await page.keyboard.press('m');

    // A map feature with the focus: the same yellow and near-black, as a halo and a ring.
    await expect.poll(() => mark(page, 'data-focus-mark')).not.toBeNull();
    const focusMark = (await mark(page, 'data-focus-mark'))!;
    expect(rgb(focusMark.halo)).toBe(focused.background);
    expect(rgb(focusMark.ring)).toBe(focused.color);
    expect(focusMark).toMatchObject({ haloPx: 8, ringPx: 4, shape: 'ring' });
    // A map feature under the scan cursor (the arrow on offer): the same colors and widths,
    // told apart from the focus by its shape.
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => mark(page, 'data-candidate-mark')).not.toBeNull();
    const scanMark = (await mark(page, 'data-candidate-mark'))!;
    expect({ ...scanMark, shape: '' }).toEqual({ ...focusMark, role: 'candidate', shape: '' });
    expect(scanMark.shape).toBe('diamond');
    // Yellow marks one thing at a time: the focused feature rests in ink meanwhile.
    expect(await mark(page, 'data-focus-mark')).toMatchObject({ role: 'resting', halo: '' });
  });

  test('areas and the cell cursor use the same standard; the large cursor setting scales it', async ({
    page,
  }) => {
    await openStage(page, 'reading-order', { map: 'on', query: { cursor: 'large' } });
    await mapSettled(page);
    // Between cells, the cell is the cursor.
    await expect(page.locator('.map-view')).toHaveAttribute('data-outline', 'cursor');
    await tabToDescribe(page);
    const focused = await look(page, DESCRIBE);
    expect(focused.background).toBe(YELLOW);
    expect(focused.outline).toBe('6px solid ' + NEAR_BLACK);
    expect(focused.outlineOffset).toBe('4px');
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('m');
    expect(await look(page, DESCRIBE)).toEqual(focused);
    await page.keyboard.press('m');
    // Inside a cell the place is the cursor and the cell outline is plain.
    await page.keyboard.press('Enter');
    await expect(page.locator('.map-view')).toHaveAttribute('data-outline', 'plain');
    await expect.poll(() => mark(page, 'data-focus-mark')).toMatchObject({ haloPx: 12, ringPx: 6 });
    // An area (S5): a wide yellow band under a near-black outline.
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await page.keyboard.press('Enter');
    // Each new layer is loaded when it is asked for. With the map on, the test server is also
    // handing out the map's own code in many small files, so this can take a few seconds.
    await expect
      .poll(() => mark(page, 'data-focus-mark'), { timeout: 30_000 })
      .toMatchObject({ kind: 'area', halo: '#ffdd00', ring: '#0b0c0c', haloPx: 15, ringPx: 5 });
  });

  test('every focusable control on a page and on the stage gets the yellow focus', async ({
    page,
  }) => {
    for (const url of [
      '/modes/reading-order?scenario=starter',
      '/modes/reading-order/stage?scenario=starter&map=off&input=switch1&scan=6000',
    ]) {
      await page.goto(url);
      await page.locator('main').first().waitFor();
      if (url.includes('/stage')) {
        await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
      }
      const seen = new Set<string>();
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const css = getComputedStyle(el);
          return {
            key: el.tagName + '|' + (el.id || el.textContent!.trim().slice(0, 30)),
            tag: el.tagName,
            yellow: [css.backgroundColor, css.outlineColor, css.boxShadow].some((v) =>
              v.includes('rgb(255, 221, 0)'),
            ),
            black: [css.color, css.outlineColor, css.boxShadow, css.borderTopColor].some((v) =>
              v.includes('rgb(11, 12, 12)'),
            ),
          };
        });
        if (!info) continue;
        if (seen.has(info.key)) break;
        seen.add(info.key);
        expect(info.yellow && info.black, 'focus style on ' + info.key).toBe(true);
      }
      expect(seen.size).toBeGreaterThan(5);
    }
  });
});

test.describe('command menu', () => {
  const scanned = (page: Page) => page.locator('[data-testid="menu"] .is-scanned');

  test('the card lists every command as a real button, and M opens it', async ({ page }) => {
    await openStage(page, 'arrow-picker');
    const menu = page.getByTestId('menu');
    await expect(menu).toHaveAttribute('data-open', 'false');
    await expect(menu.getByText('press M')).toBeVisible();
    const rows = menu.getByRole('button');
    await expect(rows).toHaveText([
      'Describe',
      'Where am I',
      'What is around',
      'Inside which zones',
      'Go up to the zone this is in',
      'Go inside this zone',
      'Change layerLibraries',
      'FilterNone',
      'Find by name',
      'Settings',
      'Profiles',
      'Help',
      'Close the menu',
      'Leave the stage',
    ]);
    for (const row of await rows.all()) {
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(scanned(page)).toHaveCount(0);
    await page.keyboard.press('m');
    await expect(menu).toHaveAttribute('data-open', 'true');
    await expect(scanned(page)).toHaveText('Describe');
    await page.keyboard.press('ArrowDown');
    await expect(scanned(page)).toHaveText('Where am I');
    // Focus stays on the map: the cursor in the card is the scan highlight.
    await expect(page.getByTestId('map-host')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('data-open', 'false');
    await expect(page.getByTestId('caption')).toContainText('Westlake Branch Library. Inside');
    expect(await probe.inputCount(page)).toBe(3);
  });

  test('a click on a row runs the command and is counted as an input', async ({ page }) => {
    await openStage(page, 'arrow-picker');
    await page.getByTestId('menu').getByRole('button', { name: 'Inside which zones' }).click();
    expect(await probe.lastSaid(page)).toMatch(/^Westlake Branch Library is inside: /);
    const log = await probe.log(page);
    // The zones were not loaded yet, so the click is logged when it was made, and its result
    // when the data had arrived. It is one input.
    expect(log.filter((entry) => entry.source?.input === 'pointer')).toHaveLength(1);
    expect(log.find((entry) => entry.source?.input === 'pointer')).toMatchObject({
      command: 'menu.select',
    });
    expect(log[log.length - 1]).toMatchObject({ command: 'menu.select' });
    expect(log[log.length - 1]!.result.kind).toBe('containedBy');
    expect(await probe.inputCount(page)).toBe(1);
    await page.getByTestId('menu').getByRole('button', { name: 'Leave the stage' }).click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/\?scenario=starter$/);
  });

  test('two switches can leave the stage through the menu, with no Escape key', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker', { input: 'switch2', verbosity: 'brief' });
    await expect(page.getByTestId('menu').getByText('after the last arrow')).toBeVisible();
    for (let i = 0; i < 12 && (await probe.lastSaid(page)) !== 'Command menu'; i++) {
      await page.keyboard.press('Space');
    }
    await page.keyboard.press('Enter');
    for (let i = 0; i < 16 && (await probe.lastSaid(page)) !== 'Leave the stage.'; i++) {
      await page.keyboard.press('Space');
    }
    await expect(scanned(page)).toHaveText('Leave the stage');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/\?scenario=starter$/);
  });

  test('pinned favorites sit on top with numbers, and are kept in the URL', async ({ page }) => {
    await openStage(page, 'reading-order');
    await page.keyboard.press('m');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('p');
    await expect(page).toHaveURL(/pin=where/);
    const menu = page.getByTestId('menu');
    await expect(menu.locator('.pinned').getByRole('button')).toHaveText(['Where am I1']);
    await expect(menu.getByText('Pinned', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('menu').locator('.pinned').getByRole('button')).toHaveText([
      'Where am I1',
    ]);
    // The pinned group and the settings page pass the accessibility scan too.
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('s');
    await expect(page.getByTestId('menu').getByRole('heading')).toHaveText('Settings');
    await expectNoViolations(page);
  });

  test('settings chosen in the menu apply at once and go to the URL', async ({ page }) => {
    await openStage(page, 'reading-order');
    await page.keyboard.press('s');
    const menu = page.getByTestId('menu');
    await menu.getByRole('button', { name: 'Speech' }).click();
    await expect(page).toHaveURL(/verbosity=full/);
    await expect(page.getByLabel('Verbosity')).toHaveValue('full');
    await expect(page.getByTestId('settings-summary')).toContainText('Full');
    await menu.getByRole('button', { name: 'Cursor size' }).click();
    await expect(page).toHaveURL(/cursor=large/);
    await expect(page.locator('html')).toHaveAttribute('data-cursor', 'large');
    await menu.getByRole('button', { name: 'Press timing' }).click();
    await menu.getByRole('button', { name: 'Long hold', exact: false }).first().click();
    await expect(page).toHaveURL(/longhold=600/);
    await expect(menu.getByText('long press')).toBeVisible();
  });

  test('on an example page the menu shows only while it is open', async ({ page }) => {
    await page.goto('/example-page?mode=arrow-picker&map=off');
    await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-ready', 'true');
    const menu = page.getByTestId('menu');
    await expect(menu).toBeHidden();
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('m');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Leave the map' })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    expect(await probe.lastSaid(page)).toBe('You left the map.');
    await expect(menu).toBeHidden();
    await expect(page.getByTestId('map-host')).toBeFocused();
  });
});

test.describe('settings profiles', () => {
  const summary = (page: Page) => page.getByTestId('settings-summary');
  const row = (page: Page, name: string | RegExp) =>
    page.getByTestId('menu').getByRole('button', { name });

  test('save a named profile, change settings, switch back, and find it after a reload', async ({
    page,
  }) => {
    await openStage(page, 'reading-order');
    await expect(summary(page)).toContainText('Not saved');
    await page.getByLabel('Verbosity').selectOption('full');
    await page.getByLabel('Profile name').fill('Commute');
    await page.getByRole('button', { name: 'Save profile' }).click();
    expect(await probe.lastSaid(page)).toBe('Saved as Commute.');
    await expect(summary(page)).toContainText('Commute');
    await expect(page).toHaveURL(/profile=Commute/);
    // A change is shown, and the address stops naming the profile.
    await page.getByLabel('Verbosity').selectOption('brief');
    await expect(summary(page)).toContainText('Commute, changed');
    await expect(page).not.toHaveURL(/profile=/);
    // Switch back from the command menu.
    await row(page, 'Profiles').click();
    await row(page, 'Use Commute').click();
    await expect(page.getByLabel('Verbosity')).toHaveValue('full');
    await expect(summary(page)).not.toContainText('changed');
    // The profile is kept in this browser.
    await page.goto('/modes/reading-order/stage?scenario=starter&map=off');
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByLabel('Verbosity')).toHaveValue('standard');
    await row(page, 'Profiles').click();
    await row(page, 'Use Commute').click();
    await expect(page.getByLabel('Verbosity')).toHaveValue('full');
    await expectNoViolations(page);
  });

  test('a profile saved in another mode opens that mode with its settings', async ({ page }) => {
    await openStage(page, 'arrow-picker', {
      input: 'switch2',
      query: { pin: 'where', order: 'snake' },
    });
    await row(page, 'Profiles').click();
    await row(page, 'Save these settings as a new profile').click();
    expect(await probe.lastSaid(page)).toBe('Saved as Profile 1.');
    await openStage(page, 'reading-order');
    await row(page, 'Profiles').click();
    await expect(row(page, 'Use Profile 1')).toContainText('Arrow picker');
    await row(page, 'Use Profile 1').click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/stage\/\?/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByLabel('Simulate my input')).toHaveValue('switch2');
    await expect(page).toHaveURL(/order=snake/);
    await expect(summary(page)).toContainText('Profile 1');
    await expect(page.getByTestId('menu').locator('.pinned')).toContainText('Where am I');
  });

  test('a shared link sets everything up in a browser that has no saved profiles', async ({
    page,
    browser,
  }) => {
    await openStage(page, 'arrow-picker', {
      input: 'switch1',
      query: { scan: '6000', cursor: 'large' },
    });
    await page.getByLabel('Profile name').fill('Shared');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page).toHaveURL(/profile=Shared/);
    const link = page.url();
    // The share item hands out the same address.
    await row(page, 'Profiles').click();
    await row(page, 'Copy a link to these settings').click();
    expect(await probe.lastSaid(page)).toContain('The link is in the address bar');

    const other = await browser.newContext();
    const visitor = await other.newPage();
    await continueWithoutBasemap(visitor);
    await visitor.goto(link);
    await expect(visitor.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(visitor.getByLabel('Simulate my input')).toHaveValue('switch1');
    await expect(visitor.getByLabel('Seconds on each item')).toHaveValue('6');
    await expect(visitor.locator('html')).toHaveAttribute('data-cursor', 'large');
    await expect(visitor.getByTestId('settings-summary')).toContainText('Shared');
    expect(await visitor.evaluate(() => localStorage.length)).toBe(0);
    await other.close();
  });

  test('with storage blocked the stage still works and the address is the fallback', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openStage(page, 'reading-order', { query: { order: 'snake' } });
    await row(page, 'Profiles').click();
    await row(page, 'Save these settings as a new profile').click();
    expect(await probe.lastSaid(page)).toContain('This browser did not save the profile.');
    await expect(page).toHaveURL(/order=snake/);
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowRight');
    expect((await probe.lastResult(page))?.kind).toBe('cell');
    expect(errors).toEqual([]);
  });
});

test.describe('embedded map on the example page', () => {
  for (const mode of MODES) {
    test(
      mode + ': no key capture until Enter; Escape leaves; skip link passes it',
      async ({ page }) => {
        await mockCountyService(page);
        await page.goto('/example-page?mode=' + mode + '&map=off');
        await expect(page.getByText('Example page.')).toBeVisible();
        const embed = page.getByTestId('embedded-map');
        await expect(embed).toHaveAttribute('data-ready', 'true');
        const host = page.getByTestId('map-host');

        // The skip link is the stop before the map and lands after it.
        const skip = page.getByRole('link', { name: 'Skip past the map' });
        await skip.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('.after-map')).toBeFocused();

        // Focused but not entered: keys are not captured and nothing is announced.
        await host.focus();
        await expect(host).toHaveAttribute('role', 'group');
        // The page records whether anything swallowed each key before it reached the document.
        await page.evaluate(() => {
          const seen: string[] = [];
          (window as unknown as { swallowed: string[] }).swallowed = seen;
          document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented) seen.push(e.key);
          });
        });
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Space');
        await page.keyboard.press('h');
        expect(await probe.mode(page)).toBeNull();
        expect(await probe.inputCount(page)).toBe(0);
        expect(await probe.said(page)).toEqual([]);
        expect(
          await page.evaluate(() => (window as unknown as { swallowed: string[] }).swallowed),
        ).toEqual([]);

        // Enter goes in.
        await page.keyboard.press('Enter');
        expect(await probe.mode(page)).toBe(mode);
        await expect(embed).toHaveAttribute('data-active', 'true');
        await expect(host).toHaveAttribute('role', 'application');
        await expect(page.getByTestId('caption')).not.toBeEmpty();
        await page.keyboard.press('ArrowRight');
        expect(await probe.inputCount(page)).toBe(1);

        // With the command menu open, Escape closes the menu and stays in the map.
        await page.keyboard.press('m');
        await expect(page.getByTestId('menu')).toHaveAttribute('data-open', 'true');
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('menu')).toHaveAttribute('data-open', 'false');
        expect(await probe.mode(page)).toBe(mode);
        await expect(embed).toHaveAttribute('data-active', 'true');

        // Escape on the bare map comes out: bindings gone, focus still on the map, role back.
        await page.keyboard.press('Escape');
        expect(await probe.mode(page)).toBeNull();
        await expect(embed).toHaveAttribute('data-active', 'false');
        await expect(host).toBeFocused();
        await expect(host).toHaveAttribute('role', 'group');
        expect(await probe.lastSaid(page)).toBe('You left the map.');
        await expect(page.locator('[aria-live]')).toHaveCount(2);
        const logged = (await probe.log(page)).length;
        await page.keyboard.press('ArrowRight');
        expect((await probe.log(page)).length).toBe(logged);
        await expect(page).toHaveURL(/example-page/);
      },
    );
  }

  test('Tab is never trapped: it leaves the map and the mode exits', async ({ page }) => {
    await page.goto('/example-page?mode=arrow-picker&map=off');
    await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-ready', 'true');
    const host = page.getByTestId('map-host');
    await host.focus();
    await page.keyboard.press('Enter');
    expect(await probe.mode(page)).toBe('arrow-picker');
    await page.keyboard.press('Tab');
    await expect(host).not.toBeFocused();
    expect(await probe.mode(page)).toBeNull();
    await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-active', 'false');
  });

  test('works with two switches', async ({ page }) => {
    await page.goto('/example-page?mode=reading-order&input=switch2&map=off');
    await expect(page.getByTestId('embedded-map')).toHaveAttribute('data-ready', 'true');
    await page.getByTestId('map-host').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    expect((await probe.lastResult(page))?.kind).toBe('cell');
    await page.keyboard.press('Enter');
    expect((await probe.lastResult(page))?.kind).toBe('cellEntered');
  });
});
