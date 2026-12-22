import type { EquipSlot, ItemDefinition } from './ItemTypes.js';
import { ELEMENT_RESIST_FIELDS } from './Elements.js';
import { STATUS_RESIST_FIELDS } from './StatusResist.js';

/** What an item is made of: decides which class can upgrade it. See docs/architecture/content.md → Enhancements. */
export type ItemMaterial = 'metal' | 'leather' | 'wood' | 'cloth' | 'jewelry';

export const ITEM_MATERIALS: ItemMaterial[] = ['metal', 'leather', 'wood', 'cloth', 'jewelry'];

export const MAX_UPGRADE_LEVEL = 3;
/** Each upgrade level adds this share of the base item's stats, at least 1 to any stat above 0. */
export const UPGRADE_STAT_SHARE = 0.1;
/** Each upgrade level adds this share of the base item's sell value. */
const UPGRADE_VALUE_SHARE = 0.25;
/** Share of a socketed gem's or an enchant's own value a variant sells for on top. */
const INSERT_VALUE_SHARE = 0.5;

const KEY_SEP = '~';
const SOCKET_SEP = ',';
const EMPTY_SOCKET = '_';

/** Characters an item id may not contain, because variant keys use them. */
export const RESERVED_ITEM_ID_CHARS = [KEY_SEP, SOCKET_SEP];

/** One copy's modifiers on top of its base item. */
export interface ItemVariantParts {
  baseId: string;
  /** 0 to MAX_UPGRADE_LEVEL. */
  upgrade: number;
  /** One entry per opened socket: the gem's item id, or null while empty. */
  sockets: (string | null)[];
  enchantId: string | null;
  /** A crafted teleport rune: the id of the room it leads to. */
  destinationTileId?: string;
}

const SOCKETS_BY_SLOT: Partial<Record<EquipSlot, number>> = { mainhand: 2, twohanded: 2, chest: 2 };

export function maxSocketsFor(def: ItemDefinition): number {
  if (!def.equipSlot) return 0;
  return SOCKETS_BY_SLOT[def.equipSlot] ?? 1;
}

export function plainVariant(baseId: string): ItemVariantParts {
  return { baseId, upgrade: 0, sockets: [], enchantId: null };
}

export function isVariantKey(key: string): boolean {
  return typeof key === 'string' && key.includes(KEY_SEP);
}

/** The base item id of a plain id or a variant key. */
export function baseItemId(key: string): string {
  if (typeof key !== 'string') return key;
  const at = key.indexOf(KEY_SEP);
  return at < 0 ? key : key.slice(0, at);
}

const ROOM_ID = /^[\w-]{1,64}$/;

/** The key of a teleport rune made for `roomId`. Null for an id a key can't hold. */
export function runeKey(baseId: string, roomId: string): string | null {
  return ROOM_ID.test(roomId) ? buildItemKey({ ...plainVariant(baseId), destinationTileId: roomId }) : null;
}

/** What is wrong with an item's `rune` field, from untrusted input. */
export function runeProblems(item: Partial<Record<keyof ItemDefinition, unknown>>): string[] {
  if (item.rune === undefined) return [];
  if (item.rune !== true) return ['rune must be true, or left out.'];
  const others = (['equipSlot', 'potion', 'elixir', 'teachesRecipeId', 'portal', 'socketable', 'enchantment'] as const).filter(field => item[field]);
  return others.length > 0 ? [`can't be a teleport rune and have ${others.join(', ')} too.`] : [];
}

/** Canonical key: base id, then `~uN`, `~s<gem|_>,…`, `~e<id>` and `~t<room id>` for whatever the copy has. */
export function buildItemKey(parts: ItemVariantParts): string {
  let key = parts.baseId;
  if (parts.upgrade > 0) key += `${KEY_SEP}u${parts.upgrade}`;
  if (parts.sockets.length > 0) key += `${KEY_SEP}s${parts.sockets.map(g => g ?? EMPTY_SOCKET).join(SOCKET_SEP)}`;
  if (parts.enchantId) key += `${KEY_SEP}e${parts.enchantId}`;
  if (parts.destinationTileId) key += `${KEY_SEP}t${parts.destinationTileId}`;
  return key;
}

/** Null when the key is malformed. A plain id parses to a variant with no modifiers. */
export function parseItemKey(key: string): ItemVariantParts | null {
  if (typeof key !== 'string' || key.length === 0) return null;
  const [baseId, ...segments] = key.split(KEY_SEP);
  if (!baseId) return null;
  const parts = plainVariant(baseId);
  for (const segment of segments) {
    const tag = segment[0];
    const body = segment.slice(1);
    if (tag === 'u') {
      const level = Number(body);
      if (!Number.isInteger(level) || level < 1 || level > MAX_UPGRADE_LEVEL) return null;
      parts.upgrade = level;
    } else if (tag === 's') {
      if (!body) return null;
      parts.sockets = body.split(SOCKET_SEP).map(g => (g === EMPTY_SOCKET ? null : g));
      if (parts.sockets.some(g => g === '')) return null;
    } else if (tag === 'e') {
      if (!body) return null;
      parts.enchantId = body;
    } else if (tag === 't') {
      if (!ROOM_ID.test(body)) return null;
      parts.destinationTileId = body;
    } else {
      return null;
    }
  }
  return parts;
}

function upgradeStep(stat: number): number {
  return stat > 0 ? Math.max(1, Math.round(stat * UPGRADE_STAT_SHARE)) : 0;
}

type StatField = 'bonusAttackMin' | 'bonusAttackMax' | 'damageReductionMin' | 'damageReductionMax' | 'magicReductionMin' | 'magicReductionMax';
const STAT_FIELDS: StatField[] = ['bonusAttackMin', 'bonusAttackMax', 'damageReductionMin', 'damageReductionMax', 'magicReductionMin', 'magicReductionMax'];

/** An item table for helpers that index by id, resolving variant keys on read. */
export function itemTableOf(find: (id: string) => ItemDefinition | undefined): Record<string, ItemDefinition> {
  const read = (key: string | symbol): ItemDefinition | undefined => (typeof key === 'string' ? find(key) : undefined);
  return new Proxy({} as Record<string, ItemDefinition>, {
    get: (_target, key) => read(key),
    has: (_target, key) => read(key) !== undefined,
    getOwnPropertyDescriptor: (_target, key) => {
      const value = read(key);
      return value ? { value, writable: false, enumerable: false, configurable: true } : undefined;
    },
  });
}

/**
 * The effective definition of one copy: base stats raised by its upgrade, plus its gems and enchant.
 * A gem or enchant missing from content is skipped, never fatal. Undefined for an unknown base,
 * a malformed key, modifiers on an item that can't be equipped, or a destination on one that isn't a rune.
 */
export function resolveItemVariant(
  key: string,
  lookup: (id: string) => ItemDefinition | undefined,
): ItemDefinition | undefined {
  const parts = parseItemKey(key);
  if (!parts) return undefined;
  const base = lookup(parts.baseId);
  if (!base) return undefined;
  if (!isVariantKey(key)) return base;
  if (parts.destinationTileId) {
    return base.rune && key === runeKey(base.id, parts.destinationTileId) ? { ...base, id: key, variant: parts } : undefined;
  }
  if (!base.equipSlot || parts.sockets.length > maxSocketsFor(base)) return undefined;

  const def: ItemDefinition = { ...base, id: key, variant: parts };
  if (parts.upgrade > 0) def.name = `${base.name} +${parts.upgrade}`;
  for (const field of STAT_FIELDS) {
    const stat = base[field] ?? 0;
    if (stat > 0) def[field] = stat + upgradeStep(stat) * parts.upgrade;
  }

  let value = (base.value ?? 1) * (1 + UPGRADE_VALUE_SHARE * parts.upgrade);
  const inserts = [...parts.sockets.filter((g): g is string => !!g), ...(parts.enchantId ? [parts.enchantId] : [])];
  const granted = [...(base.grantedSkillIds ?? [])];
  for (const id of inserts) {
    const extra = lookup(id);
    if (!extra) continue;
    for (const field of STAT_FIELDS) {
      const add = extra[field] ?? 0;
      if (add !== 0) def[field] = (def[field] ?? 0) + add;
    }
    for (const field of [...STATUS_RESIST_FIELDS, ...ELEMENT_RESIST_FIELDS]) {
      const add = extra[field] ?? 0;
      if (add > 0) def[field] = (def[field] ?? 0) + add;
    }
    value += (extra.value ?? 0) * INSERT_VALUE_SHARE;
    for (const skillId of extra.grantedSkillIds ?? []) {
      if (!granted.includes(skillId)) granted.push(skillId);
    }
  }
  if (granted.length > 0) def.grantedSkillIds = granted;
  def.value = Math.floor(value);
  return def;
}

/** Player-facing lines for a variant's modifiers, e.g. "Sockets: Ruby, empty". */
export function describeVariant(def: ItemDefinition, lookup: (id: string) => ItemDefinition | undefined): string[] {
  const parts = def.variant;
  if (!parts) return [];
  const lines: string[] = [];
  if (parts.upgrade > 0) lines.push(`Upgraded +${parts.upgrade}`);
  if (parts.sockets.length > 0) {
    const names = parts.sockets.map(g => (g ? lookup(g)?.name ?? g : 'empty'));
    lines.push(`Sockets: ${names.join(', ')}`);
  }
  if (parts.enchantId) lines.push(`Enchant: ${lookup(parts.enchantId)?.name ?? parts.enchantId}`);
  return lines;
}
