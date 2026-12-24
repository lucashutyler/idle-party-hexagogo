import type { SkillDefinition } from './SkillTypes.js';
import type { ElixirEffect, PotionEffect } from './ConsumableTypes.js';
import { describeElixirBonuses, describePotion } from './ConsumableTypes.js';
import type { Furnishing } from './HomeTypes.js';
import type { CombatScrollEffect } from './CombatScrolls.js';
import { describeCombatScroll } from './CombatScrolls.js';
import type { ItemMaterial, ItemVariantParts } from './ItemVariants.js';
import { ELEMENT_RESIST_FIELDS, elementResistTexts } from './Elements.js';
import type { ElementResistBonuses } from './Elements.js';
import { STATUS_RESIST_FIELDS, statusResistTexts } from './StatusResist.js';
import type { StatusResistBonuses } from './StatusResist.js';
import type { SalvageEntry } from './SalvageTypes.js';

// --- Types ---

export type ItemRarity = 'janky' | 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'heirloom';

export type EquipSlot = 'head' | 'shoulders' | 'chest' | 'bracers' | 'gloves' | 'mainhand' | 'offhand' | 'twohanded' | 'foot' | 'ring' | 'necklace' | 'back' | 'relic';

export interface ItemDefinition extends StatusResistBonuses, ElementResistBonuses {
  id: string;
  name: string;
  /** Flavor text shown in the item's popup. */
  description?: string;
  rarity: ItemRarity;
  equipSlot?: EquipSlot;
  classRestriction?: string[];
  bonusAttackMin?: number;
  bonusAttackMax?: number;
  damageReductionMin?: number;
  damageReductionMax?: number;
  magicReductionMin?: number;
  magicReductionMax?: number;
  value?: number;
  /** Used up when used. Set on potions and elixirs. */
  consumable?: boolean;
  /** Combat potion worn on the potion belt. */
  potion?: PotionEffect;
  /** Drunk for a timed buff. */
  elixir?: ElixirEffect;
  /** What it's made of; decides which class can upgrade it. */
  material?: ItemMaterial;
  /** A gem: fits in a socket and adds its own stat fields to the item. */
  socketable?: boolean;
  /** An enchant: applied by a Priest, adds its own stat fields and granted skills to the item. */
  enchantment?: boolean;
  /** Set only on a resolved variant (see resolveItemVariant). */
  variant?: ItemVariantParts;
  /** Override icon emoji (e.g., '🧪' for potions). Falls back to slot-based icon when omitted. */
  iconEmoji?: string;
  /** CSS color string used as the icon background tint (e.g., '#c0392b' for a red potion). */
  iconColor?: string;
  /** Skill IDs this item grants while equipped (availability only — the player still equips the skill into a slot). */
  grantedSkillIds?: string[];
  /** What breaking one copy down can give. Without it the item can't be salvaged. */
  salvage?: SalvageEntry[];
  /** A recipe scroll: learning from it uses it up. See RecipeDefinition.mustLearn. */
  teachesRecipeId?: string;
  /** A town portal scroll: takes the whole party to the reader's bound town. */
  portal?: boolean;
  /** A teleport rune: takes the whole party to the room its crafter picked. Only a crafted copy has one. */
  rune?: boolean;
  /** Used by hand during a hard fight, on yourself or an ally. */
  combatScroll?: CombatScrollEffect;
  /** Furniture: how much floor it takes in a home or a guild hall. */
  furnishing?: Furnishing;
}

export interface ItemDrop {
  itemId: string;
  chance: number;
}

export interface SellLine {
  itemId: string;
  quantity: number;
}

export interface EquipmentBonuses extends StatusResistBonuses, ElementResistBonuses {
  bonusAttackMin: number;
  bonusAttackMax: number;
  damageReductionMin: number;
  damageReductionMax: number;
  magicReductionMin: number;
  magicReductionMax: number;
}

// --- Constants ---

export const MAX_STACK = 99;

/** Stacks one bulk sale may hold. */
export const MAX_SELL_LINES = 300;

export const RARITY_DROP_RATES: Record<ItemRarity, number> = {
  janky: 0.40,
  common: 0.25,
  uncommon: 0.15,
  rare: 0.10,
  epic: 0.04,
  legendary: 0.01,
  heirloom: 0,
};

export const EQUIP_SLOTS: EquipSlot[] = ['head', 'shoulders', 'chest', 'bracers', 'gloves', 'mainhand', 'offhand', 'twohanded', 'foot', 'ring', 'necklace', 'back', 'relic'];

/** Equipment record keys — excludes 'twohanded' since 2H items map to mainhand+offhand in the equipment record. */
export const DISPLAY_EQUIP_SLOTS: EquipSlot[] = ['head', 'shoulders', 'chest', 'bracers', 'gloves', 'mainhand', 'offhand', 'foot', 'ring', 'necklace', 'back', 'relic'];

export const SEED_ITEMS: Record<string, ItemDefinition> = {
  janky_helmet: {
    id: 'janky_helmet',
    name: 'Janky Helmet',
    rarity: 'janky',
    equipSlot: 'head',
    material: 'metal',
    damageReductionMin: 0,
    damageReductionMax: 1,
    value: 1,
  },
  rusty_dagger: {
    id: 'rusty_dagger',
    name: 'Rusty Dagger',
    rarity: 'janky',
    equipSlot: 'mainhand',
    material: 'metal',
    bonusAttackMin: 1,
    bonusAttackMax: 3,
    value: 1,
  },
  leather_vest: {
    id: 'leather_vest',
    name: 'Leather Vest',
    rarity: 'common',
    equipSlot: 'chest',
    material: 'leather',
    damageReductionMin: 1,
    damageReductionMax: 2,
    value: 1,
  },
  old_leather_boots: {
    id: 'old_leather_boots',
    name: 'Old Leather Boots',
    rarity: 'janky',
    equipSlot: 'foot',
    material: 'leather',
    value: 1,
  },
  mangy_pelt: {
    id: 'mangy_pelt',
    name: 'Mangy Pelt',
    rarity: 'janky',
    value: 1,
  },
  tarnished_ring: {
    id: 'tarnished_ring',
    name: 'Tarnished Ring',
    rarity: 'janky',
    equipSlot: 'ring',
    material: 'jewelry',
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    value: 1,
  },
  frayed_cord_necklace: {
    id: 'frayed_cord_necklace',
    name: 'Frayed Cord Necklace',
    rarity: 'janky',
    equipSlot: 'necklace',
    material: 'jewelry',
    damageReductionMin: 0,
    damageReductionMax: 1,
    value: 1,
  },
  splintered_buckler: {
    id: 'splintered_buckler',
    name: 'Splintered Buckler',
    rarity: 'janky',
    equipSlot: 'offhand',
    material: 'wood',
    damageReductionMin: 0,
    damageReductionMax: 1,
    value: 1,
  },
  moth_eaten_cloak: {
    id: 'moth_eaten_cloak',
    name: 'Moth-Eaten Cloak',
    rarity: 'common',
    equipSlot: 'back',
    material: 'cloth',
    value: 1,
  },
  cracked_bracers: {
    id: 'cracked_bracers',
    name: 'Cracked Bracers',
    rarity: 'janky',
    equipSlot: 'bracers',
    material: 'leather',
    damageReductionMin: 0,
    damageReductionMax: 1,
    value: 1,
  },
  tattered_pauldrons: {
    id: 'tattered_pauldrons',
    name: 'Tattered Pauldrons',
    rarity: 'janky',
    equipSlot: 'shoulders',
    material: 'leather',
    damageReductionMin: 0,
    damageReductionMax: 1,
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    value: 1,
  },
  worn_gloves: {
    id: 'worn_gloves',
    name: 'Worn Gloves',
    rarity: 'janky',
    equipSlot: 'gloves',
    material: 'leather',
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    value: 1,
  },
  ancestral_blade: {
    id: 'ancestral_blade',
    name: 'Ancestral Blade',
    rarity: 'heirloom',
    equipSlot: 'mainhand',
    material: 'metal',
    bonusAttackMin: 1,
    bonusAttackMax: 2,
    value: 1,
  },
  ancestral_ward: {
    id: 'ancestral_ward',
    name: 'Ancestral Ward',
    rarity: 'heirloom',
    equipSlot: 'offhand',
    material: 'metal',
    damageReductionMin: 1,
    damageReductionMax: 1,
    value: 1,
  },
  ancestral_signet: {
    id: 'ancestral_signet',
    name: 'Ancestral Signet',
    rarity: 'heirloom',
    equipSlot: 'ring',
    material: 'jewelry',
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    value: 1,
  },
  cracked_idol: {
    id: 'cracked_idol',
    name: 'Cracked Idol',
    rarity: 'janky',
    equipSlot: 'relic',
    material: 'wood',
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    damageReductionMin: 0,
    damageReductionMax: 1,
    value: 1,
  },
  iron_battleaxe: {
    id: 'iron_battleaxe',
    name: 'Iron Battleaxe',
    rarity: 'uncommon',
    equipSlot: 'twohanded',
    material: 'metal',
    classRestriction: ['Knight'],
    bonusAttackMin: 3,
    bonusAttackMax: 6,
    value: 1,
  },
  short_bow: {
    id: 'short_bow',
    name: 'Short Bow',
    rarity: 'common',
    equipSlot: 'twohanded',
    material: 'wood',
    classRestriction: ['Archer'],
    bonusAttackMin: 2,
    bonusAttackMax: 5,
    value: 1,
  },
  prayer_beads: {
    id: 'prayer_beads',
    name: 'Prayer Beads',
    rarity: 'common',
    equipSlot: 'necklace',
    material: 'jewelry',
    classRestriction: ['Priest'],
    damageReductionMin: 1,
    damageReductionMax: 2,
    value: 1,
  },
  gnarled_wand: {
    id: 'gnarled_wand',
    name: 'Gnarled Wand',
    rarity: 'common',
    equipSlot: 'mainhand',
    material: 'wood',
    classRestriction: ['Mage'],
    bonusAttackMin: 2,
    bonusAttackMax: 4,
    value: 1,
  },
  tin_whistle: {
    id: 'tin_whistle',
    name: 'Tin Whistle',
    rarity: 'common',
    equipSlot: 'relic',
    material: 'metal',
    classRestriction: ['Bard'],
    bonusAttackMin: 1,
    bonusAttackMax: 2,
    value: 1,
  },
  waterskin: {
    id: 'waterskin',
    name: 'Waterskin',
    rarity: 'common',
    equipSlot: 'relic',
    material: 'leather',
    value: 1,
  },
  magma_boots: {
    id: 'magma_boots',
    name: 'Magma Boots',
    rarity: 'rare',
    equipSlot: 'foot',
    material: 'metal',
    value: 1,
  },
  lesser_red_potion: {
    id: 'lesser_red_potion',
    name: 'Lesser Red Potion',
    rarity: 'common',
    consumable: true,
    potion: { kind: 'heal', amount: 15 },
    iconEmoji: '🧪',
    iconColor: '#c0392b',
    value: 2,
  },
  bitter_antidote: {
    id: 'bitter_antidote',
    name: 'Bitter Antidote',
    rarity: 'common',
    consumable: true,
    potion: { kind: 'cure' },
    iconEmoji: '🧪',
    iconColor: '#27ae60',
    value: 3,
  },
  phoenix_draught: {
    id: 'phoenix_draught',
    name: 'Phoenix Draught',
    rarity: 'uncommon',
    consumable: true,
    potion: { kind: 'revive', hpPercent: 30 },
    iconEmoji: '🧪',
    iconColor: '#e67e22',
    value: 6,
  },
  ironhide_elixir: {
    id: 'ironhide_elixir',
    name: 'Ironhide Elixir',
    rarity: 'common',
    classRestriction: ['Knight'],
    consumable: true,
    elixir: { durationMinutes: 30, bonuses: { damageReductionMin: 1, damageReductionMax: 2 } },
    iconEmoji: '⚗️',
    iconColor: '#7f8c8d',
    value: 4,
  },
  quickdraw_elixir: {
    id: 'quickdraw_elixir',
    name: 'Quickdraw Elixir',
    rarity: 'common',
    classRestriction: ['Archer'],
    consumable: true,
    elixir: { durationMinutes: 30, bonuses: { cooldownReduction: 1 } },
    iconEmoji: '⚗️',
    iconColor: '#16a085',
    value: 4,
  },
  devotion_elixir: {
    id: 'devotion_elixir',
    name: 'Devotion Elixir',
    rarity: 'common',
    classRestriction: ['Priest'],
    consumable: true,
    elixir: { durationMinutes: 30, bonuses: { damageResistancePercent: 5 } },
    iconEmoji: '⚗️',
    iconColor: '#f1c40f',
    value: 4,
  },
  sages_elixir: {
    id: 'sages_elixir',
    name: "Sage's Elixir",
    rarity: 'common',
    classRestriction: ['Mage'],
    consumable: true,
    elixir: { durationMinutes: 30, bonuses: { damagePercent: 8 } },
    iconEmoji: '⚗️',
    iconColor: '#8e44ad',
    value: 4,
  },
  troubadours_elixir: {
    id: 'troubadours_elixir',
    name: "Troubadour's Elixir",
    rarity: 'common',
    classRestriction: ['Bard'],
    consumable: true,
    elixir: { durationMinutes: 30, bonuses: { percentHp: 10 } },
    iconEmoji: '⚗️',
    iconColor: '#d35400',
    value: 4,
  },
  rough_garnet: {
    id: 'rough_garnet',
    name: 'Rough Garnet',
    rarity: 'uncommon',
    socketable: true,
    bonusAttackMin: 0,
    bonusAttackMax: 1,
    iconEmoji: '💎',
    iconColor: '#c0392b',
    value: 3,
  },
  rough_quartz: {
    id: 'rough_quartz',
    name: 'Rough Quartz',
    rarity: 'uncommon',
    socketable: true,
    damageReductionMin: 0,
    damageReductionMax: 1,
    iconEmoji: '💎',
    iconColor: '#bdc3c7',
    value: 3,
  },
  rough_lapis: {
    id: 'rough_lapis',
    name: 'Rough Lapis',
    rarity: 'uncommon',
    socketable: true,
    magicReductionMin: 0,
    magicReductionMax: 1,
    iconEmoji: '💎',
    iconColor: '#2980b9',
    value: 3,
  },
  rune_of_warding: {
    id: 'rune_of_warding',
    name: 'Rune of Warding',
    rarity: 'uncommon',
    enchantment: true,
    magicReductionMin: 1,
    magicReductionMax: 1,
    iconEmoji: '📜',
    iconColor: '#f1c40f',
    value: 4,
  },
  rune_of_valor: {
    id: 'rune_of_valor',
    name: 'Rune of Valor',
    rarity: 'uncommon',
    enchantment: true,
    bonusAttackMin: 1,
    bonusAttackMax: 1,
    iconEmoji: '📜',
    iconColor: '#e74c3c',
    value: 4,
  },
  socket_pick: {
    id: 'socket_pick',
    name: 'Socket Pick',
    rarity: 'common',
    iconEmoji: '🪛',
    iconColor: '#7f8c8d',
    value: 1,
  },
};

// --- Pure functions ---

/** An amount of items a player can hold or hand over: a whole number, at least 1. */
export function isWholeItemCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** Gold for selling one of this item, at a percent of its value. Only an item worth nothing sells for nothing. */
export function itemSellValue(def: ItemDefinition, percent = 100): number {
  const value = Math.max(0, Math.floor(def.value ?? 1));
  return percent >= 100 || value === 0 ? value : Math.max(1, Math.floor(value * percent / 100));
}

/** Add one item to inventory. Returns false if stack is already at MAX_STACK. */
export function addItemToInventory(inventory: Record<string, number>, itemId: string): boolean {
  const current = inventory[itemId] ?? 0;
  if (current >= MAX_STACK) return false;
  inventory[itemId] = current + 1;
  return true;
}

/** Remove one item from inventory. Returns false if item not in inventory. */
export function removeItemFromInventory(inventory: Record<string, number>, itemId: string): boolean {
  const current = inventory[itemId] ?? 0;
  if (current <= 0) return false;
  if (current === 1) {
    delete inventory[itemId];
  } else {
    inventory[itemId] = current - 1;
  }
  return true;
}

/** Whether `className` may equip `def`. Items with no class restriction suit everyone. */
export function canClassEquipItem(def: ItemDefinition, className: string): boolean {
  return !def.classRestriction?.length || def.classRestriction.includes(className);
}

/**
 * Item ids that equipping `def` would move out of `equipment`, mirroring `equipItem`:
 * a two-handed weapon displaces both hand items, a one-handed one displaces an equipped two-hander.
 */
export function getItemsDisplacedByEquip(def: ItemDefinition, equipment: Record<string, string | null>): string[] {
  if (!def.equipSlot) return [];
  const slots = def.equipSlot === 'twohanded' ? ['mainhand', 'offhand'] : [def.equipSlot];
  const displaced = new Set<string>();
  for (const slot of slots) {
    const id = equipment[slot];
    if (id && id !== def.id) displaced.add(id);
  }
  return [...displaced];
}

/** Check if an equipped item is a two-handed weapon (fills both mainhand and offhand). */
export function isTwoHandedEquipped(
  equipment: Record<string, string | null>,
  items: Record<string, ItemDefinition>,
): boolean {
  const mh = equipment.mainhand;
  if (!mh) return false;
  const def = items[mh];
  return def?.equipSlot === 'twohanded';
}

/**
 * Equip an item from inventory into its slot.
 * Returns { success: true, unequippedItemId? } on success.
 * If the slot was occupied, the old item is returned to inventory.
 * Two-handed weapons (equipSlot: 'twohanded') fill both mainhand and offhand.
 * Equipping into mainhand or offhand when a 2H is equipped unequips the 2H first.
 */
export function equipItem(
  inventory: Record<string, number>,
  equipment: Record<string, string | null>,
  itemId: string,
  items: Record<string, ItemDefinition>,
  className?: string,
): { success: boolean; unequippedItemId?: string } {
  const def = items[itemId];
  if (!def || !def.equipSlot) return { success: false };
  if (className && !canClassEquipItem(def, className)) return { success: false };

  if ((inventory[itemId] ?? 0) < 1) return { success: false };

  const slot = def.equipSlot;
  const is2H = slot === 'twohanded';

  // Validate slot is a known equip slot
  if (!EQUIP_SLOTS.includes(slot)) return { success: false };

  const replacing2H = (slot === 'mainhand' || slot === 'offhand' || is2H) && isTwoHandedEquipped(equipment, items);

  // --- Pre-check: ensure all inventory returns will succeed BEFORE mutating ---
  if (replacing2H) {
    const twoHandId = equipment.mainhand!;
    if ((inventory[twoHandId] ?? 0) >= MAX_STACK) return { success: false };
    // If equipping a 1H into mainhand/offhand (not 2H), also need to return the other slot's item if different
    if (!is2H) {
      // The 2H fills both slots with the same ID, so only one item to return
    }
  } else {
    if (is2H) {
      // Equipping 2H: need to return both mainhand and offhand items
      const mhItem = equipment.mainhand;
      const ohItem = equipment.offhand;
      if (mhItem && (inventory[mhItem] ?? 0) >= MAX_STACK) return { success: false };
      if (ohItem && ohItem !== mhItem && (inventory[ohItem] ?? 0) >= MAX_STACK) return { success: false };
      // Also check that returning mhItem won't block ohItem
      if (mhItem && ohItem && mhItem === ohItem && (inventory[mhItem] ?? 0) + 1 >= MAX_STACK) {
        // Can't fit 2 copies back — but this shouldn't happen since 2H is already handled by replacing2H
      }
    } else {
      const currentEquipped = equipment[slot];
      if (currentEquipped && (inventory[currentEquipped] ?? 0) >= MAX_STACK) return { success: false };
    }
  }

  // --- All checks passed, now mutate ---
  if (replacing2H) {
    const twoHandId = equipment.mainhand!;
    addItemToInventory(inventory, twoHandId);
    equipment.mainhand = null;
    equipment.offhand = null;
  } else if (is2H) {
    // Return both mainhand and offhand to inventory
    const mhItem = equipment.mainhand;
    const ohItem = equipment.offhand;
    if (mhItem) {
      addItemToInventory(inventory, mhItem);
    }
    if (ohItem && ohItem !== mhItem) {
      addItemToInventory(inventory, ohItem);
    }
    equipment.mainhand = null;
    equipment.offhand = null;
  } else {
    // Normal case: if slot is occupied, return old item to inventory
    const currentEquipped = equipment[slot];
    if (currentEquipped) {
      addItemToInventory(inventory, currentEquipped);
    }
  }

  // Remove new item from inventory and equip it
  removeItemFromInventory(inventory, itemId);
  if (is2H) {
    equipment.mainhand = itemId;
    equipment.offhand = itemId;
  } else {
    equipment[slot] = itemId;
  }

  return { success: true, unequippedItemId: undefined };
}

/**
 * Unequip an item from a slot back to inventory.
 * Returns { success: true, itemId } on success.
 * If a 2H weapon is equipped, clicking either mainhand or offhand unequips both.
 * Also handles stale 2H state: if mainhand and offhand hold the same item ID,
 * treat it as a 2H weapon regardless of current item definition.
 */
export function unequipItem(
  inventory: Record<string, number>,
  equipment: Record<string, string | null>,
  slot: EquipSlot,
  items?: Record<string, ItemDefinition>,
): { success: boolean; itemId?: string } {
  const equipped = equipment[slot];
  if (!equipped) return { success: false };

  // Detect 2H: either by item definition or by same item in both mainhand+offhand (stale 2H state)
  const is2H = (slot === 'mainhand' || slot === 'offhand') && equipment.mainhand != null
    && equipment.mainhand === equipment.offhand;
  const is2HByDef = (slot === 'mainhand' || slot === 'offhand') && items && isTwoHandedEquipped(equipment, items);

  if (is2H || is2HByDef) {
    const twoHandId = equipment.mainhand!;
    if ((inventory[twoHandId] ?? 0) >= MAX_STACK) return { success: false };
    addItemToInventory(inventory, twoHandId);
    equipment.mainhand = null;
    equipment.offhand = null;
    return { success: true, itemId: twoHandId };
  }

  // 'twohanded' slot shouldn't appear in equipment record, but handle gracefully
  if (slot === 'twohanded') return { success: false };

  // Check if inventory can hold the item
  if ((inventory[equipped] ?? 0) >= MAX_STACK) return { success: false };

  addItemToInventory(inventory, equipped);
  equipment[slot] = null;
  return { success: true, itemId: equipped };
}

/**
 * Compute combined equipment bonuses across all equipped items. Avoids double-counting 2H weapons.
 * Heirloom items scale their stats by player level.
 */
export function computeEquipmentBonuses(
  equipment: Record<string, string | null>,
  items: Record<string, ItemDefinition>,
  level: number = 1,
): EquipmentBonuses {
  const bonuses: EquipmentBonuses = {
    bonusAttackMin: 0,
    bonusAttackMax: 0,
    damageReductionMin: 0,
    damageReductionMax: 0,
    magicReductionMin: 0,
    magicReductionMax: 0,
  };

  // Skip offhand if it's the same item as mainhand (2H weapon)
  const skip2H = equipment.mainhand && equipment.mainhand === equipment.offhand;

  for (const [slot, itemId] of Object.entries(equipment)) {
    if (!itemId) continue;
    if (skip2H && slot === 'offhand') continue;
    const def = items[itemId];
    if (!def) continue;
    const scale = def.rarity === 'heirloom' ? level : 1;
    bonuses.bonusAttackMin += (def.bonusAttackMin ?? 0) * scale;
    bonuses.bonusAttackMax += (def.bonusAttackMax ?? 0) * scale;
    bonuses.damageReductionMin += (def.damageReductionMin ?? 0) * scale;
    bonuses.damageReductionMax += (def.damageReductionMax ?? 0) * scale;
    bonuses.magicReductionMin += (def.magicReductionMin ?? 0) * scale;
    bonuses.magicReductionMax += (def.magicReductionMax ?? 0) * scale;
    for (const field of [...STATUS_RESIST_FIELDS, ...ELEMENT_RESIST_FIELDS]) {
      const resist = def[field] ?? 0;
      if (resist > 0) bonuses[field] = (bonuses[field] ?? 0) + resist;
    }
  }

  return bonuses;
}

/**
 * Get a human-readable description of an item's effects.
 * Pass a `skills` record to render 'Grants skill: <name>' lines for
 * `grantedSkillIds` (falls back to the raw id when the skill is unknown).
 */
export function getItemEffectText(def: ItemDefinition, skills?: Record<string, SkillDefinition>): string {
  const parts: string[] = [];
  if (def.bonusAttackMin != null && def.bonusAttackMax != null && def.bonusAttackMax > 0) {
    parts.push(`+${def.bonusAttackMin}-${def.bonusAttackMax} Attack`);
  }
  if (def.damageReductionMin != null && def.damageReductionMax != null && def.damageReductionMax > 0) {
    parts.push(`Blocks ${def.damageReductionMin}-${def.damageReductionMax} damage`);
  }
  if (def.magicReductionMin != null && def.magicReductionMax != null && def.magicReductionMax > 0) {
    parts.push(`Blocks ${def.magicReductionMin}-${def.magicReductionMax} magic damage`);
  }
  const grantParts: string[] = [...elementResistTexts(def), ...statusResistTexts(def)];
  if (def.grantedSkillIds) {
    for (const skillId of def.grantedSkillIds) {
      grantParts.push(`Grants skill: ${skills?.[skillId]?.name ?? skillId}`);
    }
  }
  if (def.potion) return describePotion(def.potion);
  if (def.portal) return 'Takes your party to your town';
  if (def.rune) return 'Takes your party to the room it was made for';
  if (def.teachesRecipeId) return 'Teaches a recipe';
  if (def.combatScroll) return `${describeCombatScroll(def.combatScroll)}${classTag(def)}`;
  if (def.furnishing) return `Takes ${def.furnishing.width} by ${def.furnishing.height} squares of floor`;
  if (def.elixir) return `Drink: ${describeElixirBonuses(def.elixir.bonuses)} for ${def.elixir.durationMinutes} min${classTag(def)}`;
  if (def.socketable || def.enchantment) {
    const prefix = def.socketable ? 'In a socket' : 'As an enchant';
    return `${prefix}: ${[...parts, ...grantParts].join(', ') || 'no bonus'}`;
  }
  if (parts.length === 0 && grantParts.length === 0) {
    return def.equipSlot ? 'No bonus' : 'Material';
  }
  let text = parts.join(', ');
  if (def.rarity === 'heirloom' && parts.length > 0) text = `${text} (x Lv)`;
  text = [text, ...grantParts].filter(Boolean).join(', ');
  return `${text}${classTag(def)}`;
}

function classTag(def: ItemDefinition): string {
  return def.classRestriction && def.classRestriction.length > 0 ? ` [${def.classRestriction.join('/')}]` : '';
}

/**
 * Destroy (remove) items from inventory.
 * Returns { success, removed } where removed is the actual number destroyed.
 */
export function destroyItems(
  inventory: Record<string, number>,
  itemId: string,
  count: number,
): { success: boolean; removed: number } {
  if (!isWholeItemCount(count)) return { success: false, removed: 0 };
  const current = inventory[itemId] ?? 0;
  if (current <= 0) return { success: false, removed: 0 };

  const removed = Math.min(count, current);
  if (removed >= current) {
    delete inventory[itemId];
  } else {
    inventory[itemId] = current - removed;
  }
  return { success: true, removed };
}

/**
 * Equip an item, destroying the currently equipped item instead of returning it to inventory.
 * Use when normal equipItem fails due to full inventory.
 * Handles 2H weapons: destroys the 2H when replacing with 1H, or destroys offhand when equipping 2H.
 */
export function equipItemForceDestroy(
  inventory: Record<string, number>,
  equipment: Record<string, string | null>,
  itemId: string,
  items: Record<string, ItemDefinition>,
  className?: string,
): { success: boolean; destroyedItemId?: string } {
  const def = items[itemId];
  if (!def || !def.equipSlot) return { success: false };
  if (className && !canClassEquipItem(def, className)) return { success: false };
  if ((inventory[itemId] ?? 0) < 1) return { success: false };

  const slot = def.equipSlot;
  const is2H = slot === 'twohanded';

  // Validate slot is a known equip slot
  if (!EQUIP_SLOTS.includes(slot)) return { success: false };

  // If a 2H is equipped and we're touching mainhand/offhand/twohanded, destroy the 2H and clear both slots
  if ((slot === 'mainhand' || slot === 'offhand' || is2H) && isTwoHandedEquipped(equipment, items)) {
    const destroyedId = equipment.mainhand!;
    equipment.mainhand = null;
    equipment.offhand = null;
    removeItemFromInventory(inventory, itemId);
    if (is2H) {
      equipment.mainhand = itemId;
      equipment.offhand = itemId;
    } else {
      equipment[slot] = itemId;
    }
    return { success: true, destroyedItemId: destroyedId };
  }

  if (is2H) {
    // Destroying mainhand (if any) — offhand is also cleared/destroyed
    const destroyedId = equipment.mainhand ?? equipment.offhand ?? undefined;
    equipment.mainhand = null;
    equipment.offhand = null;
    removeItemFromInventory(inventory, itemId);
    equipment.mainhand = itemId;
    equipment.offhand = itemId;
    return { success: true, destroyedItemId: destroyedId ?? undefined };
  }

  const currentEquipped = equipment[slot];

  removeItemFromInventory(inventory, itemId);
  equipment[slot] = itemId;

  return { success: true, destroyedItemId: currentEquipped ?? undefined };
}

/** Roll drops for a list of possible drops. Returns item IDs that dropped. */
export function rollDrops(drops: ItemDrop[]): string[] {
  const result: string[] = [];
  for (const drop of drops) {
    if (Math.random() < drop.chance) {
      result.push(drop.itemId);
    }
  }
  return result;
}
