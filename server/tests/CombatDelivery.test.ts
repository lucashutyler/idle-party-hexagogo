import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import WebSocket from 'ws';
import { HexGrid, HexTile, offsetToCube, DEFAULT_MAP_ID, STATE_LOG_TAIL, KILL_BEAT_MS, combatRealElapsedMs, combatRealStepMs } from '@idle-party-rpg/shared';
import type {
  DungeonDefinition,
  HenchmanDefinition,
  MonsterDefinition,
  ClientCombatSnapshot,
  ServerCombatMessage,
  SetDefinition,
  SetLook,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { PlayerManager, COMBAT_BACKPRESSURE_BYTES, STATE_BACKPRESSURE_BYTES, STATE_RETRY_MS } from '../src/game/PlayerManager.js';
import { ROSTER_REFRESH_MS } from '../src/game/SharedRosters.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import type { AccountStore, Account } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { ServerBattleTimer } from '../src/game/ServerBattleTimer.js';
import { wrapGrids, fakeWorldMeta, fakeSkillContent } from './testGrids.js';

const START_ID = 'tile-start';
const DUNGEON_ID = 'crypt';
const HENCH_ID = 'hench_sellsword';

const GOBLIN: MonsterDefinition = {
  id: 'goblin', name: 'Goblin', hp: 12, damage: 1, damageType: 'physical', xp: 5, goldMin: 1, goldMax: 1,
};

const HENCHMAN: HenchmanDefinition = {
  id: HENCH_ID, name: 'Grim the Sellsword', className: 'Knight', level: 3, maxHp: 80, baseDamage: 6, skillIds: [], emoji: '🗡️',
};

const DUNGEON: DungeonDefinition = {
  id: DUNGEON_ID,
  name: 'Crypt',
  floors: [
    { floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'goblins', weight: 1 }] },
    { floorNumber: 2, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'goblins', weight: 1 }] },
  ],
};

function createContent(): ContentStore {
  const startTile: WorldTileDefinition = {
    id: START_ID, mapId: DEFAULT_MAP_ID, col: 0, row: 0, type: 'town', zone: 'green_fields', name: 'Square', dungeonId: DUNGEON_ID,
  };
  const zone = { id: 'green_fields', displayName: 'Green Fields', encounterTable: [{ encounterId: 'goblins', weight: 1 }] };
  const encounters = { goblins: { id: 'goblins', name: 'Goblins', type: 'random', monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }], roomMax: 9 } };
  return {
    getStartTile: () => ({ col: 0, row: 0 }),
    getMonster: (id: string) => (id === 'goblin' ? GOBLIN : undefined),
    getAllMonsters: () => ({ goblin: GOBLIN }),
    getItem: () => undefined,
    getAllItems: () => ({}),
    itemTable: () => ({}),
    getZone: () => zone,
    getAllZones: () => ({ green_fields: zone }),
    getAllEncounters: () => encounters,
    getTileById: (id: string) => (id === START_ID ? startTile : undefined),
    getAllShops: () => ({}),
    getShop: () => undefined,
    getHenchman: (id: string) => (id === HENCH_ID ? HENCHMAN : undefined),
    getAllHenchmen: () => ({ [HENCH_ID]: HENCHMAN }),
    getWorld: () => ({ tiles: [startTile], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() }),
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
    getDungeon: (id: string) => (id === DUNGEON_ID ? DUNGEON : undefined),
    getAllDungeons: () => ({ [DUNGEON_ID]: DUNGEON }),
    ...fakeSkillContent(),
    getTileType: () => undefined,
  } as unknown as ContentStore;
}

function createGrid(): HexGrid {
  const grid = new HexGrid();
  grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'green_fields', START_ID));
  grid.addTile(new HexTile(offsetToCube({ col: 1, row: 0 }), 'forest', 'green_fields', 'tile-other'));
  return grid;
}

function createAccounts(usernames: string[]): AccountStore {
  const accounts: Record<string, Account> = {};
  for (const u of usernames) accounts[u] = { username: u, email: `${u}@x.com`, deactivated: false } as unknown as Account;
  return {
    findByUsername: (u: string) => accounts[u] ?? null,
    getAllUsernames: () => usernames,
    updateLastActive: vi.fn().mockResolvedValue(undefined),
    setDeactivated: vi.fn().mockResolvedValue(undefined),
  } as unknown as AccountStore;
}

function createStore(): GameStateStore {
  return {
    save: vi.fn().mockResolvedValue(undefined),
    saveAll: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(null),
    loadAll: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(undefined),
  } as unknown as GameStateStore;
}

interface FakeWs {
  readyState: number;
  bufferedAmount: number;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
}

function createWs(): FakeWs {
  return { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn(), on: vi.fn() };
}

function asWs(ws: FakeWs): WebSocket {
  return ws as unknown as WebSocket;
}

function sent(ws: FakeWs): { raw: string; msg: { type: string } }[] {
  return ws.send.mock.calls.map(c => ({ raw: c[0] as string, msg: JSON.parse(c[0] as string) }));
}

function combatMessages(ws: FakeWs): ServerCombatMessage[] {
  return sent(ws).map(s => s.msg).filter((m): m is ServerCombatMessage => m.type === 'combat');
}

function newManager(usernames: string[], content: ContentStore = createContent()): PlayerManager {
  return new PlayerManager(wrapGrids(createGrid()), content, new GuildStore(), createAccounts(usernames), createStore());
}

function contentWithGoblinDrops(): ContentStore {
  const looter: MonsterDefinition = { ...GOBLIN, drops: [{ itemId: 'gem', chance: 1 }] };
  const content = createContent() as unknown as Record<string, unknown>;
  content.getMonster = (id: string) => (id === 'goblin' ? looter : undefined);
  content.getAllMonsters = () => ({ goblin: looter });
  return content as unknown as ContentStore;
}

/** Replays a socket's combat messages the way the client's live log does: resyncs replace, streams append. */
function clientLiveLog(ws: FakeWs, resyncCalls: ReadonlySet<number>): string[] {
  let battleId = -1;
  let lines: string[] = [];
  ws.send.mock.calls.forEach((call, i) => {
    const msg = JSON.parse(call[0] as string) as { type: string };
    if (msg.type !== 'combat') return;
    const combat = msg as ServerCombatMessage;
    if (combat.battleId !== battleId) {
      battleId = combat.battleId;
      lines = [];
    }
    lines = resyncCalls.has(i) ? [...combat.log] : [...lines, ...combat.log];
  });
  return lines;
}

async function loginKnight(pm: PlayerManager, username: string, ws: FakeWs = createWs()): Promise<FakeWs> {
  const session = await pm.login(asWs(ws), username);
  session.setClass('Knight');
  pm.applyClassChange(username);
  return ws;
}

function joinParty(pm: PlayerManager, leader: string, joiner: string): void {
  const getPartyId = (u: string) => pm.getSessionByUsername(u)?.getPartyId() ?? null;
  const setPartyId = (u: string, id: string | null) => { pm.getSessionByUsername(u)?.setPartyId(id); };
  const partyId = getPartyId(leader)!;
  const oldPartyId = getPartyId(joiner);
  const invited = pm.parties.inviteToParty(leader, joiner, getPartyId, (a, b) => pm.invitePolicy(a, b));
  if (invited !== true) throw new Error(String(invited));
  const accepted = pm.parties.acceptInvite(joiner, partyId, getPartyId, setPartyId, (u, id) => pm.joinPolicy(u, id));
  if (typeof accepted === 'string') throw new Error(accepted);
  pm.handlePartyJoin(joiner, partyId, oldPartyId);
}

function timerOf(pm: PlayerManager, partyId: string): ServerBattleTimer {
  const entries = (pm.partyBattles as unknown as { entries: Map<string, { battleTimer: ServerBattleTimer }> }).entries;
  return entries.get(partyId)!.battleTimer;
}

function partyOf(pm: PlayerManager, username: string): string {
  return pm.getSessionByUsername(username)!.getPartyId()!;
}

function combatStringifyCount(spy: { mock: { calls: unknown[][] } }): number {
  return spy.mock.calls.filter(c => (c[0] as { type?: string } | null)?.type === 'combat').length;
}

/** Step until the party's current fight has finished (kill beat pending). */
function runUntilFinished(pm: PlayerManager, partyId: string): void {
  for (let i = 0; i < 600; i++) {
    if (timerOf(pm, partyId).currentCombat?.finished) return;
    vi.advanceTimersByTime(100);
  }
  throw new Error('fight never finished');
}

function battleCount(pm: PlayerManager, username: string): number {
  return pm.getSessionByUsername(username)!.getState([]).battleCount;
}

function saveFor(username: string, over: Partial<PlayerSaveData> = {}): PlayerSaveData {
  return {
    username,
    battleCount: 0,
    combatLog: [],
    unlockedKeys: [START_ID],
    position: { col: 0, row: 0 },
    target: null,
    movementQueue: [],
    character: { className: 'Knight', level: 5, xp: 0 },
    ...over,
  };
}

const FROST: SetLook = { effect: 'frost', color: '#8fd8ff', name: 'Rime' };

function contentWithSet(look?: SetLook): ContentStore {
  const set: SetDefinition = { id: 'rime', name: 'Rime', itemIds: ['rime_ring'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 3 }, ...(look && { look }) }] };
  return Object.assign(createContent() as unknown as Record<string, unknown>, { getAllSets: () => ({ rime: set }) }) as unknown as ContentStore;
}

function wear(pm: PlayerManager, username: string, ring: string | null): void {
  (pm.getSessionByUsername(username) as unknown as { character: { equipment: Record<string, string | null> } }).character.equipment.ring = ring;
}

const looksIn = (snapshot: ClientCombatSnapshot | undefined) =>
  Object.fromEntries((snapshot?.units ?? []).flatMap(u => (u.setLook ? [[u.name, u.setLook]] : [])));

describe('Combat delivery (PartyBattleManager ↔ PlayerManager)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('set looks', () => {
    function nextFight(pm: PlayerManager, username: string): void {
      const timer = timerOf(pm, partyOf(pm, username));
      const { battleId } = timer;
      for (let i = 0; i < 900 && (timer.battleId === battleId || !timer.currentCombat); i++) vi.advanceTimersByTime(100);
      expect(timer.battleId).not.toBe(battleId);
    }

    it('reach the whole party with the next fight, in the stream, on a reconnect and in the state', async () => {
      const pm = newManager(['alice', 'bob'], contentWithSet(FROST));
      await loginKnight(pm, 'alice');
      const bobWs = await loginKnight(pm, 'bob');
      joinParty(pm, 'alice', 'bob');
      wear(pm, 'alice', 'rime_ring~u1');
      const partyId = partyOf(pm, 'alice');
      const seen = () => looksIn(pm.partyBattles.buildCombatResync(partyId, { flush: false })?.snapshot);
      expect(seen()).toEqual({});
      bobWs.send.mockClear();
      nextFight(pm, 'alice');
      expect(seen()).toEqual({ alice: FROST });
      const full = combatMessages(bobWs).flatMap(m => (m.snapshot?.full ? [m.snapshot] : []));
      expect(looksIn(full.at(-1))).toEqual({ alice: FROST });
      expect(looksIn(pm.getSessionByUsername('bob')!.getState([]).battle.combat)).toEqual({ alice: FROST });
      expect(JSON.stringify(pm.getSessionByUsername('bob')!.getState([]).social)).not.toContain('Rime');
      wear(pm, 'alice', null);
      expect(seen()).toEqual({ alice: FROST });
      nextFight(pm, 'alice');
      expect(seen()).toEqual({});
    });

    it('change nothing else about a fight', async () => {
      const fights = [];
      for (const look of [undefined, FROST]) {
        vi.spyOn(Math, 'random').mockReturnValue(0.42);
        const pm = newManager(['alice'], contentWithSet(look));
        const ws = await loginKnight(pm, 'alice');
        wear(pm, 'alice', 'rime_ring');
        expect(JSON.stringify(pm.getSessionByUsername('alice')!.getCombatInfo())).not.toContain('Rime');
        nextFight(pm, 'alice');
        ws.send.mockClear();
        nextFight(pm, 'alice');
        fights.push(combatMessages(ws).map(({ events, log, snapshot }) => ({ events, log, units: snapshot?.units.map(({ setLook: _look, ...unit }) => unit) })));
        vi.clearAllTimers();
      }
      expect(fights[0].flatMap(m => m.events).length).toBeGreaterThan(3);
      expect(fights[1]).toEqual(fights[0]);
    });
  });

  describe('live stream', () => {
    it('serialises each flush once per party and sends the same payload to every online member', async () => {
      const pm = newManager(['alice', 'bob']);
      const aliceWs = await loginKnight(pm, 'alice');
      const bobWs = await loginKnight(pm, 'bob');
      joinParty(pm, 'alice', 'bob');
      pm.partyBattles.restartBattle(partyOf(pm, 'alice'));
      aliceWs.send.mockClear();
      bobWs.send.mockClear();

      const stringify = vi.spyOn(JSON, 'stringify');
      vi.advanceTimersByTime(3000);

      const aliceRaw = sent(aliceWs).filter(s => s.msg.type === 'combat').map(s => s.raw);
      const bobRaw = sent(bobWs).filter(s => s.msg.type === 'combat').map(s => s.raw);
      expect(aliceRaw.length).toBeGreaterThan(3);
      expect(bobRaw).toEqual(aliceRaw);
      expect(combatStringifyCount(stringify)).toBe(aliceRaw.length);
    });

    it('carries per-hit lines in combat messages and keeps them out of the journal', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      vi.advanceTimersByTime(60_000);

      const session = pm.getSessionByUsername('alice')!;
      const journal = session.getState([]).combatLog;
      expect(journal.some(e => e.type === 'damage')).toBe(false);
      expect(journal.some(e => e.text === 'Battle begins!')).toBe(false);
      expect(journal.some(e => e.text === 'Victory!')).toBe(true);
      expect(session.getState([]).battleCount).toBeGreaterThan(1);

      const liveLines = combatMessages(ws).flatMap(m => m.log);
      expect(liveLines.some(l => l.includes('alice'))).toBe(true);
      expect(liveLines.every(l => !journal.some(e => e.text === l))).toBe(true);
    });

    it('opens every battle with a full-snapshot combat message for its battle id', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      ws.send.mockClear();
      pm.partyBattles.restartBattle(partyId);

      const [first] = combatMessages(ws);
      const battleId = timerOf(pm, partyId).battleId;
      expect(first.battleId).toBe(battleId);
      expect(first.snapshot?.full).toBe(true);
      expect(first.snapshot?.battleId).toBe(battleId);
      expect(first.events).toEqual([]);
      expect(first.snapshot?.units.find(u => u.side === 'player')?.name).toBe('alice');
    });

    it('builds nothing for a party with nobody online', () => {
      const pm = newManager(['alice', 'bob']);
      const stringify = vi.spyOn(JSON, 'stringify');
      pm.restoreFromSaveData([
        saveFor('alice', { partyId: 'p1', partyRole: 'owner', partyGridPosition: 4 }),
        saveFor('bob', { partyId: 'p1', partyRole: 'member', partyGridPosition: 1 }),
      ]);
      vi.advanceTimersByTime(10_000);
      expect(combatStringifyCount(stringify)).toBe(0);
      expect(battleCount(pm, 'alice')).toBeGreaterThan(1);
    });

    it('builds nothing when every socket of every member has the combat view hidden', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      pm.setCombatView(asWs(ws), false);
      ws.send.mockClear();
      const stringify = vi.spyOn(JSON, 'stringify');
      vi.advanceTimersByTime(5000);
      expect(combatStringifyCount(stringify)).toBe(0);
      expect(combatMessages(ws)).toHaveLength(0);
    });
  });

  describe('per-socket delivery', () => {
    it('skips sockets whose combat view is hidden and resyncs one when it becomes visible again', async () => {
      const pm = newManager(['alice']);
      const shown = await loginKnight(pm, 'alice');
      const hidden = createWs();
      await pm.login(asWs(hidden), 'alice');
      pm.setCombatView(asWs(hidden), false);
      shown.send.mockClear();
      hidden.send.mockClear();

      vi.advanceTimersByTime(3000);
      expect(combatMessages(shown).length).toBeGreaterThan(0);
      expect(combatMessages(hidden)).toHaveLength(0);

      const partyId = partyOf(pm, 'alice');
      while (!timerOf(pm, partyId).isLive) vi.advanceTimersByTime(100);
      pm.setCombatView(asWs(hidden), true);
      const [resync] = combatMessages(hidden);
      expect(resync.snapshot?.full).toBe(true);
      expect(resync.events).toEqual([]);
      expect(resync.battleId).toBe(timerOf(pm, partyId).battleId);

      hidden.send.mockClear();
      pm.setCombatView(asWs(hidden), true);
      expect(combatMessages(hidden)).toHaveLength(0);
    });

    it('drops droppable combat messages for a congested socket but still delivers full snapshots', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      ws.bufferedAmount = COMBAT_BACKPRESSURE_BYTES + 1;
      ws.send.mockClear();

      vi.advanceTimersByTime(600);
      expect(combatMessages(ws)).toHaveLength(0);

      pm.partyBattles.restartBattle(partyId);
      const messages = combatMessages(ws);
      expect(messages).toHaveLength(1);
      expect(messages[0].snapshot?.full).toBe(true);

      ws.bufferedAmount = 0;
      vi.advanceTimersByTime(600);
      expect(combatMessages(ws).length).toBeGreaterThan(1);
    });

    it('never sends combat to a closed socket', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      ws.readyState = WebSocket.CLOSED;
      ws.send.mockClear();
      vi.advanceTimersByTime(3000);
      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  describe('resync', () => {
    it('sends the requesting socket a full snapshot plus the live log ring', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      const other = createWs();
      await pm.login(asWs(other), 'alice');
      const partyId = partyOf(pm, 'alice');
      vi.advanceTimersByTime(1500);
      while (!timerOf(pm, partyId).isLive) vi.advanceTimersByTime(100);
      ws.send.mockClear();
      other.send.mockClear();

      pm.sendCombatResync(asWs(ws));

      const resync = combatMessages(ws).at(-1)!;
      const timer = timerOf(pm, partyId);
      expect(resync).toEqual({
        type: 'combat',
        battleId: timer.battleId,
        snapshot: expect.objectContaining({ full: true, battleId: timer.battleId, elapsedMs: combatRealElapsedMs(timer.currentCombat!) }),
        events: [],
        log: timer.recentLog,
        logKinds: timer.recentLogKinds,
      });
      expect(combatMessages(other).some(m => m.snapshot?.full)).toBe(false);
    });

    it('never makes the client show a line twice when a resync lands between flushes', async () => {
      const pm = newManager(['alice', 'bob']);
      const resyncing = await loginKnight(pm, 'alice');
      const streaming = await loginKnight(pm, 'bob');
      joinParty(pm, 'alice', 'bob');
      const partyId = partyOf(pm, 'alice');
      resyncing.send.mockClear();
      streaming.send.mockClear();
      pm.partyBattles.restartBattle(partyId);

      const resyncCalls = new Set<number>();
      for (let step = 0; step < 60; step++) {
        vi.advanceTimersByTime(100);
        if (!timerOf(pm, partyId).isLive) continue;
        pm.sendCombatResync(asWs(resyncing));
        resyncCalls.add(resyncing.send.mock.calls.length - 1);

        const shown = clientLiveLog(resyncing, resyncCalls);
        const reference = clientLiveLog(streaming, new Set());
        expect(shown).toEqual(reference.slice(reference.length - shown.length));
        expect(shown).toEqual(timerOf(pm, partyId).recentLog);
      }
      expect(resyncCalls.size).toBeGreaterThan(10);
    });

    it('sends nothing between battles or to a hidden socket', async () => {
      const pm = newManager(['alice']);
      const ws = await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      runUntilFinished(pm, partyId);
      vi.advanceTimersByTime(KILL_BEAT_MS);
      expect(timerOf(pm, partyId).currentState).toBe('result');
      ws.send.mockClear();
      pm.sendCombatResync(asWs(ws));
      expect(ws.send).not.toHaveBeenCalled();

      pm.partyBattles.restartBattle(partyId);
      pm.setCombatView(asWs(ws), false);
      ws.send.mockClear();
      pm.sendCombatResync(asWs(ws));
      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  describe('state messages', () => {
    it('embed a full snapshot of the live fight under battle.combat', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      const threeSteps = 3 * combatRealStepMs(timerOf(pm, partyId).currentCombat!);
      vi.advanceTimersByTime(threeSteps);
      const battle = pm.partyBattles.getBattleState(partyId)!;
      expect(battle.combat?.full).toBe(true);
      expect(battle.combat?.battleId).toBe(timerOf(pm, partyId).battleId);
      expect(battle.duration).toBe(threeSteps);
    });

    it('carry only the last STATE_LOG_TAIL journal entries while saves keep the rest', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const session = pm.getSessionByUsername('alice')!;
      for (let i = 0; i < STATE_LOG_TAIL + 50; i++) session.addLogEntry(`line ${i}`, 'move');

      const tail = session.getState([]).combatLog;
      expect(tail).toHaveLength(STATE_LOG_TAIL);
      expect(tail[tail.length - 1].text).toBe(`line ${STATE_LOG_TAIL + 49}`);
      expect(session.toSaveData().combatLog.length).toBeGreaterThan(STATE_LOG_TAIL + 49);
    });
  });

  describe('battle lifecycle wiring', () => {
    it('restores a party with every member, its dungeon floor and henchman in the very first fight', () => {
      const pm = newManager(['alice', 'bob']);
      pm.restoreFromSaveData([
        saveFor('alice', {
          partyId: 'p1', partyRole: 'owner', partyGridPosition: 4,
          partyHenchmen: [{ instanceId: 'h1', henchmanId: HENCH_ID, gridPosition: 0, mapId: DEFAULT_MAP_ID }],
        }),
        saveFor('bob', { partyId: 'p1', partyRole: 'member', partyGridPosition: 1 }),
      ]);

      const partyId = partyOf(pm, 'alice');
      const units = pm.partyBattles.getBattleState(partyId)!.combat!.units.filter(u => u.side === 'player');
      expect(units.map(u => u.name).sort()).toEqual(['Grim the Sellsword', 'alice', 'bob']);
      expect(battleCount(pm, 'alice')).toBe(1);
      expect(battleCount(pm, 'bob')).toBe(1);
    });

    it('restores a solo dungeon run with one battle on the saved floor, not a phantom overworld fight', () => {
      const pm = newManager(['alice']);
      pm.restoreFromSaveData([
        saveFor('alice', { dungeonRun: { dungeonId: DUNGEON_ID, currentFloorIndex: 1, entrance: { col: 0, row: 0 } } }),
      ]);
      const partyId = partyOf(pm, 'alice');
      expect(pm.partyBattles.getDungeonRunInfo(partyId)!.floor).toBe(2);
      expect(battleCount(pm, 'alice')).toBe(1);
      expect(pm.partyBattles.getBattleState(partyId)!.combat!.units.some(u => u.side === 'player' && u.name === 'alice')).toBe(true);
    });

    it('gives a brand-new character exactly one battle, already using the chosen class', async () => {
      const pm = newManager(['alice']);
      const ws = createWs();
      const session = await pm.login(asWs(ws), 'alice');
      ws.send.mockClear();
      session.setClass('Mage');
      pm.applyClassChange('alice');

      expect(session.getState([]).battleCount).toBe(1);
      const starts = combatMessages(ws).filter(m => m.snapshot?.full);
      expect(starts).toHaveLength(1);
      const me = starts[0].snapshot!.units.find(u => u.side === 'player' && u.name === 'alice');
      expect(me?.className).toBe('Mage');
    });

    it('restarts the fight when a character that already has a party changes class', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const session = pm.getSessionByUsername('alice')!;
      const partyId = partyOf(pm, 'alice');
      const before = timerOf(pm, partyId).battleId;

      session.forceSetClass('Priest');
      pm.applyClassChange('alice');

      expect(timerOf(pm, partyId).battleId).not.toBe(before);
      expect(session.getState([]).battleCount).toBe(2);
    });

    it('pays out a won-but-unshown fight when a restart lands in the kill beat', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const session = pm.getSessionByUsername('alice')!;
      const partyId = partyOf(pm, 'alice');
      runUntilFinished(pm, partyId);
      expect(timerOf(pm, partyId).currentCombat!.result).toBe('victory');
      const victories = () => session.getState([]).combatLog.filter(e => e.text === 'Victory!').length;
      expect(victories()).toBe(0);

      pm.partyBattles.restartBattle(partyId);
      expect(victories()).toBe(1);
      vi.advanceTimersByTime(KILL_BEAT_MS);
      expect(victories()).toBe(1);
    });

    it('pays out a won-but-unshown fight when the entry is destroyed (e.g. joining another party)', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const session = pm.getSessionByUsername('alice')!;
      const partyId = partyOf(pm, 'alice');
      runUntilFinished(pm, partyId);
      pm.partyBattles.destroyEntry(partyId);
      expect(session.getState([]).combatLog.filter(e => e.text === 'Victory!')).toHaveLength(1);
    });

    it('pays the last member who leaves during the kill beat exactly once, loot included', async () => {
      const pm = newManager(['alice'], contentWithGoblinDrops());
      await loginKnight(pm, 'alice');
      const session = pm.getSessionByUsername('alice')!;
      const partyId = partyOf(pm, 'alice');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      runUntilFinished(pm, partyId);
      const victories = () => session.getState([]).combatLog.filter(e => e.text === 'Victory!').length;
      expect(victories()).toBe(0);

      pm.partyBattles.removeMember(partyId, 'alice');
      expect(victories()).toBe(1);
      expect(pm.partyBattles.getAllPartyIds()).not.toContain(partyId);

      vi.advanceTimersByTime(KILL_BEAT_MS + 5000);
      expect(victories()).toBe(1);
      expect(errors).not.toHaveBeenCalled();
    });

    it('pays a member who leaves a party during the kill beat, and the rest only once', async () => {
      const pm = newManager(['alice', 'bob'], contentWithGoblinDrops());
      await loginKnight(pm, 'alice');
      await loginKnight(pm, 'bob');
      joinParty(pm, 'alice', 'bob');
      const partyId = partyOf(pm, 'alice');
      pm.partyBattles.restartBattle(partyId);
      const victories = (u: string) => pm.getSessionByUsername(u)!.getState([]).combatLog.filter(e => e.text === 'Victory!').length;
      const before = { alice: victories('alice'), bob: victories('bob') };
      runUntilFinished(pm, partyId);
      expect(timerOf(pm, partyId).currentCombat!.result).toBe('victory');

      pm.partyBattles.removeMember(partyId, 'bob');
      vi.advanceTimersByTime(KILL_BEAT_MS);
      expect(victories('bob')).toBe(before.bob + 1);
      expect(victories('alice')).toBe(before.alice + 1);
    });

    it('settles a won fight against an emptied roster without throwing', async () => {
      const pm = newManager(['alice'], contentWithGoblinDrops());
      await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      runUntilFinished(pm, partyId);
      const entries = (pm.partyBattles as unknown as { entries: Map<string, { members: Set<string> }> }).entries;
      entries.get(partyId)!.members.clear();

      pm.partyBattles.destroyEntry(partyId);
      expect(errors).not.toHaveBeenCalled();
    });

    it('settles a pending floor clear before entering or leaving a dungeon', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      expect(pm.partyBattles.enterDungeon(partyId, DUNGEON_ID).success).toBe(true);
      runUntilFinished(pm, partyId);
      expect(pm.partyBattles.getDungeonRunInfo(partyId)!.floor).toBe(1);

      expect(pm.partyBattles.leaveDungeon(partyId)).toBe(true);
      const log = pm.getSessionByUsername('alice')!.getState([]).combatLog.map(e => e.text);
      expect(log.indexOf('Descending to floor 2 of 2...')).toBeGreaterThan(-1);
      expect(log.indexOf('Descending to floor 2 of 2...')).toBeLessThan(log.indexOf('Left Crypt.'));
      expect(pm.partyBattles.getDungeonRunInfo(partyId)).toBeNull();
    });

    it('enforces the Run gate in PartyBattleManager itself', async () => {
      const pm = newManager(['alice']);
      await loginKnight(pm, 'alice');
      const partyId = partyOf(pm, 'alice');
      expect(pm.partyBattles.canEscape(partyId)).toBe(false);
      expect(pm.partyBattles.escapeBattle(partyId)).toBe(false);
    });
  });
});

describe('state pushes per socket', () => {
  function lastState(ws: FakeWs): Record<string, unknown> {
    const states = sent(ws).map(m => m.msg as unknown as Record<string, unknown>).filter(m => m.type === 'state');
    return states[states.length - 1];
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('leaves out of a repeat push what the socket already holds', async () => {
    const pm = newManager(['alice']);
    const tab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');
    pm.sendStateToPlayer('alice');

    const repeat = lastState(tab);
    expect(repeat.social).toBeUndefined();
    expect(repeat.unchangedFields).toContain('social');
    expect(repeat.type).toBe('state');
  });

  it('sends everything to a second tab, and to a socket that reconnects', async () => {
    const pm = newManager(['alice']);
    const firstTab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');

    const secondTab = createWs();
    await pm.login(asWs(secondTab), 'alice');
    pm.sendStateToPlayer('alice');

    expect(lastState(firstTab).unchangedFields).toContain('social');
    expect(lastState(secondTab).unchangedFields).toBeUndefined();
    expect(lastState(secondTab).social).toBeDefined();
  });

  it('skips a socket that is behind, then catches it up on what it missed', async () => {
    const pm = newManager(['alice']);
    const tab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');

    tab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    const pushesBefore = tab.send.mock.calls.length;
    pm.getSessionByUsername('alice')!.incrementBattleCount();
    pm.sendStateToPlayer('alice');
    expect(tab.send.mock.calls.length).toBe(pushesBefore);

    tab.bufferedAmount = 0;
    pm.sendStateToPlayer('alice');
    expect(tab.send.mock.calls.length).toBe(pushesBefore + 1);
    expect(lastState(tab).battleCount).toBe(battleCount(pm, 'alice'));
  });

  it('delivers a skipped push soon, even if nothing else happens', async () => {
    const pm = newManager(['alice']);
    const tab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');
    const pushes = () => sent(tab).filter(m => m.msg.type === 'state').length;
    const session = pm.getSessionByUsername('alice')!;

    tab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    session.incrementBattleCount();
    pm.sendStateToPlayer('alice');
    const whileBehind = pushes();

    tab.bufferedAmount = 0;
    vi.advanceTimersByTime(STATE_RETRY_MS);

    expect(pushes()).toBeGreaterThan(whileBehind);
    expect(lastState(tab).battleCount).toBe(battleCount(pm, 'alice'));
  });

  it('keeps trying while the socket stays behind, without stacking retries', async () => {
    const pm = newManager(['alice']);
    const tab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');
    const pushes = () => sent(tab).filter(m => m.msg.type === 'state').length;
    const session = pm.getSessionByUsername('alice')!;

    tab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    session.incrementBattleCount();
    pm.sendStateToPlayer('alice');
    pm.sendStateToPlayer('alice');
    const whileBehind = pushes();
    vi.advanceTimersByTime(STATE_RETRY_MS * 3);
    expect(pushes()).toBe(whileBehind);

    tab.bufferedAmount = 0;
    vi.advanceTimersByTime(STATE_RETRY_MS);
    expect(pushes() - whileBehind).toBeGreaterThanOrEqual(1);
    expect(lastState(tab).battleCount).toBe(battleCount(pm, 'alice'));
  });

  it('still reaches a second tab when the first is behind', async () => {
    const pm = newManager(['alice']);
    const slowTab = await loginKnight(pm, 'alice');
    const fastTab = createWs();
    await pm.login(asWs(fastTab), 'alice');

    slowTab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    const slowBefore = slowTab.send.mock.calls.length;
    pm.sendStateToPlayer('alice');

    expect(slowTab.send.mock.calls.length).toBe(slowBefore);
    expect(lastState(fastTab).type).toBe('state');
  });

  it('retries only the socket that is behind, without building state for it', async () => {
    const pm = newManager(['alice']);
    const slowTab = await loginKnight(pm, 'alice');
    const fastTab = createWs();
    await pm.login(asWs(fastTab), 'alice');
    pm.sendStateToPlayer('alice');

    slowTab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    pm.sendStateToPlayer('alice');
    const pushes = (ws: FakeWs) => sent(ws).filter(m => m.msg.type === 'state').length;
    const fastBefore = pushes(fastTab);
    const getState = vi.spyOn(pm.getSessionByUsername('alice')!, 'getState');

    vi.advanceTimersByTime(STATE_RETRY_MS * 4);
    expect(pushes(fastTab)).toBe(fastBefore);
    expect(getState).not.toHaveBeenCalled();

    const slowBefore = pushes(slowTab);
    slowTab.bufferedAmount = 0;
    vi.advanceTimersByTime(STATE_RETRY_MS);
    expect(pushes(slowTab)).toBe(slowBefore + 1);
    expect(pushes(fastTab)).toBe(fastBefore);
  });

  it('delivers a skipped push under the new name after a rename', async () => {
    const pm = newManager(['alice', 'alicia']);
    const tab = await loginKnight(pm, 'alice');
    pm.sendStateToPlayer('alice');
    const pushes = () => sent(tab).filter(m => m.msg.type === 'state').length;

    tab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
    pm.sendStateToPlayer('alice');
    const whileBehind = pushes();
    pm.renamePlayer('alice', 'alicia');

    tab.bufferedAmount = 0;
    vi.advanceTimersByTime(STATE_RETRY_MS);
    expect(pushes()).toBe(whileBehind + 1);
    expect(lastState(tab).username).toBe('alicia');
  });

  it('sends every field to a socket that never asked for partial pushes', async () => {
    const pm = newManager(['alice']);
    const tab = createWs();
    pm.requireWholeState(asWs(tab));
    await loginKnight(pm, 'alice', tab);

    pm.sendStateToPlayer('alice');
    pm.sendStateToPlayer('alice');

    expect(lastState(tab).unchangedFields).toBeUndefined();
    expect(lastState(tab).social).toBeDefined();
  });

  describe('rosters', () => {
    interface WireState {
      otherPlayers: { username: string }[];
      social: { allPlayers: { username: string }[]; onlinePlayers: string[] };
      rosters?: {
        otherPlayers?: { whole?: { username: string }[] };
        allPlayers?: { whole?: { username: string }[] };
        onlinePlayers?: { whole?: string[]; upserts?: string[]; removes?: string[] };
      };
    }
    const wireState = (ws: FakeWs) => lastState(ws) as unknown as WireState;
    const usernames = (players: { username: string }[] | undefined) => (players ?? []).map(p => p.username).sort();

    it('go inside the state for a socket that never asked for partial pushes', async () => {
      const pm = newManager(['alice', 'bob']);
      await loginKnight(pm, 'bob');
      const tab = createWs();
      pm.requireWholeState(asWs(tab));
      await loginKnight(pm, 'alice', tab);

      pm.sendStateToPlayer('alice');

      const state = wireState(tab);
      expect(state.rosters).toBeUndefined();
      expect(usernames(state.otherPlayers)).toEqual(['bob']);
      expect(usernames(state.social.allPlayers)).toEqual(['alice', 'bob']);
      expect([...state.social.onlinePlayers].sort()).toEqual(['alice', 'bob']);
    });

    it('go out whole on a socket\'s first push, beside an empty state', async () => {
      const pm = newManager(['alice', 'bob']);
      await loginKnight(pm, 'bob');
      const tab = await loginKnight(pm, 'alice');

      pm.sendStateToPlayer('alice');

      const first = sent(tab).map(m => m.msg as unknown as WireState & { type: string }).filter(m => m.type === 'state')[0];
      expect(first.otherPlayers).toEqual([]);
      expect(first.social.allPlayers).toEqual([]);
      expect(first.social.onlinePlayers).toEqual([]);
      expect(usernames(first.rosters?.otherPlayers?.whole)).toEqual(['alice', 'bob']);
      expect(usernames(first.rosters?.allPlayers?.whole)).toEqual(['alice', 'bob']);
      expect([...(first.rosters?.onlinePlayers?.whole ?? [])].sort()).toEqual(['alice', 'bob']);
    });

    it('name only what changed after that', async () => {
      const pm = newManager(['alice', 'bob', 'carol', 'dave', 'erin']);
      for (const name of ['bob', 'carol', 'dave']) await loginKnight(pm, name);
      const erin = await loginKnight(pm, 'erin');
      const tab = await loginKnight(pm, 'alice');
      pm.sendStateToPlayer('alice');

      vi.advanceTimersByTime(ROSTER_REFRESH_MS);
      pm.sendStateToPlayer('alice');
      expect(wireState(tab).rosters).toEqual({});

      pm.removeConnection(asWs(erin));
      pm.sendStateToPlayer('alice');
      expect(wireState(tab).rosters).toEqual({ onlinePlayers: { removes: ['erin'] } });
    });

    it('count a player as online in the first push after they log in', async () => {
      const pm = newManager(['alice', 'bob', 'carol', 'dave']);
      for (const name of ['alice', 'bob', 'carol']) await loginKnight(pm, name);
      const tab = createWs();
      await pm.login(asWs(tab), 'dave');

      pm.sendStateToPlayer('dave');

      expect(wireState(tab).rosters?.onlinePlayers?.whole).toContain('dave');
    });

    it('are built once for many players pushing at the same moment', async () => {
      const pm = newManager(['alice', 'bob', 'carol']);
      for (const name of ['alice', 'bob', 'carol']) await loginKnight(pm, name);
      vi.advanceTimersByTime(ROSTER_REFRESH_MS);
      const snapshot = vi.spyOn(pm as unknown as { rosterSnapshot(): unknown }, 'rosterSnapshot');

      for (const name of ['alice', 'bob', 'carol']) pm.sendStateToPlayer(name);

      expect(snapshot).toHaveBeenCalledTimes(1);
    });

    it('catch a socket up on a later push when it skipped one', async () => {
      const pm = newManager(['alice', 'bob', 'carol', 'dave', 'erin']);
      for (const name of ['bob', 'carol', 'dave']) await loginKnight(pm, name);
      const tab = await loginKnight(pm, 'alice');
      pm.sendStateToPlayer('alice');

      tab.bufferedAmount = STATE_BACKPRESSURE_BYTES + 1;
      await loginKnight(pm, 'erin');
      pm.sendStateToPlayer('alice');

      tab.bufferedAmount = 0;
      pm.sendStateToPlayer('alice');

      expect(wireState(tab).rosters?.onlinePlayers).toEqual({ upserts: ['erin'] });
    });

    it('stay out of what the session itself builds, which runs often', async () => {
      const pm = newManager(['alice', 'bob']);
      await loginKnight(pm, 'bob');
      await loginKnight(pm, 'alice');

      const social = pm.getSessionByUsername('alice')!.getSocialState!();

      expect(social.allPlayers).toEqual([]);
      expect(social.onlinePlayers).toEqual([]);
      expect(usernames(pm.getSocialState('alice').allPlayers)).toEqual(['alice', 'bob']);
    });
  });
});
