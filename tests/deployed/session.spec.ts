// A first test session, start to finish, on the deployed build (docs/TESTING.md): the key
// form, a stage opened from a link that turns recording on, a task, a change of mode, and the
// two files a tester saves and sends. It runs in Chromium, Firefox and WebKit (Safari's
// engine), because testers will use all three.

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

interface Saved {
  version: number;
  userAgent: string;
  endedAt: string | null;
  events: { type: string; [key: string]: unknown }[];
}

test('record a session over two modes, run a task, and save both files', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    // Nothing is uploaded: every request is a plain read of the site's own files.
    if (request.method() !== 'GET') sent.push(request.method() + ' ' + request.url());
  });

  // The link from docs/TESTING.md. The first page of a visit is the key form.
  await page.goto('./modes/reading-order/stage/?scenario=starter&record=on&task=short-hop&map=off');
  await page.getByRole('button', { name: 'Continue without basemap' }).click();
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('map-host')).toBeFocused();
  await expect(page.getByTestId('record-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('record-status')).toContainText('Recording.');
  await expect(page.getByTestId('task-question')).toContainText('Find Belmont Library');
  await expect(page.getByTestId('caption')).toContainText('Reading order.');

  // Explore a little, then run the task.
  await page.keyboard.press('h');
  await page.keyboard.press('w');
  await page.getByTestId('task-start').click();
  await expect(page.getByTestId('task-result')).toHaveText('The task is running.');
  await expect(page.getByTestId('map-host')).toBeFocused();
  // The best case from docs/benchmark.md: two steps back.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('caption')).toContainText('Task done. Found Belmont Library');
  await expect(page.getByTestId('task-result')).toContainText('Found Belmont Library');
  await page.getByLabel('Note for the recording').fill('The second step said the row changed.');
  await page.getByRole('button', { name: 'Add note' }).click();

  // Another mode: the recording carries on across the page load.
  await page.getByTestId('mode-selector').getByRole('button', { name: 'List' }).click();
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('record-status')).toContainText('Recording.');
  await page.getByTestId('map-host').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('/');
  await page.keyboard.type('belm');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('caption')).toContainText('Belmont Library');

  await page.getByTestId('record-toggle').click();
  await expect(page.getByTestId('record-status')).toContainText('Recording stopped');
  await expect(page.getByTestId('session-summary')).toHaveValue(
    /Tasks\n1\. .*short-hop, reading-order/,
  );

  const [json] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('save-json').click(),
  ]);
  expect(json.suggestedFilename()).toMatch(/^map-lab-session-.*\.json$/);
  const saved = JSON.parse(readFileSync((await json.path())!, 'utf8')) as Saved;
  expect(saved.version).toBe(1);
  expect(saved.endedAt).not.toBeNull();
  expect(saved.userAgent.length).toBeGreaterThan(10);
  const types = saved.events.map((e) => e.type);
  for (const type of ['page', 'command', 'announcement', 'task-start', 'task-end', 'note']) {
    expect(types, type).toContain(type);
  }
  expect(saved.events.filter((e) => e.type === 'page').map((e) => e.mode)).toEqual([
    'reading-order',
    'list',
  ]);
  expect(saved.events.find((e) => e.type === 'task-end')).toMatchObject({
    task: 'short-hop',
    outcome: 'reached',
    inputs: 2,
  });
  // The jump made with "Find by name" is in the file, with the keys it took.
  expect(
    saved.events.some(
      (e) => e.type === 'command' && (e.source as { input?: string } | null)?.input === 'find',
    ),
  ).toBe(true);

  const [text] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('save-summary').click(),
  ]);
  expect(text.suggestedFilename()).toMatch(/^map-lab-session-.*\.txt$/);
  const summary = readFileSync((await text.path())!, 'utf8');
  expect(summary).toContain('Accessible Map Navigation Lab: test session');
  expect(summary).toContain('short-hop, reading-order, keyboard: Found the target');
  expect(summary).toContain('The second step said the row changed.');

  await page.getByTestId('discard-recording').click();
  await expect(page.getByTestId('record-status')).toHaveText('Not recording. Nothing is kept.');
  expect(await page.evaluate(() => sessionStorage.getItem('map-lab.recording.v1'))).toBeNull();
  expect(sent).toEqual([]);
});

test('the stage works with the map on: it draws, or the mode carries on by announcement', async ({
  page,
}) => {
  await page.goto('./modes/arrow-picker/stage/?scenario=starter');
  await page.getByRole('button', { name: 'Continue without basemap' }).click();
  await expect(page.getByTestId('stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('caption')).toContainText('Arrow picker.');
  // Whether or not this browser can draw the map here, the keys work.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('caption')).toContainText('Arrow 1 of');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('caption')).toContainText('arrows.');
  await expect
    .poll(() => page.locator('.map-view').getAttribute('data-map-state'), { timeout: 45_000 })
    .toMatch(/ready|failed/);
});
