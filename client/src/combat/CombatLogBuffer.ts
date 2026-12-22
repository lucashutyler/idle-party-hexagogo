import type { CodexRef, CombatLineKind, CombatLogEntry, CombatLogType } from '@idle-party-rpg/shared';
import { isCodexRef } from '@idle-party-rpg/shared';

/** Far more than the log shows at once, so a filter still finds older lines. */
export const COMBAT_LOG_CAPACITY = 1500;

export interface CombatLogLine {
  key: string;
  /** Monotonic per buffer; views append lines whose seq exceeds the last one they rendered. */
  seq: number;
  text: string;
  type: CombatLogType;
  /** Live lines only; 'other' when the server didn't say. */
  kind?: CombatLineKind;
  /** The Codex entry a journal line announces. */
  codex?: CodexRef;
}

type PendingLine = Omit<CombatLogLine, 'seq'>;

interface PendingBatch {
  battleId: number;
  releaseAt: number;
  lines: PendingLine[];
}

type Listener = () => void;

const LIVE_LINE_TYPE: CombatLogType = 'damage';
const LINE_KINDS: ReadonlySet<CombatLineKind> = new Set(['damage', 'heal', 'skill', 'death', 'other']);

/** Journal lines come from state messages; live lines are keyed `c:` by the battle they belong to. */
export function isJournalLine(line: Pick<CombatLogLine, 'key'>): boolean {
  return line.key.startsWith('j:');
}

/** Held journal entries queue as batches of their own. */
function isJournalBatch(batch: PendingBatch): boolean {
  return isJournalLine(batch.lines[0]);
}

/**
 * Ring of journal entries (from state messages) merged with live combat lines
 * (from combat messages). See docs/architecture/client.md.
 */
export class CombatLogBuffer {
  private lines: CombatLogLine[] = [];
  private keys = new Set<string>();
  private pending: PendingBatch[] = [];
  private listeners = new Set<Listener>();
  private nextSeq = 1;
  private liveMessageSeq = 0;
  private lastJournalId = -1;
  private holdLive = false;
  private gen = 0;
  private readonly capacity: number;

  constructor(capacity = COMBAT_LOG_CAPACITY) {
    this.capacity = capacity;
  }

  get entries(): readonly CombatLogLine[] {
    return this.lines;
  }

  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /** Bumped whenever lines leave from anywhere but the front — views must re-render fully. */
  get generation(): number {
    return this.gen;
  }

  get pendingCount(): number {
    return this.pending.reduce((n, b) => n + b.lines.length, 0);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Journal entries that arrive behind held live lines (a fight's rewards, say) wait to come out after them. */
  ingestJournal(entries: readonly CombatLogEntry[]): void {
    if (entries.length === 0) return;
    const newest = entries[entries.length - 1].id;
    let changed = false;
    if (newest < this.lastJournalId) {
      this.removeWhere(isJournalLine);
      this.pending = this.pending.filter(b => !isJournalBatch(b));
      this.lastJournalId = -1;
      changed = true;
    }
    const fresh: PendingLine[] = [];
    for (const entry of entries) {
      if (entry.id <= this.lastJournalId) continue;
      this.lastJournalId = entry.id;
      const key = `j:${entry.id}`;
      if (this.keys.has(key)) continue;
      fresh.push(isCodexRef(entry.codex) ? { key, text: entry.text, type: entry.type, codex: entry.codex } : { key, text: entry.text, type: entry.type });
    }
    const behind = this.holdLive ? this.pending[this.pending.length - 1] : undefined;
    if (behind && fresh.length > 0) {
      this.pending.push({ battleId: behind.battleId, releaseAt: behind.releaseAt, lines: fresh });
    } else if (fresh.length > 0) {
      this.appendLines(fresh);
      changed = true;
    }
    if (changed) this.commit();
  }

  /** Queue a combat message's lines; they surface once playback reaches `releaseAt` (or at once when not held). */
  pushLive(battleId: number, texts: readonly string[], releaseAt?: number, kinds?: readonly CombatLineKind[]): void {
    if (texts.length === 0) return;
    const lines = this.liveLines(battleId, texts, kinds);
    if (!this.holdLive || releaseAt === undefined) {
      this.flushPending(() => true);
      this.appendLines(lines);
      this.commit();
      return;
    }
    this.pending.push({ battleId, releaseAt, lines });
  }

  /** Resync: the server's recent live lines for `battleId` replace whatever this buffer holds for it. */
  replaceLive(battleId: number, texts: readonly string[], kinds?: readonly CombatLineKind[]): void {
    const prefix = `c:${battleId}:`;
    const journalBehind = this.pending.filter(b => b.battleId === battleId && isJournalBatch(b));
    this.pending = this.pending.filter(b => b.battleId !== battleId);
    this.flushPending(() => true);
    this.removeWhere(line => line.key.startsWith(prefix));
    this.appendLines(this.liveLines(battleId, texts, kinds));
    for (const batch of journalBehind) this.appendLines(batch.lines);
    this.commit();
  }

  /** Release held lines in arrival order: other battles' lines at once, this battle's once `renderTime` reaches them. */
  release(battleId: number | null, renderTime: number): void {
    if (this.pending.length === 0) return;
    if (this.flushPending(b => b.battleId !== battleId || b.releaseAt <= renderTime)) this.commit();
  }

  releaseAll(): void {
    if (this.flushPending(() => true)) this.commit();
  }

  setHoldLive(hold: boolean): void {
    this.holdLive = hold;
    if (!hold) this.releaseAll();
  }

  private liveLines(battleId: number, texts: readonly string[], kinds: readonly CombatLineKind[] | undefined): PendingLine[] {
    const seq = ++this.liveMessageSeq;
    return texts.map((text, i) => {
      const kind = kinds?.[i];
      return { key: `c:${battleId}:${seq}:${i}`, text, type: LIVE_LINE_TYPE, kind: kind && LINE_KINDS.has(kind) ? kind : 'other' };
    });
  }

  private flushPending(due: (batch: PendingBatch) => boolean): boolean {
    let released = false;
    while (this.pending.length > 0 && due(this.pending[0])) {
      this.appendLines(this.pending.shift()!.lines);
      released = true;
    }
    return released;
  }

  private appendLines(lines: readonly PendingLine[]): void {
    for (const line of lines) {
      if (this.keys.has(line.key)) continue;
      this.keys.add(line.key);
      this.lines.push({ ...line, seq: this.nextSeq++ });
    }
  }

  private removeWhere(predicate: (line: CombatLogLine) => boolean): void {
    const kept = this.lines.filter(line => !predicate(line));
    if (kept.length === this.lines.length) return;
    this.lines = kept;
    this.keys = new Set(kept.map(line => line.key));
    this.gen++;
  }

  private commit(): void {
    const overflow = this.lines.length - this.capacity;
    if (overflow > 0) {
      for (const line of this.lines.splice(0, overflow)) this.keys.delete(line.key);
    }
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[CombatLogBuffer] listener error:', err);
      }
    }
  }
}
