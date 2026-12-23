import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArenaDefinition, CosmeticDefinition, SeasonDefinition } from '@idle-party-rpg/shared';
import type { SavedArenas } from '../src/game/arena/ArenaStore.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { StaffWorld } from './staffFixture.js';

const HOUR = 60 * 60_000;
const NOON = Date.parse('2027-03-27T12:00:00Z');
const QUARTER_END = Date.parse('2027-04-01T00:00:00Z');
const TITLE: CosmeticDefinition = { id: 'champion', kind: 'title', name: 'the Champion' };
const PIT: ArenaDefinition = { id: 'pit', name: 'Pit', description: 'Fight.', teamSize: 2, roundMinutes: 60 };
const SEASON: SeasonDefinition = {
  id: 'q', name: 'Frost', description: 'Climb.', schedule: { kind: 'quarterly' },
  ladders: [{ id: 'teams', name: 'Teams', board: { kind: 'arena', arenaId: 'pit' }, rewards: [{ toRank: 1, cosmeticIds: ['champion'] }] }],
};
const PAIRS = [['Ada', 'Bo'], ['Cy', 'Dee']] as const;

let world: StaffWorld;
let seasonList: SeasonDefinition[];
let file: SavedArenas | undefined;

const pm = () => world.pm;
const session = (name: string) => pm().getSessionByUsername(name)!;
const view = (name: string) => {
  const reply = pm().buildArenas(name, { answering: true });
  if (typeof reply === 'string') throw new Error(reply);
  return reply.arenas[0];
};
const inbox = (name: string, eventKey: string) => pm().notifications.getInbox(name).filter(entry => entry.eventKey === eventKey);

async function openStore(): Promise<void> {
  await pm().arenas.open({
    load: async () => structuredClone(file), save: async (saved) => { file = structuredClone(saved); },
    saveLog: async () => {}, loadLog: async () => undefined, keepLogs: async () => {},
  });
}

function pairUp(a: string, b: string): void {
  expect(pm().inviteToParty(a, b)).toBeNull();
  expect(pm().acceptPartyInvite(b, pm().parties.getPendingInvites(b)[0].partyId)).toBeNull();
}

function signUp(a: string, b: string): void {
  expect(pm().changeArenaTeam(a, { type: 'arena_propose', arenaId: 'pit' })).toBeNull();
  expect(pm().changeArenaTeam(b, { type: 'arena_answer', teamId: view(b).proposals[0].id, accept: true })).toBeNull();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  file = undefined;
  seasonList = [];
  world = new StaffWorld();
  Object.assign(world.content, {
    arenaList: () => [PIT], getArena: () => PIT, seasonList: () => seasonList, cosmeticList: () => [TITLE], hasCosmetics: () => true,
    getAllDungeons: () => ({}), getCosmetic: (id: string) => (id === TITLE.id ? TITLE : undefined),
  });
  await world.boot();
  await openStore();
  for (const pair of PAIRS) {
    for (const name of pair) await world.join(name, { level: 20, stayOnline: true });
    pairUp(...pair);
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('arenas in the game', () => {
  it('ask the party, and tell its players', () => {
    expect(pm().changeArenaTeam('Bo', { type: 'arena_propose', arenaId: 'pit' })).toContain('owner or a leader');
    expect(pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' })).toBeNull();
    expect(inbox('Bo', 'arena_team_invite')).toMatchObject([{ body: expect.stringContaining('Ada') }]);
    expect(inbox('Ada', 'arena_team_invite')).toEqual([]);
    expect(view('Bo').proposals).toHaveLength(1);
  });

  it('tell a team mate what became of the sign-up and the team', () => {
    signUp('Ada', 'Bo');
    pm().changeArenaTeam('Bo', { type: 'arena_withdraw', teamId: view('Bo').myTeam!.id });
    expect(inbox('Ada', 'arena_team_news').map(({ body }) => body).sort()).toEqual(['Bo withdrew your team from Pit.', 'Everyone has agreed. Your team is signed up for Pit.']);
    expect(inbox('Bo', 'arena_team_news')).toEqual([]);
    expect(inbox('Ada', 'arena_team_news')[0].payload).toEqual({ arenaId: 'pit' });
  });

  it('count someone as here until they leave', async () => {
    const calls = () => vi.mocked(world.accountStore.updateLastActive).mock.calls.filter(([name]) => name === 'Ada').length;
    const before = calls();
    const connections = (pm() as unknown as { playerConnections: Map<string, Set<never>> }).playerConnections.get('Ada')!;
    for (const ws of [...connections]) pm().removeConnection(ws);
    expect(calls()).toBe(before + 1);
  });

  it('refuse players who have blocked each other', () => {
    session('Bo').blockUser('Ada', 'all');
    expect(pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' })).toContain('can\'t sign up together');
  });

  it('refuse a yes once two of the players have blocked each other, and still take a no', () => {
    pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' });
    session('Bo').blockUser('Ada', 'all');
    const { id } = view('Bo').proposals[0];
    expect(pm().changeArenaTeam('Bo', { type: 'arena_answer', teamId: id, accept: true })).toContain('can\'t sign up together');
    expect(view('Bo').myTeam).toBeUndefined();
    expect(pm().changeArenaTeam('Bo', { type: 'arena_answer', teamId: id, accept: false })).toBeNull();
  });

  it('take the request out of the inbox once it is answered or over, and send a new one', () => {
    const propose = () => expect(pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' })).toBeNull();
    const answer = (name: string, accept: boolean) => expect(pm().changeArenaTeam(name, { type: 'arena_answer', teamId: view(name).proposals[0].id, accept })).toBeNull();
    const settled = vi.spyOn(pm().notifications, 'onSettled');
    const waiting = () => inbox('Bo', 'arena_team_invite').length;
    for (const end of [() => answer('Ada', false), () => answer('Bo', false), () => answer('Bo', true)]) {
      propose();
      expect(waiting()).toBe(1);
      const [{ id }] = inbox('Bo', 'arena_team_invite');
      end();
      expect(waiting()).toBe(0);
      expect(settled).toHaveBeenCalledWith('Bo', new Set([id]));
    }
  });

  it('take a lapsed request out of the inbox, and word a late summary as over', async () => {
    const notify = vi.spyOn(pm().notify, 'notify');
    pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' });
    expect(notify.mock.calls.find(([, key]) => key === 'arena_team_invite')![2].summaryBody).toBe('Ada wanted to sign your party up for Pit.');
    vi.setSystemTime(NOON + 25 * HOUR);
    await pm().tickArenas();
    expect(inbox('Bo', 'arena_team_invite')).toEqual([]);
  });

  it('fight without touching where anyone is, what they fight or what they own', async () => {
    for (const pair of PAIRS) signUp(...pair);
    const before = PAIRS.flat().map(name => JSON.stringify(session(name).toSaveData()));
    await pm().tickArenas();
    vi.setSystemTime(NOON + HOUR);
    await pm().tickArenas();
    const [ada, cy] = [view('Ada').myTeam!, view('Cy').myTeam!];
    expect(ada.wins + ada.losses + ada.draws).toBe(1);
    expect(ada.rating + cy.rating).toBe(2000);
    const own = (json: string) => { const { combatLog: _log, ...save } = JSON.parse(json); return save; };
    expect(PAIRS.flat().map(name => own(JSON.stringify(session(name).toSaveData())))).toEqual(before.map(own));
    expect(session('Ada').toSaveData().combatLog.at(-1)).toMatchObject({ text: expect.stringMatching(/^Pit: Your team .*Rating/) });
  });

  it('limit changes, and answer a super admin\'s view past the player\'s own limit', async () => {
    signUp('Ada', 'Bo');
    let refused: string | null = null;
    for (let i = 0; i < 45 && !refused; i++) refused = pm().changeArenaTeam('Ada', { type: 'arena_use_positions', teamId: view('Ada').myTeam!.id });
    expect(refused).toBeTruthy();
    while (typeof pm().buildArenas('Ada') !== 'string');
    expect(pm().buildArenas('Ada', { watching: true })).toMatchObject({ type: 'arenas' });
    expect(await pm().readArenaMatch('Ada', 'ff')).toContain('can\'t be read');
  });

  it('take only messages of the right shape', () => {
    expect(clientMessageProblem({ type: 'arena_answer', teamId: 't', accept: true })).toBeNull();
    for (const bad of [{ type: 'arena_answer', teamId: 't' }, { type: 'arena_propose' }, { type: 'arena_propose', arenaId: 'x'.repeat(501) }, { type: 'request_arena_match', matchId: 5 }]) {
      expect(clientMessageProblem(bad)).not.toBeNull();
    }
  });

  it('take an open request out of the inbox with a master reset', () => {
    expect(pm().changeArenaTeam('Ada', { type: 'arena_propose', arenaId: 'pit' })).toBeNull();
    expect(inbox('Bo', 'arena_team_invite')).toHaveLength(1);
    pm().masterReset();
    expect(view('Bo').proposals).toEqual([]);
    expect(inbox('Bo', 'arena_team_invite')).toEqual([]);
  });

  it('forget teams and ratings with a master reset', async () => {
    signUp('Ada', 'Bo');
    pm().arenas.clear();
    expect(view('Ada')).toMatchObject({ teams: 0, proposals: [] });
  });
});

describe('a season with an arena ladder', () => {
  it('starts the ratings again, pays every player of the best team once, and starts them again', async () => {
    for (const pair of PAIRS) signUp(...pair);
    const { teams } = pm().arenas.parts.book.state;
    Object.assign(teams[0], { rating: 1400, wins: 12, opponents: ['1', '2', '3', '4', '5'] });
    seasonList = [SEASON];
    await pm().tickSeasons();
    expect(teams.map(({ rating, wins }) => [rating, wins])).toEqual([[1000, 0], [1000, 0]]);

    Object.assign(teams[0], { rating: 1200, wins: 12, opponents: ['1', '2', '3', '4', '5'] });
    vi.setSystemTime(QUARTER_END);
    await pm().tickArenas();
    expect(teams[0].wins).toBe(12);
    await pm().tickSeasons();
    await pm().tickSeasons();
    for (const name of PAIRS[0]) {
      expect(session(name).getState([]).cosmetics?.owned?.map(c => c.id)).toEqual(['champion']);
      expect(inbox(name, 'season_ended')).toMatchObject([{ body: 'Your team came #1 on Teams. You won: the Champion.' }]);
    }
    expect(inbox('Cy', 'season_ended')).toEqual([]);
    expect(teams[0]).toMatchObject({ rating: 1000, wins: 0, status: 'active' });
  });
});
