import type { TileTypeDefinition } from '../hex/HexTile.js';
import type { WorldData } from '../hex/MapSchema.js';
import type { ClassName } from './CharacterStats.js';
import { emptyPotionBelt } from './ConsumableTypes.js';
import type { DungeonDefinition } from './DungeonTypes.js';
import { effectsOfRoom, isWindowOpen } from './FightModifiers.js';
import type { SimContent, SimPlace } from './FightSim.js';
import type { ItemDefinition } from './ItemTypes.js';
import { EQUIP_SLOTS, equipItem, unequipItem } from './ItemTypes.js';
import { itemTableOf, resolveItemVariant } from './ItemVariants.js';
import type { PlayerCombatSource } from './PlayerCombatant.js';
import { dungeonFloors } from './RoguelikeTypes.js';
import { computeGrantedSkillIds } from './SetTypes.js';
import type { SkillDefinition } from './SkillTypes.js';
import { canEquipSkill, getSkillsForClass, getSlotSchedule, getUnlockedSkillsForLevel } from './SkillTypes.js';
import type { PartyGridPosition } from './SocialTypes.js';
import type { EncounterTableEntry } from './ZoneTypes.js';

export const MAX_SIM_LEVEL = 1000;

/** Nearest the monsters first, middle row before the others. */
const SEAT_ORDER: readonly PartyGridPosition[] = [5, 2, 8, 4, 1, 7, 3, 0, 6];

/** The content that says where a fight can happen. */
export interface SimPlaceContent extends Pick<SimContent, 'encounters' | 'zones'> {
  dungeons: Record<string, DungeonDefinition>;
  tileTypes: Record<string, TileTypeDefinition>;
  world: Pick<WorldData, 'tiles'>;
}

export type FightKind = 'encounter' | 'zone' | 'room' | 'floor';

export function freeSeat(taken: readonly number[]): PartyGridPosition {
  return SEAT_ORDER.find(pos => !taken.includes(pos)) ?? 4;
}

export function freeName(wanted: string, taken: readonly string[]): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted} ${n}`;
  return name;
}

function itemsOf(content: SimContent): Record<string, ItemDefinition> {
  return itemTableOf(id => itemOf(id, content));
}

export function itemOf(id: string, content: SimContent): ItemDefinition | undefined {
  return resolveItemVariant(id, key => content.items[key]);
}

export function newCharacter(className: ClassName, level: number, gridPosition: PartyGridPosition, username: string, content: SimContent): PlayerCombatSource {
  const character: PlayerCombatSource = {
    username, className, level, gridPosition,
    equipment: Object.fromEntries(EQUIP_SLOTS.filter(slot => slot !== 'twohanded').map(slot => [slot, null])),
    equippedSkills: [], potionBelt: emptyPotionBelt(), inventory: {},
  };
  return { ...character, equippedSkills: firstSkills(character, content) };
}

/** What a slot may hold, by the game's own rule: the class's unlocked skills and any the gear grants. */
export function skillChoices({ className, level, equipment }: PlayerCombatSource, slot: number, content: SimContent): SkillDefinition[] {
  const unlocked = getUnlockedSkillsForLevel(className, level, content.skills);
  const granted = computeGrantedSkillIds(equipment, itemsOf(content), content.sets, className);
  const candidates = new Map(getSkillsForClass(className, content.skills).map(skill => [skill.id, skill]));
  for (const id of granted) if (content.skills.skills[id]) candidates.set(id, content.skills.skills[id]);
  return [...candidates.values()].filter(({ id }) => canEquipSkill(id, slot, className, level, unlocked, granted, content.skills));
}

/** Fills every open slot with the first skill that fits it and isn't in another. */
export function firstSkills(character: PlayerCombatSource, content: SimContent): (string | null)[] {
  const picked: (string | null)[] = [];
  getSlotSchedule(character.className, content.skills).forEach((_, slot) => {
    picked.push(skillChoices(character, slot, content).find(skill => !picked.includes(skill.id))?.id ?? null);
  });
  return picked;
}

export function wearItem(character: PlayerCombatSource, slot: string, itemId: string | null, content: SimContent): PlayerCombatSource {
  const equipment = { ...character.equipment };
  if (itemId) equipItem({ [itemId]: 1 }, equipment, itemId, itemsOf(content), character.className);
  else unequipItem({}, equipment, slot as Parameters<typeof unequipItem>[2], itemsOf(content));
  return { ...character, equipment };
}

/** Gear and skills a character has that this version of the content doesn't. They count for nothing in a fight. */
export function missingFrom(character: PlayerCombatSource, content: SimContent): string[] {
  const gear = [...Object.values(character.equipment), ...(character.potionBelt ?? []), character.elixirItemId];
  return [...new Set([
    ...gear.filter((id): id is string => !!id && !itemOf(id, content)),
    ...character.equippedSkills.filter((id): id is string => !!id && !content.skills.skills[id]),
  ])];
}

export function placeFor(kind: FightKind, id: string, content: SimPlaceContent, utcHour = new Date().getUTCHours()): SimPlace | undefined {
  switch (kind) {
    case 'encounter': return content.encounters[id] && { table: [{ encounterId: id, weight: 1 }] };
    case 'zone': return content.zones[id] && { zoneId: id };
    case 'room': {
      const room = content.world.tiles.find(tile => tile.id === id);
      if (!room) return undefined;
      const effects = effectsOfRoom(room, content.tileTypes[room.type]).filter(effect => isWindowOpen(effect.window, utcHour));
      return { zoneId: room.zone, table: room.encounterTable, ...(effects.length > 0 ? { effects } : {}) };
    }
    case 'floor': {
      const dungeonId = id.slice(id.indexOf(':') + 1);
      const dungeon = content.dungeons[dungeonId];
      const index = parseInt(id);
      const floor = dungeon && dungeonFloors(dungeon)[index];
      const band = dungeon?.roguelike?.bands.find(({ fromFloor, toFloor }) => index + 1 >= fromFloor && index + 1 <= toFloor);
      const zoneId = content.world.tiles.find(tile => tile.dungeonId === dungeonId)?.zone;
      return floor && { zoneId, table: floor.encounterTable, floorGrid: floor.gridShape, dungeon: true, ...(band?.twists?.length ? { twists: band } : {}) };
    }
  }
}

export function encountersAt({ table, zoneId }: SimPlace, content: SimContent): EncounterTableEntry[] {
  return table?.length ? table : (zoneId && content.zones[zoneId]?.encounterTable) || [];
}
