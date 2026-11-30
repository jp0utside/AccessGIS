// "/modes/<mode-id>/stage?scenario=<id>": the full-screen test stage.
// Nothing else is on the page, the map has focus from the start, and Escape leaves (after
// closing the command menu, if that is open).

import type { InputProfileId } from '../commands/types';
import type { ActiveFilter } from '../filter/filter';
import {
  FILTER_PARAM,
  filterFromParam,
  filterNeeds,
  filterToParam,
  resolveFilter,
} from '../filter/filter';
import { FindController } from '../find/find';
import { filterStateText, secondsText } from '../describe/phrases';
import { layerDef } from '../data/catalog';
import { findCard } from './find-card';
import { PROFILES } from '../input/profiles';
import type { Mode, ModeContext } from '../modes/types';
import { attribution } from '../pages/attribution';
import { scenarioDef } from '../data/catalog';
import { h, modeSelector, modeUrl, stageUrl } from '../pages/dom';
import { SITE_NAME, modeChoices, siteFooter } from '../pages/layout';
import {
  LIMITS,
  VERBOSITIES,
  settingsFromQuery,
  settingsToQuery,
  type Settings,
  type Verbosity,
} from '../session/settings';
import { PROFILE_PARAM, profileUrl } from '../session/profiles';
import { benchmarkTask, tasksFor, type BenchmarkTask } from '../benchmark/tasks';
import { createMode } from '../modes';
import { SessionRecorder, taskResultText, watchStage } from '../session/recorder';
import { TaskRunner } from '../session/task-runner';
import { createLab, startFromQuery, watchBasemap } from './lab';
import { sessionCard } from './session-card';
import {
  detailsPanel,
  filterCard,
  listCard,
  menuCard,
  menuHint,
  menuViewOf,
  saidCard,
  settingsSummary,
} from './widgets';

/** "task=<id>" in the address picks a benchmark task; "record=on" turns recording on. */
export const TASK_PARAM = 'task';
export const RECORD_PARAM = 'record';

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
  // A task named in the address puts the mode at the task's start from the first moment.
  const namedTask = benchmarkTask(params.get(TASK_PARAM));
  const initialTask = namedTask?.scenario === scenario.id ? namedTask : null;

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
    h('p', { class: 'list-only-note' }, 'The map is hidden. The list is shown.'),
  );
  const said = saidCard();
  const caption = said.caption;
  const status = h('p', { class: 'stage-status' }, 'Loading the data.');
  // Shown only when the map had to go on without a basemap (a refused key, no answer).
  const basemapNote = h('p', {
    class: 'basemap-note',
    hidden: true,
    'data-testid': 'basemap-note',
  });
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
  // The filter that is on is always in sight, with the way to take it off.
  const filterBox = filterCard(() => {
    running?.registry.run(
      'filter.clear',
      {},
      { profile: running.settings.get().profile, input: 'pointer' },
    );
  });
  filterBox.render(null);
  let runMenuItem: (id: string) => void = () => undefined;
  // The list mode's list sits beside the map. A click on a line is a command, like a key.
  const views = h('div', { class: 'stage-views', 'data-testid': 'stage-views' });
  const list = listCard(views, (id) => {
    running?.registry.run(
      'focus.jumpTo',
      { id },
      { profile: running.settings.get().profile, input: 'pointer' },
    );
  });
  views.append(list.card, host);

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
      h(
        'section',
        { class: 'stage-main', 'aria-label': 'Map stage' },
        views,
        said.card,
        basemapNote,
        status,
      ),
      h(
        'div',
        { class: 'stage-side', 'data-testid': 'stage-side' },
        filterBox.card,
        details.card,
        menu.card,
        summary.box,
        profileForm,
      ),
    ),
  );
  // Every page says what the site is, the stage included. The footer closes the side column,
  // so it takes no height from the map.
  const footer = siteFooter({ compact: true });
  stage.querySelector('[data-testid="stage-side"]')!.append(footer);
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
    running.registry.run(
      step.command,
      step.args,
      { profile: running.settings.get().profile, input: 'Escape' },
      { urgent: true },
    );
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
      ...(initialTask
        ? { layerId: initialTask.layer, start: initialTask.start }
        : startFromQuery(params)),
      profileName: params.get(PROFILE_PARAM),
      // A profile saved in another mode opens that mode's stage with the profile's settings.
      openProfile: (profile) => {
        const target = profileUrl('', profile.mode, scenario.id, profile.settings, profile.name);
        const query = new URLSearchParams(target.slice(target.indexOf('?') + 1));
        if (params.get('map') === 'off') query.set('map', 'off');
        location.assign(target.slice(0, target.indexOf('?') + 1) + query.toString());
      },
      panel: details.panel,
      list: list.view,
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
  watchBasemap(lab, (text) => {
    basemapNote.textContent = text;
    basemapNote.hidden = false;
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

  // Filter and find (docs/DESIGN.md section 13.3).
  const { session } = ctx;
  const store = session.scenario.store;
  /** Put a filter on from its address form, once the files it reads are here. */
  const applyFilter = async (spec: ActiveFilter['spec'] | null): Promise<void> => {
    if (!spec) return;
    await store.ensure(() => [
      { layer: session.layerId, kind: 'order' },
      ...filterNeeds(session, spec),
    ]);
    const filter = resolveFilter(session, spec);
    if (filter && filter.ids.size > 0) session.setFilter(filter);
  };
  const find = new FindController({
    session,
    registry: ctx.registry,
    profile: () => ctx.settings.get().profile,
  });
  const finder = findCard({
    find,
    announcer,
    enabled: mode.commands.includes('focus.jumpTo'),
    loadNames: () => store.ensure(() => [{ layer: session.layerId, kind: 'names' }]),
    backToMap: () => host.focus(),
    nounMany: () => layerDef(session.layerId).noun.many,
  });
  filterBox.card.after(finder.card);
  if (mode.commands.includes('focus.jumpTo')) {
    // The Slash key on the map, and "Find by name" in the menu, move to the field.
    ctx.registry.register('find.open', () => {
      finder.reset();
      finder.input.focus();
      return {
        kind: 'find',
        command: 'find.open',
        noun: layerDef(session.layerId).noun,
        count: find.searchable,
      };
    });
  }
  /** The filter card and the page address follow the filter and the layer. */
  const showFilter = (): void => {
    const state = session.filterState();
    filterBox.render(state ? filterStateText(state).replace(/^Filter: /, '') : null);
    const next = new URLSearchParams(location.search);
    if (session.filter) next.set(FILTER_PARAM, filterToParam(session.filter.spec));
    else next.delete(FILTER_PARAM);
    // A filter is of one layer, so the address names the layer when it is not the usual one.
    if (session.layerId !== lab.scenario.defaultFocusLayer) next.set('layer', session.layerId);
    else if (!initialTask) next.delete('layer');
    history.replaceState(null, '', location.pathname + '?' + next.toString());
  };
  ctx.registry.onResult((entry) => {
    const { kind } = entry.result;
    if (kind !== 'filter' && kind !== 'layerChanged' && kind !== 'level') return;
    finder.reset();
    showFilter();
    drawMenu();
  });

  // Test sessions: recording, and the task runner (docs/DESIGN.md section 12.3).
  const recorder = new SessionRecorder(() => window.sessionStorage);
  watchStage(recorder, { registry: ctx.registry, announcer, settings: ctx.settings });
  const notePage = (): void =>
    recorder.add({
      type: 'page',
      mode: mode.id,
      scenario: scenario.id,
      layer: ctx.session.layerId,
      settings: ctx.settings.get(),
    });
  const runner = new TaskRunner({
    registry: ctx.registry,
    session: ctx.session,
    modeId: () => mode.id,
    profile: () => ctx.settings.get().profile,
    // A fresh mode at the task's start: the same clean state as a new page load.
    restart: async (task) => {
      manager.exit();
      // A filter that is on stays on, so a task can start filtered.
      const kept = session.layerId === task.layer ? (session.filter?.spec ?? null) : null;
      ctx.session.setLayer(task.layer);
      await applyFilter(kept);
      showFilter();
      ctx.start = task.start;
      await manager.enterWhenReady(createMode(mode.id)!);
      drawMenu();
      host.focus();
    },
  });
  runner.onEvent((event) => {
    if (event.type === 'start') {
      recorder.add({
        type: 'task-start',
        task: event.task.id,
        question: event.task.question,
        mode: mode.id,
      });
      // The menu now has "Give up the task".
      ctx.menu.changed();
      return;
    }
    recorder.add({ type: 'task-end', ...event.result });
    recorder.persist();
    ctx.menu.changed();
    if (event.result.outcome !== 'reached') return;
    // The mode announces the place first. One announcement then carries both, so the result
    // does not cut the name of the place off.
    const text = 'Task done. ' + taskResultText(event.result, event.task.targetLabel);
    queueMicrotask(() => {
      const said = announcer.history[announcer.history.length - 1]?.text ?? '';
      announcer.announce((said ? said + ' ' : '') + text);
    });
  });
  // While a task runs the command menu offers the way out of it, for every input profile.
  ctx.menu.setSessionItems(() =>
    runner.current
      ? [
          {
            id: 'give-up',
            label: 'Give up the task',
            act: {
              type: 'note',
              text: () => {
                const ended = runner.giveUp();
                return ended ? 'Task ended. ' + taskResultText(ended) : 'No task is running.';
              },
            },
          },
        ]
      : [],
  );
  const testSession = sessionCard({
    recorder,
    runner,
    announcer,
    tasks: tasksFor(scenario.id),
    initialTask,
    onRecordingStarted: notePage,
    onTaskPicked: (task: BenchmarkTask | null) => {
      const next = new URLSearchParams(location.search);
      if (task) next.set(TASK_PARAM, task.id);
      else next.delete(TASK_PARAM);
      history.replaceState(null, '', location.pathname + '?' + next.toString());
    },
  });
  footer.before(testSession.card);
  if (window.__lab) window.__lab.recording = () => recorder.recording;
  // "record=on" in the address turns recording on, unless a recording is already there.
  if (params.get(RECORD_PARAM) === 'on' && recorder.state === 'off') recorder.start();
  // A recording that was on when the last stage was left carries on here.
  notePage();
  window.addEventListener('pagehide', () => {
    runner.abandon();
    recorder.persist();
  });

  host.focus();
  try {
    // A filter named in the address is on from the first moment.
    await applyFilter(filterFromParam(params.get(FILTER_PARAM)));
    showFilter();
    // The mode starts once the data it begins with is here, and no sooner than that.
    await manager.enterWhenReady(mode);
  } catch (error) {
    console.error(error);
    announcer.announce('The data could not be loaded. Press Escape to go back.');
    return;
  }
  drawMenu();
  stage.dataset.ready = 'true';
}
