// The test and expect every browser test uses. A visitor's first page is the basemap key
// form (docs/DESIGN.md section 13.1); these tests are about what comes after it, so by default
// the page starts as if the visitor had chosen "Continue without basemap". A test of the form
// itself turns that off with `test.use({ keyChoice: 'ask' })`.

import { test as base, type Page } from '@playwright/test';

export const KEY_STORAGE = 'map-lab.basemap.v1';

/** Start every page of this browser page as a visit that goes on without a basemap. */
export async function continueWithoutBasemap(page: Page): Promise<void> {
  await page.addInitScript((name) => {
    try {
      // A choice made in the test (a key typed into the form) is left alone.
      if (!sessionStorage.getItem(name)) sessionStorage.setItem(name, '{"choice":"none"}');
    } catch {
      // Storage is blocked in this test: the site then does not ask at all.
    }
  }, KEY_STORAGE);
}

export const test = base.extend<{ keyChoice: 'none' | 'ask' }>({
  keyChoice: ['none', { option: true }],
  page: async ({ page, keyChoice }, use) => {
    if (keyChoice === 'none') await continueWithoutBasemap(page);
    await use(page);
  },
});

export { expect } from '@playwright/test';
