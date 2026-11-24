// The one announcer. It owns the ARIA live regions; nothing else in the app creates one.

export type Priority = 'polite' | 'assertive';

export interface Announcement {
  text: string;
  priority: Priority;
  /** Milliseconds since the epoch. */
  t: number;
}

export type AnnouncementListener = (a: Announcement) => void;

const HIDDEN_STYLE =
  'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;' +
  'clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0;';

export class Announcer {
  private readonly root: HTMLElement;
  private readonly regions: Record<Priority, HTMLElement>;
  private readonly last: Record<Priority, string> = { polite: '', assertive: '' };
  private readonly listeners = new Set<AnnouncementListener>();
  private readonly past: Announcement[] = [];

  constructor(doc: Document = document) {
    this.root = doc.createElement('div');
    this.root.dataset.announcer = '';
    this.root.setAttribute('style', HIDDEN_STYLE);
    const make = (priority: Priority): HTMLElement => {
      const el = doc.createElement('div');
      el.setAttribute('aria-live', priority);
      el.setAttribute('aria-atomic', 'true');
      el.setAttribute('role', priority === 'assertive' ? 'alert' : 'status');
      el.dataset.announcerRegion = priority;
      this.root.append(el);
      return el;
    };
    this.regions = { polite: make('polite'), assertive: make('assertive') };
    doc.body.append(this.root);
  }

  announce(text: string, priority: Priority = 'polite'): void {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    // Screen readers skip a live region whose text did not change, so a repeat gets a
    // trailing no-break space to make it a change.
    const repeat = this.last[priority] === clean;
    this.last[priority] = repeat ? '' : clean;
    this.regions[priority].textContent = repeat ? clean + ' ' : clean;
    const entry: Announcement = { text: clean, priority, t: Date.now() };
    this.past.push(entry);
    if (this.past.length > 200) this.past.shift();
    for (const listener of [...this.listeners]) listener(entry);
  }

  /** Empty the live regions (used when a mode exits). */
  clear(): void {
    for (const priority of ['polite', 'assertive'] as const) {
      this.regions[priority].textContent = '';
      this.last[priority] = '';
    }
  }

  onAnnounce(listener: AnnouncementListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get history(): readonly Announcement[] {
    return this.past;
  }

  /** The live region elements, for tests. */
  get elements(): HTMLElement[] {
    return [this.regions.polite, this.regions.assertive];
  }

  destroy(): void {
    this.listeners.clear();
    this.root.remove();
  }
}

let shared: Announcer | null = null;

/** The app-wide announcer, created on first use. */
export function getAnnouncer(): Announcer {
  if (!shared || !shared.elements[0]!.isConnected) shared = new Announcer();
  return shared;
}
