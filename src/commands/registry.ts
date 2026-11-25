// The command registry: the one place commands are run, and the log of their results.

import {
  CORE_COMMANDS,
  EXTENSION_COMMANDS,
  type CommandArgs,
  type CommandHandler,
  type CommandId,
  type CommandResult,
  type IgnoredPress,
  type InputSource,
  type LogEntry,
} from './types';

const KNOWN = new Set<string>([...CORE_COMMANDS, ...EXTENSION_COMMANDS]);

export function isCommandId(value: string): value is CommandId {
  return KNOWN.has(value);
}

export type ResultListener = (entry: LogEntry) => void;

/**
 * Asked before a command runs: is everything the command will read loaded? Null means yes.
 * A promise means no, and resolves when it is (docs/DESIGN.md section 13.2).
 */
export type CommandGate = (id: CommandId, args: CommandArgs) => Promise<void> | null;

export class CommandRegistry {
  private readonly handlers = new Map<CommandId, CommandHandler>();
  private readonly listeners = new Set<ResultListener>();
  private readonly entries: LogEntry[] = [];
  private readonly dropped: IgnoredPress[] = [];
  private readonly ignoredListeners = new Set<(press: IgnoredPress) => void>();
  private seq = 0;
  /** Goes up when the log is cleared, so a command that waited across that is dropped. */
  private epoch = 0;
  private gate: CommandGate | null = null;
  /** Commands that are waiting for data, and the ones queued behind them. */
  private waiting = 0;
  private tail: Promise<void> = Promise.resolve();
  private readonly waitingListeners = new Set<(waiting: boolean) => void>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * Set the gate that holds a command back while files it reads are still loading. With no
   * gate, or when the gate has nothing to wait for, a command runs at once, as it always did.
   */
  setGate(gate: CommandGate | null): void {
    this.gate = gate;
  }

  /** True while a command is waiting for data. Later commands queue behind it, in order. */
  get isWaiting(): boolean {
    return this.waiting > 0;
  }

  /** Hear when commands start and stop waiting for data (the auto-scan stands still then). */
  onWaiting(listener: (waiting: boolean) => void): () => void {
    this.waitingListeners.add(listener);
    return () => this.waitingListeners.delete(listener);
  }

  /** Resolves when no command is waiting for data any more. */
  settled(): Promise<void> {
    const tail = this.tail;
    return tail.then(() => (this.tail === tail ? undefined : this.settled()));
  }

  /** Register a handler. Returns a function that removes it. */
  register(id: CommandId, handler: CommandHandler): () => void {
    if (!isCommandId(id)) throw new Error('Not a command in the shared set: ' + String(id));
    if (this.handlers.has(id)) throw new Error('Command already registered: ' + id);
    this.handlers.set(id, handler);
    return () => {
      if (this.handlers.get(id) === handler) this.handlers.delete(id);
    };
  }

  has(id: CommandId): boolean {
    return this.handlers.has(id);
  }

  registered(): CommandId[] {
    return [...this.handlers.keys()];
  }

  /**
   * Run a command. A command with no handler is blocked, never an error. When files the
   * command reads are still loading, the result is `pending` and the command runs once they
   * have arrived (see `setGate`).
   */
  run(
    id: CommandId,
    args: CommandArgs = {},
    source: InputSource | null = null,
    options: { urgent?: boolean } = {},
  ): CommandResult {
    // An urgent command (Escape) never waits: not for data, and not behind a command that does.
    if (this.gate && !options.urgent) {
      // A command behind one that is waiting waits too, so they run in the order they came.
      const wait = this.waiting > 0 ? Promise.resolve() : this.gate(id, args);
      if (wait) return this.defer(id, args, source, wait);
    }
    const result = this.call(id, args);
    this.record(id, args, result, source, false);
    return result;
  }

  /**
   * Hold a command until the files it reads have loaded. The log gets a `pending` entry now,
   * which carries the input, and the command's own result later, as a deferred entry.
   */
  private defer(
    id: CommandId,
    args: CommandArgs,
    source: InputSource | null,
    wait: Promise<void>,
  ): CommandResult {
    if (this.waiting++ === 0) this.tellWaiting(true);
    const pending: CommandResult = { kind: 'pending', command: id, what: 'data' };
    this.record(id, args, pending, source, false);
    const epoch = this.epoch;
    this.tail = this.tail
      .then(() => wait)
      .then(async () => {
        // What the command reads may have changed while it queued (the focus moved on).
        for (let again = this.gate?.(id, args); again; again = this.gate?.(id, args)) await again;
      })
      .then(
        () => {
          // A log that was cleared meanwhile belongs to another mode: the command is dropped.
          if (epoch === this.epoch) this.record(id, args, this.call(id, args), null, true, source);
        },
        () => {
          if (epoch !== this.epoch) return;
          const failed: CommandResult = { kind: 'blocked', command: id, reason: 'load-failed' };
          this.record(id, args, failed, null, true, source);
        },
      )
      .finally(() => {
        if (--this.waiting === 0) this.tellWaiting(false);
      });
    return pending;
  }

  private tellWaiting(waiting: boolean): void {
    for (const listener of [...this.waitingListeners]) listener(waiting);
  }

  /**
   * Run a command's handler from inside another command (for example a scan menu that performs
   * the chosen action). Nothing is logged: the outer command's log entry carries the result.
   */
  call(id: CommandId, args: CommandArgs = {}): CommandResult {
    const handler = this.handlers.get(id);
    return handler ? handler(args) : { kind: 'blocked', command: id, reason: 'not-available' };
  }

  /** Log a result that arrives later than the command that asked for it. */
  emit(result: CommandResult, args: CommandArgs = {}): void {
    this.record(result.command, args, result, null, true);
  }

  onResult(listener: ResultListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get log(): readonly LogEntry[] {
    return this.entries;
  }

  /**
   * Number of commands that came from a physical input since the log was last cleared.
   * Auto-scan ticks are logged but are not inputs. A multi-press pattern is one log entry made
   * of several presses, and every one of them is counted.
   */
  inputCount(): number {
    let count = 0;
    for (const e of this.entries) {
      if (e.source === null || e.source.auto) continue;
      // A result chosen in "Find by name" took every key typed in the field.
      const several = e.source.pattern === 'multi-press' || e.source.input === 'find';
      count += several ? (e.source.presses ?? 1) : 1;
    }
    return count;
  }

  /**
   * Record a physical press that ran no command because the input timing settings dropped it
   * (debounce, or shorter than the hold duration). It keeps the count of presses honest.
   */
  noteIgnored(source: InputSource, reason: IgnoredPress['reason']): void {
    const press: IgnoredPress = { t: this.now(), source, reason };
    this.dropped.push(press);
    for (const listener of [...this.ignoredListeners]) listener(press);
  }

  /** Hear about every dropped press (the session recorder does). */
  onIgnored(listener: (press: IgnoredPress) => void): () => void {
    this.ignoredListeners.add(listener);
    return () => this.ignoredListeners.delete(listener);
  }

  get ignored(): readonly IgnoredPress[] {
    return this.dropped;
  }

  /** Every physical press: those that ran a command and those that were dropped. */
  pressCount(): number {
    return this.inputCount() + this.dropped.length;
  }

  clearLog(): void {
    this.entries.length = 0;
    this.dropped.length = 0;
    this.cancelWaiting();
  }

  /**
   * Drop the commands that are waiting for data: they were asked of a mode that is leaving,
   * and must not run after it has gone.
   */
  cancelWaiting(): void {
    this.epoch++;
  }

  listenerCount(): number {
    return this.listeners.size + this.ignoredListeners.size + this.waitingListeners.size;
  }

  private record(
    command: CommandId,
    args: CommandArgs,
    result: CommandResult,
    source: InputSource | null,
    deferred: boolean,
    origin?: InputSource | null,
  ): void {
    const entry: LogEntry = {
      seq: ++this.seq,
      t: this.now(),
      command,
      args,
      result,
      source,
      deferred,
      ...(origin !== undefined ? { origin } : {}),
    };
    this.entries.push(entry);
    for (const listener of [...this.listeners]) listener(entry);
  }
}
