// "/modes/<mode-id>/stage?scenario=<id>": the full-screen test stage.
// Nothing else is on the page, the map has focus from the start, and Escape always leaves.

import type { InputProfileId } from '../commands/types';
import { PROFILES } from '../input/profiles';
import type { Mode } from '../modes/types';
import { attribution } from '../pages/attribution';
import { h, modeUrl } from '../pages/dom';
import { SITE_NAME } from '../pages/layout';
import { VERBOSITIES, settingsFromQuery, type Settings, type Verbosity } from '../session/settings';
import { createLab } from './lab';

export async function renderStage(
  root: HTMLElement,
  mode: Mode,
  params: URLSearchParams,
): Promise<void> {
  document.title = mode.label + ' test stage | ' + SITE_NAME;
  const scenarioId = params.get('scenario');
  const backUrl = modeUrl(mode.id, scenarioId ?? 'starter');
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
  const mapView = h('div', { class: 'map-view' });
  const host = h(
    'div',
    { class: 'stage-map', id: 'stage-map', tabindex: '0', 'data-testid': 'map-host' },
    mapView,
    h('p', { class: 'screen-off-note' }, 'The screen is off. The map is hidden.'),
  );
  const caption = h('p', { class: 'caption', 'aria-hidden': 'true', 'data-testid': 'caption' });
  const status = h('p', { class: 'stage-status' }, 'Loading the data.');
  const foot = h('div', { class: 'stage-foot' }, caption, status);

  const stage = h(
    'main',
    { class: 'stage', 'data-testid': 'stage' },
    h(
      'div',
      { class: 'stage-bar' },
      h('h1', {}, mode.label + ' test stage'),
      h(
        'div',
        { class: 'stage-controls', role: 'group', 'aria-label': 'Stage controls' },
        h('label', { for: 'stage-input' }, 'Simulate my input'),
        inputSelect,
        h('label', { for: 'stage-verbosity' }, 'Verbosity'),
        verbositySelect,
        h('label', { class: 'check' }, screenOff, ' Screen off'),
        h(
          'a',
          { class: 'button', href: backUrl, 'data-testid': 'leave-stage' },
          'Leave the stage (Escape)',
        ),
      ),
    ),
    host,
    foot,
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

  const apply = (settings: Settings): void => {
    inputSelect.value = settings.profile;
    verbositySelect.value = settings.verbosity;
    screenOff.checked = settings.screenOff;
    stage.classList.toggle('screen-off', settings.screenOff);
    const next = new URLSearchParams(location.search);
    next.set('input', settings.profile);
    next.set('verbosity', settings.verbosity);
    if (settings.screenOff) next.set('screen', 'off');
    else next.delete('screen');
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

  manager.enter(mode);
  host.focus();
  stage.dataset.ready = 'true';
}
