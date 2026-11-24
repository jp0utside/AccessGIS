// "/modes/<mode-id>/stage?scenario=<id>": the full-screen test stage.
// Nothing else is on the page, the map has focus from the start, and Escape always leaves.

import type { InputProfileId } from '../commands/types';
import { secondsText } from '../describe/phrases';
import { PROFILES } from '../input/profiles';
import type { Mode } from '../modes/types';
import { attribution } from '../pages/attribution';
import { scenarioDef } from '../data/catalog';
import { h, modeSelector, modeUrl, stageUrl } from '../pages/dom';
import { SITE_NAME, modeChoices } from '../pages/layout';
import {
  LIMITS,
  VERBOSITIES,
  settingsFromQuery,
  settingsToQuery,
  type Settings,
  type Verbosity,
} from '../session/settings';
import { createLab } from './lab';
import { detailsPanel, menuCard, saidCard, settingsSummary, type MenuItemView } from './widgets';

export async function renderStage(
  root: HTMLElement,
  mode: Mode,
  params: URLSearchParams,
): Promise<void> {
  document.title = mode.label + ' test stage | ' + SITE_NAME;
  const scenarioId = params.get('scenario');
  const scenario = scenarioDef(scenarioId);
  const backUrl = modeUrl(mode.id, scenario.id);
  /** The stage settings as they are in the address bar now, without the scenario. */
  const stageQuery = (): URLSearchParams => {
    const query = new URLSearchParams(location.search);
    query.delete('scenario');
    return query;
  };
  const initial = settingsFromQuery(params);

  const inputSelect = h(
    'select',
    { id: 'stage-input' },
    PROFILES.map((p) => h('option', { value: p.id }, p.label)),
  );
  const verbositySelect = h(
    'select',
    { id: 'stage-verbosity' },
    VERBOSITIES.map((v) => h('option', { value: v.id }, v.label)),
  );
  const screenOff = h('input', { type: 'checkbox', id: 'stage-screen-off' });
  // Scan speed and pause: shown for the one-switch profile, the only one with timed behavior.
  const scanSpeed = h('input', {
    type: 'range',
    id: 'stage-scan',
    min: LIMITS.scanMs.min / 1000,
    max: LIMITS.scanMs.max / 1000,
    step: 0.1,
  });
  const scanValue = h('output', { for: 'stage-scan', class: 'scan-value' });
  const scanPause = h(
    'button',
    { type: 'button', class: 'button small', 'aria-pressed': 'false', 'data-testid': 'scan-pause' },
    'Pause scanning',
  );
  const scanGroup = h(
    'span',
    { class: 'scan-controls', hidden: true },
    h('label', { for: 'stage-scan' }, 'Seconds on each item'),
    scanSpeed,
    scanValue,
    scanPause,
  );
  const mapView = h('div', { class: 'map-view' });
  const host = h(
    'div',
    { class: 'stage-map', id: 'stage-map', tabindex: '0', 'data-testid': 'map-host' },
    mapView,
    h('p', { class: 'screen-off-note' }, 'The screen is off. The map is hidden.'),
  );
  const said = saidCard();
  const caption = said.caption;
  const status = h('p', { class: 'stage-status' }, 'Loading the data.');
  const menu = menuCard((id) => runMenuItem(id));
  const summary = settingsSummary();
  const details = detailsPanel();
  let runMenuItem: (id: string) => void = () => undefined;

  const stage = h(
    'main',
    { class: 'stage', 'data-testid': 'stage' },
    h(
      'div',
      { class: 'stage-bar' },
      h('h1', {}, mode.label + ' test stage'),
      modeSelector(modeChoices(), mode.id, (id) =>
        stageUrl(id, scenario.id, Object.fromEntries(stageQuery())),
      ),
      h('span', { class: 'spacer' }),
      h(
        'span',
        { class: 'scenario' },
        'Scenario ',
        h('span', { class: 'chip' }, scenario.label.split(':')[0]!),
      ),
      h(
        'a',
        { class: 'button small', href: backUrl, 'data-testid': 'leave-stage' },
        'Leave the stage (Escape)',
      ),
    ),
    h(
      'div',
      { class: 'stage-controls', role: 'group', 'aria-label': 'Stage controls' },
      h('label', { for: 'stage-input' }, 'Simulate my input'),
      inputSelect,
      h('label', { for: 'stage-verbosity' }, 'Verbosity'),
      verbositySelect,
      h('label', { class: 'check' }, screenOff, ' Screen off'),
      scanGroup,
    ),
    h(
      'div',
      { class: 'stage-body' },
      h('section', { class: 'stage-main', 'aria-label': 'Map stage' }, host, said.card, status),
      h('div', { class: 'stage-side' }, details.card, menu.card, summary.box),
    ),
  );
  root.replaceChildren(stage);

  const leave = (): void => {
    location.assign(backUrl);
  };
  // Escape leaves from anywhere on the stage, including the controls.
  stage.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      leave();
    }
  });

  let lab;
  try {
    lab = await createLab({
      scenarioId,
      host,
      mapContainer: mapView,
      embedded: false,
      panel: details.panel,
      settings: initial,
      map: params.get('map') === 'off' ? 'off' : 'on',
      onLeave: leave,
    });
  } catch (error) {
    console.error(error);
    status.textContent = 'The data could not be loaded. Press Escape to go back.';
    host.focus();
    return;
  }
  const { ctx, announcer, manager } = lab;
  status.replaceWith(attribution(lab.scenario, { compact: true }));

  announcer.onAnnounce((a) => {
    caption.textContent = a.text;
  });

  // Until the full command menu arrives, the card offers the commands every mode already has.
  const items: (MenuItemView & { run(): void })[] = [
    { id: 'describe', label: 'Describe', run: () => ctx.registry.run('info.describe') },
    { id: 'where', label: 'Where am I', run: () => ctx.registry.run('info.whereAmI') },
    { id: 'layer', label: 'Change layer', run: () => ctx.registry.run('layer.next') },
    { id: 'help', label: 'Help', run: () => ctx.registry.run('mode.help') },
    { id: 'leave', label: 'Leave the stage', run: leave },
  ];
  runMenuItem = (id) => items.find((item) => item.id === id)?.run();
  menu.render({
    title: 'Command menu',
    hint: '',
    open: true,
    pinned: [],
    items,
    scannedId: null,
  });

  const apply = (settings: Settings): void => {
    summary.render([
      { term: 'Input', value: PROFILES.find((p) => p.id === settings.profile)!.label },
      { term: 'Speech', value: VERBOSITIES.find((v) => v.id === settings.verbosity)!.label },
      { term: 'Profile', value: 'Not saved' },
    ]);
    inputSelect.value = settings.profile;
    verbositySelect.value = settings.verbosity;
    screenOff.checked = settings.screenOff;
    scanGroup.hidden = settings.profile !== 'switch1';
    scanSpeed.value = String(settings.scanMs / 1000);
    scanValue.textContent = secondsText(settings.scanMs);
    stage.classList.toggle('screen-off', settings.screenOff);
    document.documentElement.dataset.cursor = settings.cursor;
    const next = settingsToQuery(settings, new URLSearchParams(location.search));
    history.replaceState(null, '', location.pathname + '?' + next.toString());
  };
  apply(ctx.settings.get());
  ctx.settings.subscribe(apply);

  inputSelect.addEventListener('change', () => {
    const profile = inputSelect.value as InputProfileId;
    ctx.settings.set({ profile });
    const info = PROFILES.find((p) => p.id === profile)!;
    announcer.announce('Input: ' + info.label + '. ' + info.description);
  });
  verbositySelect.addEventListener('change', () => {
    ctx.settings.set({ verbosity: verbositySelect.value as Verbosity });
    announcer.announce(
      'Verbosity: ' + VERBOSITIES.find((v) => v.id === verbositySelect.value)!.label + '.',
    );
  });
  screenOff.addEventListener('change', () => {
    ctx.settings.set({ screenOff: screenOff.checked });
    announcer.announce(screenOff.checked ? 'Screen off. The map is hidden.' : 'Screen on.');
  });

  scanSpeed.addEventListener('change', () => {
    ctx.settings.set({ scanMs: Number(scanSpeed.value) * 1000 });
    announcer.announce(secondsText(ctx.settings.get().scanMs) + ' on each item.');
  });
  scanPause.addEventListener('click', () => {
    ctx.registry.run('scan.toggle', {}, { profile: ctx.settings.get().profile, input: 'pointer' });
  });
  ctx.registry.onResult((entry) => {
    if (entry.result.kind !== 'scan' || entry.result.action === 'speed') return;
    const paused = entry.result.action === 'paused';
    scanPause.setAttribute('aria-pressed', String(paused));
    scanPause.textContent = paused ? 'Resume scanning' : 'Pause scanning';
  });

  manager.enter(mode);
  host.focus();
  stage.dataset.ready = 'true';
}
