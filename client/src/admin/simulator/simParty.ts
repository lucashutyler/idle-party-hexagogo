import {
  EQUIP_SLOTS, canClassEquipItem, canEquipSkill, computeGrantedSkillIds, emptyPotionBelt, equipItem, getSkillsForClass, getSlotSchedule, getUnlockedSkillsForLevel,
  effectsOfRoom, isWindowOpen, itemTableOf, resolveItemVariant, unequipItem,
} from '@idle-party-rpg/shared';
import type {
  ClassName, EncounterTableEntry, ItemDefinition, PartyGridPosition, PlayerCombatSource, PlayerInspection, SimContent, SimPlace, SkillDefinition,
} from '@idle-party-rpg/shared';
import type { ContentData } from '../types';

/** Nearest the monsters first, middle row before the others. */
const SEAT_ORDER: readonly PartyGridPosition[] = [5, 2, 8, 4, 1, 7, 3, 0, 6];
const COLUMN_NAMES = ['back', 'middle', 'front'];

export const MAX_SIM_LEVEL = 1000;

export function seatName(pos: number): string {
  return `Row ${Math.floor(pos / 3) + 1}, ${COLUMN_NAMES[pos % 3]}`;
}

export function freeSeat(taken: readonly number[]): PartyGridPosition {
  return SEAT_ORDER.find(pos => !taken.includes(pos)) ?? 4;
}

export function freeName(wanted: string, taken: readonly string[]): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted} ${n}`;
  return name;
}

export function simContentOf(content: ContentData): SimContent {
  const { monsters, items, sets, zones, encounters, henchmen } = content;
  return { monsters, items, sets, zones, encounters, henchmen, skills: { skills: content.skills, slotSchedules: content.skillSlotSchedules } };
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

/** The skills still allowed after a change of level or gear. */
export function allowedSkills(character: PlayerCombatSource, content: SimContent): (string | null)[] {
  return character.equippedSkills.map((id, slot) => (id && skillChoices(character, slot, content).some(skill => skill.id === id) ? id : null));
}

/** The items a slot can take. A two-handed weapon is offered for the main hand. */
export function gearChoices(slot: string, className: ClassName, content: SimContent): ItemDefinition[] {
  return Object.values(content.items)
    .filter(item => (item.equipSlot === slot || (slot === 'mainhand' && item.equipSlot === 'twohanded')) && canClassEquipItem(item, className))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function wearItem(character: PlayerCombatSource, slot: string, itemId: string | null, content: SimContent): PlayerCombatSource {
  const equipment = { ...character.equipment };
  if (itemId) equipItem({ [itemId]: 1 }, equipment, itemId, itemsOf(content), character.className);
  else unequipItem({}, equipment, slot as Parameters<typeof unequipItem>[2], itemsOf(content));
  return { ...character, equipment };
}

/** A new class keeps the gear it can wear and starts over on skills. */
export function changeClass(character: PlayerCombatSource, className: ClassName, content: SimContent): PlayerCombatSource {
  const equipment = Object.fromEntries(Object.entries(character.equipment).map(([slot, id]) => {
    const item = id ? itemOf(id, content) : undefined;
    return [slot, item && canClassEquipItem(item, className) ? id : null];
  }));
  const next = { ...character, className, equipment, actionOrder: undefined };
  return { ...next, equippedSkills: firstSkills(next, content) };
}

/** A player as they fight now, from the read-only inspector. Null without a character. */
export function characterFromInspection(player: PlayerInspection, gridPosition: PartyGridPosition): PlayerCombatSource | null {
  const { character, skills, consumables, takenAt } = player;
  if (!character) return null;
  const { elixir } = consumables;
  return {
    username: player.username,
    className: character.className as ClassName,
    level: character.level,
    gridPosition,
    equipment: Object.fromEntries(player.equipment.map(({ slot, id }) => [slot, id])),
    equippedSkills: skills.equipped.map(skill => skill?.id ?? null),
    ...(skills.priority.length > 0 ? { actionOrder: skills.priority.map(skill => skill.id) } : {}),
    ...(elixir && elixir.expiresAt > takenAt ? { elixirItemId: elixir.id } : {}),
    monsterKills: Object.fromEntries(player.monsterKills.map(({ id, kills }) => [id, kills])),
    potionBelt: consumables.belt.map(potion => potion?.id ?? null),
    inventory: Object.fromEntries(player.inventory.map(({ id, quantity }) => [id, quantity])),
  };
}

/** Gear and skills a character has that this version of the content doesn't. They count for nothing in a fight. */
export function missingFrom(character: PlayerCombatSource, content: SimContent): string[] {
  const gear = [...Object.values(character.equipment), ...(character.potionBelt ?? []), character.elixirItemId];
  return [...new Set([
    ...gear.filter((id): id is string => !!id && !itemOf(id, content)),
    ...character.equippedSkills.filter((id): id is string => !!id && !content.skills.skills[id]),
  ])];
}

export type FightKind = 'encounter' | 'zone' | 'room' | 'floor';

export interface FightChoice {
  id: string;
  label: string;
}

export function fightChoices(kind: FightKind, content: ContentData): FightChoice[] {
  const named = (list: FightChoice[]): FightChoice[] => list.sort((a, b) => a.label.localeCompare(b.label));
  switch (kind) {
    case 'encounter': return named(Object.values(content.encounters).map(({ id, name }) => ({ id, label: `${name} (${id})` })));
    case 'zone': return named(Object.values(content.zones).map(({ id, displayName }) => ({ id, label: displayName })));
    case 'room': return named(content.world.tiles.filter(tile => tile.encounterTable?.length || effectsOfRoom(tile, content.tileTypes[tile.type]).length)
      .map(({ id, name, zone, col, row }) => ({ id, label: `${name || 'Unnamed room'}, ${content.zones[zone]?.displayName ?? zone} (${col}, ${row})` })));
    case 'floor': return Object.values(content.dungeons).sort((a, b) => a.name.localeCompare(b.name))
      .flatMap(({ id, name, floors }) => floors.map((floor, index) => ({ id: `${index}:${id}`, label: `${name}, floor ${index + 1}${floor.isBoss ? ' (boss)' : ''}` })));
  }
}

export function placeFor(kind: FightKind, id: string, content: ContentData, utcHour = new Date().getUTCHours()): SimPlace | undefined {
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
      const floor = content.dungeons[dungeonId]?.floors[parseInt(id)];
      const zoneId = content.world.tiles.find(tile => tile.dungeonId === dungeonId)?.zone;
      return floor && { zoneId, table: floor.encounterTable, floorGrid: floor.gridShape, dungeon: true };
    }
  }
}

export function encountersAt({ table, zoneId }: SimPlace, content: SimContent): EncounterTableEntry[] {
  return table?.length ? table : (zoneId && content.zones[zoneId]?.encounterTable) || [];
}
