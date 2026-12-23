import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import {
  BOON_CHOICE_MS, MAX_GOLD, DEFAULT_MAP_ID, HexGrid, HexTile, KILL_BEAT_MS, MAX_STACK, offsetToCube,
} from '@idle-party-rpg/shared';
import type {
  ClassName, DungeonDefinition, DungeonRunInfo, DungeonRunState, EncounterDefinition, ItemDefinition, MonsterDefinition, RoguelikeBoon, RoguelikeRules, WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import type { ServerBattleTimer } from '../src/game/ServerBattleTimer.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import { fakeSkillContent, fakeWorldMeta, wrapGrids } from './testGrids.js';

const VAULT = 'vault';
const ENTRANCE = { col: 0, row: 0 };
const GATE: WorldTileDefinition = { id: 'gate', mapId: DEFAULT_MAP_ID, ...ENTRANCE, type: 'dungeon', zone: 'caves', name: 'Gate', dungeonId: VAULT };

const MONSTERS: Record<string, MonsterDefinition> = {
  rat: { id: 'rat', name: 'Rat', hp: 100, damage: 1, damageType: 'physical', xp: 5, goldMin: 30, goldMax: 30, drops: [{ itemId: 'gem', chance: 1 }] },
  gnat: { id: 'gnat', name: 'Gnat', hp: 10, damage: 1, damageType: 'physical', xp: 5, goldMin: 0, goldMax: 0 },
};
const ITEMS: Record<string, ItemDefinition> = {
  gem: { id: 'gem', name: 'Gem', rarity: 'common' },
  relic: { id: 'relic', name: 'Relic', rarity: 'common' },
};
const CAVES = { id: 'caves', displayName: 'Caves', encounterTable: [{ encounterId: 'gnats', weight: 1 }], levelRange: [1, 1] };
const pack = (id: string, monsterId: string): EncounterDefinition => ({ id, name: id, type: 'explicit', placements: [{ monsterId, gridPosition: 4 }] });

function boon(id: string, extra: Partial<RoguelikeBoon> = {}): RoguelikeBoon {
  return { id, name: id, icon: '*', weight: 1, target: { kind: 'party' }, bonuses: { percentHp: 25 }, ...extra };
}

function makeVault(extra: Partial<RoguelikeRules> = {}, over: Partial<DungeonDefinition> = {}): DungeonDefinition {
  return {
    id: VAULT, name: 'The Vault', floors: [], firstClearGold: 7,
    roguelike: {
      floorCount: 3,
      bands: [
        {
          fromFloor: 1, toFloor: 2, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'rats', weight: 1 }],
          twistChance: 1, twists: [{ name: 'Mist', weight: 1, effects: [{ target: { kind: 'monsters' }, hpPercent: 15 }] }],
        },
        { fromFloor: 3, toFloor: 3, gridShape: { cols: 2, rows: 4 }, encounterTable: [{ encounterId: 'rats', weight: 1 }], isBoss: true, rewards: [{ itemId: 'relic', chance: 1 }] },
      ],
      boons: [boon('hide', { maxPicks: 5 }), boon('might', { bonuses: { damagePercent: 10 }, maxPicks: 5 })],
      ...extra,
    },
    ...over,
  };
}

interface World {
  dungeon: DungeonDefinition | undefined;
  encounters: Record<string, EncounterDefinition>;
}

function fakeContent(world: World): ContentStore {
  return {
    getStartTile: () => ENTRANCE,
    getMonster: (id: string) => MONSTERS[id],
    getItem: (id: string) => ITEMS[id],
    getAllMonsters: () => MONSTERS,
    getAllItems: () => ITEMS,
    itemTable: () => ITEMS,
    getZone: () => CAVES,
    getAllZones: () => ({ caves: CAVES }),
    getAllEncounters: () => world.encounters,
    getEncounter: (id: string) => world.encounters[id],
    getTileById: (id: string) => (id === GATE.id ? GATE : undefined),
    getTileType: () => undefined,
    getAllShops: () => ({}),
    getShop: () => undefined,
    getWorld: () => ({ tiles: [GATE], startTile: ENTRANCE, ...fakeWorldMeta() }),
    getAllSets: () => ({}),
    getAllRecipes: () => ({}),
    getRecipe: () => undefined,
    getAllNpcs: () => ({}),
    getNpc: () => undefined,
    getAllQuests: () => ({}),
    getQuestCatalog: () => ({}),
    getQuestRevision: () => 0,
    getNpcQuestIds: () => [],
    getQuest: () => undefined,
    getDungeon: (id: string) => (id === VAULT ? world.dungeon : undefined),
    getAllDungeons: () => (world.dungeon ? { [VAULT]: world.dungeon } : {}),
    ...fakeSkillContent(),
  } as unknown as ContentStore;
}

interface Entry {
  battleTimer: ServerBattleTimer;
  dungeonRun?: DungeonRunState;
}

const fakeStore = () => ({
  save: vi.fn().mockResolvedValue(undefined), saveAll: vi.fn().mockResolvedValue(undefined), load: vi.fn().mockResolvedValue(null),
  loadAll: vi.fn().mockResolvedValue([]), delete: vi.fn().mockResolvedValue(undefined),
}) as unknown as GameStateStore;

const logOf = (player: PlayerSession): string[] => player.toSaveData().combatLog.map(line => line.text);

async function setup({ dungeon = makeVault(), users = [['alice', 'Knight']] as [string, ClassName][] } = {}) {
  const world: World = { dungeon, encounters: { rats: pack('rats', 'rat'), gnats: pack('gnats', 'gnat') } };
  const grid = new HexGrid();
  grid.addTile(new HexTile(offsetToCube(ENTRANCE), 'dungeon', 'caves', GATE.id));
  grid.addTile(new HexTile(offsetToCube({ col: 1, row: 0 }), 'forest', 'caves', 'other'));
  const names = users.map(([name]) => name);
  const accounts = {
    findByUsername: (username: string) => (names.includes(username) ? { username, email: `${username}@x.com` } : null),
    getAllUsernames: () => names,
    updateLastActive: vi.fn().mockResolvedValue(undefined),
  } as unknown as AccountStore;
  const newManager = () => new PlayerManager(wrapGrids(grid), fakeContent(world), new GuildStore(), accounts, fakeStore());
  const pm = newManager();
  const sockets = new Map<string, WebSocket>();
  const players: PlayerSession[] = [];
  for (const [name, className] of users) {
    const ws = { readyState: 1, send: vi.fn(), close: vi.fn(), on: vi.fn() } as unknown as WebSocket;
    sockets.set(name, ws);
    const session = await pm.login(ws, name);
    session.setClass(className);
    pm.ensureParty(name);
    players.push(session);
  }
  const partyId = players[0].getPartyId()!;
  const partyIdOf = (name: string) => pm.getSessionByUsername(name)?.getPartyId() ?? null;
  for (const name of names.slice(1)) {
    if (pm.parties.inviteToParty(names[0], name, partyIdOf, () => pm.invitePolicy(names[0], name)) !== true) throw new Error('invite failed');
    const refused = pm.acceptPartyInvite(name, partyId);
    if (refused) throw new Error(refused);
  }
  return { ...drive(pm, partyId), world, newManager, players, session: players[0], offline: (name: string) => pm.removeConnection(sockets.get(name)!) };
}

/** What a test does with one party of one manager. */
function drive(pm: PlayerManager, partyId: string) {
  const entry = () => (pm.partyBattles as unknown as { entries: Map<string, Entry> }).entries.get(partyId)!;
  const run = () => entry().dungeonRun?.roguelike;
  const info = (viewer = 'alice'): DungeonRunInfo['roguelike'] => pm.partyBattles.getDungeonRunInfo(partyId, viewer)?.roguelike;
  const enter = () => expect(pm.partyBattles.enterDungeon(partyId, VAULT)).toEqual({ success: true });
  const winFight = () => {
    for (const monster of entry().battleTimer.currentCombat!.monsters) monster.currentHp = 1;
    for (let i = 0; i < 600 && !entry().battleTimer.currentCombat!.finished; i++) vi.advanceTimersByTime(100);
    expect(entry().battleTimer.currentCombat!.result).toBe('victory');
    vi.advanceTimersByTime(KILL_BEAT_MS);
  };
  const wipe = () => {
    for (const player of entry().battleTimer.currentCombat!.players) player.currentHp = 0;
    for (let i = 0; i < 600 && !entry().battleTimer.currentCombat!.finished; i++) vi.advanceTimersByTime(100);
    expect(entry().battleTimer.currentCombat!.result).toBe('defeat');
    vi.advanceTimersByTime(KILL_BEAT_MS);
  };
  /** How long until the next fight starts, having checked that only one did. */
  const nextFightAfter = (limitMs = BOON_CHOICE_MS * 2) => {
    const before = entry().battleTimer.battleId;
    for (let ms = 0; ms <= limitMs; ms += 50) {
      if (entry().battleTimer.battleId !== before) {
        const started = entry().battleTimer.battleId;
        vi.advanceTimersByTime(100);
        expect(entry().battleTimer.battleId).toBe(started);
        return ms;
      }
      vi.advanceTimersByTime(50);
    }
    throw new Error('no fight started');
  };
  const vote = (name: string, boonId: string, offerId = run()!.offer!.id) => pm.handleVoteBoon(name, { type: 'vote_boon', offerId, boonId });
  return { pm, partyId, entry, run, info, enter, winFight, wipe, nextFightAfter, vote };
}

const DUO: [string, ClassName][] = [['alice', 'Knight'], ['bob', 'Priest']];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a roguelike run', () => {
  it('draws its floors at the door and fights them, twist and all', async () => {
    const w = await setup();
    w.enter();
    expect(w.run()!.floors.map(floor => [floor.encounterId, !!floor.isBoss, floor.twist?.name])).toEqual([['rats', false, 'Mist'], ['rats', false, 'Mist'], ['rats', true, undefined]]);
    expect(w.pm.partyBattles.getDungeonRunInfo(w.partyId, 'alice')).toMatchObject({ floor: 1, totalFloors: 3, isBossFloor: false, roguelike: { boons: [], twist: { name: 'Mist' }, pot: { gold: 0, itemCount: 0 } } });
    expect(w.entry().battleTimer.currentCombat!.monsters[0].maxHp).toBe(115);
  });

  it('pays XP at once and puts the rest in the pot, then pays it once at the end', async () => {
    const w = await setup();
    const gold = w.session.getGold();
    const xp = () => w.session.toSaveData().character!.xp;
    const startXp = xp();
    const together = vi.spyOn(w.pm as unknown as { saveTogether(...names: string[]): void }, 'saveTogether');
    w.enter();
    w.winFight();
    expect(xp()).toBeGreaterThan(startXp);
    expect(w.session.getGold()).toBe(gold);
    expect(w.session.getInventoryCount('gem')).toBe(0);
    const { pot } = w.info()!;
    expect(pot.gold).toBeGreaterThan(0);
    expect(pot.itemCount).toBe(1);
    const week = () => w.session.toSaveData().weekStats!.current;
    expect(week()).toMatchObject({ monsters: 1, items: 0 });

    for (let floor = 2; floor <= 3; floor++) {
      w.vote('alice', 'hide');
      w.nextFightAfter();
      if (floor === 2) w.winFight();
    }
    const potted = w.run()!.pot.alice.gold;
    together.mockClear();
    w.winFight();

    expect(w.run()).toBeUndefined();
    expect(w.session.getInventoryCount('gem')).toBe(3);
    expect(w.session.getInventoryCount('relic')).toBe(1);
    expect(week()).toMatchObject({ monsters: 3, items: 4 });
    const paid = w.session.getGold() - gold - 7;
    expect(paid).toBeGreaterThan(potted);
    expect(logOf(w.session)).toContain(`The pot from The Vault is yours: +${paid} Gold, Gem x3, Relic`);
    expect(together).toHaveBeenCalledWith('alice');
    const result = w.session.getState([]).dungeonResult!;
    expect(result).toMatchObject({ outcome: 'cleared', floorsCleared: 3, totalFloors: 3 });
    expect(result).not.toHaveProperty('lostPot');
    expect(w.session.toSaveData().codex?.drops?.rat).toEqual({ gem: 3 });
  });

  it('loses the pot on a wipe and says what was in it', async () => {
    const w = await setup();
    const gold = w.session.getGold();
    w.enter();
    w.winFight();
    const potted = w.info()!.pot.gold;
    w.vote('alice', 'hide');
    w.nextFightAfter();
    w.session.beginAway();
    w.wipe();
    expect(w.session.getAwayLedger()!.dungeons).toMatchObject([{ outcome: 'ejected', potLost: true }]);
    expect(w.run()).toBeUndefined();
    expect(w.session.getGold()).toBe(gold);
    expect(w.session.getInventoryCount('gem')).toBe(0);
    expect(logOf(w.session)).toContain(`The pot is lost: ${potted} Gold and 1 item.`);
    expect(w.session.getState([]).dungeonResult).toMatchObject({ outcome: 'ejected', lostPot: { gold: potted } });
    expect(w.session.toSaveData().codex?.drops ?? {}).not.toHaveProperty('rat');
  });

  it('loses the pot on leaving, during a choice too, and goes back to fighting in the room without the wait', async () => {
    const w = await setup();
    const gold = w.session.getGold();
    w.enter();
    w.winFight();
    expect(w.run()!.offer).toBeDefined();
    w.pm.partyBattles.leaveDungeon(w.partyId);
    expect(w.session.getGold()).toBe(gold);
    expect(w.nextFightAfter()).toBeLessThan(BOON_CHOICE_MS / 2);
    expect(w.entry().battleTimer.currentCombat!.monsters[0].id).toBe('gnat');
  });

  it('loses every pot when a member goes', async () => {
    const w = await setup({ users: DUO });
    const gold = w.players.map(player => player.getGold());
    w.enter();
    w.winFight();
    expect(w.info('bob')!.pot.gold).toBeGreaterThan(0);
    w.session.beginAway();
    expect(w.pm.leaveParty('bob')).toBeNull();
    expect(w.session.getAwayLedger()!.dungeons).toMatchObject([{ outcome: 'left', potLost: true }]);
    expect(w.run()).toBeUndefined();
    expect(w.players.map(player => player.getGold())).toEqual(gold);
  });

  it.each([
    ['the dungeon', (world: World) => { world.dungeon = undefined; }],
    ['a drawn encounter', (world: World) => { delete world.encounters.rats; }],
    ['the roguelike block', (world: World) => { world.dungeon = { ...world.dungeon!, floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] }], roguelike: undefined }; }],
  ])('pays the pot when %s is taken out of the game', async (_what, change) => {
    const w = await setup();
    const gold = w.session.getGold();
    w.enter();
    w.winFight();
    const potted = w.info()!.pot.gold;
    change(w.world);
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.entry().dungeonRun).toBeUndefined();
    expect(w.session.getGold()).toBe(gold + potted);
    expect(w.session.getInventoryCount('gem')).toBe(1);
  });

  it('keeps the floors it drew when their bands change', async () => {
    const w = await setup();
    w.enter();
    w.world.dungeon = makeVault({ floorCount: 1, bands: [{ fromFloor: 1, toFloor: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] }] });
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.pm.partyBattles.getDungeonRunInfo(w.partyId, 'alice')).toMatchObject({ floor: 1, totalFloors: 3 });
  });

  it('pays a floor by its drawn factors when its encounter goes in the kill beat', async () => {
    const dungeon = makeVault();
    Object.assign(dungeon.roguelike!.bands[0], { xpFactor: 0, coinFactor: 0 });
    const w = await setup({ dungeon });
    const xp = w.session.toSaveData().character!.xp;
    const gold = w.session.getGold();
    w.enter();
    for (const monster of w.entry().battleTimer.currentCombat!.monsters) monster.currentHp = 1;
    for (let i = 0; i < 600 && !w.entry().battleTimer.currentCombat!.finished; i++) vi.advanceTimersByTime(100);
    delete w.world.encounters.rats;
    vi.advanceTimersByTime(KILL_BEAT_MS);
    expect(w.session.toSaveData().character!.xp - xp, 'a monster is always worth 1 XP before the shares').toBe(2);
    expect(w.session.getGold() - gold + (w.info()?.pot.gold ?? 0)).toBe(0);
  });

  it('is no clear when a fixed dungeon turns into a roguelike in the kill beat', async () => {
    const floor = (floorNumber: number) => ({ floorNumber, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] });
    const w = await setup({ dungeon: { id: VAULT, name: 'The Vault', firstClearGold: 1000, floors: [1, 2, 3].map(floor) } });
    const gold = w.session.getGold();
    w.enter();
    for (const monster of w.entry().battleTimer.currentCombat!.monsters) monster.currentHp = 1;
    for (let i = 0; i < 600 && !w.entry().battleTimer.currentCombat!.finished; i++) vi.advanceTimersByTime(100);
    w.world.dungeon = makeVault({}, { firstClearGold: 1000 });
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.entry().dungeonRun).toBeUndefined();
    expect(w.session.hasDungeonCleared(VAULT)).toBe(false);
    expect(w.session.getGold()).toBe(gold);
    expect(logOf(w.session)).toContain('Your run in The Vault has ended because the world changed.');
  });

  it('sends gold past the most a purse holds to the mailbox', async () => {
    const w = await setup();
    const event = vi.fn();
    w.pm.outcomes = { event, item: vi.fn() } as never;
    w.session.outcomes = w.pm.outcomes;
    w.session.grantGold(MAX_GOLD - 10 - w.session.getGold(), 'gold_dungeons');
    w.enter();
    w.run()!.pot.alice = { gold: 25, items: {} };
    w.world.dungeon = undefined;
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.session.getGold()).toBe(MAX_GOLD);
    const [mail] = w.pm.mailboxes.getMailbox('alice');
    expect(mail).toMatchObject({ gold: 15, goldReason: 'gold_dungeons' });
    event.mockClear();
    expect(w.pm.denyGift('alice', mail.id, true)).toBeNull();
    expect(event).not.toHaveBeenCalled();

    w.pm.mailboxes.addContents('alice', 'The Vault', { gold: 15 }, { returned: true, goldReason: 'gold_dungeons' });
    w.session.deductGold(100, 'gold_shops');
    event.mockClear();
    expect(w.pm.acceptGift('alice', w.pm.mailboxes.getMailbox('alice')[0].id)).toBeNull();
    expect(event.mock.calls.map(([, name, count]) => [name, count])).toEqual([['gold_dungeons', 15]]);
  });

  it('sends what no longer fits a stack to the mailbox', async () => {
    const w = await setup();
    w.session.addToInventory('gem', MAX_STACK - 1);
    const item = vi.fn();
    w.session.outcomes = { event: vi.fn(), item } as never;
    const drops = vi.spyOn(w.session, 'noteDrops');
    w.enter();
    w.run()!.pot.alice = { gold: 0, items: { gem: 150 }, drops: { rat: { gem: 150 } } };
    w.world.dungeon = undefined;
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.session.getInventoryCount('gem')).toBe(MAX_STACK);
    const mail = w.pm.mailboxes.getMailbox('alice');
    expect(mail.map(({ itemId, quantity }) => [itemId, quantity])).toEqual([['gem', 99], ['gem', 50]]);
    const counted = () => item.mock.calls.filter(([, , outcome]) => outcome === 'reward').reduce((sum, [, , , count]) => sum + count, 0);
    expect(counted()).toBe(150);
    expect(drops.mock.calls).toEqual([['rat', 'gem', 150]]);
    w.session.removeFromInventory('gem', 99);
    expect(w.pm.acceptGift('alice', mail[0].id)).toBeNull();
    expect(w.session.getInventoryCount('gem')).toBe(MAX_STACK);
    expect(counted()).toBe(150);
  });

  it('counts and notes a pot of which nothing fits', async () => {
    const w = await setup();
    w.session.addToInventory('gem', MAX_STACK);
    const item = vi.fn();
    w.session.outcomes = { event: vi.fn(), item } as never;
    const drops = vi.spyOn(w.session, 'noteDrops');
    w.enter();
    w.run()!.pot.alice = { gold: 0, items: { gem: 50 }, drops: { rat: { gem: 50 } } };
    w.world.dungeon = undefined;
    w.pm.partyBattles.endOrphanedRuns();
    expect(w.pm.mailboxes.getMailbox('alice').map(({ itemId, quantity }) => [itemId, quantity])).toEqual([['gem', 50]]);
    expect(drops.mock.calls).toEqual([['rat', 'gem', 50]]);
    expect(item.mock.calls.filter(([, , outcome]) => outcome === 'reward').reduce((sum, [, , , count]) => sum + count, 0)).toBe(50);
  });
});

describe('a band whose encounters have gone', () => {
  const twoBands = (last: string[]) => {
    const dungeon = makeVault({}, { entryRequirements: { requiredItemId: 'relic', consumeRequiredItem: true } });
    dungeon.roguelike!.bands[1].encounterTable = last.map(encounterId => ({ encounterId, weight: 1 }));
    return dungeon;
  };

  it('keeps everyone out, and their entry items with them', async () => {
    const w = await setup({ dungeon: twoBands(['gone']) });
    w.session.addToInventory('relic', 1);
    const refusal = 'The Vault isn\'t ready yet. Try again later.';
    expect(w.pm.partyBattles.enterDungeon(w.partyId, VAULT)).toEqual({ success: false, error: refusal });
    expect(w.pm.partyBattles.dungeonRulesProblem(w.world.dungeon!, ['alice'])).toBe(refusal);
    expect(w.entry().dungeonRun).toBeUndefined();
    expect(w.session.getInventoryCount('relic')).toBe(1);
  });

  it('draws only the ones that are left', async () => {
    const w = await setup({ dungeon: twoBands(['gone', 'rats', 'lost']) });
    w.session.addToInventory('relic', 5);
    for (const roll of [0, 0.5, 0.999]) {
      vi.spyOn(Math, 'random').mockReturnValue(roll);
      w.enter();
      expect(w.run()!.floors[2].encounterId).toBe('rats');
      w.pm.partyBattles.leaveDungeon(w.partyId);
    }
  });
});

describe('choosing a boon', () => {
  it('waits for the choice, then starts one fight with the boon in it', async () => {
    const w = await setup();
    w.enter();
    const hp = w.entry().battleTimer.currentCombat!.players[0].maxHp;
    w.winFight();
    const { offer } = w.info()!;
    expect(offer).toMatchObject({ votes: { hide: 0, might: 0 } });
    expect(offer!.boonIds.slice().sort()).toEqual(['hide', 'might']);
    expect(offer!.msLeft).toBe(BOON_CHOICE_MS);
    vi.advanceTimersByTime(BOON_CHOICE_MS / 2);
    expect(w.entry().battleTimer.currentCombat!.finished).toBe(true);

    w.vote('alice', 'hide');
    expect(w.info()).toMatchObject({ boons: [{ id: 'hide', count: 1 }] });
    expect(w.info()).not.toHaveProperty('offer');
    expect(w.nextFightAfter()).toBeLessThanOrEqual(100);
    expect(w.entry().battleTimer.currentCombat!.players[0].maxHp).toBeGreaterThan(hp * 1.15);
    expect(logOf(w.session).some(line => line.startsWith('Boon taken: hide.'))).toBe(true);
  });

  it('keeps the usual pause when the vote comes at once', async () => {
    const w = await setup();
    w.enter();
    w.winFight();
    w.vote('alice', 'hide');
    const wait = w.nextFightAfter();
    expect(wait).toBeGreaterThan(200);
    expect(wait).toBeLessThanOrEqual(BOON_CHOICE_MS / 2);
  });

  it('settles it when the time is up, and starts one fight', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.winFight();
    w.vote('bob', 'might');
    expect(w.info('bob')!.offer).toMatchObject({ mine: 'might', votes: { might: 1 } });
    expect(w.info('alice')!.offer).not.toHaveProperty('mine');
    const wait = w.nextFightAfter();
    expect(wait).toBeGreaterThan(BOON_CHOICE_MS - 200);
    expect(wait).toBeLessThanOrEqual(BOON_CHOICE_MS + 200);
    expect(w.run()!.boonIds).toEqual(['might']);
    expect(w.run()!.offer).toBeUndefined();
  });

  it('gives a tie to the owner', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.winFight();
    w.vote('bob', 'might');
    w.vote('alice', 'hide');
    expect(w.run()!.boonIds).toEqual(['hide']);
  });

  it('ignores votes for a closed offer, an unknown boon, and from outside the party', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.winFight();
    const offerId = w.run()!.offer!.id;
    w.vote('alice', 'nothing');
    w.vote('alice', 'hide', 'another');
    w.pm.partyBattles.voteBoon(w.partyId, 'mallory', offerId, 'hide');
    expect(w.run()!.offer!.votes).toEqual({});
    w.nextFightAfter();
    w.vote('alice', 'hide', offerId);
    expect(w.run()!.boonIds).toHaveLength(1);
  });

  it('chooses for them at once when nobody is there', async () => {
    const w = await setup();
    w.enter();
    w.offline('alice');
    w.winFight();
    expect(w.run()!.offer).toBeUndefined();
    expect(w.run()!.boonIds).toHaveLength(1);
    expect(w.nextFightAfter()).toBeLessThan(BOON_CHOICE_MS / 2);
  });

  it('lets a lone player who drops out keep the choice until the time is up', async () => {
    const w = await setup();
    w.enter();
    w.winFight();
    w.offline('alice');
    expect(w.run()!.offer).toBeDefined();
    expect(w.nextFightAfter()).toBeLessThanOrEqual(BOON_CHOICE_MS + 200);
    expect(w.run()!.boonIds).toHaveLength(1);
  });

  it('goes on when the one member who had not voted drops out', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.winFight();
    w.vote('alice', 'might');
    expect(w.run()!.offer).toBeDefined();
    w.offline('bob');
    expect(w.run()!.boonIds).toEqual(['might']);
    expect(w.nextFightAfter()).toBeLessThan(BOON_CHOICE_MS / 2);
  });

  it('takes the only boon left without asking, and none when all are taken', async () => {
    const w = await setup({ dungeon: makeVault({ boons: [boon('hide'), boon('might')] }) });
    w.enter();
    w.run()!.boonIds.push('hide');
    w.winFight();
    expect(w.run()!.offer).toBeUndefined();
    expect(w.run()!.boonIds).toEqual(['hide', 'might']);
    w.nextFightAfter();
    w.winFight();
    expect(w.run()!.boonIds).toEqual(['hide', 'might']);
    expect(w.nextFightAfter()).toBeLessThan(BOON_CHOICE_MS / 2);
  });
});

describe('a run and its players over time', () => {
  const saves = (pm: PlayerManager) => JSON.parse(JSON.stringify(pm.getAllSaveData())) as PlayerSaveData[];

  it('comes back from a save mid-choice with the pot, the votes counted, and one fight', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.winFight();
    w.vote('bob', 'might');
    const { floors, pot, id } = w.run()!;
    const data = saves(w.pm);
    expect(data.map(save => save.dungeonRun?.roguelike?.id)).toEqual([id, id]);

    const pm = w.newManager();
    pm.restoreFromSaveData(data);
    const again = drive(pm, pm.getSessionByUsername('alice')!.getPartyId()!);
    expect(again.run()).toMatchObject({ id, floors, pot, boonIds: ['might'] });
    expect(again.run()!.offer).toBeUndefined();
    expect(again.entry().battleTimer.battleId).toBeGreaterThan(0);
    again.winFight();
    expect(again.nextFightAfter()).toBeLessThan(BOON_CHOICE_MS / 2);
    again.winFight();
    expect(pm.getSessionByUsername('bob')!.getInventoryCount('relic')).toBe(1);
  });

  it('pays a saved pot when the dungeon has gone by the next start', async () => {
    const w = await setup();
    const gold = w.session.getGold();
    w.enter();
    w.winFight();
    const potted = w.info()!.pot.gold;
    const data = saves(w.pm);
    w.world.dungeon = undefined;
    const pm = w.newManager();
    pm.restoreFromSaveData(data);
    vi.advanceTimersByTime(1000);
    const alice = pm.getSessionByUsername('alice')!;
    expect(alice.getGold()).toBe(gold + potted);
    expect(alice.getInventoryCount('gem')).toBe(1);
    expect(pm.getAllSaveData()[0].dungeonRun ?? null).toBeNull();
  });

  it('keeps every pot and vote under a new name', async () => {
    const w = await setup({ users: [['alice', 'Knight'], ['bob', 'Priest']] });
    w.enter();
    w.winFight();
    w.vote('bob', 'might');
    const { gold } = w.info('bob')!.pot;
    expect(w.pm.renamePlayer('bob', 'bobby')).toBe('moved');
    expect(w.info('bobby')!.pot.gold).toBe(gold);
    expect(JSON.stringify(w.entry().dungeonRun)).not.toContain('"bob"');
  });

  it('shows each viewer only their own pot', async () => {
    const w = await setup({ users: DUO });
    w.enter();
    w.run()!.pot = { alice: { gold: 5, items: {} }, bob: { gold: 9, items: { gem: 2 } } };
    expect(w.info('alice')!.pot).toEqual({ gold: 5, itemCount: 0 });
    expect(w.info('bob')!.pot).toEqual({ gold: 9, itemCount: 2 });
    expect(JSON.stringify(w.info('alice'))).not.toContain('bob');
  });

  it('hands out copies of a run, never the run itself', async () => {
    const w = await setup();
    w.enter();
    const saved = w.pm.partyBattles.getDungeonSaveData(w.partyId)!;
    saved.roguelike!.pot.alice = { gold: 999, items: {} };
    expect(w.info()!.pot.gold).toBe(0);
  });
});
