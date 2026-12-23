import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePushTarget } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, SeasonDefinition } from '@idle-party-rpg/shared';
import type { WaitingCosmetics } from '../src/game/cosmetics/CosmeticGrantStore.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import type { SavedSeasons } from '../src/game/seasons/SeasonStore.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { StaffWorld } from './staffFixture.js';

const START = Date.parse('2027-02-01T12:00:00Z');
const END = Date.parse('2027-04-01T00:00:00Z');
const TITLE: CosmeticDefinition = { id: 'champion', kind: 'title', name: 'the Champion' };
const SEASON: SeasonDefinition = {
  id: 'q', name: 'Frost', description: 'Climb.', schedule: { kind: 'quarterly' },
  ladders: [
    { id: 'all', name: 'Everyone', board: { kind: 'player_xp', minLevel: 1, maxLevel: 999 }, rewards: [{ toRank: 1, cosmeticIds: ['champion'] }] },
    { id: 'clears', name: 'Delvers', board: { kind: 'guild_clears' }, rewards: [] },
  ],
};

let world: StaffWorld;
let seasonFile: SavedSeasons | undefined;
let grantFile: WaitingCosmetics[];
let failGrants: boolean;

async function boot(): Promise<void> {
  await world.boot();
  await world.pm.cosmeticGrants.open({
    load: async () => structuredClone(grantFile),
    save: async (rows) => {
      if (failGrants) throw new Error('disk full');
      grantFile = structuredClone([...rows]);
    },
  });
  await world.pm.seasons.open({ load: async () => structuredClone(seasonFile), save: async (saved) => { seasonFile = structuredClone(saved); } });
}

const session = (name: string): PlayerSession => world.pm.getSessionByUsername(name)!;
const gain = (name: string, xp: number) => (session(name) as unknown as { gainXp(amount: number): void }).gainXp(xp);
const owned = (name: string) => session(name).getState([]).cosmetics?.owned?.map(c => c.id) ?? [];
const notices = (name: string) => world.pm.notifications.getInbox(name).filter(entry => entry.eventKey === 'season_ended');
const board = (name: string, index = 0) => {
  const reply = world.pm.buildSeason(name);
  if (typeof reply === 'string') throw new Error(reply);
  return reply.current!.ladders[index].rows.map(row => [row.name, row.score]);
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  seasonFile = undefined;
  grantFile = [];
  failGrants = false;
  world = new StaffWorld();
  Object.assign(world.content, {
    getAllDungeons: () => ({}), seasonList: () => [SEASON], cosmeticList: () => [TITLE], hasCosmetics: () => true, getCosmetic: (id: string) => (id === TITLE.id ? TITLE : undefined),
  });
  await boot();
  for (const name of ['Ada', 'Bo', 'Boss']) await world.join(name);
  world.accounts.Boss.role = 'admin';
  await world.pm.tickSeasons();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('season scores in the game', () => {
  it('count the XP players keep, and none of the staff\'s', () => {
    gain('Ada', 30);
    gain('Bo', 10);
    gain('Boss', 500);
    expect(board('Bo')).toEqual([['Ada', 30], ['Bo', 10]]);
    expect(JSON.stringify(world.pm.seasons.status())).not.toContain('Boss');
  });

  it('count a dungeon clear for a guild once, unless only staff took part', () => {
    expect(world.pm.guilds.createGuild('Ada', 'Owls')).not.toBeNull();
    const guild = world.pm.guilds.getPlayerGuild('Ada')!;
    guild.members.push({ ...guild.members[0], username: 'Bo' }, { ...guild.members[0], username: 'Boss' });
    session('Ada').setGuildId(guild.info.id);
    session('Bo').setGuildId(guild.info.id);
    session('Boss').setGuildId(guild.info.id);
    world.pm['creditDungeonClear'](['Ada', 'Bo', 'Boss'], 'den');
    world.pm['creditDungeonClear'](['Boss'], 'den');
    expect(board('Ada', 1)).toEqual([['Owls', 1]]);
  });

  it('are asked for with a plain message, a few times at once', () => {
    expect(clientMessageProblem({ type: 'request_season' })).toBeNull();
    for (let i = 0; i < 5; i++) expect(typeof world.pm.buildSeason('Ada')).toBe('object');
    expect(typeof world.pm.buildSeason('Ada')).toBe('string');
    expect(typeof world.pm.buildSeason('Ada', { watching: true })).toBe('object');
  });
});

describe('season prizes in the game', () => {
  it('reach the winner once, with one notification, and change nothing but the journal elsewhere in any save', async () => {
    gain('Ada', 30);
    const saves = () => Object.fromEntries([...world.pm['getAllSaveData']()].map(({ cosmetics: _c, notifications: _n, combatLog: _l, ...rest }) => [rest.username, structuredClone(rest)]));
    const before = saves();
    vi.setSystemTime(END);
    await world.pm.tickSeasons();
    await world.pm.tickSeasons();
    expect(owned('Ada')).toEqual(['champion']);
    expect(owned('Bo')).toEqual([]);
    expect(notices('Ada')).toMatchObject([{ title: 'Frost is over', body: 'You came #1 on Everyone. You won: the Champion.' }]);
    const [{ id, eventKey, payload }] = notices('Ada');
    expect(parsePushTarget({ id, eventKey })).not.toBeNull();
    expect(payload).toEqual({ occurrence: seasonFile!.past[0].occurrence });
    const after = saves();
    expect(after).toEqual(before);
  });

  it('survive a crash right after they are marked as given, before the player is saved', async () => {
    gain('Ada', 30);
    await world.pm.saveAll(world.playerStore);
    vi.setSystemTime(END);
    await world.pm.tickSeasons();
    expect(seasonFile!.past[0].owed).toBeUndefined();
    await boot();
    // The restored session was made before the list was read; the game opens the list first.
    world.pm['giveWaitingCosmetics'](session('Ada'));
    expect(owned('Ada')).toEqual(['champion']);
  });

  it('stay owed while the list of prizes can\'t be written', async () => {
    gain('Ada', 30);
    vi.setSystemTime(END);
    failGrants = true;
    await world.pm.tickSeasons();
    expect(seasonFile!.past[0].owed).toHaveLength(1);
    expect(notices('Ada')).toEqual([]);
    failGrants = false;
    vi.setSystemTime(END + 10_000);
    await world.pm.tickSeasons();
    expect(owned('Ada')).toEqual(['champion']);
    expect(seasonFile!.past[0].owed).toBeUndefined();
  });

  it('wait for a winner with no session, and tell a repeat only once', async () => {
    gain('Ada', 30);
    world.pm.seasons.addXp({ username: 'Away', level: 5, guildId: null }, 99);
    world.accounts.Away = { username: 'Away', email: 'away@x.test' };
    vi.setSystemTime(END);
    await world.pm.tickSeasons();
    expect(grantFile).toContainEqual({ username: 'Away', ids: ['champion'] });
    const winners = [{ username: 'Ada', cosmeticIds: ['champion'], places: [{ ladder: 'Everyone', rank: 1 }] }];
    const [season] = seasonFile!.past;
    world.pm['tellSeasonWinners'](season, winners);
    world.pm['tellSeasonWinners'](season, winners);
    expect(notices('Ada')).toHaveLength(1);
    await world.join('Away');
    expect(owned('Away')).toEqual(['champion']);
  });
});
