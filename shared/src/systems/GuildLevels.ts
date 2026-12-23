import { hasKey, isFields, isTextUpTo, isWhole, listProblems, unknownFields } from './FieldChecks.js';
import type { Fields } from './FieldChecks.js';
import { GUILD_BANK_SLOTS } from './GuildBankTypes.js';
import { MAX_GUILD_EVENTS } from './GuildEventTypes.js';
import { MONSTER_TIERS } from './MonsterTypes.js';
import type { MonsterTier } from './MonsterTypes.js';
import { hasTextDirectionControls } from './TextControls.js';

/** How guilds level up and what it gets them. See docs/architecture/social.md → Guild levels. */
export interface GuildLevelRules {
  /** By monster tier; a tier left out gives nothing. */
  killXp: Partial<Record<MonsterTier, number>>;
  clearXp: number;
  memberDailyCap: number;
  /** The first entry is level 2. */
  levels: GuildLevelStep[];
  perks: GuildPerkDefinition[];
}

export interface GuildLevelStep {
  /** In total, not since the level before. */
  xp: number;
  /** Absent → 1. */
  points?: number;
}

/** The effects that make room for more. With `hall_style` a closed list on purpose: content can't give a guild anything that counts in a fight. */
export const GUILD_PERK_EFFECTS = {
  bank_slots: { label: 'Places in the guild bank', max: 100, base: GUILD_BANK_SLOTS, most: 300 },
  event_slots: { label: 'Guild events planned at once', max: 10, base: MAX_GUILD_EVENTS, most: 30 },
} as const;
export type GuildPerkAmountKind = keyof typeof GUILD_PERK_EFFECTS;
export const HALL_STYLE_LABEL = 'A look for the guild hall';

export type GuildPerkEffect =
  | { kind: GuildPerkAmountKind; amount: number }
  /** Its name and its `guild-hall` picture are the perk's own. */
  | { kind: 'hall_style' };
export type GuildPerkEffectKind = GuildPerkEffect['kind'];
export const GUILD_PERK_AMOUNT_KINDS = Object.keys(GUILD_PERK_EFFECTS) as GuildPerkAmountKind[];
export const GUILD_PERK_EFFECT_KINDS: readonly GuildPerkEffectKind[] = [...GUILD_PERK_AMOUNT_KINDS, 'hall_style'];

export interface GuildPerkDefinition {
  id: string;
  name: string;
  description: string;
  /** One emoji. */
  icon?: string;
  /** The guild level it can be bought from. */
  level: number;
  cost: number;
  /** Ids of perks the guild needs first. */
  requires?: string[];
  effect: GuildPerkEffect;
}

export interface GuildLevelNumberInfo { label: string; description: string; min: number; max: number }

const MAX_XP = 1_000_000_000;

/** The plain numbers with their bounds, for the checks, forms and schemas. All are whole. */
export const GUILD_LEVEL_NUMBERS: Readonly<Record<'killXp' | 'clearXp' | 'memberDailyCap' | 'levelXp' | 'levelPoints' | 'perkCost', GuildLevelNumberInfo>> = {
  killXp: { label: 'XP for a kill', min: 0, max: MAX_XP, description: 'What each guild member in a won fight earns their guild for one monster of this tier.' },
  clearXp: { label: 'XP for a dungeon clear', min: 0, max: MAX_XP, description: 'What each guild member in the party earns their guild for clearing a dungeon.' },
  memberDailyCap: { label: 'Most from one member in a day', min: 1, max: MAX_XP, description: 'What one member can earn their guild in a UTC day.' },
  levelXp: { label: 'XP needed', min: 1, max: MAX_XP, description: 'The total a guild needs for the level, more than for the level before.' },
  levelPoints: { label: 'Points', min: 0, max: 20, description: 'Perk points for reaching the level.' },
  perkCost: { label: 'Cost', min: 0, max: 100, description: 'Perk points the perk costs.' },
};

export const MAX_GUILD_LEVEL_STEPS = 100;
export const MAX_GUILD_PERKS = 100;
export const MAX_GUILD_PERK_NAME = 40;
export const MAX_GUILD_PERK_DESCRIPTION = 200;
export const MAX_GUILD_PERK_ICON = 16;
export const MAX_GUILD_PERK_REQUIRES = 10;
export const GUILD_PERK_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

const RULE_FIELDS = ['killXp', 'clearXp', 'memberDailyCap', 'levels', 'perks'] as const satisfies readonly (keyof GuildLevelRules)[];
const PERK_FIELDS = ['id', 'name', 'description', 'icon', 'level', 'cost', 'requires', 'effect'] as const satisfies readonly (keyof GuildPerkDefinition)[];

export function guildLevelsProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  return [
    ...unknownFields(raw, RULE_FIELDS, 'It'),
    ...killXpProblems(raw.killXp),
    ...numberProblems(raw.clearXp, 'clearXp', 'clearXp'),
    ...numberProblems(raw.memberDailyCap, 'memberDailyCap', 'memberDailyCap'),
    ...levelProblems(raw.levels),
    ...perkProblems(raw.perks, Array.isArray(raw.levels) ? raw.levels.length + 1 : 1),
  ];
}

function numberProblems(value: unknown, number: keyof typeof GUILD_LEVEL_NUMBERS, label: string): string[] {
  const { min, max } = GUILD_LEVEL_NUMBERS[number];
  return isWhole(value, min, max) ? [] : [`${label} must be a whole number from ${min} to ${max}.`];
}

function killXpProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['killXp must be an object.'];
  return [
    ...unknownFields(raw, MONSTER_TIERS, 'killXp'),
    ...MONSTER_TIERS.filter(tier => raw[tier] !== undefined).flatMap(tier => numberProblems(raw[tier], 'killXp', `killXp.${tier}`)),
  ];
}

function levelProblems(raw: unknown): string[] {
  let before = 0;
  return listProblems(raw, 'levels', 1, MAX_GUILD_LEVEL_STEPS, (step, index) => {
    const label = `levels[${index}] (level ${index + 2})`;
    const problems = [
      ...unknownFields(step, ['xp', 'points'], label),
      ...numberProblems(step.xp, 'levelXp', `${label} xp`),
      ...(step.points === undefined ? [] : numberProblems(step.points, 'levelPoints', `${label} points`)),
    ];
    if (typeof step.xp !== 'number') return problems;
    if (problems.length === 0 && step.xp <= before) problems.push(`${label} xp must be more than the level before needs.`);
    before = step.xp;
    return problems;
  });
}

function perkProblems(raw: unknown, topLevel: number): string[] {
  const ids = new Set<unknown>();
  const problems = listProblems(raw, 'perks', 0, MAX_GUILD_PERKS, (perk, index) => {
    const known = isPerkId(perk.id);
    const label = known ? `Perk '${perk.id}'` : `perks[${index}]`;
    const found = [...unknownFields(perk, PERK_FIELDS, label), ...numberProblems(perk.cost, 'perkCost', `${label} cost`), ...effectProblems(perk.effect, label)];
    if (!known) found.push(`${label} needs an id of up to 40 letters, digits, - and _.`);
    else if (ids.has(perk.id)) found.push(`${label} is there twice.`);
    ids.add(perk.id);
    if (!isPlainText(perk.name, MAX_GUILD_PERK_NAME)) found.push(`${label} needs a name of up to ${MAX_GUILD_PERK_NAME} characters.`);
    if (!isPlainText(perk.description, MAX_GUILD_PERK_DESCRIPTION)) found.push(`${label} needs a description of up to ${MAX_GUILD_PERK_DESCRIPTION} characters.`);
    if (perk.icon !== undefined && !isPlainText(perk.icon, MAX_GUILD_PERK_ICON)) found.push(`${label} icon must be one emoji.`);
    if (!isWhole(perk.level, 1, topLevel)) found.push(`${label} level must be a whole number from 1 to ${topLevel}, the last level there is.`);
    return found;
  });
  return problems.length > 0 ? problems : requiresProblems(raw as Fields[]);
}

function isPerkId(id: unknown): id is string {
  return typeof id === 'string' && GUILD_PERK_ID_PATTERN.test(id) && !(id in Object.prototype);
}

function isPlainText(value: unknown, max: number): boolean {
  return isTextUpTo(value, max) && !/\p{Cc}/u.test(value) && !hasTextDirectionControls(value);
}

function effectProblems(raw: unknown, label: string): string[] {
  if (isFields(raw) && raw.kind === 'hall_style') return unknownFields(raw, ['kind'], `${label} effect`);
  if (!isFields(raw) || !hasKey(GUILD_PERK_EFFECTS, raw.kind)) return [`${label} effect kind must be one of: ${GUILD_PERK_EFFECT_KINDS.join(', ')}.`];
  const { max } = GUILD_PERK_EFFECTS[raw.kind as GuildPerkAmountKind];
  return [
    ...unknownFields(raw, ['kind', 'amount'], `${label} effect`),
    ...(isWhole(raw.amount, 1, max) ? [] : [`${label} effect amount must be a whole number from 1 to ${max}.`]),
  ];
}

/** For perks that are fine one by one. */
function requiresProblems(perks: readonly Fields[]): string[] {
  const needs = new Map(perks.map(perk => [perk.id, perk.requires]));
  const problems = perks.flatMap(({ id, requires }) => {
    if (requires === undefined) return [];
    if (!Array.isArray(requires) || requires.length > MAX_GUILD_PERK_REQUIRES || new Set(requires).size < requires.length) {
      return [`Perk '${id}' requires must be a list of up to ${MAX_GUILD_PERK_REQUIRES} different perks.`];
    }
    return requires.filter(other => !needs.has(other)).map(other => `Perk '${id}' requires '${String(other)}', which isn't a perk.`);
  });
  if (problems.length > 0) return problems;
  // Takes away whatever only needs perks already taken; what can't be is in a loop or behind one.
  const left = new Map(needs as Map<string, string[] | undefined>);
  for (let before = -1; before !== left.size;) {
    before = left.size;
    for (const [id, requires] of left) if (!requires?.some(other => left.has(other))) left.delete(id);
  }
  return left.size > 0 ? [`These perks can never be bought, because they require each other: ${[...left.keys()].join(', ')}.`] : [];
}

export function guildLevelAt({ levels }: Pick<GuildLevelRules, 'levels'>, xp: number): number {
  return 1 + levels.filter(step => step.xp <= xp).length;
}

export function guildPointsAt({ levels }: Pick<GuildLevelRules, 'levels'>, level: number): number {
  return levels.slice(0, Math.max(0, level - 1)).reduce((sum, step) => sum + (step.points ?? 1), 0);
}

export interface GuildPerkStanding {
  level: number;
  /** Bought perks, also those the content no longer has. */
  owned: readonly string[];
}

/** Points left to spend. Bought perks count at what they cost now, and a price rise never leaves a debt. */
export function guildPointsLeft(rules: GuildLevelRules, { level, owned }: GuildPerkStanding): number {
  const spent = rules.perks.filter(perk => owned.includes(perk.id)).reduce((sum, perk) => sum + perk.cost, 0);
  return Math.max(0, guildPointsAt(rules, level) - spent);
}

/** What stands between a guild and a perk it doesn't have, in words. Empty when it can be bought. */
export function guildPerkNeeds(rules: GuildLevelRules, standing: GuildPerkStanding, perk: GuildPerkDefinition): string[] {
  const missing = rules.perks.filter(other => perk.requires?.includes(other.id) && !standing.owned.includes(other.id));
  return [
    ...(standing.level < perk.level ? [`Needs guild level ${perk.level}`] : []),
    ...missing.map(other => `Needs ${other.name}`),
    ...(guildPointsLeft(rules, standing) < perk.cost ? [`Needs ${perk.cost} ${perk.cost === 1 ? 'point' : 'points'}`] : []),
  ];
}

/** What these perks add together of one kind. */
export function guildPerkAmount(perks: readonly GuildPerkDefinition[], kind: GuildPerkAmountKind): number {
  return perks.reduce((sum, { effect }) => (effect.kind === kind ? sum + effect.amount : sum), 0);
}

export function guildPerkEffectText(effect: GuildPerkEffect): string {
  return effect.kind === 'hall_style' ? HALL_STYLE_LABEL : `${GUILD_PERK_EFFECTS[effect.kind].label}: +${effect.amount.toLocaleString()}`;
}

export function hallStylePerks(rules: Pick<GuildLevelRules, 'perks'> | null | undefined): GuildPerkDefinition[] {
  return (rules?.perks ?? []).filter(perk => perk.effect.kind === 'hall_style');
}

export interface GuildLimits {
  bankSlots: number;
  eventSlots: number;
}

export const BASE_GUILD_LIMITS: Readonly<GuildLimits> = { bankSlots: GUILD_BANK_SLOTS, eventSlots: MAX_GUILD_EVENTS };

export function guildLimits(rules: GuildLevelRules, owned: readonly string[]): GuildLimits {
  const bought = rules.perks.filter(perk => owned.includes(perk.id));
  const total = (kind: GuildPerkAmountKind): number => {
    const { base, most } = GUILD_PERK_EFFECTS[kind];
    return Math.min(most, base + guildPerkAmount(bought, kind));
  };
  return { bankSlots: total('bank_slots'), eventSlots: total('event_slots') };
}

export interface GuildPerkView extends GuildPerkDefinition {
  owned?: true;
  /** Why it can't be bought yet, in words. Absent when it can, or is owned. */
  needs?: string[];
}

/** Naming the guild keeps an old window from acting on a guild the player joined since. */
export interface ClientRequestGuildProgressMessage {
  type: 'request_guild_progress';
  guildId: string;
}

export interface ClientBuyGuildPerkMessage {
  type: 'buy_guild_perk';
  guildId: string;
  perkId: string;
  /** The cost the leader agreed to; another one now is refused. */
  cost: number;
}

export type ClientGuildLevelMessage = ClientRequestGuildProgressMessage | ClientBuyGuildPerkMessage;

export interface ServerGuildProgressMessage {
  type: 'guild_progress';
  guildId: string;
  level: number;
  xp: number;
  /** The total this level started at. */
  from: number;
  /** The total the next level needs; null at the last level. */
  next: number | null;
  /** Left to spend. */
  points: number;
  perks: GuildPerkView[];
  /** What the reader earned the guild today, and the most they can. */
  earnedToday: number;
  memberDailyCap: number;
}
