// The "Profiles" page of the command menu: save the current settings, switch to a saved
// profile, share the settings as a link, delete a profile. Because it is a menu page it works
// with every input profile, including one switch.

import type { MenuController, MenuItemDef } from '../menu/menu';
import { ProfileStore, cleanProfileName, sameSettings, type Profile } from './profiles';
import type { SettingsStore } from './settings';

export interface ProfileDeps {
  menu: MenuController;
  store: ProfileStore;
  settings: SettingsStore;
  /** The id of the mode that is running. */
  modeId(): string;
  /** The label of a mode, for the list. */
  modeLabel(modeId: string): string;
  /** The link to the current mode with these settings. */
  shareUrl(name: string | null): string;
  /** Put text on the clipboard. Resolves false when the browser would not. */
  copy(text: string): Promise<boolean>;
  /** Open a profile that was saved in another mode. Not given on an example page. */
  openMode?(profile: Profile): void;
  /** The profile named in the page address, if any. */
  initialName?: string | null;
}

export interface ProfileSession {
  /** The profile in use, or null. */
  readonly name: string | null;
  /** True when the settings were changed after the profile was saved or loaded. */
  readonly changed: boolean;
  /** "Commute", "Commute, changed" or "Not saved": for the settings summary. */
  summary(): string;
  /** Save the current settings. With no name the next free "Profile N" is used. */
  save(name?: string): string;
  onChange(listener: () => void): void;
}

export function setUpProfiles(deps: ProfileDeps): ProfileSession {
  const { menu, store, settings } = deps;
  let active: string | null = deps.initialName ? cleanProfileName(deps.initialName) : null;
  // The settings the active profile stands for.
  let baseline = active ? settings.get() : null;
  const listeners: (() => void)[] = [];
  const changed = (): boolean => baseline !== null && !sameSettings(baseline, settings.get());
  const notify = (): void => {
    listeners.forEach((l) => l());
    menu.changed();
  };
  settings.subscribe(notify);

  const use = (name: string): void => {
    active = name;
    baseline = settings.get();
    notify();
  };

  const save = (name?: string): string => {
    const wanted = cleanProfileName(name ?? '') || store.nextName();
    const saved = store.save(wanted, deps.modeId(), settings.get());
    use(wanted);
    if (saved) return 'Saved as ' + saved.name + '.';
    // The fallback: the address of the page always holds the current settings.
    return (
      'This browser did not save the profile. The address of this page holds these ' +
      'settings. Copy the link to keep them.'
    );
  };

  const apply = (profile: Profile): string => {
    if (profile.mode && profile.mode !== deps.modeId() && deps.openMode) {
      deps.openMode(profile);
      return 'Opening ' + profile.name + ' in ' + deps.modeLabel(profile.mode) + '.';
    }
    settings.set(profile.settings);
    use(profile.name);
    return 'Profile ' + profile.name + '.';
  };

  let lastCopy = '';
  menu.addPage('profiles', {
    title: 'Profiles',
    items(): MenuItemDef[] {
      const saved = store.list();
      const items: MenuItemDef[] = [
        {
          id: 'profile-save',
          label: 'Save these settings as a new profile',
          act: { type: 'note', text: () => save() },
        },
      ];
      if (active && changed()) {
        const name = active;
        items.push({
          id: 'profile-update',
          label: 'Save the changes to ' + name,
          act: { type: 'note', text: () => save(name) },
        });
      }
      items.push({
        id: 'profile-link',
        label: 'Copy a link to these settings',
        act: {
          type: 'note',
          text: () => {
            const url = deps.shareUrl(active);
            // The copy finishes later; what is said now is true either way.
            void deps.copy(url).then((ok) => {
              lastCopy = ok ? 'copied' : 'failed';
              menu.changed();
            });
            return 'The link is in the address bar, and was sent to the clipboard.';
          },
        },
        ...(lastCopy ? { value: lastCopy === 'copied' ? 'Copied' : 'Not copied' } : {}),
      });
      for (const profile of saved) {
        items.push({
          id: 'profile:' + profile.name,
          label: 'Use ' + profile.name,
          value:
            profile.name === active
              ? changed()
                ? 'In use, changed'
                : 'In use'
              : deps.modeLabel(profile.mode || deps.modeId()),
          act: { type: 'note', text: () => apply(profile) },
        });
      }
      if (saved.length) {
        items.push({
          id: 'profile-delete',
          label: 'Delete a profile',
          act: { type: 'page', page: 'profiles-delete' },
        });
      }
      return items;
    },
  });
  menu.addPage('profiles-delete', {
    title: 'Delete a profile',
    items: () =>
      store.list().map((profile): MenuItemDef => ({
        id: 'profile-delete:' + profile.name,
        label: 'Delete ' + profile.name,
        act: {
          type: 'note',
          text: () => {
            const removed = store.remove(profile.name);
            if (removed && active === profile.name) {
              active = null;
              baseline = null;
            }
            notify();
            return removed ? 'Deleted ' + profile.name + '.' : 'That did not work.';
          },
        },
      })),
  });

  return {
    get name() {
      return active;
    },
    get changed() {
      return changed();
    },
    summary: () => (active ? active + (changed() ? ', changed' : '') : 'Not saved'),
    save,
    onChange: (listener) => void listeners.push(listener),
  };
}
