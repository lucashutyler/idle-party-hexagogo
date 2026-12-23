import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INN_NOTICE_MS, MAX_INN_BOARD_ROWS } from '@idle-party-rpg/shared';
import type { HiredHenchman, InnAim, InnBoardRow } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { innBoard } from '../src/game/social/InnBoard.js';
import type { InnParty, InnWorld } from '../src/game/social/InnBoard.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { setupRouteWorld } from './partyRouteFixture.js';
import type { RoomKey, RouteWorld } from './partyRouteFixture.js';

const NOT_THERE = 'You have to be at an inn to use the board.';
const LEVEL: InnAim[] = ['level'];

async function innWorld(names: string[], inns: RoomKey[] = ['home', 'summit']): Promise<RouteWorld> {
  const w = await setupRouteWorld(names);
  setInns(w, inns);
  return w;
}

let epoch = 0;
function setInns(w: RouteWorld, inns: RoomKey[]): void {
  for (const tile of w.content.getWorld().tiles) {
    if (inns.some(key => tile.id === `room-${key}`)) tile.inn = { open: true };
    else delete tile.inn;
  }
  (w.content as { contentEpoch: number }).contentEpoch = ++epoch;
}

function read(w: RouteWorld, name: string): InnBoardRow[] {
  const reply = w.pm.buildInnBoard(name);
  if (typeof reply === 'string') throw new Error(reply);
  return reply.notices;
}
const namesOn = (w: RouteWorld, name: string) => read(w, name).map(row => row.username);
const noticeOf = (w: RouteWorld, name: string) => w.sessions[name].getState([]).innNotice;
const everyone = { everyone: true };

function join(w: RouteWorld, owner: string, name: string): void {
  expect(w.pm.inviteToParty(owner, name)).toBeNull();
  if (w.partyOf(name) !== w.partyOf(owner)) expect(w.pm.acceptPartyInvite(name, w.partyOf(owner))).toBeNull();
  expect(w.partyOf(name)).toBe(w.partyOf(owner));
}

describe('the notice board', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is one board for every inn, and only for those at one', async () => {
    const w = await innWorld(['ada', 'bo', 'cy']);
    w.placeParty('bo', 'summit');
    w.placeParty('cy', 'camp');
    expect(w.pm.postInnNotice('ada', ['level', 'quests'])).toBeNull();
    expect(read(w, 'bo')).toEqual([{ username: 'ada', className: 'Knight', level: 1, aims: ['level', 'quests'], expiresAt: Date.now() + INN_NOTICE_MS }]);
    expect(read(w, 'ada')).toEqual([]);
    expect(w.pm.buildInnBoard('cy')).toBe(NOT_THERE);
    expect(w.pm.postInnNotice('cy', LEVEL)).toBe(NOT_THERE);
    expect(noticeOf(w, 'ada')).toMatchObject({ aims: ['level', 'quests'] });
  });

  it.each([
    [['level', 'quests', 'newcomers'], true], [[], false], [['level', 'level'], false], [['gold'], false], [['level', 'quests', 'dungeons', 'crafting'], false], ['level', false],
  ])('takes a post with the aims %j: %s', (aims, ok) => {
    expect(clientMessageProblem({ type: 'post_inn_notice', aims }) === null).toBe(ok);
  });

  it('never says where the poster is', async () => {
    const w = await innWorld(['ada', 'bo']);
    w.pm.postInnNotice('ada', LEVEL);
    w.placeParty('ada', 'camp');
    expect(JSON.stringify(read(w, 'bo'))).not.toMatch(/camp|room|vale/i);
  });

  it('takes a notice down from anywhere, and after 3 days', async () => {
    const w = await innWorld(['ada', 'bo']);
    w.pm.postInnNotice('ada', LEVEL);
    w.placeParty('ada', 'camp');
    w.pm.removeInnNotice('ada');
    expect(namesOn(w, 'bo')).toEqual([]);
    expect(noticeOf(w, 'ada')).toBeUndefined();

    w.pm.postInnNotice('bo', LEVEL);
    w.placeParty('ada', 'home');
    vi.setSystemTime(Date.now() + INN_NOTICE_MS - 1);
    expect(namesOn(w, 'ada')).toEqual(['bo']);
    vi.setSystemTime(Date.now() + 1);
    expect(namesOn(w, 'ada')).toEqual([]);
    expect(noticeOf(w, 'bo')).toBeUndefined();
  });

  it('shows a party once, by its newest notice, and only owners and leaders post for it', async () => {
    const w = await innWorld(['ada', 'bo', 'cy', 'dee']);
    join(w, 'ada', 'bo');
    expect(w.pm.postInnNotice('bo', LEVEL)).toMatch(/owner or leaders/);
    w.pm.parties.promoteLeader('ada', 'bo', name => w.partyOf(name));
    w.pm.postInnNotice('ada', LEVEL);
    vi.setSystemTime(Date.now() + 1000);
    expect(w.pm.postInnNotice('bo', ['crafting'])).toBeNull();
    expect(read(w, 'cy')).toMatchObject([{ username: 'bo', aims: ['crafting'], party: { size: 2, seats: 3, members: [{ className: 'Knight', level: 1 }, { className: 'Knight', level: 1 }] } }]);
    expect(namesOn(w, 'ada')).toEqual([]);
    w.sessions.bo.blockUser('cy', 'all');
    expect(namesOn(w, 'cy')).toEqual(['ada']);
  });

  it('hides a full party and a plain member, and shows them again', async () => {
    const w = await innWorld(['ada', 'bo', 'cy']);
    w.pm.postInnNotice('ada', LEVEL);
    join(w, 'ada', 'bo');
    const party = w.pm.parties.getParty(w.partyOf('ada'))!;
    party.henchmen = [1, 2, 3].map(i => ({ instanceId: `h${i}`, gridPosition: i })) as unknown as HiredHenchman[];
    expect(namesOn(w, 'cy')).toEqual([]);
    party.henchmen.pop();
    expect(read(w, 'cy')).toMatchObject([{ username: 'ada', party: { size: 2, seats: 1 } }]);

    expect(w.pm.transferPartyOwnership('ada', 'bo')).toBe(true);
    party.members.find(m => m.username === 'ada')!.role = 'member';
    expect(namesOn(w, 'cy')).toEqual([]);
    expect(noticeOf(w, 'ada')).toBeDefined();
    w.pm.leaveParty('ada');
    expect(read(w, 'cy')).toMatchObject([{ username: 'ada' }]);
    expect(read(w, 'cy')[0].party).toBeUndefined();
  });

  it('leaves out a block in either direction, without a word', async () => {
    const w = await innWorld(['ada', 'bo', 'cy']);
    w.pm.postInnNotice('ada', LEVEL);
    w.sessions.ada.blockUser('bo', 'all');
    w.sessions.cy.blockUser('ada', 'all');
    for (const name of ['bo', 'cy']) expect(w.pm.buildInnBoard(name)).toEqual({ type: 'inn_board', notices: [], more: 0 });
  });

  it('brings an offline poster along when they take any invite, and clears the notice', async () => {
    const w = await innWorld(['ada', 'bo']);
    w.pm.postInnNotice('ada', LEVEL);
    w.pm.setPartyAutoAccept('ada', { invites: everyone, requests: {} });
    w.pm['playerConnections'].delete('ada');
    expect(read(w, 'bo')).toMatchObject([{ username: 'ada', atOnce: true }]);
    w.placeParty('ada', 'camp');
    expect(w.pm.inviteToParty('bo', 'ada')).toBeNull();
    for (let i = 0; i < 600 && w.partyOf('ada') !== w.partyOf('bo'); i++) {
      await vi.advanceTimersByTimeAsync(1000);
      w.pm.tickPartyTrips();
    }
    expect(w.partyOf('ada')).toBe(w.partyOf('bo'));
    expect(noticeOf(w, 'ada')).toBeUndefined();
  });

  it('marks a party that says yes to anyone', async () => {
    const w = await innWorld(['ada', 'bo', 'cy']);
    join(w, 'ada', 'bo');
    w.pm.postInnNotice('ada', LEVEL);
    expect(read(w, 'cy')[0].atOnce).toBeUndefined();
    w.pm.setPartyAutoAccept('ada', { invites: {}, requests: everyone });
    expect(read(w, 'cy')[0].atOnce).toBe(true);
  });

  it('promises no yes at once when a block stands between the reader and the only one who gives it', async () => {
    const w = await innWorld(['ada', 'bo', 'cy', 'dee']);
    join(w, 'ada', 'bo');
    w.pm.parties.promoteLeader('ada', 'bo', name => w.partyOf(name));
    w.pm.postInnNotice('ada', LEVEL);
    w.pm.setPartyAutoAccept('bo', { invites: {}, requests: everyone });
    w.sessions.bo.blockUser('cy', 'all');
    expect(read(w, 'cy')).toMatchObject([{ username: 'ada' }]);
    expect(read(w, 'cy')[0].atOnce).toBeUndefined();
    expect(read(w, 'dee')[0].atOnce).toBe(true);
    expect(w.pm.requestPartyJoin('cy', 'ada')).toBeNull();
    expect(w.partyOf('cy')).not.toBe(w.partyOf('ada'));
    w.pm.setPartyAutoAccept('ada', { invites: {}, requests: everyone });
    expect(w.partyOf('cy')).toBe(w.partyOf('ada'));
  });

  it('keeps the notice when an inn goes, and shows nothing about it once none is left', async () => {
    const w = await innWorld(['ada', 'bo']);
    w.pm.postInnNotice('ada', LEVEL);
    setInns(w, ['summit']);
    expect(noticeOf(w, 'ada')).toBeDefined();
    expect(w.pm.buildInnBoard('bo')).toBe(NOT_THERE);
    setInns(w, []);
    expect(Object.keys(JSON.parse(JSON.stringify(w.sessions.ada.getState([]))))).not.toContain('innNotice');
    setInns(w, ['home']);
    expect(namesOn(w, 'bo')).toEqual(['ada']);
  });

  it('comes back with everyone after a restart, and not for a suspended player', async () => {
    const w = await innWorld(['ada', 'bo', 'cy']);
    w.pm.postInnNotice('ada', LEVEL);
    w.pm.postInnNotice('bo', LEVEL);
    const saves = ['ada', 'bo', 'cy'].map(name => JSON.parse(JSON.stringify(w.pm.saveDataFor(w.sessions[name]))));
    const boardAfter = (kept: unknown[]) => {
      const pm = w.restart();
      pm.restoreFromSaveData(kept as never);
      const reply = pm.buildInnBoard('cy');
      return typeof reply === 'string' ? reply : reply.notices.map(row => row.username).sort();
    };
    expect(boardAfter(saves)).toEqual(['ada', 'bo']);
    expect(boardAfter(saves.filter(save => save.username !== 'ada'))).toEqual(['bo']);
  });

  it('survives a restart until it runs out, and a master reset clears it', async () => {
    const w = await innWorld(['ada']);
    expect(JSON.parse(JSON.stringify(w.sessions.ada.toSaveData()))).not.toHaveProperty('innNotice');
    w.pm.postInnNotice('ada', LEVEL);
    const saved = JSON.parse(JSON.stringify(w.sessions.ada.toSaveData()));
    const back = () => PlayerSession.fromSaveData(saved, w.grids, w.content);
    expect(back().getInnNotice()).toEqual(noticeOf(w, 'ada'));
    vi.setSystemTime(Date.now() + INN_NOTICE_MS);
    expect(back().getInnNotice()).toBeUndefined();

    w.pm.postInnNotice('ada', LEVEL);
    w.sessions.ada.resetForMasterReset(w.sessions.ada.getStartingTile());
    expect(w.sessions.ada.getInnNotice()).toBeUndefined();
  });
});

describe('innBoard', () => {
  const at = (postedAt: number) => ({ aims: LEVEL, postedAt, expiresAt: postedAt + INN_NOTICE_MS });
  const lone = (over: Partial<InnWorld> & { levels: Record<string, number>; posted: Record<string, number> }): InnWorld => ({
    notices: () => Object.entries(over.posted).map(([name, when]) => [name, at(when)] as const),
    partyOf: (name): InnParty => ({ id: `p-${name}`, members: [name], seatsTaken: 0, inDungeon: false, isCommitted: false }),
    canInvite: () => true,
    player: name => ({ level: over.levels[name] ?? 10 }),
    isBlocked: () => false,
    takesAnyInvite: () => false,
    letsJoinAtOnce: () => false,
    ...over,
  });

  it('puts those who join at once first, then the closest level, then the newest', () => {
    const { notices } = innBoard(lone({
      levels: { me: 10, far: 40, near: 12, older: 9, newer: 11 },
      posted: { far: 5, near: 4, older: 1, newer: 2, eager: 0 },
      player: name => ({ level: ({ me: 10, far: 40, near: 12, older: 9, newer: 11, eager: 90 })[name] ?? 1 }),
      takesAnyInvite: name => name === 'eager',
    }), 'me');
    expect(notices.map(n => n.username)).toEqual(['eager', 'newer', 'older', 'near', 'far']);
  });

  it('hides a party in a dungeon', () => {
    const world = lone({ levels: {}, posted: { ada: 1 }, partyOf: name => ({ id: name === 'me' ? 'mine' : 'p', members: name === 'me' ? ['me'] : ['ada', 'bo'], seatsTaken: 0, inDungeon: true, isCommitted: false }) });
    expect(innBoard(world, 'me').notices).toEqual([]);
  });

  it('hides someone alone who has a dungeon group to answer or meet', () => {
    const world = lone({ levels: {}, posted: { ada: 1, bo: 2 }, partyOf: name => ({ id: `p-${name}`, members: [name], seatsTaken: 0, inDungeon: false, isCommitted: name === 'ada' }) });
    expect(innBoard(world, 'me').notices.map(n => n.username)).toEqual(['bo']);
  });

  it('stops at a full board and counts the rest', () => {
    const posted = Object.fromEntries(Array.from({ length: MAX_INN_BOARD_ROWS + 3 }, (_, i) => [`p${i}`, i]));
    const { notices, more } = innBoard(lone({ levels: {}, posted }), 'me');
    expect([notices.length, more]).toEqual([MAX_INN_BOARD_ROWS, 3]);
  });
});
