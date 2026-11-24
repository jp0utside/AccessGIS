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

export class CommandRegistry {
  private readonly handlers = new Map<CommandId, CommandHandler>();
  private readonly listeners = new Set<ResultListener>();
  private readonly entries: LogEntry[] = [];
  private readonly dropped: IgnoredPress[] = [];
  private readonly ignoredListeners = new Set<(press: IgnoredPress) => void>();
  private seq = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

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

  /** Run a command. A command with no handler is blocked, never an error. */
  run(id: CommandId, args: CommandArgs = {}, source: InputSource | null = null): CommandResult {
    const handler = this.handlers.get(id);
    const result: CommandResult = handler
      ? handler(args)
      : { kind: 'blocked', command: id, reason: 'not-available' };
    this.record(id, args, result, source, false);
    return result;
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
      count += e.source.pattern === 'multi-press' ? (e.source.presses ?? 1) : 1;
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
  }

  listenerCount(): number {
    return this.listeners.size + this.ignoredListeners.size;
  }

  private record(
    command: CommandId,
    args: CommandArgs,
    result: CommandResult,
    source: InputSource | null,
    deferred: boolean,
  ): void {
    const entry: LogEntry = {
      seq: ++this.seq,
      t: this.now(),
      command,
      args,
      result,
      source,
      deferred,
    };
    this.entries.push(entry);
    for (const listener of [...this.listeners]) listener(entry);
  }
}
