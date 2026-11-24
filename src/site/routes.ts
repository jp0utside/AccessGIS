// The routes of the site as plain data, with no imports, so that the build (vite.config.ts)
// can read them: it writes one index.html per route. A unit test keeps this list in step with
// the modes in src/modes/index.ts.

export const MODE_ROUTE_IDS = ['reading-order', 'arrow-picker', 'focus-region', 'list'] as const;

/** Old mode ids that still arrive in links. Their routes redirect to the new id. */
export const MODE_ROUTE_ALIASES: Record<string, string> = {
  segmentation: 'reading-order',
  direction: 'arrow-picker',
};

/** Every page of the site except the overview, as a folder path with no leading slash. */
export function routeFolders(): string[] {
  const ids = [...MODE_ROUTE_IDS, ...Object.keys(MODE_ROUTE_ALIASES)];
  return [
    ...ids.flatMap((id) => ['modes/' + id, 'modes/' + id + '/stage']),
    'example-page',
    'basemap-key',
  ];
}
