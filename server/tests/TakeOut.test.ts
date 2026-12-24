import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWAY_MIN_MS } from '@idle-party-rpg/shared';
import type { DungeonDefinition, HomePlanDefinition } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { forecastWorld, joinAlice } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';
import { MarketWorld, START_GEMS, START_GOLD } from './marketFixture.js';
import { ROOM, setupRouteWorld } from './partyRouteFixture.js';
import type { RouteWorld } from './partyRouteFixture.js';
import { fakeWs } from './itemRulesFixture.js';

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function takenOut(pm: PlayerManager, name: string): PlayerSaveData {
  const result = pm.takeOut(name);
  if ('refusal' in result) throw new Error(result.refusal);
  return result.save;
}

describe('taking a player out of the game and bringing them back', () => {
  let w: MarketWorld;
  const flushed: string[] = [];

  beforeEach(async () => {
    w = new MarketWorld();
    flushed.length = 0;
    w.disk.playerStore.flush = async (name) => { flushed.push(name); };
    await w.start();
  });

  /** Everything two players own, whether in the game or not. */
  const owned = (save?: PlayerSaveData) => {
    const { gold, gems } = w.total();
    return { gold: gold + (save?.character?.gold ?? 0), gems: gems + (save?.character?.inventory?.gem ?? 0) };
  };

  it('keeps the bags whole through a trip out and in', async () => {
    const before = owned();
    const save = takenOut(w.pm, 'Ada');
    expect(w.pm.getSessionByUsername('Ada')).toBeUndefined();
    expect(owned(save)).toEqual(before);
    await w.pm.saveLeaver('Ada');
    const session = w.pm.bringIn(save);
    expect([session.getGold(), session.getInventoryCount('gem')]).toEqual([START_GOLD, START_GEMS]);
    expect(owned()).toEqual(before);
    expect(w.pm.parties.getParty(session.getPartyId()!)!.members.map(m => m.username)).toEqual(['Ada']);
  });

  it('gives back what lies in trades and on the market first', async () => {
    const before = owned();
    expect(w.pm.proposeTrade('Bo', 'Ada', [{ itemId: 'gem', quantity: 1 }], 50)).toBeNull();
    expect(w.pm.proposeTrade('Ada', 'Cy', [{ itemId: 'gem', quantity: 2 }], 100)).toBeNull();
    w.put('Ada', 3, 10);
    const save = takenOut(w.pm, 'Ada');
    expect(owned(save)).toEqual(before);
    expect(w.pm.trades.getAllTrades()).toEqual([]);
    expect(w.market.system.snapshot().state.listings).toEqual([]);
    expect(w.gold('Bo')).toBe(START_GOLD);
    expect(save.character).toMatchObject({ gold: START_GOLD });
    w.pm.bringIn(save);
    expect(owned()).toEqual(before);
  });

  it('is on disk once saveLeaver settles, and stays out after a restart that skips them', async () => {
    w.session('Ada').grantGold(5);
    takenOut(w.pm, 'Ada');
    await w.pm.saveLeaver('Ada');
    expect(w.disk.players.get('Ada')!.character!.gold).toBe(START_GOLD + 5);
    expect(flushed).toEqual(['Ada']);
    await w.save();
    expect(w.disk.players.get('Ada')!.character!.gold).toBe(START_GOLD + 5);
  });

  it('says so when the save fails, and writes it with the next pass', async () => {
    w.session('Ada').grantGold(5);
    takenOut(w.pm, 'Ada');
    w.disk.failAt = write => write === 'player Ada';
    await expect(w.pm.saveLeaver('Ada')).rejects.toThrow();
    expect(flushed).toEqual([]);
    w.disk.failAt = () => false;
    await w.save();
    expect(w.disk.players.get('Ada')!.character!.gold).toBe(START_GOLD + 5);
  });

  it('loses and doubles nothing when the power goes at any write', async () => {
    const writes = async (cutAt: number) => {
      w = new MarketWorld();
      w.disk.playerStore.flush = async () => {};
      await w.start();
      w.put('Ada', 3, 10);
      await w.save();
      w.disk.writes = [];
      w.disk.failAt = (_write, count) => count >= cutAt;
      const before = owned();
      takenOut(w.pm, 'Ada');
      const failed = await w.pm.saveLeaver('Ada').then(() => false, () => true);
      const count = w.disk.writes.length;
      w.disk.failAt = () => false;
      await w.boot();
      expect(owned(), `cut at write ${cutAt}`).toEqual(before);
      return { count, failed };
    };
    const { count, failed } = await writes(Infinity);
    expect([count > 1, failed]).toEqual([true, false]);
    for (let cutAt = 1; cutAt <= count; cutAt++) await writes(cutAt);
  });

  it.each<[string, (write: string) => boolean]>([
    ['works', () => false],
    ['skips them', write => write === 'journal' || write === 'mailboxes'],
  ])('never says they are out when a second tab signs in during a save that %s', async (_, failAt) => {
    w.session('Ada').grantGold(5);
    takenOut(w.pm, 'Ada');
    w.disk.failAt = failAt;
    const saving = w.pm.saveLeaver('Ada');
    await Promise.all([expect(saving).rejects.toThrow('not out of the game'), w.pm.login(fakeWs(), 'Ada')]);
    expect(w.gold('Ada')).toBe(START_GOLD + 5);
    expect(flushed).toEqual([]);
  });

  it('never says they are out when they come back during the flush, or were never out', async () => {
    const save = takenOut(w.pm, 'Ada');
    w.disk.playerStore.flush = async () => { w.pm.bringIn(save); };
    await expect(w.pm.saveLeaver('Ada')).rejects.toThrow('not out of the game');
    await expect(w.pm.saveLeaver('Bo')).rejects.toThrow('not out of the game');
  });

  it('never signs in with a save read before they last left', async () => {
    takenOut(w.pm, 'Ada');
    await w.pm.saveLeaver('Ada');
    const { load } = w.disk.playerStore;
    let finishRead = () => {};
    w.disk.playerStore.load = async (name) => {
      const save = await load(name);
      await new Promise<void>(resolve => { finishRead = resolve; });
      return save;
    };
    const slowTab = w.pm.login(fakeWs(), 'Ada');
    await vi.waitFor(() => expect(finishRead).not.toEqual(expect.any(Boolean)));
    w.disk.playerStore.load = load;
    await w.pm.login(fakeWs(), 'Ada');
    w.session('Ada').grantGold(5);
    takenOut(w.pm, 'Ada');
    await w.pm.saveLeaver('Ada');
    finishRead();
    await slowTab;
    expect(w.gold('Ada')).toBe(START_GOLD + 5);
  });

  it('keeps their name until they are back', () => {
    const { pm } = w;
    const save = takenOut(pm, 'Ada');
    for (const ws of pm['playerConnections'].get('Ada')!) pm.removeConnection(ws);
    expect(pm.renamePlayer('Ada', 'Eve')).toBe('refused');
    expect(pm.renamePlayer('Bo', 'Ada')).toBe('refused');
    pm.bringIn(save);
    expect(pm.renamePlayer('Ada', 'Eve')).toBe('moved');
  });

  it('refuses while someone has no class or is not there', async () => {
    expect(w.pm.takeOut('Nobody')).toEqual({ refusal: 'not_in_game' });
    w.accountNames.push('Dee');
    await w.pm.login(fakeWs(), 'Dee');
    expect(w.pm.takeOut('Dee')).toEqual({ refusal: 'no_character' });
    expect(w.pm.getSessionByUsername('Dee')).toBeDefined();
  });

  it('never makes a second live copy', () => {
    const save = w.session('Ada').toSaveData();
    expect(() => w.pm.bringIn(save)).toThrow('already in the game');
    const taken = takenOut(w.pm, 'Ada');
    expect(w.pm.takeOut('Ada')).toEqual({ refusal: 'not_in_game' });
    w.pm.bringIn(taken);
    expect(() => w.pm.bringIn(taken)).toThrow('already in the game');
  });

  it('keeps their connections, and their copy apart from the one handed out', async () => {
    const save = takenOut(w.pm, 'Ada');
    save.character!.gold = 0;
    await w.pm.saveLeaver('Ada');
    expect(w.disk.players.get('Ada')!.character!.gold).toBe(START_GOLD);
    const session = w.pm.bringIn(save);
    save.character!.inventory!.gem = 99;
    expect(session.getInventoryCount('gem')).toBe(START_GEMS);
    expect(w.pm.isOnline('Ada')).toBe(true);
  });

  it('keeps notices and mail that came meanwhile, and friends who left stay gone', () => {
    const { pm } = w;
    pm.friends.sendRequest('Ada', 'Bo');
    pm.friends.acceptRequest('Bo', 'Ada');
    for (const name of ['Ada', 'Bo']) w.session(name).setFriends(pm.friends.getFriends(name));
    pm.notifications.setInbox('Ada', [{ id: 'old', timestamp: 1 } as never]);
    const save = takenOut(pm, 'Ada');
    pm.notifications.setInbox('Ada', [{ id: 'old', timestamp: 1 } as never, { id: 'new', timestamp: 2 } as never]);
    pm.mailboxes.addContents('Ada', 'Bo', { gold: 7 } as never);
    pm.friends.removeFriend('Bo', 'Ada');
    w.session('Bo').setFriends(pm.friends.getFriends('Bo'));
    pm.bringIn(save);
    expect(pm.notifications.getInbox('Ada').map(({ id }) => id)).toEqual(['old', 'new']);
    expect(w.mail('Ada').map(({ gold }) => gold)).toEqual([7]);
    expect(pm.friends.getFriends('Ada')).toEqual([]);
  });

  describe('with a friend request to Bo', () => {
    let save: PlayerSaveData;
    const lists = () => ['Ada', 'Bo'].map(name => w.pm.friends.getFriends(name));
    beforeEach(() => {
      w.pm.friends.sendRequest('Ada', 'Bo');
      w.session('Ada').setOutgoingFriendRequests(w.pm.friends.getOutgoingRequests('Ada'));
      save = takenOut(w.pm, 'Ada');
      expect(save.outgoingFriendRequests).toHaveLength(1);
    });
    const comeBack = () => {
      const session = w.pm.bringIn(save);
      expect(session.getFriends()).toEqual(w.pm.friends.getFriends('Ada'));
      expect(session.getOutgoingFriendRequests()).toEqual(w.pm.friends.getOutgoingRequests('Ada'));
    };

    it('are friends when Bo said yes meanwhile', () => {
      w.pm.friends.acceptRequest('Bo', 'Ada');
      comeBack();
      expect(lists()).toEqual([['Bo'], ['Ada']]);
      expect(w.pm.friends.getIncomingRequests('Bo')).toEqual([]);
    });

    it('are not asking again when Bo said no', () => {
      w.pm.friends.declineRequest('Bo', 'Ada');
      comeBack();
      expect(lists()).toEqual([[], []]);
      expect(w.pm.friends.getIncomingRequests('Bo')).toEqual([]);
    });

    it('still ask when Bo said nothing', () => {
      comeBack();
      expect(w.pm.friends.getIncomingRequests('Bo')).toHaveLength(1);
    });
  });

  it('keeps their hires and auto run, which a sign-in after a suspension does not', async () => {
    Object.assign(w.content, { getHenchman: () => ({ id: 'grim', name: 'Grim', className: 'Knight', level: 1, maxHp: 10, baseDamage: 1, skillIds: [], emoji: 'x' }) });
    const hire = { instanceId: 'h1', henchmanId: 'grim', gridPosition: 0, mapId: 'overworld', name: 'Grim' };
    const partyOf = () => w.pm.parties.getParty(w.session('Ada').getPartyId()!)!;
    const save = takenOut(w.pm, 'Ada');
    w.pm.bringIn({ ...save, partyHenchmen: [hire] as never, partyAutoRun: true });
    expect([partyOf().henchmen?.map(h => h.instanceId), partyOf().autoRun]).toEqual([['h1'], true]);
    const again = takenOut(w.pm, 'Ada');
    expect([again.partyHenchmen?.map(h => h.instanceId), again.partyAutoRun]).toEqual([['h1'], true]);
    await w.pm.login(fakeWs(), 'Ada');
    expect([partyOf().henchmen ?? [], partyOf().autoRun]).toEqual([[], undefined]);
  });

  it('refuses while they work for someone else', () => {
    w.session('Ada')['craftQueue'].jobs.push({ recipeId: 'fit', commission: { id: 'c', owner: 'Bo' } });
    w.put('Ada', 3, 10);
    expect(w.pm.takeOut('Ada')).toEqual({ refusal: 'has_commission' });
    expect(w.market.system.snapshot().state.listings).toHaveLength(1);
  });

  it('moves someone whose room is gone to the start room', () => {
    const save = takenOut(w.pm, 'Ada');
    const session = w.pm.bringIn({ ...save, position: { col: 40, row: 40 }, target: { col: 41, row: 40 }, movementQueue: [{ col: 41, row: 40 }] });
    expect(w.pm.partyBattles.getPosition(session.getPartyId()!)).toEqual({ col: 0, row: 0 });
  });

  it('remembers the last visit that came home, and only a readable one', () => {
    const save = takenOut(w.pm, 'Ada');
    expect(w.pm.bringIn({ ...save, lastVisitId: 'visit' }).toSaveData().lastVisitId).toBe('visit');
    takenOut(w.pm, 'Ada');
    expect(w.pm.bringIn({ ...save, lastVisitId: 5 as never }).toSaveData().lastVisitId).toBeUndefined();
  });

  it('empties a mailbox for good, on disk too', async () => {
    const { pm } = w;
    pm.mailboxes.addContents('Ada', 'Bo', { itemId: 'gem', quantity: 2 });
    pm.mailboxes.addContents('Cy', 'Bo', { itemId: 'gem', quantity: 1 });
    const claimed = pm.mailboxes.addContents('Ada', 'Bo', { gold: 5 });
    await w.save();
    expect(w.disk.mailboxes.get('Ada')).toHaveLength(2);
    pm.mailboxes.removeEntry('Ada', claimed.id);
    pm.mailboxes.discard('Ada');
    expect(w.mail('Ada')).toEqual([]);
    await w.save();
    expect(w.disk.mailboxes.get('Ada') ?? []).toEqual([]);
    expect(w.mail('Cy')).toHaveLength(1);
    await w.boot();
    expect(w.mail('Ada')).toEqual([]);
  });

  it('suspends someone who is out like anyone else', async () => {
    takenOut(w.pm, 'Ada');
    await w.pm.banPlayer('Ada');
    await w.save();
    expect(w.disk.players.get('Ada')!.character!.gold).toBe(START_GOLD);
  });
});

describe('taking a player out of a party', () => {
  it('leaves the others together where they are', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    expect(w.pm.inviteToParty('alice', 'bob')).toBeNull();
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    w.placeParty('alice', 'camp');
    const party = w.partyOf('alice');
    const save = takenOut(w.pm, 'alice');
    expect(save.partyId ?? null).toBeNull();
    expect(save.position).toEqual(w.pm.partyBattles.getPosition(w.partyOf('bob')));
    expect(w.pm.parties.getParty(w.partyOf('bob'))!.members.map(m => m.username)).toEqual(['bob']);
    expect(w.partyOf('bob')).toBe(party);
    w.pm.bringIn(save);
    expect(w.roomOf('alice')).toBe(ROOM.camp);
    expect(w.partyOf('alice')).not.toBe(w.partyOf('bob'));
  });

  it('takes their invites back', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    expect(w.pm.inviteToParty('alice', 'bob')).toBeNull();
    takenOut(w.pm, 'alice');
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([]);
  });
});

describe('coming back to a room that changed meanwhile', () => {
  const changeCamp = (w: RouteWorld, change: object) => {
    Object.assign(w.content.getTileById(ROOM.camp)!, change);
    w.grids.rebuild();
    w.pm.partyBattles.refreshAllPartyTiles(w.grids);
    return w.pm.relocateDisplacedParties(w.grids, w.content);
  };
  const cases: [string, object, string][] = [
    ['blocked', { type: 'cliff' }, 'blocked now'],
    ['newly gated', { entryRequirements: { minLevel: 25 } }, 'Level 25'],
  ];

  it.each(cases)('starts in the start room when it is %s, as those who stayed', async (_, change, why) => {
    const w = await setupRouteWorld(['alice', 'bob']);
    for (const name of ['alice', 'bob']) w.placeParty(name, 'camp');
    const save = takenOut(w.pm, 'alice');
    expect(changeCamp(w, change)).toBe(1);
    w.pm.bringIn(save);
    expect([w.roomOf('alice'), w.roomOf('bob')]).toEqual([ROOM.home, ROOM.home]);
    expect(w.logOf('alice').some(line => line.includes(why))).toBe(true);
  });

  it('starts in the start room when no path leads there, and moves nobody else', async () => {
    const door = { from: 'home', to: 'isle' } as const;
    const w = await setupRouteWorld(['alice', 'bob'], { doors: [door] });
    for (const name of ['alice', 'bob']) w.placeParty(name, 'isle');
    const save = takenOut(w.pm, 'alice');
    delete w.content.getTileById(ROOM.home)!.transitions;
    w.grids.rebuild();
    w.pm.bringIn(save);
    expect([w.roomOf('alice'), w.roomOf('bob')]).toEqual([ROOM.home, ROOM.isle]);
  });
});

describe('what a player who is taken out was in the middle of', () => {
  it('looking for a dungeon group, or in one', async () => {
    const den: DungeonDefinition = { id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [] }], entryRequirements: { maxPartySize: 2 } };
    const w = await setupRouteWorld(['alice', 'bob'], { dungeon: { definition: den, entrance: 'camp' } });
    const look = (name: string) => {
      w.pm.getSessionByUsername(name)!['unlockSystem']['unlockedKeys'].add(ROOM.camp);
      for (const ws of w.pm['playerConnections'].get(name)!) w.pm.setPresence(ws, true);
      expect(w.pm.joinDungeonFinder(name, ['den'])).toBeNull();
    };
    const step = (name: string) => w.pm.dungeonFinder.viewFor(name)?.step;
    look('alice');
    expect(step('alice')).toBe('queued');
    w.pm.bringIn(takenOut(w.pm, 'alice'));
    expect(step('alice')).toBeUndefined();

    look('alice');
    look('bob');
    w.pm.tickPartyTrips();
    expect([step('alice'), step('bob')]).toEqual(['offer', 'offer']);
    takenOut(w.pm, 'alice');
    expect(step('alice')).toBeUndefined();
    expect(step('bob')).toBe('queued');
  });

  it('a visit to a home, and visits to their own unless they went to another world', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    const loft: HomePlanDefinition = { id: 'loft', name: 'The Loft', description: 'A floor.', kind: 'player', cols: 4, rows: 3, price: 0 };
    Object.assign(w.content, { contentEpoch: 1, getHomePlan: () => loft });
    w.content.getTileById(ROOM.home)!.homePlanIds = ['loft'];
    const { homes } = w.pm;
    const visits = () => Object.fromEntries([...homes['visits']].map(([visitor, { owner }]) => [visitor, owner]));
    for (const name of ['alice', 'bob']) {
      expect(homes.claim(name, 'loft', 0)).toBeNull();
      homes.setVisitors(name, 'everyone');
    }
    expect([homes.visit('alice', 'bob'), homes.visit('bob', 'alice')]).toEqual([null, null]);
    expect(visits()).toEqual({ alice: 'bob', bob: 'alice' });
    const save = takenOut(w.pm, 'alice');
    w.pm.away.set(save);
    homes.checkVisits();
    expect(visits()).toEqual({ bob: 'alice' });
    w.pm.away.release('alice');
    homes.checkVisits();
    expect(visits()).toEqual({});
  });

  it('a look around a guild hall', async () => {
    const w = await setupRouteWorld(['alice']);
    const { hallFloors } = w.pm;
    hallFloors['viewers'].set('alice', { guildId: 'g', sent: '' });
    takenOut(w.pm, 'alice');
    expect(hallFloors['viewers'].size).toBe(0);
  });
});

describe('taking a player out of a fight', () => {
  let w: ForecastWorld;
  const DEN: DungeonDefinition = { id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] }] };
  const combat = () => w.entry().battleTimer.currentCombat!;
  const drink = () => {
    w.session.addToInventory('tonic', 3);
    combat().players[0].potionsUsed = { tonic: 2 };
  };
  const winFight = () => { for (let i = 0; i < 1_000 && !combat().finished; i++) vi.advanceTimersByTime(20); };
  const progress = (save: PlayerSaveData) => save.character!.xp + 1_000 * save.character!.level;

  beforeEach(async () => {
    vi.useFakeTimers();
    w = await forecastWorld({ defaultEncounter: 'gnats', dungeon: { def: DEN, at: '1,1' } });
  });

  it('takes the potions they drank out of the bag', () => {
    drink();
    expect(takenOut(w.pm, 'alice').character!.inventory!.tonic).toBe(1);
  });

  it('pays a won fight that still shows', () => {
    winFight();
    const before = progress(w.session.toSaveData());
    expect(progress(takenOut(w.pm, 'alice'))).toBeGreaterThan(before);
  });

  it('does both for a suspension, before the first save', async () => {
    drink();
    winFight();
    const saved: PlayerSaveData[] = [];
    const store = { saveAll: async (all: PlayerSaveData[]) => { saved.push(...structuredClone(all)); } } as never;
    const before = progress(w.session.toSaveData());
    await w.pm.banPlayer('alice', store);
    const [first] = saved.filter(({ username }) => username === 'alice');
    expect(first.character!.inventory!.tonic).toBe(1);
    expect(progress(first)).toBeGreaterThan(before);
    expect(new Set(saved.filter(({ username }) => username === 'alice').map(progress)).size).toBe(1);
  });

  it('takes the potions drunk during a suspension\'s first save too, when that save fails', async () => {
    const saved: PlayerSaveData[] = [];
    let isFirst = true;
    const store = { saveAll: async (all: PlayerSaveData[]) => {
      if (!isFirst) return void saved.push(...structuredClone(all));
      isFirst = false;
      drink();
      throw new Error('disk full');
    } } as never;
    await w.pm.banPlayer('alice', store);
    expect(saved.filter(({ username }) => username === 'alice').map(save => save.character!.inventory!.tonic)).toEqual([1]);
  });

  it('closes the record of what happened while they were away', () => {
    w.pm.removeConnection(w.ws as never);
    expect(w.session.isAway()).toBe(true);
    vi.advanceTimersByTime(AWAY_MIN_MS + 60_000);
    const save = takenOut(w.pm, 'alice');
    expect(save.awayLedger ?? null).toBeNull();
    expect(save.pendingRecap?.battles).toBeGreaterThan(0);
  });

  it('refuses in a dungeon and leaves the run going', () => {
    w.pm.partyBattles.relocateParty(w.partyId, w.tileAt(1, 1), 'overworld');
    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den')).toMatchObject({ success: true });
    expect(w.pm.takeOut('alice')).toEqual({ refusal: 'in_dungeon' });
    expect(w.pm.partyBattles.isInDungeonRun(w.partyId)).toBe(true);
    expect(w.pm.getSessionByUsername('alice')).toBe(w.session);
  });

  it('leaves the others of the party fighting', async () => {
    await joinAlice(w, 'bob', 'Priest');
    takenOut(w.pm, 'alice');
    vi.advanceTimersByTime(10_000);
    const bobs = w.pm.getSessionByUsername('bob')!.getPartyId()!;
    expect(w.entry(bobs).battleTimer.currentCombat!.players.map(p => p.username)).toEqual(['bob']);
  });
});
