import type { ClassName } from './CharacterStats.js';
import { DISPLAY_EQUIP_SLOTS, MAX_STACK, canClassEquipItem, itemSellValue } from './ItemTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import { baseItemId, parseItemKey } from './ItemVariants.js';
import { MAX_ACTION_ORDER_LENGTH, canEquipSkill, getSlotSchedule } from './SkillTypes.js';
import type { SkillContent, SkillId, SkillLoadout } from './SkillTypes.js';
import { stripTextDirectionControls } from './TextControls.js';

type Inventory = Record<string, number>;
type Equipment = Record<string, string | null>;

/** A saved set of gear and skills. It names items, it doesn't hold them. See docs/architecture/content.md → Loadouts. */
export interface GearLoadout {
  id: string;
  name: string;
  /** Item id by equipment slot; a slot left out was empty. A two-hander fills both hands. */
  equipment: Record<string, string>;
  equippedSkills: (SkillId | null)[];
  actionOrder?: SkillId[];
}

/** `locked` and `bag_full` name the worn item that stays on; the rest name what wasn't put on. */
export type LoadoutSkipReason = 'missing' | 'cant_use' | 'needs_main_hand' | 'locked' | 'bag_full' | 'skill_unavailable';

export interface LoadoutSkip {
  name: string;
  reason: LoadoutSkipReason;
}

export const MAX_LOADOUTS = 5;
export const MAX_LOADOUT_NAME_LENGTH = 20;

const CONTROL_CHARACTERS = /\p{Cc}+/gu;
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Empty when nothing readable is left. May still be over the length limit. */
export function cleanLoadoutName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const name = stripTextDirectionControls(raw).replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  return VISIBLE_CHARACTER.test(name) ? name : '';
}

export function snapshotLoadout(id: string, name: string, equipment: Equipment, skills: SkillLoadout): GearLoadout {
  const worn: Record<string, string> = {};
  for (const slot of DISPLAY_EQUIP_SLOTS) {
    const itemId = equipment[slot];
    if (itemId) worn[slot] = itemId;
  }
  const loadout: GearLoadout = { id, name, equipment: worn, equippedSkills: [...skills.equippedSkills] };
  if (skills.actionOrder?.length) loadout.actionOrder = [...skills.actionOrder];
  return loadout;
}

/** Whether `loadout` is exactly what is worn and equipped now. */
export function isLoadoutInUse(loadout: GearLoadout, equipment: Equipment, skills: SkillLoadout): boolean {
  const slots = Math.max(loadout.equippedSkills.length, skills.equippedSkills.length);
  for (let i = 0; i < slots; i++) {
    if ((loadout.equippedSkills[i] ?? null) !== (skills.equippedSkills[i] ?? null)) return false;
  }
  if ((loadout.actionOrder ?? []).join() !== (skills.actionOrder ?? []).join()) return false;
  return DISPLAY_EQUIP_SLOTS.every(slot => (loadout.equipment[slot] ?? null) === (equipment[slot] ?? null));
}

/** Rebuilt field by field, because it comes from a save file. */
export function sanitizeLoadouts(raw: unknown): GearLoadout[] {
  if (!Array.isArray(raw)) return [];
  const loadouts: GearLoadout[] = [];
  for (const value of raw) {
    if (loadouts.length >= MAX_LOADOUTS) break;
    if (typeof value !== 'object' || value === null) continue;
    const { id, name: rawName, equipment, equippedSkills, actionOrder } = value as Record<string, unknown>;
    const name = cleanLoadoutName(rawName).slice(0, MAX_LOADOUT_NAME_LENGTH);
    if (typeof id !== 'string' || !id || !name || loadouts.some(l => l.id === id)) continue;

    const worn: Record<string, string> = {};
    if (typeof equipment === 'object' && equipment !== null) {
      for (const slot of DISPLAY_EQUIP_SLOTS) {
        const itemId = (equipment as Record<string, unknown>)[slot];
        if (typeof itemId === 'string' && itemId) worn[slot] = itemId;
      }
    }
    const loadout: GearLoadout = {
      id,
      name,
      equipment: worn,
      equippedSkills: Array.isArray(equippedSkills) ? equippedSkills.map(s => (typeof s === 'string' && s ? s : null)) : [],
    };
    const order = Array.isArray(actionOrder) ? actionOrder.filter((s): s is string => typeof s === 'string') : [];
    if (order.length > 0) loadout.actionOrder = order.slice(0, MAX_ACTION_ORDER_LENGTH);
    loadouts.push(loadout);
  }
  return loadouts;
}

export interface LoadoutEquipmentInput {
  saved: Record<string, string>;
  inventory: Inventory;
  equipment: Equipment;
  getItem: (id: string) => ItemDefinition | undefined;
  className: string;
  /** Base ids of items the party's room or route needs: they stay on, or give way to another copy. */
  lockedItemIds: readonly string[];
}

export interface LoadoutEquipmentPlan {
  inventory: Inventory;
  equipment: Equipment;
  skipped: LoadoutSkip[];
}

function countOf(inventory: Inventory, itemId: string): number {
  return Object.prototype.hasOwnProperty.call(inventory, itemId) ? inventory[itemId] : 0;
}

/**
 * Bags and gear after putting `saved` on, as copies; the inputs are untouched. A slot moves whole or not at all, so
 * every item in is an item out. A slot whose piece can't go on, or whose worn item can't come off, stays as it is.
 */
export function planLoadoutEquipment(input: LoadoutEquipmentInput): LoadoutEquipmentPlan {
  const { saved, getItem, className, lockedItemIds } = input;
  const inventory = { ...input.inventory };
  const equipment = { ...input.equipment };
  const skipped: LoadoutSkip[] = [];
  const skip = (itemId: string, reason: LoadoutSkipReason): void => {
    skipped.push({ name: getItem(itemId)?.name ?? 'Unknown item', reason });
  };

  const change = (next: Equipment): void => {
    const slots = Object.keys(next);
    const before = new Set(slots.map(slot => equipment[slot]).filter((id): id is string => !!id));
    const after = new Set(slots.map(slot => next[slot]).filter((id): id is string => !!id));
    const comingOff = [...before].filter(id => !after.has(id));
    const goingOn = [...after].filter(id => !before.has(id));

    const keptBaseIds = new Set([...after].map(baseItemId));
    const locked = comingOff.find(id => lockedItemIds.includes(baseItemId(id)) && !keptBaseIds.has(baseItemId(id)));
    if (locked) return skip(locked, 'locked');
    const full = comingOff.find(id => countOf(inventory, id) >= MAX_STACK);
    if (full) return skip(full, 'bag_full');
    const gone = goingOn.find(id => countOf(inventory, id) < 1);
    if (gone) return skip(gone, 'missing');

    for (const id of comingOff) inventory[id] = countOf(inventory, id) + 1;
    for (const id of goingOn) {
      if (inventory[id] === 1) delete inventory[id];
      else inventory[id] -= 1;
    }
    Object.assign(equipment, next);
  };

  /** The saved copy, or the best other copy of the same item: upgrading an item changes its id. */
  const findCopy = (slot: string, savedId: string): string | null => {
    const worn = equipment[slot];
    if (worn === savedId || countOf(inventory, savedId) > 0) return savedId;
    const sameItem = (id: string) => baseItemId(id) === baseItemId(savedId);
    if (worn && sameItem(worn)) return worn;
    const rank = (id: string) => [parseItemKey(id)?.upgrade ?? 0, itemSellValue(getItem(id) ?? { id, name: id, rarity: 'common' })];
    const copies = Object.keys(inventory).filter(id => sameItem(id) && inventory[id] > 0);
    copies.sort((a, b) => {
      const [aUpgrade, aValue] = rank(a);
      const [bUpgrade, bValue] = rank(b);
      return bUpgrade - aUpgrade || bValue - aValue;
    });
    return copies[0] ?? null;
  };

  /** The item to wear in `slot`, null for an empty slot, or undefined (and a skip) when the saved piece can't go on. */
  const resolve = (slot: string, savedId: string | undefined): string | null | undefined => {
    if (!savedId) return null;
    const copy = findCopy(slot, savedId);
    if (!copy) {
      skip(savedId, 'missing');
      return undefined;
    }
    if (equipment[slot] === copy) return copy;
    const def = getItem(copy);
    const fits = def?.equipSlot === slot || (slot === 'mainhand' && def?.equipSlot === 'twohanded');
    if (!def || !fits || !canClassEquipItem(def, className)) {
      skip(copy, 'cant_use');
      return undefined;
    }
    return copy;
  };

  for (const slot of DISPLAY_EQUIP_SLOTS) {
    if (slot === 'mainhand' || slot === 'offhand') continue;
    const itemId = resolve(slot, saved[slot]);
    if (itemId !== undefined) change({ [slot]: itemId });
  }

  const isTwoHander = (id: string | null | undefined): boolean => !!id && getItem(id)?.equipSlot === 'twohanded';
  const main = resolve('mainhand', saved.mainhand);
  if (isTwoHander(main)) {
    change({ mainhand: main!, offhand: main! });
    return { inventory, equipment, skipped };
  }

  if (main === undefined && saved.offhand === saved.mainhand) return { inventory, equipment, skipped };

  const off = resolve('offhand', saved.offhand === saved.mainhand ? undefined : saved.offhand);
  const bothHandsHeld = !!equipment.mainhand && (equipment.mainhand === equipment.offhand || isTwoHander(equipment.mainhand));
  if (!bothHandsHeld) {
    if (main !== undefined) change({ mainhand: main });
    if (off !== undefined) change({ offhand: off });
  } else if (main === undefined || (main === null && off === undefined)) {
    if (off) skip(off, 'needs_main_hand');
  } else {
    change({ mainhand: main, offhand: off ?? null });
  }
  return { inventory, equipment, skipped };
}

export interface LoadoutSkillInput {
  saved: Pick<GearLoadout, 'equippedSkills' | 'actionOrder'>;
  current: SkillLoadout;
  className: ClassName;
  level: number;
  /** Granted by the gear as it is after the loadout's equipment went on. */
  grantedSkillIds: SkillId[];
  content: SkillContent;
}

/** Skills after the loadout. A slot whose saved skill isn't available, or that didn't exist when it was saved, keeps its skill. */
export function planLoadoutSkills(input: LoadoutSkillInput): { skillLoadout: SkillLoadout; skipped: LoadoutSkip[] } {
  const { saved, current, className, level, grantedSkillIds, content } = input;
  const skipped: LoadoutSkip[] = [];
  const next: (SkillId | null)[] = getSlotSchedule(className, content).map(() => null);
  const kept: number[] = [];
  const canUse = (id: SkillId, slot: number) => !next.includes(id)
    && canEquipSkill(id, slot, className, level, current.unlockedSkills, grantedSkillIds, content);

  next.forEach((_, slot) => {
    const id = saved.equippedSkills[slot];
    if (id === null) return;
    if (id === undefined) {
      kept.push(slot);
    } else if (canUse(id, slot)) {
      next[slot] = id;
    } else {
      skipped.push({ name: content.skills[id]?.name ?? 'Unknown skill', reason: 'skill_unavailable' });
      kept.push(slot);
    }
  });
  for (const slot of kept) {
    const id = current.equippedSkills[slot];
    if (id && canUse(id, slot)) next[slot] = id;
  }

  const skillLoadout: SkillLoadout = { unlockedSkills: [...current.unlockedSkills], equippedSkills: next };
  const actionOrder = saved.actionOrder?.filter(id => content.skills[id]);
  if (actionOrder?.length) skillLoadout.actionOrder = actionOrder;
  return { skillLoadout, skipped };
}
