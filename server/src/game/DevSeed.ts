/**
 * Dev-only seeding for content (zones + tiles) and bots (accounts +
 * player saves). Runs from GameLoop.init when NODE_ENV !== 'production'.
 *
 * Two seed passes, both idempotent:
 *   1. seedDevContent — merges 20 generated zones + ~1000 tiles (plus the
 *      zone-scaled monsters, encounters and the raid dungeon) into
 *      ContentStore. A world that has the marker zone, no v3 definition at
 *      all and a zone still on its untouched v2 table predates v3 and is
 *      upgraded once without clobbering edits; any other seeded world is left
 *      alone. Tiles that collide with existing coords are skipped too.
 *   2. seedDevPlayers — creates 100 verified accounts (bot_001..100),
 *      assigns each a class/level/position/party, and persists their
 *      saves to disk. Skipped if even one bot's save already exists,
 *      to avoid blowing away dev state on restart.
 *
 * Player saves are dropped onto disk; `GameLoop.init` then calls
 * `store.loadAll()` and `restoreFromSaveData()` as usual, which builds
 * the in-memory sessions + parties for us. The bots appear as other
 * players on the map because PlayerManager builds its rosters from
 * `this.sessions` — connection isn't required.
 */

import {
  generateDevWorld,
  DEV_ZONE_PREFIX,
  DEV_SEED_MARKER_ZONE_ID,
  DEV_MIXED_ENCOUNTER_ID,
  DEV_RAID_DUNGEON_ID,
  ALL_CLASS_NAMES,
  type ClassName,
  type DevWorldOutput,
  type EncounterTableEntry,
  type WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import type { GameStateStore, PlayerSaveData } from './GameStateStore.js';
import type { AccountStore } from '../auth/AccountStore.js';

const DEV_BOT_COUNT = 100;
export const DEV_BOT_EMAIL_DOMAIN = '@dev.local';
const DEV_PARTY_SEED = 7919;
const DEV_PLAYER_SEED = 1337;
/** What the v2 generator (seed 1) put where the v3 raid entrance now goes. */
const V2_RAID_ENTRANCE = { name: 'Misted Holt', type: 'plains' };

/**
 * Mirror of the shared mulberry32 PRNG so server-side seeding is
 * deterministic too. Different seed values for content vs. players so
 * the two streams can be tuned independently.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Merge the procedurally-generated dev world (zones, rooms, zone-scaled monsters,
 * encounters, raid) into the content store, or upgrade a v2 dev world once.
 * True when content changed.
 */
export async function seedDevContent(content: ContentStore): Promise<boolean> {
  const t0 = performance.now();
  if (content.getDungeon(DEV_RAID_DUNGEON_ID)) {
    console.log('[DevSeed] Dev world already seeded — skipping.');
    return false;
  }
  const generated = generateDevWorld({ seed: 1 });
  const { zones, tiles, encounters, monsters, dungeons, cutscenes } = generated;
  if (content.getZone(DEV_SEED_MARKER_ZONE_ID)) {
    if (!isUntouchedV2World(content, generated)) {
      console.log('[DevSeed] Dev world already seeded — skipping.');
      return false;
    }
    const zoneTables = zones
      .filter(z => isUntouchedLegacyTable(content.getZone(z.id)?.encounterTable))
      .map(z => ({ zoneId: z.id, encounterTable: z.encounterTable }));
    const entrance = raidEntranceUpgrade(content, tiles);
    const changes = await content.upgradeSeedContent({
      encounters,
      monsters,
      dungeons,
      cutscenes,
      zoneTables,
      tiles: entrance ? [entrance] : [],
    });
    console.log(changes > 0
      ? `[DevSeed] Upgraded existing dev world (${changes} changes).`
      : '[DevSeed] Dev world already seeded — skipping.');
    return changes > 0;
  }
  await content.mergeSeedContent(zones, tiles, { encounters, monsters, dungeons, cutscenes });
  console.log(
    `[DevSeed] Merged ${zones.length} dev zones + ${tiles.length} dev tiles in ` +
    `${(performance.now() - t0).toFixed(1)}ms.`,
  );
  return true;
}

/**
 * Persist 100 bot player saves to disk and register their accounts.
 * Idempotent — skipped if bot_001 already has a save (we assume the
 * whole batch is present together).
 *
 * Returns the saves we wrote so the caller can optionally feed them
 * straight into `restoreFromSaveData` without a second disk read.
 */
export async function seedDevPlayers(
  store: GameStateStore,
  accounts: AccountStore,
  contentTiles: WorldTileDefinition[],
): Promise<PlayerSaveData[]> {
  // Idempotency probe: if bot_001 is already on disk, assume the whole
  // batch was previously seeded. Cheaper than reading 100 files.
  const probe = await store.load(botUsername(1));
  if (probe) {
    console.log('[DevSeed] Bots already seeded — skipping.');
    return [];
  }

  // Only place bots on traversable tiles inside dev zones — putting
  // them on production tiles would crowd the starting island.
  const traversableDevTiles = contentTiles.filter(t =>
    t.zone.startsWith('dev_') && isLikelyTraversable(t.type),
  );
  if (traversableDevTiles.length === 0) {
    console.warn('[DevSeed] No dev tiles found — skipping bot seed.');
    return [];
  }

  const t0 = performance.now();
  const partyAssignments = assignParties(DEV_BOT_COUNT, mulberry32(DEV_PARTY_SEED));
  const rng = mulberry32(DEV_PLAYER_SEED);
  const saves: PlayerSaveData[] = [];

  for (let i = 1; i <= DEV_BOT_COUNT; i++) {
    const username = botUsername(i);
    const email = `${username}${DEV_BOT_EMAIL_DOMAIN}`;
    const acct = await accounts.createAccount(email);
    await accounts.setVerified(email);
    if (!acct.username) {
      const result = await accounts.setUsername(email, username);
      if (!result.success) {
        // Username collision — could happen if a real player already
        // grabbed `bot_NNN`. Skip this bot.
        console.warn(`[DevSeed] Couldn't claim username ${username}: ${result.error}`);
        continue;
      }
    }

    const className = ALL_CLASS_NAMES[i % ALL_CLASS_NAMES.length];
    const level = 1 + Math.floor(rng() * 30);
    // Party members share a starting tile so they look grouped on the
    // map. Pick the tile from the first member's draw.
    const party = partyAssignments[i - 1];
    const tile = traversableDevTiles[
      Math.floor(mulberry32(party.partyHash).call(null) * traversableDevTiles.length)
    ];

    saves.push(buildBotSave({ username, className, level, tile, party }));
  }

  await store.saveAll(saves);
  console.log(
    `[DevSeed] Seeded ${saves.length} bots across ${countParties(saves)} parties ` +
    `in ${(performance.now() - t0).toFixed(1)}ms.`,
  );
  return saves;
}

// ─── Helpers ──────────────────────────────────────────────────────

/** Still v2: a zone keeps its v2 table (the upgrade replaces every one) and no v3 dungeon or encounter exists. */
function isUntouchedV2World(content: ContentStore, generated: DevWorldOutput): boolean {
  const hasV3 = generated.dungeons.some(d => content.getDungeon(d.id))
    || generated.encounters.some(e => e.id.startsWith(DEV_ZONE_PREFIX) && content.getEncounter(e.id));
  return !hasV3 && generated.zones.some(z => isUntouchedLegacyTable(content.getZone(z.id)?.encounterTable));
}

/** A v2 dev zone table nobody edited: exactly the shared mixed encounter at weight 1. */
function isUntouchedLegacyTable(table: EncounterTableEntry[] | undefined): boolean {
  return table?.length === 1 && table[0].encounterId === DEV_MIXED_ENCOUNTER_ID && table[0].weight === 1;
}

/**
 * The generated raid entrance, when the live room at its position is still the plain v2 room
 * (same GUID, zone, name and type, nothing linked or gated). Null when it was edited or already links.
 */
function raidEntranceUpgrade(content: ContentStore, generatedTiles: WorldTileDefinition[]): WorldTileDefinition | null {
  const generated = generatedTiles.find(t => t.dungeonId === DEV_RAID_DUNGEON_ID);
  if (!generated) return null;
  const live = content.getWorld().tiles.find(t => t.mapId === generated.mapId && t.col === generated.col && t.row === generated.row);
  const untouched = !!live
    && live.id === generated.id
    && live.zone === generated.zone
    && live.name === V2_RAID_ENTRANCE.name
    && live.type === V2_RAID_ENTRANCE.type
    && !live.dungeonId && !live.shopId && !live.npcId && !live.requiredItemId
    && !live.encounterTable && !live.entryRequirements && !live.transitions?.length && !live.waypoint && !live.inn && !live.worldGate && !live.homePlanIds && !live.harvest && !live.defendable;
  return untouched ? generated : null;
}

function botUsername(n: number): string {
  return `bot_${String(n).padStart(3, '0')}`;
}

/**
 * Tile types that are traversable in the production tile catalog.
 * Kept local so the seeder doesn't need to depend on ContentStore's
 * tile-type map (which is mid-rebuild during init).
 */
function isLikelyTraversable(type: string): boolean {
  return type === 'plains' || type === 'forest' || type === 'town' ||
    type === 'dungeon' || type === 'desert' || type === 'lava_field' ||
    type === 'beach';
}

interface PartyAssignment {
  partyId: string;
  /** Position 0-8 on the 3×3 grid (4 = center → owner). */
  gridPosition: number;
  role: 'owner' | 'leader' | 'member';
  /** Hash unique per party, fed back into the PRNG so all members of a
   *  party land on the same tile. */
  partyHash: number;
}

/**
 * Group `count` bots into uniformly-random parties of 1-5. Each party
 * size is picked with equal probability (20% each); the last party
 * gets clamped to whatever's left so total members lands at `count`.
 * Mirrors the "always in a party" invariant — every bot ends up in
 * exactly one party.
 */
function assignParties(count: number, rng: () => number): PartyAssignment[] {
  const out: PartyAssignment[] = [];
  let bot = 0;
  let partyIndex = 0;
  while (bot < count) {
    const remaining = count - bot;
    // Uniform 1..5, then clamp so we don't overshoot the bot count.
    let size = 1 + Math.floor(rng() * 5);
    size = Math.min(size, remaining);

    const partyId = `seed_party_${String(partyIndex).padStart(3, '0')}`;
    // Stable hash per party so all members land on the same tile.
    const partyHash = (partyIndex * 0x9e3779b9) >>> 0;
    for (let m = 0; m < size; m++) {
      out.push({
        partyId,
        gridPosition: m === 0 ? 4 : firstFreeGridSlot(m),
        role: m === 0 ? 'owner' : 'member',
        partyHash,
      });
      bot++;
    }
    partyIndex++;
  }
  return out;
}

/** 3×3 grid positions in fill order (center first, then ring around). */
const GRID_FILL_ORDER = [4, 1, 7, 3, 5, 0, 2, 6, 8] as const;
function firstFreeGridSlot(memberIndex: number): number {
  return GRID_FILL_ORDER[memberIndex % GRID_FILL_ORDER.length];
}

function countParties(saves: PlayerSaveData[]): number {
  return new Set(saves.map(s => s.partyId).filter(Boolean)).size;
}

interface BuildBotOpts {
  username: string;
  className: ClassName;
  level: number;
  tile: WorldTileDefinition;
  party: PartyAssignment;
}

/** Minimal-but-valid PlayerSaveData for a bot. */
function buildBotSave(o: BuildBotOpts): PlayerSaveData {
  return {
    username: o.username,
    battleCount: 0,
    combatLog: [],
    // Only the bot's current tile is in their unlocked set — they look
    // like a fresh player who happens to be standing in a dev zone.
    unlockedKeys: [o.tile.id],
    position: { col: o.tile.col, row: o.tile.row },
    target: null,
    movementQueue: [],
    character: {
      className: o.className,
      level: o.level,
      xp: 0,
      gold: 0,
      inventory: {},
      equipment: {},
    },
    friends: [],
    outgoingFriendRequests: [],
    blockedUsers: {},
    guildId: null,
    partyId: o.party.partyId,
    partyRole: o.party.role,
    partyGridPosition: o.party.gridPosition,
    chatHistory: [],
    mailbox: [],
    activeQuests: [],
    completedQuests: [],
    weeklyCompletions: {},
  };
}
