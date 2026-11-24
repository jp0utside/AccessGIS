// Routes, the stage, the embedded map and accessibility scans.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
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
    await expect(page).toHaveURL(/\/modes\/reading-order\?scenario=starter$/);
    // One table of keys for each input profile.
    await expect(page.getByRole('table')).toHaveCount(3);
    await page.getByTestId('open-stage').click();
    await expect(page).toHaveURL(/\/modes\/reading-order\/stage\?/);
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
    await expect(page).toHaveURL(/\/modes\/reading-order\?scenario=starter$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reading order');
    await page.goto('/modes/segmentation/stage?scenario=starter&map=off&input=switch2');
    await expect(page).toHaveURL(/\/modes\/reading-order\/stage\?.*input=switch2/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await page.goto('/example-page?mode=segmentation&map=off');
    await expect(page).toHaveURL(/example-page\?mode=reading-order&map=off$/);
    // Milestone 1's direction mode was replaced by the arrow picker.
    await page.goto('/modes/direction/stage?scenario=starter&map=off');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/stage\?/);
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
      await expect(page).toHaveURL(new RegExp('/modes/' + mode + '\\?scenario=starter$'));
    });
  }

  test('Escape leaves from the controls too, and so does the leave link', async ({ page }) => {
    await openStage(page, 'arrow-picker');
    await page.getByLabel('Verbosity').focus();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\?scenario=starter$/);
    await openStage(page, 'arrow-picker');
    await page.getByTestId('leave-stage').click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\?scenario=starter$/);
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
      'Change layerLibraries',
      'Settings',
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
    expect(log[log.length - 1]).toMatchObject({
      command: 'menu.select',
      source: { input: 'pointer' },
    });
    await page.getByTestId('menu').getByRole('button', { name: 'Leave the stage' }).click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\?scenario=starter$/);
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
    for (let i = 0; i < 12 && (await probe.lastSaid(page)) !== 'Leave the stage.'; i++) {
      await page.keyboard.press('Space');
    }
    await expect(scanned(page)).toHaveText('Leave the stage');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\?scenario=starter$/);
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

        // Escape comes out: bindings gone, focus still on the map, role back.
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
