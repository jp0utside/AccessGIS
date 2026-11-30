// The "Test session" card on the stage: recording, the task runner and export
// (docs/DESIGN.md section 12.3).

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { libraries, openStage, probe } from './helpers';

const recording = (page: Page) =>
  page.evaluate(() => window.__lab!.recording!() as { events: { type: string }[] } | null);

/** Go along the arrow that leads to a library, by asking the data which arrow that is. */
async function hop(page: Page, to: number): Promise<number> {
  const at = (await probe.focus(page))!.id;
  const arrows = libraries.neighbors.features[String(at)]!.adjacent;
  const index = arrows.findIndex((a) => a.id === to);
  expect(index, 'an arrow leads from ' + at + ' to ' + to).toBeGreaterThanOrEqual(0);
  for (let i = 0; i <= index; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  return index + 2;
}

test.describe('test session', () => {
  test('recording is off by default, and a task runs from Start to the target', async ({
    page,
  }) => {
    await openStage(page, 'arrow-picker');
    const card = page.getByTestId('session');
    await expect(card.getByRole('heading', { name: 'Test session' })).toBeVisible();
    await expect(page.getByTestId('record-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('record-status')).toHaveText('Not recording. Nothing is kept.');
    expect(await recording(page)).toBeNull();
    await page.keyboard.press('ArrowRight');
    expect(await recording(page)).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem('map-lab.recording.v1'))).toBeNull();

    // Turn recording on, pick the task, read its question.
    await page.getByTestId('record-toggle').click();
    await expect(page.getByTestId('record-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('record-toggle')).toHaveText('Stop recording');
    await expect(page.getByTestId('task-start')).toBeDisabled();
    await page.getByLabel('Task', { exact: true }).selectOption('short-hop');
    await expect(page.getByTestId('task-question')).toHaveText(
      'Find Belmont Library, starting from the Redwood City main library downtown.',
    );
    await expect(page).toHaveURL(/task=short-hop/);

    // Start puts the mode at the start feature, with focus on the map.
    await page.getByTestId('task-start').click();
    await expect(page.getByTestId('map-host')).toBeFocused();
    expect(await probe.focus(page)).toMatchObject({ label: 'RWC Main Downtown Library' });
    await expect(page.getByTestId('task-result')).toHaveText('The task is running.');
    await expect(page.getByTestId('task-give-up')).toBeEnabled();
    // While a task runs, the command menu offers the way out of it.
    await expect(
      page.getByTestId('menu').getByRole('button', { name: 'Give up the task' }),
    ).toBeVisible();

    // Redwood City main library, San Carlos Library, Belmont Library.
    const presses = (await hop(page, 17)) + (await hop(page, 6));
    expect(await probe.inputCount(page)).toBe(presses);
    const found = 'Found Belmont Library in \\d+ s: ' + presses + ' presses\\.$';
    await expect(page.getByTestId('caption')).toHaveText(
      new RegExp('^Belmont Library, in Belmont\\. .* Task done\\. ' + found),
    );
    await expect(page.getByTestId('task-result')).toHaveText(new RegExp('^' + found));
    await expect(page.getByTestId('task-give-up')).toBeDisabled();
    await expect(
      page.getByTestId('menu').getByRole('button', { name: 'Give up the task' }),
    ).toHaveCount(0);

    // Giving up from the menu, with the keyboard.
    await page.getByTestId('task-start').click();
    await page.keyboard.press('m');
    for (let i = 0; i < 12 && !(await probe.lastSaid(page)).startsWith('Give up'); i++) {
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toHaveText(/^Task ended\. Gave up after \d+ s: /);
    await page.keyboard.press('Escape');

    // A note, then stop and read the summary.
    await page.getByLabel('Note for the recording').fill('Arrow 3 of 5 was said twice.');
    await page.keyboard.press('Enter');
    await page.getByTestId('record-toggle').click();
    await expect(page.getByTestId('record-status')).toHaveText(
      /^Recording stopped, with \d+ events\. Save it below\.$/,
    );
    const summary = page.getByLabel('Summary of the recording');
    await expect(summary).toHaveValue(/short-hop, arrow-picker, keyboard: Found the target in/);
    await expect(summary).toHaveValue(/short-hop, arrow-picker, keyboard: Gave up after/);
    await expect(summary).toHaveValue(/Arrow 3 of 5 was said twice\./);

    // Export: a JSON file with everything, and the summary as text. Nothing is sent anywhere.
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    const [json] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('save-json').click(),
    ]);
    expect(json.suggestedFilename()).toMatch(/^map-lab-session-.*\.json$/);
    const saved = JSON.parse(readFileSync((await json.path())!, 'utf8')) as {
      version: number;
      endedAt: string | null;
      events: { type: string; command?: string; source?: { input: string }; text?: string }[];
    };
    expect(saved.version).toBe(1);
    expect(saved.endedAt).not.toBeNull();
    const types = saved.events.map((e) => e.type);
    expect(types.filter((t) => t === 'task-start')).toHaveLength(2);
    expect(types.filter((t) => t === 'task-end')).toHaveLength(2);
    expect(types).toContain('page');
    expect(types).toContain('note');
    const go = saved.events.filter((e) => e.command === 'arrow.go');
    expect(go).toHaveLength(2);
    expect(go[0]!.source).toMatchObject({ input: 'Enter' });
    expect(saved.events.some((e) => e.type === 'announcement' && /Task done/.test(e.text!))).toBe(
      true,
    );
    const [text] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('save-summary').click(),
    ]);
    expect(text.suggestedFilename()).toMatch(/^map-lab-session-.*\.txt$/);
    expect(readFileSync((await text.path())!, 'utf8')).toContain('Tasks\n1. ');
    expect(requests.filter((url) => !url.startsWith('blob:'))).toEqual([]);

    await page.getByTestId('discard-recording').click();
    await expect(page.getByTestId('record-status')).toHaveText('Not recording. Nothing is kept.');
    expect(await page.evaluate(() => sessionStorage.getItem('map-lab.recording.v1'))).toBeNull();
  });

  test('a recording carries on from one mode to the next', async ({ page }) => {
    await openStage(page, 'reading-order', { query: { record: 'on', task: 'edge' } });
    // The address turned recording on and put the mode at the task's start.
    await expect(page.getByTestId('record-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(await probe.focus(page)).toMatchObject({ label: 'CSM Library' });
    await expect(page.getByLabel('Task', { exact: true })).toHaveValue('edge');
    await page.keyboard.press('ArrowRight');
    await page.getByTestId('mode-selector').getByRole('button', { name: 'Arrow picker' }).click();
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/stage\/\?.*task=edge/);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('record-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(await probe.focus(page)).toMatchObject({ label: 'CSM Library' });
    await page.keyboard.press('ArrowRight');
    const events = (await recording(page))!.events as {
      type: string;
      mode?: string;
      command?: string;
    }[];
    expect(events.filter((e) => e.type === 'page').map((e) => e.mode)).toEqual([
      'reading-order',
      'arrow-picker',
    ]);
    expect(events.filter((e) => e.type === 'command').map((e) => e.command)).toEqual([
      'focus.next',
      'arrow.next',
    ]);
    // Leaving the stage with Escape and coming back does not lose it either.
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/modes\/arrow-picker\/\?scenario=starter$/);
    await openStage(page, 'focus-region');
    await expect(page.getByTestId('record-status')).toHaveText(/^Recording\. \d+ events so far\.$/);
    expect(
      ((await recording(page))!.events as { type: string }[]).filter((e) => e.type === 'page'),
    ).toHaveLength(3);
  });

  test('a switch user can give up a task from the command menu', async ({ page }) => {
    await openStage(page, 'arrow-picker', {
      input: 'switch2',
      verbosity: 'brief',
      query: { task: 'long-hop' },
    });
    await page.getByTestId('task-start').click();
    for (let i = 0; i < 12 && (await probe.lastSaid(page)) !== 'Command menu'; i++) {
      await page.keyboard.press('Space');
    }
    await page.keyboard.press('Enter');
    for (let i = 0; i < 14 && (await probe.lastSaid(page)) !== 'Give up the task.'; i++) {
      await page.keyboard.press('Space');
    }
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('caption')).toHaveText(/^Task ended\. Gave up after/);
    await expect(page.getByTestId('task-result')).toHaveText(
      /^Gave up after \d+ s: \d+ presses\.$/,
    );
  });
});
