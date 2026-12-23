import { boonBonusesFor, canClassEquipItem, effectsOfRoom, firstSkills, itemOf, skillChoices, dungeonFloors } from '@idle-party-rpg/shared';
import type { ClassName, FightKind, ItemDefinition, PartyGridPosition, PlayerCombatSource, PlayerInspection, RoguelikeRules, SimContent } from '@idle-party-rpg/shared';
import type { ContentData } from '../types';

export {
  MAX_SIM_LEVEL, encountersAt, firstSkills, freeName, freeSeat, itemOf, missingFrom, newCharacter, placeFor, skillChoices, wearItem,
} from '@idle-party-rpg/shared';
export type { FightKind } from '@idle-party-rpg/shared';

const COLUMN_NAMES = ['back', 'middle', 'front'];

export function seatName(pos: number): string {
  return `Row ${Math.floor(pos / 3) + 1}, ${COLUMN_NAMES[pos % 3]}`;
}

export function simContentOf(content: ContentData): SimContent {
  const { monsters, items, sets, zones, encounters, henchmen, gameRules } = content;
  return { monsters, items, sets, zones, encounters, henchmen, gameRules, skills: { skills: content.skills, slotSchedules: content.skillSlotSchedules } };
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

/** A new class keeps the gear it can wear and starts over on skills. */
export function changeClass(character: PlayerCombatSource, className: ClassName, content: SimContent): PlayerCombatSource {
  const equipment = Object.fromEntries(Object.entries(character.equipment).map(([slot, id]) => {
    const item = id ? itemOf(id, content) : undefined;
    return [slot, item && canClassEquipItem(item, className) ? id : null];
  }));
  const next = { ...character, className, equipment, actionOrder: undefined };
  return { ...next, equippedSkills: firstSkills(next, content) };
}

/** The rules of the roguelike dungeon a fight choice is a floor of. */
export function roguelikeOf(kind: FightKind, fightId: string, content: ContentData): RoguelikeRules | undefined {
  return kind === 'floor' ? content.dungeons[fightId.slice(fightId.indexOf(':') + 1)]?.roguelike : undefined;
}

export function withBoons(characters: PlayerCombatSource[], boonIds: readonly string[], rules: RoguelikeRules | undefined): PlayerCombatSource[] {
  return characters.map((character) => {
    const extraBonuses = boonBonusesFor(character.className, boonIds, rules);
    return extraBonuses ? { ...character, extraBonuses } : character;
  });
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
      .flatMap(({ id, name, ...dungeon }) => dungeonFloors(dungeon).map((floor, index) => ({ id: `${index}:${id}`, label: `${name}, floor ${index + 1}${floor.isBoss ? ' (boss)' : ''}` })));
  }
}
