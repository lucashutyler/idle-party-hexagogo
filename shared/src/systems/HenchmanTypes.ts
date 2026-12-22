import type { ClassName, DamageType } from './CharacterStats.js';
import type { PartyGridPosition } from './SocialTypes.js';
import type { SkillDefinition } from './SkillTypes.js';
import type { PartyCombatantInit } from './CombatEngine.js';

/** A hireable NPC party member, authored as content. See docs/architecture/content.md. */
export interface HenchmanDefinition {
  id: string;
  name: string;
  description?: string;
  /** Combat archetype — drives engine class checks; never shown to players. */
  className: ClassName;
  /** Combat treats it as a derived level: no level-gap scaling, but it judges mitigation like a player level. */
  level: number;
  maxHp: number;
  baseDamage: number;
  /** Overrides the archetype's damage type when set. */
  damageType?: DamageType;
  skillIds: string[];
  emoji: string;
  /** Photo URL; falls back to `emoji`. */
  artworkUrl?: string;
}

/** A henchman a party currently holds. */
export interface HiredHenchman {
  /** Unique per hire; `henchmanId` is the definition, unique within a party but not across parties. */
  instanceId: string;
  henchmanId: string;
  gridPosition: PartyGridPosition;
  /** Map the hire was made on — the party leaving it dismisses the henchman. */
  mapId: string;
  /** Below: resolved from live content by the server at send time, never stored. */
  name?: string;
  emoji?: string;
  artworkUrl?: string;
  level?: number;
}

/** A henchman offered by a shop, resolved for the hire list. */
export interface HenchmanOffer {
  henchmanId: string;
  name: string;
  description?: string;
  emoji: string;
  artworkUrl?: string;
  level: number;
  maxHp: number;
  baseDamage: number;
  /** Why this hire can't join the player's party or fight for it right now. */
  levelLimitReason?: string;
}

/** A hire may stand at most this many levels above the highest human in the party. */
export const HIRE_LEVEL_LIMIT = 5;

export function isHireWithinLevelLimit(hireLevel: number, highestHumanLevel: number): boolean {
  return !(hireLevel > highestHumanLevel + HIRE_LEVEL_LIMIT);
}

/** The player-facing reason for a hire over the line. */
export function hireLevelLimitText(hireLevel: number, highestHumanLevel: number): string {
  return `Level ${hireLevel} is more than ${HIRE_LEVEL_LIMIT} levels above your party's highest member (level ${highestHumanLevel}).`;
}

/**
 * Combat display names for a party's henchmen, in roster order.
 * `reserved` must carry the party's real usernames — a henchman sharing a combatant name corrupts targeting.
 */
export function henchmanDisplayNames(names: string[], reserved: readonly string[] = []): string[] {
  const used = new Set<string>(reserved);
  return names.map(name => {
    let candidate = name;
    let n = 1;
    while (used.has(candidate)) {
      n += 1;
      candidate = `${name} #${n}`;
    }
    used.add(candidate);
    return candidate;
  });
}

/** Build the combatant a henchman fights as. Must never throw — it runs inside battle creation. */
export function buildHenchmanCombatant(
  def: HenchmanDefinition,
  hired: Pick<HiredHenchman, 'gridPosition'>,
  resolveSkill: (id: string) => SkillDefinition | undefined,
  displayName: string,
  attack?: SkillDefinition,
): PartyCombatantInit {
  const equippedSkills: (SkillDefinition | null)[] = def.skillIds.map(id => resolveSkill(id) ?? null);
  const maxHp = Math.max(1, Math.floor(def.maxHp));

  return {
    username: displayName,
    isHenchman: true,
    maxHp,
    currentHp: maxHp,
    baseDamage: Math.max(0, Math.floor(def.baseDamage)),
    playerDamageType: def.damageType ?? 'physical',
    gridPosition: hired.gridPosition,
    className: def.className,
    level: def.level,
    equippedSkills,
    ...(attack ? { attack } : {}),
    attackCount: 0,
    dots: [],
    hots: [],
    damageShield: 0,
    debuffs: [],
    consecutiveHits: 0,
    lastTargetId: '',
    hasResurrected: false,
    martyrBonus: 0,
    activeSkillCount: 0,
  };
}

/** `ContentStore` seeds this only when `NODE_ENV !== 'production'`. */
export const SEED_HENCHMEN: Record<string, HenchmanDefinition> = {
  test_sellsword: {
    id: 'test_sellsword',
    name: 'Test Sellsword',
    description: 'A placeholder hire. Delete me once real henchmen exist.',
    className: 'Knight',
    level: 3,
    maxHp: 80,
    baseDamage: 6,
    skillIds: [],
    emoji: '🗡️',
  },
};
