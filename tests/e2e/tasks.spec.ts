// One task per mode and input profile: reach Belmont Library, starting from where the mode
// starts. Each test acts on what the mode announces, and logs how many inputs it took.

import { expect, test, type Page } from '@playwright/test';
import {
  DIRECTION_KEYS,
  Presser,
  SWITCH,
  TARGET,
  directionRoute,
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
  });
}

test.describe('direction: reach Belmont Library', () => {
  const route = directionRoute();

  test('keyboard', async ({ page }, info) => {
    await openStage(page, 'direction', { input: 'keyboard' });
    expect((await probe.focus(page))?.label).toBe('Half Moon Bay Library');
    const keys = new Presser(page);
    for (const step of route) {
      await keys.press(DIRECTION_KEYS[step.direction]!);
      expect((await probe.focus(page))?.label).toBe(step.label);
    }
    await expectAtTarget(page);
    // Screen reader style: direction, distance, name, place.
    expect(await probe.lastSaid(page)).toMatch(
      /^[A-Z][a-z]+, [\d.]+ miles: Belmont Library, in Belmont\.$/,
    );
    await reportInputs(page, info, 'direction, keyboard', keys);
  });

  test('two switches', async ({ page }, info) => {
    await openStage(page, 'direction', { input: 'switch2', verbosity: 'brief' });
    const keys = new Presser(page);
    for (const step of route) {
      // Scan until the neighbor on offer is the one wanted, then go.
      for (let i = 0; i < 9; i++) {
        await keys.press(SWITCH.move);
        if ((await probe.lastSaid(page)) === step.label) break;
      }
      expect(await probe.lastSaid(page)).toBe(step.label);
      await keys.press(SWITCH.select);
      expect((await probe.focus(page))?.label).toBe(step.label);
    }
    await expectAtTarget(page);
    // Visual switch style: the name only.
    expect(await probe.lastSaid(page)).toBe(TARGET);
    await reportInputs(page, info, 'direction, two switches', keys);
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
});
