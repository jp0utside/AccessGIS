// One task per mode and input profile: reach Belmont Library, starting from where the mode
// starts. Each test acts on what the mode announces, and logs how many inputs it took.

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  Presser,
  arrowRoute,
  exactly,
  pressWhenSaid,
  SWITCH,
  TARGET,
  mockCountyService,
  openStage,
  probe,
  reportInputs,
  targetFeature,
} from './helpers';

const expectAtTarget = async (page: Page): Promise<void> => {
  expect(await probe.focus(page)).toMatchObject({ layerId: 'libraries', label: TARGET });
  await expect(page.getByTestId('caption')).toContainText(TARGET);
};

// Reading order is measured in each of its three orders, so they can be compared.
for (const order of ['reading', 'snake', 'hilbert'] as const) {
  test.describe('reading-order (' + order + ' order): reach Belmont Library', () => {
    const run = async (page: Page, move: string, select: string): Promise<Presser> => {
      const keys = new Presser(page);
      // Step through cells until the announcement names Belmont, then go in and step on.
      for (let i = 0; i < 20 && !(await probe.lastSaid(page)).includes('Belmont'); i++) {
        await keys.press(move);
      }
      expect(await probe.lastSaid(page)).toMatch(/Cell \d+ of 10: .*Belmont/);
      await keys.press(select);
      for (let i = 0; i < 20 && (await probe.focus(page))?.label !== TARGET; i++) {
        await keys.press(move);
      }
      await expectAtTarget(page);
      return keys;
    };

    test('keyboard', async ({ page }, info) => {
      await openStage(page, 'reading-order', { input: 'keyboard', query: { order } });
      const keys = await run(page, 'ArrowRight', 'Enter');
      expect(await probe.lastSaid(page)).toContain('Belmont Library, in Belmont.');
      await reportInputs(page, info, 'reading-order (' + order + '), keyboard', keys);
    });

    test('two switches', async ({ page }, info) => {
      await openStage(page, 'reading-order', { input: 'switch2', query: { order } });
      const keys = await run(page, SWITCH.move, SWITCH.select);
      const log = await probe.log(page);
      expect(new Set(log.map((e) => e.source?.input))).toEqual(new Set(['switch1', 'switch2']));
      await reportInputs(page, info, 'reading-order (' + order + '), two switches', keys);
    });

    test('one switch', async ({ page }, info) => {
      await openStage(page, 'reading-order', {
        input: 'switch1',
        query: { order, scan: '1000' },
      });
      const keys = new Presser(page);
      // The scan reads the cells out. One press goes into the cell that names Belmont, and
      // the scan then reads its places: no more presses are needed to reach the library.
      await pressWhenSaid(page, keys, /Cell \d+ of 10: .*Belmont/);
      await page.waitForFunction((label) => window.__lab!.focus()?.label === label, TARGET, {
        polling: 40,
        timeout: 30_000,
      });
      await expectAtTarget(page);
      const log = await probe.log(page);
      expect(log.some((e) => e.source?.input === 'scan')).toBe(true);
      await reportInputs(page, info, 'reading-order (' + order + '), one switch', keys);
    });
  });
}

test.describe('arrow-picker: reach Belmont Library', () => {
  const route = arrowRoute();

  /** Scroll until the arrow on offer points to the next place on the route, then go. */
  const follow = async (page: Page, keys: Presser, next: string, go: string): Promise<void> => {
    for (const step of route) {
      for (let i = 0; i < 12; i++) {
        await keys.press(next);
        if ((await probe.lastSaid(page)) === step.label) break;
      }
      expect(await probe.lastSaid(page)).toBe(step.label);
      await keys.press(go);
      expect((await probe.focus(page))?.label).toBe(step.label);
    }
    await expectAtTarget(page);
  };

  test('keyboard', async ({ page }, info) => {
    await openStage(page, 'arrow-picker', { input: 'keyboard', verbosity: 'brief' });
    expect((await probe.focus(page))?.label).toBe('Westlake Branch Library');
    const keys = new Presser(page);
    await follow(page, keys, 'ArrowRight', 'Enter');
    await reportInputs(page, info, 'arrow-picker, keyboard', keys);
  });

  test('two switches', async ({ page }, info) => {
    await openStage(page, 'arrow-picker', { input: 'switch2', verbosity: 'brief' });
    const keys = new Presser(page);
    await follow(page, keys, SWITCH.move, SWITCH.select);
    await reportInputs(page, info, 'arrow-picker, two switches', keys);
  });

  test('one switch', async ({ page }, info) => {
    test.slow();
    await openStage(page, 'arrow-picker', {
      input: 'switch1',
      verbosity: 'brief',
      query: { scan: '500' },
    });
    const keys = new Presser(page);
    // The scan scrolls the arrows. One press per place on the route takes the arrow.
    for (const step of route) {
      await pressWhenSaid(page, keys, exactly(step.label));
      expect((await probe.focus(page))?.label).toBe(step.label);
    }
    await page.getByTestId('scan-pause').click();
    expect(await probe.focus(page)).toMatchObject({ layerId: 'libraries', label: TARGET });
    expect(keys.count).toBe(route.length);
    expect(await probe.inputCount(page)).toBe(keys.count + 1);
    const steps = (await probe.log(page)).filter((e) => e.source?.input === 'scan').length;
    const line = 'arrow-picker, one switch: ' + keys.count + ' inputs and ' + steps + ' scan steps';
    info.annotations.push({ type: 'inputs', description: line });
    console.log('[inputs] ' + info.project.name + ' | ' + line);
  });

  test('landing shows and says the full information at once, with no extra step', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker', { input: 'keyboard' });
    await page.keyboard.press('ArrowRight');
    const panel = page.getByTestId('panel');
    await expect(panel).toContainText(/Arrow 1 of \d+ points to/);
    await expect(panel).toContainText('Direction');
    await expect(panel).toContainText('Distance');
    const offered = (await probe.lastResult(page)) as unknown as { target: { label: string } };
    await page.keyboard.press('Enter');
    expect(await probe.lastSaid(page)).toMatch(
      new RegExp('^' + offered.target.label + ', in .+\\. .+\\. \\d+ arrows?\\.$'),
    );
    await expect(panel).toContainText('You are at');
    await expect(panel.getByRole('heading')).toHaveText(offered.target.label);
    await expect(panel).toContainText('Website');
    expect(await probe.inputCount(page)).toBe(2);
  });
});

test.describe('focus-region: reach Belmont Library', () => {
  type Box = [number, number, number, number];
  const inside = (box: Box): boolean =>
    targetFeature.point[0] >= box[0] &&
    targetFeature.point[0] <= box[2] &&
    targetFeature.point[1] >= box[1] &&
    targetFeature.point[1] <= box[3];

  /** Which way the region must go next, from its last announced box. */
  const nextMove = (box: Box): 'N' | 'E' | 'S' | 'W' | null => {
    if (inside(box)) return null;
    const [x, y] = targetFeature.point;
    if (y > box[3]) return 'N';
    if (y < box[1]) return 'S';
    return x > box[2] ? 'E' : 'W';
  };

  const regionBox = async (page: Page): Promise<Box> => {
    const log = await probe.log(page);
    const last = [...log].reverse().find((e) => e.result.kind === 'region');
    return last!.result.bbox as Box;
  };

  const waitForList = async (page: Page): Promise<void> => {
    await expect.poll(async () => (await probe.lastResult(page))?.kind).toBe('regionListed');
  };

  test('keyboard', async ({ page }, info) => {
    const service = await mockCountyService(page);
    await openStage(page, 'focus-region', { input: 'keyboard' });
    const keys = new Presser(page);
    const arrow = { N: 'ArrowUp', E: 'ArrowRight', S: 'ArrowDown', W: 'ArrowLeft' };
    // Make the region bigger once, then walk it toward the target.
    await keys.press('+');
    for (let i = 0; i < 40; i++) {
      const move = nextMove(await regionBox(page));
      if (!move) break;
      await keys.press(arrow[move]);
    }
    await keys.press('Enter');
    await waitForList(page);
    expect(await probe.lastSaid(page)).toMatch(/^\d+ librar(y|ies): /);
    for (let i = 0; i < 34 && (await probe.focus(page))?.label !== TARGET; i++) {
      await keys.press('PageDown');
    }
    await expectAtTarget(page);
    // The list came from a live-style query of the county service.
    expect(service.requests.length).toBe(1);
    expect(service.requests[0]!.pathname).toContain('/Libraries/FeatureServer/0/query');
    await reportInputs(page, info, 'focus-region, keyboard', keys);
  });

  test('two switches', async ({ page }, info) => {
    await mockCountyService(page);
    await openStage(page, 'focus-region', { input: 'switch2', verbosity: 'brief' });
    const keys = new Presser(page);
    /** Scan to an action, then do it. */
    const act = async (label: string, times = 1): Promise<void> => {
      for (let i = 0; i < 9 && (await probe.lastSaid(page)) !== label; i++) {
        await keys.press(SWITCH.move);
      }
      expect(await probe.lastSaid(page)).toBe(label);
      for (let i = 0; i < times; i++) await keys.press(SWITCH.select);
    };
    const label = { N: 'Move north', E: 'Move east', S: 'Move south', W: 'Move west' };
    await act('Bigger');
    for (let i = 0; i < 40; i++) {
      const move = nextMove(await regionBox(page));
      if (!move) break;
      await act(label[move]);
    }
    await act('List what is inside');
    await waitForList(page);
    for (let i = 0; i < 34 && (await probe.focus(page))?.label !== TARGET; i++) {
      await act('Next result');
    }
    await expectAtTarget(page);
    await reportInputs(page, info, 'focus-region, two switches', keys);
  });

  test('one switch', async ({ page }, info) => {
    test.slow();
    await mockCountyService(page);
    await openStage(page, 'focus-region', {
      input: 'switch1',
      verbosity: 'brief',
      query: { scan: '400' },
    });
    const keys = new Presser(page);
    /** Wait for the scan to read an action out, then press. */
    const act = (label: string) => pressWhenSaid(page, keys, exactly(label));
    const label = { N: 'Move north', E: 'Move east', S: 'Move south', W: 'Move west' };
    await act('Bigger');
    for (let i = 0; i < 40; i++) {
      const move = nextMove(await regionBox(page));
      if (!move) break;
      await act(label[move]);
    }
    await act('List what is inside');
    await waitForList(page);
    for (let i = 0; i < 34 && (await probe.focus(page))?.label !== TARGET; i++) {
      await act('Next result');
    }
    expect(await probe.focus(page)).toMatchObject({ layerId: 'libraries', label: TARGET });
    await reportInputs(page, info, 'focus-region, one switch', keys);
  });
});
