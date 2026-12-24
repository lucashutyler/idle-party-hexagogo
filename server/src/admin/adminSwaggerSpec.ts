import {
  COMBAT_SCROLL_KINDS,
  DAMAGE_TYPES, ELEMENT_RESIST_FIELDS, ELEMENT_RESIST_LABELS, MAX_ELEMENT_RESIST_PERCENT,
  describeMapScenery,
  describeTileLook,
  GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, MAX_BOOSTER_REWARD_PERCENT, MAX_ELIXIR_MINUTES, MAX_EVENT_MONSTER_PERCENT, MAX_EVENT_REWARD_PERCENT, MAX_HARVEST_LOOT, MAX_HARVEST_NAME, MAX_HARVEST_VERB, MAX_HARVEST_WAIT_MINUTES, MIN_HARVEST_WAIT_MINUTES, MAX_ROOM_EFFECTS, MAX_ROOM_EFFECT_NAME,
  MAX_ROOM_EFFECT_PERCENT, MAX_STATUS_RESIST_PERCENT,
  MAX_ROOM_REWARD_GOLD, MAX_ROOM_REWARD_ITEMS, MAX_ROOM_REWARD_QUANTITY, MAX_INN_NAME, MAX_WAYPOINT_COST, ROOM_REWARD_TARGETS, MAX_WORLD_EVENT_NAME, MAX_WORLD_EVENT_TEXT,
  DEFAULT_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ICON, MAX_BOSS_NAME, MAX_BOSS_REWARDS, MAX_BOSS_REWARD_XP, MAX_BOSS_TEXT,
  CUTSCENE_ART_KINDS, CUTSCENE_STEP_INFO, CUTSCENE_TRIGGER_INFO, MAX_CUTSCENE_ACTOR_NAME, MAX_CUTSCENE_CAST, MAX_CUTSCENE_ID, MAX_CUTSCENE_NAME,
  ALL_CLASS_NAMES, EMOTE_MOTIONS, EMOTE_MOTION_INFO, EMOTE_USES, MAX_EMOTE_LINE, MAX_EMOTE_NAME, MAX_EMOTE_ORDER,
  COSMETIC_KINDS, COSMETIC_KIND_INFO, MAX_COSMETIC_DESCRIPTION, MAX_COSMETIC_ID, MAX_COSMETIC_NAME, MAX_DYE_COLORS, MAX_SET_LOOK_NAME, SET_EFFECTS, SET_EFFECT_INFO,
  ARENA_REWARD_PLACES, ARENA_RULE_INFO, ARENA_TOURNAMENT_SIZES, MAX_ARENA_LEVEL, MAX_ARENA_NAME, MAX_ARENA_REWARD_COSMETICS, MAX_ARENA_ROUND_MINUTES, MAX_ARENA_TEAM, MAX_ARENA_TEXT,
  MAX_ARENA_TOURNAMENTS, MAX_TOURNAMENT_ROUND_MINUTES, MIN_ARENA_ROUND_MINUTES, MIN_ARENA_TEAM, MIN_TOURNAMENT_ROUND_MINUTES,
  MAX_SEASON_LADDERS, MAX_SEASON_LADDER_NAME, MAX_SEASON_LEVEL, MAX_SEASON_NAME, MAX_SEASON_RANK, MAX_SEASON_REWARDS, MAX_SEASON_REWARD_COSMETICS, MAX_SEASON_TEXT, MAX_SEASON_DAYS, MIN_SEASON_DAYS, SEASON_BOARD_INFO,
  LORE_TRIGGER_INFO, MAX_LORE_ICON, MAX_LORE_ID, MAX_LORE_KILLS, MAX_LORE_ORDER, MAX_LORE_SERIES, MAX_LORE_TEXT, MAX_LORE_TITLE, MAX_LORE_TRIGGERS,
  HOME_COLS, HOME_PLAN_KINDS, HOME_ROWS, MAX_FURNISHING_SIZE, MAX_HOME_PLAN_DESCRIPTION, MAX_HOME_PLAN_NAME, MAX_HOME_PRICE, MAX_ROOM_HOME_PLANS,
  MAX_FACTIONS, MAX_FACTION_DESCRIPTION, MAX_FACTION_NAME, MAX_FACTION_TIERS, MAX_FACTION_TIER_NAME, MAX_REPUTATION_CHANGES, MAX_STANDING, MIN_FACTION_TIERS,
  DEFAULT_THEME_COLORS, MAX_THEME_CREDIT, MAX_THEME_DECLINE_REASON, MAX_THEME_DESCRIPTION, MAX_THEME_ID, MAX_THEME_NAME, RESERVED_THEME_IDS,
  GUILD_LEVEL_NUMBERS, GUILD_PERK_EFFECTS, GUILD_PERK_EFFECT_KINDS, MAX_GUILD_LEVEL_STEPS, MAX_GUILD_PERKS, MAX_GUILD_PERK_DESCRIPTION, MAX_GUILD_PERK_ICON, MAX_GUILD_PERK_NAME, MAX_GUILD_PERK_REQUIRES,
  ECONOMY_RULE_INFO, MARKET_STAFF_ROWS, MARKET_STAFF_SORTS, MENTORING_RULE_INFO, MONSTER_TIERS, SOLO_HELP_RULE_INFO, THEME_BUTTONS, THEME_CHAT_SIDES, THEME_COLORS, THEME_CORNERS,
  MAX_CUTSCENE_REPEAT_MINUTES, MAX_CUTSCENE_STEPS, MAX_CUTSCENE_TRIGGERS, MIN_CUTSCENE_REPEAT_MINUTES,
} from '@idle-party-rpg/shared';
import type { WholeRuleInfo } from '@idle-party-rpg/shared';

const guildWarProperties = Object.fromEntries(GUILD_WAR_SETTING_KEYS.map(key => {
  const info = GUILD_WAR_SETTING_INFO[key];
  const shape = info.kind === 'number' ? { type: info.whole ? 'integer' : 'number', minimum: info.min, maximum: info.max }
    : { type: info.kind === 'flag' ? 'boolean' : 'string' };
  return [key, { ...shape, nullable: true, default: GUILD_WAR_DEFAULTS[key], description: info.description }];
}));

const ruleProperties = (info: Readonly<Record<string, WholeRuleInfo>>) => Object.fromEntries(
  Object.entries(info).map(([key, { min, max, description, whenAbsent }]) => [key, { type: 'integer', minimum: min, maximum: max, description, ...(whenAbsent === undefined ? {} : { nullable: true, default: whenAbsent }) }]));

const guildLevelNumber = (key: keyof typeof GUILD_LEVEL_NUMBERS) => {
  const { min, max, description } = GUILD_LEVEL_NUMBERS[key];
  return { type: 'integer', minimum: min, maximum: max, description };
};
const guildLevelsProperties = {
  killXp: { type: 'object', description: 'By monster tier; a tier left out gives nothing. Replaced whole.', properties: Object.fromEntries(MONSTER_TIERS.map(tier => [tier, guildLevelNumber('killXp')])) },
  clearXp: guildLevelNumber('clearXp'),
  memberDailyCap: guildLevelNumber('memberDailyCap'),
  levels: {
    type: 'array', minItems: 1, maxItems: MAX_GUILD_LEVEL_STEPS, description: 'The first entry is level 2, and xp must rise. points default to 1. Replaced whole.',
    items: { type: 'object', required: ['xp'], properties: { xp: guildLevelNumber('levelXp'), points: guildLevelNumber('levelPoints') } },
  },
  perks: {
    type: 'array', maxItems: MAX_GUILD_PERKS, description: 'Replaced whole.',
    items: {
      type: 'object', required: ['id', 'name', 'description', 'level', 'cost', 'effect'],
      properties: {
        id: { type: 'string', description: 'Guilds save it when they buy the perk.' },
        name: { type: 'string', maxLength: MAX_GUILD_PERK_NAME },
        description: { type: 'string', maxLength: MAX_GUILD_PERK_DESCRIPTION },
        icon: { type: 'string', maxLength: MAX_GUILD_PERK_ICON, description: 'One emoji.' },
        level: { type: 'integer', minimum: 1, description: 'The guild level it can be bought from.' },
        cost: guildLevelNumber('perkCost'),
        requires: { type: 'array', maxItems: MAX_GUILD_PERK_REQUIRES, items: { type: 'string' }, description: 'Ids of perks the guild needs first.' },
        effect: {
          type: 'object', required: ['kind'],
          properties: { kind: { type: 'string', enum: GUILD_PERK_EFFECT_KINDS }, amount: { type: 'integer', minimum: 1, description: `${Object.entries(GUILD_PERK_EFFECTS).map(([kind, { max }]) => `${kind}: at most ${max}`).join(', ')}. Left out for hall_style, a look for the guild hall whose picture is asset kind guild-hall under the perk's id.` } },
        },
      },
    },
  },
};

const elementResistProperties = Object.fromEntries(ELEMENT_RESIST_FIELDS.map(field => [field, {
  type: 'integer', minimum: 0, maximum: MAX_ELEMENT_RESIST_PERCENT,
  description: `${ELEMENT_RESIST_LABELS[field]}: percent off that damage, after magic armor. Gear, sets and elixirs add up to at most ${MAX_ELEMENT_RESIST_PERCENT}. Same places as stunResistPercent.`,
}]));

const sharedComponents = {
  securitySchemes: {
    sessionCookie: {
      type: 'apiKey',
      in: 'cookie',
      name: 'connect.sid',
      description: 'Express session cookie',
    },
    apiToken: {
      type: 'http',
      scheme: 'bearer',
      description: 'An API token generated from the World Manager\'s API Tokens tab. Sent as `Authorization: Bearer ipr_...`. Resolved to its owner on every request, so it stops working the moment that account loses its admin role. Token- and role-management routes deliberately reject it and require a browser session.',
    },
  },
  schemas: {
    ItemDefinition: {
      type: 'object',
      required: ['id', 'name', 'rarity'],
      properties: {
        id: { type: 'string', example: 'crystal_blade' },
        name: { type: 'string', example: 'Crystal Blade' },
        rarity: { type: 'string', enum: ['janky', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'heirloom'] },
        equipSlot: { type: 'string', enum: ['head', 'shoulders', 'chest', 'bracers', 'gloves', 'mainhand', 'offhand', 'twohanded', 'foot', 'ring', 'necklace', 'back', 'relic'] },
        classRestriction: { type: 'array', items: { type: 'string' }, example: ['Knight'] },
        bonusAttackMin: { type: 'number' },
        bonusAttackMax: { type: 'number' },
        damageReductionMin: { type: 'number' },
        damageReductionMax: { type: 'number' },
        magicReductionMin: { type: 'number' },
        magicReductionMax: { type: 'number' },
        value: { type: 'number' },
        stunResistPercent: { type: 'integer', minimum: 0, maximum: MAX_STATUS_RESIST_PERCENT, description: `Percent off how long stuns and silences last. Gear, sets and elixirs add up to at most ${MAX_STATUS_RESIST_PERCENT}. Also valid on set bonuses, elixir bonuses, gems and enchants.` },
        dotResistPercent: { type: 'integer', minimum: 0, maximum: MAX_STATUS_RESIST_PERCENT, description: 'Percent off damage over time (poisons, bleeds, curses). Same cap and places as stunResistPercent.' },
        ...elementResistProperties,
        salvage: {
          type: 'array',
          description: 'What breaking one copy down can give. Without it players can\'t salvage the item.',
          items: {
            type: 'object',
            required: ['itemId', 'quantity'],
            properties: {
              itemId: { type: 'string' },
              quantity: { type: 'integer', minimum: 1, maximum: 99 },
              chance: { type: 'number', description: 'Above 0, at most 1; rolled once per copy. Absent = always' },
            },
          },
        },
        teachesRecipeId: { type: 'string', description: 'A recipe scroll: used up to learn this recipe, which must have mustLearn' },
        elixir: {
          type: 'object',
          description: 'A timed buff the drinker gets. Set bonus fields apply to fights; the three reward fields change what won fights pay.',
          required: ['durationMinutes', 'bonuses'],
          properties: {
            durationMinutes: { type: 'integer', minimum: 1, maximum: MAX_ELIXIR_MINUTES },
            bonuses: {
              type: 'object',
              additionalProperties: { type: 'number' },
              properties: {
                xpPercent: { type: 'integer', minimum: 0, maximum: MAX_BOOSTER_REWARD_PERCENT.xpPercent, description: 'More XP for the drinker' },
                goldPercent: { type: 'integer', minimum: 0, maximum: MAX_BOOSTER_REWARD_PERCENT.goldPercent, description: 'More coins for the drinker' },
                dropPercent: { type: 'integer', minimum: 0, maximum: MAX_BOOSTER_REWARD_PERCENT.dropPercent, description: 'Better drop chances for the party; only the best one running counts' },
              },
            },
          },
        },
        portal: { type: 'boolean', description: 'A town portal scroll: takes the whole party to the reader\'s bound town' },
        rune: { type: 'boolean', enum: [true], description: 'A teleport rune, made by a recipe whose result it is: the crafter picks a found room when queueing, and using the rune takes the whole party there. Not with equipSlot, potion, elixir, teachesRecipeId, portal, socketable or enchantment' },
        combatScroll: {
          type: 'object',
          description: 'A combat scroll, used by hand on the player or an ally during a dungeon fight, a timed boss fight or a fight with a living boss or raid monster, one per player per fight. reset_skill makes one charging skill ready; remove_dot ends the damage-over-time effect with the most damage left. Not with equipSlot, potion, elixir, teachesRecipeId, portal, rune, socketable or enchantment',
          required: ['kind'],
          additionalProperties: false,
          properties: { kind: { type: 'string', enum: [...COMBAT_SCROLL_KINDS] } },
        },
        furnishing: {
          type: 'object',
          description: 'Furniture for a home or a guild hall: how many squares it covers. Not with equipSlot, consumable or any use',
          required: ['width', 'height'],
          additionalProperties: false,
          properties: { width: { type: 'integer', minimum: 1, maximum: MAX_FURNISHING_SIZE }, height: { type: 'integer', minimum: 1, maximum: MAX_FURNISHING_SIZE } },
        },
      },
    },
    MonsterDefinition: {
      type: 'object',
      required: ['id', 'name', 'hp', 'damage', 'damageType', 'xp', 'goldMin', 'goldMax'],
      properties: {
        id: { type: 'string', example: 'crystal_golem' },
        name: { type: 'string', example: 'Crystal Golem' },
        level: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Turns on level-relative scaling (level-gap damage factor, rating mitigation vs the attacker\'s level, reduced XP for players far above it). Omit for no level scaling: the monster fights on its raw stats and players see no level.',
        },
        tier: {
          type: 'string',
          enum: ['trash', 'elite', 'boss', 'raid'],
          description: 'Absent = trash. Boss/raid get a boss bar, a 180 s stalemate window and default enrage. Never inferred from HP.',
        },
        enrage: {
          type: 'object',
          description: 'Outgoing damage x (1 + stacks x stepPercent). Absent = tier default (boss 480 s, raid 3600 s, none for trash/elite).',
          required: ['afterSeconds'],
          properties: {
            afterSeconds: { type: 'number', minimum: 0, maximum: 86400, description: 'Seconds into the fight when the first stack lands' },
            stepSeconds: { type: 'number', minimum: 1, maximum: 3600, description: 'Seconds between stacks (default 30)' },
            stepPercent: { type: 'number', minimum: 0, maximum: 1, description: 'Damage bonus per stack as a fraction (default 0.10 = +10 %)' },
            maxStacks: { type: 'integer', minimum: 0, maximum: 1000, description: 'Default 30' },
          },
        },
        hp: { type: 'number' },
        damage: { type: 'number' },
        damageType: { type: 'string', enum: [...DAMAGE_TYPES] },
        xp: { type: 'number' },
        goldMin: { type: 'number' },
        goldMax: { type: 'number' },
        reputation: {
          type: 'array', maxItems: MAX_REPUTATION_CHANGES, description: 'Standing every paid player gains or loses for each one killed. Each faction once',
          items: { type: 'object', required: ['factionId', 'amount'], properties: { factionId: { type: 'string' }, amount: { type: 'integer', description: 'Not 0' } } },
        },
        drops: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string' },
              chance: { type: 'number', description: '0-1 probability' },
            },
          },
        },
        attackInterval: { type: 'number', description: 'Seconds between the monster\'s actions (default 1; clamped to >= 0.3)' },
        resistances: {
          type: 'array',
          description: 'Change incoming player damage of one type. fire, cold, nature and dark are kinds of magical damage: an entry for one of them applies instead of the magical entry, and the magical entry covers those without their own',
          items: {
            type: 'object',
            properties: {
              damageType: { type: 'string', enum: [...DAMAGE_TYPES] },
              flatReduction: { type: 'number', description: 'Armor rating vs the attacking player\'s level: mitigates R / (R + 4 x level), max 80 %' },
              percentReduction: { type: 'number', description: 'Percent off, at most 75 counts. Negative = a weakness, down to -100 (double damage)' },
            },
          },
        },
        skills: {
          type: 'array',
          description: 'On each action the monster uses the first entry that is off cooldown and would have an effect, else it attacks',
          items: {
            type: 'object',
            required: ['skillId', 'value', 'cooldown'],
            properties: {
              skillId: { type: 'string', example: 'fireball', description: 'Key of MONSTER_SKILL_CATALOG (the MCP get_content_schema monsterSkillCatalog lists them all); unknown ids are skipped' },
              value: { type: 'number', description: 'Damage / heal / DoT amount' },
              cooldown: { type: 'number', description: 'Seconds after use (>= 0; 0 = every action)' },
              castTime: { type: 'number', description: 'Seconds of telegraphed wind-up; overrides the catalog default' },
              damageType: { type: 'string', enum: [...DAMAGE_TYPES], description: 'What it deals; overrides the catalog. Only on a skill whose effect is damage or dot' },
            },
          },
        },
        passive: { type: 'boolean', description: 'Wall: never acts and does not count toward victory' },
        description: { type: 'string', description: 'Flavor text shown in the monster popup' },
      },
    },
    DungeonFloor: {
      type: 'object',
      required: ['floorNumber', 'gridShape', 'encounterTable'],
      properties: {
        floorNumber: { type: 'number' },
        gridShape: {
          type: 'object',
          description: "The grid a random encounter's monsters take on this floor. A placed encounter brings its own; the party's is always 3x3.",
          properties: { cols: { type: 'integer', minimum: 1, maximum: 5 }, rows: { type: 'integer', minimum: 1, maximum: 5 } },
        },
        encounterTable: {
          type: 'array',
          items: { type: 'object', properties: { encounterId: { type: 'string' }, weight: { type: 'number' } } },
        },
        isBoss: { type: 'boolean', description: 'HUD badge only; boss behaviour comes from the monster tier' },
        rewards: { type: 'array', items: { $ref: '#/components/schemas/DungeonReward' } },
        xpFactor: { type: 'number', minimum: 0, maximum: 1, description: "What this floor's monsters pay in XP: a monster that pays pays max(1, round(xp x factor)) before the level gap. Absent pays in full. First-clear rewards are untouched." },
        coinFactor: { type: 'number', minimum: 0, maximum: 1, description: "What this floor's monsters pay in coin. Absent pays in full. First-clear rewards are untouched." },
      },
    },
    RoguelikeRules: {
      type: 'object',
      description: 'Draws other floors on every run. Coins and items are paid only when the last floor is cleared.',
      required: ['floorCount', 'bands', 'boons'],
      properties: {
        floorCount: { type: 'integer', minimum: 1, maximum: 30 },
        choices: { type: 'integer', minimum: 2, maximum: 3, description: 'Boons offered after each floor. Absent is 3.' },
        bands: {
          type: 'array',
          description: 'What the floors are drawn from. Together they cover every floor once. Other fields as on DungeonFloor.',
          items: {
            type: 'object',
            required: ['fromFloor', 'toFloor', 'gridShape', 'encounterTable'],
            properties: {
              fromFloor: { type: 'integer', minimum: 1 },
              toFloor: { type: 'integer', minimum: 1 },
              gridShape: { type: 'object', properties: { cols: { type: 'integer', minimum: 1, maximum: 5 }, rows: { type: 'integer', minimum: 1, maximum: 5 } } },
              encounterTable: { type: 'array', items: { type: 'object', properties: { encounterId: { type: 'string' }, weight: { type: 'number' } } } },
              isBoss: { type: 'boolean' },
              rewards: { type: 'array', items: { $ref: '#/components/schemas/DungeonReward' } },
              xpFactor: { type: 'number', minimum: 0, maximum: 1 },
              coinFactor: { type: 'number', minimum: 0, maximum: 1 },
              twistChance: { type: 'number', minimum: 0, maximum: 1 },
              twists: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, weight: { type: 'number' }, effects: { type: 'array', items: { type: 'object' } } } } },
            },
          },
        },
        boons: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'name', 'icon', 'weight', 'target', 'bonuses'],
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              icon: { type: 'string', description: 'An emoji' },
              weight: { type: 'number' },
              maxPicks: { type: 'integer', minimum: 1, maximum: 5 },
              target: { type: 'object', description: "{kind: 'party'} or {kind: 'class', className}" },
              bonuses: { type: 'object', description: 'Set bonus fields, without grantedSkillIds' },
            },
          },
        },
      },
    },
    DungeonReward: {
      type: 'object',
      required: ['itemId', 'chance'],
      properties: {
        itemId: { type: 'string' },
        chance: { type: 'number', description: '0-1' },
        minQty: { type: 'number' },
        maxQty: { type: 'number' },
        classRestriction: { type: 'array', items: { type: 'string' } },
      },
    },
    DungeonDefinition: {
      type: 'object',
      required: ['id', 'name', 'floors'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        floors: { type: 'array', items: { $ref: '#/components/schemas/DungeonFloor' } },
        roguelike: { $ref: '#/components/schemas/RoguelikeRules' },
        records: { type: 'array', items: { type: 'string', enum: ['fastest', 'damage', 'least_taken'] }, description: 'Records kept and shown to players. Absent keeps all three; empty keeps none.' },
        entryRequirements: {
          type: 'object',
          properties: {
            minLevel: { type: 'number' },
            maxLevel: { type: 'number' },
            requiredItemId: { type: 'string' },
            consumeRequiredItem: { type: 'boolean' },
            requiredClasses: { type: 'array', items: { type: 'string' } },
            minPartySize: { type: 'number' },
            maxPartySize: { type: 'number' },
            minDistinctClasses: { type: 'integer', minimum: 1, maximum: 5, description: 'Fewest different classes among the players entering (5 = one of each)' },
            maxDistinctClasses: { type: 'integer', minimum: 1, maximum: 5, description: 'Most different classes among the players entering (1 = everyone the same class)' },
          },
        },
        firstClearRewards: { type: 'array', items: { $ref: '#/components/schemas/DungeonReward' } },
        firstClearXp: { type: 'number' },
        firstClearGold: { type: 'number' },
      },
    },
    ZoneDefinition: {
      type: 'object',
      required: ['id', 'displayName', 'levelRange', 'encounterTable'],
      properties: {
        id: { type: 'string', example: 'darkwood' },
        displayName: { type: 'string', example: 'Darkwood' },
        levelRange: { type: 'array', items: { type: 'number' }, example: [2, 3] },
        starterZone: { type: 'boolean', description: 'Rooms here take no XP share cut, and a player with no party and no hire keeps 80 %. Dungeon floors are unaffected. Absent: not a starter zone.' },
        encounterTable: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              monsterId: { type: 'string' },
              weight: { type: 'number' },
              minCount: { type: 'number' },
              maxCount: { type: 'number' },
            },
          },
        },
      },
    },
    SkillDefinition: {
      type: 'object',
      required: ['id', 'name', 'description', 'className', 'type', 'unlockLevel', 'sortOrder'],
      properties: {
        id: { type: 'string', example: 'knight_guard' },
        name: { type: 'string', example: 'Guard' },
        description: { type: 'string' },
        className: { type: 'string', enum: ['Knight', 'Archer', 'Priest', 'Mage', 'Bard'] },
        type: { type: 'string', enum: ['passive', 'active', 'attack'], description: "'attack' is the class's basic attack: one per class, no effects, unlocks at level 1, never takes a slot" },
        unlockLevel: { type: 'number', nullable: true, description: 'Level the class learns it; null = grant-only (item/set)' },
        sortOrder: { type: 'number', description: 'Display order within the class tree' },
        passiveEffects: { type: 'array', items: { type: 'object' }, description: 'Effect options — allowed on both passive and active skills' },
        activeEffects: { type: 'array', items: { type: 'object' }, description: 'Effect options — allowed only on active skills' },
        cooldown: { type: 'number', description: 'Actives only: seconds after use before it is ready again (>= 1, fractions allowed). Ignored once charge or recovery is set' },
        charge: { type: 'number', description: 'Attack and actives: real seconds, after its recovery, until it is ready again (0-120). Above 0 on a skill with a trigger' },
        recovery: { type: 'number', description: 'Attack and actives: real seconds after use during which its owner can use no skill on their turn (0-120). Rejected above 0 on a skill with a trigger, explicit or inferred: instants fire during recovery and cause none' },
        castTime: { type: 'number', description: 'Actives only: seconds of telegraphed wind-up (0-10, default 0; not allowed with a trigger)' },
        warmup: { type: 'number', description: 'Initial charge. Attack and actives: seconds before first use each battle (0-60; real seconds with charge or recovery, where omitted = full charge and 0 = ready immediately; otherwise omitted = derived from the cooldown)' },
        trigger: {
          type: 'string',
          enum: ['ally_targeted', 'self_hit', 'enemy_cast', 'ally_afflicted', 'ally_low_hp'],
          description: 'Actives only: fire as an off-action reaction. Omitted on a redirect_hit skill = ally_targeted, on a brace_reflect skill = self_hit',
        },
        damageType: { type: 'string', enum: [...DAMAGE_TYPES], description: 'What it deals. Omitted = the type of whoever uses it. On an attack, an active that deals damage, or a passive with dot_on_auto (magical when omitted); refused elsewhere' },
      },
    },
    SkillSlot: {
      type: 'object',
      required: ['type', 'unlocksAtLevel'],
      properties: {
        type: { type: 'string', enum: ['passive', 'active'] },
        unlocksAtLevel: { type: 'number', description: 'Integer 1-100' },
      },
    },
    RoomEffect: {
      type: 'object',
      description: 'A small change to overworld fights in a room. At least one percent is needed.',
      required: ['target'],
      properties: {
        name: { type: 'string', maxLength: MAX_ROOM_EFFECT_NAME, example: 'Swamp mist' },
        target: {
          type: 'object',
          required: ['kind'],
          properties: {
            kind: { type: 'string', enum: ['party', 'class', 'monsters', 'monster_ids'] },
            className: { type: 'string', description: 'For kind class' },
            monsterIds: { type: 'array', items: { type: 'string' }, description: 'For kind monster_ids' },
            groupName: { type: 'string', description: 'What players read for the listed monsters', example: 'Undead' },
          },
        },
        window: {
          type: 'object',
          description: 'Whole UTC hours it is at work; may pass midnight. Absent = always',
          required: ['fromHour', 'toHour'],
          properties: { fromHour: { type: 'integer', minimum: 0, maximum: 23 }, toHour: { type: 'integer', minimum: 0, maximum: 23 } },
        },
        damagePercent: { type: 'integer', minimum: -MAX_ROOM_EFFECT_PERCENT, maximum: MAX_ROOM_EFFECT_PERCENT },
        damageTakenPercent: { type: 'integer', minimum: -MAX_ROOM_EFFECT_PERCENT, maximum: MAX_ROOM_EFFECT_PERCENT },
        hpPercent: { type: 'integer', minimum: -MAX_ROOM_EFFECT_PERCENT, maximum: MAX_ROOM_EFFECT_PERCENT },
        speedPercent: { type: 'integer', minimum: -MAX_ROOM_EFFECT_PERCENT, maximum: MAX_ROOM_EFFECT_PERCENT },
      },
    },
    TileTypeLook: {
      type: 'object', nullable: true, additionalProperties: false,
      description: 'How rooms of a tile type are drawn on the map. In a PUT, leaving `look` out keeps the stored one, null clears it, and {} is the plain picture. At most 4 KB. Unknown fields are refused.',
      properties: Object.fromEntries(Object.entries(describeTileLook().fields).map(([field, description]) => [field, { description }])),
    },
    MapSceneryDefinition: {
      type: 'object',
      required: ['id', 'styles'],
      description: 'Fields of the nested objects, their limits and a complete example come from the MCP tool get_content_schema (type mapScenery). At most 64 KB. Unknown fields are refused.',
      properties: Object.fromEntries(Object.entries(describeMapScenery().entry).map(([field, description]) => [field, { description }])),
    },
    CutsceneDefinition: {
      type: 'object',
      description: 'A scene players can always skip. The fields of every trigger and step kind come with the MCP tool get_content_schema (cutscenes). Unknown fields are refused.',
      required: ['id', 'name', 'triggers', 'cast', 'steps'],
      properties: {
        id: { type: 'string', maxLength: MAX_CUTSCENE_ID, example: 'harbor_arrival' },
        name: { type: 'string', maxLength: MAX_CUTSCENE_NAME, example: 'Arrival' },
        triggers: {
          type: 'array',
          maxItems: MAX_CUTSCENE_TRIGGERS,
          description: 'Any of them plays the scene',
          items: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: Object.keys(CUTSCENE_TRIGGER_INFO) } } },
        },
        repeat: {
          type: 'object',
          description: 'Absent = once per player',
          required: ['everyMinutes'],
          properties: { everyMinutes: { type: 'integer', minimum: MIN_CUTSCENE_REPEAT_MINUTES, maximum: MAX_CUTSCENE_REPEAT_MINUTES } },
        },
        cast: {
          type: 'array',
          maxItems: MAX_CUTSCENE_CAST,
          items: {
            type: 'object',
            required: ['id', 'name', 'portrait'],
            properties: {
              id: { type: 'string' },
              name: { type: 'string', maxLength: MAX_CUTSCENE_ACTOR_NAME },
              portrait: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: [...CUTSCENE_ART_KINDS, 'player'] }, id: { type: 'string' } } },
            },
          },
        },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_CUTSCENE_STEPS,
          items: {
            type: 'object',
            required: ['kind'],
            properties: {
              id: { type: 'string', description: 'Left out, it gets the lowest free s1, s2, …' },
              kind: { type: 'string', enum: Object.keys(CUTSCENE_STEP_INFO) },
              together: { type: 'boolean', enum: [true], description: 'The next step starts at once' },
            },
          },
        },
      },
    },
    LoreDefinition: {
      type: 'object',
      description: 'A page players find by playing and read in their Codex. What each trigger kind means comes with the MCP tool get_content_schema (lore). Unknown fields are refused.',
      required: ['id', 'title', 'text', 'triggers'],
      properties: {
        id: { type: 'string', maxLength: MAX_LORE_ID, example: 'drowned_king_1' },
        title: { type: 'string', maxLength: MAX_LORE_TITLE, example: 'The Drowned King' },
        text: { type: 'string', maxLength: MAX_LORE_TEXT, description: 'Plain text; an empty line starts a new paragraph' },
        series: { type: 'string', maxLength: MAX_LORE_SERIES, description: 'Pages with the same series are listed together' },
        order: { type: 'integer', minimum: 1, maximum: MAX_LORE_ORDER, description: 'Place in the series' },
        icon: { type: 'string', maxLength: MAX_LORE_ICON, description: 'One emoji, shown where the page has no picture' },
        triggers: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_LORE_TRIGGERS,
          description: 'Any of them finds the page',
          items: {
            type: 'object',
            required: ['kind'],
            properties: {
              kind: { type: 'string', enum: Object.keys(LORE_TRIGGER_INFO) },
              roomId: { type: 'string' }, monsterId: { type: 'string' }, itemId: { type: 'string' }, questId: { type: 'string' }, dungeonId: { type: 'string' },
              kills: { type: 'integer', minimum: 1, maximum: MAX_LORE_KILLS, description: 'Monster only; absent = meeting it is enough' },
            },
          },
        },
      },
    },
    ThemeDefinition: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'name', 'colors'],
      properties: {
        id: { type: 'string', maxLength: MAX_THEME_ID, description: `Letters, numbers, - and _. Not ${RESERVED_THEME_IDS.join(', ')}.`, example: 'moss' },
        name: { type: 'string', maxLength: MAX_THEME_NAME, example: 'Moss' },
        description: { type: 'string', maxLength: MAX_THEME_DESCRIPTION },
        credit: { type: 'string', maxLength: MAX_THEME_CREDIT, description: 'The player to thank, shown as "by …"' },
        colors: {
          type: 'object',
          additionalProperties: false,
          required: [...THEME_COLORS],
          description: 'Each #rrggbb. Refused, saying which, when a colour would be hard to read.',
          properties: Object.fromEntries(THEME_COLORS.map(name => [name, { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', example: DEFAULT_THEME_COLORS[name] }])),
        },
        corners: { type: 'string', enum: [...THEME_CORNERS] },
        buttons: { type: 'string', enum: [...THEME_BUTTONS] },
        chatSide: { type: 'string', enum: [...THEME_CHAT_SIDES] },
      },
    },
    EmoteDefinition: {
      type: 'object',
      description: `A short move of a fighter's portrait, used in a room, after a win, or both. ${EMOTE_MOTIONS.map(motion => `${motion}: ${EMOTE_MOTION_INFO[motion].description}`).join(' ')} Unknown fields are refused.`,
      additionalProperties: false,
      required: ['id', 'name', 'icon', 'motion', 'uses'],
      properties: {
        id: { type: 'string', maxLength: MAX_COSMETIC_ID, example: 'example_wave' },
        name: { type: 'string', maxLength: MAX_EMOTE_NAME, example: 'Wave' },
        icon: { type: 'string', description: 'One emoji' },
        motion: { type: 'string', enum: [...EMOTE_MOTIONS] },
        uses: { type: 'array', minItems: 1, items: { type: 'string', enum: [...EMOTE_USES] } },
        line: { type: 'string', maxLength: MAX_EMOTE_LINE, description: 'Shown in room chat after the player\'s name. Needed with emote in uses, refused without it', example: 'waves hello.' },
        order: { type: 'integer', minimum: 0, maximum: MAX_EMOTE_ORDER },
        defaultFor: { type: 'array', items: { type: 'string', enum: [...ALL_CLASS_NAMES] }, description: 'With victory in uses: classes that do it after a win unless the player picks another. A class can be on one emote only' },
        classArt: { type: 'array', items: { type: 'string', enum: [...ALL_CLASS_NAMES] }, description: 'With victory in uses: classes that have a class-pose picture for it' },
      },
    },
    CosmeticDefinition: {
      type: 'object',
      description: `Something a player wears that changes how they look and nothing else. ${COSMETIC_KINDS.map(kind => `${kind}: ${COSMETIC_KIND_INFO[kind].description}`).join(' ')} Unknown fields are refused.`,
      additionalProperties: false,
      required: ['id', 'kind', 'name'],
      properties: {
        id: { type: 'string', maxLength: MAX_COSMETIC_ID, example: 'example_dye' },
        kind: { type: 'string', enum: [...COSMETIC_KINDS] },
        name: { type: 'string', maxLength: MAX_COSMETIC_NAME, description: 'For a title, the words shown after the player\'s name', example: 'Example Dye' },
        description: { type: 'string', maxLength: MAX_COSMETIC_DESCRIPTION },
        colors: { type: 'array', minItems: 1, maxItems: MAX_DYE_COLORS, items: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, description: 'Dyes only, and needed there', example: ['#7a1020', '#e0b040'] },
        emoji: { type: 'string', description: 'One emoji. Companions and badges only, and needed there' },
      },
    },
    SeasonDefinition: {
      type: 'object',
      description: 'Ladders that start afresh, run for a while and give their top places titles and badges. Unknown fields are refused, and two seasons may never run at the same time.',
      additionalProperties: false,
      required: ['id', 'name', 'description', 'schedule', 'ladders'],
      properties: {
        id: { type: 'string', maxLength: 60, example: 'example_season' },
        name: { type: 'string', maxLength: MAX_SEASON_NAME },
        description: { type: 'string', maxLength: MAX_SEASON_TEXT },
        icon: { type: 'string', description: 'One emoji' },
        schedule: {
          type: 'object',
          description: `{ kind: 'quarterly' }, from each 1 January, April, July and October to the next (UTC), or { kind: 'once', startsAt, endsAt } with ISO times, ${MIN_SEASON_DAYS} to ${MAX_SEASON_DAYS} days. A quarterly one starts as soon as it is live. A season never runs twice over the same dates, even when they are edited`,
          required: ['kind'],
          properties: { kind: { type: 'string', enum: ['quarterly', 'once'] }, startsAt: { type: 'string', format: 'date-time' }, endsAt: { type: 'string', format: 'date-time' } },
        },
        ladders: {
          type: 'array', minItems: 1, maxItems: MAX_SEASON_LADDERS,
          items: {
            type: 'object',
            required: ['id', 'name', 'board', 'rewards'],
            properties: {
              id: { type: 'string', maxLength: 60 },
              name: { type: 'string', maxLength: MAX_SEASON_LADDER_NAME },
              board: {
                type: 'object',
                description: Object.entries(SEASON_BOARD_INFO).map(([kind, info]) => `${kind}: ${info.description}`).join(' '),
                required: ['kind'],
                properties: {
                  kind: { type: 'string', enum: Object.keys(SEASON_BOARD_INFO) },
                  minLevel: { type: 'integer', minimum: 1, maximum: MAX_SEASON_LEVEL, description: 'player_xp only, and needed there' },
                  maxLevel: { type: 'integer', minimum: 1, maximum: MAX_SEASON_LEVEL, description: 'player_xp only, and needed there' },
                  arenaId: { type: 'string', description: 'arena only, and needed there' },
                },
              },
              rewards: {
                type: 'array', maxItems: MAX_SEASON_REWARDS,
                description: 'toRank rises down the list. A place gets the first line that reaches it.',
                items: {
                  type: 'object',
                  required: ['toRank', 'cosmeticIds'],
                  properties: {
                    toRank: { type: 'integer', minimum: 1, maximum: MAX_SEASON_RANK },
                    cosmeticIds: { type: 'array', minItems: 1, maxItems: MAX_SEASON_REWARD_COSMETICS, items: { type: 'string' }, description: 'Titles or badges' },
                  },
                },
              },
            },
          },
        },
      },
    },
    ArenaDefinition: {
      type: 'object',
      description: 'Where teams of players sign up once and the server fights their matches. Unknown fields are refused.',
      additionalProperties: false,
      required: ['id', 'name', 'description', 'teamSize', 'roundMinutes'],
      properties: {
        id: { type: 'string', maxLength: 60, example: 'example_arena' },
        name: { type: 'string', maxLength: MAX_ARENA_NAME },
        description: { type: 'string', maxLength: MAX_ARENA_TEXT },
        icon: { type: 'string', description: 'One emoji' },
        teamSize: { type: 'integer', minimum: MIN_ARENA_TEAM, maximum: MAX_ARENA_TEAM, description: 'Exact' },
        maxSameClass: { type: 'integer', minimum: 1, maximum: MAX_ARENA_TEAM, description: 'How many of one class a team may have' },
        minLevel: { type: 'integer', minimum: 1, maximum: MAX_ARENA_LEVEL },
        maxLevel: { type: 'integer', minimum: 1, maximum: MAX_ARENA_LEVEL },
        roundMinutes: { type: 'integer', minimum: MIN_ARENA_ROUND_MINUTES, maximum: MAX_ARENA_ROUND_MINUTES, description: 'From one round of matches to the next' },
        rules: {
          type: 'object', additionalProperties: false,
          description: 'How a match goes. Whatever is left out has the default of the guild war.',
          properties: Object.fromEntries(Object.entries(ARENA_RULE_INFO).map(([key, info]) => [key, info.kind === 'number'
            ? { type: 'number', minimum: info.min, maximum: info.max, description: info.description }
            : { type: 'boolean', description: info.description }])),
        },
        tournaments: {
          type: 'array', maxItems: MAX_ARENA_TOURNAMENTS,
          items: {
            type: 'object', additionalProperties: false,
            required: ['id', 'name', 'schedule', 'maxTeams', 'roundMinutes'],
            properties: {
              id: { type: 'string', maxLength: 60 },
              name: { type: 'string', maxLength: MAX_ARENA_NAME },
              schedule: { type: 'object', description: 'How long teams can enter, as in a world event. The first round is fought when it ends.' },
              maxTeams: { type: 'integer', enum: [...ARENA_TOURNAMENT_SIZES] },
              roundMinutes: { type: 'integer', minimum: MIN_TOURNAMENT_ROUND_MINUTES, maximum: MAX_TOURNAMENT_ROUND_MINUTES },
              rewards: {
                type: 'array', maxItems: ARENA_REWARD_PLACES.length,
                description: 'toPlace rises down the list. A place gets the first line that reaches it.',
                items: {
                  type: 'object', required: ['toPlace', 'cosmeticIds'],
                  properties: {
                    toPlace: { type: 'integer', enum: [...ARENA_REWARD_PLACES] },
                    cosmeticIds: { type: 'array', minItems: 1, maxItems: MAX_ARENA_REWARD_COSMETICS, items: { type: 'string' }, description: 'Titles or badges' },
                  },
                },
              },
            },
          },
        },
        closed: { type: 'boolean', description: 'Keeps teams and ratings, and stops rounds, sign-ups and new tournaments' },
      },
    },
    FactionDefinition: {
      type: 'object',
      description: 'A group whose opinion of a player goes up and down with quests and kills. Everyone starts at 0. Unknown fields are refused.',
      additionalProperties: false,
      required: ['id', 'name', 'description', 'tiers', 'min', 'max', 'killFloor', 'killCap'],
      properties: {
        id: { type: 'string', maxLength: 60, example: 'example_wardens', description: 'Keep it once live: saves hold it' },
        name: { type: 'string', maxLength: MAX_FACTION_NAME },
        description: { type: 'string', maxLength: MAX_FACTION_DESCRIPTION },
        icon: { type: 'string', description: 'One emoji' },
        min: { type: 'integer', minimum: -MAX_STANDING, maximum: 0 },
        max: { type: 'integer', minimum: 0, maximum: MAX_STANDING },
        killFloor: { type: 'integer', description: 'From min to 0. Kills never bring a standing below it; quests can' },
        killCap: { type: 'integer', description: 'From 0 to max. Kills never lift a standing above it; quests can' },
        tiers: {
          type: 'array', minItems: MIN_FACTION_TIERS, maxItems: MAX_FACTION_TIERS,
          description: 'Lowest first; the first starts at min. Quests and shops name a tier by its place here, counted from 0',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'at'],
            properties: {
              name: { type: 'string', maxLength: MAX_FACTION_TIER_NAME },
              at: { type: 'integer', description: 'The standing it starts at' },
              cosmeticId: { type: 'string', description: 'A title, given for keeps on reaching the tier. Only on a tier that starts above 0' },
            },
          },
        },
        opposes: {
          type: 'array', maxItems: MAX_FACTIONS - 1, description: 'Factions that lose standing when this one gains',
          items: {
            type: 'object', additionalProperties: false, required: ['factionId', 'percent'],
            properties: { factionId: { type: 'string' }, percent: { type: 'integer', minimum: 1, maximum: 100, description: 'Of the gain' } },
          },
        },
      },
    },
    HomePlanDefinition: {
      type: 'object',
      description: 'A floor furniture stands on: a home for a player, or the floor of a guild hall. Rooms name it in homePlanIds. Unknown fields are refused.',
      additionalProperties: false,
      required: ['id', 'name', 'description', 'kind', 'cols', 'rows', 'price'],
      properties: {
        id: { type: 'string', maxLength: 60, example: 'example_attic', description: 'Keep it once live: saves hold it' },
        name: { type: 'string', maxLength: MAX_HOME_PLAN_NAME },
        description: { type: 'string', maxLength: MAX_HOME_PLAN_DESCRIPTION },
        kind: { type: 'string', enum: [...HOME_PLAN_KINDS], description: "'player' = a home; 'guild' = a floor for guild halls" },
        cols: { type: 'integer', minimum: HOME_COLS.min, maximum: HOME_COLS.max },
        rows: { type: 'integer', minimum: HOME_ROWS.min, maximum: HOME_ROWS.max },
        price: { type: 'integer', minimum: 0, maximum: MAX_HOME_PRICE, description: 'Gold, paid each time a player moves in, or from the guild bank each time a guild lays it. 0 = free' },
        requiredLevel: { type: 'integer', minimum: 1, description: "The player's level, or the guild's for kind 'guild'" },
        blocked: {
          type: 'array', description: 'Squares nothing fits on. At least one square stays free',
          items: { type: 'object', additionalProperties: false, required: ['col', 'row'], properties: { col: { type: 'integer', minimum: 0 }, row: { type: 'integer', minimum: 0 } } },
        },
      },
    },
    BossSchedule: {
      type: 'object',
      description: 'A boss that takes over one room\'s fights while its schedule runs. Each player is paid at most once per appearance.',
      required: ['id', 'name', 'description', 'tileId', 'encounterId', 'schedule'],
      additionalProperties: false,
      properties: {
        id: { type: 'string', example: 'example_boss' },
        name: { type: 'string', maxLength: MAX_BOSS_NAME, example: 'Example Boss' },
        description: { type: 'string', maxLength: MAX_BOSS_TEXT },
        icon: { type: 'string', maxLength: MAX_BOSS_ICON, description: 'One emoji' },
        tileId: { type: 'string', description: 'The id of the room it rises in: one that can be walked into, and not the start room' },
        encounterId: { type: 'string', description: 'The encounter fought there. It needs a boss or raid tier monster in every fight' },
        schedule: { $ref: '#/components/schemas/WorldEventDefinition/properties/schedule' },
        announceMinutes: { type: 'integer', minimum: 0, maximum: MAX_BOSS_ANNOUNCE_MINUTES, default: DEFAULT_BOSS_ANNOUNCE_MINUTES, description: 'How long before it rises players hear of it, in server chat and on screen. 0 says nothing' },
        rewardXp: { type: 'integer', minimum: 0, maximum: MAX_BOSS_REWARD_XP },
        rewardGold: { type: 'integer', minimum: 0, description: 'On top of what the monsters drop' },
        rewards: { type: 'array', maxItems: MAX_BOSS_REWARDS, items: { type: 'object' }, description: 'Lines of {itemId, chance, minQty?, maxQty?, classRestriction?}, each rolled by itself' },
      },
    },
    SetDefinition: {
      type: 'object',
      required: ['id', 'name', 'itemIds', 'breakpoints'],
      properties: {
        id: { type: 'string', example: 'example_winter_set' },
        name: { type: 'string', example: 'Example Winter Set' },
        itemIds: { type: 'array', items: { type: 'string' } },
        classRestriction: { type: 'array', items: { type: 'string' }, description: 'Absent or empty = every class' },
        breakpoints: {
          type: 'array',
          items: {
            type: 'object',
            required: ['piecesRequired', 'bonuses'],
            properties: {
              piecesRequired: { type: 'integer', minimum: 1 },
              bonuses: { type: 'object', description: 'Fields and limits come from the MCP tool get_content_schema (type sets)' },
              look: { $ref: '#/components/schemas/SetLook' },
            },
          },
        },
      },
    },
    SetLook: {
      type: 'object',
      description: `An effect behind the wearer's portrait. It changes no fight. ${SET_EFFECTS.map(effect => `${effect}: ${SET_EFFECT_INFO[effect].description}`).join(' ')} Unknown fields are refused.`,
      additionalProperties: false,
      required: ['effect', 'color'],
      properties: {
        effect: { type: 'string', enum: [...SET_EFFECTS] },
        color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', example: '#8fd8ff' },
        color2: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'A second colour; color when absent' },
        name: { type: 'string', maxLength: MAX_SET_LOOK_NAME, description: 'What players read in the set\'s tiers; the effect\'s label when absent' },
      },
    },
    WorldEventDefinition: {
      type: 'object',
      required: ['id', 'name', 'description', 'schedule', 'modifiers'],
      properties: {
        id: { type: 'string', example: 'blood_moon' },
        name: { type: 'string', maxLength: MAX_WORLD_EVENT_NAME, example: 'Blood Moon' },
        description: { type: 'string', maxLength: MAX_WORLD_EVENT_TEXT },
        icon: { type: 'string', description: 'One emoji' },
        schedule: {
          type: 'object',
          description: 'Once, with startsAt and endsAt, or weekly, with days, time and durationMinutes. All times are UTC.',
          required: ['kind'],
          properties: {
            kind: { type: 'string', enum: ['once', 'weekly'] },
            startsAt: { type: 'string', format: 'date-time' },
            endsAt: { type: 'string', format: 'date-time' },
            days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0 is Sunday' },
            time: { type: 'string', example: '18:00' },
            durationMinutes: { type: 'integer', minimum: 1 },
          },
        },
        modifiers: {
          type: 'object',
          description: 'Whole percents. Events running together add up within the same limits.',
          properties: {
            xpPercent: { type: 'integer', minimum: 0, maximum: MAX_EVENT_REWARD_PERCENT.xpPercent },
            goldPercent: { type: 'integer', minimum: 0, maximum: MAX_EVENT_REWARD_PERCENT.goldPercent },
            dropPercent: { type: 'integer', minimum: 0, maximum: MAX_EVENT_REWARD_PERCENT.dropPercent },
            monsterHpPercent: { type: 'integer', minimum: 0, maximum: MAX_EVENT_MONSTER_PERCENT },
            monsterDamagePercent: { type: 'integer', minimum: 0, maximum: MAX_EVENT_MONSTER_PERCENT },
          },
        },
        announce: { type: 'boolean', description: 'False sends no notice when it starts' },
      },
    },
    WorldTileDefinition: {
      type: 'object',
      required: ['col', 'row', 'type', 'zone', 'name'],
      properties: {
        id: { type: 'string', description: 'GUID, auto-generated' },
        mapId: { type: 'string', description: "Map this room belongs to. Defaults to 'overworld'." },
        col: { type: 'number' },
        row: { type: 'number' },
        type: { type: 'string', enum: ['plains', 'forest', 'mountain', 'water', 'town', 'dungeon', 'desert', 'swamp'] },
        zone: { type: 'string' },
        name: { type: 'string', example: 'Town Square' },
        requiredItemId: {
          type: 'string',
          description: 'Legacy item gate. Prefer entryRequirements.requiredItemId — both are honoured.',
        },
        entryRequirements: {
          $ref: '#/components/schemas/RoomEntryRequirements',
          description: 'Gate on entering this room. Overrides the tile type gate field by field.',
        },
        effects: {
          description: "Replaces the tile type's effects. 'none' only takes those away.",
          oneOf: [{ type: 'array', maxItems: MAX_ROOM_EFFECTS, items: { $ref: '#/components/schemas/RoomEffect' } }, { type: 'string', enum: ['none'] }],
        },
        harvest: {
          description: "Replaces the tile type's harvest node, with a wait of its own. 'none' only takes it away.",
          oneOf: [{ $ref: '#/components/schemas/HarvestNode' }, { type: 'string', enum: ['none'] }],
        },
        defendable: {
          type: 'object',
          description: 'Makes this a guild room: guilds fight over it once a day and the owner gets this reward. Needs gold, items or both.',
          required: ['to'],
          properties: {
            gold: { type: 'integer', minimum: 1, maximum: MAX_ROOM_REWARD_GOLD },
            items: {
              type: 'array',
              maxItems: MAX_ROOM_REWARD_ITEMS,
              items: {
                type: 'object',
                required: ['itemId', 'quantity'],
                properties: {
                  itemId: { type: 'string' },
                  quantity: { type: 'integer', minimum: 1, maximum: MAX_ROOM_REWARD_QUANTITY },
                  chance: { type: 'number', description: 'Above 0, up to 1. Absent = always.' },
                },
              },
            },
            to: { type: 'string', enum: [...ROOM_REWARD_TARGETS] },
          },
        },
        waypoint: {
          type: 'object',
          description: 'Makes the room a fast-travel stop. Parties that have visited it can travel here from any other waypoint.',
          required: ['cost'],
          properties: {
            cost: { type: 'integer', minimum: 0, maximum: MAX_WAYPOINT_COST, description: 'Gold the traveler who sends the party here pays. 0 = free' },
          },
        },
        inn: {
          type: 'object',
          description: 'Makes the room an inn. Players there read and post on the notice board for finding a party, which all inns share. They can also choose it as their town, as they can a room of type town. Absent = no inn.',
          required: ['open'],
          properties: {
            open: { type: 'boolean', enum: [true] },
            name: { type: 'string', maxLength: MAX_INN_NAME, description: "The inn's name. Absent = the room's own name.", example: 'The Lantern' },
          },
        },
        worldGate: {
          type: 'boolean', enum: [true],
          description: 'Makes the room a world gate: players there can visit the worlds this server is linked with. Without links in its settings no player sees it. Needs a walkable room. Absent = no gate.',
        },
        homePlanIds: {
          type: 'array', minItems: 1, maxItems: MAX_ROOM_HOME_PLANS, items: { type: 'string' },
          description: "Homes players can move into here, or in a guild hall (plans of kind 'guild' only) the floors guilds can lay. Needs a walkable room. Absent = none.",
        },
        transitions: {
          type: 'array',
          description: 'Links to rooms on other maps (e.g. manhole → sewers). A room may have several exits.',
          items: {
            type: 'object',
            required: ['mapId', 'tileId'],
            properties: {
              mapId: { type: 'string' },
              tileId: { type: 'string', description: 'Target room GUID' },
              entryRequirements: {
                $ref: '#/components/schemas/RoomEntryRequirements',
                description: 'Gate on taking this exit, applied on top of the destination room gate.',
              },
            },
          },
        },
      },
    },
    WorldEdit: {
      type: 'object',
      properties: {
        creates: {
          type: 'array',
          description: 'New rooms. An empty or missing id gets a new one; a given id is kept.',
          items: { $ref: '#/components/schemas/WorldTileDefinition' },
        },
        deletes: {
          type: 'array',
          description: 'Rooms to delete, by id, as last seen.',
          items: { $ref: '#/components/schemas/WorldTileDefinition' },
        },
        updates: {
          type: 'array',
          items: {
            type: 'object',
            required: ['ids', 'before', 'after'],
            properties: {
              ids: { type: 'array', items: { type: 'string' } },
              before: { type: 'object', description: 'The expected value of every field in after; null for none.' },
              after: { type: 'object', description: 'Room fields to set; null clears one.' },
            },
          },
        },
        startRooms: {
          type: 'array',
          items: {
            type: 'object',
            required: ['mapId', 'before', 'after'],
            properties: {
              mapId: { type: 'string' },
              before: { type: 'object', properties: { col: { type: 'number' }, row: { type: 'number' } } },
              after: { type: 'object', properties: { col: { type: 'number' }, row: { type: 'number' } } },
            },
          },
        },
      },
    },
    RoomEntryRequirements: {
      type: 'object',
      description: 'Entry gate for a room or transition. Every party member must satisfy every field set here.',
      properties: {
        minLevel: { type: 'number', description: 'Minimum character level every member must have.' },
        requiredItemId: { type: 'string', description: 'Item every member must have equipped.' },
        requiredQuestIds: {
          type: 'array',
          description: 'Quests every member must have completed (turned in).',
          items: { type: 'string' },
        },
        minGuildLevel: {
          type: 'integer', minimum: 1,
          description: "Everyone must be in the party owner's guild or its ally, and that guild must have this level.",
        },
      },
    },
    HarvestNode: {
      type: 'object',
      description: 'Something each player can gather by hand in a room. Players never see the loot.',
      required: ['name', 'waitMinutes', 'loot'],
      additionalProperties: false,
      properties: {
        name: { type: 'string', maxLength: MAX_HARVEST_NAME, example: 'Iron vein' },
        icon: { type: 'string', description: 'One emoji' },
        verb: { type: 'string', maxLength: MAX_HARVEST_VERB, example: 'Mine', description: "The button's word. Absent: Harvest" },
        waitMinutes: {
          type: 'integer', minimum: MIN_HARVEST_WAIT_MINUTES, maximum: MAX_HARVEST_WAIT_MINUTES,
          description: "How long a player waits before using it again. Rooms that share a tile type's node share the wait.",
        },
        minLevel: { type: 'integer', minimum: 1 },
        loot: {
          type: 'array', minItems: 1, maxItems: MAX_HARVEST_LOOT, items: { $ref: '#/components/schemas/DungeonReward' },
          description: 'Each entry is rolled on its own. Chance is above 0; quantities are 1 to 99.',
        },
      },
    },
    TileTypeDefinition: {
      type: 'object',
      required: ['id', 'name', 'icon', 'color', 'traversable'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        icon: { type: 'string', description: 'Emoji' },
        color: { type: 'string', example: '#7ec850' },
        traversable: { type: 'boolean' },
        requiredItemId: { type: 'string', description: 'Legacy item gate. Prefer entryRequirements.' },
        entryRequirements: {
          $ref: '#/components/schemas/RoomEntryRequirements',
          description: 'Default gate for every room of this type. Rooms override it field by field.',
        },
        effects: {
          type: 'array', maxItems: MAX_ROOM_EFFECTS, items: { $ref: '#/components/schemas/RoomEffect' },
          description: 'Changes to fights in every room of this type that has none of its own.',
        },
        look: { $ref: '#/components/schemas/TileTypeLook' },
        harvest: { $ref: '#/components/schemas/HarvestNode', description: 'What players can gather in every room of this type that has no node of its own.' },
        guildHall: {
          type: 'boolean', enum: [true],
          description: 'Makes every room of this type a guild hall: only parties of one guild (allies included) get in, each guild has a copy of its own, and fights there pay and count nothing. Left out for any other type.',
        },
      },
    },
    AssetKindInfo: {
      type: 'object',
      description: 'One row of the shared ASSET_KIND_INFO registry — what a kind is, where it lives, and how it is keyed.',
      required: ['kind', 'label', 'description', 'mount', 'dir', 'idFormat', 'shape', 'urlTemplate', 'fallbacks'],
      properties: {
        kind: { type: 'string', example: 'monster' },
        label: { type: 'string', example: 'Monster' },
        description: { type: 'string', example: 'Monster portraits shown on the combat screen.' },
        mount: { type: 'string', description: 'Public URL prefix the client fetches from', example: '/monster-artwork' },
        dir: { type: 'string', description: 'Folder under the process working directory that holds the files', example: 'data/monster-artwork' },
        idFormat: { type: 'string', description: 'Human description of the id format', example: 'MonsterDefinition.id' },
        shape: { type: 'string', enum: ['square', 'any'], description: "'square' rejects non-square uploads" },
        format: { type: 'string', enum: ['png', 'webp'], description: 'File type uploads must have' },
        maxSide: { type: 'integer', description: 'Longest side allowed, in pixels. Absent = no limit' },
        urlTemplate: { type: 'string', example: '/monster-artwork/{id}.png' },
        fallbacks: {
          type: 'array',
          description: 'Ordered chain the client walks when an id has no art of its own. Empty for most kinds.',
          items: {
            type: 'object',
            required: ['kind', 'idFrom'],
            properties: {
              kind: { type: 'string', description: 'Folder searched for the fallback' },
              idFrom: { type: 'string', enum: ['zoneId', 'tileType', 'nameSlug'], description: 'Which id is looked up there' },
            },
          },
        },
      },
    },
    AdminMe: {
      type: 'object',
      description: 'The admin behind the current request, however they authenticated.',
      required: ['email', 'role', 'isSuperAdmin', 'via'],
      properties: {
        email: { type: 'string', example: 'owner@example.com' },
        username: { type: 'string', nullable: true, example: 'Lucas' },
        role: { type: 'string', enum: ['admin', 'superadmin'] },
        isSuperAdmin: { type: 'boolean', description: 'Super admins may additionally grant roles' },
        via: { type: 'string', enum: ['session', 'token'], description: 'How this request authenticated' },
      },
    },
    ApiToken: {
      type: 'object',
      description: 'A stored API token, minus its secret — only the sha256 hash is kept server-side.',
      required: ['id', 'label', 'prefix', 'createdAt', 'expiresAt', 'lastUsedAt', 'expired'],
      properties: {
        id: { type: 'string', example: '6c84fb90-12c4-11e1-840d-7b25c5ee775a' },
        label: { type: 'string', example: 'laptop MCP' },
        prefix: { type: 'string', description: 'Leading characters of the secret, for identifying a row', example: 'ipr_1a2b3c4d' },
        createdAt: { type: 'string', description: 'ISO timestamp' },
        expiresAt: { type: 'string', nullable: true, description: 'ISO timestamp, or null for a token that never expires' },
        lastUsedAt: { type: 'string', nullable: true, description: 'ISO timestamp of the last authenticated request, flushed to disk about once a minute' },
        expired: { type: 'boolean' },
        scope: { type: 'string', enum: ['content-read'], description: 'Set on a token that can only read published versions' },
      },
    },
    AssetInfo: {
      type: 'object',
      description: 'A stored image on disk. Dimensions are read from the file\'s own header, not from the upload metadata.',
      required: ['id', 'kind', 'url', 'bytes', 'width', 'height', 'updatedAt'],
      properties: {
        id: { type: 'string', example: 'crystal_golem' },
        kind: { type: 'string', example: 'monster' },
        url: { type: 'string', description: 'Public URL including a cache-busting version stamp', example: '/monster-artwork/crystal_golem.png?v=1754000000000' },
        bytes: { type: 'number', example: 48211 },
        width: { type: 'number', example: 512 },
        height: { type: 'number', example: 512 },
        updatedAt: { type: 'string', description: "ISO timestamp of the file's last write" },
      },
    },
    AssetCoverageEntry: {
      type: 'object',
      required: ['id', 'label', 'hasOwnAsset', 'resolvedVia'],
      properties: {
        id: { type: 'string', example: 'crystal_golem' },
        label: { type: 'string', description: 'Display name of the entity that wants this art', example: 'Crystal Golem' },
        hasOwnAsset: { type: 'boolean', description: 'Whether a file exists under this exact id' },
        resolvedVia: { type: 'string', description: "What the player actually sees: 'own', 'placeholder', 'external' (the entity carries its own artwork URL), or 'fallback:{kind}'", example: 'fallback:zone' },
      },
    },
    AssetKindCoverage: {
      type: 'object',
      required: ['kind', 'label', 'description', 'dir', 'mount', 'idFormat', 'required', 'present', 'missing', 'coveredByFallback', 'overrides', 'orphans'],
      properties: {
        kind: { type: 'string', example: 'monster' },
        label: { type: 'string', example: 'Monster' },
        description: { type: 'string' },
        dir: { type: 'string', example: 'data/monster-artwork' },
        mount: { type: 'string', example: '/monster-artwork' },
        idFormat: { type: 'string' },
        required: { type: 'number', description: 'How many ids of this kind are expected to have art' },
        present: { type: 'number', description: 'Required ids that have art of their own' },
        missing: { type: 'number', description: 'Required ids with no art of their own' },
        coveredByFallback: { type: 'number', description: 'Of the missing, how many still render real art through a fallback' },
        overrides: { type: 'number', description: 'Optional per-entity override files present (per-room art and the like)' },
        orphans: { type: 'array', items: { type: 'string' }, description: 'Files matching no required id and no recognized override shape' },
        entries: {
          type: 'array',
          items: { $ref: '#/components/schemas/AssetCoverageEntry' },
          description: 'Per-id detail. Omitted unless includeEntries=true — some kinds have thousands.',
        },
      },
    },
    AssetCoverageReport: {
      type: 'object',
      required: ['generatedAt', 'summary', 'kinds'],
      properties: {
        generatedAt: { type: 'string', description: 'ISO timestamp' },
        summary: {
          type: 'object',
          description: 'Totals across every kind in the report.',
          required: ['kinds', 'required', 'present', 'missing', 'coveredByFallback', 'overrides', 'orphans'],
          properties: {
            kinds: { type: 'number' },
            required: { type: 'number' },
            present: { type: 'number' },
            missing: { type: 'number' },
            coveredByFallback: { type: 'number' },
            overrides: { type: 'number' },
            orphans: { type: 'number', description: 'Orphan count, where each kind reports the filenames' },
          },
        },
        kinds: { type: 'array', items: { $ref: '#/components/schemas/AssetKindCoverage' } },
      },
    },
  },
};

const worldAction = (summary: string, extra: Record<string, object> = {}) => ({
  post: {
    tags: ['Worlds'], summary,
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, ...extra } } } } },
    responses: { 200: { description: 'Done' }, 409: { description: 'Not possible now, with the reason' } },
  },
});

const STAFF_AUDIENCE_SCHEMA = {
  type: 'object',
  required: ['kind'],
  description: 'everyone, players (with usernames), or filter (at least one filter; a player must match all of them)',
  properties: {
    kind: { type: 'string', enum: ['everyone', 'players', 'filter'] },
    usernames: { type: 'array', items: { type: 'string' } },
    classNames: { type: 'array', items: { type: 'string' } },
    minLevel: { type: 'integer' },
    maxLevel: { type: 'integer' },
    activeDays: { type: 'integer' },
    guildId: { type: 'string' },
    zoneId: { type: 'string' },
  },
};

export const adminSwaggerSpec = {
  openapi: '3.0.0',
  info: {
    title: 'Idle Party RPG — Admin API',
    version: '0.1.0',
    description: 'Admin endpoints for content management, versioning, and player administration. Authenticate with either an admin session cookie or an API token generated in the World Manager (`Authorization: Bearer ipr_...`). Routes that manage roles or API tokens require a session and reject bearer tokens — those carry a narrower per-route `security` block.',
  },
  servers: [{ url: '/' }],
  components: sharedComponents,
  security: [{ sessionCookie: [] }, { apiToken: [] }],
  tags: [
    { name: 'Access', description: 'Admin roles and API tokens. Roles come from ADMIN_EMAILS (always super admin) or a super admin\'s grant; API tokens are per-user bearer credentials for this API and the MCP server.' },
    { name: 'Overview', description: 'Server stats and content' },
    { name: 'Items', description: 'Item definition CRUD' },
    { name: 'Monsters', description: 'Monster definition CRUD' },
    { name: 'World events', description: 'World event definition CRUD' },
    { name: 'Timed bosses', description: 'Bosses that rise in a room at set times' },
    { name: 'Map scenery', description: 'How each map is drawn: one entry per map, keyed by map ID' },
    { name: 'Cutscenes', description: 'Cutscene definition CRUD' },
    { name: 'Lore', description: 'Lore page CRUD' },
    { name: 'Game rules', description: 'World-wide numbers in one object, one section per feature' },
    { name: 'Sets', description: 'Item sets, their bonuses and looks' },
    { name: 'Cosmetics', description: 'Dyes, companions, titles and badges players wear' },
    { name: 'Factions', description: 'Groups players gain and lose standing with' },
    { name: 'Home plans', description: 'Floors for player homes and guild halls' },
    { name: 'Seasons', description: 'Ladders that start afresh and give titles and badges' },
    { name: 'Arenas', description: 'Where teams of players fight each other' },
    { name: 'Emotes', description: 'Emotes and victory poses' },
    { name: 'Themes', description: 'Interface themes: six colours and three choices each, and the ones players send in' },
    { name: 'Dungeons', description: 'Dungeon definition CRUD' },
    { name: 'Zones', description: 'Zone definition CRUD' },
    { name: 'Skills', description: 'Skill definition CRUD and per-class slot schedules' },
    { name: 'World', description: 'World map tile CRUD' },
    { name: 'Assets', description: 'Game imagery — kind registry, coverage audit, and upload/delete. PNG, or WebP for the kind `map-sheet`. Assets are live and unversioned: they are not part of ContentSnapshot, so uploads bypass the draft/publish/deploy flow and take effect immediately.' },
    { name: 'Versions', description: 'Content versioning' },
    { name: 'Players', description: 'Player management' },
    { name: 'Worlds', description: 'Visits to and from linked worlds.' },
    { name: 'Staff tools', description: 'Gifts, broadcasts and the player inspector. Browser session only: API tokens get 403. Gifts also need a super admin.' },
  ],
  paths: {
    // ── Overview ──
    '/api/admin/overview': {
      get: {
        tags: ['Overview'],
        summary: 'Server overview stats',
        responses: {
          200: {
            description: 'Server stats',
            content: { 'application/json': { schema: {
              type: 'object',
              properties: {
                onlinePlayers: { type: 'number' },
                totalSessions: { type: 'number' },
                totalConnections: { type: 'number' },
                totalAccounts: { type: 'number' },
                uptime: { type: 'number' },
                openReports: { type: 'number' },
                sharedDevicesToReview: { type: 'number' },
                themesWaiting: { type: 'number' },
                places: { type: 'object', description: 'WorldPlacesCount in shared/src/systems/WorldPlacesTypes.ts' },
              },
            } } },
          },
        },
      },
    },
    '/api/admin/live': {
      get: {
        tags: ['Overview'],
        summary: 'What the game is doing right now',
        description: 'Fights, what each party is doing, characters by zone, the fullest rooms, memory and the longest delay. Names no player.',
        responses: {
          200: { description: 'LiveOverview in shared/src/systems/LiveOverviewTypes.ts', content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
    },
    '/api/admin/world-places': {
      get: {
        tags: ['Players'],
        summary: 'How full the world is, and its limit',
        description: 'A place is held by a character that isn\'t suspended and is online now or was in the game in the last `settings.activeDays` days. Once `full`, new players need an invite.',
        responses: {
          200: { description: 'WorldPlacesReport in shared/src/systems/WorldPlacesTypes.ts', content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
      put: {
        tags: ['Players'],
        summary: 'Change the limit (super admins)',
        description: 'Applies at once. Nobody who has a character is ever kept out. A field left out keeps its value.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: {
          playerCap: { type: 'integer', minimum: 1, maximum: 100_000, nullable: true, description: 'Null is no limit' },
          activeDays: { type: 'integer', minimum: 1, maximum: 365 },
        } } } } },
        responses: {
          200: { description: 'Saved; the report again' },
          400: { description: 'Out of range' },
          403: { description: 'Not a super admin' },
        },
      },
    },
    '/api/admin/shared-devices': {
      get: {
        tags: ['Players'],
        summary: 'Accounts linked by a shared device, with what staff decided',
        responses: {
          200: { description: '{ groups: SharedDeviceGroup[] } (shared/src/systems/SharedDeviceTypes.ts)', content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
      put: {
        tags: ['Players'],
        summary: 'File one group for staff',
        description: 'Only a label and a note: no account is changed. A null status forgets the decision.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['emails', 'status'], properties: {
          emails: { type: 'array', items: { type: 'string' }, description: 'Every account in the group' },
          status: { type: 'string', enum: ['watching', 'allowed'], nullable: true },
          note: { type: 'string', maxLength: 500 },
        } } } } },
        responses: {
          200: { description: 'Saved; every group' },
          400: { description: 'Bad input' },
          409: { description: 'The group has changed' },
        },
      },
    },
    '/api/admin/analytics': {
      get: {
        tags: ['Overview'],
        summary: 'Player analytics report',
        description: 'Visitors, the new-player funnel, new players who came by a friend\'s invite beside the others, screens, actions, return rates and where new people stop. Days are UTC. See docs/architecture/analytics.md.',
        parameters: [
          { name: 'days', in: 'query', schema: { type: 'integer', enum: [7, 30, 90], default: 30 } },
          { name: 'staff', in: 'query', description: '1 counts admin accounts too.', schema: { type: 'string', enum: ['1'] } },
          { name: 'class', in: 'query', description: 'Narrows the return rates, comparisons and breaks to one class, as do the parameters below.', schema: { type: 'string' } },
          { name: 'device', in: 'query', schema: { type: 'string', enum: ['phone', 'tablet', 'desktop'] } },
          { name: 'source', in: 'query', schema: { type: 'string' } },
          { name: 'levels', in: 'query', description: 'A level band as the report labels it, such as 5-9.', schema: { type: 'string' } },
          { name: 'partied', in: 'query', schema: { type: 'string', enum: ['yes', 'no'] } },
          { name: 'guild', in: 'query', schema: { type: 'string', enum: ['yes', 'no'] } },
          { name: 'invited', in: 'query', description: 'Whether they signed up through another player\'s invite link.', schema: { type: 'string', enum: ['yes', 'no'] } },
        ],
        responses: {
          200: { description: 'The report (AnalyticsReport in shared/src/systems/AnalyticsTypes.ts)', content: { 'application/json': { schema: { type: 'object' } } } },
          400: { description: 'Unsupported range or filter' },
        },
      },
    },
    '/api/admin/analytics/outcomes': {
      get: {
        tags: ['Overview'],
        summary: 'Game totals report',
        description: 'XP per hour by class, fights won and lost by zone, encounter, dungeon floor, room and party, what became of each item, gold by reason and where it all is, what items sell for on the Market, skills equipped and how players group up. Names no player; staff and dev bots are left out. Days are UTC. See docs/architecture/analytics.md.',
        parameters: [{ name: 'days', in: 'query', schema: { type: 'integer', enum: [7, 30, 90], default: 30 } }],
        responses: {
          200: { description: 'The report (OutcomeReport in shared/src/systems/OutcomeTypes.ts)', content: { 'application/json': { schema: { type: 'object' } } } },
          400: { description: 'Unsupported range' },
        },
      },
    },
    '/api/admin/analytics/tutorial-quest': {
      put: {
        tags: ['Overview'],
        summary: 'Choose the quest that finishes the tutorial',
        description: 'Turning it in becomes a step in the player analytics report. Null follows the live quest marked endsTutorial, and leaves the step out when none is marked.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { questId: { type: 'string', nullable: true } } } } } },
        responses: {
          200: { description: 'Saved' },
          404: { description: 'No such quest in the live game' },
        },
      },
    },
    // ── Access ──
    '/api/admin/me': {
      get: {
        tags: ['Access'],
        summary: 'The calling admin\'s identity and role',
        description: 'Used by the World Manager to decide which super-admin-only controls to render.',
        responses: {
          200: {
            description: 'The caller',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AdminMe' } } },
          },
        },
      },
    },
    '/api/admin/accounts/{email}/theme-author': {
      put: {
        tags: ['Themes'],
        summary: 'Let a player send themes in, or stop it',
        description: 'Stopping it keeps the themes that are already waiting.',
        parameters: [{ name: 'email', in: 'path', required: true, schema: { type: 'string' }, description: 'URL-encoded account email' }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['allowed'], properties: { allowed: { type: 'boolean' } } } } } },
        responses: { 200: { description: 'Saved' }, 400: { description: 'allowed is not true or false' }, 404: { description: 'No such account' } },
      },
    },
    '/api/admin/accounts/{email}/role': {
      put: {
        tags: ['Access'],
        summary: 'Grant or clear an account\'s admin role',
        description: 'Super admins only, and session-only — an API token cannot escalate its owner\'s privileges. Accounts listed in ADMIN_EMAILS are super admins by configuration and are rejected here, as is changing your own role.',
        security: [{ sessionCookie: [] }],
        parameters: [
          { name: 'email', in: 'path', required: true, schema: { type: 'string' }, description: 'URL-encoded account email' },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['role'],
            properties: { role: { type: 'string', nullable: true, enum: ['admin', 'superadmin', null], description: 'null removes admin access' } },
          } } },
        },
        responses: {
          200: { description: 'Role updated' },
          400: { description: 'Invalid role, an ADMIN_EMAILS account, or your own account' },
          403: { description: 'Not a super admin, or authenticated with an API token' },
          404: { description: 'No such account' },
        },
      },
    },
    '/api/admin/api-tokens': {
      get: {
        tags: ['Access'],
        summary: 'Your own API tokens',
        description: 'Scoped to the caller — there is no way to list anyone else\'s tokens. Secrets are never returned.',
        security: [{ sessionCookie: [] }],
        responses: {
          200: {
            description: 'Your tokens',
            content: { 'application/json': { schema: {
              type: 'object',
              properties: { tokens: { type: 'array', items: { $ref: '#/components/schemas/ApiToken' } } },
            } } },
          },
          403: { description: 'Authenticated with an API token rather than a session' },
        },
      },
      post: {
        tags: ['Access'],
        summary: 'Generate an API token for yourself',
        description: 'The plaintext secret is returned exactly once, in this response, and is stored only as a sha256 hash afterwards.',
        security: [{ sessionCookie: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['label'],
            properties: {
              label: { type: 'string', example: 'laptop MCP', description: 'Truncated to 60 characters' },
              expiresAt: { type: 'string', nullable: true, example: '2026-12-01', description: 'YYYY-MM-DD (through the end of that day) or a full ISO timestamp. Omit or null for a token that never expires.' },
              scope: { type: 'string', enum: ['content-read'], nullable: true, description: 'content-read: only list and download published versions. Omit for a full token.' },
            },
          } } },
        },
        responses: {
          200: {
            description: 'Token created — copy the secret now',
            content: { 'application/json': { schema: {
              type: 'object',
              properties: {
                token: { type: 'string', description: 'The plaintext secret. Shown once and unrecoverable.', example: 'ipr_1a2b3c...' },
                created: { $ref: '#/components/schemas/ApiToken' },
                tokens: { type: 'array', items: { $ref: '#/components/schemas/ApiToken' } },
              },
            } } },
          },
          400: { description: 'Missing label, or an invalid/past expiry' },
          403: { description: 'Authenticated with an API token rather than a session' },
        },
      },
    },
    '/api/admin/api-tokens/{id}': {
      delete: {
        tags: ['Access'],
        summary: 'Revoke one of your own API tokens',
        description: 'Deletes the token outright; anything using it stops working immediately. Scoped to the caller, so another admin\'s token id resolves as not found.',
        security: [{ sessionCookie: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Revoked, returns your remaining tokens' },
          403: { description: 'Authenticated with an API token rather than a session' },
          404: { description: 'No such token owned by you' },
        },
      },
    },
    '/api/admin/oauth-grants': {
      get: {
        tags: ['Access'],
        summary: 'MCP clients you connected with OAuth',
        description: 'Scoped to the caller. Each entry is one approval on the OAuth consent page; `expiresAt` is when it lapses unless the client refreshes it first.',
        security: [{ sessionCookie: [] }],
        responses: {
          200: { description: 'Your connected apps: `{ grants: [{ id, clientName, createdAt, lastUsedAt, expiresAt }] }`' },
          403: { description: 'Authenticated with a token rather than a session' },
        },
      },
    },
    '/api/admin/oauth-grants/{id}': {
      delete: {
        tags: ['Access'],
        summary: 'Disconnect an OAuth-connected MCP client',
        description: 'Revokes its access and refresh tokens at once. Scoped to the caller.',
        security: [{ sessionCookie: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Disconnected, returns your remaining connections' },
          403: { description: 'Authenticated with a token rather than a session' },
          404: { description: 'No such connection owned by you' },
        },
      },
    },
    '/api/admin/accounts': {
      get: {
        tags: ['Overview'],
        summary: 'All accounts with online status',
        description: 'Each account carries its granted `role` (null for non-admins) and `roleLocked` (true when the role comes from ADMIN_EMAILS). `invitedBy` is the player whose invite link they came by, or null.',
        responses: { 200: { description: 'Account list' } },
      },
    },
    '/api/admin/content': {
      get: {
        tags: ['Overview'],
        summary: 'Full unfiltered game content',
        responses: { 200: { description: 'All monsters, items, zones, and world data' } },
      },
    },

    // ── Items ──
    '/api/admin/items': {
      get: {
        tags: ['Items'],
        summary: 'List all items',
        responses: {
          200: { description: 'All item definitions keyed by ID' },
        },
      },
    },
    '/api/admin/items/bulk': {
      post: {
        tags: ['Items'],
        summary: 'Bulk import items',
        description: 'Adds or updates each item in the array. Existing items with matching IDs are overwritten.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Target a draft version instead of live' },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'array',
            items: { $ref: '#/components/schemas/ItemDefinition' },
          } } },
        },
        responses: {
          200: { description: 'Items imported, returns count and all items' },
          400: { description: 'Body must be a non-empty array, or validation errors' },
        },
      },
    },
    '/api/admin/items/{id}': {
      put: {
        tags: ['Items'],
        summary: 'Add or update an item',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Target a draft version instead of live' },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemDefinition' } } },
        },
        responses: {
          200: { description: 'Item saved, returns all items' },
          400: { description: 'Missing required fields' },
        },
      },
      delete: {
        tags: ['Items'],
        summary: 'Delete an item',
        description: 'Fails if any monster references this item in its drop table.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Item deleted, returns all items' },
          400: { description: 'Item referenced by a monster or not found' },
        },
      },
    },

    // ── Monsters ──
    '/api/admin/monsters': {
      get: {
        tags: ['Monsters'],
        summary: 'List all monsters',
        responses: { 200: { description: 'All monster definitions keyed by ID' } },
      },
    },
    '/api/admin/monsters/bulk': {
      post: {
        tags: ['Monsters'],
        summary: 'Bulk import monsters',
        description: 'Adds or updates each monster in the array. Existing monsters with matching IDs are overwritten.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Target a draft version instead of live' },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'array',
            items: { $ref: '#/components/schemas/MonsterDefinition' },
          } } },
        },
        responses: {
          200: { description: 'Monsters imported, returns count and all monsters' },
          400: { description: 'Body must be a non-empty array, or validation errors' },
        },
      },
    },
    '/api/admin/monsters/{id}': {
      put: {
        tags: ['Monsters'],
        summary: 'Add or update a monster',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/MonsterDefinition' } } },
        },
        responses: {
          200: { description: 'Monster saved, returns all monsters' },
          400: { description: 'Missing required fields, or level/tier/enrage out of range' },
        },
      },
      delete: {
        tags: ['Monsters'],
        summary: 'Delete a monster',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Monster deleted, returns all monsters' },
          400: { description: 'Monster not found' },
        },
      },
    },

    // ── World events ──
    '/api/admin/world-events': {
      get: {
        tags: ['World events'],
        summary: 'List all world events',
        responses: { 200: { description: 'All world event definitions keyed by ID' } },
      },
    },
    '/api/admin/world-events/{id}': {
      put: {
        tags: ['World events'],
        summary: 'Add or update a world event',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/WorldEventDefinition' } } },
        },
        responses: {
          200: { description: 'World event saved, returns all world events' },
          400: { description: 'A field is missing or outside its limits' },
        },
      },
      delete: {
        tags: ['World events'],
        summary: 'Delete a world event',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'World event deleted, returns all world events' },
          400: { description: 'World event not found' },
        },
      },
    },

    '/api/admin/boss-schedules': {
      get: { tags: ['Timed bosses'], summary: 'List all timed bosses', responses: { 200: { description: 'All timed bosses keyed by ID' } } },
    },
    '/api/admin/boss-schedules/{id}': {
      put: {
        tags: ['Timed bosses'],
        summary: 'Add or update a timed boss',
        description: 'A later start time for a boss that is up counts as a new appearance, so everyone can be paid again.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Edit this draft. In a draft the room, encounter and items are checked when it is validated or published.' },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/BossSchedule' } } } },
        responses: { 200: { description: 'Timed boss saved, returns all timed bosses' }, 400: { description: 'The problems found' } },
      },
      delete: {
        tags: ['Timed bosses'],
        summary: 'Delete a timed boss',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Timed boss deleted, returns all timed bosses' }, 400: { description: 'Timed boss not found' } },
      },
    },

    '/api/admin/map-scenery': {
      get: {
        tags: ['Map scenery'],
        summary: 'List the scenery of all maps',
        responses: { 200: { description: 'All map scenery keyed by map ID' } },
      },
    },
    '/api/admin/map-scenery/{id}': {
      put: {
        tags: ['Map scenery'],
        summary: 'Set a map\'s scenery',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Map ID' },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/MapSceneryDefinition' } } },
        },
        responses: {
          200: { description: 'Scenery saved, returns the scenery of all maps' },
          400: { description: 'Unknown map, or a field is missing, unknown or outside its limits' },
        },
      },
      delete: {
        tags: ['Map scenery'],
        summary: 'Remove a map\'s scenery',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Map ID' },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Scenery removed, returns the scenery of all maps' },
          400: { description: 'The map has no scenery' },
        },
      },
    },

    // ── Game rules ──
    '/api/admin/game-rules': {
      get: {
        tags: ['Game rules'],
        summary: 'The live world-wide numbers, one section per feature',
        responses: { 200: { description: '{ gameRules }, with null for a section that is off' } },
      },
      put: {
        tags: ['Game rules'],
        summary: 'Change sections of the game rules',
        description: 'Only the sections sent change, and in them only the fields sent. null turns a section off; turning one on needs all its fields. A section saved by a newer version of the game, which this one does not know, can only be cleared with null.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            properties: {
              mentoring: { type: 'object', nullable: true, description: 'Extra XP while a mentor and a new player fight together.', properties: ruleProperties(MENTORING_RULE_INFO) },
              economy: { type: 'object', nullable: true, description: 'What selling pays, and the numbers of the player Market. Each shop has its own percents, on the shop.', properties: ruleProperties(ECONOMY_RULE_INFO) },
              guildLevels: { type: 'object', nullable: true, description: 'Guild XP from kills and dungeon clears, the levels it makes and the perks they buy.', properties: guildLevelsProperties },
              soloHelp: { type: 'object', nullable: true, description: 'How much of the level gap a lone fighter of each class is spared against monsters above their level, in rooms. At least one class must be above 0.', properties: ruleProperties(SOLO_HELP_RULE_INFO) },
            },
            example: { mentoring: { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 } },
          } } },
        },
        responses: {
          200: { description: 'Saved, returns { gameRules }' },
          400: { description: 'Unknown section or field, or a value out of bounds' },
        },
      },
    },

    // ── Sets ──
    '/api/admin/sets': {
      get: { tags: ['Sets'], summary: 'List all sets', responses: { 200: { description: 'All set definitions keyed by ID' } } },
    },
    '/api/admin/sets/{id}': {
      put: {
        tags: ['Sets'],
        summary: 'Add or update a set',
        description: 'Replaces the whole set, so a tier sent without its look loses it.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SetDefinition' } } } },
        responses: { 200: { description: 'Set saved, returns all sets' }, 400: { description: 'The problems found, such as an item that is already in another set for the same class' } },
      },
      delete: {
        tags: ['Sets'],
        summary: 'Delete a set',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Set deleted, returns all sets' }, 400: { description: 'Set not found' } },
      },
    },

    // ── Emotes ──
    '/api/admin/emotes': {
      get: { tags: ['Emotes'], summary: 'List all emotes and victory poses', responses: { 200: { description: 'All emotes keyed by ID' } } },
    },
    '/api/admin/emotes/{id}': {
      put: {
        tags: ['Emotes'],
        summary: 'Add or update an emote or victory pose',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EmoteDefinition' } } } },
        responses: { 200: { description: 'Emote saved, returns all emotes' }, 400: { description: 'The problems found, too many emotes, or a class that already has a pose of its own' } },
      },
      delete: {
        tags: ['Emotes'],
        summary: 'Delete an emote or victory pose',
        description: 'Players who picked it as their pose keep it in their save and do their class\'s own meanwhile.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Emote deleted, returns all emotes' }, 400: { description: 'Emote not found' } },
      },
    },
    // ── Cosmetics ──
    '/api/admin/cosmetics': {
      get: { tags: ['Cosmetics'], summary: 'List all cosmetics', responses: { 200: { description: 'All cosmetics keyed by ID' } } },
    },
    '/api/admin/cosmetics/{id}': {
      put: {
        tags: ['Cosmetics'],
        summary: 'Add or update a cosmetic',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CosmeticDefinition' } } } },
        responses: { 200: { description: 'Cosmetic saved, returns all cosmetics' }, 400: { description: 'The problems found, or the shop that sells it when its new kind can\'t be sold' } },
      },
      delete: {
        tags: ['Cosmetics'],
        summary: 'Delete a cosmetic',
        description: 'Players who own it keep it in their save, unseen, and have it again if the id comes back.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Cosmetic deleted, returns all cosmetics' }, 400: { description: 'Cosmetic not found, or a shop sells it, or a season or an arena tournament gives it or is still running with it as a prize' } },
      },
    },
    // ── Factions ──
    '/api/admin/factions': {
      get: { tags: ['Factions'], summary: 'List all factions', responses: { 200: { description: 'All factions keyed by ID' } } },
    },
    '/api/admin/factions/{id}': {
      put: {
        tags: ['Factions'],
        summary: 'Add or update a faction',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Edit this draft. In a draft the rivals, titles and gates are checked when it is validated or published.' },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/FactionDefinition' } } } },
        responses: { 200: { description: 'Faction saved, returns all factions' }, 400: { description: 'The problems found, or a quest or shop that asks for a tier it no longer has' } },
      },
      delete: {
        tags: ['Factions'],
        summary: 'Delete a faction',
        description: 'Players keep their standing with it in their save, unseen, and have it again if the id comes back.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Faction deleted, returns all factions' }, 400: { description: 'Faction not found, or a monster, quest, shop or other faction names it' } },
      },
    },
    // ── Home plans ──
    '/api/admin/home-plans': {
      get: { tags: ['Home plans'], summary: 'List all home plans', responses: { 200: { description: 'All home plans keyed by ID' } } },
    },
    '/api/admin/home-plans/{id}': {
      put: {
        tags: ['Home plans'],
        summary: 'Add or update a home plan',
        description: 'Furniture that no longer fits goes back to the owner\'s stored pieces.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/HomePlanDefinition' } } } },
        responses: { 200: { description: 'Home plan saved, returns all home plans' }, 400: { description: 'The problems found' } },
      },
      delete: {
        tags: ['Home plans'],
        summary: 'Delete a home plan',
        description: 'Players who live in one keep their furniture as stored pieces, and can move elsewhere.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Home plan deleted, returns all home plans' }, 400: { description: 'Home plan not found, or a room offers it' } },
      },
    },
    // ── Seasons ──
    '/api/admin/seasons': {
      get: { tags: ['Seasons'], summary: 'List all seasons', responses: { 200: { description: 'All seasons keyed by ID' } } },
    },
    '/api/admin/seasons/{id}': {
      put: {
        tags: ['Seasons'],
        summary: 'Add or update a season',
        description: 'A season under way takes new texts and prizes at once, and keeps its dates, ladders and what they count.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Edit this draft. In a draft the prizes and other seasons are checked when it is validated or published.' },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SeasonDefinition' } } } },
        responses: { 200: { description: 'Season saved, returns all seasons' }, 400: { description: 'The problems found' } },
      },
      delete: {
        tags: ['Seasons'],
        summary: 'Delete a season',
        description: 'One under way still runs to its end and gives its prizes.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Season deleted, returns all seasons' }, 400: { description: 'Season not found' } },
      },
    },
    '/api/admin/season-status': {
      get: { tags: ['Seasons'], summary: 'The season under way on this server with its standings, the next one and the last few', responses: { 200: { description: 'The status' } } },
    },
    '/api/admin/season-status/end': {
      post: {
        tags: ['Seasons'], security: [{ sessionCookie: [] }],
        summary: 'End the season under way now, for super admins. That run never starts again',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['occurrence', 'award'],
            properties: { occurrence: { type: 'string', description: 'From the status' }, award: { type: 'boolean', description: 'Whether to give the prizes' } },
          } } },
        },
        responses: { 200: { description: 'The status now' }, 400: { description: 'A field is missing' }, 409: { description: 'That season is already over, or an arena round of it is being fought' } },
      },
    },
    // ── Arenas ──
    '/api/admin/arenas': {
      get: { tags: ['Arenas'], summary: 'List all arenas', responses: { 200: { description: 'All arenas keyed by ID' } } },
    },
    '/api/admin/arenas/{id}': {
      put: {
        tags: ['Arenas'],
        summary: 'Add or update an arena',
        description: 'Teams and ratings stay. A tournament that teams have entered goes on as it was.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Edit this draft. In a draft the prizes are checked when it is validated or published.' },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ArenaDefinition' } } } },
        responses: { 200: { description: 'Arena saved, returns all arenas' }, 400: { description: 'The problems found' } },
      },
      delete: {
        tags: ['Arenas'],
        summary: 'Delete an arena',
        description: 'Players no longer see it. Its teams and ratings come back with an arena of the same id.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Arena deleted, returns all arenas' }, 400: { description: 'Arena not found, or a season has a ladder of it' } },
      },
    },
    '/api/admin/arena-status': {
      get: { tags: ['Arenas'], summary: 'For each arena on this server, its teams in numbers, the next round and its tournaments', responses: { 200: { description: 'The status' } } },
    },
    // ── Themes ──
    '/api/admin/themes': {
      get: { tags: ['Themes'], summary: 'List all themes', responses: { 200: { description: 'All theme definitions keyed by ID' } } },
    },
    '/api/admin/themes/{id}': {
      put: {
        tags: ['Themes'],
        summary: 'Add or update a theme',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ThemeDefinition' } } } },
        responses: { 200: { description: 'Theme saved, returns all themes' }, 400: { description: 'The problems found, as one error and as a list' } },
      },
      delete: {
        tags: ['Themes'],
        summary: 'Delete a theme',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: { description: 'Theme deleted, returns all themes' }, 400: { description: 'Theme not found' } },
      },
    },
    '/api/admin/theme-submissions': {
      get: { tags: ['Themes'], summary: 'List themes sent in by players', description: 'Answered ones are deleted after 90 days.', responses: { 200: { description: 'submissions: every submission, newest first' } } },
    },
    '/api/admin/theme-submissions/{id}/accept': {
      post: {
        tags: ['Themes'],
        summary: 'Add a waiting theme to a draft, or an accepted one to another draft',
        description: 'Never live: the theme reaches players when that draft is published and deployed. Its id is made by the server, and its credit is the author\'s name only if they asked for that. The author is told the first time only.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['versionId'], properties: { versionId: { type: 'string', description: 'A draft' } } } } } },
        responses: { 200: { description: 'themeId: the theme it became' }, 400: { description: 'No draft given, the version is published, or the theme no longer passes the checks' }, 404: { description: 'No such version' }, 409: { description: 'Declined, withdrawn or gone, or accepted before and already in that draft' } },
      },
    },
    '/api/admin/theme-submissions/{id}/decline': {
      post: {
        tags: ['Themes'],
        summary: 'Decline a waiting theme',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', maxLength: MAX_THEME_DECLINE_REASON, description: 'Sent to the author' } } } } } },
        responses: { 200: { description: 'Declined' }, 400: { description: 'No reason given, or it is too long' }, 409: { description: 'Already answered, or gone' } },
      },
    },
    '/api/admin/theme-submissions/{id}': {
      delete: {
        tags: ['Themes'],
        summary: 'Delete a submission now, for example when its author asks for their data to be deleted',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted. The author is not told.' }, 404: { description: 'No such submission' } },
      },
    },

    // ── Cutscenes ──
    '/api/admin/cutscenes': {
      get: {
        tags: ['Cutscenes'],
        summary: 'List all cutscenes',
        responses: { 200: { description: 'All cutscene definitions keyed by ID' } },
      },
    },
    '/api/admin/cutscenes/{id}': {
      put: {
        tags: ['Cutscenes'],
        summary: 'Add or update a cutscene',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CutsceneDefinition' } } },
        },
        responses: {
          200: { description: 'Cutscene saved, returns all cutscenes' },
          400: { description: 'The problems found, as one error and as a list' },
        },
      },
      delete: {
        tags: ['Cutscenes'],
        summary: 'Delete a cutscene',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Cutscene deleted, returns all cutscenes' },
          400: { description: 'Cutscene not found' },
        },
      },
    },

    // ── Lore ──
    '/api/admin/lore': {
      get: {
        tags: ['Lore'],
        summary: 'List all lore pages',
        responses: { 200: { description: 'All lore pages keyed by ID' } },
      },
    },
    '/api/admin/lore/{id}': {
      put: {
        tags: ['Lore'],
        summary: 'Add or update a lore page',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoreDefinition' } } },
        },
        responses: {
          200: { description: 'Page saved, returns all lore pages' },
          400: { description: 'The problems found, as one error and as a list' },
        },
      },
      delete: {
        tags: ['Lore'],
        summary: 'Delete a lore page',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Page deleted, returns all lore pages' },
          400: { description: 'Lore page not found' },
        },
      },
    },

    // ── Dungeons ──
    '/api/admin/dungeons': {
      get: {
        tags: ['Dungeons'],
        summary: 'List all dungeons',
        responses: { 200: { description: 'All dungeon definitions keyed by ID' } },
      },
    },
    '/api/admin/dungeons/{id}': {
      put: {
        tags: ['Dungeons'],
        summary: 'Add or update a dungeon',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DungeonDefinition' } } },
        },
        responses: {
          200: { description: 'Dungeon saved, returns all dungeons' },
          400: { description: 'Missing required fields or a malformed floor' },
        },
      },
      delete: {
        tags: ['Dungeons'],
        summary: 'Delete a dungeon',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Dungeon deleted, returns all dungeons' },
          400: { description: 'Dungeon not found' },
        },
      },
    },

    // ── Zones ──
    '/api/admin/zones': {
      get: {
        tags: ['Zones'],
        summary: 'List all zones',
        responses: { 200: { description: 'All zone definitions keyed by ID' } },
      },
    },
    '/api/admin/zones/{id}': {
      put: {
        tags: ['Zones'],
        summary: 'Add or update a zone',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ZoneDefinition' } } },
        },
        responses: {
          200: { description: 'Zone saved, returns all zones' },
          400: { description: 'Missing required fields or zone referenced by tiles' },
        },
      },
      delete: {
        tags: ['Zones'],
        summary: 'Delete a zone',
        description: 'Fails if any world tile references this zone.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Zone deleted, returns all zones' },
          400: { description: 'Zone referenced by a tile or not found' },
        },
      },
    },

    // ── Skills ──
    '/api/admin/skills': {
      get: {
        tags: ['Skills'],
        summary: 'List all skills',
        responses: { 200: { description: 'All skill definitions keyed by ID' } },
      },
    },
    '/api/admin/skills/seed': {
      post: {
        tags: ['Skills'],
        summary: 'Restore default skills and slot schedules',
        description: 'Overwrites seed-id skills with their defaults and resets every class slot schedule. Custom (non-seed) skills are kept.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Target a draft version instead of live' },
        ],
        responses: { 200: { description: 'Seed skills restored, returns all skills and slot schedules' } },
      },
    },
    '/api/admin/skills/{id}': {
      put: {
        tags: ['Skills'],
        summary: 'Add or update a skill',
        description: 'Accepts legacy-shaped bodies (treeOrder / singular effects); the server normalizes and validates against the skill option catalog.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SkillDefinition' } } },
        },
        responses: {
          200: { description: 'Skill saved, returns all skills' },
          400: { description: 'Validation errors (joined into a single message)' },
        },
      },
      delete: {
        tags: ['Skills'],
        summary: 'Delete a skill',
        description: 'Fails while any item or set breakpoint grants this skill.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Skill deleted, returns all skills' },
          400: { description: 'Skill granted by an item/set or not found' },
        },
      },
    },
    '/api/admin/skill-slots/{className}': {
      put: {
        tags: ['Skills'],
        summary: "Replace a class's skill slot schedule",
        parameters: [
          { name: 'className', in: 'path', required: true, schema: { type: 'string', enum: ['Knight', 'Archer', 'Priest', 'Mage', 'Bard'] } },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['slots'],
            properties: { slots: { type: 'array', items: { $ref: '#/components/schemas/SkillSlot' } } },
          } } },
        },
        responses: {
          200: { description: 'Schedule saved, returns all slot schedules keyed by class' },
          400: { description: 'Invalid class, empty slots, bad slot type, or unlocksAtLevel out of range' },
        },
      },
    },

    // ── World ──
    '/api/admin/world/tile': {
      put: {
        tags: ['World'],
        summary: 'Add or update a world tile',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/WorldTileDefinition' } } },
        },
        responses: {
          200: { description: 'Tile saved, returns world data + relocated count' },
          400: { description: 'Missing required fields' },
        },
      },
      delete: {
        tags: ['World'],
        summary: 'Delete a world tile',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['col', 'row'],
            properties: { mapId: { type: 'string', description: "Defaults to 'overworld'." }, col: { type: 'number' }, row: { type: 'number' } },
          } } },
        },
        responses: {
          200: { description: 'Tile deleted' },
          400: { description: 'Cannot delete start tile, tile not found, or an inbound transition links to it' },
        },
      },
    },
    '/api/admin/world/edits': {
      post: {
        tags: ['World'],
        summary: 'Apply one batch of room changes to a draft, all or nothing',
        description: 'Changes only the fields named in each update; every other field of the room is kept. Refused with 409 where the draft no longer matches what the edit expected, unless force is true. The returned applied edit is what really changed, so swapping its before and after (and creates and deletes) undoes it.',
        parameters: [
          { name: 'versionId', in: 'query', required: true, schema: { type: 'string' }, description: 'A draft. Live content cannot be edited here.' },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['edit'],
            properties: {
              edit: { $ref: '#/components/schemas/WorldEdit' },
              force: { type: 'boolean', description: 'Overwrite rooms changed since; skip rooms that are gone or whose spot is taken.' },
            },
          } } },
        },
        responses: {
          200: { description: 'Applied: { world, applied, skipped }' },
          400: { description: 'Missing versionId, not a draft, malformed edit, start room deleted, inbound transition, or a zone spanning two maps' },
          404: { description: 'Version not found' },
          409: { description: 'Rooms changed since: { error, conflicts: [{ name, mapId, col, row, reason }], world }' },
        },
      },
    },
    '/api/admin/world/start-tile': {
      put: {
        tags: ['World'],
        summary: "Set a map's start tile (defaults to the default/spawn map)",
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['col', 'row'],
            properties: { mapId: { type: 'string', description: "Defaults to the world's default map." }, col: { type: 'number' }, row: { type: 'number' } },
          } } },
        },
        responses: {
          200: { description: 'Start tile updated' },
          400: { description: 'Tile not found, not traversable or, in live content, a guild hall' },
        },
      },
    },
    '/api/admin/world/guild-war': {
      get: {
        tags: ['World'],
        summary: 'Who holds each guild room, and the last day\'s results',
        description: 'What this server is doing now, whatever version is being edited. The settings and the rooms are in the world data.',
        responses: { 200: { description: 'nextAt (ms, null without a guild room), lastDay (UTC day), owners and results' } },
      },
      put: {
        tags: ['World'],
        summary: 'Change the guild war settings',
        description: 'Only the keys sent change; null puts one back to its default.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: guildWarProperties, example: { battleTime: '19:30', lockMinutes: 45 } } } },
        },
        responses: {
          200: { description: 'Settings saved, returns world data' },
          400: { description: 'Unknown setting, or a value out of bounds' },
        },
      },
    },
    '/api/admin/world/map': {
      post: {
        tags: ['World'],
        summary: 'Create, rename or place a map',
        description: 'For an existing map, startTile is ignored. worldPosition and parentMapId keep their value when left out and are cleared by null.',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['id', 'name'],
            properties: { id: { type: 'string' }, name: { type: 'string' }, startTile: { type: 'object', properties: { col: { type: 'number' }, row: { type: 'number' } } },
              worldPosition: { type: 'object', nullable: true, description: 'Cell on the players\' world view, whole numbers from 0 to 19', properties: { col: { type: 'integer' }, row: { type: 'integer' } } },
              parentMapId: { type: 'string', nullable: true, description: 'The map this one is inside, one level deep' } },
          } } },
        },
        responses: {
          200: { description: 'Map saved, returns world data' },
          400: { description: 'Missing id/name, or a place or outer map that can\'t be used' },
        },
      },
      delete: {
        tags: ['World'],
        summary: 'Delete a map (must have no rooms and no inbound transitions)',
        parameters: [
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' } },
          } } },
        },
        responses: {
          200: { description: 'Map deleted' },
          400: { description: 'Default map, non-empty map, or inbound transition exists' },
        },
      },
    },

    // ── Assets ──
    '/api/admin/assets': {
      get: {
        tags: ['Assets'],
        summary: 'Describe every asset kind',
        description: 'The shared ASSET_KIND_INFO registry — what kinds exist, where they are served from, how they are keyed, and the upload size ceiling. Clients should read kinds from here rather than hard-coding them.',
        responses: {
          200: {
            description: 'Kind registry',
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['kinds', 'maxBytes'],
              properties: {
                kinds: {
                  type: 'object',
                  description: 'Every kind, keyed by asset kind. Only these are valid on the routes below.',
                  additionalProperties: { $ref: '#/components/schemas/AssetKindInfo' },
                },
                maxBytes: { type: 'number', description: 'Maximum upload size in bytes', example: 524288 },
              },
            } } },
          },
        },
      },
    },
    '/api/admin/assets/coverage': {
      get: {
        tags: ['Assets'],
        summary: 'Audit which content is missing artwork',
        description: 'Joins every asset folder against the content expected to have art in it. Accounts for the fallback chains the client actually walks, so an id with no art of its own can still report that it renders real art via another kind.',
        parameters: [
          { name: 'kind', in: 'query', required: false, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] }, description: 'Restrict the report to one kind. Omit for all kinds.' },
          { name: 'includeEntries', in: 'query', required: false, schema: { type: 'string', enum: ['true'] }, description: "Set to 'true' to include the per-id entries array on each kind" },
          { name: 'missingOnly', in: 'query', required: false, schema: { type: 'string', enum: ['true'] }, description: "With includeEntries, set to 'true' to list only ids that have no art of their own" },
          { name: 'limit', in: 'query', required: false, schema: { type: 'number' }, description: 'Cap on entries per kind. Defaults to 500.' },
          { name: 'versionId', in: 'query', required: false, schema: { type: 'string' }, description: 'Report on this version instead of live content. Art live content uses is never an orphan.' },
        ],
        responses: {
          200: {
            description: 'Coverage report',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AssetCoverageReport' } } },
          },
          400: { description: 'Unknown kind — the message lists the valid kinds' },
          404: { description: 'Version not found' },
          500: { description: 'Failed to compute coverage' },
        },
      },
    },
    '/api/admin/assets/{kind}': {
      get: {
        tags: ['Assets'],
        summary: 'List every stored asset of one kind',
        description: 'Reads the kind\'s folder and returns full metadata per file, sorted by id. A kind with no folder yet simply returns an empty list.',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
        ],
        responses: {
          200: {
            description: 'Assets for the kind',
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['kind', 'count', 'assets'],
              properties: {
                kind: { type: 'string', example: 'monster' },
                count: { type: 'number' },
                assets: { type: 'array', items: { $ref: '#/components/schemas/AssetInfo' } },
              },
            } } },
          },
          400: { description: 'Unknown kind — the message lists the valid kinds' },
          500: { description: 'Failed to read the kind\'s folder' },
        },
      },
    },
    '/api/admin/assets/{kind}/{id}': {
      get: {
        tags: ['Assets'],
        summary: 'Metadata for one asset',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Format varies by kind — see idFormat on GET /api/admin/assets' },
        ],
        responses: {
          200: {
            description: 'Asset metadata',
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['asset'],
              properties: { asset: { $ref: '#/components/schemas/AssetInfo' } },
            } } },
          },
          400: { description: 'Unknown kind' },
          404: { description: 'No artwork stored for this id (also returned for an unreadable id)' },
          500: { description: 'Failed to stat the asset' },
        },
      },
      post: {
        tags: ['Assets'],
        summary: 'Upload or replace an image',
        description: 'Multipart upload under the field name `artwork`. The bytes must be a real PNG, or a real WebP for the kind `map-sheet` — the header is verified and the dimensions read from the file itself, never from the client-declared mime type. Kinds with shape `square` reject non-square images. Writes take effect on the live game immediately; artwork is not versioned content.',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Letters, numbers, spaces, dots, dashes, and underscores only; no `..` runs' },
          { name: 'force', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Needed to replace or delete a map-sheet that a live map uses' },
        ],
        requestBody: {
          required: true,
          content: { 'multipart/form-data': { schema: {
            type: 'object',
            required: ['artwork'],
            properties: { artwork: { type: 'string', format: 'binary', description: 'PNG (WebP for map-sheet), 512 KB max' } },
          } } },
        },
        responses: {
          200: {
            description: 'Asset written, returns its metadata',
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['success', 'asset'],
              properties: { success: { type: 'boolean', example: true }, asset: { $ref: '#/components/schemas/AssetInfo' } },
            } } },
          },
          400: { description: 'Unknown kind, no file uploaded, invalid asset id, wrong file type, non-square image for a square kind, over the 512 KB limit, or a map sheet a live map uses without `force`' },
          500: { description: 'Failed to write the file' },
        },
      },
      delete: {
        tags: ['Assets'],
        summary: 'Delete an asset',
        description: 'Idempotent — deleting art that is not there still succeeds, with `removed: false`.',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'force', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Needed to replace or delete a map-sheet that a live map uses' },
        ],
        responses: {
          200: {
            description: 'Delete completed',
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['success', 'removed'],
              properties: {
                success: { type: 'boolean', example: true },
                removed: { type: 'boolean', description: 'Whether a file was actually removed' },
              },
            } } },
          },
          400: { description: 'Unknown kind, invalid asset id, or a map sheet a live map uses without `force`' },
          500: { description: 'Failed to remove the file' },
        },
      },
    },
    '/api/admin/artwork/{kind}/{id}': {
      post: {
        tags: ['Assets'],
        deprecated: true,
        summary: 'Upload artwork (deprecated)',
        description: 'Deprecated alias kept so an older client build does not break mid-deploy. Use POST /api/admin/assets/{kind}/{id}, which returns the stored asset metadata and reports oversized uploads as a JSON 400.',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'multipart/form-data': { schema: {
            type: 'object',
            required: ['artwork'],
            properties: { artwork: { type: 'string', format: 'binary', description: 'PNG file, 512 KB max' } },
          } } },
        },
        responses: {
          200: { description: 'Artwork saved, returns { success: true } only' },
          400: { description: 'Unknown kind, no file uploaded, invalid asset id, non-PNG bytes, or non-square image for a square kind' },
          500: { description: 'Failed to save artwork' },
        },
      },
      delete: {
        tags: ['Assets'],
        deprecated: true,
        summary: 'Delete artwork (deprecated)',
        description: 'Deprecated alias. Use DELETE /api/admin/assets/{kind}/{id}, which also reports whether a file was actually removed.',
        parameters: [
          { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['item', 'monster', 'set', 'shop', 'zone', 'tile', 'tile-type', 'parchment', 'class', 'npc', 'henchman', 'logo', 'combat-bg', 'room-bg', 'cutscene', 'lore', 'cosmetic', 'class-pose', 'guild-hall', 'home-bg', 'class-icon', 'slot-icon', 'nav-icon', 'map-sheet'] } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Returns { success: true } whether or not a file existed' },
          400: { description: 'Unknown kind or invalid asset id' },
          500: { description: 'Failed to remove artwork' },
        },
      },
    },
    '/api/admin/items/{id}/artwork': {
      post: {
        tags: ['Assets'],
        deprecated: true,
        summary: 'Upload item artwork (deprecated)',
        description: "Deprecated item-specific alias, equivalent to the 'item' kind. Use POST /api/admin/assets/item/{id}.",
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'ItemDefinition.id' },
        ],
        requestBody: {
          required: true,
          content: { 'multipart/form-data': { schema: {
            type: 'object',
            required: ['artwork'],
            properties: { artwork: { type: 'string', format: 'binary', description: 'PNG file, 512 KB max, must be square' } },
          } } },
        },
        responses: {
          200: { description: 'Artwork saved, returns { success: true } only' },
          400: { description: 'No file uploaded, invalid asset id, non-PNG bytes, or non-square image' },
          500: { description: 'Failed to save artwork' },
        },
      },
      delete: {
        tags: ['Assets'],
        deprecated: true,
        summary: 'Delete item artwork (deprecated)',
        description: 'Deprecated item-specific alias. Use DELETE /api/admin/assets/item/{id}.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'ItemDefinition.id' },
        ],
        responses: {
          200: { description: 'Always returns { success: true } — a malformed id cannot name a real file either' },
        },
      },
    },

    // ── Versions ──
    '/api/admin/versions': {
      get: {
        tags: ['Versions'],
        summary: 'List all content versions',
        responses: { 200: { description: '{ versions, activeVersionId, serverName, gameVersion }. A content-read token sees only published versions.' } },
      },
      post: {
        tags: ['Versions'],
        summary: 'Create a new draft version',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string' },
              fromVersionId: { type: 'string', description: 'Clone from existing version (defaults to live)' },
            },
          } } },
        },
        responses: { 200: { description: 'Draft created' } },
      },
    },
    '/api/admin/versions/{id}': {
      put: {
        tags: ['Versions'],
        summary: 'Rename a draft version',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            properties: { name: { type: 'string' } },
          } } },
        },
        responses: { 200: { description: 'Version renamed' } },
      },
      delete: {
        tags: ['Versions'],
        summary: 'Delete a version',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Version deleted' } },
      },
    },
    '/api/admin/versions/{id}/content': {
      get: {
        tags: ['Versions'],
        summary: 'Get a version\'s full content snapshot',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Full content snapshot' } },
      },
    },
    '/api/admin/versions/{id}/publish': {
      post: {
        tags: ['Versions'],
        summary: 'Publish a draft version (freeze it)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Version published' } },
      },
    },
    '/api/admin/versions/{id}/deploy': {
      post: {
        tags: ['Versions'],
        summary: 'Deploy a published version to the live game',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Version deployed, returns relocated player count, warnings when a live cutscene, lore page, timed boss, season, arena or faction now names something that is gone, and backup ({ id, name }): the version made to keep live edits that the replaced version did not hold' } },
      },
    },

    '/api/admin/versions/{id}/diff': {
      get: {
        tags: ['Versions'],
        summary: 'What changed between a version and live content or another version',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'against', in: 'query', required: false, schema: { type: 'string', default: 'live' }, description: 'The version to compare from: "live" or a version ID' },
        ],
        responses: {
          200: { description: '{ against, sections }: per content type the added, removed and changed counts, and each entry with its changed fields. Long values are cut around the first difference.' },
          404: { description: 'Version not found' },
        },
      },
    },
    '/api/admin/versions/{id}/problems': {
      get: {
        tags: ['Versions'],
        summary: 'Content checks for a version',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: '{ labels, problems, advice }: problems ({ type, id, message, fixable }) stop a publish; advice ({ rule, type, title, ids }) never does' },
          404: { description: 'Version not found' },
        },
      },
    },
    '/api/admin/versions/{id}/bundle': {
      get: {
        tags: ['Versions'],
        summary: 'Download a version as a file another server can import',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Gzipped JSON: the content, the game update it was made for and a list of artwork', content: { 'application/gzip': { schema: { type: 'string', format: 'binary' } } } },
          404: { description: 'Version not found, or a draft asked for with a content-read token' },
          409: { description: 'An import would refuse this version; the error says what to fix' },
          429: { description: 'Too many downloads with a content-read token' },
        },
      },
    },
    '/api/admin/versions/import': {
      post: {
        tags: ['Versions'],
        summary: 'Import a downloaded version as a new draft',
        requestBody: { required: true, content: { 'application/gzip': { schema: { type: 'string', format: 'binary' } } } },
        responses: {
          200: { description: '{ draft: { id, name, problems, blocked?, warnings }, missing, different }: artwork to upload by hand' },
          400: { description: 'Not a version, or content that is refused; the error says which entry' },
          409: { description: 'Another import is running' },
          413: { description: 'Larger than 16 MB' },
        },
      },
    },
    '/api/admin/linked-server': {
      get: {
        tags: ['Versions'],
        summary: 'The server versions can be brought from, as set in .env',
        responses: { 200: { description: '{ configured, name, reachable?, gameVersion?, problem? }' } },
      },
    },
    '/api/admin/linked-server/versions': {
      get: {
        tags: ['Versions'],
        summary: 'Published versions on the linked server, newest first',
        responses: { 200: { description: '{ versions: [{ id, name, isActive, publishedAt }] }' }, 400: { description: 'It refused or could not be reached' }, 409: { description: 'No linked server' } },
      },
    },
    '/api/admin/linked-server/import': {
      get: {
        tags: ['Versions'],
        summary: 'Progress or result of the last import from the linked server',
        responses: { 200: { description: '{ import }: null when none ran since the server started' } },
      },
      post: {
        tags: ['Versions'],
        summary: 'Bring a version from the linked server as a draft, with artwork nothing live uses',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['versionId'], properties: { versionId: { type: 'string' } } } } } },
        responses: { 202: { description: 'Started; follow it with GET' }, 409: { description: 'No linked server, or another import is running' } },
      },
    },
    '/api/admin/linked-server/artwork': {
      post: {
        tags: ['Versions'],
        summary: 'Try failed pictures of the last import again, and with held also copy the ones players see at once',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['held'], properties: { held: { type: 'boolean' } } } } } },
        responses: { 202: { description: 'Started; follow it with GET /linked-server/import' }, 409: { description: 'Nothing left to copy, or an import is running' } },
      },
    },
    '/api/admin/versions/{id}/remove-broken-links': {
      post: {
        tags: ['Versions'],
        summary: 'Drop links that point at nothing from a draft, or from one entry of it',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: {
            type: 'object',
            properties: { type: { type: 'string', example: 'monsters' }, id: { type: 'string' } },
          } } },
        },
        responses: {
          200: { description: '{ success, removed }' },
          400: { description: 'Not a draft, or only one of type and id sent' },
          404: { description: 'Version not found' },
        },
      },
    },
    '/api/admin/versions/{id}/schedule': {
      post: {
        tags: ['Versions'], security: [{ sessionCookie: [] }],
        summary: 'Deploy a published version at a set time (signed-in admins only)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['runAt'],
            properties: { runAt: { type: 'string', format: 'date-time', description: 'With a time zone, in the next 90 days' } },
          } } },
        },
        responses: {
          200: { description: '{ success, deploy }' },
          400: { description: 'Not published, or a bad time' },
          403: { description: 'Called with an API token' },
          409: { description: 'Already live, or another deploy is scheduled' },
        },
      },
    },
    '/api/admin/deploy-schedule': {
      get: {
        tags: ['Versions'],
        summary: 'The scheduled deploy and the last finished ones, newest first',
        responses: { 200: { description: '{ deploys }. liveChanged: true means the live version changed since, so it will be refused.' } },
      },
    },
    '/api/admin/deploy-schedule/{id}': {
      delete: {
        tags: ['Versions'], security: [{ sessionCookie: [] }],
        summary: 'Cancel a scheduled deploy (signed-in admins only)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: '{ success, deploy }' },
          403: { description: 'Called with an API token' },
          404: { description: 'No such scheduled deploy' },
          409: { description: 'It is running or already over' },
        },
      },
    },

    // ── Players ──
    '/api/admin/master-reset': {
      post: {
        tags: ['Players'],
        summary: 'Reset all players to level 1',
        description: 'Also empties purses, bags, craft queues, trades, commissions, the Market, running elixirs, guild banks and gifts from players, and clears faction standing, arena teams and ratings, and which guild holds each room. Unopened staff gifts and suspended players\' saves are kept.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['confirmation'],
            properties: { confirmation: { type: 'string', example: 'IT ALL MUST END' } },
          } } },
        },
        responses: { 200: { description: 'All players reset' } },
      },
    },
    '/api/admin/players/{username}/class': {
      post: {
        tags: ['Players'],
        summary: 'Change a player\'s class (resets to level 1)',
        parameters: [{ name: 'username', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['className'],
            properties: { className: { type: 'string', enum: ['Knight', 'Archer', 'Priest', 'Mage', 'Bard'] } },
          } } },
        },
        responses: {
          200: { description: 'Class changed' },
          404: { description: 'Player not found' },
        },
      },
    },
    // ── Staff tools ──
    '/api/admin/staff-options': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Live guilds, zones and items for the gift and broadcast forms, and the channels this server has set up',
        responses: { 200: { description: 'guilds, zones, items and channels' } },
      },
    },
    '/api/admin/gifts': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Gifts sent by staff, newest first (super admin)',
        responses: { 200: { description: 'The gift log, without recipient names' } },
      },
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Send a previewed gift (super admin). Repeating it returns the first send',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['previewId'],
          properties: { previewId: { type: 'string' }, confirmation: { type: 'string', description: 'The phrase from the preview, when it goes to everyone' } },
        } } } },
        responses: { 200: { description: 'The gift as logged' }, 400: { description: 'Refused, with the reason' }, 409: { description: 'The preview is too old' } },
      },
    },
    '/api/admin/gifts/preview': {
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Preview a gift and who gets it (super admin). Sends nothing',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['audience', 'contents'],
          properties: {
            audience: STAFF_AUDIENCE_SCHEMA,
            contents: { type: 'object', properties: { itemId: { type: 'string' }, quantity: { type: 'integer' }, gold: { type: 'integer' }, message: { type: 'string' } } },
          },
        } } } },
        responses: { 200: { description: 'The preview, valid for 10 minutes' }, 400: { description: 'Refused, with the reason' } },
      },
    },
    '/api/admin/gifts/{id}/continue': {
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Finish a gift that stopped before it arrived (super admin). Does nothing if it had',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The gift as logged' }, 404: { description: 'Not in the log' } },
      },
    },
    '/api/admin/gift-codes': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Gift codes, newest first, with how many uses and who used them: everyone for a batch, the last 200 for a shared code (super admin)',
        responses: { 200: { description: 'The code sets' } },
      },
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Make gift codes (super admin): one shared code with a number of uses, or up to 500 that each work once',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['label', 'kind', 'contents', 'expiresAt'],
          properties: {
            label: { type: 'string', description: 'For staff only' },
            kind: { type: 'string', enum: ['shared', 'batch'] },
            code: { type: 'string', description: 'The word for a shared code. Left out, one is made up' },
            uses: { type: 'integer', description: 'For a shared code, 1 to 100,000. One use per account either way' },
            count: { type: 'integer', description: 'How many codes, for a batch' },
            contents: { type: 'object', properties: { itemId: { type: 'string' }, quantity: { type: 'integer', maximum: 99 }, gold: { type: 'integer' }, message: { type: 'string' } } },
            startsAt: { type: 'integer', description: 'Milliseconds since 1970' },
            expiresAt: { type: 'integer', description: 'Milliseconds since 1970, at most a year ahead' },
          },
        } } } },
        responses: { 200: { description: 'The new set, with its codes' }, 400: { description: 'Refused, with the reason' }, 409: { description: 'That word is in use' } },
      },
    },
    '/api/admin/gift-codes/{id}/off': {
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Turn off a set of gift codes for good (super admin). Gifts already sent stay',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The set' }, 404: { description: 'No such set' } },
      },
    },
    '/api/admin/broadcasts': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Announcements sent by staff, newest first',
        responses: { 200: { description: 'The broadcast log' } },
      },
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Send a previewed announcement. Repeating it returns the first send',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['previewId'], properties: { previewId: { type: 'string' } } } } } },
        responses: { 200: { description: 'The announcement as logged' }, 409: { description: 'The preview is too old' }, 429: { description: 'Too many in the last hour, or too much world event news in the last 24' } },
      },
    },
    '/api/admin/broadcasts/preview': {
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Preview an announcement and who gets it. Sends nothing',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['audience', 'text'],
          properties: {
            audience: STAFF_AUDIENCE_SCHEMA,
            text: { type: 'string', maxLength: 500 },
            critical: { type: 'boolean' },
            topic: { type: 'string', enum: ['general', 'world_event'], description: 'World event news goes only to players who have it on, at most 3 times in 24 hours' },
            channels: { type: 'array', items: { type: 'string', enum: ['browser_push', 'email', 'discord'] }, description: 'Refused for discord when the server has not set it up' },
          },
        } } } },
        responses: { 200: { description: 'The preview, valid for 10 minutes' }, 400: { description: 'Refused, with the reason' } },
      },
    },
    '/api/admin/views': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Who looked at which player\'s game, newest first (super admin)',
        responses: { 200: { description: 'The view log' } },
      },
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Log and open a read-only view of a player\'s game (super admin). It lasts an hour',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['username'], properties: { username: { type: 'string' } } } } } },
        responses: { 200: { description: 'The view. Its page is /?view={id}, for the same signed-in admin only' }, 404: { description: 'No such player' }, 409: { description: 'The player is suspended or has no character' } },
      },
    },
    '/api/admin/worlds': {
      get: {
        tags: ['Worlds'],
        summary: 'Linked worlds, guests here, own players away and what is wrong with the settings',
        responses: { 200: { description: 'The links with their state, guests, refused guest names, players away and damaged files' } },
      },
    },
    '/api/admin/worlds/guests/send-home': worldAction('Send a guest home with everything. With `refuse` they can\'t come back, and are sent for until they are gone: `note` in the answer says what keeps them here for now', { refuse: { type: 'boolean' } }),
    '/api/admin/worlds/guests/allow': worldAction('Let a refused guest visit again'),
    '/api/admin/worlds/away/call-back': worldAction('Ask the other world to send a player home, until they are back'),
    '/api/admin/worlds/away/end': worldAction('End the visit of a player whose world has not answered for 10 minutes. They come back with the last copy home has'),
    '/api/admin/market': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Lots on the players\' Market and its sales of the last 30 days, with names',
        parameters: [
          { name: 'search', in: 'query', schema: { type: 'string' }, description: 'Part of an item\'s, seller\'s or buyer\'s name' },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: Object.keys(MARKET_STAFF_SORTS), default: 'newest' } },
        ],
        responses: { 200: { description: `At most ${MARKET_STAFF_ROWS} lots and ${MARKET_STAFF_ROWS} sales, how many fit in all, and each item's name and full value` } },
      },
    },
    '/api/admin/market/{id}/return': {
      post: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'Take a lot off the Market and give it back to its seller, who is told',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The lot' }, 404: { description: 'It was sold or taken down already' } },
      },
    },
    '/api/admin/players/{username}/state': {
      get: {
        tags: ['Staff tools'], security: [{ sessionCookie: [] }],
        summary: 'A read-only look at one player\'s game, without chat, contacts, emails or keys',
        parameters: [{ name: 'username', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The player\'s game state' }, 404: { description: 'No saved game' } },
      },
    },
  },
};

export const gameSwaggerSpec = {
  openapi: '3.0.0',
  info: {
    title: 'Idle Party RPG — Game API',
    version: '0.1.0',
    description: 'Game endpoints for authenticated players. Auth is handled via REST (/auth/*), game state via WebSocket.',
  },
  servers: [{ url: '/' }],
  components: sharedComponents,
  security: [{ sessionCookie: [] }],
  tags: [
    { name: 'Auth', description: 'Authentication flow' },
    { name: 'Game', description: 'Game data endpoints' },
    { name: 'Health', description: 'Server health' },
  ],
  paths: {
    // ── Auth ──
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Start login flow',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['email'],
            properties: { email: { type: 'string', example: 'player@example.com' }, inviteCode: { type: 'string', description: 'The code of an invite link. Lets a new player past an invite-only gate; ignored when it no longer works and the gate is open' } },
          } } },
        },
        responses: {
          200: { description: 'Login initiated. Dev: returns token directly. Prod: emails a 6-digit code and a link, returns { mode, loginId, sent }; or { error } when the sign-in email limit is reached.' },
        },
      },
    },
    '/auth/invite': {
      post: {
        tags: ['Auth'],
        summary: 'Who an invite link is from',
        description: 'Uses nothing up. Unknown, used, expired and withdrawn codes all get the same answer.',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['code'],
            properties: { code: { type: 'string' } },
          } } },
        },
        responses: {
          200: { description: '{ valid: true, inviter, inviteOnly } or { valid: false, inviteOnly }' },
          429: { description: 'Too many lookups from this address' },
        },
      },
    },
    '/auth/verify': {
      get: {
        tags: ['Auth'],
        summary: 'Verify magic link token (dev flow only)',
        security: [],
        parameters: [
          { name: 'token', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Session created, returns username' },
          401: { description: 'Invalid or expired token' },
          404: { description: 'Production: not available' },
        },
      },
    },
    '/auth/approve': {
      post: {
        tags: ['Auth'],
        summary: 'Open the emailed sign-in link (prod flow)',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['token'],
            properties: { token: { type: 'string' } },
          } } },
        },
        responses: {
          200: { description: '{ success: true } on the browser that asked (its next poll gets the session); { needsCode: true } anywhere else' },
          401: { description: 'Invalid or expired link' },
        },
      },
    },
    '/auth/login-code': {
      post: {
        tags: ['Auth'],
        summary: 'Sign in with the emailed 6-digit code (prod flow)',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['loginId', 'code'],
            properties: { loginId: { type: 'string' }, code: { type: 'string', example: '123456' } },
          } } },
        },
        responses: {
          200: { description: '{ status: approved, email, username } with the session created on this response; { status: pending, error } for a wrong code; { status: expired } once the sign-in is gone' },
          400: { description: 'Missing fields or not 6 digits' },
          403: { description: 'Account suspended' },
        },
      },
    },
    '/auth/login-status': {
      get: {
        tags: ['Auth'],
        summary: 'Poll login approval status (prod flow)',
        security: [],
        parameters: [
          { name: 'loginId', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Returns { approved: boolean }. When approved, session is created on this response.' },
        },
      },
    },
    '/auth/session': {
      get: {
        tags: ['Auth'],
        summary: 'Check current session',
        responses: {
          200: { description: 'Returns { loggedIn, username, email, needsUsername }' },
        },
      },
    },
    '/auth/username': {
      post: {
        tags: ['Auth'],
        summary: 'Choose a username, which can\'t change afterwards',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            required: ['username'],
            properties: { username: { type: 'string', description: '3-16 chars, alphanumeric + underscores' } },
          } } },
        },
        responses: {
          200: { description: 'Username set, or the current one sent again' },
          400: { description: 'Invalid username' },
          409: { description: 'Username taken, or the account already has a different one' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Destroy session',
        responses: { 200: { description: 'Logged out' } },
      },
    },

    // ── Game ──
    '/api/world': {
      get: {
        tags: ['Game'],
        summary: 'Get world data (all tiles)',
        description: 'Returns all tiles. Client handles fog of war via state.unlocked. Harvest nodes come without their loot.',
        responses: { 200: { description: 'World data with tiles and start position' } },
      },
    },
    '/api/maps/{mapId}/scenery': {
      get: {
        tags: ['Game'],
        summary: 'Get the scenery of a map, as far as you have found it',
        description: 'At most 60 requests a minute.',
        parameters: [{ name: 'mapId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Returns { scenery }: null when the map has none' },
          404: { description: 'You have found no room on this map, or there is no such map' },
          429: { description: 'Too many requests' },
        },
      },
    },
    '/api/skills': {
      get: {
        tags: ['Game'],
        summary: 'Get skill definitions and per-class slot schedules',
        responses: { 200: { description: 'Returns { skills, slotSchedules } keyed by skill ID / class name' } },
      },
    },
    '/api/gift-codes/redeem': {
      post: {
        tags: ['Game'],
        summary: 'Redeem a gift code. The gift goes to the mailbox',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } } } } },
        responses: {
          200: { description: 'Returns { contents, itemName? }' }, 404: { description: 'No such code' },
          409: { description: 'Expired, used up, already used by this account, or no character yet' }, 429: { description: 'Too many tries' },
        },
      },
    },

    // ── Server ──
    '/api/server-info': {
      get: {
        tags: ['Health'],
        summary: 'Whether this is the live game or a test server',
        security: [],
        responses: {
          200: {
            description: 'Server role, name and game version',
            content: { 'application/json': { schema: {
              type: 'object',
              properties: {
                role: { type: 'string', enum: ['live', 'staging'] },
                name: { type: 'string', description: 'Set by the operator; empty when unset' },
                gameVersion: { type: 'string' },
                worldFull: { type: 'boolean', enum: [true], description: 'New players need an invite. Left out while there is room, and on an invite-only server' },
              },
            } } },
          },
        },
      },
    },

    // ── Health ──
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Health check',
        security: [],
        responses: {
          200: {
            description: 'Server status',
            content: { 'application/json': { schema: {
              type: 'object',
              properties: {
                status: { type: 'string', example: 'ok' },
                sessions: { type: 'number' },
                connections: { type: 'number' },
              },
            } } },
          },
        },
      },
    },
  },
};
