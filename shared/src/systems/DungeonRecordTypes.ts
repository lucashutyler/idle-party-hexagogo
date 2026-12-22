import type { DungeonDefinition } from './DungeonTypes.js';

/** `fastest` is ms and `least_taken` the whole party's damage; `damage` is one player's. */
export type DungeonRecordMetric = 'fastest' | 'damage' | 'least_taken';

export const DUNGEON_RECORD_METRICS: readonly DungeonRecordMetric[] = ['fastest', 'damage', 'least_taken'];

export const DUNGEON_RECORD_LABELS: Readonly<Record<DungeonRecordMetric, string>> = {
  fastest: 'Fastest clear',
  damage: 'Most damage',
  least_taken: 'Least damage taken',
};

/** Places sent for each record. */
export const DUNGEON_RECORD_ROWS = 20;

export function isDungeonRecordMetric(value: unknown): value is DungeonRecordMetric {
  return (DUNGEON_RECORD_METRICS as readonly unknown[]).includes(value);
}

/** The records this dungeon keeps, in display order. Anything that isn't a list counts as unset. */
export function dungeonRecordMetrics(dungeon: Pick<DungeonDefinition, 'records'>): DungeonRecordMetric[] {
  const chosen: unknown = dungeon.records;
  return DUNGEON_RECORD_METRICS.filter(metric => !Array.isArray(chosen) || chosen.includes(metric));
}

/** Best first. */
export function compareRecordValues(metric: DungeonRecordMetric, a: number, b: number): number {
  return metric === 'damage' ? b - a : a - b;
}

/** A player as they were when the record was set. */
export interface DungeonRecordHolder {
  username: string;
  className?: string;
  level: number;
}

export interface DungeonRecordRow {
  /** Equal values share a rank. */
  rank: number;
  value: number;
  at: number;
  /** The whole party, or for `damage` the one player. */
  holders: DungeonRecordHolder[];
}

export interface DungeonRecordBoard {
  dungeonId: string;
  records: { metric: DungeonRecordMetric; rows: DungeonRecordRow[] }[];
}

export interface ClientRequestDungeonRecordsMessage {
  type: 'request_dungeon_records';
  /** Absent, or a dungeon the player hasn't found, answers with the first one they have. */
  dungeonId?: string;
}

export interface ServerDungeonRecordsMessage {
  type: 'dungeon_records';
  /** The dungeons this player has found that keep records, by name. */
  dungeons: { id: string; name: string }[];
  board: DungeonRecordBoard | null;
}
