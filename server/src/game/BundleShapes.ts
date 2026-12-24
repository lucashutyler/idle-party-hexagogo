import {
  MAX_FURNISHING_SIZE, MAX_HOME_PLANS, MAX_ROOM_HOME_PLANS, homePlanProblems, ALL_CLASS_NAMES, COMBAT_SCROLL_KINDS, DAMAGE_TYPES, MAX_CUTSCENES, MAX_LORE_PAGES, MAX_STATION_TYPES, MAX_THEMES, MAX_COSMETICS, MAX_EMOTES, MAX_DICE_STAKES, MAX_BOSS_SCHEDULES, MAX_SEASONS, MAX_ARENAS, arenaProblems, MAX_FACTIONS, MAX_REPUTATION_CHANGES, bossScheduleProblems, factionProblems, seasonProblems, MAX_SET_LOOK_NAME, SET_EFFECTS, isHexColor, cosmeticProblems, cutsceneProblems, loreProblems, themeProblems, DUNGEON_RECORD_METRICS, ENHANCE_ACTIONS, EQUIP_SLOTS, GUILD_WAR_SETTING_INFO, ITEM_MATERIALS, MAX_ROOM_REWARD_GOLD,
  MAX_ROOM_REWARD_ITEMS, MAX_INN_NAME, MAX_ROOM_REWARD_QUANTITY, MAX_STACK, MONSTER_TIERS, QUEST_SCREENS, RARITY_DROP_RATES, ROOM_REWARD_TARGETS, SKILL_TRIGGER_VALUES,
  mapSceneryProblems, GAME_RULES_SECTIONS,
  tileLookProblems,
  MAX_BOON_DESCRIPTION, ROGUELIKE_LIMITS,
} from '@idle-party-rpg/shared';
import type { BoonBonuses, RoguelikeBand, RoguelikeBoon, RoguelikeRules, RoguelikeTwist } from '@idle-party-rpg/shared';
import type {
  ActiveEffect, DefendableRoom, DesignNote, DungeonDefinition, DungeonEntryRequirements, DungeonFloor, DungeonReward, ElixirBonuses, EncounterDefinition, EnhanceSpec,
  GuildWarSettings, HarvestNode, HenchmanDefinition, ItemDefinition, MapTransitionLink, MonsterDefinition, MonsterEnrage, MonsterSkillEntry, NpcDefinition, PassiveEffect,
  QuestDefinition, QuestPartyRule, RecipeDefinition, RoomEntryRequirements, RoomInn, RoomRewardItem, SetBonuses, SetBreakpoint, SetDefinition, SetLook, DiceTable, ShopCosmetic, ShopDefinition, ShopItem, SkillDefinition,
  TileTypeDefinition, WorldData, WorldEventDefinition, WorldMapMeta, WorldTileDefinition, ZoneDefinition, MapSceneryDefinition, GameRulesSection,
} from '@idle-party-rpg/shared';
import { z } from 'zod';
import { emoteEntryProblems } from './EmoteContent.js';
import type { ContentSnapshot } from './VersionStore.js';

/**
 * What content from another server may look like. Types here are the ones the game reads, checked field by field,
 * because the World Manager and the game client print ids, numbers and choices unescaped.
 * See docs/architecture/content.md → Moving versions between servers.
 */

const MAX_NUMBER = 1e12;
const MAX_COORDINATE = 100_000;
const MAX_LOOP_COUNT = 100;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.,:-]{0,127}$/;
const TAG_PATTERN = /<[A-Za-z/!?]/;
const HIDDEN_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const COLOR_PATTERN = /^(#[0-9a-f]{3,8}|[a-z]{1,30}|(rgb|hsl)a?\([\d.,%\s/]{1,60}\))$/i;
const PICTURE_ADDRESS = /^(https:\/\/|\/(?!\/))[^\s"'<>\\]*$/;

/** Types the shape against the content interface, so a new content field fails to compile until it is listed here. */
const object = <T>(shape: { [K in keyof Required<T>]: z.ZodType }) => z.strictObject(shape);

/** Runs another schema on part of a value, keeping its issues flat. A zod union would bury them. */
function checkWith(pick: (value: unknown) => z.ZodType | null, message: string): z.ZodType {
  return z.unknown().superRefine((value, ctx) => {
    const schema = pick(value);
    if (!schema) {
      ctx.addIssue({ code: 'custom', message });
      return;
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) for (const issue of parsed.error.issues) ctx.addIssue(issue as Parameters<typeof ctx.addIssue>[0]);
  });
}

function byKind(options: Readonly<Record<string, z.ZodType>>): z.ZodType {
  const known = new Map(Object.entries(options));
  return checkWith(value => known.get((value as { kind?: string } | null)?.kind ?? '') ?? null, `kind must be one of ${[...known.keys()].join(', ')}`);
}

export const safeId = z.string().regex(ID_PATTERN, 'may only hold letters, numbers, spaces and _ . , : -')
  .refine(id => !(id in Object.prototype) && !id.includes('..'), 'is a reserved word');
export const plainText = (max: number) => z.string().max(max)
  .refine(text => !HIDDEN_CHARACTERS.test(text), 'holds hidden characters');
const text = (max: number) => plainText(max).refine(value => !TAG_PATTERN.test(value), 'holds an HTML tag');

const name = text(200);
const longText = text(20_000);
const emoji = text(32);
const color = z.string().regex(COLOR_PATTERN, 'is not a color');
const picture = z.string().max(500).regex(PICTURE_ADDRESS, 'must be an https address or a path on this server');
const number = z.number().min(-MAX_NUMBER).max(MAX_NUMBER);
const loopCount = z.number().int().min(0).max(MAX_LOOP_COUNT);
const stackSize = z.number().int().min(1).max(MAX_STACK);
const coordinate = z.number().int().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const flag = z.boolean();
const ids = (max: number) => z.array(safeId).max(max);
const list = (entry: z.ZodType, max = 1000) => z.array(entry).max(max);
const className = z.enum(ALL_CLASS_NAMES);
const damageType = z.enum(DAMAGE_TYPES);
const position = z.strictObject({ col: coordinate, row: coordinate });
const gridShape = z.strictObject({ cols: loopCount, rows: loopCount });
const reputationChange = { factionId: safeId, amount: number };
const requiredReputation = z.strictObject({ factionId: safeId, tier: loopCount }).optional();
const encounterTable = list(z.strictObject({ encounterId: safeId, weight: number }));

const resists = {
  stunResistPercent: number.optional(), dotResistPercent: number.optional(),
  fireResistPercent: number.optional(), coldResistPercent: number.optional(), natureResistPercent: number.optional(), darkResistPercent: number.optional(),
};
const statBonuses = {
  ...resists,
  cooldownReduction: number.optional(), damagePercent: number.optional(), damageResistancePercent: number.optional(),
  damageReductionMin: number.optional(), damageReductionMax: number.optional(), magicReductionMin: number.optional(), magicReductionMax: number.optional(),
  bonusAttackMin: number.optional(), bonusAttackMax: number.optional(), flatHp: number.optional(), percentHp: number.optional(),
};
const rewardPercents = { xpPercent: number.optional(), goldPercent: number.optional(), dropPercent: number.optional() };

const furnishingSide = z.number().int().min(1).max(MAX_FURNISHING_SIZE);
const item = object<Omit<ItemDefinition, 'variant'>>({
  id: safeId, name, description: longText.optional(),
  rarity: z.enum(Object.keys(RARITY_DROP_RATES) as [string, ...string[]]),
  equipSlot: z.enum(EQUIP_SLOTS).optional(),
  classRestriction: list(className, 50).optional(),
  ...resists,
  bonusAttackMin: number.optional(), bonusAttackMax: number.optional(),
  damageReductionMin: number.optional(), damageReductionMax: number.optional(), magicReductionMin: number.optional(), magicReductionMax: number.optional(),
  value: number.optional(), consumable: flag.optional(),
  potion: byKind({
    heal: z.strictObject({ kind: z.string(), amount: number, belowHpPercent: number.optional() }),
    cure: z.strictObject({ kind: z.string() }),
    revive: z.strictObject({ kind: z.string(), hpPercent: number }),
  }).optional(),
  elixir: z.strictObject({ durationMinutes: number, bonuses: object<ElixirBonuses>({ ...statBonuses, ...rewardPercents }) }).optional(),
  material: z.enum(ITEM_MATERIALS).optional(), socketable: flag.optional(), enchantment: flag.optional(),
  iconEmoji: emoji.optional(), iconColor: color.optional(), grantedSkillIds: ids(100).optional(),
  salvage: list(z.strictObject({ itemId: safeId, quantity: number, chance: number.optional() })).optional(),
  teachesRecipeId: safeId.optional(), portal: flag.optional(), rune: flag.optional(),
  combatScroll: z.strictObject({ kind: z.enum(COMBAT_SCROLL_KINDS) }).optional(),
  furnishing: z.strictObject({ width: furnishingSide, height: furnishingSide }).optional(),
});

const monster = object<MonsterDefinition>({
  id: safeId, name, hp: number, damage: number, damageType, xp: number, goldMin: number, goldMax: number,
  drops: list(z.strictObject({ itemId: safeId, chance: number })).optional(),
  resistances: list(z.strictObject({ damageType, flatReduction: number, percentReduction: number })).optional(),
  skills: list(object<MonsterSkillEntry>({ skillId: safeId, value: number, cooldown: number, castTime: number.optional(), damageType: damageType.optional() })).optional(),
  attackInterval: number.optional(), passive: flag.optional(), description: longText.optional(), level: number.optional(),
  tier: z.enum(MONSTER_TIERS).optional(),
  enrage: object<MonsterEnrage>({ afterSeconds: number, stepSeconds: number.optional(), stepPercent: number.optional(), maxStacks: number.optional() }).optional(),
  reputation: list(z.strictObject(reputationChange), MAX_REPUTATION_CHANGES).optional(),
});

const encounter = object<EncounterDefinition>({
  id: safeId, name, type: z.enum(['random', 'explicit']),
  monsterPool: list(z.strictObject({ monsterId: safeId, min: loopCount, max: loopCount })).optional(),
  roomMax: loopCount.optional(),
  placements: list(z.strictObject({ monsterId: safeId, gridPosition: number })).optional(),
  gridShape: gridShape.optional(),
});

const zone = object<ZoneDefinition>({
  id: safeId, displayName: name, encounterTable, levelRange: z.tuple([number, number]), starterZone: flag.optional(),
});

const setBonuses = object<SetBonuses>({ ...statBonuses, grantedSkillIds: ids(100).optional() });
const hexColor = color.refine(isHexColor, 'must be a color like #aabbcc');
const setLook = object<SetLook>({ effect: z.enum(SET_EFFECTS), color: hexColor, color2: hexColor.optional(), name: text(MAX_SET_LOOK_NAME).optional() });
const set = object<SetDefinition>({
  id: safeId, name, itemIds: ids(500), classRestriction: list(className, 50).optional(),
  breakpoints: list(object<SetBreakpoint>({ piecesRequired: number, bonuses: setBonuses, look: setLook.optional() }), 100),
});

const shop = object<ShopDefinition>({
  id: safeId, name, inventory: list(object<ShopItem>({ itemId: safeId, price: number.optional(), requiredReputation }), 5000),
  henchmanIds: ids(1000).optional(), services: list(z.strictObject({ recipeId: safeId, price: number })).optional(),
  markupPercent: number.optional(), buybackPercent: number.optional(),
  cosmetics: list(object<ShopCosmetic>({ cosmeticId: safeId, price: number, requiredReputation }), MAX_COSMETICS).optional(),
  diceTable: object<DiceTable>({ stakes: list(number, MAX_DICE_STAKES), dailyStakeLimit: number, evenPays: number, sevenPays: number, requiredReputation }).optional(),
  requiredReputation,
});

const henchman = object<HenchmanDefinition>({
  id: safeId, name, description: longText.optional(), className, level: number, maxHp: number, baseDamage: number, damageType: damageType.optional(),
  skillIds: ids(100), emoji, artworkUrl: picture.optional(),
});

const quantities = list(z.strictObject({ itemId: safeId, quantity: number }), 100);
const recipe = object<RecipeDefinition>({
  id: safeId, name, description: longText.optional(), classRestriction: list(className, 50).optional(), requiredLevel: number.optional(), requiredCraftLevel: number.optional(),
  durationSeconds: number, xpReward: number.optional(), ingredients: quantities, result: z.strictObject({ itemId: safeId, quantity: number }).optional(),
  enhance: object<EnhanceSpec>({ action: z.enum(ENHANCE_ACTIONS), materials: list(z.enum(ITEM_MATERIALS), 50).optional(), toLevel: number.optional() }).optional(),
  mustLearn: flag.optional(), stationTypeIds: ids(MAX_STATION_TYPES).optional(),
});

const npc = object<NpcDefinition>({
  id: safeId, name, emoji, greeting: longText, artworkUrl: picture.optional(), questIds: ids(1000).optional(),
});

const stage = { kind: z.string(), stage: loopCount.optional() };
const party = object<QuestPartyRule>({ minPlayers: number.optional(), noHires: flag.optional() }).optional();
const quest = object<QuestDefinition>({
  id: safeId, name, description: longText, scope: z.enum(['solo', 'party_shared']),
  objectives: list(byKind({
    kill: z.strictObject({ ...stage, monsterId: safeId, count: number, party }),
    hunt: z.strictObject({ ...stage, count: number, monsterIds: ids(1000).optional(), tier: z.enum(MONSTER_TIERS).optional(), zoneId: safeId.optional(), party }),
    collect: z.strictObject({ ...stage, itemId: safeId, count: number }),
    visit: z.strictObject({ ...stage, tileId: safeId }),
    clear: z.strictObject({ ...stage, dungeonId: safeId, count: number }),
    open: z.strictObject({ ...stage, screen: z.enum(QUEST_SCREENS) }),
  }), 100),
  rewards: list(byKind({
    xp: z.strictObject({ kind: z.string(), amount: number }),
    gold: z.strictObject({ kind: z.string(), amount: number }),
    item: z.strictObject({ kind: z.string(), itemId: safeId, quantity: stackSize }),
    recipe: z.strictObject({ kind: z.string(), recipeId: safeId }),
    reputation: z.strictObject({ kind: z.string(), ...reputationChange }),
  }), 100),
  prerequisiteQuestIds: ids(50).optional(), requiredLevel: number.optional(), requiredReputation, repeat: z.enum(['once', 'weekly']).optional(),
  completionText: longText.optional(), stageTexts: list(longText, 100).optional(), levelCap: number.optional(), endsTutorial: flag.optional(),
});

const roguelikeBand = object<RoguelikeBand>({
  fromFloor: loopCount, toFloor: loopCount, gridShape, encounterTable, isBoss: flag.optional(), rewards: list(z.lazy(() => dungeonReward)).optional(),
  xpFactor: number.optional(), coinFactor: number.optional(), twistChance: number.optional(),
  twists: list(object<RoguelikeTwist>({ name, weight: number, effects: z.lazy(() => roomEffects) }), ROGUELIKE_LIMITS.twists.max).optional(),
});
const roguelikeBoon = object<RoguelikeBoon>({
  id: safeId, name, description: text(MAX_BOON_DESCRIPTION).optional(), icon: emoji, weight: number, maxPicks: loopCount.optional(),
  target: byKind({ party: z.strictObject({ kind: z.string() }), class: z.strictObject({ kind: z.string(), className }) }),
  bonuses: object<BoonBonuses>(statBonuses),
});

const dungeonReward = object<DungeonReward>({
  itemId: safeId, chance: number, minQty: z.number().int().min(0).max(MAX_STACK).optional(), maxQty: stackSize.optional(), classRestriction: list(className, 50).optional(),
});
const dungeon = object<DungeonDefinition>({
  id: safeId, name, description: longText.optional(),
  floors: list(object<DungeonFloor>({
    floorNumber: number, gridShape, encounterTable, isBoss: flag.optional(), rewards: list(dungeonReward).optional(), xpFactor: number.optional(), coinFactor: number.optional(),
  }), 200),
  entryRequirements: object<DungeonEntryRequirements>({
    minLevel: number.optional(), maxLevel: number.optional(), requiredItemId: safeId.optional(), consumeRequiredItem: flag.optional(), requiredClasses: list(className, 50).optional(),
    minPartySize: number.optional(), maxPartySize: number.optional(), minDistinctClasses: number.optional(), maxDistinctClasses: number.optional(),
  }).optional(),
  firstClearRewards: list(dungeonReward).optional(), firstClearXp: number.optional(), firstClearGold: number.optional(),
  records: list(z.enum(DUNGEON_RECORD_METRICS), 20).optional(),
  roguelike: object<RoguelikeRules>({
    floorCount: loopCount, bands: list(roguelikeBand, ROGUELIKE_LIMITS.bands.max), boons: list(roguelikeBoon, ROGUELIKE_LIMITS.boons.max), choices: loopCount.optional(),
  }).optional(),
});

const passiveEffect = object<PassiveEffect>({
  kind: safeId, valuePerLevel: number.optional(), flatValue: number.optional(), perPartyMember: flag.optional(), condition: safeId.optional(), targetClass: className.optional(),
  hpThreshold: number.optional(), dotPercent: number.optional(), dotTicks: loopCount.optional(), partyWide: flag.optional(), stackGroup: safeId.optional(), stackFactor: number.optional(),
  perDistinctClass: flag.optional(),
});
const activeEffect = object<ActiveEffect>({
  kind: safeId, stunChance: number.optional(), healMultiplier: number.optional(), hitCount: loopCount.optional(), damagePercent: number.optional(), damagePerLevel: number.optional(),
  sameClassBonus: number.optional(), markMultiplier: number.optional(), reflectPercent: number.optional(), dotPercent: number.optional(), dotTicks: loopCount.optional(),
  debuffPercent: number.optional(), debuffDuration: number.optional(), shieldMultiplier: number.optional(), holyMultiplier: number.optional(), buffPercent: number.optional(), isAoe: flag.optional(),
});
const skill = object<SkillDefinition>({
  id: safeId, name, description: longText, className, type: z.enum(['passive', 'active', 'attack']), unlockLevel: number.nullable(), sortOrder: number,
  passiveEffects: list(passiveEffect, 50).optional(), activeEffects: list(activeEffect, 50).optional(),
  cooldown: number.optional(), charge: number.optional(), recovery: number.optional(), castTime: number.optional(), warmup: number.optional(),
  trigger: z.enum(SKILL_TRIGGER_VALUES).optional(), damageType: damageType.optional(),
});
const skillSlotSchedule = z.strictObject({
  className, slots: list(z.strictObject({ type: z.enum(['passive', 'active']), unlocksAtLevel: number }), 100),
});

const designNote = object<DesignNote>({
  id: safeId, title: name, body: plainText(500_000), tags: list(text(200), 100).optional(), author: text(320), createdAt: text(64), updatedAt: text(64),
});

const worldEvent = object<WorldEventDefinition>({
  id: safeId, name, description: longText, icon: emoji.optional(),
  schedule: byKind({
    once: z.strictObject({ kind: z.string(), startsAt: text(64), endsAt: text(64) }),
    weekly: z.strictObject({ kind: z.string(), days: list(number, 7), time: text(16), durationMinutes: number }),
  }),
  modifiers: z.strictObject({ ...rewardPercents, monsterHpPercent: number.optional(), monsterDamagePercent: number.optional() }),
  announce: flag.optional(),
});

const entryRequirements = object<RoomEntryRequirements>({ minLevel: number.optional(), requiredItemId: safeId.optional(), requiredQuestIds: ids(100).optional(), minGuildLevel: number.optional() }).optional();
const roomEffects = list(z.strictObject({
  name: name.optional(),
  target: byKind({
    party: z.strictObject({ kind: z.string() }),
    class: z.strictObject({ kind: z.string(), className }),
    monsters: z.strictObject({ kind: z.string() }),
    monster_ids: z.strictObject({ kind: z.string(), monsterIds: ids(1000), groupName: name.optional() }),
  }),
  window: z.strictObject({ fromHour: number, toHour: number }).optional(),
  damagePercent: number.optional(), damageTakenPercent: number.optional(), hpPercent: number.optional(), speedPercent: number.optional(),
}), 50);

const harvest = object<HarvestNode>({
  name, icon: emoji.optional(), verb: name.optional(), waitMinutes: number, minLevel: number.optional(), loot: list(dungeonReward, 100),
});

const tileType = object<TileTypeDefinition>({
  id: safeId, name, icon: emoji, color, traversable: flag, requiredItemId: safeId.optional(), entryRequirements, effects: roomEffects.optional(), harvest: harvest.optional(),
  look: z.unknown().optional(), guildHall: z.literal(true).optional(),
}).superRefine((entry, ctx) => {
  const { id, look } = entry as TileTypeDefinition;
  if (look === undefined) return;
  const problems = tileLookProblems(id, look);
  if (problems.length === 0) checkTexts(look, ['look'], /^(ground|types)$/, ctx);
  for (const message of problems.slice(0, 5)) ctx.addIssue({ code: 'custom', message });
});

const defendable = object<DefendableRoom>({
  gold: z.number().int().min(1).max(MAX_ROOM_REWARD_GOLD).optional(),
  items: list(object<RoomRewardItem>({
    itemId: safeId, quantity: z.number().int().min(1).max(MAX_ROOM_REWARD_QUANTITY), chance: z.number().positive().max(1).optional(),
  }), MAX_ROOM_REWARD_ITEMS).optional(),
  to: z.enum(ROOM_REWARD_TARGETS),
});

/** Within the game's own bounds: they decide how long the daily battles keep the server busy. */
function warNumber(key: keyof GuildWarSettings): z.ZodType {
  const info = GUILD_WAR_SETTING_INFO[key];
  if (info.kind !== 'number') throw new Error(`${key} is not a number`);
  const bounded = z.number().min(info.min).max(info.max);
  return (info.whole ? bounded.int() : bounded).optional();
}

const guildWar = object<GuildWarSettings>({
  battleTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 20:00').optional(),
  lockMinutes: warNumber('lockMinutes'), maxRoomsPerGuild: warNumber('maxRoomsPerGuild'), minMemberHours: warNumber('minMemberHours'),
  minFighterLevel: warNumber('minFighterLevel'), minGuildMembers: warNumber('minGuildMembers'),
  healthScale: warNumber('healthScale'), damageScale: warNumber('damageScale'), healingScale: warNumber('healingScale'), buffCopyShare: warNumber('buffCopyShare'),
  levelGap: flag.optional(), stunGuardSeconds: warNumber('stunGuardSeconds'), suddenDeathSeconds: warNumber('suddenDeathSeconds'),
  timeLimitSeconds: warNumber('timeLimitSeconds'), headStartSeconds: warNumber('headStartSeconds'),
});

const inn = object<RoomInn>({ open: z.literal(true), name: text(MAX_INN_NAME).optional() });

const room = object<WorldTileDefinition>({
  id: safeId, mapId: safeId, col: coordinate, row: coordinate, type: safeId, zone: safeId, name,
  zoneName: name.optional(), noXp: flag.optional(), levels: z.tuple([number, number]).optional(),
  encounterTable: encounterTable.optional(), shopId: safeId.optional(), npcId: safeId.optional(), dungeonId: safeId.optional(), requiredItemId: safeId.optional(), entryRequirements,
  transitions: list(object<MapTransitionLink>({ mapId: safeId, tileId: safeId, entryRequirements }), 100).optional(),
  waypoint: z.strictObject({ cost: number }).optional(),
  inn: inn.optional(),
  homePlanIds: ids(MAX_ROOM_HOME_PLANS).min(1).optional(),
  effects: checkWith(value => (value === 'none' ? z.literal('none') : roomEffects), '').optional(),
  harvest: checkWith(value => (value === 'none' ? z.literal('none') : harvest), '').optional(),
  defendable: defendable.optional(),
  worldGate: z.literal(true).optional(),
});

const map = object<WorldMapMeta>({ id: safeId, name, startTile: position, worldPosition: position.optional(), parentMapId: safeId.optional() });

export const WORLD_FIELDS = { startTile: position, defaultMapId: safeId, guildWar: guildWar.optional() } satisfies Record<Exclude<keyof WorldData, 'maps' | 'tiles'>, z.ZodType>;
const MAX_MAPS = 500;
export const MAP_LIST = { entry: map, max: MAX_MAPS };

/** For content with its own strict check. What that lacks is the rule on tags, and on ids of other content. */
const selfChecked = (problemsOf: (entry: unknown) => string[], idField: RegExp) => z.unknown().superRefine((entry, ctx) => {
  const problems = problemsOf(entry);
  if (problems.length === 0) checkTexts(entry, [], idField, ctx);
  for (const message of problems.slice(0, 5)) ctx.addIssue({ code: 'custom', message });
});
const cutscene = selfChecked(cutsceneProblems, /id$/i);
const lore = selfChecked(loreProblems, /id$/i);
const bossSchedule = selfChecked(bossScheduleProblems, /id$/i);
const theme = selfChecked(themeProblems, /^id$/);
const cosmetic = selfChecked(cosmeticProblems, /^id$/);
const season = selfChecked(seasonProblems, /ids?$/i);
const arena = selfChecked(arenaProblems, /ids?$/i);
const faction = selfChecked(factionProblems, /id$/i);
const homePlan = selfChecked(homePlanProblems, /^id$/);
const emote = selfChecked(emoteEntryProblems, /^id$/);
export const gameRulesShape = (section: GameRulesSection): z.ZodType => selfChecked(GAME_RULES_SECTIONS[section].problemsOf, /id$/i);
/** Every map has at most one entry, under its own id. */
const mapScenery = selfChecked(entry => mapSceneryProblems(entry as MapSceneryDefinition), /^(id|type|types|notTypes|usualGround)$/);

function checkTexts(value: unknown, path: (string | number)[], idField: RegExp, ctx: z.RefinementCtx): void {
  if (typeof value === 'string') {
    const field = path.filter(part => typeof part === 'string').pop() ?? '';
    const parsed = (idField.test(field) ? safeId : longText).safeParse(value);
    if (!parsed.success) ctx.addIssue({ code: 'custom', path, message: parsed.error.issues[0].message });
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => checkTexts(entry, [...path, index], idField, ctx));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value)) checkTexts(entry, [...path, key], idField, ctx);
  }
}

export const ROOM_LIST = { entry: room, max: 100_000 };

/** `keptWhenAbsent` marks the sections a deploy leaves alone when a version lacks them. */
export interface SectionShape {
  entry: z.ZodType;
  max: number;
  keptWhenAbsent?: true;
}

/** Every list in a snapshot. Typed so a new snapshot key fails to compile until it is listed. */
export const SECTION_SHAPES: Readonly<Record<Exclude<keyof ContentSnapshot, 'world' | 'gameRules'>, SectionShape>> = {
  monsters: { entry: monster, max: 10_000 },
  items: { entry: item, max: 10_000 },
  zones: { entry: zone, max: 10_000 },
  encounters: { entry: encounter, max: 10_000 },
  sets: { entry: set, max: 10_000 },
  shops: { entry: shop, max: 10_000 },
  recipes: { entry: recipe, max: 10_000 },
  npcs: { entry: npc, max: 10_000 },
  quests: { entry: quest, max: 5_000 },
  dungeons: { entry: dungeon, max: 1_000 },
  henchmen: { entry: henchman, max: 10_000, keptWhenAbsent: true },
  tileTypes: { entry: tileType, max: 10_000, keptWhenAbsent: true },
  skills: { entry: skill, max: 5_000, keptWhenAbsent: true },
  skillSlotSchedules: { entry: skillSlotSchedule, max: 100, keptWhenAbsent: true },
  designNotes: { entry: designNote, max: 10_000, keptWhenAbsent: true },
  worldEvents: { entry: worldEvent, max: 1_000, keptWhenAbsent: true },
  bossSchedules: { entry: bossSchedule, max: MAX_BOSS_SCHEDULES, keptWhenAbsent: true },
  mapScenery: { entry: mapScenery, max: MAX_MAPS, keptWhenAbsent: true },
  cutscenes: { entry: cutscene, max: MAX_CUTSCENES, keptWhenAbsent: true },
  lore: { entry: lore, max: MAX_LORE_PAGES, keptWhenAbsent: true },
  themes: { entry: theme, max: MAX_THEMES, keptWhenAbsent: true },
  cosmetics: { entry: cosmetic, max: MAX_COSMETICS, keptWhenAbsent: true },
  seasons: { entry: season, max: MAX_SEASONS, keptWhenAbsent: true },
  arenas: { entry: arena, max: MAX_ARENAS, keptWhenAbsent: true },
  factions: { entry: faction, max: MAX_FACTIONS, keptWhenAbsent: true },
  homePlans: { entry: homePlan, max: MAX_HOME_PLANS, keptWhenAbsent: true },
  emotes: { entry: emote, max: MAX_EMOTES, keptWhenAbsent: true },
};
