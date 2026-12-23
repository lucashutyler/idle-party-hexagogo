import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DUNGEON_RECORD_ROWS } from '@idle-party-rpg/shared';
import type { DungeonDefinition, DungeonRecordMetric } from '@idle-party-rpg/shared';
import { DUNGEON_RECORDS_KEPT, DungeonRecords } from '../src/game/DungeonRecords.js';
import type { FullClear } from '../src/game/DungeonRecords.js';
import { JsonDungeonRecordStore } from '../src/game/DungeonRecordStore.js';

const CRYPT: DungeonDefinition = { id: 'crypt', name: 'Crypt', floors: [] };
const everyone = () => true;

function clear(durationMs: number, members: Record<string, [dealt: number, taken: number]>, level = 5): FullClear {
  return {
    durationMs,
    party: Object.keys(members).map(username => ({ username, className: 'Knight', level })),
    damage: {
      dealt: new Map(Object.entries(members).map(([name, [dealt]]) => [name, dealt])),
      taken: new Map(Object.entries(members).map(([name, [, taken]]) => [name, taken])),
    },
  };
}

function shown(records: DungeonRecords, metric: DungeonRecordMetric, isShown: (name: string) => boolean = everyone, dungeon = CRYPT): string[] {
  const rows = records.board(dungeon, isShown).records.find(r => r.metric === metric)?.rows ?? [];
  return rows.map(row => `${row.rank}. ${row.holders.map(h => h.username).join('+')} ${row.value}`);
}

describe('DungeonRecords', () => {
  it('ranks parties by time and by damage taken together, and players by damage dealt', () => {
    const records = new DungeonRecords(() => 99);
    records.recordClear(CRYPT, clear(9000, { ann: [50, 10], bo: [70, 5] }));
    records.recordClear(CRYPT, clear(5000, { cy: [60, 40] }, 12));
    expect(shown(records, 'fastest')).toEqual(['1. cy 5000', '2. ann+bo 9000']);
    expect(shown(records, 'least_taken')).toEqual(['1. ann+bo 15', '2. cy 40']);
    expect(shown(records, 'damage')).toEqual(['1. bo 70', '2. cy 60', '3. ann 50']);
    const [first] = records.board(CRYPT, everyone).records[0].rows;
    expect(first).toMatchObject({ at: 99, holders: [{ username: 'cy', className: 'Knight', level: 12 }] });
  });

  it('keeps guests out, so they push no player of this world off a board', () => {
    const records = new DungeonRecords();
    records.recordClear(CRYPT, clear(9000, { cy: [50, 10] }));
    for (let i = 0; i <= DUNGEON_RECORDS_KEPT; i++) records.recordClear(CRYPT, clear(100 + i, { [`g${i}.east`]: [900, 1] }));
    expect(records.snapshot().flatMap(({ holders }) => holders.map(({ username }) => username))).toEqual(['cy', 'cy', 'cy']);
    records.recordClear(CRYPT, clear(4000, { bo: [60, 20], 'ann.east': [900, 30] }));
    expect(shown(records, 'fastest')).toEqual(['1. bo 4000', '2. cy 9000']);
    expect(shown(records, 'least_taken')).toEqual(['1. cy 10', '2. bo 50']);
    expect(shown(records, 'damage')).toEqual(['1. bo 60', '2. cy 50']);
  });

  it('keeps one place per party, whatever order its members are in, and only moves it for something better', () => {
    const records = new DungeonRecords();
    records.recordClear(CRYPT, clear(9000, { ann: [5, 1], bo: [5, 1] }, 5));
    records.recordClear(CRYPT, clear(9000, { bo: [5, 1], ann: [5, 1] }, 8));
    records.recordClear(CRYPT, clear(9500, { bo: [4, 2], ann: [4, 2] }, 9));
    expect(shown(records, 'fastest')).toEqual(['1. ann+bo 9000']);
    expect(records.board(CRYPT, everyone).records[0].rows[0].holders[0].level).toBe(5);
    records.recordClear(CRYPT, clear(8000, { bo: [6, 1], ann: [5, 1] }, 9));
    records.recordClear(CRYPT, clear(8500, { ann: [5, 1] }));
    expect(shown(records, 'fastest')).toEqual(['1. bo+ann 8000', '2. ann 8500']);
    expect(shown(records, 'damage')).toEqual(['1. bo 6', '2. ann 5']);
  });

  it('shares a rank between equals, and lists a run that took no damage but not a player who dealt none', () => {
    const records = new DungeonRecords();
    for (const [name, ms] of [['ann', 5], ['bo', 5], ['cy', 7]] as const) records.recordClear(CRYPT, clear(ms, { [name]: [0, 0] }));
    expect(shown(records, 'fastest')).toEqual(['1. ann 5', '1. bo 5', '3. cy 7']);
    expect(shown(records, 'least_taken')).toHaveLength(3);
    expect(shown(records, 'damage')).toEqual([]);
  });

  it('records and shows only what the dungeon keeps', () => {
    const records = new DungeonRecords();
    const timed: DungeonDefinition = { ...CRYPT, records: ['fastest'] };
    records.recordClear(timed, clear(5, { ann: [9, 9] }));
    records.recordClear({ ...CRYPT, id: 'quiet', records: [] }, clear(5, { ann: [9, 9] }));
    expect(records.snapshot().map(r => r.metric)).toEqual(['fastest']);
    expect(records.board(timed, everyone).records.map(r => r.metric)).toEqual(['fastest']);
    expect(shown(records, 'damage')).toEqual([]);
  });

  it('hides players who may not be shown, and closes the gap', () => {
    const records = new DungeonRecords();
    records.recordClear(CRYPT, clear(1, { gone: [1, 1] }));
    records.recordClear(CRYPT, clear(2, { ann: [1, 1], gone: [2, 1] }));
    expect(shown(records, 'fastest', name => name !== 'gone')).toEqual(['1. ann 2']);
    expect(shown(records, 'damage', name => name !== 'gone')).toEqual(['1. ann 1']);
  });

  it('keeps more places than it shows, and no more than that', () => {
    const records = new DungeonRecords();
    for (let i = DUNGEON_RECORDS_KEPT + 5; i > 0; i--) records.recordClear(CRYPT, clear(i, { [`p${i}`]: [0, 0] }));
    expect(shown(records, 'fastest')).toHaveLength(DUNGEON_RECORD_ROWS);
    expect(shown(records, 'fastest')[0]).toBe('1. p1 1');
    expect(records.snapshot().filter(r => r.metric === 'fastest')).toHaveLength(DUNGEON_RECORDS_KEPT);
  });

  it('follows a renamed player, and drops a deleted dungeon when it is restored', () => {
    const records = new DungeonRecords();
    records.recordClear(CRYPT, clear(5, { ann: [3, 1] }));
    records.recordClear({ ...CRYPT, id: 'old' }, clear(5, { ann: [3, 1] }));
    records.rename('ann', 'anna');
    const later = new DungeonRecords();
    later.restore(JSON.parse(JSON.stringify(records.snapshot())), id => id === 'crypt');
    expect(shown(later, 'fastest')).toEqual(['1. anna 5']);
    later.recordClear(CRYPT, clear(4, { anna: [3, 1] }));
    expect(shown(later, 'fastest')).toEqual(['1. anna 4']);
    expect(later.snapshot().every(r => r.dungeonId === 'crypt')).toBe(true);
  });
});

describe('JsonDungeonRecordStore', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('saves and loads, drops unreadable rows, and moves a damaged file aside', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dungeon-records-'));
    try {
      const file = join(dir, 'records.json');
      const store = new JsonDungeonRecordStore(file);
      expect(await store.load()).toEqual([]);
      const record = { dungeonId: 'crypt', metric: 'fastest' as const, value: 5, at: 1, holders: [{ username: 'ann', className: 'Knight', level: 3 }] };
      await store.save([record]);
      expect(await store.load()).toEqual([record]);
      await writeFile(file, JSON.stringify([record, 'x', { ...record, metric: 'jumps' }, { ...record, holders: [] }, { ...record, value: null }]));
      expect(await store.load()).toEqual([record]);

      vi.spyOn(console, 'error').mockImplementation(() => {});
      await writeFile(file, '{');
      expect(await store.load()).toEqual([]);
      const [aside] = await readdir(dir);
      expect(aside).toContain('unreadable');
      expect(await readFile(join(dir, aside), 'utf8')).toBe('{');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
