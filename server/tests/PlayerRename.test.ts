import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { HexTile, offsetToCube } from '@idle-party-rpg/shared';
import type { DungeonDefinition } from '@idle-party-rpg/shared';
import { AnalyticsService } from '../src/analytics/AnalyticsService.js';
import { JsonAnalyticsStore } from '../src/analytics/AnalyticsStore.js';
import { JsonFileStore } from '../src/game/JsonFileStore.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { FRIEND_REQUEST_LIMIT, RequestLimiter } from '../src/game/social/ChatRateLimiter.js';
import { BroadcastService } from '../src/staff/BroadcastService.js';
import type { BroadcastRecord } from '../src/staff/BroadcastService.js';
import { GiftCodeService } from '../src/staff/GiftCodeService.js';
import type { GiftCodeSet } from '../src/staff/GiftCodeService.js';
import { GiftService } from '../src/staff/GiftService.js';
import type { GiftBatch } from '../src/staff/GiftService.js';
import { StaffLog } from '../src/staff/StaffLogStore.js';
import { MessageIntake } from '../src/ws/MessageIntake.js';
import { liveNameOf, viewerCounts, viewerKey } from '../src/ws/liveNames.js';
import { START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';
import { BATTLE, NOON, WarWorld } from './guildWarFixture.js';
import { StaffWorld, memoryLog, memoryUses } from './staffFixture.js';

const DEN: DungeonDefinition = {
  id: 'den', name: 'Den',
  floors: [1, 2, 3].map(floorNumber => ({ floorNumber, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] })),
};

beforeEach(() => {
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('renaming a player in the game', () => {
  let w: ForecastWorld;
  const fighters = () => w.entry().battleTimer.currentCombat!.players.map(p => p.username).sort();
  const xp = (name: string) => w.pm.getSessionByUsername(name)!.toSaveData().character!.xp + 1_000 * w.pm.getSessionByUsername(name)!.getLevel();
  const start = async (over: Parameters<typeof forecastWorld>[0] = {}) => {
    w = await forecastWorld({ defaultEncounter: 'gnats', users: ['alice', 'bob', 'alicia', 'bobby'], ...over });
  };
  beforeEach(() => { vi.useFakeTimers(); });

  it('leaves them in their own fight, which goes on and pays them', async () => {
    await start();
    expect(w.pm.renamePlayer('alice', 'alicia')).toBe('moved');
    expect(fighters()).toEqual(['alicia']);
    const before = xp('alicia');
    vi.advanceTimersByTime(60_000);
    expect(fighters()).toEqual(['alicia']);
    expect(xp('alicia')).toBeGreaterThan(before);
    expect(w.session.username).toBe('alicia');
    expect(w.pm.getSessionByUsername('alice')).toBeUndefined();
  });

  it('pays a won fight that is still in its kill beat, once', async () => {
    await start();
    for (let i = 0; i < 1_000 && !w.entry().battleTimer.currentCombat!.finished; i++) vi.advanceTimersByTime(20);
    const before = xp('alice');
    w.pm.renamePlayer('alice', 'alicia');
    expect(xp('alicia')).toBeGreaterThan(before);
  });

  it('keeps the party whole when its owner and then a member change names', async () => {
    await start();
    await joinAlice(w, 'bob', 'Priest');
    const seats = () => w.pm.parties.getParty(w.partyId)!.members.map(m => [m.username, m.role, m.gridPosition]);
    const [[, ownerRole, ownerSeat], [, memberRole, memberSeat]] = seats();
    w.pm.renamePlayer('alice', 'alicia');
    w.pm.renamePlayer('bob', 'bobby');
    expect(seats()).toEqual([['alicia', ownerRole, ownerSeat], ['bobby', memberRole, memberSeat]]);
    expect(fighters()).toEqual(['alicia', 'bobby']);
    vi.advanceTimersByTime(60_000);
    expect(fighters()).toEqual(['alicia', 'bobby']);
    expect(w.pm.leaveParty('bobby')).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(fighters()).toEqual(['alicia']);
  });

  it('keeps the party walking where it was going', async () => {
    await start({ encounters: {} });
    for (const { id } of w.tiles) w.session['unlockSystem']['unlockedKeys'].add(id);
    expect(w.pm.partyBattles.handleMoveToRoom(w.partyId, tileId(3, 1)).success).toBe(true);
    w.pm.renamePlayer('alice', 'alicia');
    vi.advanceTimersByTime(10 * 60_000);
    expect(w.pm.partyBattles.getPosition(w.partyId)).toEqual({ col: 3, row: 1 });
  });

  it('still lets the party into a room with an entry requirement', async () => {
    await start({ encounters: {} });
    await joinAlice(w, 'bob', 'Priest');
    w.grid.addTile(new HexTile(offsetToCube({ col: 2, row: 1 }), 'forest', 'z', tileId(2, 1), undefined, undefined, { minLevel: 1 }));
    for (const name of ['alice', 'bob']) w.pm.getSessionByUsername(name)!['unlockSystem']['unlockedKeys'].add(tileId(2, 1));
    w.pm.renamePlayer('alice', 'alicia');
    w.pm.renamePlayer('bob', 'bobby');
    expect(w.pm.partyBattles.handleMoveToRoom(w.partyId, tileId(2, 1))).toEqual({ success: true });
    vi.advanceTimersByTime(10 * 60_000);
    expect(w.pm.partyBattles.getPosition(w.partyId)).toEqual({ col: 2, row: 1 });
  });

  it('goes on with a dungeon run on the same floor', async () => {
    await start({ dungeon: { def: DEN, at: `${START.col},${START.row}` } });
    await joinAlice(w, 'bob', 'Priest');
    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    const run = () => w.pm.partyBattles.getDungeonRunInfo(w.partyId);
    for (let i = 0; i < 3_000 && run()!.floor < 2; i++) vi.advanceTimersByTime(50);
    expect(run()!.floor).toBe(2);
    w.pm.renamePlayer('bob', 'bobby');
    expect(run()!.floor).toBe(2);
    for (let i = 0; i < 3_000 && run(); i++) vi.advanceTimersByTime(50);
    expect(w.pm.getSessionByUsername('bobby')!.hasDungeonCleared('den')).toBe(true);
    expect(w.pm.dungeonRecords.snapshot().flatMap(r => r.holders.map(h => h.username))).toContain('bobby');
  });

  it('answers an open connection under the new name', async () => {
    await start();
    const ws = w.ws as unknown as WebSocket;
    const heard: string[] = [];
    const intake = new MessageIntake(() => Date.now(), line => heard.push(line));
    const currentName = liveNameOf(ws, 'alice', w.pm);
    const connection = intake.connect(currentName);
    connection.receive('nonsense' as never);
    w.pm.followRenames(intake);
    w.pm.renamePlayer('alice', 'alicia');
    expect(currentName()).toBe('alicia');
    connection.receive('nonsense' as never);
    expect([intake.malformedCount('alicia'), intake.malformedCount('alice')]).toEqual([2, 0]);
    w.pm.removeConnection(ws);
    expect(currentName()).toBe('alicia');
    expect(w.pm.getSessionByUsername('alicia')).toBeDefined();
  });

  it('refuses a name that is in the game, and changes nothing', async () => {
    await start();
    await joinAlice(w, 'bob', 'Priest');
    vi.advanceTimersByTime(60_000);
    expect(w.pm.renamePlayer('alice', 'bob')).toBe('refused');
    expect(w.pm.renamePlayer('alice', 'alice')).toBe('refused');
    expect(fighters()).toEqual(['alice', 'bob']);
  });
});

describe('a rename and what is saved', () => {
  let w: WarWorld;
  const players = () => [...w.disk.players.keys()].sort();
  const befriend = () => {
    w.pm.friends.befriend('Ada', 'Gil');
    for (const name of ['Ada', 'Gil']) w.session(name).setFriends(w.pm.friends.getFriends(name));
  };
  const rename = (from: string, to: string) => {
    w.accountNames = w.accountNames.map(name => (name === from ? to : name));
    return w.pm.renamePlayer(from, to);
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOON);
    w = new WarWorld();
    await w.start();
    befriend();
    await w.save();
  });

  it('gives one player after a restart, with friends and guild', async () => {
    expect(rename('Ada', 'Zelda')).toBe('moved');
    await w.save();
    await w.boot();
    expect(players()).toEqual(['Bo', 'Cy', 'Dee', 'Eve', 'Fay', 'Gil', 'Zelda']);
    expect(w.pm.friends.areMutualFriends('Zelda', 'Gil')).toBe(true);
    expect(w.pm.friends.getFriends('Gil')).toEqual(['Zelda']);
    expect(w.guild(w.lanterns).info.leaderUsername).toBe('Zelda');
    expect(w.pm.guilds.getPlayerGuild('Zelda')?.info.id).toBe(w.lanterns);
    expect(w.pm.guilds.getPlayerGuild('Ada')).toBeFalsy();
  });

  it('gives one player after a crash at any write', async () => {
    for (let failAt = 1; failAt < 40; failAt++) {
      w = new WarWorld();
      await w.start();
      befriend();
      await w.save();
      w.disk.writes = [];
      let failed = false;
      w.disk.failAt = (_name, count) => (failed ||= count === failAt);
      rename('Ada', 'Zelda');
      await w.save().catch(() => {});
      if (!failed) {
        expect(failAt).toBeGreaterThan(3);
        return;
      }
      w.disk.failAt = () => false;
      const wasSaved = w.disk.journal !== undefined || w.disk.players.has('Zelda');
      const name = wasSaved ? 'Zelda' : 'Ada';
      w.accountNames = w.accountNames.map(held => (held === 'Zelda' ? name : held));
      await w.boot();
      expect([failAt, ...players().filter(p => p === 'Ada' || p === 'Zelda')]).toEqual([failAt, name]);
      expect(w.pm.friends.getFriends('Gil')).toEqual([name]);
      expect(w.guild(w.lanterns).info.leaderUsername).toBe(name);
    }
    throw new Error('never got through');
  });

  it('says whether a player without a session moved', async () => {
    w.pm.mailboxes.mergeEntries('Gone', [{ id: 'm1', fromUsername: 'Bo', gold: 3, sentAt: NOON } as never]);
    expect(w.pm.renamePlayer('Gone', 'Bo')).toBe('refused');
    expect(w.mail('Gone')).toHaveLength(1);
    expect(w.pm.renamePlayer('Gone', 'Left')).toBe('moved_without_session');
    expect([w.mail('Gone').length, w.mail('Left').length]).toEqual([0, 1]);
  });

  const signIn = (name: string) => {
    if (!w.accountNames.includes(name)) w.accountNames.push(name);
    return w.pm.login({ readyState: 1, send: () => {}, on: () => {}, close: () => {} } as unknown as WebSocket, name);
  };
  const enrichAda = async () => {
    w.session('Ada').grantGold(5_000);
    await w.save();
  };
  const goldOnDisk = () => ['Ada', 'Zelda'].map(name => w.disk.players.get(name)?.character?.gold ?? null);

  it('gives whoever signs in under the old name a new character, not the renamed one', async () => {
    await enrichAda();
    expect(goldOnDisk()).toEqual([5_000, null]);
    rename('Ada', 'Zelda');
    const newcomer = await signIn('Ada');
    expect([newcomer.hasCharacter(), newcomer.getGold()]).toEqual([false, 0]);
    await w.save();
    await w.save();
    expect(goldOnDisk().map(gold => gold ?? 0)).toEqual([0, 5_000]);
  });

  it('does so for as long as saves fail', async () => {
    await enrichAda();
    w.disk.failAt = name => name.startsWith('player ');
    rename('Ada', 'Zelda');
    for (let i = 0; i < 2; i++) await w.save().catch(() => {});
    expect(goldOnDisk()).toEqual([5_000, null]);
    expect(await w.pm.readSaveData('Ada')).toBeNull();
    await w.pm.turnOffEmail('Ada', 'all');
    expect(w.disk.players.get('Ada')!.notificationPreferences?.channelDisabled.email).toBeFalsy();
    expect((await signIn('Ada')).getGold()).toBe(0);
    w.disk.failAt = () => false;
    await w.save();
    expect(goldOnDisk().map(gold => gold ?? 0)).toEqual([0, 5_000]);
  });

  it('leaves one of each after a crash at any write, once someone has the old name', async () => {
    for (let failAt = 1; failAt < 60; failAt++) {
      w = new WarWorld();
      await w.start();
      await enrichAda();
      w.disk.failAt = () => true;
      rename('Ada', 'Zelda');
      const newcomer = await signIn('Ada');
      newcomer.setClass('Mage');
      await w.save().catch(() => {});
      w.disk.writes = [];
      let failed = false;
      w.disk.failAt = (_name, count) => (failed ||= count === failAt);
      await w.save().catch(() => {});
      if (!failed) {
        expect(failAt).toBeGreaterThan(3);
        return;
      }
      w.disk.failAt = () => false;
      if (!w.disk.journal && !w.disk.players.has('Zelda')) {
        expect([failAt, ...goldOnDisk()]).toEqual([failAt, 5_000, null]);
        continue;
      }
      await w.boot();
      expect([failAt, w.session('Ada')?.getGold() ?? 0, w.session('Zelda').getGold()]).toEqual([failAt, 0, 5_000]);
    }
    throw new Error('never got through');
  });

  it('keeps the renamed player\'s only file while the two can\'t be saved together', async () => {
    await enrichAda();
    w.disk.failAt = name => name === 'journal' || name === 'mailboxes' || name === 'guilds';
    w.pm.mailboxes.mergeEntries('Bo', [{ id: 'm2', fromUsername: 'Cy', gold: 3, sentAt: NOON } as never]);
    rename('Ada', 'Zelda');
    await signIn('Ada');
    await w.save().catch(() => {});
    expect(goldOnDisk()).toEqual([5_000, null]);
  });

  it('finishes a save that was going on under the new name', async () => {
    const saving = w.save();
    rename('Ada', 'Zelda');
    await saving;
    await w.save();
    expect(players()).not.toContain('Ada');
    expect(w.disk.players.get('Zelda')!.friends).toEqual(['Gil']);
  });

  it('leaves the save of someone who took the old name alone', async () => {
    rename('Ada', 'Zelda');
    w.accountNames.push('Ada');
    await w.pm.login({ readyState: 1, send: () => {}, on: () => {}, close: () => {} } as unknown as WebSocket, 'Ada');
    await w.save();
    expect(players()).toEqual(expect.arrayContaining(['Ada', 'Zelda']));
  });

  it('keeps running harvest waits and lore pages, saved ones too', async () => {
    const harvest = { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'gem', chance: 1 }] };
    const lore = { gems: { id: 'gems', title: 'Gems', text: 'They shine.', triggers: [{ kind: 'item', itemId: 'gem' }] } };
    w.tiles[0].harvest = harvest;
    Object.assign(w['content'], { getAllLore: () => lore });
    w.contentChanged();
    w.pm.ensureParty('Ada');
    expect(w.session('Ada').handleHarvest()).toBeNull();
    const readyAt = w.session('Ada').getState([]).harvest!.readyAt;
    expect(readyAt).toBeGreaterThan(Date.now());
    rename('Ada', 'Zelda');
    await w.save();
    for (const restart of [false, true]) {
      if (restart) await w.boot();
      expect(w.session('Zelda').getState([]).harvest!.readyAt).toBe(readyAt);
      expect(w.session('Zelda').handleHarvest()).toMatchObject({ code: 'harvest_refused' });
      expect(w.session('Zelda').lorePage('gems')).toMatchObject({ title: 'Gems' });
    }
  });

  it('pays a guild battle in progress to the fighter\'s new name', async () => {
    w.setReward('keep', { gold: 100, to: 'defenders' });
    expect(w.assign('Ada', 'keep', 'Ada')).toBeNull();
    expect(w.assign('Dee', 'keep', 'Dee', 'Eve', 'Fay')).toBeNull();
    vi.setSystemTime(BATTLE);
    const fighting = w.war.tick();
    rename('Dee', 'Doris');
    await fighting;
    await w.save();
    expect(w.owner('keep')).toBe('Owls');
    expect(w.mail('Dee')).toEqual([]);
    expect(['Doris', 'Eve', 'Fay'].map(name => w.mail(name)[0].gold).reduce((sum, gold) => sum! + gold!, 0)).toBe(100);
  });
});

describe('save files', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'rename-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('survives a change of case only, whatever the disk makes of it', async () => {
    const store = new JsonFileStore(dir);
    const save = (username: string) => ({ username, battleCount: 1, combatLog: [], unlockedKeys: [], position: { col: 0, row: 0 }, target: null, movementQueue: [] }) as unknown as PlayerSaveData;
    const world = new StaffWorld();
    Object.assign(world, { playerStore: store });
    await world.boot();
    await world.join('anna');
    await world.pm.saveAll(store);
    world.accounts.Anna = { ...world.accounts.anna, username: 'Anna' };
    delete world.accounts.anna;
    expect(world.pm.renamePlayer('anna', 'Anna')).toBe('moved');
    await world.pm.saveAll(store);
    expect((await store.loadAll()).map(data => data.username)).toEqual(['Anna']);
    expect(await readdir(dir)).toHaveLength(1);
    await store.saveAll([save('Bert')]);
    expect(await store.isSameSave('Anna', 'Bert')).toBe(false);
  });

  it('counts a renamed player\'s saved visits as theirs', async () => {
    let now = Date.UTC(2026, 11, 1, 12);
    const start = async () => {
      const analytics = new AnalyticsService(new JsonAnalyticsStore(dir), {
        playerFacts: () => null, questFinishedAt: () => null, contentTutorialQuest: () => null, accounts: () => [], characters: () => [],
      }, () => now);
      await analytics.load();
      return analytics;
    };
    const visit = (analytics: AnalyticsService, id: string, username: string) => analytics.recordBatch(
      { visitId: id, device: 'phone', events: [{ kind: 'view', view: 'hero' }] }, { deviceToken: username, signedIn: true, username },
    );
    const totals = async (analytics: AnalyticsService) => (await analytics.report(7, false)).totals;

    const analytics = await start();
    visit(analytics, 'visit-0001', 'anna');
    now += 2 * 3_600_000;
    await analytics.tick();
    expect(analytics['finished']).toEqual([]);
    analytics.rename('anna', 'zoe');
    now += 3_600_000;
    visit(analytics, 'visit-0002', 'zoe');
    expect(await totals(analytics)).toMatchObject({ visitors: 1, visits: 2 });
    visit(analytics, 'visit-0003', 'anna');
    now += 2 * 3_600_000;
    await analytics.tick();
    expect(await totals(await start())).toMatchObject({ visitors: 2, visits: 3 });
  });
});

describe('a rename and staff work', () => {
  const BOSS = { email: 'boss@x.test', label: 'Boss' };
  let world: StaffWorld;
  const rename = () => {
    world.accounts.Zoe = { ...world.accounts.Anna, username: 'Zoe' };
    delete world.accounts.Anna;
    return world.pm.renamePlayer('Anna', 'Zoe');
  };
  const gold = (name: string) => world.pm.mailboxes.getMailbox(name).map(entry => entry.gold);

  beforeEach(async () => {
    world = new StaffWorld();
    await world.boot();
    await world.join('Anna');
    await world.join('Bert');
    await world.join('Cleo');
    await world.pm.saveAll(world.playerStore);
  });

  it('delivers a previewed gift, and one on its way, to the new name', async () => {
    const gifts = new GiftService({ playerManager: () => world.pm, contentStore: () => world.content, audiences: world.audiences, store: memoryLog<GiftBatch>() });
    world.pm.followRenames(gifts);
    const audience = { kind: 'players', usernames: ['Anna', 'Bert'] };
    const { previewId } = gifts.preview(BOSS, audience, { gold: 7 });
    const sending = gifts.send(BOSS, gifts.preview(BOSS, audience, { gold: 5 }).previewId, undefined as never);
    rename();
    await sending;
    expect(gold('Zoe')).toEqual([5]);
    await gifts.send(BOSS, previewId, undefined as never);
    expect(gold('Zoe')).toEqual([5, 7]);
    expect([gold('Anna'), gold('Bert')]).toEqual([[], [5, 7]]);
  });

  it('delivers a gift code used just before to the new name, and keeps it used', async () => {
    const uses = memoryUses();
    const codes = new GiftCodeService({
      playerManager: () => world.pm, contentStore: () => world.content, accountStore: world.accountStore, audiences: world.audiences, store: memoryLog<GiftCodeSet>(), useStore: uses,
    });
    world.pm.followRenames(codes);
    await codes.create(BOSS, { label: 'P', kind: 'shared', code: 'SUMMERPARTY', uses: 5, contents: { gold: 5 }, expiresAt: Date.now() + 1e8 });
    const redeeming = codes.redeem('Anna', 'SUMMERPARTY');
    rename();
    await redeeming;
    expect([gold('Zoe'), gold('Anna')]).toEqual([[5], []]);
    await expect(codes.redeem('Zoe', 'SUMMERPARTY')).rejects.toThrow('already used');
  });

  it('announces to the new name what is still on its way out', async () => {
    const broadcasts = new BroadcastService({ playerManager: () => world.pm, audiences: world.audiences, store: memoryLog<BroadcastRecord>() });
    world.pm.followRenames(broadcasts);
    const sending = broadcasts.send(BOSS, broadcasts.preview(BOSS, { audience: { kind: 'players', usernames: ['Anna'] }, text: 'Down at ten' }).previewId);
    rename();
    await sending;
    expect(world.pm.notifications.getInbox('Zoe').map(entry => entry.body)).toEqual(['Down at ten']);
    expect(world.pm.notifications.getInbox('Anna')).toEqual([]);
  });

  it('keeps an edit made while a staff log is being written', async () => {
    const store = memoryLog<{ id: string; name: string }>();
    const log = new StaffLog(store);
    await log.add({ id: '1', name: 'Anna' });
    const adding = log.add({ id: '2', name: 'Anna' });
    log.rewrite(entry => ({ ...entry, name: 'Zoe' }));
    await adding;
    expect(log.all().map(entry => entry.name)).toEqual(['Zoe', 'Zoe']);
    await vi.waitFor(() => expect(store.saved.map(entry => entry.name)).toEqual(['Zoe', 'Zoe']));
  });
});

it('keeps what counts against a limit', () => {
  const limits = new RequestLimiter(FRIEND_REQUEST_LIMIT);
  for (let i = 0; i < FRIEND_REQUEST_LIMIT.limit; i++) limits.take('Anna');
  limits.rename('Anna', 'Zoe');
  expect([limits.allows('Zoe'), limits.allows('Anna')]).toEqual([false, true]);
});

it('carries what a staff view counts to the viewer\'s new name', () => {
  const intake = new MessageIntake(() => Date.now(), () => {});
  intake.connect(viewerKey('Anna')).receive('nonsense' as never);
  viewerCounts(intake).rename('Anna', 'Zoe');
  expect([intake.malformedCount(viewerKey('Zoe')), intake.malformedCount(viewerKey('Anna'))]).toEqual([1, 0]);
});
