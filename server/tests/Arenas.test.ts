import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARENA_LOGS_KEPT, ARENA_MATCHES_KEPT, ARENA_START_RATING } from '@idle-party-rpg/shared';
import type { ArenaDefinition, ArenaMatchLog, ArenaTournament, ClassName, PartyGridPosition } from '@idle-party-rpg/shared';
import { DuelQueue } from '../src/game/DuelQueue.js';
import { Arenas } from '../src/game/arena/Arenas.js';
import type { ArenaTeamNews } from '../src/game/arena/ArenaBook.js';
import type { ArenaMatchReport } from '../src/game/arena/ArenaRounds.js';
import { JsonArenaStore } from '../src/game/arena/ArenaStore.js';
import type { ArenaResult, ArenaTeam, SavedArenas } from '../src/game/arena/ArenaStore.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Saturday. */
const NOON = Date.parse('2027-05-01T12:00:00Z');
const CUP: ArenaTournament = {
  id: 'cup', name: 'Cup', schedule: { kind: 'weekly', days: [6], time: '12:00', durationMinutes: 60 }, maxTeams: 32, roundMinutes: 10,
  rewards: [{ toPlace: 1, cosmeticIds: ['champion', 'medal'] }, { toPlace: 4, cosmeticIds: ['medal'] }],
};
const pit = (changes: Partial<ArenaDefinition> = {}): ArenaDefinition => ({ id: 'pit', name: 'Pit', description: 'Fight.', teamSize: 2, roundMinutes: 60, ...changes });

interface Player { className: ClassName; level: number; strength: number; seenAt: number; staff?: true; suspended?: true; gone?: true }

let now: number;
let live: ArenaDefinition[];
let players: Record<string, Player>;
let blocks: Set<string>;
let file: SavedArenas | undefined;
let logs: Map<string, ArenaMatchLog>;
let failSaves: boolean;
let onLog: () => void;
let reports: ArenaMatchReport[];
let news: ArenaTeamNews[];
let over: string[][];
let queue: DuelQueue;
let arenas: Arenas;

async function boot(): Promise<void> {
  arenas = new Arenas({
    definitions: () => live,
    prize: id => ({ id, kind: 'title', name: id }),
    isPlayer: name => !!players[name] && !players[name].suspended,
    hasAccount: name => !!players[name],
    isStaff: name => !!players[name]?.staff,
    isBlocked: (a, b) => blocks.has([a, b].sort().join('-')),
    lastSeenAt: name => players[name]?.seenAt ?? 0,
    tellTeam: item => { news.push(item); },
    proposalOver: (teamId, members) => { over.push([teamId, ...members]); },
    fighter: (username) => {
      const player = players[username];
      if (!player || player.gone) return undefined;
      const { className, level, strength } = player;
      return {
        className, level,
        fight: gridPosition => ({ username, className, level, gridPosition, maxHp: 100 * strength, baseDamage: 10 * strength, playerDamageType: 'physical', equippedSkills: [null, null, null, null, null] }),
      };
    },
  }, queue, matches => reports.push(...matches), () => now);
  await arenas.open({
    load: async () => structuredClone(file),
    save: async (saved) => {
      if (failSaves) throw new Error('disk full');
      file = structuredClone(saved);
    },
    saveLog: async (match) => { logs.set(match.id, structuredClone(match)); onLog(); },
    loadLog: async id => structuredClone(logs.get(id)),
    keepLogs: async (ids) => { for (const id of [...logs.keys()]) if (!ids.has(id)) logs.delete(id); },
  });
}

const party = (names: readonly string[], canLead = true) => ({ canLead, members: names.map((username, i) => ({ username, gridPosition: i as PartyGridPosition })) });
const made = (outcome: ArenaTeam | string): ArenaTeam => {
  if (typeof outcome === 'string') throw new Error(outcome);
  return outcome;
};
/** Two players named for the team, who have both agreed. */
function sign(tag: string, strength = 5, arenaId = 'pit', names = [`${tag}1`, `${tag}2`]): ArenaTeam {
  for (const name of names) players[name] ??= { className: 'Knight', level: 10, strength, seenAt: now };
  const team = made(arenas.propose(names[0], arenaId, party(names)));
  for (const name of names.slice(1)) made(arenas.answer(name, team.id, true));
  return team;
}
const book = () => arenas.parts.book;
const viewOf = (username: string, index = 0) => arenas.view(username).arenas[index];
const setSeen = () => { for (const player of Object.values(players)) player.seenAt = now; };
async function nextRound(count = 1): Promise<void> {
  for (let i = 0; i < count; i++) {
    now = (Math.floor(now / HOUR) + 1) * HOUR;
    setSeen();
    await arenas.tick();
  }
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  now = NOON + MINUTE;
  live = [pit()];
  players = {};
  blocks = new Set();
  file = undefined;
  logs = new Map();
  failSaves = false;
  onLog = () => {};
  reports = [];
  news = [];
  over = [];
  queue = new DuelQueue();
  await boot();
  await arenas.tick();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('without arenas in content', () => {
  it('shows and saves nothing', async () => {
    live = [];
    file = undefined;
    await boot();
    await nextRound(3);
    expect(file).toBeUndefined();
    expect(arenas.view('Ada')).toEqual({ type: 'arenas', arenas: [] });
    expect(arenas.status()).toEqual({ arenas: [] });
  });
});

describe('signing up', () => {
  beforeEach(() => {
    for (const name of ['Ada', 'Bo', 'Cy']) players[name] = { className: 'Knight', level: 10, strength: 5, seenAt: now };
  });

  it('needs everyone\'s yes', async () => {
    const team = made(arenas.propose('Ada', 'pit', party(['Ada', 'Bo'])));
    expect(viewOf('Bo').proposals).toMatchObject([{ id: team.id, captain: 'Ada', status: 'proposed', members: [{ username: 'Ada', accepted: true }, { username: 'Bo', accepted: false }] }]);
    expect(viewOf('Bo')).toMatchObject({ teams: 0, ladder: [] });
    made(arenas.answer('Bo', team.id, true));
    expect(viewOf('Bo')).toMatchObject({ proposals: [], teams: 1, myTeam: { rating: ARENA_START_RATING, status: 'active' }, own: { rank: 1, names: ['Ada', 'Bo'] } });
    expect(viewOf('Cy')).not.toHaveProperty('myTeam');
  });

  it('is called off by one no, and lapses after a day', async () => {
    const team = made(arenas.propose('Ada', 'pit', party(['Ada', 'Bo'])));
    made(arenas.answer('Bo', team.id, false));
    expect(viewOf('Ada').proposals).toEqual([]);
    made(arenas.propose('Ada', 'pit', party(['Ada', 'Bo'])));
    now += DAY;
    setSeen();
    await arenas.tick();
    expect(viewOf('Ada').proposals).toEqual([]);
  });

  it('counts a second leader\'s sign-up of the same players as a yes', () => {
    live = [pit({ teamSize: 3 })];
    const team = made(arenas.propose('Ada', 'pit', party(['Ada', 'Bo', 'Cy'])));
    expect(made(arenas.propose('Bo', 'pit', party(['Bo', 'Ada', 'Cy'])))).toMatchObject({ id: team.id, status: 'proposed', captain: 'Ada', accepted: ['Ada', 'Bo'] });
    expect(made(arenas.propose('Cy', 'pit', party(['Ada', 'Bo', 'Cy'])))).toMatchObject({ id: team.id, status: 'active', captain: 'Ada' });
  });

  it('tells the others what became of it, and never the one who did it', async () => {
    const told = () => news.splice(0).map(({ kind, by, to }) => [kind, by, ...to]);
    const ask = (a: string, b: string) => made(arenas.propose(a, 'pit', party([a, b])));
    arenas.answer('Bo', ask('Ada', 'Bo').id, false);
    expect(told()).toEqual([['declined', 'Bo', 'Ada']]);
    arenas.answer('Ada', ask('Ada', 'Bo').id, false);
    expect(told()).toEqual([['taken_back', 'Ada', 'Bo']]);
    arenas.withdraw('Bo', ask('Ada', 'Bo').id);
    expect(told()).toEqual([['declined', 'Bo', 'Ada']]);
    const replaced = ask('Ada', 'Bo');
    ask('Ada', 'Cy');
    expect(told()).toEqual([['taken_back', 'Ada', 'Bo']]);
    expect(over.at(-1)).toEqual([replaced.id, 'Ada', 'Bo']);
    const team = ask('Bo', 'Ada');
    made(arenas.answer('Ada', team.id, true));
    expect(told()).toEqual([['started', 'Ada', 'Bo'], ['joined_another', 'Ada', 'Cy']]);
    arenas.withdraw('Ada', team.id);
    expect(told()).toEqual([['withdrawn', 'Ada', 'Bo']]);
    ask('Ada', 'Bo');
    now += DAY;
    await arenas.tick();
    await arenas.tick();
    expect(told()).toEqual([['lapsed', undefined, 'Ada', 'Bo']]);
    sign('', 5, 'pit', ['Ada', 'Bo']);
    news.length = 0;
    delete players.Ada;
    now += HOUR;
    await arenas.tick();
    expect(told()).toEqual([['ended', undefined, 'Bo']]);
  });

  it('shows the class and level of everyone who is in the game', () => {
    players.Bo = { className: 'Mage', level: 12, strength: 5, seenAt: now };
    sign('', 5, 'pit', ['Ada', 'Bo']);
    expect(viewOf('Ada').myTeam!.members).toMatchObject([{ className: 'Knight', level: 10 }, { className: 'Mage', level: 12 }]);
    players.Bo.gone = true;
    expect(viewOf('Ada').myTeam!.members[1]).not.toHaveProperty('className');
  });

  it('is refused with a reason', () => {
    live = [pit({ maxSameClass: 1, minLevel: 10 })];
    const refused = (names = ['Ada', 'Bo'], canLead = true, id = 'pit') => arenas.propose('Ada', id, party(names, canLead));
    expect(refused()).toContain('2 of the Knight class');
    players.Bo.className = 'Mage';
    expect(refused(undefined, false)).toContain('owner or a leader');
    expect(refused(['Ada'])).toContain('exactly 2');
    expect(refused(undefined, true, 'cave')).toContain('no arena');
    players.Bo.level = 9;
    expect(refused()).toContain('Bo is level 9');
    players.Bo.level = 10;
    players.Bo.staff = true;
    expect(refused()).toContain('Bo');
    delete players.Bo.staff;
    blocks.add('Ada-Bo');
    expect(refused()).toBe('This party can\'t sign up together.');
    blocks.clear();
    live = [pit({ closed: true })];
    expect(refused()).toContain('closed');
    live = [pit()];
    expect(typeof refused()).toBe('object');
  });

  it('keeps a player to one team in an arena, and lets them be in another arena', () => {
    live = [pit(), pit({ id: 'cave', name: 'Cave' })];
    const waiting = made(arenas.propose('Cy', 'pit', party(['Cy', 'Bo'])));
    sign('', 5, 'pit', ['Ada', 'Bo']);
    expect(arenas.answer('Bo', waiting.id, true)).toBe('You aren\'t in that team.');
    expect(arenas.propose('Cy', 'pit', party(['Cy', 'Bo']))).toContain('Bo is already in a team');
    expect(sign('', 5, 'cave', ['Cy', 'Bo']).status).toBe('active');
  });

  it('gives the same answer for a team of others as for one that isn\'t there', () => {
    const { id } = sign('', 5, 'pit', ['Ada', 'Bo']);
    expect(arenas.withdraw('Cy', id)).toBe(arenas.withdraw('Cy', 'nothing'));
    expect(arenas.usePositions('Cy', id, party(['Cy', 'Bo']))).toBe(arenas.withdraw('Cy', 'nothing'));
  });

  it('lets anyone withdraw, and gives the same players their rating back', async () => {
    const team = sign('', 5, 'pit', ['Ada', 'Bo']);
    sign('foe', 1);
    await nextRound();
    const { rating } = team;
    expect(rating).toBeGreaterThan(ARENA_START_RATING);
    made(arenas.withdraw('Bo', team.id));
    expect(viewOf('Ada')).toMatchObject({ teams: 1, proposals: [] });
    expect(viewOf('Ada')).not.toHaveProperty('myTeam');
    expect(sign('', 5, 'pit', ['Bo', 'Ada'])).toMatchObject({ id: team.id, rating, wins: 1, captain: 'Bo' });
  });

  it('takes new places from the captain\'s party only while it is the team', () => {
    const { id } = sign('', 5, 'pit', ['Ada', 'Bo']);
    const swapped = { canLead: true, members: [{ username: 'Ada', gridPosition: 8 as const }, { username: 'Bo', gridPosition: 4 as const }] };
    expect(typeof arenas.usePositions('Bo', id, swapped)).toBe('string');
    expect(typeof arenas.usePositions('Ada', id, party(['Ada', 'Cy']))).toBe('string');
    expect(typeof arenas.usePositions('Ada', id, null)).toBe('string');
    expect(made(arenas.usePositions('Ada', id, swapped)).members.map(m => m.gridPosition)).toEqual([8, 4]);
  });
});

describe('rounds', () => {
  it('start on the turn of the clock, and the stronger team wins', async () => {
    const [a, b] = [sign('a', 9), sign('b', 1)];
    await arenas.tick();
    expect(reports).toEqual([]);
    await nextRound();
    expect(reports).toMatchObject([{ teamId: a.id, outcome: 'won', ratingChange: 16 }, { teamId: b.id, outcome: 'lost', ratingChange: -16 }].sort((x, y) => (x.teamId === reports[0].teamId ? -1 : y.teamId === reports[0].teamId ? 1 : 0)));
    await arenas.tick();
    now += 59 * MINUTE;
    await arenas.tick();
    expect(reports).toHaveLength(2);
    expect(viewOf('a1').myTeam!.matches).toMatchObject([{ foe: ['b1', 'b2'], outcome: 'won', ratingChange: 16, hasLog: true }]);
    expect(viewOf('b1').myTeam!.matches).toMatchObject([{ outcome: 'lost', ratingChange: -16 }]);
  });

  it('are fought once at most after a long stop', async () => {
    sign('a', 9);
    sign('b', 1);
    await nextRound();
    await arenas.flush();
    now += 5 * HOUR;
    setSeen();
    await boot();
    await arenas.tick();
    await arenas.tick();
    expect(reports).toHaveLength(4);
  });

  it('go on after a stop in the middle, with the same pairs and none fought twice', async () => {
    for (const tag of ['a', 'b', 'c', 'd', 'e', 'f']) sign(tag, 2 + tag.charCodeAt(0) % 5);
    onLog = () => { if (logs.size === 1) void arenas.stop(); };
    await nextRound();
    const { pending } = file!.rounds.pit;
    expect([logs.size, pending.length]).toEqual([1, 2]);
    expect(arenas.isMidRound('pit')).toBe(true);
    onLog = () => {};
    queue = new DuelQueue();
    await boot();
    await arenas.tick();
    expect([...logs.keys()].slice(1)).toEqual(pending.map(({ id }) => id));
    expect(file!.matches).toHaveLength(3);
    expect(file!.teams.map(({ wins, losses, draws }) => wins + losses + draws)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(arenas.isMidRound('pit')).toBe(false);
  });

  it('fight nothing until the pairs are saved', async () => {
    sign('a');
    sign('b');
    failSaves = true;
    await nextRound();
    expect(logs.size).toBe(0);
    failSaves = false;
    now += 11_000;
    await arenas.tick();
    expect(reports).toHaveLength(2);
  });

  it('give the same match for the same teams and seed', async () => {
    sign('a');
    sign('b');
    onLog = () => {};
    failSaves = false;
    now = NOON + HOUR;
    await arenas.tick();
    const [match] = file!.matches;
    const log = logs.get(match.id)!;
    expect(['a', 'b', null]).toContain(log.winner);
    expect(log.a.map(f => f.username)).toEqual(book().team(match.a)!.members.map(m => m.username));
    expect(JSON.stringify(arenas.view('a1'))).not.toContain('seed');
  });

  it.each([
    ['suspended', () => { players.a1.suspended = true; }],
    ['on the staff', () => { players.a1.staff = true; }],
    ['away for more than a week', () => { players.a1.seenAt = now - 9 * DAY; }],
    ['without a session', () => { players.a1.gone = true; }],
    ['of the wrong level', () => { live = [pit({ minLevel: 11 })]; players.b1.level = players.b2.level = players.c1.level = players.c2.level = players.a2.level = 11; }],
  ])('leave out a team with a player %s', async (_why, spoil) => {
    for (const tag of ['a', 'b', 'c']) sign(tag);
    now = NOON + HOUR;
    setSeen();
    spoil();
    await arenas.tick();
    expect(reports.map(({ teamId }) => teamId).sort()).toEqual([book().activeTeamOf('pit', 'b1')!.id, book().activeTeamOf('pit', 'c1')!.id].sort());
    expect(viewOf('a2').myTeam?.sitsOut).toHaveLength(1);
  });

  it('take turns sitting out', async () => {
    for (const tag of ['a', 'b', 'c']) { sign(tag); now += 1; }
    await nextRound(6);
    expect(viewOf('a1').ladder.map(({ wins, losses, draws }) => wins + losses + draws)).toEqual([4, 4, 4]);
  });

  it('stop while the arena is closed or gone, and keep the ratings', async () => {
    const team = sign('a', 9);
    sign('b', 1);
    await nextRound();
    live = [pit({ closed: true })];
    await nextRound(2);
    expect(viewOf('a1')).not.toHaveProperty('nextRoundAt');
    live = [];
    await nextRound(2);
    expect(arenas.view('a1').arenas).toEqual([]);
    expect(arenas.status().arenas).toMatchObject([{ id: 'pit', name: null, active: 2 }]);
    live = [pit()];
    await arenas.tick();
    expect(reports).toHaveLength(2);
    expect(viewOf('a1').myTeam!.rating).toBe(team.rating);
  });

  it('wait while a season holds them', async () => {
    sign('a');
    sign('b');
    now = NOON + HOUR;
    await arenas.tick(() => true);
    expect(reports).toEqual([]);
    await arenas.tick();
    expect(reports).toHaveLength(2);
  });

  it('wait too when their season ends while another arena is fighting', async () => {
    live = [pit(), pit({ id: 'cave', name: 'Cave' })];
    await arenas.tick();
    for (const id of ['pit', 'cave']) for (const tag of ['a', 'b']) sign(tag, 5, id);
    let isOver = false;
    onLog = () => { isOver = true; };
    now = NOON + HOUR;
    await arenas.tick(id => id === 'cave' && isOver);
    expect(new Set(reports.map(({ arena }) => arena.id))).toEqual(new Set(['pit']));
  });

  it('keep the last matches and fewer logs, which only the two teams can read', async () => {
    sign('a', 9);
    sign('b', 1);
    players.Eve = { className: 'Mage', level: 10, strength: 1, seenAt: now };
    await nextRound(ARENA_MATCHES_KEPT + 3);
    const { matches } = viewOf('a1').myTeam!;
    expect(matches).toHaveLength(ARENA_MATCHES_KEPT);
    expect(matches.filter(m => m.hasLog)).toHaveLength(ARENA_LOGS_KEPT);
    expect(logs.size).toBe(ARENA_LOGS_KEPT);
    const { a } = file!.matches.find(({ id }) => id === matches[0].id)!;
    const sideOfB = book().team(a)!.captain === 'b1' ? 'a' : 'b';
    arenas.rename('b2', 'Zoe');
    expect(await arenas.readMatch('Zoe', matches[0].id)).toMatchObject({ match: { id: matches[0].id }, own: sideOfB });
    expect(await arenas.readMatch('a1', matches[0].id)).toMatchObject({ own: sideOfB === 'a' ? 'b' : 'a' });
    expect(await arenas.readMatch('Eve', matches[0].id)).toBeUndefined();
    expect(await arenas.readMatch('a1', matches[ARENA_LOGS_KEPT].id)).toBeUndefined();
  });

  it('survive a master reset in the middle of one', async () => {
    for (const tag of ['a', 'b', 'c', 'd']) sign(tag);
    onLog = () => { if (logs.size === 1) arenas.clear(); };
    await nextRound();
    expect(reports).toEqual([]);
    expect(viewOf('a1')).toMatchObject({ teams: 0 });
    expect(file).toMatchObject({ teams: [], matches: [] });
  });
});

describe('one queue for every fight nobody watches', () => {
  it('runs one at a time, and lets other work in between', async () => {
    let running = 0;
    let most = 0;
    const slow = () => {
      let left = 60;
      return {
        get done() { return left <= 0; },
        advance: () => {
          if (left === 60) running++;
          most = Math.max(most, running);
          const until = performance.now() + 2;
          while (performance.now() < until);
          if (--left === 0) running--;
        },
      };
    };
    let turns = 0;
    const timer = setInterval(() => { turns++; }, 0);
    expect(await Promise.all([queue.run(slow(), () => false), queue.run(slow(), () => false)])).toEqual([true, true]);
    clearInterval(timer);
    expect(most).toBe(1);
    expect(turns).toBeGreaterThan(5);
  });

  it('goes on after a fight that breaks', async () => {
    const broken = { done: false, advance: () => { throw new Error('broken'); } };
    await expect(queue.run(broken, () => false)).rejects.toThrow('broken');
    let done = false;
    expect(await queue.run({ get done() { return done; }, advance: () => { done = true; } }, () => false)).toBe(true);
    expect(await queue.run({ done: false, advance: () => {} }, () => true)).toBe(false);
  });
});

describe('tournaments', () => {
  const given: ArenaResult[][] = [];
  const told: ArenaResult[][] = [];
  const settle = (grant = async (winners: readonly ArenaResult[]) => { given.push(structuredClone([...winners])); }) => arenas.settle(grant, (_run, results) => { told.push(structuredClone([...results])); });
  const enter = (tag: string) => arenas.enterTournament(`${tag}1`, 'pit', 'cup', book().activeTeamOf('pit', `${tag}1`)!.id);
  const cupOf = (username: string) => viewOf(username).tournaments[0];
  /** Teams of falling strength, the first the best, all entered. */
  function field(count: number): string[] {
    const tags = Array.from({ length: count }, (_, i) => `t${String(i).padStart(2, '0')}x`);
    tags.forEach((tag, i) => {
      sign(tag, 40 - i).rating = 2000 - i;
      expect(typeof enter(tag)).toBe('object');
    });
    return tags;
  }
  async function playOut(): Promise<number> {
    now = NOON + HOUR;
    let rounds = 0;
    for (; rounds < 9 && arenas.parts.tournaments.latest('pit', 'cup')!.state !== 'over'; rounds++) {
      setSeen();
      await arenas.tick(() => true);
      now += 10 * MINUTE;
    }
    return rounds;
  }

  beforeEach(() => {
    given.length = told.length = 0;
    live = [pit({ tournaments: [CUP] })];
  });

  it.each([[4, 2], [5, 3], [32, 5]])('has %i teams play %i rounds, and pays each place once', async (count, rounds) => {
    const tags = field(count);
    expect(await playOut()).toBe(rounds);
    const view = cupOf(`${tags[0]}1`);
    expect(view).toMatchObject({ champion: [`${tags[0]}1`, `${tags[0]}2`] });
    expect(view.rounds!.map(round => round.length)).toEqual(Array.from({ length: rounds }, (_, i) => 2 ** (rounds - 1 - i)));
    expect(file!.teams.every(({ rating }, i) => rating === 2000 - i)).toBe(true);
    await settle();
    await settle();
    await boot();
    await settle();
    expect(given).toHaveLength(1);
    const prizes = Object.fromEntries(given[0].map(({ username, cosmeticIds }) => [username, cosmeticIds]));
    expect(prizes[`${tags[0]}1`]).toEqual(['champion', 'medal']);
    expect(Object.keys(prizes)).toHaveLength(8);
    expect(told[0]).toHaveLength(2 * count);
  });

  it('plays the best of three, and keeps the games with their rounds', async () => {
    field(4);
    await playOut();
    const { rounds } = cupOf('t00x1');
    expect(rounds![0][0]).toMatchObject({ a: ['t00x1', 't00x2'], b: ['t03x1', 't03x2'], own: true });
    expect(Math.max(...rounds![0][0].score!)).toBe(2);
    expect(viewOf('t00x1').myTeam!.matches[0]).toMatchObject({ ratingChange: 0, tournament: { name: 'Cup', round: 2 } });
    expect(viewOf('t00x1').myTeam).toMatchObject({ wins: 0, losses: 0, draws: 0 });
  });

  it('takes entries only while it is open, from teams that may fight', async () => {
    sign('a');
    expect(cupOf('a1')).toMatchObject({ closesAt: NOON + HOUR, entrants: 0 });
    enter('a');
    enter('a');
    expect(cupOf('a1')).toMatchObject({ entrants: 1, entered: true });
    players.a1.staff = true;
    expect(typeof enter('a')).toBe('string');
    delete players.a1.staff;
    sign('b');
    now = NOON + HOUR;
    expect(enter('b')).toContain('entries');
    expect(cupOf('b1')).toMatchObject({ opensAt: NOON + 7 * DAY });
  });

  it('is called off with too few teams, and says so to those who entered', async () => {
    for (const tag of ['a', 'b', 'c']) { sign(tag); enter(tag); }
    now = NOON + HOUR;
    await arenas.tick(() => true);
    await settle();
    expect(given).toEqual([[]]);
    expect(told[0]).toHaveLength(6);
    expect(cupOf('a1')).toMatchObject({ calledOff: true });
  });

  it('takes the best rated when more enter than fit', async () => {
    live = [pit({ tournaments: [{ ...CUP, maxTeams: 4 }] })];
    field(6);
    expect(await playOut()).toBe(2);
    await settle();
    expect(told[0].filter(({ place }) => place === null).map(({ username }) => username)).toEqual(['t04x1', 't04x2', 't05x1', 't05x2']);
  });

  it('puts the other team through when one can\'t come', async () => {
    field(4);
    now = NOON + HOUR;
    await arenas.tick(() => true);
    players.t00x2.suspended = true;
    now += 10 * MINUTE;
    await arenas.tick(() => true);
    expect(cupOf('t01x1').rounds![1][0]).toMatchObject({ winner: 'b', walkover: true });
    await settle();
    expect(given[0].map(({ username }) => username)).not.toContain('t00x2');
  });

  it('puts the better seed through when a match stays level, also from the other side', async () => {
    const [first, second, , last] = field(4).map(tag => book().activeTeamOf('pit', `${tag}1`)!.id);
    const fight = vi.spyOn(book(), 'fight').mockImplementation(async (a, b) => {
      const winner = [a.id, b.id].includes(first) ? (a.id === last ? 'a' : 'b') : [a.id, b.id].includes(last) ? null : a.id === second ? 'a' : 'b';
      return { result: { winner } as never, hasLog: false };
    });
    await playOut();
    expect(fight).toHaveBeenCalled();
    expect(file!.tournaments[0].rounds[1][0]).toMatchObject({ a: last, b: second, winner: 'b', score: [0, 0] });
    expect(cupOf('t01x1').champion).toEqual(['t01x1', 't01x2']);
  });

  it('has no winner and no first prize when neither finalist can fight', async () => {
    const tags = field(4);
    now = NOON + HOUR;
    await arenas.tick(() => true);
    for (const tag of tags) made(arenas.withdraw(`${tag}1`, book().activeTeamOf('pit', `${tag}1`)!.id));
    now += 10 * MINUTE;
    await arenas.tick(() => true);
    const view = cupOf('t00x1');
    expect(view).toMatchObject({ noChampion: true });
    expect(view).not.toHaveProperty('champion');
    expect(view.rounds![1][0]).toMatchObject({ neither: true });
    expect(view.rounds![1][0]).not.toHaveProperty('winner');
    await settle();
    expect(told[0].map(({ place }) => place).sort()).toEqual([2, 2, 2, 2, 3, 3, 3, 3]);
    expect(JSON.stringify(given)).not.toContain('champion');
  });

  it('gives the next team no opponent when neither team of a match can fight', async () => {
    field(8);
    now = NOON + HOUR;
    await arenas.tick(() => true);
    const teams = ['t00x', 't03x'].map(tag => book().activeTeamOf('pit', `${tag}1`)!);
    for (const team of teams) made(arenas.withdraw(team.captain, team.id));
    now += 10 * MINUTE;
    await arenas.tick(() => true);
    expect(cupOf('t01x1').rounds![1].filter(match => match.neither)).toHaveLength(1);
    const dir = await mkdtemp(join(tmpdir(), 'arena-bracket-'));
    const store = new JsonArenaStore(dir);
    await store.save(file!);
    expect(await store.load()).toEqual(file);
    await rm(dir, { recursive: true, force: true });
    now += 10 * MINUTE;
    await arenas.tick(() => true);
    expect(cupOf('t01x1').rounds![2][0]).toEqual({ a: ['t01x1', 't01x2'], winner: 'a', own: true });
    expect(cupOf('t01x1').champion).toEqual(['t01x1', 't01x2']);
  });

  it('puts a team through that leads by nothing when the other withdraws between two games', async () => {
    const [first, , , last] = field(4).map(tag => book().activeTeamOf('pit', `${tag}1`)!);
    onLog = () => { if (first.status === 'active') arenas.withdraw(first.captain, first.id); };
    now = NOON + HOUR;
    await arenas.tick(() => true);
    expect(file!.tournaments[0].rounds[0][0]).toMatchObject({ a: first.id, b: last.id, winner: 'b', walkover: true });
  });

  it('tells a player once, for the team they came with in the end', async () => {
    field(3);
    sign('old');
    enter('old');
    made(arenas.withdraw('old1', book().activeTeamOf('pit', 'old1')!.id));
    expect(cupOf('t00x1').entrants).toBe(3);
    sign('', 500, 'pit', ['old1', 'new1']).rating = 3000;
    players.old1.strength = players.new1.strength = 500;
    enter('old');
    await playOut();
    await settle();
    expect(told[0].filter(({ username }) => username === 'old1')).toMatchObject([{ place: 1 }]);
    expect(told[0].map(({ username }) => username)).not.toContain('old2');
  });

  it('stays in sight when teams have entered and a deploy closes, moves or removes it', async () => {
    field(4);
    const goesOn = { name: 'Cup', closesAt: NOON + HOUR, entriesClosed: true, entrants: 4, entered: true };
    expect(cupOf('t00x1')).not.toHaveProperty('entriesClosed');
    live = [pit({ closed: true, tournaments: [CUP] })];
    expect(viewOf('t00x1').tournaments).toMatchObject([goesOn]);
    live = [pit({ tournaments: [{ ...CUP, schedule: { kind: 'weekly', days: [0], time: '12:00', durationMinutes: 60 } }] })];
    expect(viewOf('t00x1').tournaments).toMatchObject([{ ...goesOn, opensAt: NOON + DAY }]);
    live = [pit({ tournaments: [{ ...CUP, name: 'New cup', schedule: { kind: 'weekly', days: [6], time: '12:01', durationMinutes: 90 } }] })];
    const [moved, old] = viewOf('t00x1').tournaments;
    expect(moved).toMatchObject({ name: 'New cup', closesAt: NOON + 91 * MINUTE, entrants: 0 });
    expect(moved).not.toHaveProperty('entriesClosed');
    expect(old).toMatchObject(goesOn);
    live = [pit()];
    expect(viewOf('t00x1').tournaments).toMatchObject([goesOn]);
    now = NOON + HOUR;
    await arenas.tick(() => true);
    expect(viewOf('t00x1').tournaments).toMatchObject([{ name: 'Cup', nextRoundAt: NOON + 70 * MINUTE }]);
    expect(viewOf('t00x1').tournaments[0].rounds).toHaveLength(2);
  });

  it('runs on as it was when a deploy changes or deletes it, and its prizes count as in play', async () => {
    field(4);
    live = [];
    expect([...arenas.prizesInPlay()]).toEqual([['champion', 'Cup'], ['medal', 'Cup']]);
    await playOut();
    await settle();
    expect(given[0]).toHaveLength(8);
    expect(arenas.prizesInPlay().size).toBe(0);
  });

  it('goes on after a stop in the middle of a round', async () => {
    field(4);
    onLog = () => { if (logs.size === 1) void arenas.stop(); };
    now = NOON + HOUR;
    await arenas.tick(() => true);
    expect(file!.tournaments[0]).toMatchObject({ state: 'running' });
    onLog = () => {};
    await boot();
    expect(await playOut()).toBe(2);
    await settle();
    expect(given).toHaveLength(1);
  });

  it('owes prizes until they are kept, through failed writes and a crash', async () => {
    field(4);
    await playOut();
    await settle(async () => { throw new Error('disk full'); });
    expect(told).toEqual([]);
    expect(arenas.status().arenas[0].tournaments).toMatchObject([{ state: 'over', owed: 8 }]);
    await boot();
    await settle();
    expect(given).toHaveLength(1);
    expect(arenas.status().arenas[0].tournaments[0]).not.toHaveProperty('owed');
  });

  it('keeps what is owed through a master reset and a rename', async () => {
    field(4);
    await playOut();
    arenas.rename('t00x1', 'Zoe');
    arenas.clear();
    await settle();
    expect(given[0].find(({ username }) => username === 'Zoe')?.cosmeticIds).toEqual(['champion', 'medal']);
    expect(JSON.stringify(given)).not.toContain('t00x1');
  });
});

describe('what others see', () => {
  it('leaves out staff, and no name of a player who is gone', async () => {
    sign('a');
    sign('b');
    players.a1.staff = true;
    players.b1.suspended = true;
    expect(viewOf('b2').ladder).toMatchObject([{ rank: 1, names: [null, 'b2'], own: true }]);
    delete players.a1.staff;
    expect(viewOf('b2').ladder).toHaveLength(2);
  });

  it('ranks equal ratings together', () => {
    for (const [tag, rating] of [['a', 1100], ['b', 1000], ['c', 1000], ['d', 900]] as const) sign(tag).rating = rating;
    expect(viewOf('d1').ladder.map(({ rank }) => rank)).toEqual([1, 2, 2, 4]);
  });

  it('follows a rename everywhere', async () => {
    sign('a');
    sign('b');
    await nextRound();
    players.Zoe = players.a1;
    delete players.a1;
    arenas.rename('a1', 'Zoe');
    expect(viewOf('Zoe').myTeam).toMatchObject({ captain: 'Zoe' });
    expect(viewOf('b1').myTeam!.matches[0].foe).toEqual(['Zoe', 'a2']);
    await arenas.flush();
    expect(JSON.stringify(file)).not.toContain('"a1"');
  });

  it('keeps a team through a rename and a crash right after it', async () => {
    const { id } = sign('a');
    await arenas.flush();
    players.Zoe = players.a1;
    delete players.a1;
    arenas.rename('a1', 'Zoe');
    await vi.waitFor(() => expect(JSON.stringify(file)).toContain('Zoe'));
    await boot();
    await arenas.tick();
    expect(book().team(id)?.status).toBe('active');
  });

  it('ends the team of a player whose account is deleted', async () => {
    sign('a');
    delete players.a1;
    now += 2 * MINUTE;
    await arenas.tick();
    expect(viewOf('a2')).toMatchObject({ teams: 0 });
  });
});

describe('for a season', () => {
  it('ranks teams that have fought enough different ones, and starts everyone again', async () => {
    const tags = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    tags.forEach((tag, i) => sign(tag, 3 + i));
    await nextRound(9);
    expect(arenas.standings('pit')).toEqual([]);
    await nextRound(3);
    const standings = arenas.standings('pit');
    expect(standings.length).toBeGreaterThan(5);
    expect(standings.map(({ rating }) => rating)).toEqual([...standings.map(({ rating }) => rating)].sort((x, y) => y - x));
    const runs = new Map([['pit', 's@1']]);
    expect(arenas.awaitingReset(runs)).toEqual(['pit']);
    arenas.resetRatings('pit', 's@1');
    expect(arenas.awaitingReset(runs)).toEqual([]);
    expect(arenas.standings('pit')).toEqual([]);
    expect(viewOf('a1')).toMatchObject({ teams: 8, myTeam: { rating: ARENA_START_RATING, wins: 0, losses: 0 } });
  });
});

describe('JsonArenaStore', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'arena-store-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads back what it wrote, with entries and a bracket', async () => {
    live = [pit({ tournaments: [CUP] })];
    for (const tag of ['a', 'b', 'c', 'd']) {
      const team = sign(tag);
      arenas.enterTournament(`${tag}1`, 'pit', 'cup', team.id);
    }
    await nextRound();
    const store = new JsonArenaStore(dir);
    expect(await store.load()).toBeUndefined();
    await store.save(file!);
    expect(await store.load()).toEqual(file);
  });

  it('moves a damaged file aside and starts empty', async () => {
    const store = new JsonArenaStore(dir);
    for (const text of ['{"teams":', '{"teams":[{"id":5}],"matches":[],"rounds":{},"tournaments":[],"resets":{}}']) {
      await writeFile(join(dir, 'arena.json'), text);
      expect(await store.load()).toBeUndefined();
      expect(await store.load()).toBeUndefined();
      const aside = (await readdir(dir)).filter(name => name.includes('unreadable'));
      expect(aside).toHaveLength(1);
      await rm(join(dir, aside[0]));
    }
  });

  it('keeps the logs it is told to, and reads no other file', async () => {
    const store = new JsonArenaStore(dir);
    const log = (id: string): ArenaMatchLog => ({ id, arenaId: 'pit', at: 0, a: [], b: [], winner: null, reason: 'draw', durationMs: 5, log: [] });
    await store.saveLog(log('a1'));
    await store.saveLog(log('b2'));
    await store.keepLogs(new Set(['b2']));
    expect(await store.loadLog('a1')).toBeUndefined();
    expect(await store.loadLog('b2')).toEqual(log('b2'));
    await store.save(book().state);
    expect(await store.loadLog('../arena')).toBeUndefined();
  });
});
