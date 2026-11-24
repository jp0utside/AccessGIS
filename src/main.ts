// Routes (docs/DESIGN.md section 6). Links are ordinary links: every route is a full page
// load, so each mode starts with clean state.

import './styles.css';
import { MODE_ALIASES, createMode } from './modes';
import { h } from './pages/dom';
import { renderExample } from './pages/example';
import { renderExplainer } from './pages/explainer';
import { renderHome } from './pages/home';
import { renderKeyPage } from './pages/key';
import { renderPage } from './pages/layout';
import { BasemapKeyStore } from './site/basemap-key';
import { BASE, KEY_ROUTE, homeUrl, href, routeOf } from './site/paths';

const root = document.getElementById('app')!;
const path = routeOf(location.pathname);
const params = new URLSearchParams(location.search);

function notFound(): void {
  renderPage(
    root,
    { title: 'Page not found' },
    h('h1', {}, 'Page not found'),
    h(
      'p',
      {},
      'There is no page at this address. ',
      h('a', { href: homeUrl() }, 'Go to the overview'),
      '.',
    ),
  );
}

const stageMatch = /^\/modes\/([^/]+)\/stage$/.exec(path);
const modeMatch = /^\/modes\/([^/]+)$/.exec(path);

/** A renamed mode keeps its old links: the old route redirects to the new one. */
function redirectTarget(): string | null {
  const routeId = (stageMatch ?? modeMatch)?.[1];
  const oldRoute = routeId ? MODE_ALIASES[decodeURIComponent(routeId)] : undefined;
  if (oldRoute) {
    return (
      href('/modes/' + oldRoute + (stageMatch ? '/stage/' : '/')) + location.search + location.hash
    );
  }
  const queryMode = path === '/example-page' ? params.get('mode') : null;
  if (queryMode && MODE_ALIASES[queryMode]) {
    const next = new URLSearchParams(params);
    next.set('mode', MODE_ALIASES[queryMode]);
    return href('/example-page/') + '?' + next.toString() + location.hash;
  }
  return null;
}

/**
 * Every page is a folder in the build, so its address ends in a slash. An address that came
 * without one is completed, so that links, the address bar and saved addresses all agree.
 */
function settleAddress(): void {
  if (location.pathname.endsWith('/')) return;
  history.replaceState(null, '', location.pathname + '/' + location.search + location.hash);
}

/** Show the page this address stands for. */
function route(): void {
  if (path === '/' || stageMatch || modeMatch || path === '/example-page') settleAddress();
  if (path === '/') {
    renderHome(root);
  } else if (stageMatch) {
    const mode = createMode(decodeURIComponent(stageMatch[1]!));
    if (mode) {
      // The stage is loaded only on its own route.
      void import('./stage/stage').then(({ renderStage }) => renderStage(root, mode, params));
    } else notFound();
  } else if (modeMatch) {
    const mode = createMode(decodeURIComponent(modeMatch[1]!));
    if (mode) renderExplainer(root, mode, params.get('scenario'));
    else notFound();
  } else if (path === '/example-page') {
    const mode = createMode(params.get('mode') ?? 'reading-order');
    if (mode) renderExample(root, mode, params);
    else notFound();
  } else {
    notFound();
  }
}

/** Only an address inside this site is a place to go back to. */
function returnAddress(): string {
  const back = params.get('return');
  if (!back || !back.startsWith(BASE)) return homeUrl();
  try {
    const target = new URL(back, location.origin);
    return target.origin === location.origin ? target.pathname + target.search : homeUrl();
  } catch {
    return homeUrl();
  }
}

const redirect = redirectTarget();
const keys = new BasemapKeyStore();

if (redirect) {
  location.replace(redirect);
} else if (path === KEY_ROUTE) {
  settleAddress();
  // Change or remove the key, then go back to the page the visitor came from.
  renderKeyPage(root, { store: keys, first: false, done: () => location.assign(returnAddress()) });
} else if (keys.available && keys.get() === null) {
  // The first page of a visit: ask for a key once, then show the page that was asked for.
  // A browser that keeps nothing is not asked, because it would be asked on every page.
  renderKeyPage(root, {
    store: keys,
    first: true,
    done: () => {
      route();
      // A stage puts the focus on its map. Any other page starts at its content.
      if (!stageMatch) document.getElementById('main')?.focus();
    },
  });
} else {
  route();
}
