import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { WorldGrids } from '../src/game/WorldGrids.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { GameStateStore } from '../src/game/GameStateStore.js';
import type { AccountStore, Account } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import type { QuestDefinition, WorldData } from '@idle-party-rpg/shared';
import { HexPathfinder, offsetToCube } from '@idle-party-rpg/shared';
import WebSocket from 'ws';
import { fakeSkillContent } from './testGrids.js';

// Two-map world: an overworld with a manhole linking to a sewers map.
const MANHOLE_ID = 'overworld-manhole';
const SEWER_ENTRANCE_ID = 'sewer-entrance';

function makeWorld(): WorldData {
  return {
    startTile: { col: 0, row: 0 },
    defaultMapId: 'overworld',
    maps: [
      { id: 'overworld', name: 'Overworld', startTile: { col: 0, row: 0 } },
      { id: 'sewers', name: 'Sewers', startTile: { col: 0, row: 0 } },
    ],
    tiles: [
      { id: MANHOLE_ID, mapId: 'overworld', col: 0, row: 0, type: 'town', zone: 'town', name: 'Manhole', transitions: [{ mapId: 'sewers', tileId: SEWER_ENTRANCE_ID }, { mapId: 'sewers', tileId: 'sewer-tunnel' }] },
      { id: 'overworld-road', mapId: 'overworld', col: 1, row: 0, type: 'plains', zone: 'town', name: 'Road' },
      { id: SEWER_ENTRANCE_ID, mapId: 'sewers', col: 0, row: 0, type: 'plains', zone: 'sewer', name: 'Sewer Entrance' },
      { id: 'sewer-tunnel', mapId: 'sewers', col: 1, row: 0, type: 'plains', zone: 'sewer', name: 'Sewer Tunnel' },
    ],
  };
}

// Gated content used only by the transition-gating cases. The manhole gains two
// more exits: a quest-gated link into the vault, and an ungated link into a
// level-gated room (the destination's own gate must still be enforced).
const SEWER_VAULT_ID = 'sewer-vault';
const SEWER_DEPTHS_ID = 'sewer-depths';
const PERMIT_QUEST_ID = 'sewer_permit';

const SEWER_PERMIT: QuestDefinition = {
  id: PERMIT_QUEST_ID,
  name: 'Sewer Permit',
  description: 'Get clearance for the vault.',
  scope: 'party_shared',
  objectives: [{ kind: 'visit', tileId: SEWER_ENTRANCE_ID }],
  rewards: [],
};

function makeGatedWorld(): WorldData {
  const world = makeWorld();
  world.tiles.push(
    { id: SEWER_VAULT_ID, mapId: 'sewers', col: 2, row: 0, type: 'plains', zone: 'sewer', name: 'Sewer Vault' },
    { id: SEWER_DEPTHS_ID, mapId: 'sewers', col: 3, row: 0, type: 'plains', zone: 'sewer', name: 'Sewer Depths', entryRequirements: { minLevel: 5 } },
  );
  const manhole = world.tiles.find(t => t.id === MANHOLE_ID)!;
  manhole.transitions = [
    ...manhole.transitions!,
    { mapId: 'sewers', tileId: SEWER_VAULT_ID, entryRequirements: { requiredQuestIds: [PERMIT_QUEST_ID] } },
    { mapId: 'sewers', tileId: SEWER_DEPTHS_ID },
  ];
  return world;
}

function createFakeContentStore(world: WorldData, quests: Record<string, QuestDefinition> = {}): ContentStore {
  return {
    getStartTile: () => world.startTile,
    getWorld: () => world,
    getTileType: () => undefined,
    getTileById: (id: string) => world.tiles.find(t => t.id === id),
    getMonster: () => ({ id: 'goblin', name: 'Goblin', hp: 10, damage: 2, drops: [], damageType: 'physical' }),
    getItem: () => null,
    getAllMonsters: () => ({}),
    getAllItems: () => ({}),
    itemTable: () => ({}),
    getZone: () => ({ id: 'town', name: 'Town', encounterTable: [] }),
    getAllZones: () => ({}),
    getAllEncounters: () => ({}),
    getAllShops: () => ({}),
    getShop: () => undefined,
    getAllSets: () => ({}),
    getAllRecipes: () => ({}),
    getRecipe: () => undefined,
    getAllNpcs: () => ({}),
    getNpcQuestIds: () => [],
    getQuestRevision: () => 0,
    getQuestCatalog() { return this.getAllQuests(); },
    getNpc: () => undefined,
    getAllQuests: () => quests,
    getQuest: (id: string) => quests[id],
    getDungeon: () => undefined,
    getAllDungeons: () => ({}),
    ...fakeSkillContent(),
  } as unknown as ContentStore;
}

function createFakeAccountStore(usernames: string[]): AccountStore {
  const accounts: Record<string, Account> = {};
  for (const u of usernames) accounts[u] = { username: u, email: `${u}@x.com`, deactivated: false } as unknown as Account;
  return {
    findByUsername: (u: string) => accounts[u] ?? null,
    getAllUsernames: () => usernames,
    updateLastActive: vi.fn().mockResolvedValue(undefined),
    setDeactivated: vi.fn().mockResolvedValue(undefined),
  } as unknown as AccountStore;
}

function createFakeStore(): GameStateStore {
  return {
    save: vi.fn().mockResolvedValue(undefined),
    saveAll: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(null),
    loadAll: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(undefined),
  } as unknown as GameStateStore;
}

function createFakeWs(): WebSocket {
  return { readyState: 1, send: vi.fn(), close: vi.fn(), on: vi.fn() } as unknown as WebSocket;
}

describe('WorldGrids', () => {
  it('partitions tiles into one grid per map', () => {
    const grids = new WorldGrids(createFakeContentStore(makeWorld()));
    expect(grids.mapIds().sort()).toEqual(['overworld', 'sewers']);
    expect(grids.getOrThrow('overworld').size).toBe(2);
    expect(grids.getOrThrow('sewers').size).toBe(2);
    expect(grids.totalSize()).toBe(4);
  });

  it('preserves per-map grid identity across rebuilds', () => {
    const grids = new WorldGrids(createFakeContentStore(makeWorld()));
    const overworld = grids.getOrThrow('overworld');
    grids.rebuild();
    expect(grids.getOrThrow('overworld')).toBe(overworld); // same object, repopulated in place
  });

  it('drops a grid when its map is removed from content', () => {
    const world = makeWorld();
    const grids = new WorldGrids(createFakeContentStore(world));
    expect(grids.has('sewers')).toBe(true);
    // Remove the sewers map + its tiles, then rebuild.
    world.maps = world.maps.filter(m => m.id !== 'sewers');
    world.tiles = world.tiles.filter(t => t.mapId !== 'sewers');
    grids.rebuild();
    expect(grids.has('sewers')).toBe(false);
    expect(grids.has('overworld')).toBe(true);
  });

  it('keeps maps disconnected — pathfinding never crosses maps', () => {
    const grids = new WorldGrids(createFakeContentStore(makeWorld()));
    const pathfinder = new HexPathfinder(grids.getOrThrow('overworld'));
    // The sewers' (0,0) coordinate collides with the overworld manhole, but the
    // overworld grid only knows its own tiles, so a path to a sewer-only coord fails.
    const path = pathfinder.findPath(offsetToCube({ col: 0, row: 0 }), offsetToCube({ col: 5, row: 5 }));
    expect(path).toBeNull();
  });
});

describe('Cross-map transitions', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function setup() {
    const world = makeWorld();
    const content = createFakeContentStore(world);
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice'); // spawns on the default-map start (0,0) = the manhole
    return { pm, session, grids, partyId: session.getPartyId()! };
  }

  it('travels to the linked map + tile and snaps position', async () => {
    const { pm, session, partyId } = await setup();
    expect(session.getMapId()).toBe('overworld');

    const result = pm.handleEnterTransition('alice', SEWER_ENTRANCE_ID);
    expect(result.success).toBe(true);

    expect(session.getMapId()).toBe('sewers');
    expect(pm.partyBattles.getMapId(partyId)).toBe('sewers');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 0, row: 0 });
    // The arrival room is revealed for the traveler.
    expect(session.getUnlockedKeys()).toContain(SEWER_ENTRANCE_ID);
  });

  it('writes the current map into save data after travelling', async () => {
    const { pm, session, partyId } = await setup();
    pm.handleEnterTransition('alice', SEWER_ENTRANCE_ID);
    const movement = pm.partyBattles.getMovementSaveData(partyId)!;
    expect(movement.mapId).toBe('sewers');
    expect(session.toSaveData(movement).mapId).toBe('sewers');
  });

  it('honors the chosen exit when a room has multiple transitions', async () => {
    const { pm, session, partyId } = await setup();
    // The manhole links to both the sewer entrance and the sewer tunnel — pick the tunnel.
    const result = pm.handleEnterTransition('alice', 'sewer-tunnel');
    expect(result.success).toBe(true);
    expect(session.getMapId()).toBe('sewers');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 1, row: 0 }); // sewer-tunnel
  });

  it('rejects travel from a room with no transition', async () => {
    const { pm, grids, partyId } = await setup();
    // Place the party on the plain road room (no transition), then try to travel.
    const road = grids.getOrThrow('overworld').getTileById('overworld-road')!;
    pm.partyBattles.relocateParty(partyId, road, 'overworld');
    const result = pm.handleEnterTransition('alice', SEWER_ENTRANCE_ID);
    expect(result.success).toBe(false);
    expect(result.success === false && result.error).toMatch(/nothing to enter/i);
  });
});

describe('Cross-map transition gating', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** Tests-only level override — the party spawns at level 1. */
  function setLevel(session: PlayerSession, level: number): void {
    (session as unknown as { character: { level: number } }).character.level = level;
  }

  /** Tests-only quest completion — the gate only reads completed quest IDs. */
  function completeQuest(session: PlayerSession, questId: string): void {
    session.quests.loadFromSaveData({
      active: [],
      completed: [{ questId, completedAt: new Date().toISOString() }],
      weeklyCompletions: {},
    });
  }

  async function setup() {
    const world = makeGatedWorld();
    const content = createFakeContentStore(world, { [PERMIT_QUEST_ID]: SEWER_PERMIT });
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice'); // spawns on the manhole
    return { pm, session, grids, partyId: session.getPartyId()! };
  }

  it('blocks travel when the transition link is gated', async () => {
    const { pm, session, partyId } = await setup();
    const result = pm.handleEnterTransition('alice', SEWER_VAULT_ID);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.blocked?.kind).toBe('quest');
      expect(result.blocked?.questId).toBe(PERMIT_QUEST_ID);
      expect(result.blocked?.missingPlayers).toEqual(['alice']);
      // The rejection is the gate's own player-facing prose, using the quest's display name.
      expect(result.error).toBe(result.blocked!.reason);
      expect(result.error).toMatch(/sewer permit/i);
    }

    // The party never left the overworld manhole.
    expect(session.getMapId()).toBe('overworld');
    expect(pm.partyBattles.getMapId(partyId)).toBe('overworld');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 0, row: 0 });
  });

  it('blocks travel when the destination room is gated but the link is not', async () => {
    const { pm, session, partyId } = await setup();
    const result = pm.handleEnterTransition('alice', SEWER_DEPTHS_ID);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.blocked?.kind).toBe('level');
      expect(result.blocked?.minLevel).toBe(5);
      expect(result.blocked?.missingPlayers).toEqual(['alice']);
      expect(result.error).toMatch(/level 5/i);
    }

    expect(session.getMapId()).toBe('overworld');
    expect(pm.partyBattles.getMapId(partyId)).toBe('overworld');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 0, row: 0 });
  });

  it('travels through a gated link once the quest is completed', async () => {
    const { pm, session, partyId } = await setup();
    completeQuest(session, PERMIT_QUEST_ID);

    const result = pm.handleEnterTransition('alice', SEWER_VAULT_ID);
    expect(result.success).toBe(true);

    expect(session.getMapId()).toBe('sewers');
    expect(pm.partyBattles.getMapId(partyId)).toBe('sewers');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 2, row: 0 }); // sewer-vault
    expect(session.getUnlockedKeys()).toContain(SEWER_VAULT_ID);
  });

  it('travels into a gated destination room once the level requirement is met', async () => {
    const { pm, session, partyId } = await setup();
    setLevel(session, 5);

    const result = pm.handleEnterTransition('alice', SEWER_DEPTHS_ID);
    expect(result.success).toBe(true);

    expect(session.getMapId()).toBe('sewers');
    expect(pm.partyBattles.getMapId(partyId)).toBe('sewers');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 3, row: 0 }); // sewer-depths
  });

  it('leaves ungated exits alone', async () => {
    const { pm, session, partyId } = await setup();
    const result = pm.handleEnterTransition('alice', SEWER_ENTRANCE_ID);
    expect(result.success).toBe(true);
    expect(session.getMapId()).toBe('sewers');
    expect(pm.partyBattles.getPosition(partyId)).toEqual({ col: 0, row: 0 });
  });
});

/**
 * `relocateDisplacedParties` walks each grid from a start tile to decide what
 * is reachable. That premise only holds on the map players spawn and walk on —
 * anywhere else a room is reached through a transition, so a legitimately
 * occupied room can be unreachable by any walk from that map's start tile.
 */
describe('Displaced-party sweep and multi-map reachability', () => {
  const ISLAND_ID = 'sewer-island';
  const ORPHAN_ID = 'overworld-orphan';

  /** The two-map world plus one isolated room on each map. */
  function makeIslandWorld(): WorldData {
    const world = makeWorld();
    // Reachable only via a transition — no walking route from (0,0).
    world.tiles.push(
      { id: ISLAND_ID, mapId: 'sewers', col: 5, row: 5, type: 'plains', zone: 'sewer', name: 'Flooded Island' },
      { id: ORPHAN_ID, mapId: 'overworld', col: 7, row: 7, type: 'plains', zone: 'town', name: 'Marooned Clearing' },
    );
    world.tiles.find(t => t.id === MANHOLE_ID)!.transitions!.push({ mapId: 'sewers', tileId: ISLAND_ID });
    return world;
  }

  async function setup() {
    const world = makeIslandWorld();
    const content = createFakeContentStore(world);
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice');
    return { pm, session, grids, content, partyId: session.getPartyId()! };
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('leaves a party on a non-default map alone even when its room is unwalkable from that map start', async () => {
    const { pm, grids, content, partyId } = await setup();

    expect(pm.handleEnterTransition('alice', ISLAND_ID).success).toBe(true);
    expect(pm.partyBattles.getMapId(partyId)).toBe('sewers');

    // The island is nowhere near the sewers' own start tile, but the party got
    // there legitimately — the sweep must not uproot them.
    expect(pm.relocateDisplacedParties(grids, content)).toBe(0);
    expect(pm.partyBattles.getTile(partyId)!.id).toBe(ISLAND_ID);
    expect(pm.partyBattles.getMapId(partyId)).toBe('sewers');
  });

  it('relocates a party on a non-default map when its room is DELETED', async () => {
    // refreshAllPartyTiles leaves the stale HexTile in place when a room vanishes.
    const { pm, grids, content, partyId } = await setup();

    expect(pm.handleEnterTransition('alice', ISLAND_ID).success).toBe(true);
    expect(pm.partyBattles.getTile(partyId)!.id).toBe(ISLAND_ID);

    const world = content.getWorld();
    world.tiles = world.tiles.filter(t => t.id !== ISLAND_ID);
    grids.rebuild();
    pm.partyBattles.refreshAllPartyTiles(grids);

    expect(pm.relocateDisplacedParties(grids, content)).toBe(1);
    expect(pm.partyBattles.getMapId(partyId)).toBe('overworld');
    expect(pm.partyBattles.getTile(partyId)!.id).toBe(MANHOLE_ID);
  });

  it('still relocates a party stranded on the map that holds the world start tile', async () => {
    const { pm, grids, content, partyId } = await setup();

    const orphan = grids.getOrThrow('overworld').getTileById(ORPHAN_ID)!;
    pm.partyBattles.relocateParty(partyId, orphan, 'overworld');

    expect(pm.relocateDisplacedParties(grids, content)).toBe(1);
    expect(pm.partyBattles.getTile(partyId)!.id).not.toBe(ORPHAN_ID);
  });

  it('leaves a party in a part of the start map that only a door reaches, through any map, and still moves the orphan', async () => {
    const LEDGE_ID = 'overworld-ledge';
    const world = makeIslandWorld();
    world.tiles.push({ id: LEDGE_ID, mapId: 'overworld', col: 4, row: 4, type: 'plains', zone: 'town', name: 'High Ledge' });
    world.tiles.find(t => t.id === SEWER_ENTRANCE_ID)!.transitions = [{ mapId: 'overworld', tileId: LEDGE_ID, entryRequirements: { minLevel: 99 } }];
    const content = createFakeContentStore(world);
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice');
    const partyId = session.getPartyId()!;
    const overworld = grids.getOrThrow('overworld');

    pm.partyBattles.relocateParty(partyId, overworld.getTileById(LEDGE_ID)!, 'overworld');
    expect(pm.relocateDisplacedParties(grids, content)).toBe(0);
    expect(pm.partyBattles.getTile(partyId)!.id).toBe(LEDGE_ID);

    pm.partyBattles.relocateParty(partyId, overworld.getTileById(ORPHAN_ID)!, 'overworld');
    expect(pm.relocateDisplacedParties(grids, content)).toBe(1);
    expect(pm.partyBattles.getTile(partyId)!.id).not.toBe(ORPHAN_ID);
  });

  /** Stand the party in `roomId`, change the world the way a deploy does, and sweep. */
  async function sweepAfter(roomId: string, change: (world: WorldData) => void) {
    const { pm, session, grids, content, partyId } = await setup();
    const world = content.getWorld();
    const stand = world.tiles.find(t => t.id === roomId)!;
    pm.partyBattles.relocateParty(partyId, grids.getOrThrow(stand.mapId).getTileById(roomId)!, stand.mapId);
    change(world);
    (content as unknown as { contentEpoch: number }).contentEpoch = 1;
    grids.rebuild();
    pm.partyBattles.refreshAllPartyTiles(grids);
    const moved = pm.relocateDisplacedParties(grids, content);
    return { moved, room: pm.partyBattles.getTile(partyId)!.id, mapId: pm.partyBattles.getMapId(partyId), log: session.toSaveData().combatLog.map(e => e.text).join('\n'), pm, grids, content };
  }

  const room = (world: WorldData, id: string) => world.tiles.find(t => t.id === id)!;

  it('moves a party off a second map once the only door to its rooms is removed, and says why', async () => {
    const swept = await sweepAfter(ISLAND_ID, world => { room(world, MANHOLE_ID).transitions!.pop(); });
    expect(swept).toMatchObject({ moved: 1, room: MANHOLE_ID, mapId: 'overworld' });
    expect(swept.log).toContain('no path leads to the room your party was in any more');
    expect(swept.pm.relocateDisplacedParties(swept.grids, swept.content)).toBe(0);
  });

  it('leaves a party behind a removed way in while its room still has a way out', async () => {
    const swept = await sweepAfter(ISLAND_ID, world => {
      room(world, MANHOLE_ID).transitions!.pop();
      room(world, ISLAND_ID).transitions = [{ mapId: 'overworld', tileId: 'overworld-road' }];
    });
    expect(swept).toMatchObject({ moved: 0, room: ISLAND_ID });
  });

  it('leaves a party past a one-way door in, even when nothing leads back out', async () => {
    const swept = await sweepAfter(ISLAND_ID, () => {});
    expect(swept).toMatchObject({ moved: 0, room: ISLAND_ID });
  });

  it('leaves a party whose way out ends in a room nothing leads into', async () => {
    const swept = await sweepAfter(ISLAND_ID, world => {
      room(world, MANHOLE_ID).transitions!.pop();
      room(world, ISLAND_ID).transitions = [{ mapId: 'overworld', tileId: ORPHAN_ID }];
      room(world, ORPHAN_ID).transitions = [{ mapId: 'sewers', tileId: 'sewer-tunnel' }];
    });
    expect(swept).toMatchObject({ moved: 0, room: ISLAND_ID });
  });

  it('counts a locked door as a way through', async () => {
    const swept = await sweepAfter(ISLAND_ID, world => { room(world, MANHOLE_ID).transitions!.at(-1)!.entryRequirements = { minLevel: 99 }; });
    expect(swept.moved).toBe(0);
  });

  it('judges the whole of a second map from the world start, not from that map\'s own start room', async () => {
    const swept = await sweepAfter('sewer-tunnel', world => { room(world, MANHOLE_ID).transitions = []; });
    expect(swept).toMatchObject({ moved: 1, room: MANHOLE_ID, mapId: 'overworld' });
  });

  it('follows more doors than a planned route may take', async () => {
    const swept = await sweepAfter(ISLAND_ID, world => {
      room(world, MANHOLE_ID).transitions!.pop();
      let from = room(world, SEWER_ENTRANCE_ID);
      for (let i = 0; i < 20; i++) {
        const step = { id: `step-${i}`, mapId: 'sewers', col: 10 + i * 3, row: 20, type: 'plains', zone: 'sewer', name: 'Step' };
        world.tiles.push(step);
        from.transitions = [{ mapId: 'sewers', tileId: step.id }];
        from = step;
      }
      from.transitions = [{ mapId: 'sewers', tileId: ISLAND_ID }];
    });
    expect(swept).toMatchObject({ moved: 0, room: ISLAND_ID });
  });

  it('moves a party whose map or room is gone, or whose room was blocked', async () => {
    const gone = await sweepAfter(ISLAND_ID, world => {
      world.maps = world.maps.filter(m => m.id !== 'sewers');
      world.tiles = world.tiles.filter(t => t.mapId !== 'sewers');
    });
    expect(gone).toMatchObject({ moved: 1, room: MANHOLE_ID, mapId: 'overworld' });

    const blocked = await sweepAfter('sewer-tunnel', world => { room(world, 'sewer-tunnel').type = 'mountain'; });
    expect(blocked).toMatchObject({ moved: 1, room: MANHOLE_ID, mapId: 'overworld' });
    expect(blocked.log).toContain('is blocked now');
  });

  it('judges nobody while the start room is blocked or two rooms share an id', async () => {
    const blockedStart = await sweepAfter(ORPHAN_ID, world => { room(world, MANHOLE_ID).type = 'mountain'; });
    expect(blockedStart).toMatchObject({ moved: 0, room: ORPHAN_ID });

    const twins = await sweepAfter(ORPHAN_ID, world => { room(world, 'sewer-tunnel').id = SEWER_ENTRANCE_ID; });
    expect(twins).toMatchObject({ moved: 0, room: ORPHAN_ID });
  });
});

describe('Arriving through a door', () => {
  const VISIT_ENTRANCE: QuestDefinition = {
    id: 'q_test_descend',
    name: 'Look Below',
    description: 'A test quest.',
    scope: 'solo',
    objectives: [{ kind: 'visit', tileId: SEWER_ENTRANCE_ID }],
    rewards: [],
  };

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('counts as a visit for quests, and a manual trip ends any route', async () => {
    const world = makeWorld();
    const content = createFakeContentStore(world, { [VISIT_ENTRANCE.id]: VISIT_ENTRANCE });
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice');
    const partyId = session.getPartyId()!;
    session.quests.accept(VISIT_ENTRANCE, { playerLevel: 1, partySize: 1 });

    expect(pm.partyBattles.handleMoveToRoom(partyId, 'sewer-tunnel', ['no_way_back'])).toEqual({ success: true });
    expect(pm.partyBattles.getPartyState(partyId)!.route?.doors).toBe(1);

    expect(pm.handleEnterTransition('alice', SEWER_ENTRANCE_ID).success).toBe(true);
    expect(pm.partyBattles.getPartyState(partyId)!.route).toBeUndefined();
    expect(session.quests.getProgress(VISIT_ENTRANCE.id)?.progress).toEqual([1]);
  });

  it('does not count a forced relocation as a visit', async () => {
    const world = makeWorld();
    const content = createFakeContentStore(world, { [VISIT_ENTRANCE.id]: VISIT_ENTRANCE });
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice');
    session.quests.accept(VISIT_ENTRANCE, { playerLevel: 1, partySize: 1 });

    pm.partyBattles.relocateParty(session.getPartyId()!, grids.getOrThrow('sewers').getTileById(SEWER_ENTRANCE_ID)!, 'sewers');
    expect(session.quests.getProgress(VISIT_ENTRANCE.id)?.progress).toEqual([0]);
  });
});

describe('A locked door of the party\'s room', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('names its room and the room it leads to, and the card lists the door\'s gate and the room\'s', async () => {
    const world = makeGatedWorld();
    world.tiles.find(t => t.id === SEWER_DEPTHS_ID)!.entryRequirements = { minLevel: 5, requiredQuestIds: [PERMIT_QUEST_ID] };
    const content = createFakeContentStore(world, { [PERMIT_QUEST_ID]: SEWER_PERMIT });
    const grids = new WorldGrids(content);
    const pm = new PlayerManager(grids, content, new GuildStore(), createFakeAccountStore(['alice']), createFakeStore());
    const session = await pm.login(createFakeWs(), 'alice');
    session.setClass('Knight');
    pm.ensureParty('alice');

    const result = pm.handleEnterTransition('alice', SEWER_DEPTHS_ID);
    if (result.success || !result.blocked) throw new Error('expected a gate refusal');
    expect(result.blocked).toMatchObject({ roomId: MANHOLE_ID, door: true, doorTileId: SEWER_DEPTHS_ID });
    expect(pm.lockForRefusal('alice', result.blocked)?.requirements.map(r => r.kind)).toEqual(['level', 'quest']);

    const target = { kind: 'door' as const, fromTileId: MANHOLE_ID, tileId: SEWER_VAULT_ID };
    expect(pm.handleInspectLock('alice', target, 10_000)?.lock).toMatchObject({
      roomId: MANHOLE_ID, door: true, doorTileId: SEWER_VAULT_ID, requirements: [{ kind: 'quest', questId: PERMIT_QUEST_ID, questName: 'Sewer Permit' }],
    });
    expect(pm.handleInspectLock('alice', { kind: 'door', fromTileId: MANHOLE_ID, tileId: SEWER_ENTRANCE_ID }, 20_000)?.lock).toBeNull();
  });
});
