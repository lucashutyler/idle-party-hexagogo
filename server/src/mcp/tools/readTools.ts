import { MCP_SCHEMA_HASH, MCP_SCHEMA_VERSION } from '../schemaVersion.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { WORLD_EVENTS_PER_DAY } from '../../game/social/NotificationService.js';
import { CUTSCENE_EXAMPLE } from '../cutsceneExample.js';
import { ELIXIR_EXAMPLE, HENCHMAN_EXAMPLE, ITEM_EXAMPLE, MONSTER_EXAMPLE, SET_EXAMPLE, SKILL_EXAMPLE } from '../elementExamples.js';
import { LORE_EXAMPLE } from '../loreExample.js';
import { BOSS_SCHEDULE_EXAMPLE } from '../bossScheduleExample.js';
import { COSMETIC_EXAMPLES } from '../cosmeticExamples.js';
import { SEASON_EXAMPLE } from '../seasonExample.js';
import { ARENA_EXAMPLE } from '../arenaExample.js';
import { FACTION_EXAMPLE } from '../factionExample.js';
import { FURNISHING_EXAMPLE, HALL_PLAN_EXAMPLE, HOME_PLAN_EXAMPLE } from '../homePlanExample.js';
import { ROGUELIKE_EXAMPLE } from '../roguelikeExample.js';
import { ROGUELIKE_DESCRIPTION } from '../roguelikeDescription.js';
import { EMOTE_EXAMPLES } from '../emoteExamples.js';
import { THEME_EXAMPLE } from '../themeExample.js';
import {
  ALL_CLASS_NAMES, COMBAT_PACE, MAIN_QUEST_PREFIX, describeMapScenery, describeTileLook, paceActionSeconds, GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS,
  MAX_GUILD_ROOMS, MAX_INN_NAME, MAX_ROOM_REWARD_GOLD, MAX_ROOM_REWARD_ITEMS, MAX_ROOM_REWARD_QUANTITY, resolveGuildWarSettings,
  BUYBACK_PERCENT_RANGE, ECONOMY_RULE_INFO, GUILD_LEVEL_NUMBERS, GUILD_PERK_EFFECTS, HALL_STYLE_LABEL, MARKUP_PERCENT_RANGE, MENTORING_RULE_INFO, MENTOR_FIGHT_REACH, SOLO_HELP_FULL_LEVELS, SOLO_HELP_LAST_LEVEL, SOLO_HELP_RULE_INFO, partyXpShare,
} from '@idle-party-rpg/shared';
import type { MapSceneryDefinition, ShopDefinition, SkillSlot, TileTypeLook, WorldData, WorldMapMeta, WorldTileDefinition } from '@idle-party-rpg/shared';
import {
  CUTSCENE_ART_KINDS,
  CUTSCENE_STEP_INFO,
  CUTSCENE_TRIGGER_INFO,
  LORE_TRIGGER_INFO,
  MAX_LORE_ID,
  MAX_LORE_ORDER,
  MAX_LORE_PAGES,
  MAX_LORE_SERIES,
  MAX_LORE_TEXT,
  MAX_LORE_TITLE,
  MAX_LORE_TRIGGERS,
  MAX_CUTSCENE_ACTOR_NAME,
  MAX_CUTSCENE_CAST,
  MAX_CUTSCENE_JSON,
  MAX_CUTSCENE_LAYERS,
  MAX_CUTSCENE_NAME,
  MAX_CUTSCENE_REPEAT_MINUTES,
  MAX_CUTSCENE_STEPS,
  MAX_CUTSCENE_TRIGGERS,
  MAX_CUTSCENES,
  MAX_THEME_CREDIT,
  MAX_THEME_DESCRIPTION,
  MAX_THEME_ID,
  MAX_THEME_NAME,
  MAX_THEMES,
  DEFAULT_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_NAME, MAX_BOSS_REWARDS, MAX_BOSS_SCHEDULES, MAX_BOSS_TEXT,
  ARENA_AWAY_DAYS, ARENA_PROPOSAL_HOURS, ARENA_RULE_INFO, ARENA_SEASON_MATCHES, ARENA_SEASON_OPPONENTS, ARENA_START_RATING, MAX_ARENAS, MAX_ARENA_LEVEL, MAX_ARENA_NAME,
  MAX_ARENA_REWARD_COSMETICS, MAX_ARENA_ROUND_MINUTES, MAX_ARENA_TEAM, MAX_ARENA_TEXT, MAX_ARENA_TOURNAMENTS, MAX_TOURNAMENT_ROUND_MINUTES, MIN_ARENA_ROUND_MINUTES,
  MIN_ARENA_TEAM, MIN_TOURNAMENT_ROUND_MINUTES, MIN_TOURNAMENT_TEAMS,
  HOME_COLS, HOME_ROWS, MAX_FURNISHING_SIZE, MAX_HOME_PIECES, MAX_HOME_PLANS, MAX_HOME_PLAN_DESCRIPTION, MAX_HOME_PLAN_NAME, MAX_HOME_PRICE, MAX_ROOM_HOME_PLANS,
  MAX_FACTIONS, MAX_FACTION_DESCRIPTION, MAX_FACTION_NAME, MAX_FACTION_TIERS, MAX_FACTION_TIER_NAME, MAX_REPUTATION_CHANGES, MAX_STANDING, MIN_FACTION_TIERS,
  MAX_SEASONS, MAX_SEASON_DAYS, MAX_SEASON_LADDERS, MAX_SEASON_LADDER_NAME, MAX_SEASON_LEVEL, MAX_SEASON_NAME, MAX_SEASON_RANK, MAX_SEASON_REWARDS,
  MAX_SEASON_REWARD_COSMETICS, MAX_SEASON_TEXT, MIN_SEASON_DAYS, SEASON_BOARD_INFO, SEASON_GUILD_MEMBER_DAYS,
  RESERVED_THEME_IDS,
  MIN_CUTSCENE_REPEAT_MINUTES,
  ARMOR_K,
  BOSS_TARGET_SECONDS,
  ELITE_DPS_MULTIPLIER,
  ELITE_HP_MULTIPLIER,
  ENRAGE_MAX_STACKS,
  ENRAGE_STEP_PERCENT,
  ENRAGE_STEP_SECONDS,
  ENRAGE_TIER_DEFAULTS,
  GOLD_PER_XP,
  LEVEL_CON_INFO,
  LEVEL_GAP_MAX,
  LEVEL_GAP_MIN,
  MASTERY_BONUS_PER_RANK,
  MASTERY_THRESHOLDS,
  MAX_MITIGATION,
  MONSTER_SKILL_CATALOG,
  MONSTER_TIERS,
  RAID_TARGET_SECONDS,
  REFERENCE_PARTY,
  REFERENCE_PARTY_STEADY_DPS,
  ROLE_MODIFIERS,
  SKILL_CARD_TYPE_INFO,
  SKILL_OPTION_CATALOG,
  SKILL_TRIGGER_INFO,
  TIER_DEFAULT_ATTACK_INTERVAL,
  TIER_HP_RATIOS,
  TIER_XP_BONUS,
  TRASH_DPS_PER_CLASS_HP,
  TRASH_HP_PER_CLASS_DAMAGE,
  HIRE_LEVEL_LIMIT,
  PARTY_XP_SHARE,
  STARTER_ZONE_LONE_XP_SHARE,
  XP_LEVEL_GAP,
  XP_INCOME_DOUBLING_LEVELS,
  EMOTE_MOTIONS,
  EMOTE_MOTION_INFO,
  MAX_EMOTES,
  MAX_EMOTE_LINE,
  MAX_EMOTE_NAME,
  MAX_EMOTE_ORDER,
  MAX_ROOM_EMOTES,
  COSMETIC_KINDS,
  MAX_SET_LOOK_NAME,
  SET_EFFECTS,
  SET_EFFECT_INFO,
  COSMETIC_KIND_INFO,
  MAX_COSMETICS,
  MAX_DICE_STAKES,
  MAX_COSMETIC_DESCRIPTION,
  MAX_COSMETIC_ID,
  MAX_COSMETIC_NAME,
  MAX_DYE_COLORS,
  MAX_GOLD,
  XP_INCOME_PARTY_L10_PER_DAY,
  XP_INCOME_SOLO_L1_PER_DAY,
  suggestMonsterStats,
} from '@idle-party-rpg/shared';
import { ENRAGE_LIMITS, MONSTER_LEVEL_MAX, MONSTER_LEVEL_MIN } from '../../admin/contentChecks.js';
import { DRAFT_CONTENT_TYPES } from '../../game/DraftEditor.js';
import type { DraftContentType } from '../../game/DraftEditor.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { toolResult, errorMessage } from './mcpResult.js';

/** The content types editable through the generic draft-write surface — single source of truth, shared with writeTools.ts. */
const CONTENT_TYPES = DRAFT_CONTENT_TYPES;

/** What `get_content_schema` describes: the content types, and what is edited through its own tools. */
export const SCHEMA_TOPICS = [...CONTENT_TYPES, 'guildWar', 'gameRules'] as const;
export type SchemaTopic = (typeof SCHEMA_TOPICS)[number];

/** Per-type field-shape cheat sheet, verbatim — used by `get_content_schema` so the calling AI doesn't have to guess field names. */
const SCHEMA_MARKER = { schemaVersion: MCP_SCHEMA_VERSION, schemaHash: MCP_SCHEMA_HASH };

const CONTENT_TYPE_DESCRIPTIONS: Record<DraftContentType, string> = {
  monsters: "MonsterDefinition — id, name, hp, damage, damageType ('physical'|'magical'|'holy'|'fire'|'cold'|'nature'|'dark'; fire, cold, nature and dark are kinds of magical damage, so a player's magic armor and Bless work on them, then that player's resistance to the element), xp, goldMin, goldMax, optional attackInterval (seconds between the monster's actions; default 1, minimum 0.3 — lower = faster attacks; combat is real-time and every unit acts on its own timer), optional description (combat-popup flavor text), optional drops (ItemDrop[]: {itemId, chance}), optional resistances (Resistance[]: {damageType, flatReduction, percentReduction} — change incoming player damage of that type: flatReduction is an armor rating, percentReduction is 0-75 or negative for a weakness, -100 at most = double damage; an entry for fire, cold, nature or dark applies INSTEAD of the magical entry, and a magical entry covers the elements that have none of their own; one entry per type), optional skills (MonsterSkillEntry[]: {skillId, value, cooldown, castTime?, damageType?} — skillId must be a key of monsterSkillCatalog (returned alongside this description); value is the damage/heal/DoT amount per the catalog effect (for a `buff` effect it is the percent added to the monster's own damage per use, stacking to a cap; buff-stripping player skills remove it); cooldown is SECONDS after use (0 = usable on every action); castTime overrides the catalog's default wind-up in seconds (a cast is telegraphed to players and can be interrupted/countered); damageType overrides what the catalog's skill deals (only on a `damage` or `dot` effect). On each action a monster uses the first listed skill that is off cooldown and would have an effect, else it auto-attacks; unknown skillIds are skipped), optional reputation ({factionId, amount}[], at most " + MAX_REPUTATION_CHANGES + ", each faction once, amount a whole number and not 0 — standing every player who is paid for the fight gains or loses for each one killed, in full and never split; hired fighters earn none; kills move a standing only between the faction's killFloor and killCap), optional passive:true (makes it a \"wall\": never acts, doesn't count toward victory — use for tactical obstacles, not real enemies), optional level (whole number 1-200), optional tier ('trash'|'elite'|'boss'|'raid', absent = 'trash'), optional enrage ({afterSeconds, stepSeconds?, stepPercent?, maxStacks?}). LEVEL: an authored level turns on level-relative scaling against players — damage between a player and the monster is multiplied by a level-gap factor (0.5-1.5, steeper at higher levels), armor/resistance ratings are judged against the attacker's level, players see a level badge with a difficulty colour, and XP follows the level gap (see levelScaling.xpPay): less for players far above it, more when it is over the highest human in the fight. NO LEVEL = NO LEVEL SCALING: the monster fights exactly on its raw stats against every player, with no gap factor and flat XP, and players see no level number. Nothing is inferred for an unset level; set one deliberately (suggestMonsterStats in levelScaling.statTemplates gives on-level stats). TIER: never inferred from HP or from a dungeon floor's isBoss flag. Elite/boss/raid fights get a live win forecast; boss/raid monsters get a boss bar, stall out only after 180 s without progress (30 s otherwise), and enrage by default. ENRAGE: outgoing damage (autos, skills, DoTs) x (1 + stacks x stepPercent); the first stack lands at afterSeconds, then one every stepSeconds (default 30) up to maxStacks (default 30); stepPercent is a FRACTION (default 0.10 = +10 % per stack). Absent = the tier default (boss 480 s, raid 3600 s, trash/elite never); an explicit enrage applies on any tier. See levelScaling (returned alongside this description) for templates, con bands, mastery thresholds and defaults. example is a complete entry.",
  items: "ItemDefinition — id, name, rarity ('janky'|'common'|'uncommon'|'rare'|'epic'|'legendary'|'heirloom'), optional description (flavor text shown in the item popup; keep it under 200 characters), optional equipSlot (NOT 'slot'; EquipSlot union: head/shoulders/chest/bracers/gloves/mainhand/offhand/twohanded/foot/ring/necklace/back/relic — omit entirely for non-equippable items), optional bonusAttackMin/Max, damageReductionMin/Max, magicReductionMin/Max, optional classRestriction (string[] of class names that can equip), optional value (gold, absent = 1: what sale prices and shop markups are worked out from; it sells for all of it unless the game rules' economy section pays less), optional consumable (boolean, marks a use item), optional material (equippable gear only: 'metal'|'leather'|'wood'|'cloth'|'jewelry' — decides which class can upgrade it: Knight works leather and wood, Archer metal, Bard cloth; seed defaults, the recipes decide), optional potion (combat potion, drunk automatically from the potion belt: {kind:'heal', amount, belowHpPercent? (default 40)} | {kind:'cure'} (clears poisons and debuffs) | {kind:'revive', hpPercent} (once per party per fight); a player drinks at most 2 potions per fight with a 60 s shared cooldown), optional elixir ({durationMinutes (1-240), bonuses: SetBonuses without grantedSkillIds, plus xpPercent, goldPercent and dropPercent (booster: whole percent 0-25 each, more XP or coins for the drinker from won fights, or better item drop chances for the party, where only the best running dropPercent counts; first-clear rewards never change)} — a timed buff the drinker gets; pair with classRestriction to make it one class only; one elixir active at a time), optional socketable (true = a gem: its bonusAttack/damageReduction/magicReduction fields and grantedSkillIds apply to the item it is set in), optional enchantment (true = an enchant a Priest puts on an item, at most one per item; same fields apply), optional stunResistPercent and dotResistPercent (whole percent 0-40: how much shorter stuns, silences included, last on the wearer, and how much less poisons, bleeds and curses hurt; not raised by upgrades or heirloom level; valid on gear, gems and enchants; everything a player has adds up to at most 40, so it eases a Priest's or Bard's job and never replaces it), optional fireResistPercent, coldResistPercent, natureResistPercent and darkResistPercent (whole percent 0-40, how much less that element hurts the wearer, after magic armor; same places and the same rules as stunResistPercent, at most 40 per element from everything a player has; keep one item at 15 or less), optional salvage ({itemId, quantity (1-99), chance? (above 0, at most 1, rolled per copy; absent = always)}[] — a player can break copies down for these materials; without it the item can't be salvaged; set gems come back, upgrades and enchants don't; keep the materials worth less than crafting the item costs), optional teachesRecipeId (a recipe scroll: used up to learn that recipe, which must have mustLearn; hand it out through drops, shops or rewards like any item), optional portal (true = a town portal scroll: an owner or leader uses it up to take the whole party to their own bound town, or the start room if they never bound one; every member must have found that room and pass its gate, and it doesn't work in a dungeon), optional rune (true = a teleport rune, e.g. {id:'teleport_rune', name:'Teleport Rune', rarity:'uncommon', value:25, consumable:true, rune:true}: a recipe has it as its result and needs no other field for it; the crafter picks a walkable room they have found when queueing, and that copy, used up by an owner or leader, takes the whole party there under the portal's rules. No content names the room. Copies from drops, shops or rewards lead nowhere, so give it only through a recipe. Never ask for one as a recipe ingredient, a collect objective or a requiredItemId: a crafted copy only counts as the rune for its own room, and validate_draft reports it. Not with equipSlot, potion, elixir, teachesRecipeId, portal, socketable or enchantment), optional combatScroll ({kind:'reset_skill'} makes one charging skill ready at once (never Attack, and recovery still runs) | {kind:'remove_dot'} ends one poison, bleed or other damage-over-time effect, the one with the most damage left; e.g. {id:'scroll_of_haste', name:'Scroll of Haste', rarity:'uncommon', value:20, consumable:true, combatScroll:{kind:'reset_skill'}}. A player uses it by hand, on themselves or an ally, and it is used up; it never works on its own and win forecasts and simulate_battle ignore it. One per player per fight, whatever the kind, and only in a dungeon, against a timed boss, or while a boss or raid tier monster lives. classRestriction limits who can use it. Tune it by price, recipe and drop chance. Not with equipSlot, potion, elixir, teachesRecipeId, portal, rune, socketable or enchantment), optional furnishing ({width, height}, each 1 to 3: furniture for a player's home, and how many squares it covers there; its picture is the item's own artwork, drawn over those squares, and it changes nothing else in the game, e.g. {id:'example_oak_table', name:'Oak Table', rarity:'common', value:40, furnishing:{width:2,height:1}}. Hand it out through shops, recipes, drops or rewards like any item. Not with equipSlot, consumable, potion, elixir, teachesRecipeId, portal, rune, combatScroll, socketable or enchantment), optional iconEmoji (overrides the slot-based icon), optional iconColor (CSS color for the icon tint), optional grantedSkillIds (skills equippable ONLY while this item is equipped). RULE: no item may remove the need for another class — a little armor or damage is fine, but no item (granted skills included) gives one class another class's role. Weapons have no element: a skill's damageType decides what a hit is. example is a complete entry.",
  sets: `SetDefinition — id, name, itemIds (string[]), optional classRestriction, breakpoints (SetBreakpoint[]: {piecesRequired, bonuses: SetBonuses, look?: SetLook}). Bonuses do NOT stack across tiers within one set (highest unlocked tier wins) but DO stack across different sets. SetBonuses (every field optional): cooldownReduction (SECONDS off every active skill cooldown; fractions allowed; effective cooldown never drops below 1 s and never shortens skills with the Enemy casts trigger; on a skill with charge, N takes N x clock real seconds off its charge, never off recovery or Attack), damagePercent, damageResistancePercent, damageReductionMin/Max, magicReductionMin/Max, bonusAttackMin/Max, flatHp, percentHp, stunResistPercent and dotResistPercent (whole percent 0-40, as on items; gear, sets and elixirs together never pass 40), fireResistPercent, coldResistPercent, natureResistPercent and darkResistPercent (the same, per element), grantedSkillIds. look is an effect behind the wearer's portrait in combat and on their profile. It changes no fight. It belongs on a tier, not on the set: {effect (${SET_EFFECTS.map(effect => `'${effect}'`).join(' | ')}, see setEffects), color (#rrggbb), color2? (#rrggbb, a second colour; color when left out), name? (max ${MAX_SET_LOOK_NAME}, plain text players read in the set's tiers, such as "Ember Aura"; the effect's label when left out)}. A tier without a look keeps the look of the tier under it. A player shows one effect: of all active tiers with a look, the one with the most pieces, then the lower set id. To change or remove a look, save the whole set with the tier's look changed or left out. example is a complete entry that can be saved once its item exists.`,
  shops: `ShopDefinition — id, name, inventory (ShopItem[]: {itemId, price?, requiredReputation?} — there is no stock field; a line without a price costs the item's value at the shop's markupPercent, rounded up and at least 1 gold, and is refused on a shop with no markupPercent), optional markupPercent (whole number ${MARKUP_PERCENT_RANGE.min}-${MARKUP_PERCENT_RANGE.max}: the price of every line without its own, as a percent of the item's value; 400 = four times), optional buybackPercent (whole number ${BUYBACK_PERCENT_RANGE.min}-${BUYBACK_PERCENT_RANGE.max}: what selling in this shop's room pays, as a percent of the item's value, rounded down and at least 1 gold; players can sell from their bags anywhere at the game rules' economy.bagSalePercent, so a shop only matters when it pays more than that, and while the economy section is off everything already sells for its full value), optional henchmanIds (string[] of HenchmanDefinition ids this shop offers for hire — hires are free, so there is no price to pair with them), optional services (ShopService[]: {recipeId, price} — a town artisan does these enhancement recipes for gold in the player's own craft queue: no class or craft-level gate, a flat 50% success chance, upgrades to +1 only and a first socket only; keep player crafters the better option), optional requiredReputation ({factionId, tier} — tier is the place of a tier in that faction's tiers, counted from 0; on the shop it holds back everything but hires and selling, and a line of inventory or cosmetics or the diceTable can have one of its own; players see what is held back, with the reason), optional cosmetics ({cosmeticId, price, requiredReputation?}[] — dyes and companions only, each once, price a whole number 1-${MAX_GOLD}; a player buys each one once and can't sell or trade it), optional diceTable ({stakes, dailyStakeLimit, evenPays, sevenPays, requiredReputation?} — a dice game for gold only, absent on every shop until it is authored. Two dice are rolled and players bet on Under 7 (15 of 36 rolls), Exactly 7 (6 of 36) or Over 7 (15 of 36). stakes: 1-${MAX_DICE_STAKES} whole numbers, smallest first; dailyStakeLimit: the most gold one player can stake in a UTC day, counted over every table; evenPays and sevenPays: what a win gives back in all for each gold staked, more than 1, whole gold for every stake, and refused when a bet would give back 95% or more on average, so evenPays stays under 2.28 and sevenPays under 5.70. 2 and 5 both give back 83%. Players see the odds and the average loss before they roll. Add one only when the user asked for it: it is simulated gambling, which some places have rules on).`,
  henchmen: "HenchmanDefinition — id, name, optional description (flavour line shown in the hire list), className ('Knight'|'Archer'|'Priest'|'Mage'|'Bard'), level, maxHp, baseDamage, optional damageType ('physical'|'magical'|'holy'|'fire'|'cold'|'nature'|'dark', overrides the archetype's damage type when set), skillIds (string[] of skill definition ids — the fixed loadout; ids the live server lacks resolve to an empty slot), emoji (REQUIRED, always renders even with no artwork), optional artworkUrl. Stats are FIXED: a henchman never levels, holds no equipment and has no inventory, so the definition is the whole of its power (maxHp and baseDamage are authoritative, not derived from level; combat treats level as derived: no level-gap scaling, but it still judges armor/resistance like a player level and drives the henchman's own per-level passives and heals). className is a HIDDEN combat archetype, not a player-facing label: the engine keys class checks off it (Sanctuary targeting, War Cry's targetClass, Martyr, monster all_class skill filters), but the hire UI never shows it. A shop offers henchmen for hire via its own henchmanIds array — there is no room/tile field for henchmen and no separate henchmen-shop content type. example is a complete entry that can be saved once its skill exists.",
  recipes: "RecipeDefinition — id, name, optional description, optional classRestriction (string[] of classes that can craft), optional requiredLevel (character level), optional requiredCraftLevel (craft level the success chance counts from: a worker at that level succeeds 10% of the time, +1 level 25%, +2 50%, +3 or more 100%; below it they can't try; absent = always succeeds; a failure uses up the ingredients and gives half the craft XP, but never loses the item worked on), durationSeconds (>0), optional xpReward (craft XP, default 0), optional mustLearn (true = only players who learned it from a recipe scroll (an item's teachesRecipeId) or a quest reward ({kind:'recipe', recipeId}) can do it; others see it as not learned; town artisans always can; give players a way to learn it), optional stationTypeIds (string[], 1-5 tile type ids, each walkable: the job can only be started while the crafter's party stands in a room of one of these types, outside a dungeon; checked once, when the job is queued, so they can walk on while it runs; for work done for another player it is the crafter who must be there, when accepting; town artisans ignore it; absent = anywhere; e.g. a recipe made at a forge: {id:'iron_bar', name:'Iron Bar', durationSeconds:30, ingredients:[{itemId:'iron_ore', quantity:3}], result:{itemId:'iron_bar', quantity:1}, stationTypeIds:['forge']}; a tile type a recipe names can't be deleted), ingredients (RecipeIngredient[]: {itemId, quantity>0}; may be empty on an enhancement), and exactly one of: result ({itemId, quantity>0}) for a recipe that makes an item, or enhance ({action, materials?, toLevel?}) for work on an item the player already has. enhance.action: 'upgrade' (raises an item one level to toLevel, 1-3; each level adds 10% of each base stat above 0, at least +1; materials limits it to those item materials) | 'open_socket' (adds an empty socket: 2 on mainhand/twohanded/chest, 1 on other gear) | 'insert_gem' (sets a socketable item into an empty socket) | 'remove_gem' (gives the gem back) | 'enchant' (puts an enchantment item on, replacing any) | 'remove_enchant'. Item ids may not contain '~' or ','; those mark enhanced copies.",
  npcs: 'NpcDefinition — id, name, emoji (REQUIRED, always renders even with no artwork), greeting, optional artworkUrl, optional questIds (string[] quests this NPC offers).',
  quests: "QuestDefinition — id, name, description, scope ('solo' — only acceptable while in a solo party — or 'party_shared'), objectives ({kind:'kill', monsterId, count, party?} | {kind:'hunt', count, monsterIds?, tier? ('trash'|'elite'|'boss'|'raid'), zoneId?, party?} — a kill counts when it passes every filter given; at least one filter; a zoneId never matches on a dungeon floor; props count only when named in monsterIds | {kind:'clear', dungeonId, count} — finished runs of a dungeon | {kind:'collect', itemId, count} — consumed on turn-in | {kind:'visit', tileId} | {kind:'open', screen ('help'|'codex'|'quests'|'hero'|'map'|'craft'|'party'|'settings')} — the player opens that screen themselves, so it never completes while they are away; any objective may carry stage (1-based, default 1): it counts only once every objective of the earlier stages is done, and stages must be numbered without gaps; party = {minPlayers?, noHires?} — the kill counts only in a fight with that many players, or with no hired fighter), optional stageTexts (string[], index 0 = step 1, shown in the Quest Log under the step), rewards ({kind:'xp', amount} | {kind:'gold', amount} | {kind:'item', itemId, quantity} | {kind:'recipe', recipeId} — teaches a recipe that has mustLearn | {kind:'reputation', factionId, amount} — standing with a faction, a whole number, negative to lose some), optional prerequisiteQuestIds, optional requiredLevel, optional requiredReputation ({factionId, tier} — tier is the place of a tier in that faction's tiers, counted from 0; the player can accept the quest while their standing is in that tier or higher; refused on a main-story quest ('Progress:' name), one with levelCap or endsTutorial, one that a room, a door or a tile type asks for in requiredQuestIds, and any quest one of those waits for), optional repeat ('once'|'weekly', default 'once'), optional completionText (NPC speech shown after the player turns the quest in), optional levelCap (whole number, 2 or more: a player who hasn't turned this quest in gains no XP once they reach that level; only on a one-time main-story quest ('Progress:' name) that an NPC offers, and neither it nor any quest it needs may require a level above the cap), optional endsTutorial (true or left out: turning this quest in ends the tutorial, after which the player can invite friends and a player who came by an invite link joins their friend's party; only on a one-time quest that an NPC standing in a room offers, and on one quest per version; with one marked, everyone who hasn't turned it in is held back, whatever their level, so pick a quest established players have done; with none marked, the tutorial counts as over once a class is chosen; player analytics counts turning it in as 'Finished the tutorial', unless staff chose another quest there, so moving the mark dates that step again for everyone on deploy; e.g. {id:'first_steps', ..., endsTutorial:true}). "
    + `A name that starts with '${MAIN_QUEST_PREFIX}' marks the main story: players see it in gold at the top of the Quest Log and as the goal line under the battle (prefix hidden there), and a quest it requires is shown as needed for the main story. Keep the prefix off every other quest.`,
  dungeons: "DungeonDefinition — id, name, optional description, floors (DungeonFloor[]: {floorNumber, gridShape:{cols,rows} (whole numbers 1-5: the grid the monsters of a RANDOM encounter take on this floor, no more of them than it has cells; col 0 is nearest the party; {cols:3,rows:3} is the usual one, and a shape that can't be used plays as 3x3; an explicit encounter fights on its own gridShape instead; the party's grid is always 3x3), encounterTable ({encounterId, weight}[]), optional isBoss (HUD badge only — boss behaviour comes from the monster's tier), optional rewards, optional xpFactor and coinFactor (0-1, absent = pays in full: what this floor's monsters pay; a monster that pays XP pays max(1, round(xp x xpFactor)) before the level gap; first-clear rewards are untouched)}), optional entryRequirements ({minLevel?,maxLevel?,requiredItemId?,consumeRequiredItem?,requiredClasses? (class names),minPartySize?,maxPartySize?,minDistinctClasses?,maxDistinctClasses? (whole numbers 1-5, min <= max, min never above maxPartySize or the number of requiredClasses, counted over the players entering: maxDistinctClasses 1 = everyone the same class, minDistinctClasses 5 = one of each)}), optional records (which clear records players see: any of 'fastest', 'damage', 'least_taken'; absent = all three, [] = none), optional firstClearRewards + flat firstClearXp/firstClearGold. Floor rewards and firstClearRewards are DungeonReward[]: {itemId, chance (0-1), minQty? (default 1), maxQty? (default 1), classRestriction? (class names)}. A RUN is floors in order: every entry starts at floor 1 (the entry requirements and entry item apply each time), a win moves to the next floor, and clearing the last floor completes the run. A wipe on any floor ends the run, and a boss pays only on the kill. Leaving the dungeon, or any member leaving or being removed from the party, ends the run for everyone. Older floors may still carry checkpoints, maxWipes or checkpointRewardFraction: nothing reads them, so don't add them."
    + ROGUELIKE_DESCRIPTION,
  zones: 'ZoneDefinition — id, displayName (NOTE: zones use displayName, NOT name), levelRange ([min, max] tuple), encounterTable (EncounterTableEntry[]: {encounterId, weight}), optional starterZone (boolean, absent = false: rooms here take no XP share cut and a player with no party and no hire keeps 80 %; dungeon floors are unaffected). To fold zones together use the merge_zones tool, which repoints rooms and keeps their fights; to rename a place in texts use replace_text.',
  encounters: "EncounterDefinition — id, name, type ('random'|'explicit'), optional monsterPool (random type: {monsterId,min,max}[], min and max whole numbers 0-99), optional placements (explicit type: {monsterId, gridPosition}[], where gridPosition = row x cols + col, 0-8 on the usual 3x3 grid, col 0 nearest the party), optional gridShape (explicit only: {cols, rows}, whole numbers 1-5, the grid those placements are numbered on and fight on, in rooms and dungeons alike; absent = 3x3), optional roomMax (random type, a whole number 1-9; absent = 9).",
  mapScenery: "MapSceneryDefinition — how one map is drawn: a ground and patterns per kind of room, patterns at map positions, and pictures cut from one uploaded sheet. One entry per map, and its id is the map's id. Rooms no style fits keep their usual look. Players get only what lies in rooms they have found, plus blocked rooms beside those. fields lists every field with its limits; example is a complete entry that can be saved once its map, tile types and sheet exist (every sprite, type and position in it is made up). Lengths are world units: a room is 80 wide and 69 high, and two rooms in a column are 69 apart. Unknown fields are refused. To change one thing, use add_scenery_feature, update_scenery_feature, remove_scenery_feature or set_scenery_type_style in place of resending the entry. Sheets are artwork, so they are live at once: upload under a new id, point the draft at it, and delete the old one after the deploy.",
  worldEvents: "WorldEventDefinition — id, name (max 60 characters), description (max 280, shown to players and sent as the start notice), optional icon (one emoji), schedule ({kind:'once', startsAt, endsAt} — ISO times, at most 31 days | {kind:'weekly', days (0 = Sunday to 6), time 'HH:MM', durationMinutes} — all UTC; a run must end before the next starts), modifiers (whole percents, all optional: xpPercent 0-50, goldPercent 0-50, dropPercent 0-100, monsterHpPercent 0-100, monsterDamagePercent 0-100; events running together add up within the same caps), optional announce (false = no notice when it starts, and no message on screen when it starts or ends; notices share the limit of 3 world event news in 24 hours). Events change every fight in the world while they run, dungeon floors included; a fight keeps what it began with, and first-clear rewards never change.",
  bossSchedules: `BossSchedule — a boss that takes over one room's fights at set times. At most ${MAX_BOSS_SCHEDULES}. Every field: id (keep it once live: saves hold it), name (max ${MAX_BOSS_NAME}, shown to players), description (max ${MAX_BOSS_TEXT}, shown to players), optional icon (one emoji), tileId (the room's id, from get_world: a room that can be walked into and not the start room; it follows the room when a version is deployed), encounterId (an encounter whose every fight has a monster of tier 'boss' or 'raid'), schedule (as for worldEvents: {kind:'once', startsAt, endsAt} — ISO times, at most 31 days | {kind:'weekly', days (0 = Sunday to 6), time 'HH:MM', durationMinutes} — all UTC; for a daily boss list all seven days), optional announceMinutes (whole, 0 to ${MAX_BOSS_ANNOUNCE_MINUTES}, absent = ${DEFAULT_BOSS_ANNOUNCE_MINUTES}: one server chat line that long before it rises, naming the room, and a notification to players who turned that on and have found the room, at most ${WORLD_EVENTS_PER_DAY} a day; 0 = neither, so players hear nothing until it is up), optional rewardXp, optional rewardGold, optional rewards (0 to ${MAX_BOSS_REWARDS} of {itemId, chance (above 0, at most 1), minQty?, maxQty?, classRestriction? (class names)}, each rolled by itself per player). Unknown fields are refused. Two bosses in one room must never be up together. Every party that stands in the room fights its own copy, so nobody competes for it. Each player is paid once per appearance: the monsters' own XP, gold and drops plus these rewards. After that they can still help others there, for nothing. A party walking through isn't stopped, and a party that loses fights the room's usual monsters until its owner or a leader tries again. Moving the start of a boss that is up to a later time makes a new appearance, so everyone can be paid again.`,
  themes: `ThemeDefinition — a set of colours for the game's interface that players can pick. Data only: no CSS, fonts, pictures or addresses. At most ${MAX_THEMES}. Every field: id (max ${MAX_THEME_ID} characters; letters, numbers, - and _; not ${RESERVED_THEME_IDS.join(', ')}), name (max ${MAX_THEME_NAME}, plain text, shown to players), optional description (max ${MAX_THEME_DESCRIPTION}, plain text), optional credit (max ${MAX_THEME_CREDIT}: the player to thank, shown as 'by …'), colors (all six, each #rrggbb: background = behind everything, panel = windows and lists, text, mutedText = secondary words, accent = main buttons, titles and gold, action = the other buttons), optional corners ('round' (default) | 'soft' | 'square'), optional buttons ('raised' (default) | 'flat'), optional chatSide ('right' (default) | 'left': where the docked chat sits on wide screens). Every other shade is worked out from the six. Themes are dark: background and panel must be dark enough for the fixed colours (danger, rarity, damage, HP), which no theme can change. On panels and on the background text needs 7:1 contrast, mutedText and accent 4.5:1, action 3:1; a refusal names the colour and the ratio it got. Players can also send themes in: those are read and answered over REST, see themeSubmissions in get_overview's restApi.`,
  seasons: `SeasonDefinition — ladders that start afresh, run for a while and give their top places titles and badges to keep. Off until one is deployed. Nothing else resets: levels, gear, gold, quests and the lifetime leaderboards are never touched. At most ${MAX_SEASONS}. Every field: id (keep it once live), name (max ${MAX_SEASON_NAME}, shown to players), description (max ${MAX_SEASON_TEXT}, shown to players), optional icon (one emoji), schedule ({kind:'quarterly'}: from 1 January, April, July and October to the next, 00:00 UTC, over and over; it starts as soon as it is live, even late in a quarter, and gives its prizes when that quarter ends | {kind:'once', startsAt, endsAt}: ISO times that name their time zone, ${MIN_SEASON_DAYS} to ${MAX_SEASON_DAYS} days), ladders (1 to ${MAX_SEASON_LADDERS} of {id (unique in the season; keep it while the season runs), name (max ${MAX_SEASON_LADDER_NAME}), board, rewards}). board is one of (see boards): {kind:'player_xp', minLevel, maxLevel} (whole, 1 to ${MAX_SEASON_LEVEL}; the ranges of one season may not share a level, a player stays in the first range they earn XP in, and XP earned at a level in none of them counts on no player ladder) | {kind:'guild_xp'} | {kind:'guild_clears'}, at most one of each guild board | {kind:'arena', arenaId}: the ratings of one arena's teams, at most one ladder for each arena; they start again at ${ARENA_START_RATING} when the season starts and when it ends, a team needs ${ARENA_SEASON_MATCHES} matches against ${ARENA_SEASON_OPPONENTS} different teams and must still be signed up at the end, and every player in it gets the prize. rewards is 0 to ${MAX_SEASON_REWARDS} of {toRank (whole, 1 to ${MAX_SEASON_RANK}, rising down the list), cosmeticIds (1 to ${MAX_SEASON_REWARD_COSMETICS} ids of titles or badges)}: a place gets the first line whose toRank reaches it and only that line, so list the title again further up if first place should have it too. Equal scores share a place. A guild's place pays each member who joined at least ${SEASON_GUILD_MEMBER_DAYS} days before the end. Unknown fields are refused. Two seasons may never run at the same time, and a quarterly one is always on, so it must be the only season. The running season keeps its dates, its ladders and what they count even when a deploy changes or deletes it; a deploy does change its texts and prizes. A season never runs twice over the same dates, even when they are edited: for another run, give it a start after its last end, or make a new season. A cosmetic that a season gives can't be deleted or made a dye or companion; the season under way still gives its prizes after its entry is deleted, so keep those cosmetics until it ends. Staff, suspended players and closed guilds take no place.`,
  arenas: `ArenaDefinition — where teams of players fight each other. A party signs up once, every player in it agrees, and from then on the server pairs teams of similar rating every roundMinutes and fights their matches by itself: nobody leaves their room, and gear, level, skills and places in the grid count as they are at that moment. Potions, elixirs, monster mastery, world events and hired helpers don't. Off until one is deployed. It gives no gold, XP or items: prizes are titles and badges, from tournaments here and from a season with an 'arena' ladder. At most ${MAX_ARENAS}. Every field: id (keep it once live, or its teams and ratings are lost), name (max ${MAX_ARENA_NAME}, shown to players), description (max ${MAX_ARENA_TEXT}, shown to players), optional icon (one emoji), teamSize (whole, ${MIN_ARENA_TEAM} to ${MAX_ARENA_TEAM}, exact; changing it makes every team sign up again), optional maxSameClass (whole, 1 to ${MAX_ARENA_TEAM}: how many of one class a team may have), optional minLevel and maxLevel (whole, 1 to ${MAX_ARENA_LEVEL}), roundMinutes (whole, ${MIN_ARENA_ROUND_MINUTES} to ${MAX_ARENA_ROUND_MINUTES}; rounds start on the turn of the clock, counted from midnight UTC when it divides a day), optional rules (see rules: how a fight goes; each one left out has the default of the guild war's setting of the same name), optional tournaments (at most ${MAX_ARENA_TOURNAMENTS} of {id (unique in the arena), name (max ${MAX_ARENA_NAME}), schedule (as for worldEvents: {kind:'once', startsAt, endsAt} or {kind:'weekly', days, time, durationMinutes}; how long teams can enter, and the first round is fought when that ends), maxTeams (4, 8, 16 or 32, the best rated if more enter), roundMinutes (whole, ${MIN_TOURNAMENT_ROUND_MINUTES} to ${MAX_TOURNAMENT_ROUND_MINUTES}, from one round to the next), optional rewards ({toPlace (1, 2 or 4, rising down the list; 4 is both losers of a semi-final), cosmeticIds (1 to ${MAX_ARENA_REWARD_COSMETICS} ids of titles or badges)}: a place gets only the first line that reaches it)}), optional closed (true keeps teams and ratings but stops rounds, sign-ups and new tournaments). A tournament is a knockout, best of three, that changes no rating; with fewer than ${MIN_TOURNAMENT_TEAMS} teams it is called off, and one that teams have entered goes on as it was even when a deploy changes or deletes it. Unknown fields are refused. A player is in at most one team of an arena, and a team that hasn't everyone's yes after ${ARENA_PROPOSAL_HOURS} hours lapses. A team sits out while a player is suspended, on the staff, outside the levels or away for more than ${ARENA_AWAY_DAYS} days, or while it breaks teamSize or maxSameClass. A cosmetic that a tournament gives can't be deleted or made a dye or companion, and an arena with a season ladder can't be deleted.`,
  factions: `FactionDefinition — a group whose opinion of each player (their standing, a whole number that starts at 0) goes up and down. At most ${MAX_FACTIONS}. Every field: id (max 60; keep it once live: saves hold it), name (max ${MAX_FACTION_NAME}, shown to players), description (max ${MAX_FACTION_DESCRIPTION}, shown to players), optional icon (one emoji), min and max (whole numbers from -${MAX_STANDING} to ${MAX_STANDING}, with 0 between them or at one end; standing never leaves them), killFloor (from min to 0) and killCap (from 0 to max): the game runs day and night, so kills never bring a standing below killFloor or lift it above killCap, and only quests go past them; tiers (${MIN_FACTION_TIERS} to ${MAX_FACTION_TIERS} of {name (max ${MAX_FACTION_TIER_NAME}), at (the standing it starts at), cosmeticId?}, lowest first, each starting higher than the one before, the first at min; one should start at 0; cosmeticId is a title given for keeps on reaching the tier, only on one that starts above 0), optional opposes ({factionId, percent}[], percent whole 1-100: a gain with this faction takes that percent of it, rounded down, from the standing with that one; one step only, and losses give a rival nothing; list it on both for a feud). Unknown fields are refused. Standing is changed by a monster's reputation and by quest rewards of kind 'reputation', and opens quests and shop goods through their requiredReputation, never rooms or doors. A requiredReputation is {factionId, tier}, where tier is the PLACE of the tier in tiers, counted from 0: adding or removing a tier below it means every requiredReputation of this faction has to be changed too. Players see a faction once their standing with it first moves. Deleting one that a monster, quest, shop or other faction names is refused, and so is deleting a title a tier gives.`,
  homePlans: `HomePlanDefinition — a floor to put furniture on: a player's home, or the floor of a guild hall. At most ${MAX_HOME_PLANS}. Every field: id (max 60; keep it once live: saves hold it), name (max ${MAX_HOME_PLAN_NAME}, shown to players), description (max ${MAX_HOME_PLAN_DESCRIPTION}, one line, no HTML), kind ('player' = a home; 'guild' = a floor guilds lay in their hall), cols (${HOME_COLS.min}-${HOME_COLS.max}) and rows (${HOME_ROWS.min}-${HOME_ROWS.max}) (the floor in squares), price (gold, 0-${MAX_HOME_PRICE}, paid each time a player moves in; for kind 'guild' paid out of the guild bank each time a guild lays it), requiredLevel? (whole, at least 1; the player's level, or the guild's for kind 'guild', where a world without guild levels has every guild at 1), blocked? ({col, row}[], counted from 0 at the top left: squares nothing fits on, such as a wall or a hearth). A plan is only offered where a room names it in homePlanIds (upsert_tiles, at most ${MAX_ROOM_HOME_PLANS} per room, a walkable room; kind 'player' in any room but a guild hall, kind 'guild' only in rooms of a tile type with guildHall). For a home that room is the address, where players move in and visit each other, and a plan in several rooms has several addresses. In a guild hall it is where members whose rank may furnish the hall lay the floor; each guild has one floor, shown in every guild hall room, with pieces from its bank. Each player has one home, with at most ${MAX_HOME_PIECES} pieces; homes give no bonus of any kind. Furniture is an item with furnishing {width, height}, each 1-${MAX_FURNISHING_SIZE} (see the items sheet and furnishingExample). Making a plan smaller, blocking a square or changing a piece's size or its kind moves whatever no longer fits into the owner's stored pieces; nothing is lost. A plan a room names can't be deleted. Floor picture: asset kind 'home-bg' under the plan's id, in the shape cols by rows; a guild that chose a hall look with a 'guild-hall' picture sees that one instead. validate_draft checks all of this and advises on plans no room offers and furniture nobody can get.`,
  cosmetics: `CosmeticDefinition — something a player wears that changes how they look and nothing else: no stats, no effect on a fight. At most ${MAX_COSMETICS}. Every field: id (max ${MAX_COSMETIC_ID} characters: letters, digits, spaces, _, - and .; keep it once players own it, because saves hold the id), kind (${COSMETIC_KINDS.map(kind => `'${kind}'`).join(' | ')}, see cosmeticKinds), name (max ${MAX_COSMETIC_NAME}, plain text, shown to players; for a title these are the words shown after the player's name), optional description (max ${MAX_COSMETIC_DESCRIPTION}, plain text), colors (dyes only, and needed there: 1 or ${MAX_DYE_COLORS} colours, each #rrggbb), emoji (companions and badges only, and needed there: one emoji, shown until a picture is uploaded as asset kind 'cosmetic' under the same id). A player wears one of each kind. Dyes and companions reach players through a shop's cosmetics list; titles and badges are earned, such as in a season, an arena tournament or, for a title, on a faction's tier, and a shop that lists one is refused. Deleting one that a shop sells or a season, arena tournament or faction gives is refused. A master reset takes dyes and companions away and keeps titles and badges.`,
  emotes: `EmoteDefinition — a short move of a player's portrait, done in their room, after a win, or both. It changes no fight and gives nothing. At most ${MAX_EMOTES}, of which ${MAX_ROOM_EMOTES} with 'emote' in uses; with none, players see no emote button and no pose choice. Every field: id (max ${MAX_COSMETIC_ID} characters: letters, digits, spaces, _, - and .; keep it once live, because saves hold a player's pose), name (max ${MAX_EMOTE_NAME}, plain text, on its button), icon (one emoji), motion (${EMOTE_MOTIONS.map(motion => `'${motion}'`).join(' | ')}, see emoteMotions), uses (one or both of 'emote': every player can do it in a room, and 'victory': every player can pick it as what they do after a win), line (max ${MAX_EMOTE_LINE}, plain text; needed with 'emote' and refused without it: everyone in the room reads it in room chat after the player's name, so 'waves hello.' shows as 'Ann waves hello.'), optional order (whole number 0-${MAX_EMOTE_ORDER}, lower first, without one last, then by name), optional defaultFor (class names; needs 'victory': these classes do it after a win unless the player picks another; a class can be on one emote only, so to move a class take it off the old entry first; a class on none does a plain hop), optional classArt (class names; needs 'victory': classes with a picture for this pose, uploaded as asset kind 'class-pose' under the class in lowercase, a hyphen and this id, such as knight-flex; list a class only when its picture exists or is on its way). name and line are checked for words that aren't allowed. Deleting one that a player picked is fine: they do their class's own until the id comes back.`,
  cutscenes: `CutsceneDefinition — a short story scene players can always skip. Fields: id, name (max ${MAX_CUTSCENE_NAME} characters, shown to players who reached it), triggers (0 to ${MAX_CUTSCENE_TRIGGERS} of cutsceneTriggers, returned alongside; any of them plays it), optional repeat ({everyMinutes}, ${MIN_CUTSCENE_REPEAT_MINUTES} to ${MAX_CUTSCENE_REPEAT_MINUTES}: may play again once that long has passed, for a player who isn't away; absent = once per player; a trigger marked once in cutsceneTriggers never brings it back, so a scene with only such triggers can't have it), cast (0 to ${MAX_CUTSCENE_CAST} of {id, name (max ${MAX_CUTSCENE_ACTOR_NAME}), portrait}), steps (1 to ${MAX_CUTSCENE_STEPS} of cutsceneSteps, in order, at least one backdrop or say). Art is {kind, id}: kind 'cutscene' is a picture drawn for scenes, filed with upsert_asset under kind 'cutscene'; ${CUTSCENE_ART_KINDS.filter(kind => kind !== 'cutscene').join(', ')} reuse the art of that entry (a class id is the class name). A portrait can also be {kind: 'player'}: the viewer's own class portrait and name. A missing picture falls back to a placeholder and never stops a scene. Every step has an id (left out, it gets the lowest free s1, s2, …) and may carry together: true, so the next step starts at once; not on say or the last step. A backdrop holds 1 to ${MAX_CUTSCENE_LAYERS} layers. Unknown fields are refused. At most ${MAX_CUTSCENE_JSON} characters of JSON per scene and ${MAX_CUTSCENES} scenes. To change part of a scene use update_cutscene, upsert_cutscene_step, move_cutscene_step and delete_cutscene_step instead of sending all of it. Artwork is live at once, before the draft ships: give a new picture a new id rather than replacing one a live scene shows, and keep the story out of ids, since anyone who guesses one can open the picture. Publishing a scene never plays it for things a player has already done, except where a trigger says so. One with repeat does reach long-time players, the next time they arrive in the place, talk to the NPC or do the quest or dungeon again.`,
  lore: `LoreDefinition — a page of story that players find by playing and then read whenever they like in the Lore part of their Codex. Fields: id (max ${MAX_LORE_ID} characters: letters, digits, spaces, '_', '-' and '.'), title (max ${MAX_LORE_TITLE}), text (max ${MAX_LORE_TEXT}, plain text: an empty line starts a new paragraph, and markup would show as typed), optional series (max ${MAX_LORE_SERIES}: pages with exactly the same series are listed together), optional order (whole number 1 to ${MAX_LORE_ORDER}, the page's place in its series; needs a series), optional icon (one emoji), triggers (1 to ${MAX_LORE_TRIGGERS} of loreTriggers, returned alongside; any of them finds the page, and one thing can only be named once per page). Unknown fields are refused. At most ${MAX_LORE_PAGES} pages. A page gives no reward. A player who has already done what a page hangs on finds it in their Codex as soon as it is live, without a message; anyone who does it later gets a line in their battle log. A found page stays found when its triggers change, and comes back if it is deleted and later restored under the same id. Players see only the pages they have found, never how many there are. A picture is optional: upload_asset_file or upsert_asset under kind 'lore' with the page's id. It is live at once, and anyone who guesses the id can open it, so keep the story out of ids and pictures.`,
  tileTypes: 'TileTypeDefinition — id, name, icon (emoji), color (hex like #ff0000), traversable (boolean), optional entryRequirements ({minLevel?,requiredItemId?,requiredQuestIds?,minGuildLevel?: everyone must be in the party owner\'s guild or its ally, and that guild must have this level}) — the default entry gate for every room of this type, which rooms override field by field; legacy top-level requiredItemId is still honoured and folded into the gate; optional effects, small changes to fights in every room of this type (RoomEffect[]: {target ({kind:\'party\'} | {kind:\'class\', className} | {kind:\'monsters\'} | {kind:\'monster_ids\', monsterIds, groupName?: what players read, such as \'Undead\'}), at least one of damagePercent, damageTakenPercent, hpPercent, speedPercent (whole percent, -15 to 15), optional name, optional window {fromHour, toHour} (whole UTC hours, may pass midnight)}; at most 6. Caps over the whole list: 20 % either way per stat on any one fighter, 30 points in the party\'s favor (stronger players and weaker monsters count alike), 10 points against any one class. Overworld fights only, never dungeon floors); a room can replace them with its own effects or drop them with effects \'none\' (upsert_tiles); optional harvest, a node each player can gather from by hand in every room of this type (HarvestNode: {name (max 40, such as \'Iron vein\'), optional icon (one emoji), optional verb (max 16, absent = \'Harvest\'), waitMinutes (whole, 5 to 10080: how long a player waits before using it again, shared by all rooms that get the node from this type), optional minLevel, loot (1 to 12 of {itemId, chance (above 0, at most 1), minQty? (default 1), maxQty? (default minQty; whole, 1-99), classRestriction? (class names)}, each rolled on its own; give one entry chance 1 and no classRestriction or a harvest can come up empty)}; unknown fields are refused; players never see the loot or its odds, and world events and elixirs don\'t change them; e.g. harvest:{name:\'Iron vein\',icon:\'⛏️\',verb:\'Mine\',waitMinutes:120,minLevel:5,loot:[{itemId:\'iron_ore\',chance:1,minQty:1,maxQty:3},{itemId:\'rough_gem\',chance:0.05}]}); a room can have its own node, with its own wait, or drop the type\'s with harvest \'none\' (upsert_tiles). Optional look, how its rooms are drawn on the map: fields and limits are listed under look, {} is the plain picture filling the room, and without it a built-in type keeps its built-in look. Saving a tile type replaces the whole entry, so send its look again or it is gone. Fast travel is not a tile type: set waypoint {cost} (gold per trip there, 0 = free) on a single room with upsert_tiles, so a town keeps its look. An inn isn\'t one either: set inn {open: true, name? (1-' + MAX_INN_NAME + ' characters; absent = the room\'s own name)} on a single room with upsert_tiles, e.g. inn:{open:true,name:\'The Lantern\'}. Players there read and post on the notice board for finding a party, which all inns share. They can also make an inn their town, where Return to town and town portals lead, as they can a room of type town; send the room without inn to remove it. Needs a walkable room. Nor is a world gate, where players can visit the worlds this server is linked with: set worldGate true on a single room with upsert_tiles, e.g. {col:3,row:4,type:\'town\',zone:\'zone-id\',name:\'Old Pier\',worldGate:true}, and send the room without worldGate to remove it. It names no world, since links are in the server\'s settings; without any no player sees the gate. Linked worlds need the same content, gates included, before players can travel. Needs a walkable room, best one everybody can reach and enter. Nor are homes: set homePlanIds, the ids of homePlans entries, on a single room with upsert_tiles. Optional guildHall: true makes every room of this type a guild hall, e.g. {id:\'guild_hall\',name:\'Guild Hall\',icon:\'🏰\',color:\'#8a6f4d\',traversable:true,guildHall:true,entryRequirements:{minGuildLevel:3}}: only a party whose members are all in its owner\'s guild or that guild\'s ally gets in, each guild has a copy of its own, so guilds in the same room never see, hear or join each other, and a party that loses that right is taken to its owner\'s town. Fights there are training: they pay no XP, gold or drops, count for nothing and use up no potions, so give the rooms an encounter of dummies with HP, damage 0, xp 0, no gold and no drops, and not passive: a fight against passive monsters alone ends after one round. A hall room can\'t have a shop, an NPC, a dungeon, a waypoint, an inn, a world gate, homes, a harvest node, defendable or a timed boss, or be a start room; lead to it with a transition or a neighbouring room. Leave guildHall out for any other type.',
  skills: "SkillDefinition — id, name, description, className, type ('passive'|'active'|'attack'), unlockLevel (number, or null = grant-only via item/set, never level-learned), sortOrder, optional passiveEffects[] (passive or active skills) and/or optional activeEffects[] (active skills only) — each effect's \"kind\" must be one from skillOptionCatalog (returned alongside this description; also import { SKILL_OPTION_CATALOG } from '@idle-party-rpg/shared' — Record<string,SkillOptionDefinition> with {kind,slotType,label,description,targeting,params}). Percent params are stored as 0-1 fractions, not 0-100. Party passives can count different classes instead of heads (perDistinctClass) and limit copies across the party (stackGroup, stackFactor: strongest first, each further copy counts the factor of the one before, 0 = strongest only); same_class_damage and sameClassBonus count other living humans of the owner's class, never hires. Combat is real-time (times here are authored seconds unless stated: see combatPace, returned alongside this description). ATTACK SKILLS: type 'attack' is a class's basic attack, at most one per class, unlockLevel 1, no effects, never takes a slot and can't be equipped; it needs charge and/or recovery. CHARGE AND RECOVERY (attack and active skills, passives must omit them): optional charge and recovery, in REAL seconds, 0-120, not both 0, a missing one reads as 0 when the other is set. A use runs cast (if any), then recovery, then charge. During recovery the owner uses no skill on their turn, but instants (skills with a trigger) still fire. Other skills' timers keep ticking. A skill with a trigger, explicit or inferred, has charge only: charge must be above 0, recovery above 0 is rejected, and a firing leaves the owner's recovery and action timers alone. Once either field is set, cooldown is ignored and warmup means initial charge in real seconds (omitted = full charge, 0 = ready immediately). A skill with neither keeps the cooldown rules below. Active-only timing fields (passives must omit all four): cooldown (REQUIRED for actives without charge or recovery, SECONDS after use, fractions allowed, at least 1), optional castTime (seconds of telegraphed wind-up, 0-10, default 0; triggered skills cannot have one), optional warmup (seconds before first use each battle, 0-60; omitted = ready on its (cooldown - 1)th action for action skills, cooldown minus 1 s for the Enemy casts trigger, 0 for other triggers), optional trigger (one of the keys of skillTriggerInfo: 'ally_targeted'|'self_hit'|'enemy_cast'|'ally_afflicted'|'ally_low_hp' — makes the skill an off-action reaction instead of using the owner's action). Trigger inference: a skill with a redirect_hit option and no trigger is treated as 'ally_targeted', one with brace_reflect as 'self_hit' (redirect_hit REQUIRES ally_targeted, brace_reflect REQUIRES self_hit; never both in one skill). Each skill is shown to players as a card type derived from its fields (see skillCardTypeInfo): passive → 'instant' if any passive kind is stun_on_phys_hit/martyr/resurrection/dot_on_auto/overflow/scorch/stacking_same_target/arcane_surge, else 'passive' (the skill stays passive, with no charge); any trigger (explicit or inferred) → 'instant'; type 'attack' → 'basic'; every other active → 'action'. DAMAGE TYPE: optional damageType ('physical'|'magical'|'holy'|'fire'|'cold'|'nature'|'dark') is what the skill's hits and damage over time deal; omitted = the type of whoever uses it. fire, cold, nature and dark are kinds of magical damage: enemies meet them with their entry for that element, else with their magical one. Exception: ignore_dr_single, and damage_aoe_all with damagePerLevel, ignore resistances, so weaknesses add nothing to them either and the type only names the damage; to make a skill gain from a weakness use another option, such as damage_aoe_all with damagePercent. Allowed on an attack skill, an active with an option that deals damage of its own, and any skill with dot_on_auto (its stacks are magical when omitted); refused where it would do nothing. brace_reflect always reflects physical damage. example is a complete entry.",
  designNotes: 'DesignNote — id, title, body (markdown), optional tags (string[]), author (server fills this from the token label, do not accept from caller input), createdAt/updatedAt (server fills, ISO timestamps via new Date().toISOString()).',
};

const TILE_LOOK_EXAMPLES: Record<string, TileTypeLook> = {
  my_grass: { as: 'field', mixed: true },
  my_road: { as: 'field', ground: 'my_grass', wash: '#e6d9bc78', specks: { shape: 'dash', count: 60, box: [80, 70], width: [0.6, 2.6], height: [0.4, 1.4], colors: ['#413c392e', '#fff9e475'] } },
  my_shrine: { as: 'stamp', ground: 'my_grass', size: 48 },
};

const MAP_SCENERY_EXAMPLE: MapSceneryDefinition = {
  id: 'my_map',
  sheet: {
    art: 'my_map_sheet_1',
    columns: 2,
    rows: 2,
    sprites: [
      { name: 'mill' },
      { name: 'lantern', glow: { color: '#ffd98a80', fadeTo: '#ffd98a00', radius: 0.7 } },
      { name: 'reeds', shadowDy: 0.2 },
    ],
  },
  shadow: { color: '#00000040', dx: 4, dy: 0.32, rx: 0.36, ry: 0.12, tilt: -0.1 },
  softWaterEdges: true,
  keepArt: { types: ['my_shrine'], layer: 'over' },
  usualGround: 'my_grass',
  tints: [{ types: ['my_marsh'], color: '#2c4a4080' }],
  styles: [
    { where: { rooms: [[3, 4]] }, ground: { type: 'my_grass' }, paint: [{ kind: 'fill', color: '#ffe0a030' }] },
    {
      where: { types: ['my_road'] },
      ground: { type: 'my_grass', wash: '#e6d9bc40' },
      paint: [{
        kind: 'path', look: 'trail', bands: [[22, '#8a6a45'], [17, '#b08a5c']],
        specks: { shape: 'pebble', count: 14, reach: 30, width: [1, 3], aspect: 0.6, colors: ['#6f5538', '#d0b080'] },
      }],
    },
    {
      where: { types: ['my_marsh'], walkable: false },
      paint: [{ kind: 'edge', toward: 'walkable', bands: [[0, 6, '#5d7f8a']], length: 40, fade: true }],
      over: [{ kind: 'sprite', names: ['reeds'], x: 8, y: 10, size: 34, jitter: 5, chance: 0.6 }],
    },
    { ground: { type: 'my_grass' } },
  ],
  placed: [
    { kind: 'river', lines: [[[0, 2], [3, 2.5], [8, 5]]], bands: [[46, '#3f6f7d'], [34, '#5b97a6']], on: { walkable: false } },
    { kind: 'glow', at: [[3, 4.5]], radius: 90, stops: [[0, '#ffd98a60'], [1, '#ffd98a00']], over: true },
  ],
  features: [
    { id: 'old_mill', sprite: 'mill', at: [3, 4.5], size: 120, height: 150 },
    { id: 'hidden_lantern', sprite: 'lantern', at: [6, 2], size: 40, revealAt: [6, 2] },
  ],
};

const TEMPLATE_EXAMPLE_LEVELS = [1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100];

/** Reference numbers returned with the monsters schema so an authoring AI can pick levels, tiers and stats. */
const LEVEL_SCALING_REFERENCE = {
  levels: {
    min: MONSTER_LEVEL_MIN,
    max: MONSTER_LEVEL_MAX,
    unset: 'No level set = no level scaling: raw stats against every player, no gap factor, flat XP, no level shown to players.',
    levelGap: `Damage between an authored-level monster and a player is multiplied by a level-gap factor clamped to ${LEVEL_GAP_MIN}-${LEVEL_GAP_MAX}; the slope per level of difference grows with the lower level. The soloHelp game rule can spare a lone fighter part of it, in rooms (type gameRules).`,
    mitigation: `Armor/resistance rating R mitigates R / (R + ${ARMOR_K} x attacker level), capped at ${MAX_MITIGATION * 100} %. A monster's resistance flatReduction is such a rating; percentReduction is a straight percent (capped at 75 %).`,
  },
  tiers: {
    values: MONSTER_TIERS,
    absent: 'trash',
    hpHint: `Tier is never set automatically. validate_draft's info list suggests a tier when a monster's HP is at least these multiples of trash-template HP at its level: ${JSON.stringify(TIER_HP_RATIOS)}.`,
  },
  enrageDefaults: {
    byTier: ENRAGE_TIER_DEFAULTS,
    stepSeconds: ENRAGE_STEP_SECONDS,
    stepPercent: ENRAGE_STEP_PERCENT,
    maxStacks: ENRAGE_MAX_STACKS,
    limits: ENRAGE_LIMITS,
  },
  levelCon: {
    bands: 'Delta = monster level - player level. Player level >= 10: deadly >= +5, hard +3..+4, even -2..+2, easy down to -(5 + floor(player level / 10)), trivial below. Player level < 10: deadly >= +3, hard +2, the rest as above.',
    labels: LEVEL_CON_INFO,
    meaning: 'Labels say how dangerous a monster is for this player. They are not XP tiers: see xpPay.',
  },
  xpPay: {
    share: {
      byBodies: PARTY_XP_SHARE.slice(1),
      note: 'Each member earns the fight\'s pot times this, by bodies in the fight (1 to 5). A fighting hire is a full body and its share is not paid. Coin and drops split evenly per body.',
      starterZone: `In a starterZone room the share is 1 for any party; a player with no party and no hire keeps ${STARTER_ZONE_LONE_XP_SHARE}.`,
    },
    levelGap: {
      ...XP_LEVEL_GAP,
      backwards: 'Authored level only, on the member\'s own level: full pay down to evenBand levels below, then max(floor, e^(-decay x levels past that)).',
      upwards: 'Authored level only, on the highest human in the fight: +challengePerLevel per level over, up to challengeLevels; past that x pastChallengeFactor per further level.',
      harmless: 'A passive monster, one with 1 HP or less, or one with damage 1 or less and no skills gets no upward bonus, and x pastChallengeFactor per level over the highest human.',
      unauthored: 'No authored level: flat XP, no factor.',
    },
    rosterAndRounding: 'Only the bodies in the fight are paid or counted. XP is rounded up per member, so monster xp may be fractional.',
    hires: `A hire more than ${HIRE_LEVEL_LIMIT} levels above the highest human can't be hired and doesn't fight.`,
  },
  mastery: {
    killThresholdsByTier: MASTERY_THRESHOLDS,
    bonusPerRank: MASTERY_BONUS_PER_RANK,
    effect: 'Each rank a player holds against a monster: damage dealt to it +2 %, damage taken from it -2 %.',
  },
  statTemplates: {
    function: 'suggestMonsterStats(level, tier, role?) -> {hp, damage, attackInterval, xp, goldMin, goldMax}; on-level starting points, tune from there.',
    trash: `HP = ${TRASH_HP_PER_CLASS_DAMAGE} x class-average damage, DPS = ${TRASH_DPS_PER_CLASS_HP} x class-average HP (fight length stays roughly level-independent).`,
    elite: `Trash template with ${ELITE_HP_MULTIPLIER}x HP and ${ELITE_DPS_MULTIPLIER}x DPS.`,
    bossAndRaid: `HP = the reference party's steady DPS x ${BOSS_TARGET_SECONDS} s (boss) or x ${RAID_TARGET_SECONDS} s (raid); a smaller party takes proportionally longer.`,
    referenceParty: REFERENCE_PARTY,
    referencePartySteadyDps: REFERENCE_PARTY_STEADY_DPS,
    xp: `Daily income model (${XP_INCOME_SOLO_L1_PER_DAY}/day at L1 solo, ${XP_INCOME_PARTY_L10_PER_DAY}/day at L10 in a party, x2 every ${XP_INCOME_DOUBLING_LEVELS} levels above) spread over the reference kill time, x tier bonus ${JSON.stringify(TIER_XP_BONUS)}. Gold averages ${GOLD_PER_XP} x xp, +-30 %.`,
    defaultAttackInterval: TIER_DEFAULT_ATTACK_INTERVAL,
    roles: ROLE_MODIFIERS,
    examples: TEMPLATE_EXAMPLE_LEVELS.map(level => ({
      level,
      trash: suggestMonsterStats(level, 'trash'),
      elite: suggestMonsterStats(level, 'elite'),
      boss: suggestMonsterStats(level, 'boss'),
      raid: suggestMonsterStats(level, 'raid'),
    })),
  },
};

/** Points callers at the REST admin API for anything MCP doesn't surface — the MCP bearer token authenticates there too. */
export const REST_API_FALLBACK = {
  note: 'MCP does not expose every route or field. The bearer token this MCP client sends also authenticates the REST admin API on the same host (Authorization: Bearer <token>) — use it for anything missing here, and report the gap.',
  fullLiveExport: 'GET /api/admin/content',
  fullVersionExport: 'GET /api/admin/versions/{versionId}/content',
  openApiDocs: '/api-docs/admin',
  arenaStatus: 'GET /api/admin/arena-status: for each arena the number of teams, how many sit out, the next round and its tournaments.',
  seasonStatus: 'GET /api/admin/season-status: the season under way with its standings, the next one and the last few. Ending one takes a super admin signed in to the World Manager; a token cannot.',
  themeSubmissions: 'GET /api/admin/theme-submissions; POST /api/admin/theme-submissions/{id}/accept {versionId: a draft}; POST /api/admin/theme-submissions/{id}/decline {reason}',
};

export function versionNotFoundError(versionId: string): string {
  return `Version '${versionId}' no longer exists — it may have been deleted between calls. Stop and check with the user before proceeding.`;
}

/** Reads a type's array from the live `ContentStore` (design notes included). */
function getLiveContentArray(deps: McpToolDeps, type: DraftContentType): unknown[] {
  const store = deps.contentStore();
  switch (type) {
    case 'monsters': return Object.values(store.getAllMonsters());
    case 'items': return Object.values(store.getAllItems());
    case 'sets': return Object.values(store.getAllSets());
    case 'shops': return Object.values(store.getAllShops());
    case 'henchmen': return Object.values(store.getAllHenchmen());
    case 'recipes': return Object.values(store.getAllRecipes());
    case 'npcs': return Object.values(store.getAllNpcs());
    case 'quests': return Object.values(store.getAllQuests());
    case 'dungeons': return Object.values(store.getAllDungeons());
    case 'zones': return Object.values(store.getAllZones());
    case 'encounters': return Object.values(store.getAllEncounters());
    case 'tileTypes': return Object.values(store.getAllTileTypes());
    case 'skills': return Object.values(store.getAllSkills());
    case 'designNotes': return Object.values(store.getAllDesignNotes());
    case 'worldEvents': return Object.values(store.getAllWorldEvents());
    case 'bossSchedules': return Object.values(store.getAllBossSchedules());
    case 'mapScenery': return Object.values(store.getAllMapScenery());
    case 'cutscenes': return Object.values(store.getAllCutscenes());
    case 'lore': return Object.values(store.getAllLore());
    case 'themes': return Object.values(store.getAllThemes());
    case 'cosmetics': return Object.values(store.getAllCosmetics());
    case 'seasons': return Object.values(store.getAllSeasons());
    case 'arenas': return Object.values(store.getAllArenas());
    case 'factions': return Object.values(store.getAllFactions());
    case 'homePlans': return Object.values(store.getAllHomePlans());
    case 'emotes': return Object.values(store.getAllEmotes());
  }
}

/**
 * Resolves a content type's array against either a draft snapshot (`versionId` given) or
 * live content (`versionId` omitted). Shared by `list_content` and `get_content` so both
 * honor the same "halt on phantom version" rule.
 */
async function resolveContentArray(
  deps: McpToolDeps,
  type: DraftContentType,
  versionId: string | undefined
): Promise<{ array: unknown[]; maps: WorldMapMeta[] } | { error: string }> {
  if (!versionId) return { array: getLiveContentArray(deps, type), maps: deps.contentStore().getMaps() };
  const version = deps.versionStore().get(versionId);
  if (!version) return { error: versionNotFoundError(versionId) };
  const snapshot = await deps.versionStore().loadSnapshot(versionId);
  return { array: deps.draftEditor.getContentArray(type, snapshot), maps: snapshot.world.maps };
}

/** Stored room fields in the column order `format: 'table'` uses; any unlisted field is appended after these. */
const TILE_FIELDS = [
  'id', 'mapId', 'col', 'row', 'type', 'zone', 'name', 'encounterTable', 'shopId', 'npcId',
  'dungeonId', 'requiredItemId', 'entryRequirements', 'transitions', 'waypoint', 'inn', 'worldGate', 'homePlanIds', 'effects', 'harvest', 'defendable',
] as const;

export interface GetWorldArgs {
  versionId?: string;
  mapId?: string;
  zone?: string;
  area?: { colMin?: number; colMax?: number; rowMin?: number; rowMax?: number };
  fields?: string[];
  format?: 'objects' | 'table';
}

function filterTiles(tiles: WorldTileDefinition[], args: GetWorldArgs): WorldTileDefinition[] {
  const { mapId, zone, area } = args;
  return tiles.filter(t =>
    (!mapId || t.mapId === mapId)
    && (!zone || t.zone === zone)
    && (area?.colMin === undefined || t.col >= area.colMin)
    && (area?.colMax === undefined || t.col <= area.colMax)
    && (area?.rowMin === undefined || t.row >= area.rowMin)
    && (area?.rowMax === undefined || t.row <= area.rowMax));
}

function tileColumns(tiles: WorldTileDefinition[], fields: string[] | undefined): string[] {
  if (fields && fields.length > 0) return fields;
  const present = new Set<string>();
  for (const tile of tiles) for (const [key, value] of Object.entries(tile)) if (value !== undefined) present.add(key);
  const ordered: string[] = TILE_FIELDS.filter(f => present.has(f));
  for (const key of present) if (!ordered.includes(key)) ordered.push(key);
  return ordered;
}

function worldResult(world: WorldData, args: GetWorldArgs) {
  const tiles = filterTiles(world.tiles, args);
  const header = { maps: world.maps, defaultMapId: world.defaultMapId, startTile: world.startTile, guildWar: world.guildWar ?? {}, tileCount: tiles.length };
  const columns = tileColumns(tiles, args.fields);
  const asRecords = tiles as unknown as Record<string, unknown>[];
  if (args.format === 'table') {
    return { ...header, columns, rows: asRecords.map(tile => columns.map(c => tile[c] ?? null)) };
  }
  if (!args.fields || args.fields.length === 0) return { ...header, tiles };
  return { ...header, tiles: asRecords.map(tile => Object.fromEntries(columns.filter(c => tile[c] !== undefined).map(c => [c, tile[c]]))) };
}

export async function getOverview(deps: McpToolDeps) {
  try {
    const store = deps.contentStore();
    const counts = {
      monsters: Object.keys(store.getAllMonsters()).length,
      items: Object.keys(store.getAllItems()).length,
      zones: Object.keys(store.getAllZones()).length,
      encounters: Object.keys(store.getAllEncounters()).length,
      sets: Object.keys(store.getAllSets()).length,
      shops: Object.keys(store.getAllShops()).length,
      henchmen: Object.keys(store.getAllHenchmen()).length,
      tileTypes: Object.keys(store.getAllTileTypes()).length,
      recipes: Object.keys(store.getAllRecipes()).length,
      npcs: Object.keys(store.getAllNpcs()).length,
      quests: Object.keys(store.getAllQuests()).length,
      dungeons: Object.keys(store.getAllDungeons()).length,
      skills: Object.keys(store.getAllSkills()).length,
      designNotes: Object.keys(store.getAllDesignNotes()).length,
      worldEvents: Object.keys(store.getAllWorldEvents()).length,
      bossSchedules: Object.keys(store.getAllBossSchedules()).length,
      mapScenery: Object.keys(store.getAllMapScenery()).length,
      cutscenes: Object.keys(store.getAllCutscenes()).length,
      lore: Object.keys(store.getAllLore()).length,
      themes: Object.keys(store.getAllThemes()).length,
      cosmetics: Object.keys(store.getAllCosmetics()).length,
      seasons: Object.keys(store.getAllSeasons()).length,
      arenas: Object.keys(store.getAllArenas()).length,
      factions: Object.keys(store.getAllFactions()).length,
      homePlans: Object.keys(store.getAllHomePlans()).length,
      emotes: Object.keys(store.getAllEmotes()).length,
    };
    const versionStore = deps.versionStore();
    const versions = versionStore.getAll().map(v => ({ id: v.id, name: v.name, status: v.status, isActive: v.isActive }));
    const activeVersionId = versionStore.getActiveVersionId();
    return { ...SCHEMA_MARKER, counts, versions, activeVersionId, restApi: REST_API_FALLBACK };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function listVersions(deps: McpToolDeps) {
  try {
    const versionStore = deps.versionStore();
    return { versions: versionStore.getAll(), activeVersionId: versionStore.getActiveVersionId() };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function listContent(deps: McpToolDeps, args: { type: DraftContentType; versionId?: string }) {
  try {
    const resolved = await resolveContentArray(deps, args.type, args.versionId);
    if ('error' in resolved) return { error: resolved.error };
    const mapName = (id: unknown) => (args.type === 'mapScenery' ? resolved.maps.find(map => map.id === id)?.name : undefined);
    const entries = (resolved.array as Array<Record<string, unknown>>).map(entry => ({
      id: entry.id as string,
      label: (mapName(entry.id) ?? entry.name ?? entry.displayName ?? entry.title ?? entry.id) as string,
    }));
    return { type: args.type, versionId: args.versionId ?? null, count: entries.length, entries };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function getContent(deps: McpToolDeps, args: { type: DraftContentType; id: string; versionId?: string }) {
  try {
    const resolved = await resolveContentArray(deps, args.type, args.versionId);
    if ('error' in resolved) return { error: resolved.error };
    const entry = (resolved.array as Array<{ id: string }>).find(e => e.id === args.id);
    if (!entry) return { error: `Not found: ${args.type} "${args.id}".` };
    return entry;
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function getWorld(deps: McpToolDeps, args: GetWorldArgs) {
  try {
    if (args.versionId) {
      const version = deps.versionStore().get(args.versionId);
      if (!version) return { error: versionNotFoundError(args.versionId) };
      const snapshot = await deps.versionStore().loadSnapshot(args.versionId);
      return worldResult(snapshot.world, args);
    }
    return worldResult(deps.contentStore().getWorld(), args);
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function getGuildWarSettings(deps: McpToolDeps, args: { versionId?: string }) {
  try {
    if (args.versionId && !deps.versionStore().get(args.versionId)) return { error: versionNotFoundError(args.versionId) };
    const world = args.versionId ? (await deps.versionStore().loadSnapshot(args.versionId)).world : deps.contentStore().getWorld();
    const rooms = world.tiles.filter(tile => tile.defendable)
      .map(({ id, mapId, col, row, name, defendable }) => ({ id, mapId, col, row, name, defendable }));
    return { versionId: args.versionId ?? null, authored: world.guildWar ?? {}, inForce: resolveGuildWarSettings(world.guildWar), rooms };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function getGameRules(deps: McpToolDeps, args: { versionId?: string }) {
  try {
    if (!args.versionId) return { versionId: null, gameRules: deps.contentStore().getGameRules() };
    if (!deps.versionStore().get(args.versionId)) return { error: versionNotFoundError(args.versionId) };
    const snapshot = await deps.versionStore().loadSnapshot(args.versionId);
    return { versionId: args.versionId, gameRules: deps.draftEditor.gameRulesOf(snapshot) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function getSkillSlots(deps: McpToolDeps, args: { versionId?: string }) {
  try {
    if (!args.versionId) return { versionId: null, schedules: deps.contentStore().getAllSkillSlotSchedules() };
    const version = deps.versionStore().get(args.versionId);
    if (!version) return { error: versionNotFoundError(args.versionId) };
    const snapshot = await deps.versionStore().loadSnapshot(args.versionId);
    // keep-when-absent: a snapshot predating slot schedules inherits live ones on publish
    if (snapshot.skillSlotSchedules === undefined) {
      return { versionId: args.versionId, schedules: deps.contentStore().getAllSkillSlotSchedules() };
    }
    const schedules: Record<string, SkillSlot[]> = {};
    for (const entry of snapshot.skillSlotSchedules) schedules[entry.className] = entry.slots;
    return { versionId: args.versionId, schedules };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

const COMBAT_PACE_REFERENCE = {
  ...COMBAT_PACE,
  actionSeconds: Object.fromEntries(ALL_CLASS_NAMES.map(className => [className, paceActionSeconds(COMBAT_PACE, className)])),
  note: "Times in content are authored seconds, and the game plays them slower. Every combat timer runs clock times slower: a 3 s attackInterval acts every 3 x clock seconds, and enrage clocks and stalemate windows stretch the same way. A player's action skills run on the class instead: 1 authored second = actionSeconds real seconds (classSeconds snapped to whole combat steps), so cooldown 2 means every 2nd action, and their damage, heals and shields are multiplied by actionSeconds / clock. A hire's baseDamage scales the same way. Reactions keep to the clock. A set's cooldownReduction takes actions off an action skill and clock seconds off a reaction. Attack skills and any skill with charge or recovery are different: those two fields are REAL seconds, converted at the clock and snapped to whole steps, while a class's hits stay sized by its classSeconds, so a shorter Attack cycle is really stronger. XP and gold are multiplied by rewardMultiplier, and drop chances below 0.5 too, up to 0.5. When a description states a time, write the real one.",
};

const GUILD_WAR_SCHEMA = {
  description: 'Guild rooms: rooms that guilds fight over once a day. A room is one when it has `defendable`, set with upsert_tiles (send the whole room: an upsert replaces it) and removed by an upsert without it. A world with none has no guild war. World-wide settings are changed with set_guild_war_settings and read, with every guild room, by get_guild_war_settings. Both go into a draft; publish and deploy as usual.',
  limit: `A world has at most ${MAX_GUILD_ROOMS} guild rooms.`,
  defendable: {
    gold: `Optional whole number from 1 to ${MAX_ROOM_REWARD_GOLD}.`,
    items: `Optional list of at most ${MAX_ROOM_REWARD_ITEMS}: {itemId, quantity (whole, 1-${MAX_ROOM_REWARD_QUANTITY}), chance? (above 0, up to 1, rolled once a day for the whole amount; absent = always)}.`,
    to: "Required. 'bank' = the owner guild's bank. 'defenders' = shared out among the fighters it put on this room.",
    note: 'At least one of gold and items is needed. The owner after the daily battle gets it once that day.',
  },
  settings: Object.fromEntries(GUILD_WAR_SETTING_KEYS.map(key => {
    const { label: _label, ...info } = GUILD_WAR_SETTING_INFO[key];
    return [key, { ...info, default: GUILD_WAR_DEFAULTS[key] }];
  })),
  examples: {
    upsert_tiles: {
      versionId: 'draft-id',
      tiles: [{ col: 3, row: 4, type: 'plains', zone: 'zone-id', name: 'Old Watchtower', defendable: { gold: 500, items: [{ itemId: 'item-id', quantity: 2, chance: 0.5 }], to: 'bank' } }],
    },
    set_guild_war_settings: { versionId: 'draft-id', settings: { battleTime: '19:30', lockMinutes: 45, headStartSeconds: null } },
  },
};

const SHOP_EXAMPLE: ShopDefinition = {
  id: 'example_general_store',
  name: 'Example General Store',
  inventory: [{ itemId: 'example_rope' }, { itemId: 'example_lantern', price: 45 }],
  markupPercent: 400,
  buybackPercent: 40,
  diceTable: { stakes: [5, 20], dailyStakeLimit: 200, evenPays: 2, sevenPays: 5 },
};

const GAME_RULES_SCHEMA = {
  description: 'Game rules: world-wide numbers in one object, one section per feature. A section that is null is off, and a new world has every section off. Read them with get_game_rules and change them in a draft with set_game_rules; publish and deploy as usual. In a patch a section or field left out stays as it is, null turns a section off, and turning one on needs all its fields but those with a whenAbsent. Unknown sections and fields are refused. A draft saved before a section existed keeps the live one on deploy.',
  sections: {
    mentoring: {
      description: `Lets players at mentorMinLevel or above offer to help new players: they get a Mentor badge others can see. In a won fight with at least one mentor and one player at newcomerMaxLevel or below, each mentor and each new player earns xpPercent more XP, however many mentors there are. Nobody else in the party does, hires don't count, and gold and drops never change. Only while every monster in the fight is at most ${MENTOR_FIGHT_REACH} levels above the highest new player in it (a monster with no authored level counts at the level worked out from its damage). While null, players see nothing of it.`,
      fields: MENTORING_RULE_INFO,
    },
    economy: {
      description: 'What selling items pays. Players can sell from their bags in any room, at bagSalePercent of an item\'s value, rounded down and at least 1 gold for an item worth anything. In a room whose shop has a higher buybackPercent they get that instead; a lower one changes nothing. What shops charge is on each shop: a price per line, or markupPercent (get_content_schema type shops). While null, everything sells for its full value everywhere. Lowering it cuts what players earn. The market fields are for the player Market, where players list items for gold from anywhere. It is on in every world, also while this section is null: a field left out counts as its whenAbsent, null in a patch goes back to that, and marketMaxListings 0 closes the Market. Turning the section on needs only bagSalePercent; use 100 to change the Market alone.',
      fields: ECONOMY_RULE_INFO,
    },
    guildLevels: {
      description: `Guilds level up. Each guild member paid for a won fight earns their guild killXp for every monster killed, by tier, and each member in the party earns clearXp for a dungeon clear, up to memberDailyCap a member in a UTC day. Fights for guild rooms earn nothing. A guild's level is worked out from its total, so changing the curve moves existing guilds. Levels give points, which the guild's leader spends on perks for good. A bought perk that is removed here does nothing until it is back, and points count at today's costs. Perks make room for more or give the guild hall a look: none can change fights, XP, gold or drops. While null, nothing is counted, players see nothing of it, and what guilds earned before is kept.`,
      fields: {
        killXp: { shape: '{ trash?, elite?, boss?, raid? }: a tier left out gives nothing', ...GUILD_LEVEL_NUMBERS.killXp },
        clearXp: GUILD_LEVEL_NUMBERS.clearXp,
        memberDailyCap: GUILD_LEVEL_NUMBERS.memberDailyCap,
        levels: { shape: '[{ xp, points? }], 1 to 100 entries. The first is level 2, and xp must rise. points default to 1', xp: GUILD_LEVEL_NUMBERS.levelXp, points: GUILD_LEVEL_NUMBERS.levelPoints },
        perks: {
          shape: '[{ id, name, description, icon?, level, cost, requires?, effect: { kind, amount? } }], up to 100 entries, [] for none',
          description: 'id: letters, digits, - and _, and guilds save it, so keep it when the perk is edited. name up to 40 characters, description up to 200, icon one emoji. level: the guild level it can be bought from, no higher than the last one. requires: ids of other perks the guild needs first, with no loops.',
          cost: GUILD_LEVEL_NUMBERS.perkCost,
          effects: {
            ...Object.fromEntries(Object.entries(GUILD_PERK_EFFECTS).map(([kind, { label, max, base, most }]) => [kind, `${label}: amount 1 to ${max} on top of ${base}, and never more than ${most} in all.`])),
            hall_style: `${HALL_STYLE_LABEL}: no amount. The leader picks one of the looks the guild has bought, and every member and visitor sees it behind the guild hall (a room whose tile type has guildHall). The perk's name is the look's name. Upload its picture with upsert_asset or upload_asset_file, kind 'guild-hall', under the perk's id; without one the hall keeps its room backdrop. Taking the perk out here puts such halls back to the room's own look.`,
          },
        },
      },
      editing: 'killXp, levels and perks are each replaced whole when given. To change one perk, read the list with get_game_rules and send it back with that perk changed, or use replace_text with type guildPerks for its name and description.',
    },
    soloHelp: {
      description: `Spares a lone fighter part of the level gap: the extra damage a monster above their level deals and the share of their damage it shrugs off. Each number is the percent taken off that gap for one class, whole up to ${SOLO_HELP_FULL_LEVELS} levels above and fading to nothing at ${SOLO_HELP_LAST_LEVEL}. Only for a party of one with no hires, in a room, and never in dungeons, timed boss fights, guild battles or arenas or against boss and raid tier monsters. A monster with no authored level has no gap, so nothing changes against it. XP, gold and drops never change, and a higher monster is never easier than a lower one with the same stats. Keep it low enough that a lone player's best room pays less than a party's. simulate_battle shows no XP, so compare winPct and medianMs in the same room at 2 to 5 levels above, alone and beside a Knight: XP an hour goes roughly with winPct / medianMs, and each of two keeps ${Math.round(partyXpShare(2) * 100)}% of a fight's XP. At least one class must be above 0; null turns it off.`,
      fields: SOLO_HELP_RULE_INFO,
    },
  },
  examples: {
    set_game_rules: { versionId: 'draft-id', patch: { mentoring: { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 } } },
    changeOneNumber: { versionId: 'draft-id', patch: { mentoring: { xpPercent: 15 } } },
    turnOff: { versionId: 'draft-id', patch: { mentoring: null } },
    salePrices: { versionId: 'draft-id', patch: { economy: { bagSalePercent: 25 } } },
    market: { versionId: 'draft-id', patch: { economy: { bagSalePercent: 100, marketFeePercent: 10, marketHours: 72, marketMaxListings: 10 } } },
    marketFeeBackToUsual: { versionId: 'draft-id', patch: { economy: { marketFeePercent: null } } },
    soloHelp: { versionId: 'draft-id', patch: { soloHelp: { archerPercent: 10, magePercent: 25, bardPercent: 50 } } },
    guildLevels: {
      versionId: 'draft-id',
      patch: {
        guildLevels: {
          killXp: { trash: 1, elite: 5, boss: 25, raid: 50 },
          clearXp: 100,
          memberDailyCap: 1000,
          levels: [{ xp: 5000 }, { xp: 15000 }, { xp: 40000, points: 2 }],
          perks: [
            { id: 'bigger-bank', name: 'Bigger bank', description: 'The guild bank holds 25 more kinds of item.', icon: '🏦', level: 2, cost: 1, effect: { kind: 'bank_slots', amount: 25 } },
            { id: 'fuller-calendar', name: 'Fuller calendar', description: 'Plan 5 more events at once.', level: 3, cost: 1, requires: ['bigger-bank'], effect: { kind: 'event_slots', amount: 5 } },
            { id: 'moonlit-hall', name: 'Moonlit hall', description: 'Silver light through tall windows.', icon: '🌙', level: 4, cost: 1, effect: { kind: 'hall_style' } },
          ],
        },
      },
    },
    changeGuildDailyCap: { versionId: 'draft-id', patch: { guildLevels: { memberDailyCap: 1500 } } },
  },
};

export async function getContentSchema(args: { type: SchemaTopic }) {
  try {
    if (args.type === 'guildWar') return { ...SCHEMA_MARKER, type: args.type, ...GUILD_WAR_SCHEMA };
    if (args.type === 'gameRules') return { ...SCHEMA_MARKER, type: args.type, ...GAME_RULES_SCHEMA };
    const description = CONTENT_TYPE_DESCRIPTIONS[args.type];
    if (args.type === 'skills') {
      return {
        ...SCHEMA_MARKER,
        type: args.type,
        description,
        skillOptionCatalog: SKILL_OPTION_CATALOG,
        skillTriggerInfo: SKILL_TRIGGER_INFO,
        skillCardTypeInfo: SKILL_CARD_TYPE_INFO,
        combatPace: COMBAT_PACE_REFERENCE,
        example: SKILL_EXAMPLE,
      };
    }
    if (args.type === 'monsters') {
      return { ...SCHEMA_MARKER, type: args.type, description, monsterSkillCatalog: MONSTER_SKILL_CATALOG, levelScaling: LEVEL_SCALING_REFERENCE, combatPace: COMBAT_PACE_REFERENCE, example: MONSTER_EXAMPLE };
    }
    if (args.type === 'dungeons') return { ...SCHEMA_MARKER, type: args.type, description, combatPace: COMBAT_PACE_REFERENCE, roguelikeExample: ROGUELIKE_EXAMPLE };
    if (args.type === 'sets') return { ...SCHEMA_MARKER, type: args.type, description, setEffects: SET_EFFECT_INFO, combatPace: COMBAT_PACE_REFERENCE, example: SET_EXAMPLE };
    if (args.type === 'henchmen') return { ...SCHEMA_MARKER, type: args.type, description, combatPace: COMBAT_PACE_REFERENCE, example: HENCHMAN_EXAMPLE };
    if (args.type === 'tileTypes') return { ...SCHEMA_MARKER, type: args.type, description, look: describeTileLook(), lookExamples: TILE_LOOK_EXAMPLES };
    if (args.type === 'items') return { ...SCHEMA_MARKER, type: args.type, description, example: ITEM_EXAMPLE, elixirExample: ELIXIR_EXAMPLE, furnishingExample: FURNISHING_EXAMPLE };
    if (args.type === 'mapScenery') return { ...SCHEMA_MARKER, type: args.type, description, fields: describeMapScenery(), example: MAP_SCENERY_EXAMPLE };
    if (args.type === 'shops') return { ...SCHEMA_MARKER, type: args.type, description, example: SHOP_EXAMPLE };
    if (args.type === 'bossSchedules') return { ...SCHEMA_MARKER, type: args.type, description, example: BOSS_SCHEDULE_EXAMPLE };
    if (args.type === 'themes') return { ...SCHEMA_MARKER, type: args.type, description, example: THEME_EXAMPLE };
    if (args.type === 'cosmetics') return { ...SCHEMA_MARKER, type: args.type, description, cosmeticKinds: COSMETIC_KIND_INFO, examples: COSMETIC_EXAMPLES };
    if (args.type === 'arenas') return { ...SCHEMA_MARKER, type: args.type, description, rules: ARENA_RULE_INFO, example: ARENA_EXAMPLE };
    if (args.type === 'seasons') return { ...SCHEMA_MARKER, type: args.type, description, boards: SEASON_BOARD_INFO, example: SEASON_EXAMPLE };
    if (args.type === 'factions') return { ...SCHEMA_MARKER, type: args.type, description, example: FACTION_EXAMPLE };
    if (args.type === 'homePlans') return { ...SCHEMA_MARKER, type: args.type, description, example: HOME_PLAN_EXAMPLE, guildExample: HALL_PLAN_EXAMPLE, furnishingExample: FURNISHING_EXAMPLE };
    if (args.type === 'emotes') return { ...SCHEMA_MARKER, type: args.type, description, emoteMotions: EMOTE_MOTION_INFO, examples: EMOTE_EXAMPLES };
    if (args.type === 'cutscenes') {
      return { ...SCHEMA_MARKER, type: args.type, description, cutsceneTriggers: CUTSCENE_TRIGGER_INFO, cutsceneSteps: CUTSCENE_STEP_INFO, example: CUTSCENE_EXAMPLE };
    }
    if (args.type === 'lore') {
      return { ...SCHEMA_MARKER, type: args.type, description, loreTriggers: LORE_TRIGGER_INFO, example: LORE_EXAMPLE };
    }
    return { ...SCHEMA_MARKER, type: args.type, description };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerReadTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'get_overview',
    {
      description: 'The schemaVersion of these tools and content fields (re-read get_content_schema when it changes), content-catalog counts per type (monsters, items, zones, etc.) from live content, plus the list of content versions and which one is active.',
      inputSchema: {},
    },
    async () => {
      const result = await getOverview(deps);
      return toolResult(result);
    }
  );

  server.registerTool(
    'list_versions',
    {
      description: 'List all content versions (drafts and published) and the currently active version id.',
      inputSchema: {},
    },
    async () => {
      const result = await listVersions(deps);
      return toolResult(result);
    }
  );

  server.registerTool(
    'list_content',
    {
      description: 'List a light index (id + label) of every entry of one content type, either from live content or from a draft version snapshot.',
      inputSchema: {
        type: z.enum(CONTENT_TYPES).describe('Which content type to list.'),
        versionId: z.string().optional().describe('If given, list from this draft/version snapshot instead of live content.'),
      },
    },
    async (args) => {
      const result = await listContent(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_content',
    {
      description: 'Fetch the full definition of a single content entry by id, either from live content or from a draft version snapshot.',
      inputSchema: {
        type: z.enum(CONTENT_TYPES).describe('Which content type to look in.'),
        id: z.string().describe('The id of the entry to fetch.'),
        versionId: z.string().optional().describe('If given, look in this draft/version snapshot instead of live content.'),
      },
    },
    async (args) => {
      const result = await getContent(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_world',
    {
      description: "Fetch world data (maps, default map, start tile, and rooms/tiles), either from live content or from a draft version snapshot. On a big world, narrow it: filter by mapId/zone/area, pick only the fields you need, and use format 'table' to stop repeating every key on every room.",
      inputSchema: {
        versionId: z.string().optional().describe('If given, read world data from this draft/version snapshot instead of live content.'),
        mapId: z.string().optional().describe('If given, only return tiles belonging to this map.'),
        zone: z.string().optional().describe('If given, only return tiles in this zone id.'),
        area: z.object({
          colMin: z.number().optional(),
          colMax: z.number().optional(),
          rowMin: z.number().optional(),
          rowMax: z.number().optional(),
        }).optional().describe('Inclusive col/row bounds; omitted bounds are open.'),
        fields: z.array(z.string()).optional().describe(`Only return these room fields (e.g. ['col','row','zone','name']). Known fields: ${TILE_FIELDS.join(', ')}.`),
        format: z.enum(['objects', 'table']).optional().describe("'objects' (default): tiles as an array of objects. 'table': columns (field names, once) + rows (one value array per room, null = field absent)."),
      },
    },
    async (args) => {
      const result = await getWorld(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_skill_slots',
    {
      description: 'Fetch every class\'s skill-slot unlock schedule (className -> slots), either from live content or from a draft version snapshot. Pair with set_skill_slots.',
      inputSchema: {
        versionId: z.string().optional().describe('If given, read from this draft/version snapshot instead of live content.'),
      },
    },
    async (args) => {
      const result = await getSkillSlots(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_guild_war_settings',
    {
      description: 'Fetch the guild war settings (authored values and all settings in force) and every guild room with its daily reward, either from live content or from a draft version snapshot. Pair with set_guild_war_settings.',
      inputSchema: {
        versionId: z.string().optional().describe('If given, read from this draft/version snapshot instead of live content.'),
      },
    },
    async (args) => {
      const result = await getGuildWarSettings(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_game_rules',
    {
      description: 'Fetch the game rules (world-wide numbers, one section per feature; null = off), either from live content or as they would be after deploying a draft or version. Pair with set_game_rules.',
      inputSchema: {
        versionId: z.string().optional().describe('If given, read from this draft/version snapshot instead of live content.'),
      },
    },
    async (args) => {
      const result = await getGameRules(deps, args);
      return toolResult(result);
    }
  );

  server.registerTool(
    'get_content_schema',
    {
      description: "Field-shape cheat sheet for one content type — what fields it has, which are optional, and their quirks. For 'skills', also includes the full SKILL_OPTION_CATALOG of valid effect kinds plus the trigger and card-type tables; for 'monsters', the MONSTER_SKILL_CATALOG of valid monster skill ids with their default cooldown and cast time plus levelScaling (level range and what an unset level means, tiers, enrage defaults, level-con bands, mastery thresholds, and suggestMonsterStats templates with worked examples). 'skills', 'monsters', 'dungeons', 'sets' and 'henchmen' also include combatPace: how authored seconds and amounts map to real ones. 'guildWar' describes guild rooms and the guild war settings, with examples: it is not a content type of the other tools, but edited with upsert_tiles and set_guild_war_settings. 'gameRules' describes the world-wide numbers edited with set_game_rules. 'cutscenes' also includes every trigger and step kind with its fields, and a full example, and 'lore' every trigger kind and an example.",
      inputSchema: {
        type: z.enum(SCHEMA_TOPICS).describe('Which content type to describe.'),
      },
    },
    async (args) => {
      const result = await getContentSchema(args);
      return toolResult(result);
    }
  );
}
