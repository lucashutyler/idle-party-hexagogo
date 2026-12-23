import { DUNGEON_RECORD_ROWS, compareRecordValues, dungeonRecordMetrics, isGuestName } from '@idle-party-rpg/shared';
import type { DamageTally, DungeonDefinition, DungeonRecordBoard, DungeonRecordHolder, DungeonRecordMetric, DungeonRecordRow } from '@idle-party-rpg/shared';
import type { DungeonRecord } from './DungeonRecordStore.js';

/** Places kept for each record: more than are shown, so hidden players leave no gap. */
export const DUNGEON_RECORDS_KEPT = 50;

/** One party's clear of a whole dungeon, first floor to last. */
export interface FullClear {
  durationMs: number;
  damage: DamageTally;
  party: DungeonRecordHolder[];
}

/** The best clears of each dungeon. See docs/architecture/social.md → Dungeon records. */
export class DungeonRecords {
  private boards = new Map<string, DungeonRecord[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Records of a dungeon that is gone are dropped here, so a dungeon removed by mistake keeps them until the next start. */
  restore(records: readonly DungeonRecord[], isDungeon: (dungeonId: string) => boolean): void {
    this.boards.clear();
    for (const record of records) {
      if (isDungeon(record.dungeonId)) this.add({ ...record, holders: record.holders.map(holder => ({ ...holder })) });
    }
  }

  snapshot(): DungeonRecord[] {
    return [...this.boards.values()].flat();
  }

  /** Guests hold no records here, so a clear counts for the others who were there. */
  recordClear(dungeon: DungeonDefinition, { durationMs, damage, party }: FullClear): void {
    const local = party.filter(({ username }) => !isGuestName(username));
    if (local.length === 0) return;
    const at = this.now();
    for (const metric of dungeonRecordMetrics(dungeon)) {
      const add = (value: number, holders: DungeonRecordHolder[]): void => this.add({ dungeonId: dungeon.id, metric, value, at, holders });
      if (metric === 'fastest') add(durationMs, local);
      else if (metric === 'least_taken') add(party.reduce((sum, { username }) => sum + (damage.taken.get(username) ?? 0), 0), local);
      else for (const holder of local) add(damage.dealt.get(holder.username) ?? 0, [holder]);
    }
  }

  /** `isShown` false leaves a player out; a record with nobody left is skipped. */
  board(dungeon: DungeonDefinition, isShown: (username: string) => boolean): DungeonRecordBoard {
    return {
      dungeonId: dungeon.id,
      records: dungeonRecordMetrics(dungeon).map(metric => ({ metric, rows: this.rows(dungeon.id, metric, isShown) })),
    };
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const { holders } of this.snapshot()) {
      for (const holder of holders) if (holder.username === oldUsername) holder.username = newUsername;
    }
  }

  private rows(dungeonId: string, metric: DungeonRecordMetric, isShown: (username: string) => boolean): DungeonRecordRow[] {
    const rows: DungeonRecordRow[] = [];
    for (const { value, at, holders } of this.boards.get(boardKey(dungeonId, metric)) ?? []) {
      const shown = holders.filter(holder => isShown(holder.username));
      if (shown.length === 0) continue;
      const above = rows[rows.length - 1];
      rows.push({ rank: above?.value === value ? above.rank : rows.length + 1, value, at, holders: shown });
      if (rows.length === DUNGEON_RECORD_ROWS) break;
    }
    return rows;
  }

  /** A party, or for damage a player, holds one place in a board: their best, and the earliest of equals. */
  private add(record: DungeonRecord): void {
    const { metric, value } = record;
    if (metric === 'damage' && value <= 0) return;
    const key = boardKey(record.dungeonId, metric);
    const board = this.boards.get(key) ?? [];
    const own = board.findIndex(other => holdersKey(other) === holdersKey(record));
    if (own >= 0) {
      if (compareRecordValues(metric, board[own].value, value) <= 0) return;
      board.splice(own, 1);
    }
    const place = board.findIndex(other => compareRecordValues(metric, value, other.value) < 0);
    board.splice(place < 0 ? board.length : place, 0, record);
    this.boards.set(key, board.slice(0, DUNGEON_RECORDS_KEPT));
  }
}

function boardKey(dungeonId: string, metric: DungeonRecordMetric): string {
  return `${metric}:${dungeonId}`;
}

function holdersKey({ holders }: DungeonRecord): string {
  return JSON.stringify(holders.map(holder => holder.username).sort());
}
