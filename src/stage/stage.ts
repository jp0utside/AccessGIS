// "/modes/<mode-id>/stage?scenario=<id>": the full-screen test stage.
// Nothing else is on the page, the map has focus from the start, and Escape leaves (after
// closing the command menu, if that is open).

import type { InputProfileId } from '../commands/types';
import { secondsText } from '../describe/phrases';
import { PROFILES } from '../input/profiles';
import type { Mode, ModeContext } from '../modes/types';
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
import { PROFILE_PARAM, profileUrl } from '../session/profiles';
import { createLab, startFromQuery } from './lab';
import { detailsPanel, menuCard, menuHint, menuViewOf, saidCard, settingsSummary } from './widgets';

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
  // Naming a profile needs typing, so it sits here for keyboard and pointer users. Switch
  // users save from the menu's Profiles page, which gives the profile the next free name.
  const profileName = h('input', {
    type: 'text',
    id: 'stage-profile-name',
    class: 'field',
    maxlength: 40,
    autocomplete: 'off',
  });
  const profileForm = h(
    'form',
    { class: 'profile-form', 'data-testid': 'profile-form' },
    h('label', { for: 'stage-profile-name' }, 'Profile name'),
    profileName,
    h('button', { type: 'submit', class: 'button small' }, 'Save profile'),
  );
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
      h('div', { class: 'stage-side' }, details.card, menu.card, summary.box, profileForm),
    ),
  );
  root.replaceChildren(stage);

  const leave = (): void => {
    location.assign(backUrl);
  };
  // Escape works from anywhere on the stage, including the controls and the menu card. It
  // closes one thing at a time: a menu page, then the menu. With nothing open it leaves.
  stage.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    const step = running?.menu.escapeStep();
    if (!running || !step) return leave();
    running.registry.run(step.command, step.args, {
      profile: running.settings.get().profile,
      input: 'Escape',
    });
  });
  /** The mode context, once the data has loaded. */
  let running: ModeContext | null = null;

  let lab: Awaited<ReturnType<typeof createLab>>;
  try {
    lab = await createLab({
      scenarioId,
      host,
      mapContainer: mapView,
      embedded: false,
      modeId: mode.id,
      ...startFromQuery(params),
      profileName: params.get(PROFILE_PARAM),
      // A profile saved in another mode opens that mode's stage with the profile's settings.
      openProfile: (profile) => {
        const target = profileUrl('', profile.mode, scenario.id, profile.settings, profile.name);
        const query = new URLSearchParams(target.slice(target.indexOf('?') + 1));
        if (params.get('map') === 'off') query.set('map', 'off');
        location.assign(target.slice(0, target.indexOf('?') + 1) + query.toString());
      },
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
  running = ctx;
  status.replaceWith(attribution(lab.scenario, { compact: true }));

  announcer.onAnnounce((a) => {
    caption.textContent = a.text;
  });

  // The command menu card is drawn from the menu's facts. A click on a row is the same
  // command a key or a switch would run.
  const drawMenu = (): void => {
    menu.render(menuViewOf(ctx.menu.facts(), menuHint(ctx.settings.get(), manager.current)));
  };
  runMenuItem = (itemId) => {
    ctx.registry.run(
      'menu.select',
      { itemId },
      { profile: ctx.settings.get().profile, input: 'pointer' },
    );
  };
  ctx.menu.onChange(drawMenu);

  const apply = (settings: Settings): void => {
    summary.render([
      { term: 'Input', value: PROFILES.find((p) => p.id === settings.profile)!.label },
      { term: 'Speech', value: VERBOSITIES.find((v) => v.id === settings.verbosity)!.label },
      { term: 'Profile', value: lab.profiles.summary() },
    ]);
    inputSelect.value = settings.profile;
    verbositySelect.value = settings.verbosity;
    screenOff.checked = settings.screenOff;
    scanGroup.hidden = settings.profile !== 'switch1';
    scanSpeed.value = String(settings.scanMs / 1000);
    scanValue.textContent = secondsText(settings.scanMs);
    drawMenu();
    stage.classList.toggle('screen-off', settings.screenOff);
    document.documentElement.dataset.cursor = settings.cursor;
    const next = settingsToQuery(settings, new URLSearchParams(location.search));
    // The address names the profile only while the settings are still the profile's.
    if (lab.profiles.name && !lab.profiles.changed) next.set(PROFILE_PARAM, lab.profiles.name);
    else next.delete(PROFILE_PARAM);
    history.replaceState(null, '', location.pathname + '?' + next.toString());
  };
  apply(ctx.settings.get());
  ctx.settings.subscribe(apply);
  lab.profiles.onChange(() => apply(ctx.settings.get()));
  profileForm.addEventListener('submit', (event) => {
    event.preventDefault();
    announcer.announce(lab.profiles.save(profileName.value));
    profileName.value = '';
  });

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
  drawMenu();
  host.focus();
  stage.dataset.ready = 'true';
}
