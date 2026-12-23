import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SeasonBoard, SeasonDefinition, SeasonReward } from '@idle-party-rpg/shared';
import { JsonSeasonStore } from '../src/game/seasons/SeasonStore.js';
import type { SavedSeasons, SeasonWinner } from '../src/game/seasons/SeasonStore.js';
import { Seasons } from '../src/game/seasons/Seasons.js';
import type { SeasonGuild } from '../src/game/seasons/Seasons.js';

const DAY = 24 * 60 * 60 * 1000;
const Q1 = Date.parse('2027-01-01T00:00:00Z');
const Q2 = Date.parse('2027-04-01T00:00:00Z');
const PRIZES: SeasonReward[] = [{ toRank: 1, cosmeticIds: ['champion'] }, { toRank: 2, cosmeticIds: ['medal'] }];
const ladder = (id: string, board: SeasonBoard, rewards = PRIZES) => ({ id, name: id, board, rewards });
const LOW = ladder('low', { kind: 'player_xp', minLevel: 1, maxLevel: 10 });
const HIGH = ladder('high', { kind: 'player_xp', minLevel: 11, maxLevel: 99 });
const GUILDS = ladder('guilds', { kind: 'guild_xp' });
const CLEARS = ladder('clears', { kind: 'guild_clears' }, []);
const quarterly = (changes: Partial<SeasonDefinition> = {}): SeasonDefinition =>
  ({ id: 'q', name: 'Frost', description: 'Climb.', schedule: { kind: 'quarterly' }, ladders: [LOW, HIGH, GUILDS, CLEARS], ...changes });

let now: number;
let live: SeasonDefinition[];
let gone: Set<string>;
let staff: Set<string>;
let guilds: Record<string, SeasonGuild>;
let file: SavedSeasons | undefined;
let failSaves: boolean;
let seasons: Seasons;
let teams: { teamId: string; members: string[]; rating: number }[];
let isMidRound: boolean;

async function boot(): Promise<void> {
  seasons = new Seasons({
    definitions: () => live,
    prize: id => (id === 'gone' ? undefined : { id, kind: 'title', name: id }),
    isPlayer: name => !gone.has(name), isStaff: name => staff.has(name), guild: id => guilds[id],
    arenaStandings: id => (id === 'pit' ? teams : []), arenaTeamOf: (id, name) => (id === 'pit' ? teams.find(({ members }) => members.includes(name))?.teamId ?? null : null),
    isArenaMidRound: () => isMidRound,
  }, () => now);
  await seasons.open({
    load: async () => structuredClone(file),
    save: async (saved) => {
      if (failSaves) throw new Error('disk full');
      file = structuredClone(saved);
    },
  });
}

const earn = (username: string, xp: number, level = 5, guildId: string | null = null) => seasons.addXp({ username, level, guildId }, xp);
const reader = (username = 'Ada', level = 5, guildId: string | null = null) => ({ username, level, guildId });
const rows = (index = 0) => seasons.view(reader()).current!.ladders[index].rows.map(({ rank, name, score }) => [rank, name, score]);
/** Ends whatever is over and returns who was given what. */
async function settle(grant?: (winners: readonly SeasonWinner[]) => Promise<void>): Promise<Record<string, string[]>> {
  const given: Record<string, string[]> = {};
  await seasons.settle(grant ?? (async (winners) => { for (const { username, cosmeticIds } of winners) given[username] = cosmeticIds; }), () => {});
  return given;
}

beforeEach(async () => {
  now = Q1 + DAY;
  live = [quarterly()];
  gone = new Set();
  staff = new Set();
  guilds = {
    owls: { name: 'Owls', tag: 'OWL', members: [{ username: 'Ada', joinedAt: 0 }, { username: 'New', joinedAt: Q2 - 13 * DAY }, { username: 'Just', joinedAt: Q2 - 14 * DAY }] },
    foxes: { name: 'Foxes', members: [{ username: 'Bo', joinedAt: 0 }] },
  };
  file = undefined;
  failSaves = false;
  teams = [];
  isMidRound = false;
  await boot();
  seasons.tick();
});

describe('without seasons in content', () => {
  it('shows, counts and saves nothing', async () => {
    live = [];
    await boot();
    expect(seasons.tick()).toBe(false);
    earn('Ada', 5);
    await seasons.flush();
    expect(file).toBeUndefined();
    expect(seasons.view(reader())).toEqual({ past: [] });
  });
});

describe('scoring', () => {
  it('ranks equal scores together and skips the next place', () => {
    for (const [name, xp] of [['Ada', 5], ['Bo', 9], ['Cy', 5], ['Dee', 1]] as const) earn(name, xp);
    expect(rows()).toEqual([[1, 'Bo', 9], [2, 'Ada', 5], [2, 'Cy', 5], [4, 'Dee', 1]]);
  });

  it('keeps a player on the ladder of the level they began at', () => {
    earn('Ada', 5, 10);
    earn('Ada', 5, 30);
    expect(rows()).toEqual([[1, 'Ada', 10]]);
    expect(seasons.view(reader('Ada', 30)).current!.ladders.map(l => !!l.counts)).toEqual([true, false, false, false]);
    expect(seasons.view(reader('Bo', 30)).current!.ladders.map(l => !!l.counts)).toEqual([false, true, false, false]);
  });

  it('starts a player afresh on reaching the first level a ladder covers', () => {
    live = [quarterly({ ladders: [HIGH] })];
    now = Q2;
    seasons.tick();
    earn('Ada', 5, 5);
    earn('Ada', 6, 5);
    expect(rows()).toEqual([]);
    expect(seasons.view(reader('Ada', 5)).current!.ladders[0].counts).toBeUndefined();
    expect(seasons.view(reader('Ada', 11)).current!.ladders[0].counts).toBe(true);
    earn('Ada', 70, 11);
    earn('Ada', 7, 200);
    expect(rows()).toEqual([[1, 'Ada', 77]]);
  });

  it('gives XP to the guild of the moment, and moves no score with the player', () => {
    earn('Ada', 5, 5, 'owls');
    earn('Ada', 7, 5, 'foxes');
    seasons.addClear('owls');
    expect(rows(0)).toEqual([[1, 'Ada', 12]]);
    expect(rows(2)).toEqual([[1, 'Foxes', 7], [2, 'Owls', 5]]);
    expect(rows(3)).toEqual([[1, 'Owls', 1]]);
  });

  it('leaves out staff, suspended players and closed guilds, also when that came later', () => {
    for (const [name, xp] of [['Ada', 5], ['Bo', 9], ['Cy', 7]] as const) earn(name, xp, 5, 'foxes');
    staff.add('Bo');
    gone.add('Cy');
    delete guilds.foxes;
    expect(rows()).toEqual([[1, 'Ada', 5]]);
    expect(rows(2)).toEqual([]);
    expect(seasons.view(reader('Bo')).current!.ladders.some(l => l.counts || l.own)).toBe(false);
  });

  it('sends the first 50 and the reader\'s own place', () => {
    for (let i = 0; i < 60; i++) earn(`P${i}`, 100 - i);
    const [low] = seasons.view(reader('P55')).current!.ladders;
    expect(low.rows).toHaveLength(50);
    expect(low).toMatchObject({ entrants: 60, own: { rank: 56, name: 'P55', own: true } });
  });

  it('leaves a prize that content lost out of the view', () => {
    live = [quarterly({ ladders: [{ ...LOW, rewards: [{ toRank: 1, cosmeticIds: ['gone', 'medal'] }] }] })];
    seasons.tick();
    expect(seasons.view(reader()).current!.ladders[0].rewards).toEqual([{ toRank: 1, prizes: [{ id: 'medal', kind: 'title', name: 'medal' }] }]);
  });
});

describe('the end of a season', () => {
  it('pays each place once, starts the next from zero and shows the last', async () => {
    earn('Ada', 9, 5, 'owls');
    earn('Bo', 5);
    earn('Cy', 1);
    earn('Dee', 1, 50);
    now = Q2;
    expect(seasons.tick()).toBe(true);
    expect(await settle()).toEqual({ Ada: ['champion'], Bo: ['medal'], Dee: ['champion'], Just: ['champion'] });
    expect(await settle()).toEqual({});
    expect(rows()).toEqual([]);
    const { past, current } = seasons.view(reader('Bo'));
    expect(current).toMatchObject({ startsAt: Q2 });
    expect(past[0]).toMatchObject({ name: 'Frost', endsAt: Q2 });
    expect(past[0].ladders[0].rows).toEqual([{ rank: 1, name: 'Ada', score: 9 }, { rank: 2, name: 'Bo', score: 5, own: true }, { rank: 3, name: 'Cy', score: 1 }]);
    expect(past[0].ladders[2].rows).toEqual([{ rank: 1, name: 'Owls', tag: 'OWL', score: 9 }]);
  });

  it('counts XP from the last moment in the season it was earned in, even before the tick', () => {
    earn('Ada', 5);
    now = Q2 - 1;
    earn('Ada', 5);
    now = Q2;
    earn('Ada', 1);
    expect(rows()).toEqual([[1, 'Ada', 1]]);
    expect(seasons.view(reader()).past[0].ladders[0].rows[0].score).toBe(10);
  });

  it('gives nothing to staff, suspended players and newcomers of a winning guild', async () => {
    guilds.owls = { name: 'Owls', members: ['Ada', 'Boss', 'Cy'].map(username => ({ username, joinedAt: 0 })) };
    staff.add('Boss');
    gone.add('Cy');
    earn('Zed', 5, 200, 'owls');
    now = Q2;
    seasons.tick();
    expect(await settle()).toEqual({ Ada: ['champion'] });
  });

  it('closes one that ended while the server was off, with the scores it had', async () => {
    earn('Ada', 9);
    await seasons.flush();
    now = Q2 + 200 * DAY;
    await boot();
    seasons.tick();
    expect(await settle()).toEqual({ Ada: ['champion'] });
    expect(seasons.view(reader())).toMatchObject({ current: { startsAt: Date.parse('2027-10-01') }, past: [{ endsAt: Q2 }] });
    expect(seasons.view(reader()).past).toHaveLength(1);
  });

  it('does nothing when the clock goes back', () => {
    earn('Ada', 9);
    now = Q1 - 5 * DAY;
    expect(seasons.tick()).toBe(false);
    expect(rows()).toEqual([[1, 'Ada', 9]]);
    now = Q2;
    seasons.tick();
    now = Q2 - 1;
    expect(seasons.tick()).toBe(false);
    expect(seasons.view(reader()).past).toHaveLength(1);
  });

  it('keeps every place that won a prize, and shows a winner below the first 50 their own', async () => {
    live = [quarterly({ ladders: [{ ...LOW, rewards: [{ toRank: 60, cosmeticIds: ['medal'] }] }] })];
    now = Q2;
    seasons.tick();
    for (let i = 1; i <= 70; i++) earn(`P${i}`, i === 61 ? 940 : 1000 - i);
    now = Date.parse('2027-07-01T00:00:00Z');
    seasons.tick();
    expect(Object.keys(await settle())).toHaveLength(61);
    const lastRows = (name: string) => seasons.view(reader(name)).past[0].ladders[0].rows;
    expect(lastRows('P1')).toHaveLength(50);
    expect(lastRows('P61')).toHaveLength(51);
    expect(lastRows('P61').at(-1)).toMatchObject({ rank: 60, name: 'P61', own: true });
    expect(lastRows('P62')).toHaveLength(50);
    expect(file!.past[0].ladders[0].rows).toHaveLength(61);
    expect(seasons.status().past[0].ladders[0].rows).toHaveLength(50);
  });

  it('keeps the last four', () => {
    for (let quarter = 0; quarter < 7; quarter++) {
      now = Date.UTC(2027, 3 * quarter, 2);
      seasons.tick();
    }
    expect(seasons.view(reader()).past).toHaveLength(4);
  });
});

describe('a crash while prizes are given', () => {
  async function endWithAda(): Promise<void> {
    earn('Ada', 9);
    now = Q2;
    seasons.tick();
  }

  it('has the final standings on disk before the first prize', async () => {
    await endWithAda();
    let onDisk: SavedSeasons | undefined;
    await settle(async () => { onDisk = structuredClone(file); });
    expect(onDisk!.past[0].owed).toMatchObject([{ username: 'Ada', cosmeticIds: ['champion'] }]);
    expect(file!.past[0].owed).toBeUndefined();
  });

  it('gives them again after a restart when it isn\'t known that they arrived', async () => {
    await endWithAda();
    await seasons.flush();
    await boot();
    seasons.tick();
    expect(await settle()).toEqual({ Ada: ['champion'] });
    await boot();
    seasons.tick();
    expect(await settle()).toEqual({});
  });

  it('holds prizes back while the standings can\'t be written, and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await endWithAda();
    failSaves = true;
    expect(await settle()).toEqual({});
    failSaves = false;
    expect(await settle()).toEqual({});
    now += 10_000;
    expect(await settle()).toEqual({ Ada: ['champion'] });
    vi.restoreAllMocks();
  });

  it('tries again when a prize can\'t be kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await endWithAda();
    await settle(async () => { throw new Error('disk full'); });
    now += 10_000;
    expect(await settle()).toEqual({ Ada: ['champion'] });
    vi.restoreAllMocks();
  });
});

describe('content that changes while a season runs', () => {
  it('takes new texts and prizes, and keeps the dates, the ladders and what they count', async () => {
    earn('Ada', 9);
    const { icon: _none, ...edited } = quarterly({
      name: 'Thaw', schedule: { kind: 'once', startsAt: '2030-01-01T00:00:00Z', endsAt: '2030-02-01T00:00:00Z' },
      ladders: [{ ...LOW, name: 'Newcomers', rewards: [{ toRank: 1, cosmeticIds: ['medal'] }] }, { ...HIGH, board: { kind: 'player_xp', minLevel: 50, maxLevel: 60 }, name: 'Odd' }],
    });
    live = [edited];
    seasons.tick();
    const { current } = seasons.view(reader());
    expect(current).toMatchObject({ name: 'Thaw', endsAt: Q2 });
    expect(current!.ladders.map(l => l.name)).toEqual(['Newcomers', 'high', 'guilds', 'clears']);
    now = Q2;
    seasons.tick();
    expect(await settle()).toEqual({ Ada: ['medal'] });
    expect(seasons.view(reader())).toMatchObject({ next: { name: 'Thaw', startsAt: Date.parse('2030-01-01') } });
  });

  it('runs a deleted season to its end, and then no more', async () => {
    earn('Ada', 9);
    live = [];
    await seasons.flush();
    await boot();
    seasons.tick();
    expect(rows()).toEqual([[1, 'Ada', 9]]);
    now = Q2;
    expect(seasons.tick()).toBe(false);
    expect(await settle()).toEqual({ Ada: ['champion'] });
    expect(seasons.view(reader()).current).toBeUndefined();
  });

  it('never runs one twice over the same dates, however its start is edited', async () => {
    const once = (startsAt: string, endsAt: string) => quarterly({ schedule: { kind: 'once', startsAt, endsAt } });
    live = [once('2027-01-01T00:00:30Z', '2027-03-01T00:00:00Z')];
    await boot();
    seasons.tick();
    earn('Ada', 9);
    live = [once('2027-01-01T00:00:00Z', '2027-03-31T00:00:00Z')];
    now = Date.parse('2027-03-01T00:00:00Z');
    expect(seasons.tick()).toBe(false);
    expect(await settle()).toEqual({ Ada: ['champion'] });
    live = [once('2027-02-28T00:00:00Z', '2027-03-31T00:00:00Z')];
    await boot();
    expect(seasons.tick()).toBe(false);
    expect(seasons.view(reader())).not.toHaveProperty('next');
    live = [once('2027-03-02T00:00:00Z', '2027-03-31T00:00:00Z')];
    expect(seasons.view(reader())).toMatchObject({ next: { startsAt: Date.parse('2027-03-02') } });
    now += DAY;
    expect(seasons.tick()).toBe(true);
  });

  it('names the prizes it would still give, with edits that are about to reach it', async () => {
    const inPlay = (content: SeasonDefinition[]) => [...seasons.prizesInPlay(content)];
    expect(inPlay([])).toEqual([['champion', 'Frost'], ['medal', 'Frost']]);
    const edited = [LOW, HIGH, GUILDS].map(l => ({ ...l, rewards: [{ toRank: 1, cosmeticIds: ['medal'] }] }));
    expect(inPlay([quarterly({ name: 'Thaw', ladders: edited })])).toEqual([['medal', 'Thaw']]);
    earn('Ada', 9);
    live = [];
    now = Q2;
    seasons.tick();
    expect(inPlay([])).toEqual([['champion', 'Frost']]);
    await settle();
    expect(inPlay([])).toEqual([]);
  });

  it('skips a season it can\'t read', async () => {
    live = [{ id: 'bad' } as SeasonDefinition];
    await boot();
    expect(seasons.tick()).toBe(false);
    expect(seasons.view(reader())).toEqual({ past: [] });
  });
});

describe('ending a season by hand', () => {
  it.each([[true, { Ada: ['champion'] }], [false, {}]])('with prizes %s, and that run never starts again', async (award, given) => {
    earn('Ada', 9);
    const { occurrence } = seasons.status().current!;
    expect(seasons.endNow('q@1', award)).toBe(false);
    expect(seasons.endNow(occurrence, award)).toBe(true);
    expect(seasons.endNow(occurrence, award)).toBe(false);
    expect(await settle()).toEqual(given);
    seasons.tick();
    expect(seasons.status()).toMatchObject({ next: { startsAt: Q2 }, past: [{ endsAt: now }] });
    expect(seasons.status().current).toBeUndefined();
    live = [quarterly({ schedule: { kind: 'once', startsAt: '2027-01-01T06:00:00Z', endsAt: '2027-03-01T00:00:00Z' } })];
    expect(seasons.tick()).toBe(false);
  });
});

describe('names', () => {
  it('follow a rename in the running season, the past ones and what is owed', async () => {
    earn('Ada', 9);
    now = Q2;
    seasons.tick();
    earn('Ada', 3);
    seasons.rename('Ada', 'Zelda');
    expect(rows()).toEqual([[1, 'Zelda', 3]]);
    await vi.waitFor(() => expect(JSON.stringify(file)).toContain('Zelda'));
    expect(JSON.stringify(file)).not.toContain('Ada');
    expect(seasons.view(reader()).past[0].ladders[0].rows[0].name).toBe('Zelda');
    expect(await settle()).toEqual({ Zelda: ['champion'] });
    expect(JSON.stringify(file)).not.toContain('Ada');
  });

  it('of players who are gone are left out of past seasons, and closed guilds keep theirs', () => {
    earn('Ada', 9, 5, 'foxes');
    now = Q2;
    seasons.tick();
    gone.add('Ada');
    delete guilds.foxes;
    const [low, , guildLadder] = seasons.view(reader()).past[0].ladders;
    expect(low.rows).toEqual([{ rank: 1, name: null, score: 9, own: true }]);
    expect(guildLadder.rows).toEqual([{ rank: 1, name: 'Foxes', score: 9 }]);
  });
});

describe('JsonSeasonStore', () => {
  it('gives back what it saved, and moves a file it can\'t use aside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = await mkdtemp(join(tmpdir(), 'seasons-'));
    const path = join(dir, 'standings.json');
    const store = new JsonSeasonStore(path);
    expect(await store.load()).toBeUndefined();
    earn('Ada', 9, 5, 'owls');
    now = Q2;
    seasons.tick();
    earn('Ada', 9, 5, 'owls');
    await seasons.flush();
    await store.save(file!);
    expect(await store.load()).toEqual(file);
    for (const text of ['{', '[]', '{"past":[{}]}', '{"past":[],"current":{"occurrence":"q@1"}}']) {
      await writeFile(path, text);
      expect(await store.load()).toBeUndefined();
    }
    expect((await readdir(dir)).some(name => name.includes('unreadable'))).toBe(true);
    await rm(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
});

describe('a ladder of an arena', () => {
  const ARENA = ladder('teams', { kind: 'arena', arenaId: 'pit' });

  beforeEach(async () => {
    live = [quarterly({ ladders: [ARENA] })];
    file = undefined;
    await boot();
    seasons.tick();
    teams = [{ teamId: 't1', members: ['Ada', 'Bo'], rating: 1100 }, { teamId: 't2', members: ['Cy', 'Dee'], rating: 1050 }];
  });

  it('shows the teams, the reader\'s own among them, and leaves out one with staff in it', () => {
    staff.add('Dee');
    gone.add('Bo');
    const [shown] = seasons.view(reader()).current!.ladders;
    expect(shown).toMatchObject({ entrants: 1, counts: true, own: { rank: 1, name: 'Ada, a former player', own: true } });
    expect(seasons.view(reader('Eve')).current!.ladders[0]).not.toHaveProperty('own');
  });

  it('pays every player of a team once, and keeps who they were', async () => {
    now = Q2;
    seasons.tick();
    expect(await settle()).toEqual({ Ada: ['champion'], Bo: ['champion'], Cy: ['medal'], Dee: ['medal'] });
    expect(await settle()).toEqual({});
    teams = [];
    seasons.rename('Bo', 'Bea');
    expect(seasons.view(reader('Bea')).past[0].ladders[0].rows[0]).toMatchObject({ rank: 1, name: 'Ada, Bea', score: 1100, own: true });
  });

  it('waits for a round under way before it ends, and holds the next one', () => {
    isMidRound = true;
    now = Q2;
    seasons.tick();
    expect(seasons.arenasToHold()).toEqual(['pit']);
    expect(seasons.arenaRuns().get('pit')).toContain(String(Q1));
    isMidRound = false;
    seasons.tick();
    expect(seasons.arenasToHold()).toEqual([]);
    expect(seasons.arenaRuns().get('pit')).toContain(String(Q2));
  });
});
