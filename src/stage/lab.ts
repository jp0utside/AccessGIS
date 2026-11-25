// Builds the working parts behind a map (stage or embedded): data, commands, announcer,
// map surface and the mode manager.

import { getAnnouncer, type Announcer } from '../a11y/announcer';
import { registerCoreCommands } from '../commands/core';
import { CommandRegistry } from '../commands/registry';
import { openScenario } from '../data/load';
import type { ScenarioData } from '../data/types';
import { setUpFilterMenu } from '../filter/filter-menu';
import { createLazySurface, type LazySurface } from '../map/lazy-surface';
import { NullSurface, type MapSurface } from '../map/surface';
import { MenuController } from '../menu/menu';
import { createMode } from '../modes';
import { ModeManager } from '../modes/manager';
import {
  NULL_LIST,
  NULL_PANEL,
  type InfoPanel,
  type ListView,
  type Mode,
  type ModeContext,
} from '../modes/types';
import { Session } from '../session/session';
import { setUpProfiles, type ProfileSession } from '../session/profile-menu';
import { ProfileStore, profileUrl, type Profile } from '../session/profiles';
import { SettingsStore, type Settings } from '../session/settings';
import { BASEMAP_MESSAGES, BasemapKeyStore } from '../site/basemap-key';
import { keyUrl } from '../site/paths';

export interface Lab {
  scenario: ScenarioData;
  ctx: ModeContext;
  manager: ModeManager;
  announcer: Announcer;
  surface: MapSurface &
    Partial<Pick<LazySurface, 'state' | 'onState' | 'basemap' | 'onBasemap' | 'dropBasemap'>>;
  profiles: ProfileSession;
  /** The link to this stage setup, with the profile's name when one is in use. */
  shareUrl(): string;
  destroy(): void;
}

export interface LabOptions {
  scenarioId: string | null;
  host: HTMLElement;
  mapContainer: HTMLElement;
  embedded: boolean;
  /** The details panel beside the map. */
  panel?: InfoPanel;
  /** The list beside the map, for the list mode. */
  list?: ListView;
  settings: Partial<Settings>;
  /** The scenario and mode ids of this page, for profile links. */
  modeId: string;
  /** Open a profile that was saved in another mode (the stage does; an example page cannot). */
  openProfile?(profile: Profile): void;
  /** The profile named in the page address. */
  profileName?: string | null;
  /** The layer the focus moves through at the start, instead of the scenario's default. */
  layerId?: string | null;
  /** Start the mode at this feature of that layer (docs/DESIGN.md section 12.2). */
  start?: number | null;
  /** "off" skips the map (the query string "map=off"), for fast checks of the text side. */
  map?: 'on' | 'off';
  onLeave(mode: Mode): void;
}

/**
 * Where a mode starts, from the page address: "layer=libraries&start=6" starts on feature 6 of
 * the libraries layer. Both are optional.
 */
export function startFromQuery(params: URLSearchParams): Pick<LabOptions, 'layerId' | 'start'> {
  const start = params.get('start');
  const id = start === null || start.trim() === '' ? NaN : Number(start);
  return { layerId: params.get('layer'), start: Number.isInteger(id) ? id : null };
}

/** What tests and measurements read: the command log and what was announced. */
export interface LabProbe {
  log(): unknown[];
  inputCount(): number;
  /** Every physical press, including those the input timing settings dropped. */
  pressCount(): number;
  ignored(): unknown[];
  announcements(): string[];
  focus(): { layerId: string; id: number; label: string } | null;
  mode(): string | null;
  mapState(): string;
  /**
   * Resolves when no command is waiting for data any more. A command whose data is not here
   * yet runs a moment later (docs/DESIGN.md section 13.2), so a test waits for this before it
   * reads what a key press did.
   */
  settled(): Promise<void>;
  /** The session recording, when the page has a recorder (the stage does). */
  recording?(): unknown;
}

declare global {
  interface Window {
    __lab?: LabProbe;
  }
}

/**
 * Tell the visitor when the map had to go on without a basemap: the key was refused, or the
 * basemap service did not answer. `show` puts the text on the page; it is also announced,
 * after what was said last, so that it does not cut that off.
 */
export function watchBasemap(lab: Lab, show: (text: string) => void): void {
  let told = false;
  const tell = (state: LazySurface['basemap']): void => {
    if (told || (state !== 'rejected' && state !== 'unreachable')) return;
    told = true;
    const text = BASEMAP_MESSAGES[state];
    show(text);
    const { announcer } = lab;
    const say = (): void => {
      const said = announcer.history[announcer.history.length - 1]?.text ?? '';
      announcer.announce((said ? said + ' ' : '') + text);
    };
    // The answer about the key can come before the mode has said where it starts. Then the
    // message waits for that, and follows it.
    if (lab.manager.current) return say();
    const stop = announcer.onAnnounce(() => {
      stop();
      queueMicrotask(say);
    });
  };
  lab.surface.onBasemap?.(tell);
  if (lab.surface.basemap) tell(lab.surface.basemap);
}

export async function createLab(options: LabOptions): Promise<Lab> {
  // Only the scenario's manifest is read here. Everything else is loaded when a mode or a
  // command needs it (docs/DESIGN.md section 13.2).
  const scenario = await openScenario(options.scenarioId);
  const registry = new CommandRegistry();
  const session = new Session(scenario);
  if (options.layerId && scenario.layers.has(options.layerId)) session.setLayer(options.layerId);
  const removeCore = registerCoreCommands(registry, session);
  const announcer = getAnnouncer();
  const surface: Lab['surface'] =
    options.map === 'off' ? new NullSurface() : createLazySurface(options.mapContainer, scenario);
  const settings = new SettingsStore(options.settings);
  const menu = new MenuController({ session, settings, registry, embedded: options.embedded });
  const ctx: ModeContext = {
    session,
    registry,
    announcer,
    surface,
    menu,
    panel: options.panel ?? NULL_PANEL,
    list: options.list ?? NULL_LIST,
    settings,
    host: options.host,
    embedded: options.embedded,
    start: options.start ?? null,
  };
  const manager = new ModeManager(ctx, { onLeave: options.onLeave });
  setUpFilterMenu(menu, session);

  // The basemap key: a row of the Settings page that opens a page of its own. The key itself
  // is typed on the key page, because a menu cannot take text.
  const keys = new BasemapKeyStore();
  menu.addPage('basemap', {
    title: 'Basemap key',
    value: () => (keys.key() ? 'In use' : 'None'),
    items: () => [
      {
        id: 'basemap-enter',
        label: keys.key() ? 'Change the key' : 'Enter a key',
        act: {
          type: 'note',
          text: () => {
            location.assign(keyUrl(location.pathname + location.search));
            return 'Opening the basemap key page.';
          },
        },
      },
      ...(keys.key()
        ? [
            {
              id: 'basemap-remove',
              label: 'Remove the key',
              act: {
                type: 'note' as const,
                text: () => {
                  keys.setNone();
                  surface.dropBasemap?.();
                  return 'The key was removed. The map shows no basemap.';
                },
              },
            },
          ]
        : []),
    ],
  });

  const shareUrl = (name: string | null): string =>
    profileUrl(location.origin, options.modeId, scenario.id, settings.get(), name);
  const profiles = setUpProfiles({
    menu,
    store: new ProfileStore(() => window.localStorage),
    settings,
    modeId: () => options.modeId,
    modeLabel: (id) => createMode(id)?.label ?? id,
    shareUrl,
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    openMode: options.openProfile,
    initialName: options.profileName,
  });

  window.__lab = {
    log: () => registry.log.map((e) => ({ ...e })),
    inputCount: () => registry.inputCount(),
    pressCount: () => registry.pressCount(),
    ignored: () => registry.ignored.map((e) => ({ ...e })),
    announcements: () => announcer.history.map((a) => a.text),
    focus: () => {
      const f = session.focusFacts();
      return f ? { layerId: f.layerId, id: f.id, label: f.label } : null;
    },
    mode: () => manager.current?.id ?? null,
    mapState: () => surface.state ?? 'off',
    settled: () => registry.settled(),
  };

  return {
    scenario,
    ctx,
    manager,
    announcer,
    surface,
    profiles,
    shareUrl: () => shareUrl(profiles.name),
    destroy() {
      manager.exit();
      removeCore();
      surface.destroy();
      delete window.__lab;
    },
  };
}
