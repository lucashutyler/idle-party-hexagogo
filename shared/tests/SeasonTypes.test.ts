import { describe, expect, it } from 'vitest';
import { currentSeasonRun, nextSeasonStart, seasonBracketOf, seasonProblems, seasonRewardAt, seasonsOverlap } from '../src/systems/SeasonTypes.js';
import type { SeasonDefinition, SeasonLadder, SeasonSchedule } from '../src/systems/SeasonTypes.js';

const QUARTERLY: SeasonSchedule = { kind: 'quarterly' };
const once = (startsAt: string, endsAt: string): SeasonSchedule => ({ kind: 'once', startsAt: `${startsAt}T00:00:00Z`, endsAt: `${endsAt}T00:00:00Z` });
const ladder = (id: string, minLevel: number, maxLevel: number, changes: Partial<SeasonLadder> = {}): SeasonLadder =>
  ({ id, name: `Ladder ${id}`, board: { kind: 'player_xp', minLevel, maxLevel }, rewards: [], ...changes });
const season = (changes: object = {}): SeasonDefinition =>
  ({ id: 's', name: 'Season', description: 'Climb.', schedule: QUARTERLY, ladders: [ladder('a', 1, 20), ladder('b', 21, 999)], ...changes }) as SeasonDefinition;

describe('when a season runs', () => {
  it.each([
    ['2027-01-01T00:00:00.000Z', '2027-01-01', '2027-04-01'],
    ['2028-02-29T12:00:00.000Z', '2028-01-01', '2028-04-01'],
    ['2028-06-30T23:59:59.999Z', '2028-04-01', '2028-07-01'],
    ['2027-12-31T23:59:59.999Z', '2027-10-01', '2028-01-01'],
  ])('puts %s in the quarter from %s to %s', (now, startsAt, endsAt) => {
    expect(currentSeasonRun(QUARTERLY, Date.parse(now))).toEqual({ startsAt: Date.parse(startsAt), endsAt: Date.parse(endsAt) });
    expect(nextSeasonStart(QUARTERLY, Date.parse(now))).toBe(Date.parse(endsAt));
  });

  it('runs a single one from its start until just before its end', () => {
    const schedule = once('2027-02-01', '2027-03-01');
    const at = (time: string) => Date.parse(time);
    expect(currentSeasonRun(schedule, at('2027-01-31T23:59:59Z'))).toBeNull();
    expect(nextSeasonStart(schedule, at('2027-01-31T23:59:59Z'))).toBe(at('2027-02-01'));
    expect(currentSeasonRun(schedule, at('2027-02-01'))).not.toBeNull();
    expect(nextSeasonStart(schedule, at('2027-02-01'))).toBeNull();
    expect(currentSeasonRun(schedule, at('2027-03-01'))).toBeNull();
  });

  it('finds two that would run at once', () => {
    const [jan, feb, late] = [once('2027-01-01', '2027-02-01'), once('2027-02-01', '2027-03-01'), once('2027-01-20', '2027-02-10')];
    expect(seasonsOverlap(jan, feb)).toBe(false);
    expect(seasonsOverlap(jan, late)).toBe(true);
    expect(seasonsOverlap(QUARTERLY, feb)).toBe(true);
    expect(seasonsOverlap(QUARTERLY, QUARTERLY)).toBe(true);
  });
});

describe('ladders', () => {
  it('puts a level in at most one', () => {
    const { ladders } = season({ ladders: [ladder('a', 5, 20), ladder('b', 21, 30)] });
    expect([4, 5, 20, 21, 31].map(level => seasonBracketOf(ladders, level)?.id)).toEqual([undefined, 'a', 'a', 'b', undefined]);
  });

  it('gives a place the first prize that reaches it', () => {
    const rewards = [{ toRank: 1, cosmeticIds: ['gold'] }, { toRank: 10, cosmeticIds: ['silver'] }];
    expect([1, 2, 10, 11].map(rank => seasonRewardAt(rewards, rank)?.cosmeticIds[0])).toEqual(['gold', 'silver', 'silver', undefined]);
  });
});

describe('seasonProblems', () => {
  it('accepts a sound one', () => {
    expect(seasonProblems(season({ icon: '🍂', schedule: once('2027-02-01', '2027-03-01') }))).toEqual([]);
    expect(seasonProblems(season({ ladders: [ladder('a', 1, 9), ladder('g', 0, 0, { board: { kind: 'guild_xp' } }), ladder('c', 0, 0, { board: { kind: 'guild_clears' } })] }))).toEqual([]);
  });

  it('takes one ladder for each arena', () => {
    const pit = ladder('p', 0, 0, { board: { kind: 'arena', arenaId: 'pit' } });
    const cave = ladder('c', 0, 0, { board: { kind: 'arena', arenaId: 'cave' } });
    expect(seasonProblems(season({ ladders: [pit, cave] }))).toEqual([]);
    expect(seasonProblems(season({ ladders: [pit, { ...cave, board: pit.board }] }))).toHaveLength(1);
    expect(seasonProblems(season({ ladders: [{ ...pit, board: { kind: 'arena' } }] })).join()).toContain('arenaId');
  });

  it.each([
    ['nothing', null, 'object'],
    ['an unknown field', season({ gold: 5 }), 'gold'],
    ['no name', season({ name: '' }), 'name'],
    ['a reserved id', season({ id: 'constructor' }), 'id'],
    ['an icon of words', season({ icon: 'leaf' }), 'emoji'],
    ['an unknown schedule', season({ schedule: { kind: 'weekly' } }), 'quarterly or once'],
    ['a time without a zone', season({ schedule: { kind: 'once', startsAt: '2027-02-01T00:00:00', endsAt: '2027-03-01T00:00:00Z' } }), 'start and an end'],
    ['a day too short', season({ schedule: once('2027-02-01', '2027-02-07') }), '7 to 120 days'],
    ['a day too long', season({ schedule: once('2027-01-01', '2027-05-02') }), '7 to 120 days'],
    ['no ladder', season({ ladders: [] }), 'ladders'],
    ['too many ladders', season({ ladders: Array.from({ length: 11 }, (_, i) => ladder(`l${i}`, i + 1, i + 1)) }), 'ladders'],
    ['ladders that share a level', season({ ladders: [ladder('a', 1, 20), ladder('b', 20, 30)] }), 'share levels'],
    ['ladders with one id', season({ ladders: [ladder('a', 1, 20), ladder('a', 21, 30)] }), 'same id'],
    ['two guild XP ladders', season({ ladders: ['a', 'b'].map(id => ladder(id, 0, 0, { board: { kind: 'guild_xp' } })) }), 'same thing'],
    ['levels the wrong way round', season({ ladders: [ladder('a', 20, 1)] }), 'minLevel'],
    ['an unknown board', season({ ladders: [ladder('a', 1, 2, { board: { kind: 'fishing' } as never })] }), 'board kind'],
    ['places that go down', season({ ladders: [ladder('a', 1, 2, { rewards: [{ toRank: 3, cosmeticIds: ['x'] }, { toRank: 3, cosmeticIds: ['y'] }] })] }), 'higher than'],
    ['place 101', season({ ladders: [ladder('a', 1, 2, { rewards: [{ toRank: 101, cosmeticIds: ['x'] }] })] }), 'toRank'],
    ['a prize of nothing', season({ ladders: [ladder('a', 1, 2, { rewards: [{ toRank: 1, cosmeticIds: [] }] })] }), 'cosmeticIds'],
    ['a prize that isn\'t a cosmetic', season({ ladders: [ladder('a', 1, 2, { rewards: [{ toRank: 1, cosmeticIds: ['x'], gold: 5 } as never] })] }), 'gold'],
  ])('refuses %s', (_what, raw, words) => {
    expect(seasonProblems(raw).join(' ')).toContain(words);
  });
});
