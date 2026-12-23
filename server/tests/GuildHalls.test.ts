import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMBAT_SCROLL_REFUSAL_TEXT, COMBAT_STEP_MS, HexTile, MIN_GUILD_LEVEL, offsetToCube } from '@idle-party-rpg/shared';
import type { ItemDefinition, MonsterDefinition, ServerStateMessage, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { MONSTERS, START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';
import { ANOTHER_GUILD } from '../src/game/social/GuildLevels.js';
import { GUILD_LEADER_ONLY, NOT_IN_A_GUILD } from '../src/game/social/GuildSystem.js';
import { GUILD_LEVELS, perk } from './guildLevelsFixture.js';
import { MAIN_MAP, ROOM, setupRouteWorld, tileAt } from './partyRouteFixture.js';
import type { RouteWorld, RouteWorldOptions } from './partyRouteFixture.js';

const IN_HALL = 'Their party is in its guild hall.';
const MOVED = 'can no longer stay in the guild hall';
const NAMES = ['ann', 'abe', 'bea', 'ben', 'cal'];

function found(pm: PlayerManager, leader: string, name: string, ...members: string[]): string {
  const made = pm.guilds.createGuild(leader, name, MIN_GUILD_LEVEL);
  if (typeof made === 'string') throw new Error(made);
  pm.getSessionByUsername(leader)!.setGuildId(made.id);
  for (const member of members) {
    pm.inviteToGuild(leader, member);
    expect(pm.acceptGuildInvite(member, made.id)).toBeNull();
  }
  return made.id;
}

function party(w: RouteWorld, inviter: string, target: string): void {
  expect(w.pm.inviteToParty(inviter, target)).toBeNull();
  expect(w.pm.acceptPartyInvite(target, w.partyOf(inviter))).toBeNull();
  expect(w.partyOf(target)).toBe(w.partyOf(inviter));
}

function ally(w: RouteWorld): void {
  expect(w.pm.handleGuildAlliance('ann', { type: 'offer_guild_alliance', target: 'Birches' })).toBeNull();
  expect(w.pm.handleGuildAlliance('bea', { type: 'answer_guild_alliance', guildId: w.pm.guilds.getPlayerGuild('ann')!.info.id, accept: true })).toBeNull();
}

/** Two guilds of two (ann+abe, bea+ben) and cal, in none. The camp is a hall unless told otherwise. */
async function hallWorld(opts: RouteWorldOptions = {}) {
  const w = await setupRouteWorld(NAMES, { halls: ['camp'], ...opts });
  const ashes = found(w.pm, 'ann', 'Ashes', 'abe');
  const birches = found(w.pm, 'bea', 'Birches', 'ben');
  return { ...w, ashes, birches };
}

const gate = (w: RouteWorld, name: string, room: 'camp' | 'lane' = 'camp') => w.pm.partyBattles.checkPartyRoomEntry(w.partyOf(name), tileAt(w.grids, room));
const seenBy = (w: RouteWorld, name: string) => w.pm.getOtherPlayers(name).map(p => p.username).sort();
const leftHall = (w: RouteWorld, name: string) => w.pm.notifications.getInbox(name).filter(n => n.eventKey === 'guild_hall_left').length;

function expectMovedOut(w: RouteWorld, ...names: string[]): void {
  for (const name of names) {
    expect(w.roomOf(name)).toBe(ROOM.home);
    expect(w.logOf(name).join('\n')).toContain(MOVED);
    expect(leftHall(w, name)).toBe(1);
  }
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('who gets into a guild hall', () => {
  it('lets in a party of one guild, and nobody without one', async () => {
    const w = await hallWorld();
    expect(gate(w, 'cal')).toMatchObject({ kind: 'guild', reason: 'Only members of one guild can enter this room.' });
    w.sessions.cal.forceUnlockTileArea(tileAt(w.grids, 'camp'));
    expect(w.pm.handleMoveToRoom('cal', ROOM.camp, [])).toMatchObject({ success: false });
    expect(gate(w, 'ann')).toBeNull();
    party(w, 'ann', 'abe');
    expect(gate(w, 'ann')).toBeNull();
  });

  it('refuses a mixed party until their guilds are allied', async () => {
    const w = await hallWorld();
    party(w, 'ann', 'bea');
    expect(gate(w, 'ann')).toMatchObject({ kind: 'guild' });
    ally(w);
    expect(gate(w, 'ann')).toBeNull();
    party(w, 'ann', 'cal');
    expect(gate(w, 'ann')).toMatchObject({ kind: 'guild' });
  });

  it('asks for the guild level, on a hall and on any other room', async () => {
    const w = await hallWorld({ gates: { camp: { minGuildLevel: 3 }, lane: { minGuildLevel: 2 } } });
    Object.assign(w.content, { getGameRules: () => ({ guildLevels: GUILD_LEVELS }) });
    expect(gate(w, 'ann')).toMatchObject({ kind: 'guild', minGuildLevel: 3, reason: 'Your guild needs level 3 to enter this room.' });
    expect(gate(w, 'ann', 'lane')).toMatchObject({ kind: 'guild', minGuildLevel: 2 });
    w.pm.guilds.getGuild(w.ashes)!.level = { xp: 100 };
    expect(gate(w, 'ann', 'lane')).toBeNull();
    expect(gate(w, 'ann')).toMatchObject({ minGuildLevel: 3 });
    w.pm.guilds.getGuild(w.ashes)!.level = { xp: 300 };
    expect(gate(w, 'ann')).toBeNull();
    expect(gate(w, 'cal', 'lane')).toMatchObject({ kind: 'guild' });
  });

  it('does not route an outsider through a hall, and stops a route when the guild is lost on the way', async () => {
    const w = await hallWorld();
    for (const name of ['cal', 'ann']) w.sessions[name].forceUnlockTileArea(tileAt(w.grids, 'camp'));
    expect(w.pm.handleMoveToRoom('cal', ROOM.ridge, [])).toMatchObject({ success: false });
    expect(w.pm.handleMoveToRoom('ann', ROOM.ridge, [])).toMatchObject({ success: true });
    expect(w.pm.leaveGuild('ann')).toBeNull();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('ann'))).toBeNull();
    expect(w.roomOf('ann')).not.toBe(ROOM.camp);
  });
});

describe('two guilds in one hall', () => {
  async function bothInside() {
    const w = await hallWorld();
    for (const name of ['ann', 'abe', 'bea', 'ben']) w.placeParty(name, 'camp');
    return w;
  }

  it('see only their own', async () => {
    const w = await bothInside();
    expect(seenBy(w, 'ann')).toEqual(['abe']);
    expect(seenBy(w, 'bea')).toEqual(['ben']);
    expect(seenBy(w, 'cal')).toEqual([]);
  });

  it('are sent only their own', async () => {
    const w = await bothInside();
    const sent = (name: string) => {
      const connections = (w.pm as unknown as { playerConnections: Map<string, Set<{ send: ReturnType<typeof vi.fn> }>> }).playerConnections;
      return [...connections.get(name)!][0].send;
    };
    for (const name of ['ann', 'cal']) sent(name).mockClear();
    (w.pm as unknown as { rosters: { invalidate: () => void } }).rosters.invalidate();
    for (const name of ['ann', 'cal']) w.pm.sendStateToPlayer(name);
    const rosterOf = (name: string) => JSON.stringify(sent(name).mock.calls.map(([payload]) => JSON.parse(String(payload)).rosters.otherPlayers));
    expect(rosterOf('ann')).toContain('abe');
    expect(rosterOf('ann')).not.toMatch(/"(bea|ben|cal)"/);
    expect(rosterOf('cal')).not.toMatch(/"(ann|abe|bea|ben)"/);
  });

  it('hear and react to only their own', async () => {
    const w = await bothInside();
    expect(w.pm.sendPlayerChat('ann', 'tile', '', 'hello hall')).toBeNull();
    const heard = (name: string) => w.sessions[name].toSaveData().chatHistory?.some(m => m.text === 'hello hall') ?? false;
    expect(NAMES.filter(heard)).toEqual(['ann', 'abe']);
    const message = w.sessions.ann.toSaveData().chatHistory!.find(m => m.text === 'hello hall')!;
    const audience = (w.pm as unknown as { reactionAudience: (s: unknown, m: unknown) => string[] }).reactionAudience(w.sessions.abe, message);
    expect([...audience].sort()).toEqual(['abe', 'ann']);
  });

  it('do not count as being in the same room', async () => {
    const w = await bothInside();
    const [ann, abe, bea] = ['ann', 'abe', 'bea'].map(w.partyOf);
    expect(w.pm.partyBattles.isSameRoom(ann, abe)).toBe(true);
    expect(w.pm.partyBattles.isSameRoom(ann, bea)).toBe(false);
  });

  it('cannot join or travel to each other\'s party', async () => {
    const w = await bothInside();
    expect(w.pm.inviteToParty('ann', 'bea')).toBeNull();
    expect(w.pm.acceptPartyInvite('bea', w.partyOf('ann'))).toBe(IN_HALL);
    expect(w.partyOf('bea')).not.toBe(w.partyOf('ann'));
    expect(w.pm.revokePartyInvite('ann', 'bea')).toBeNull();
    party(w, 'ann', 'abe');
  });

  it('share one hall as one party once allied, and still not as two', async () => {
    const w = await bothInside();
    ally(w);
    expect(seenBy(w, 'ann')).toEqual(['abe']);
    party(w, 'ann', 'bea');
    expect(seenBy(w, 'bea')).toEqual(['abe', 'ann']);
    expect(seenBy(w, 'ben')).toEqual([]);
  });
});

describe('the look of a hall', () => {
  const LOOK = perk('moon', { name: 'Moonlit', effect: { kind: 'hall_style' } });
  const OTHER = perk('ember', { name: 'Embers', effect: { kind: 'hall_style' } });

  async function styledWorld() {
    const w = await hallWorld();
    const rules = { guildLevels: { ...GUILD_LEVELS, perks: [...GUILD_LEVELS.perks, LOOK, OTHER] } };
    Object.assign(w.content, { getGameRules: () => rules });
    Object.assign(w.pm.guilds.getGuild(w.ashes)!, { level: { xp: 1_000 }, perks: ['bank', 'moon'], achievements: ['a', 'b', 'c', 'd'].map(id => ({ id, at: 1 })) });
    const set = (name: string, perkId: string | null, guildId = w.ashes) => w.pm.setGuildHallStyle(name, guildId, perkId);
    const hallOf = (name: string) => (w.pm as unknown as { wholeStateOf: (s: unknown) => ServerStateMessage }).wholeStateOf(w.sessions[name]).guildHall;
    const styles = (name: string) => w.pm.getSocialState(name).guildHallStyles;
    return { ...w, rules, set, hallOf, styles };
  }

  it('is set by the leader alone, from what the guild bought', async () => {
    const w = await styledWorld();
    expect(w.styles('abe')).toEqual({ owned: [{ id: 'moon', name: 'Moonlit' }] });
    expect(w.styles('bea')).toEqual({ owned: [] });
    expect(w.styles('cal')).toBeUndefined();
    expect(w.set('abe', 'moon')).toBe(GUILD_LEADER_ONLY);
    expect(w.set('cal', 'moon')).toBe(NOT_IN_A_GUILD);
    expect(w.set('bea', 'moon')).toBe(ANOTHER_GUILD);
    for (const id of ['ember', 'bank', 'gone']) expect(w.set('ann', id)).toMatch(/doesn't have that look/);
    expect(w.set('ann', 'moon')).toBeNull();
    expect(w.set('ann', 'moon')).toBeNull();
    expect(w.styles('abe')!.chosen).toBe('moon');
    expect(w.set('ann', null)).toBeNull();
    expect(w.styles('abe')).not.toHaveProperty('chosen');
    expect(w.pm.guilds.getGuild(w.ashes)!.log!.filter(e => e.kind === 'hall_style').map(e => e.detail)).toEqual(['Moonlit', undefined]);
  });

  it('is told to everyone in that copy, an allied visitor included, and to nobody else', async () => {
    const w = await styledWorld();
    w.set('ann', 'moon');
    expect(w.hallOf('ann')).toBeUndefined();
    ally(w);
    party(w, 'ann', 'bea');
    w.placeParty('ann', 'camp');
    w.pm.tickPartyTrips();
    w.placeParty('ben', 'camp');
    const ashes = { guildId: w.ashes, name: 'Ashes', level: 4, style: { id: 'moon', name: 'Moonlit' }, achievements: ['d', 'c', 'b'] };
    expect(w.hallOf('ann')).toEqual(ashes);
    expect(w.hallOf('bea')).toEqual(ashes);
    expect(w.hallOf('ben')).toEqual({ guildId: w.birches, name: 'Birches', level: 1, achievements: [] });
    expect(w.hallOf('cal')).toBeUndefined();
    const sent = vi.spyOn(w.pm, 'sendStateToPlayer');
    w.set('ann', null);
    expect(sent.mock.calls.map(([name]) => name)).toContain('bea');
    expect(w.hallOf('bea')).not.toHaveProperty('style');
  });

  it('is kept while the content lacks it, and ignored', async () => {
    const w = await styledWorld();
    w.set('ann', 'moon');
    w.placeParty('ann', 'camp');
    const { perks } = w.rules.guildLevels;
    w.rules.guildLevels.perks = [OTHER];
    expect(w.hallOf('ann')).not.toHaveProperty('style');
    expect(w.styles('ann')).toEqual({ owned: [] });
    w.rules.guildLevels.perks = perks;
    expect(w.hallOf('ann')!.style!.id).toBe('moon');
    w.rules.guildLevels.perks = GUILD_LEVELS.perks;
    expect(w.styles('ann')).toBeUndefined();
  });
});

describe('going to a party in its hall', () => {
  it('is refused to an outsider before setting off', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.befriend('ann', 'cal');
    expect(w.pm.inviteToParty('ann', 'cal')).toBeNull();
    expect(w.pm.acceptPartyInvite('cal', w.partyOf('ann'))).toBe(IN_HALL);
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('cal'))).toBeNull();
    expect(w.pm.goToPlayer('cal', 'ann')).toEqual({ ok: false, refusal: IN_HALL });
  });

  it('ends a trip under way when the party walks into its hall, and keeps the invite', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'summit');
    w.placeParty('cal', 'ridge');
    w.placeParty('ann', 'bend');
    w.placeParty('cal', 'home');
    expect(w.pm.inviteToParty('ann', 'cal')).toBeNull();
    expect(w.pm.acceptPartyInvite('cal', w.partyOf('ann'))).toBeNull();
    w.placeParty('ann', 'camp');
    w.pm.tickPartyTrips();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('cal'))).toBeNull();
    expect(w.pm.parties.getPendingInvites('cal')).toHaveLength(1);
    expect(w.logOf('cal').join('\n')).toContain('ann\'s party is in its guild hall, so you stopped.');
  });
});

describe('losing the right to a hall', () => {
  it('moves out a player who leaves the guild, and leaves the others', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    expect(w.pm.leaveGuild('abe')).toBeNull();
    expectMovedOut(w, 'abe');
    expect(w.roomOf('ann')).toBe(ROOM.camp);
  });

  it('moves out the whole party of a member kicked from the guild', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    party(w, 'ann', 'abe');
    expect(w.pm.kickGuildMember('ann', 'abe')).toBeNull();
    expectMovedOut(w, 'ann', 'abe');
  });

  it('moves out the last member when the guild closes', async () => {
    const w = await hallWorld();
    expect(w.pm.leaveGuild('abe')).toBeNull();
    w.placeParty('ann', 'camp');
    expect(w.pm.leaveGuild('ann')).toBeNull();
    expect(w.pm.guilds.getGuild(w.ashes)).toBeUndefined();
    expectMovedOut(w, 'ann');
  });

  it('moves out a mixed party when the alliance ends', async () => {
    const w = await hallWorld();
    ally(w);
    party(w, 'ann', 'bea');
    w.placeParty('ann', 'camp');
    w.pm.tickPartyTrips();
    expect(w.roomOf('ann')).toBe(ROOM.camp);
    expect(w.pm.handleGuildAlliance('bea', { type: 'end_guild_alliance', allianceId: w.pm.guilds.getGuild(w.ashes)!.alliance!.id })).toBeNull();
    expectMovedOut(w, 'ann', 'bea');
  });

  it('counts by the new owner after a handover', async () => {
    const w = await hallWorld({ gates: { camp: { minGuildLevel: 2 } } });
    Object.assign(w.content, { getGameRules: () => ({ guildLevels: GUILD_LEVELS }) });
    w.pm.guilds.getGuild(w.ashes)!.level = { xp: 100 };
    ally(w);
    party(w, 'ann', 'bea');
    w.placeParty('ann', 'camp');
    w.pm.tickPartyTrips();
    expect(w.roomOf('ann')).toBe(ROOM.camp);
    expect(w.pm.transferPartyOwnership('ann', 'bea')).toBe(true);
    expectMovedOut(w, 'ann', 'bea');
  });

  it('takes the party to its owner\'s town only once every member has found it', async () => {
    const w = await hallWorld({ gates: { ridge: { minLevel: 50 } } });
    party(w, 'ann', 'abe');
    vi.spyOn(w.sessions.ann, 'getPortalRoomId').mockReturnValue(ROOM.summit);
    w.sessions.ann.forceUnlockTileArea(tileAt(w.grids, 'summit'));
    w.placeParty('ann', 'camp');
    expect(w.pm.kickGuildMember('ann', 'abe')).toBeNull();
    expectMovedOut(w, 'ann', 'abe');
    expect(w.sessions.abe.isTileIdUnlocked(ROOM.summit)).toBe(false);

    w.sessions.abe.forceUnlockTileArea(tileAt(w.grids, 'summit'));
    w.placeParty('ann', 'camp');
    w.pm.settleGuildHalls();
    expect(w.roomOf('abe')).toBe(ROOM.summit);
  });

  it('puts an ally who leaves the party in their own guild\'s copy', async () => {
    const w = await hallWorld();
    ally(w);
    party(w, 'ann', 'bea');
    w.placeParty('ann', 'camp');
    expect(w.pm.leaveParty('bea')).toBeNull();
    expect(w.roomOf('bea')).toBe(ROOM.camp);
    expect(seenBy(w, 'bea')).toEqual([]);
  });

  it('is settled at boot, for guilds that changed while the server was down', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    const saves = w.pm.getAllSaveData();
    const pm = w.restart();
    pm.restoreFromSaveData(saves);
    expect(pm.partyBattles.getTile(pm.getSessionByUsername('ann')!.getPartyId()!)?.id).toBe(ROOM.home);
    expect(pm.notifications.getInbox('ann').filter(n => n.eventKey === 'guild_hall_left')).toHaveLength(1);
  });

  it('follows a deploy that turns a room into a hall and back', async () => {
    const w = await hallWorld({ halls: [] });
    w.placeParty('ann', 'camp');
    w.placeParty('cal', 'camp');
    expect(seenBy(w, 'ann')).toContain('cal');
    const camp = w.content.getWorld().tiles.find(t => t.id === ROOM.camp)!;
    const deploy = (type: string) => {
      camp.type = type;
      w.grids.rebuild();
      w.pm.partyBattles.refreshAllPartyTiles(w.grids);
      return w.pm.relocateDisplacedParties(w.grids, w.content);
    };
    expect(deploy('hall')).toBe(1);
    expectMovedOut(w, 'cal');
    expect(w.roomOf('ann')).toBe(ROOM.camp);
    expect(w.pm.partyBattles.roomInstance(w.partyOf('ann'))).toBe(w.ashes);
    expect(deploy('plains')).toBe(0);
    expect(w.pm.partyBattles.roomInstance(w.partyOf('ann'))).toBe('');
  });

  it('keeps hires, as the hall is on the same map', async () => {
    const w = await hallWorld();
    const dismissed = vi.spyOn(w.sessions.ann, 'switchMapGrid');
    w.placeParty('ann', 'camp');
    expect(w.pm.leaveGuild('ann')).toBeNull();
    expect(w.pm.partyBattles.getMapId(w.partyOf('ann'))).toBe(MAIN_MAP);
    expect(dismissed).not.toHaveBeenCalled();
  });
});

const TONIC: ItemDefinition = { id: 'tonic', name: 'Tonic', rarity: 'common', potion: { healPct: 50 } } as unknown as ItemDefinition;
const HALL: TileTypeDefinition = { id: 'hall', name: 'Hall', icon: '', color: '#888888', traversable: true, guildHall: true };

/** The start room as a hall, with a rich and easy monster in it, and alice in a guild. */
async function trainingWorld() {
  const w = await forecastWorld({ defaultEncounter: 'gnats' });
  const rich: MonsterDefinition = { ...MONSTERS.gnat, xp: 500, goldMin: 90, goldMax: 90, drops: [{ itemId: 'tonic', chance: 1 }] };
  Object.assign(w.content, {
    getMonster: (id: string) => (id === 'gnat' ? rich : MONSTERS[id]),
    getAllMonsters: () => ({ ...MONSTERS, gnat: rich }),
    getItem: (id: string) => (id === 'tonic' ? TONIC : undefined),
    getAllItems: () => ({ tonic: TONIC }),
    itemTable: () => ({ tonic: TONIC }),
    getTileType: (id: string) => (id === 'hall' ? HALL : undefined),
    getAllTileTypes: () => ({ hall: HALL }),
  });
  w.contentState.contentEpoch++;
  found(w.pm, 'alice', 'Ashes');
  setRoom(w, 'hall');
  return w;
}

function setRoom(w: ForecastWorld, type: 'hall' | 'forest'): void {
  w.tiles.find(t => t.id === tileId(START.col, START.row))!.type = type;
  const room = new HexTile(offsetToCube(START), type, 'z', tileId(START.col, START.row), undefined, type === 'hall' ? HALL : undefined);
  w.grid.addTile(room);
  w.pm.partyBattles.relocateParty(w.partyId, room, w.pm.partyBattles.getMapId(w.partyId)!);
}

const holdings = (w: ForecastWorld) => {
  const save = w.session.toSaveData();
  const { combatLog: _log, unlockedKeys: _rooms, ...rest } = save as unknown as Record<string, unknown>;
  return JSON.parse(JSON.stringify(rest));
};

/** Fights until `times` wins are told, or gives up. */
function win(w: ForecastWorld, text: string, times = 3): void {
  w.entry().battleTimer.restartBattle();
  const told = () => w.journal().filter(line => line.includes(text)).length;
  const before = told();
  for (let i = 0; i < 2_000 && told() < before + times; i++) vi.advanceTimersByTime(COMBAT_STEP_MS);
  expect(told()).toBeGreaterThanOrEqual(before + times);
}

describe('fights in a hall', () => {
  it('pay nothing and count nothing', async () => {
    const w = await trainingWorld();
    const paid = vi.spyOn(w.session, 'handleVictory');
    const kills = vi.spyOn(w.pm as unknown as { creditKills: (...args: unknown[]) => void }, 'creditKills');
    const before = holdings(w);
    win(w, 'Training win');
    expect(paid).not.toHaveBeenCalled();
    expect(kills).not.toHaveBeenCalled();
    expect(holdings(w)).toEqual(before);
  });

  it('pay again in the same room once it is no hall', async () => {
    const w = await trainingWorld();
    setRoom(w, 'forest');
    const paid = vi.spyOn(w.session, 'handleVictory');
    w.entry().battleTimer.restartBattle();
    for (let i = 0; i < 500 && paid.mock.calls.length === 0; i++) vi.advanceTimersByTime(COMBAT_STEP_MS);
    expect(paid).toHaveBeenCalled();
    expect(w.session.getGold()).toBeGreaterThan(0);
  });

  it('leave potions in the bag', async () => {
    const w = await trainingWorld();
    const roster = w.pm.partyBattles as unknown as { buildPartyCombatants: (...args: unknown[]) => { potions?: unknown }[] };
    const build = roster.buildPartyCombatants.bind(roster);
    const belt = [{ itemId: 'tonic', count: 3 }];
    vi.spyOn(roster, 'buildPartyCombatants').mockImplementation((...args) => build(...args).map(p => ({ ...p, potions: belt })));
    w.entry().battleTimer.restartBattle();
    expect(w.entry().battleTimer.currentCombat!.players[0].potions ?? []).toEqual([]);
    setRoom(w, 'forest');
    w.entry().battleTimer.restartBattle();
    expect(w.entry().battleTimer.currentCombat!.players[0].potions).not.toEqual([]);
  });

  it('take no combat scroll', async () => {
    const w = await trainingWorld();
    const scroll = { id: 'haste', name: 'Haste', rarity: 'common', combatScroll: { kind: 'remove_dot' } } as ItemDefinition;
    Object.assign(w.content, { getItem: () => scroll, getAllItems: () => ({ haste: scroll }), itemTable: () => ({ haste: scroll }) });
    w.contentState.contentEpoch++;
    w.session.addToInventory('haste', 2);
    w.entry().battleTimer.restartBattle();
    const timer = w.entry().battleTimer;
    for (let i = 0; i < 1000 && !timer.isLive; i++) vi.advanceTimersByTime(5);
    const answer = w.pm.handleUseCombatScroll('alice', {
      type: 'use_combat_scroll', battleId: timer.battleId, itemId: 'haste', targetPos: timer.currentCombat!.players[0].gridPosition, skillId: undefined,
    });
    expect(answer).toMatchObject({ message: COMBAT_SCROLL_REFUSAL_TEXT.easy_fight });
    expect(w.session.getInventoryCount('haste')).toBe(2);
  });

  it('open no rooms outside the hall', async () => {
    const w = await trainingWorld();
    const before = w.session.toSaveData().unlockedKeys.length;
    win(w, 'Training win', 1);
    expect(w.session.toSaveData().unlockedKeys).toHaveLength(before);
    setRoom(w, 'forest');
    w.session.noteTrainingWin(w.tileAt(START.col, START.row));
    expect(w.session.toSaveData().unlockedKeys).toHaveLength(before);
  });

  it('pay no guildmate either', async () => {
    const w = await trainingWorld();
    const guild = w.pm.guilds.getPlayerGuild('alice')!;
    setRoom(w, 'forest');
    await joinAlice(w, 'bob', 'Mage');
    w.pm.inviteToGuild('alice', 'bob');
    expect(w.pm.acceptGuildInvite('bob', guild.info.id)).toBeNull();
    setRoom(w, 'hall');
    const bob = w.pm.getSessionByUsername('bob')!;
    const paid = vi.spyOn(bob, 'handleVictory');
    win(w, 'Training win', 1);
    expect(paid).not.toHaveBeenCalled();
    expect(bob.toSaveData().combatLog.map(l => l.text)).toContain('Training win');
  });
});
