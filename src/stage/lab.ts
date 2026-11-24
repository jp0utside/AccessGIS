// Builds the working parts behind a map (stage or embedded): data, commands, announcer,
// map surface and the mode manager.

import { getAnnouncer, type Announcer } from '../a11y/announcer';
import { registerCoreCommands } from '../commands/core';
import { CommandRegistry } from '../commands/registry';
import { loadScenario } from '../data/load';
import type { ScenarioData } from '../data/types';
import { createLazySurface, type LazySurface } from '../map/lazy-surface';
import { NullSurface, type MapSurface } from '../map/surface';
import { MenuController } from '../menu/menu';
import { ModeManager } from '../modes/manager';
import { NULL_PANEL, type InfoPanel, type Mode, type ModeContext } from '../modes/types';
import { Session } from '../session/session';
import { SettingsStore, type Settings } from '../session/settings';

export interface Lab {
  scenario: ScenarioData;
  ctx: ModeContext;
  manager: ModeManager;
  announcer: Announcer;
  surface: MapSurface & Partial<Pick<LazySurface, 'state' | 'onState'>>;
  destroy(): void;
}

export interface LabOptions {
  scenarioId: string | null;
  host: HTMLElement;
  mapContainer: HTMLElement;
  embedded: boolean;
  /** The details panel beside the map. */
  panel?: InfoPanel;
  settings: Partial<Settings>;
  /** "off" skips the map (the query string "map=off"), for fast checks of the text side. */
  map?: 'on' | 'off';
  onLeave(mode: Mode): void;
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
}

declare global {
  interface Window {
    __lab?: LabProbe;
  }
}

export async function createLab(options: LabOptions): Promise<Lab> {
  const scenario = await loadScenario(options.scenarioId);
  const registry = new CommandRegistry();
  const session = new Session(scenario);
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
    settings,
    host: options.host,
    embedded: options.embedded,
  };
  const manager = new ModeManager(ctx, { onLeave: options.onLeave });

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
  };

  return {
    scenario,
    ctx,
    manager,
    announcer,
    surface,
    destroy() {
      manager.exit();
      removeCore();
      surface.destroy();
      delete window.__lab;
    },
  };
}
