import {
  BOON_CHOICE_MS, DEFAULT_BOON_CHOICES, ELIXIR_BONUS_FIELDS, MAX_BOON_DESCRIPTION, MAX_BOON_NAME, ROGUELIKE_LIMITS, boonBonusMax,
} from '@idle-party-rpg/shared';

const range = ({ min, max }: { min: number; max: number }): string => `${min}-${max}`;
const { floorCount, bands, boons, twists, choices, maxPicks } = ROGUELIKE_LIMITS;

/** The part of the dungeons cheat sheet on `roguelike`. */
export const ROGUELIKE_DESCRIPTION = ' '
  + `Optional roguelike makes the dungeon draw other floors on every run; floors must then be []. roguelike = {floorCount (${range(floorCount)}), bands (${range(bands)}), boons (${range(boons)}), choices? (${range(choices)} boons offered, default ${DEFAULT_BOON_CHOICES})}. `
  + 'A band is {fromFloor, toFloor, gridShape, encounterTable, isBoss?, rewards?, xpFactor?, coinFactor?, twists?, twistChance?}: fields as on a floor, and the bands together cover floors 1 to floorCount once each. Each floor of a run draws one encounter from its band. Nothing scales by itself: later floors are only as hard as the encounters in their band. '
  + `twists (up to ${twists.max}: {name, weight, effects}) are changes to one floor's fight, drawn with chance twistChance (0-1, default 0); effects is a list of room effects as on a tile type, without window. `
  + `A boon is {id (letters, numbers, _ or -), name (max ${MAX_BOON_NAME}), description? (max ${MAX_BOON_DESCRIPTION}), icon (an emoji), weight, maxPicks? (${range(maxPicks)}, default 1), target ({kind:'party'} or {kind:'class', className}), bonuses}. bonuses are whole numbers, at least one: ${ELIXIR_BONUS_FIELDS.map(field => `${field} (max ${boonBonusMax(field)})`).join(', ')}. Boons can't grant skills. Every class that may enter needs at least two boons it can use. `
  + `After each floor but the last the party votes on a boon for up to ${BOON_CHOICE_MS / 1000} seconds (the server picks when nobody is online); boons last until the run ends. `
  + 'XP is paid at once. Coins, drops and floor rewards go into a pot for each player, paid only when the last floor is cleared: a wipe, leaving or a party change loses it. roguelikeExample is a complete entry that can be saved once its encounters and item exist. To add, change or remove one boon use edit_dungeon_boon.';
