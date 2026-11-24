// Data attribution, shown wherever a layer is displayed (docs/DATA.md).

import type { ScenarioData } from '../data/types';
import { h } from './dom';

export function attribution(
  scenario: ScenarioData,
  options: { compact?: boolean } = {},
): HTMLElement {
  const metas = scenario.layerIds.map((id) => scenario.layers.get(id)!.meta);
  const dates = [...new Set(metas.map((m) => m.snapshotDate))].join(', ');
  const sources = h(
    'ul',
    {},
    metas.map((m) => h('li', {}, h('a', { href: m.sourceUrl, rel: 'noreferrer' }, m.name))),
  );
  return h(
    'div',
    { class: 'attribution' + (options.compact ? ' attribution-compact' : '') },
    h('p', {}, 'Data: County of San Mateo. Snapshot taken ' + dates + '.'),
    h('details', {}, h('summary', {}, 'Data sources (' + metas.length + ' layers)'), sources),
  );
}
