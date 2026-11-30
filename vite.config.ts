import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { routeFolders } from './src/site/routes.ts';

/**
 * The path the site is served from. GitHub Pages serves a project at /<repository>/, so the
 * deploy workflow sets BASE_PATH to that. Locally it is "/".
 */
const base = (() => {
  const raw = process.env.BASE_PATH?.trim() || '/';
  return '/' + raw.replace(/^\/+|\/+$/g, '') + (raw.replace(/^\/+|\/+$/g, '') ? '/' : '');
})();

/**
 * Deep links on a host with no fallback page (GitHub Pages). The site has one index.html and
 * routes in the browser, so after the build that file is copied to a folder for every route:
 * "/modes/list/stage/" is then a real page. 404.html is one more copy, so an address that has
 * no folder still opens the site, which then shows the page or "Page not found".
 */
function routePages(): Plugin {
  let outDir = 'dist';
  return {
    name: 'route-pages',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const index = path.join(outDir, 'index.html');
      for (const folder of routeFolders()) {
        mkdirSync(path.join(outDir, folder), { recursive: true });
        copyFileSync(index, path.join(outDir, folder, 'index.html'));
      }
      copyFileSync(index, path.join(outDir, '404.html'));
    },
  };
}

export default defineConfig({
  base,
  appType: 'spa',
  plugins: [routePages()],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts', 'tests/benchmark/**/*.test.ts'],
  },
});
