// Addresses inside the site. The site can be served from a sub-path (GitHub Pages serves a
// project at /<repository>/), so no address is written with a bare leading slash: every link
// and every file request goes through here. Vite gives the base it was built with.

/** The path the site is served from, always ending in a slash: "/" or "/AccessGIS/". */
export const BASE: string = (() => {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : base + '/';
})();

/** A site path ("/modes/list/") as an address the browser can load. */
export function href(path: string): string {
  return BASE + path.replace(/^\/+/, '');
}

/**
 * The route of a page address, without the base and without a trailing slash: "/" for the
 * overview, "/modes/list/stage" for a stage.
 */
export function routeOf(pathname: string, base: string = BASE): string {
  const root = base.replace(/\/+$/, '');
  const rest = root && pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
  return rest.replace(/\/+$/, '') || '/';
}

// Every page is also a real folder with its own index.html in the build (vite.config.ts), so
// that a host with no fallback page serves deep links. Links end in a slash, which is the
// address such a host serves without a redirect.

export function homeUrl(): string {
  return href('/');
}

export function modeUrl(modeId: string, scenarioId: string): string {
  return href('/modes/' + modeId + '/') + '?scenario=' + encodeURIComponent(scenarioId);
}

export function stageUrl(
  modeId: string,
  scenarioId: string,
  query: Record<string, string> = {},
): string {
  const params = new URLSearchParams({ scenario: scenarioId, ...query });
  return href('/modes/' + modeId + '/stage/') + '?' + params.toString();
}

export function exampleUrl(modeId: string, query: Record<string, string> = {}): string {
  return href('/example-page/') + '?' + new URLSearchParams({ mode: modeId, ...query }).toString();
}

export const KEY_ROUTE = '/basemap-key';

/** The page where the basemap key is entered, changed or removed. It returns to `back`. */
export function keyUrl(back?: string): string {
  return href(KEY_ROUTE + '/') + (back ? '?return=' + encodeURIComponent(back) : '');
}

/** The data folder: static snapshots and decoration files. */
export const DATA_ROOT = href('/data');
