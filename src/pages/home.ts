// "/": overview and placeholder narrative.

import { MODE_IDS, createMode } from '../modes';
import { h, exampleUrl, modeUrl, stageUrl } from './dom';
import { DEFAULT_SCENARIO, renderPage } from './layout';

const NARRATIVE: { id: string; title: string; text: string }[] = [
  {
    id: 'problem',
    title: 'The problem',
    text:
      'Most web maps assume a pointer and sight. With a keyboard, a switch or a screen reader, ' +
      'the same map is slow to move through, or cannot be used at all.',
  },
  {
    id: 'equivalence',
    title: 'Equivalence',
    text:
      'A table of the same data is not the same experience. The aim is a way to explore: to ' +
      'find what is near, what is next and what contains what.',
  },
  {
    id: 'five-layers',
    title: 'Five layers',
    text:
      'Every way of navigating a map is one choice in each of five layers: structure, ' +
      'navigation, description, input and visual feedback.',
  },
  {
    id: 'strategies',
    title: 'Strategies',
    text:
      'Each mode in this lab is one combination of those choices. Some suit a screen reader, ' +
      'some suit one or two switches, some suit low vision.',
  },
  {
    id: 'compatibility',
    title: 'Compatibility grid',
    text: 'A grid of modes against abilities will go here once the modes have been scored.',
  },
  {
    id: 'data-types',
    title: 'Data types',
    text:
      'Points with no name, points with attributes, lookup zones and overlapping zones each ' +
      'need different handling. The starter scenario has one layer of several types.',
  },
  {
    id: 'takeaways',
    title: 'Takeaways',
    text: 'Notes for people who publish map data will go here as the lab grows.',
  },
];

export function renderHome(root: HTMLElement): void {
  const modes = MODE_IDS.map((id) => createMode(id)!);
  renderPage(
    root,
    { title: 'Overview', current: 'overview' },
    h('h1', {}, 'Accessible Map Navigation Lab'),
    h(
      'p',
      { class: 'lead' },
      'A lab for trying other ways to move around a web map. Each idea is explained, can be ' +
        'tried on real San Mateo County data, and will be scored for different abilities.',
    ),
    h(
      'p',
      {},
      'This text is a short placeholder. The full narrative will replace it section by section.',
    ),
    h('h2', { id: 'modes' }, 'Modes you can try'),
    h(
      'ul',
      { class: 'mode-list' },
      modes.map((mode) =>
        h(
          'li',
          { class: 'card' },
          h('h3', {}, h('a', { href: modeUrl(mode.id, DEFAULT_SCENARIO) }, mode.label)),
          h('p', {}, mode.summary),
          h(
            'p',
            {},
            h(
              'a',
              { href: stageUrl(mode.id, DEFAULT_SCENARIO) },
              'Open the ' + mode.label + ' test stage',
            ),
            ' or ',
            h('a', { href: exampleUrl(mode.id) }, 'see ' + mode.label + ' on an example page'),
            '.',
          ),
        ),
      ),
    ),
    ...NARRATIVE.flatMap((section) => [
      h('h2', { id: section.id }, section.title),
      h('p', {}, section.text),
    ]),
  );
}
