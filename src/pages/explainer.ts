// "/modes/<mode-id>?scenario=<id>": what a mode is, its keys, and the way into the stage.

import { SCENARIOS, scenarioDef } from '../data/catalog';
import type { InputProfileId } from '../commands/types';
import { PROFILES } from '../input/profiles';
import type { Mode } from '../modes/types';
import { h, exampleUrl, modeSelector, modeUrl, stageUrl } from './dom';
import { modeChoices, renderPage } from './layout';

const CONTEXT_LABEL: Record<string, string> = {
  cells: 'Moving between cells',
  features: 'Stepping through places',
  menu: 'In the command menu',
};

function keyTable(mode: Mode, profile: InputProfileId): HTMLElement {
  const rows: { key: string; does: string; when: string }[] = [];
  for (const b of mode.bindings) {
    if (b.profile !== profile) continue;
    const when = b.when ? (CONTEXT_LABEL[b.when] ?? b.when) : 'Always';
    if (rows.some((r) => r.key === b.keyLabel && r.does === b.does && r.when === when)) continue;
    rows.push({ key: b.keyLabel, does: b.does, when });
  }
  // Escape closes one thing at a time, so what it does depends on what is open.
  rows.push(
    { key: 'Escape', does: 'Go back one page, or close the menu', when: CONTEXT_LABEL.menu! },
    { key: 'Escape', does: 'Leave the map', when: 'When the menu is closed' },
  );
  const label = PROFILES.find((p) => p.id === profile)!.label;
  return h(
    'table',
    {},
    h('caption', {}, 'Keys for the input profile: ' + label),
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { scope: 'col' }, 'Key'),
        h('th', { scope: 'col' }, 'What it does'),
        h('th', { scope: 'col' }, 'When'),
      ),
    ),
    h(
      'tbody',
      {},
      rows.map((r) =>
        h('tr', {}, h('th', { scope: 'row' }, r.key), h('td', {}, r.does), h('td', {}, r.when)),
      ),
    ),
  );
}

export function renderExplainer(root: HTMLElement, mode: Mode, scenarioId: string | null): void {
  const scenario = scenarioDef(scenarioId);
  const layers: [string, string][] = [
    ['Structure', mode.layers.structure],
    ['Navigation', mode.layers.navigation],
    ['Description', mode.layers.description],
    ['Input', mode.layers.input],
    ['Visual feedback', mode.layers.visual],
  ];
  renderPage(
    root,
    { title: mode.label, current: 'modes' },
    h(
      'div',
      { class: 'mode-row' },
      h('span', { class: 'smallcaps', 'aria-hidden': 'true' }, 'Mode'),
      modeSelector(modeChoices(), mode.id, (id) => modeUrl(id, scenario.id), { large: true }),
      h('span', { class: 'spacer' }),
      h(
        'span',
        { class: 'scenario' },
        'Scenario ',
        h('span', { class: 'chip' }, scenario.label.split(':')[0]!),
      ),
    ),
    h('h1', {}, mode.label),
    h('p', { class: 'lead' }, mode.summary),
    h(
      'p',
      {},
      h(
        'a',
        { class: 'button', href: stageUrl(mode.id, scenario.id), 'data-testid': 'open-stage' },
        'Open the test stage',
      ),
    ),
    h(
      'p',
      {},
      'The test stage fills the screen. Escape brings you back to this page; if the command ' +
        'menu is open, Escape closes that first. ',
      'You can also ',
      h('a', { href: exampleUrl(mode.id) }, 'try this mode on an example page'),
      ', where the map sits among other content.',
    ),
    h('h2', {}, 'The five layers'),
    h(
      'dl',
      { class: 'layers' },
      layers.flatMap(([term, text]) => [h('dt', {}, term), h('dd', {}, text)]),
    ),
    h('h2', {}, 'Keys'),
    h(
      'p',
      {},
      'On the stage the map is an application region, so single letter keys go to the map ' +
        'and not to the screen reader. Tab always moves focus out of the map.',
    ),
    ...PROFILES.map((p) => keyTable(mode, p.id)),
    h('h2', {}, 'Commands this mode uses'),
    h('p', {}, h('code', {}, mode.commands.join(', '))),
    h('h2', {}, 'Scenarios'),
    h(
      'p',
      {},
      'A scenario is a fixed set of layers. This page and its test stage use the scenario ',
      'marked as current.',
    ),
    h(
      'ul',
      { 'data-testid': 'scenarios' },
      SCENARIOS.map((s) =>
        h(
          'li',
          {},
          s.id === scenario.id
            ? h('strong', {}, s.label + ' (current)')
            : h('a', { href: modeUrl(mode.id, s.id) }, s.label),
        ),
      ),
    ),
  );
}
