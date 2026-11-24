// "/example-page?mode=<mode-id>": a made-up page with an embedded map among other content.
// It is labeled "Example page" at the top and carries no county branding.

import { embeddedMap } from '../embed/embedded-map';
import { PROFILES } from '../input/profiles';
import { MODE_IDS, createMode } from '../modes';
import type { Mode } from '../modes/types';
import { settingsFromQuery } from '../session/settings';
import { startFromQuery } from '../stage/lab';
import { homeUrl } from '../site/paths';
import { exampleUrl, h, modeUrl } from './dom';
import { DEFAULT_SCENARIO, renderPage } from './layout';

export function renderExample(root: HTMLElement, mode: Mode, params: URLSearchParams): void {
  const settings = settingsFromQuery(params);
  const profile = settings.profile ?? 'keyboard';
  const link = (modeId: string, input: string): string => exampleUrl(modeId, { input });

  renderPage(
    root,
    {
      title: 'Example page: ' + mode.label,
      current: 'example',
      banner: h(
        'p',
        { class: 'example-banner' },
        h('strong', {}, 'Example page.'),
        ' This page is made up. It shows how the map behaves inside ordinary page content.',
      ),
    },
    h('h1', {}, 'Places to read'),
    h(
      'p',
      {},
      'This is filler text for a page about public libraries. The map below uses the ',
      h('a', { href: modeUrl(mode.id, DEFAULT_SCENARIO) }, mode.label + ' mode'),
      '. It takes no keys until you move to it and press Enter.',
    ),
    h('h2', {}, 'Map of libraries'),
    embeddedMap({
      mode,
      scenarioId: params.get('scenario'),
      settings,
      ...startFromQuery(params),
      map: params.get('map') === 'off' ? 'off' : 'on',
    }),
    h('h2', {}, 'After the map'),
    h(
      'p',
      {},
      'The skip link before the map lands here. ',
      h('a', { href: homeUrl() }, 'Back to the lab overview'),
      '.',
    ),
    h('h2', {}, 'Try another setup'),
    h(
      'ul',
      {},
      MODE_IDS.flatMap((id) =>
        PROFILES.filter((p) => !(id === mode.id && p.id === profile)).map((p) =>
          h('li', {}, h('a', { href: link(id, p.id) }, createMode(id)!.label + ' with ' + p.label)),
        ),
      ),
    ),
  );
}
