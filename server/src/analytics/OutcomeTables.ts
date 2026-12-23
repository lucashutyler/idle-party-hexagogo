import { isJsonObject } from '../game/JsonFiles.js';

/** `players` holds a daily peak, so it merges by the larger value; every other field is a sum. */
export const PEAK_FIELD = 'players';

export const OUTCOME_TABLES = ['classXp', 'classPlayers', 'rewardXp', 'zones', 'encounters', 'floors', 'rooms', 'parties', 'items', 'totals', 'skills', 'presence', 'market'] as const;
export type OutcomeTableName = typeof OUTCOME_TABLES[number];

/** `presence` is keyed by party size for minutes, and by these for how many different players. */
export const PRESENCE_ANYONE = 'anyone';
export const PRESENCE_PARTIED = 'partied';

/** `market` is keyed by the full item key, except that a rune's leaves out its room: `listed` and `unsold` units, `sales`, and the `units` and `gold` of those. */
export type OutcomeCell = Record<string, number>;
export type OutcomeTable = Map<string, OutcomeCell>;
export type OutcomeTables = Record<OutcomeTableName, OutcomeTable>;

/** The saved form of one day. */
export interface OutcomeDayData {
  day: string;
  tables: Record<string, Record<string, OutcomeCell>>;
}

/** What one table may hold in a day; anything new after that is counted together. */
export const MAX_TABLE_KEYS = 5000;
export const OVERFLOW_KEY = '*other';

export function emptyTables(): OutcomeTables {
  return Object.fromEntries(OUTCOME_TABLES.map(name => [name, new Map()])) as unknown as OutcomeTables;
}

export function cellOf(table: OutcomeTable, key: string): OutcomeCell {
  const known = table.get(key);
  if (known) return known;
  const boundKey = table.size < MAX_TABLE_KEYS ? key : OVERFLOW_KEY;
  let cell = table.get(boundKey);
  if (!cell) {
    cell = {};
    table.set(boundKey, cell);
  }
  return cell;
}

export function add(table: OutcomeTable, key: string, field: string, amount: number): void {
  if (!(amount > 0) || !Number.isFinite(amount)) return;
  const cell = cellOf(table, key);
  cell[field] = (cell[field] ?? 0) + amount;
}

export function mergeTables(into: OutcomeTables, from: OutcomeTables): void {
  for (const name of OUTCOME_TABLES) {
    for (const [key, cell] of from[name]) {
      let target = into[name].get(key);
      if (!target) into[name].set(key, target = {});
      mergeCell(target, cell);
    }
  }
}

export function mergeCell(into: OutcomeCell, from: OutcomeCell): void {
  for (const [field, value] of Object.entries(from)) {
    const held = into[field] ?? 0;
    into[field] = field === PEAK_FIELD ? Math.max(held, value) : held + value;
  }
}

export function toDayData(day: string, tables: OutcomeTables): OutcomeDayData {
  return { day, tables: Object.fromEntries(OUTCOME_TABLES.map(name => [name, Object.fromEntries(tables[name])])) };
}

/** Tables a file lacks come back empty, and values that aren't counts are dropped. */
export function fromDayData(data: unknown): OutcomeTables {
  const tables = emptyTables();
  const saved = isJsonObject(data) && isJsonObject(data.tables) ? data.tables : {};
  for (const name of OUTCOME_TABLES) {
    const rows = saved[name];
    if (!isJsonObject(rows)) continue;
    for (const [key, row] of Object.entries(rows)) {
      if (!isJsonObject(row)) continue;
      const counts = Object.entries(row).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0);
      if (counts.length > 0) tables[name].set(key, Object.fromEntries(counts));
    }
  }
  return tables;
}
