// Browser tests of the build as it is deployed: built for the sub-path GitHub Pages serves a
// project at, and served by a stand-in for GitHub Pages (scripts/serve-pages.ts), which has no
// fallback page. Run with `npm run test:deployed`.

import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;
export const DEPLOY_BASE = '/AccessGIS/';

export default defineConfig({
  testDir: 'tests/deployed',
  fullyParallel: true,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}${DEPLOY_BASE}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `BASE_PATH=${DEPLOY_BASE} npm run build && npx tsx scripts/serve-pages.ts dist ${DEPLOY_BASE} ${PORT}`,
    url: `http://localhost:${PORT}${DEPLOY_BASE}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
