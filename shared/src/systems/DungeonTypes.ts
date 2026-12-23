import type { EncounterTableEntry } from './ZoneTypes.js';
import type { ClassName } from './CharacterStats.js';
import type { ItemDefinition, ItemRarity } from './ItemTypes.js';
import type { GridShape } from './GridShape.js';
import type { DungeonRecordMetric } from './DungeonRecordTypes.js';
import { dungeonFloors, roguelikeProblems } from './RoguelikeTypes.js';
import type { RoguelikeRules, RoguelikeRunInfo, RoguelikeRunState } from './RoguelikeTypes.js';

// --- Types ---

export type DungeonGridShape = GridShape;

export interface DungeonReward {
  itemId: string;
  /** Drop chance (0..1). */
  chance: number;
  /** Minimum quantity awarded on drop. Defaults to 1. */
  minQty?: number;
  /** Maximum quantity awarded on drop. Defaults to 1. */
  maxQty?: number;
  /**
   * Restrict this reward to these classes — only members of a listed class roll
   * for it (omit/empty = any class). Lets a dungeon hand different loot to
   * different classes, e.g. a blade for Knights and a lute for Bards.
   */
  classRestriction?: ClassName[];
}

export interface DungeonFloor {
  /** 1-indexed floor number; floors are completed in order. */
  floorNumber: number;
  /** The grid random packs take on this floor. A placed encounter brings its own. The party's is always 3x3. */
  gridShape: DungeonGridShape;
  /** Weighted encounter table for combats on this floor. */
  encounterTable: EncounterTableEntry[];
  /** Marks this floor as a boss encounter (for future special handling). */
  isBoss?: boolean;
  /** Optional bonus drops awarded on floor clear, in addition to monster loot. */
  rewards?: DungeonReward[];
  /** 0 to 1: what this floor's monsters pay in XP. Absent pays in full. See `floorMonsterXp`. */
  xpFactor?: number;
  /** 0 to 1: what this floor's monsters pay in coin. Absent pays in full. */
  coinFactor?: number;
}

export function isValidFloorFactor(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export interface DungeonEntryRequirements {
  /** Minimum character level (inclusive). */
  minLevel?: number;
  /** Maximum character level (inclusive); useful for trial dungeons. */
  maxLevel?: number;
  /** Item every party member must hold (equipped or in inventory); an enhanced copy counts unless it is consumed. */
  requiredItemId?: string;
  /** Take one plain copy from each member's inventory on entry (e.g. ticket / sigil). */
  consumeRequiredItem?: boolean;
  /** Restrict to these classes only (omit/empty = any). */
  requiredClasses?: ClassName[];
  /** Minimum party size (inclusive). */
  minPartySize?: number;
  /** Maximum party size (inclusive); overrides global party cap when set. */
  maxPartySize?: number;
  /** Fewest different classes among the members entering (1-5); 5 = one of each. */
  minDistinctClasses?: number;
  /** Most different classes among the members entering (1-5); 1 = everyone the same class. */
  maxDistinctClasses?: number;
}

export const DISTINCT_CLASS_LIMITS = { min: 1, max: 5 } as const;

/** Problems with a Trial's distinct-class rule: whole numbers 1-5, min <= max, and a party that can meet it. */
export function distinctClassProblems(req: DungeonEntryRequirements | undefined): string[] {
  if (!req) return [];
  const problems: string[] = [];
  for (const key of ['minDistinctClasses', 'maxDistinctClasses'] as const) {
    const value: unknown = req[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < DISTINCT_CLASS_LIMITS.min || value > DISTINCT_CLASS_LIMITS.max) {
      problems.push(`entryRequirements.${key} must be a whole number from ${DISTINCT_CLASS_LIMITS.min} to ${DISTINCT_CLASS_LIMITS.max}, or omitted (got ${String(value)}).`);
    }
  }
  if (problems.length > 0) return problems;
  const { minDistinctClasses: min, maxDistinctClasses: max, maxPartySize, requiredClasses } = req;
  if (min === undefined) return problems;
  if (max !== undefined && min > max) {
    problems.push(`entryRequirements.minDistinctClasses (${min}) must not be above maxDistinctClasses (${max}).`);
  }
  if (typeof maxPartySize === 'number' && min > maxPartySize) {
    problems.push(`entryRequirements.minDistinctClasses (${min}) must not be above maxPartySize (${maxPartySize}): no party could enter.`);
  }
  const allowedClasses = new Set(requiredClasses ?? []).size;
  if (allowedClasses > 0 && min > allowedClasses) {
    problems.push(`entryRequirements.minDistinctClasses (${min}) must not be above the ${allowedClasses} allowed in requiredClasses: no party could enter.`);
  }
  return problems;
}

/** Player-facing line for a Trial's distinct-class rule, or null when it has none. */
export function distinctClassRuleText(req: DungeonEntryRequirements | undefined): string | null {
  const min = req?.minDistinctClasses === DISTINCT_CLASS_LIMITS.min ? undefined : req?.minDistinctClasses;
  const max = req?.maxDistinctClasses === DISTINCT_CLASS_LIMITS.max ? undefined : req?.maxDistinctClasses;
  if (min === undefined && max === undefined) return null;
  if (max === 1) return 'Everyone the same class';
  if (min === DISTINCT_CLASS_LIMITS.max) return 'One of each class';
  if (min !== undefined && max !== undefined) {
    return min === max ? `Exactly ${min} different classes` : `${min}–${max} different classes`;
  }
  if (min !== undefined) return `At least ${min} different classes`;
  return `At most ${max} different classes`;
}

export interface DungeonDefinition {
  id: string;
  name: string;
  /** Short flavor text shown to players before entry. */
  description?: string;
  /** Sequential floors in completion order. Empty on a roguelike dungeon: read them with `dungeonFloors` or `runFloors`. */
  floors: DungeonFloor[];
  /** Draws other floors on every run, with boons between them, and pays coins and items only to a party that finishes. */
  roguelike?: RoguelikeRules;
  /** Optional gating conditions for entry. */
  entryRequirements?: DungeonEntryRequirements;
  /** Bonus item rewards granted on the first ever clear, per player. */
  firstClearRewards?: DungeonReward[];
  /** Flat XP granted once per player on the first ever clear. */
  firstClearXp?: number;
  /** Flat gold granted once per player on the first ever clear. */
  firstClearGold?: number;
  /** Which records are kept and shown. Absent keeps them all; empty keeps none. */
  records?: DungeonRecordMetric[];
}

// --- Seed data (used as defaults when data files don't exist) ---

export const SEED_DUNGEONS: Record<string, DungeonDefinition> = {
  crystal_caves_trial: {
    id: 'crystal_caves_trial',
    name: 'Crystal Caves Trial',
    description: 'A three-floor dive into the Crystal Caves, ending at the Goblin Chieftain. Bring a group.',
    floors: [
      {
        floorNumber: 1,
        gridShape: { cols: 3, rows: 3 },
        encounterTable: [{ encounterId: 'crystal_caves_goblins', weight: 1 }],
      },
      {
        floorNumber: 2,
        gridShape: { cols: 3, rows: 3 },
        encounterTable: [{ encounterId: 'crystal_caves_wolves', weight: 1 }],
      },
      {
        floorNumber: 3,
        gridShape: { cols: 3, rows: 3 },
        encounterTable: [{ encounterId: 'goblin_chieftain_court', weight: 1 }],
        isBoss: true,
      },
    ],
    entryRequirements: {
      minLevel: 5,
      minPartySize: 1,
      maxPartySize: 5,
    },
  },
};

// --- Runtime types (server → client) ---

/**
 * Live state of a party's active dungeon run, surfaced to the client so it can
 * render the in-dungeon HUD (floor progress, leave button). Absent when the
 * party is on the overworld.
 */
export interface DungeonRunInfo {
  dungeonId: string;
  name: string;
  /** 1-indexed current floor. */
  floor: number;
  /** Total number of floors in the dungeon. */
  totalFloors: number;
  /** Whether the current floor is flagged as a boss floor. */
  isBossFloor: boolean;
  /** Only in a roguelike dungeon. */
  roguelike?: RoguelikeRunInfo;
}

/** How a run ended, for the run's result card. A run the party walked out of gets none. */
export type DungeonRunOutcome = 'cleared' | 'ejected';

export interface DungeonLootItem {
  itemId: string;
  name: string;
  rarity: ItemRarity;
  quantity: number;
}

export interface DungeonLoot {
  xp: number;
  gold: number;
  items: DungeonLootItem[];
}

/** What one member got from a finished run. See docs/architecture/client.md → Dungeons (client). */
export interface DungeonRunResult {
  id: string;
  dungeonId: string;
  name: string;
  outcome: DungeonRunOutcome;
  floorsCleared: number;
  totalFloors: number;
  /** Absent when the server restarted during the run; `loot` then counts only from the restart. */
  durationMs?: number;
  /** Monster drops, fight pay and floor rewards. */
  loot: DungeonLoot;
  /** Present only on this player's first clear of the dungeon. */
  firstClear?: DungeonLoot;
  /** The dungeon keeps records worth a look. */
  records?: true;
  /** A roguelike run that was lost: what it would have paid. */
  lostPot?: Omit<DungeonLoot, 'xp'>;
}

/** A party's run through a dungeon; mirrored onto every member's save. */
export interface DungeonRunState {
  dungeonId: string;
  /** 0-based index into the run's floors: see `runFloors`. */
  currentFloorIndex: number;
  /** Overworld room the party returns to on completion, wipe, or bail-out. */
  entrance: { col: number; row: number };
  /** Only in a roguelike dungeon. */
  roguelike?: RoguelikeRunState;
}

/** Per-member info needed to evaluate dungeon entry requirements. */
export interface DungeonEntryMemberInfo {
  username: string;
  level: number;
  className: ClassName;
  /**
   * Whether this member satisfies the dungeon's `requiredItemId` (if any).
   * The caller decides the exact semantics — a plain copy in the inventory when
   * the item is consumed on entry, otherwise any copy (`holdsAnyCopy`).
   */
  hasRequiredItem: boolean;
}

// --- Functions ---

/** Look up a dungeon by ID. Returns undefined if not found. */
export function getDungeon(
  dungeonId: string,
  dungeons: Record<string, DungeonDefinition>,
): DungeonDefinition | undefined {
  return dungeons[dungeonId];
}

export type DungeonEntryItem = Pick<ItemDefinition, 'name' | 'equipSlot'>;

/** Whether entry uses up an item that can also be worn or enhanced, so players must be told which copy it takes. */
export function takesPlainCopy(req: DungeonEntryRequirements, item: Pick<ItemDefinition, 'equipSlot'>): boolean {
  return !!req.consumeRequiredItem && !!item.equipSlot;
}

/**
 * Validate whether a party may enter a dungeon. Returns a human-readable
 * rejection reason, or `null` if entry is allowed. Pure and deterministic so
 * it can be unit-tested and reused on both client (preview eligibility) and
 * server (authoritative gate). `requiredItem` words the item refusal.
 */
export function validateDungeonEntry(
  dungeon: DungeonDefinition,
  members: DungeonEntryMemberInfo[],
  requiredItem?: DungeonEntryItem,
): string | null {
  if (dungeonFloors(dungeon).length === 0 || roguelikeProblems(dungeon).length > 0) {
    return 'This dungeon is not ready yet.';
  }
  if (members.length === 0) {
    return 'You need a party to enter.';
  }

  const req = dungeon.entryRequirements;
  if (!req) return null;

  const partySize = members.length;
  if (req.minPartySize !== undefined && partySize < req.minPartySize) {
    return `Need at least ${req.minPartySize} party member${req.minPartySize === 1 ? '' : 's'} to enter.`;
  }
  if (req.maxPartySize !== undefined && partySize > req.maxPartySize) {
    return `Party too large — this dungeon allows at most ${req.maxPartySize}.`;
  }
  const distinctClasses = new Set(members.map(m => m.className)).size;
  if (req.maxDistinctClasses !== undefined && distinctClasses > req.maxDistinctClasses) {
    return req.maxDistinctClasses === 1
      ? 'Everyone in the party must be the same class to enter.'
      : `Too many different classes — this dungeon allows at most ${req.maxDistinctClasses}.`;
  }
  if (req.minDistinctClasses !== undefined && distinctClasses < req.minDistinctClasses) {
    return req.minDistinctClasses >= DISTINCT_CLASS_LIMITS.max
      ? 'The party needs one of each class to enter.'
      : `The party needs at least ${req.minDistinctClasses} different classes to enter.`;
  }

  for (const m of members) {
    if (req.minLevel !== undefined && m.level < req.minLevel) {
      return `${m.username} must be at least level ${req.minLevel} to enter.`;
    }
    if (req.maxLevel !== undefined && m.level > req.maxLevel) {
      return `${m.username} is above the level cap (${req.maxLevel}) for this dungeon.`;
    }
    if (req.requiredClasses && req.requiredClasses.length > 0 && !req.requiredClasses.includes(m.className)) {
      return `${m.username}'s class cannot enter this dungeon.`;
    }
    if (req.requiredItemId && !m.hasRequiredItem) {
      const itemLabel = requiredItem?.name ?? 'a required item';
      if (requiredItem && takesPlainCopy(req, requiredItem)) {
        return `${m.username} needs a plain ${itemLabel} in their bags to enter. A worn or enhanced one doesn't count.`;
      }
      return `${m.username} needs ${itemLabel} to enter.`;
    }
  }

  return null;
}

/**
 * Whether a reward is available to a given class. Unrestricted rewards (no
 * `classRestriction`, or an empty list) apply to everyone; a null className
 * (characterless) only matches unrestricted rewards.
 */
export function rewardAppliesToClass(reward: DungeonReward, className: ClassName | null): boolean {
  if (!reward.classRestriction || reward.classRestriction.length === 0) return true;
  return className !== null && reward.classRestriction.includes(className);
}

/**
 * Roll a dungeon reward table into concrete item grants. Each reward drops
 * independently at its `chance` (0..1), with a quantity in `[minQty, maxQty]`
 * (both default to 1). `rng` is injectable for deterministic tests. Filter the
 * table with `rewardAppliesToClass` first if class-restricted rewards apply.
 */
export function rollDungeonRewards(
  rewards: DungeonReward[] | undefined,
  rng: () => number = Math.random,
): { itemId: string; quantity: number }[] {
  if (!rewards || rewards.length === 0) return [];
  const granted: { itemId: string; quantity: number }[] = [];
  for (const reward of rewards) {
    if (rng() < reward.chance) {
      const min = reward.minQty ?? 1;
      const max = Math.max(min, reward.maxQty ?? min);
      const quantity = min + Math.floor(rng() * (max - min + 1));
      if (quantity > 0) granted.push({ itemId: reward.itemId, quantity });
    }
  }
  return granted;
}
