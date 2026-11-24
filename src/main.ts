// Routes (docs/DESIGN.md section 6). Links are ordinary links: every route is a full page
// load, so each mode starts with clean state.

import './styles.css';
import { MODE_ALIASES, createMode } from './modes';
import { h } from './pages/dom';
import { renderExample } from './pages/example';
import { renderExplainer } from './pages/explainer';
import { renderHome } from './pages/home';
import { renderPage } from './pages/layout';

const root = document.getElementById('app')!;
const path = location.pathname.replace(/\/+$/, '') || '/';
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
      h('a', { href: '/' }, 'Go to the overview'),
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
    return '/modes/' + oldRoute + (stageMatch ? '/stage' : '') + location.search + location.hash;
  }
  const queryMode = path === '/example-page' ? params.get('mode') : null;
  if (queryMode && MODE_ALIASES[queryMode]) {
    const next = new URLSearchParams(params);
    next.set('mode', MODE_ALIASES[queryMode]);
    return path + '?' + next.toString() + location.hash;
  }
  return null;
}
const redirect = redirectTarget();

if (redirect) {
  location.replace(redirect);
} else if (path === '/') {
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
