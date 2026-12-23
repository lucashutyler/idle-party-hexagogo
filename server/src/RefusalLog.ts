import { renameMapKey } from './game/UsernameKeyed.js';

const LOG_EVERY_MS = 60_000;
const FORGET_AFTER_MS = 60 * 60_000;

interface Offender {
  total: number;
  loggedAt: number;
  lastAt: number;
}

/** Counts refused input per sender and logs each sender at most once a minute, so bad input can't flood the log. */
export class RefusalLog {
  private readonly offenders = new Map<string, Offender>();
  private lastPruneAt: number;

  constructor(
    private readonly label: string,
    private readonly now: () => number = () => Date.now(),
    private readonly write: (line: string) => void = line => console.warn(line),
  ) {
    this.lastPruneAt = now();
  }

  note(sender: string, what: string): void {
    const now = this.now();
    this.pruneIfDue(now);
    const seen = this.offenders.get(sender);
    const total = (seen?.total ?? 0) + 1;
    const due = !seen || now - seen.loggedAt >= LOG_EVERY_MS;
    this.offenders.set(sender, { total, loggedAt: due ? now : seen.loggedAt, lastAt: now });
    if (due) this.write(`[${this.label}] ${oneLine(sender)}: ${oneLine(what)} (${total} so far)`);
  }

  count(sender: string): number {
    return this.offenders.get(sender)?.total ?? 0;
  }

  rename(oldSender: string, newSender: string): void {
    renameMapKey(this.offenders, oldSender, newSender);
  }

  get senderCount(): number {
    return this.offenders.size;
  }

  private pruneIfDue(now: number): void {
    if (now - this.lastPruneAt < LOG_EVERY_MS) return;
    this.lastPruneAt = now;
    for (const [sender, { lastAt }] of this.offenders) {
      if (now - lastAt > FORGET_AFTER_MS) this.offenders.delete(sender);
    }
  }
}

/** Refused input is quoted in the log, so it must not be able to fake a log line. */
function oneLine(text: string): string {
  return JSON.stringify(text.slice(0, 200)).slice(1, -1);
}
