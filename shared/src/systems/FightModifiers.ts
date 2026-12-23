import { ALL_CLASS_NAMES } from './CharacterStats.js';
import type { ClassName } from './CharacterStats.js';

/** Percent changes to what a won fight pays. World events and boosters both use them. */
export interface RewardPercents {
  xpPercent?: number;
  goldPercent?: number;
  dropPercent?: number;
}

export const REWARD_FIELDS = ['xpPercent', 'goldPercent', 'dropPercent'] as const satisfies readonly (keyof RewardPercents)[];
export type RewardField = (typeof REWARD_FIELDS)[number];

/** The most the world events running at once may add between them. */
export const MAX_EVENT_REWARD_PERCENT: Readonly<Record<RewardField, number>> = { xpPercent: 50, goldPercent: 50, dropPercent: 100 };
/** The most one player's booster may add. */
export const MAX_BOOSTER_REWARD_PERCENT: Readonly<Record<RewardField, number>> = { xpPercent: 25, goldPercent: 25, dropPercent: 25 };
/** The most mentoring may add to XP. */
export const MAX_MENTOR_XP_PERCENT = 25;
/** World events only ever make monsters stronger, so a payout boost never comes with easier fights. */
export const MAX_EVENT_MONSTER_PERCENT = 100;

export const ROOM_EFFECT_STATS = ['damagePercent', 'damageTakenPercent', 'hpPercent', 'speedPercent'] as const;
export type RoomEffectStat = (typeof ROOM_EFFECT_STATS)[number];

/** One effect's most, either way. */
export const MAX_ROOM_EFFECT_PERCENT = 15;
/** What every effect on one fighter may add up to per stat, either way. */
export const MAX_ROOM_EFFECT_TOTAL_PERCENT = 20;
/** What one class may lose to effects aimed at it, over all stats together. */
export const MAX_CLASS_PENALTY_PERCENT = 10;
/** What a room may hand the party, over all effects and stats together: stronger players and weaker monsters both count. */
export const MAX_ROOM_FAVOR_PERCENT = 30;
export const MAX_ROOM_EFFECTS = 6;
export const MAX_ROOM_EFFECT_NAME = 40;

export type RoomEffectTarget =
  | { kind: 'party' }
  | { kind: 'class'; className: ClassName }
  | { kind: 'monsters' }
  /** `groupName` is what players read for the group, such as "Undead". */
  | { kind: 'monster_ids'; monsterIds: string[]; groupName?: string };

/** Whole UTC hours. `toHour` is the first hour it is over; a window may run past midnight. */
export interface HourWindow {
  fromHour: number;
  toHour: number;
}

/** A small change to fights in a room. See docs/architecture/combat.md → Fight modifiers. */
export type RoomEffect = {
  name?: string;
  target: RoomEffectTarget;
  window?: HourWindow;
} & Partial<Record<RoomEffectStat, number>>;

/** A room's own effects, which replace its tile type's; 'none' only takes those away. */
export type RoomEffectsOverride = RoomEffect[] | 'none';

/** What world events change right now, already added up and capped. */
export interface EventModifiers extends RewardPercents {
  monsterHpPercent?: number;
  monsterDamagePercent?: number;
}

/** What the world does to fights at one moment. `key` is '' when it does nothing, so untouched worlds keep their cache keys. */
export interface FightConditions {
  key: string;
  events: EventModifiers;
  utcHour: number;
}

/** What one fight runs under. Fights and forecasts both take it, so they can't disagree. */
export interface FightModifiers {
  monsterHpPercent?: number;
  monsterDamagePercent?: number;
  /** Only the effects at work, within every cap. */
  effects?: RoomEffect[];
}

/** One fighter's multipliers, fixed for the fight. Absent when all are 1. */
export interface CombatFactors {
  damage: number;
  damageTaken: number;
  hp: number;
  speed: number;
}

export const NO_CONDITIONS: FightConditions = { key: '', events: {}, utcHour: 0 };

function clampPercent(value: unknown, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0;
}

/** Adds up what several world events change, within the caps for all of them together. */
export function combineEventModifiers(list: readonly EventModifiers[]): EventModifiers {
  const out: EventModifiers = {};
  const caps: Record<keyof EventModifiers, number> = {
    ...MAX_EVENT_REWARD_PERCENT, monsterHpPercent: MAX_EVENT_MONSTER_PERCENT, monsterDamagePercent: MAX_EVENT_MONSTER_PERCENT,
  };
  for (const field of Object.keys(caps) as (keyof EventModifiers)[]) {
    const total = Math.min(caps[field], list.reduce((sum, m) => sum + clampPercent(m[field], 0, caps[field]), 0));
    if (total > 0) out[field] = total;
  }
  return out;
}

/** A booster's percents within their caps, or undefined when it has none. */
export function boosterRewards(raw: RewardPercents | undefined): RewardPercents | undefined {
  const out: RewardPercents = {};
  for (const field of REWARD_FIELDS) {
    const percent = clampPercent(raw?.[field], 0, MAX_BOOSTER_REWARD_PERCENT[field]);
    if (percent > 0) out[field] = percent;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The multiplier on one payout: events, booster and mentoring add up, each within its own cap. */
export function rewardFactor(field: RewardField, events: RewardPercents | undefined, booster?: RewardPercents, mentorPercent = 0): number {
  const percent = clampPercent(events?.[field], 0, MAX_EVENT_REWARD_PERCENT[field])
    + clampPercent(booster?.[field], 0, MAX_BOOSTER_REWARD_PERCENT[field])
    + clampPercent(mentorPercent, 0, MAX_MENTOR_XP_PERCENT);
  return 1 + percent / 100;
}

/** A boosted payout in whole coins. The guard keeps a float error such as 11.000000000000002 from paying one more. */
export function boostedCoins(share: number, factor: number): number {
  return factor === 1 ? Math.ceil(share) : Math.ceil(share * factor - 1e-9);
}

/** Drops are rolled once for the whole party, so the best booster among its players counts. */
export function partyDropFactor(events: RewardPercents | undefined, players: readonly { rewards?: RewardPercents }[]): number {
  return Math.max(rewardFactor('dropPercent', events), ...players.map(p => rewardFactor('dropPercent', events, p.rewards)));
}

export function isWindowOpen(window: HourWindow | undefined, utcHour: number): boolean {
  if (!window) return true;
  const { fromHour, toHour } = window;
  if (fromHour === toHour) return true;
  return fromHour < toHour ? utcHour >= fromHour && utcHour < toHour : utcHour >= fromHour || utcHour < toHour;
}

/** The effects that apply in a room: its own when it has any say, else its tile type's. */
export function effectsOfRoom(
  room: { effects?: RoomEffectsOverride } | undefined,
  tileType: { effects?: RoomEffect[] } | undefined,
): readonly RoomEffect[] {
  if (room?.effects === 'none') return [];
  return (room?.effects?.length ? room.effects : tileType?.effects) ?? [];
}

function aimsAtMonsters(target: RoomEffectTarget): boolean {
  return target.kind === 'monsters' || target.kind === 'monster_ids';
}

/** Whether a change makes fights easier for the party. */
function helpsParty(target: RoomEffectTarget, stat: RoomEffectStat, percent: number): boolean {
  const goodForUnit = stat === 'damageTakenPercent' ? percent < 0 : percent > 0;
  return aimsAtMonsters(target) ? !goodForUnit : goodForUnit;
}

/** Effects trimmed to every cap that spans several of them, in authored order. */
export function boundRoomEffects(effects: readonly RoomEffect[]): RoomEffect[] {
  let favor = MAX_ROOM_FAVOR_PERCENT;
  const classPenalty = new Map<ClassName, number>();
  const out: RoomEffect[] = [];
  for (const effect of effects.slice(0, MAX_ROOM_EFFECTS)) {
    const { target } = effect;
    const kept: RoomEffect = { target };
    for (const stat of ROOM_EFFECT_STATS) {
      let size = Math.abs(clampPercent(effect[stat], -MAX_ROOM_EFFECT_PERCENT, MAX_ROOM_EFFECT_PERCENT));
      if (size === 0) continue;
      const percent = effect[stat] as number;
      if (helpsParty(target, stat, percent)) {
        size = Math.min(size, favor);
        favor -= size;
      } else if (target.kind === 'class') {
        const left = classPenalty.get(target.className) ?? MAX_CLASS_PENALTY_PERCENT;
        size = Math.min(size, left);
        classPenalty.set(target.className, left - size);
      }
      if (size > 0) kept[stat] = Math.sign(percent) * size;
    }
    if (ROOM_EFFECT_STATS.some(stat => kept[stat])) out.push(kept);
  }
  return out;
}

/** What a fight runs under, or undefined when nothing changes it. The only effects on a dungeon floor are a roguelike run's twist. */
export function fightModifiers(conditions: FightConditions, effects: readonly RoomEffect[] = []): FightModifiers | undefined {
  const out: FightModifiers = {};
  const { monsterHpPercent, monsterDamagePercent } = conditions.events;
  if (monsterHpPercent) out.monsterHpPercent = monsterHpPercent;
  if (monsterDamagePercent) out.monsterDamagePercent = monsterDamagePercent;
  const open = boundRoomEffects(effects.filter(effect => targetProblem(effect?.target) === null && isWindowOpen(effect.window, conditions.utcHour)));
  if (open.length > 0) out.effects = open;
  return Object.keys(out).length > 0 ? out : undefined;
}

export type ModifiedFighter = { side: 'player'; className: string } | { side: 'monster'; id: string };

function targets(target: RoomEffectTarget, fighter: ModifiedFighter): boolean {
  switch (target.kind) {
    case 'party': return fighter.side === 'player';
    case 'class': return fighter.side === 'player' && fighter.className === target.className;
    case 'monsters': return fighter.side === 'monster';
    case 'monster_ids': return fighter.side === 'monster' && target.monsterIds.includes(fighter.id);
  }
}

/** One fighter's multipliers under a fight's modifiers, or undefined when none apply. */
export function combatFactors(modifiers: FightModifiers | undefined, fighter: ModifiedFighter): CombatFactors | undefined {
  if (!modifiers) return undefined;
  const total = (stat: RoomEffectStat): number => {
    let percent = 0;
    for (const effect of modifiers.effects ?? []) {
      if (targets(effect.target, fighter)) percent += effect[stat] ?? 0;
    }
    return 1 + clampPercent(percent, -MAX_ROOM_EFFECT_TOTAL_PERCENT, MAX_ROOM_EFFECT_TOTAL_PERCENT) / 100;
  };
  const event = (percent: number | undefined): number =>
    fighter.side === 'monster' ? 1 + clampPercent(percent, 0, MAX_EVENT_MONSTER_PERCENT) / 100 : 1;
  const factors: CombatFactors = {
    damage: total('damagePercent') * event(modifiers.monsterDamagePercent),
    damageTaken: total('damageTakenPercent'),
    hp: total('hpPercent') * event(modifiers.monsterHpPercent),
    speed: total('speedPercent'),
  };
  return factors.damage === 1 && factors.damageTaken === 1 && factors.hp === 1 && factors.speed === 1 ? undefined : factors;
}

/** A fighter's max HP under its factors. A 1 HP monster keeps it: XP pay reads those as harmless. */
export function factoredMaxHp(maxHp: number, factors: CombatFactors | undefined): number {
  if (!factors || factors.hp === 1 || !(maxHp > 1)) return maxHp;
  return Math.max(2, Math.round(maxHp * factors.hp));
}

// --- Validation ---

const STAT_NAMES: Record<RoomEffectStat, string> = {
  damagePercent: 'damage', damageTakenPercent: 'damage taken', hpPercent: 'HP', speedPercent: 'speed',
};

function isWholeIn(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function rewardPercentProblems(raw: RewardPercents | undefined, caps: Readonly<Record<RewardField, number>>): string[] {
  return REWARD_FIELDS
    .filter(field => raw?.[field] !== undefined && !isWholeIn(raw[field], 0, caps[field]))
    .map(field => `${field} must be a whole number from 0 to ${caps[field]}.`);
}

function targetProblem(raw: unknown): string | null {
  const target = raw as { kind?: unknown; className?: unknown; monsterIds?: unknown; groupName?: unknown } | null | undefined;
  switch (target?.kind) {
    case 'party':
    case 'monsters':
      return null;
    case 'class':
      return (ALL_CLASS_NAMES as readonly unknown[]).includes(target.className) ? null : `target className must be one of ${ALL_CLASS_NAMES.join(', ')}.`;
    case 'monster_ids':
      if (!Array.isArray(target.monsterIds) || target.monsterIds.length === 0 || !target.monsterIds.every(id => typeof id === 'string' && id)) {
        return 'target needs at least one monster id.';
      }
      return target.groupName === undefined || isEffectName(target.groupName) ? null : `target groupName must be 1 to ${MAX_ROOM_EFFECT_NAME} characters.`;
    default:
      return 'target must be party, class, monsters or monster_ids.';
  }
}

function isEffectName(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ROOM_EFFECT_NAME;
}

/** What is wrong with a room's or tile type's effects. Empty when they can be saved. */
export function roomEffectProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return ['effects must be a list.'];
  if (raw.length > MAX_ROOM_EFFECTS) return [`effects can hold at most ${MAX_ROOM_EFFECTS}.`];
  const problems: string[] = [];
  raw.forEach((entry: unknown, index) => {
    const label = `effect ${index + 1}`;
    if (!entry || typeof entry !== 'object') {
      problems.push(`${label} must be an object.`);
      return;
    }
    const effect = entry as RoomEffect;
    const target = targetProblem(effect.target);
    if (target) problems.push(`${label} ${target}`);
    if (effect.name !== undefined && !isEffectName(effect.name)) problems.push(`${label} name must be 1 to ${MAX_ROOM_EFFECT_NAME} characters.`);
    const bad = ROOM_EFFECT_STATS.filter(stat => effect[stat] !== undefined && !isWholeIn(effect[stat], -MAX_ROOM_EFFECT_PERCENT, MAX_ROOM_EFFECT_PERCENT));
    for (const stat of bad) problems.push(`${label} ${stat} must be a whole number from -${MAX_ROOM_EFFECT_PERCENT} to ${MAX_ROOM_EFFECT_PERCENT}.`);
    if (bad.length === 0 && !ROOM_EFFECT_STATS.some(stat => effect[stat])) problems.push(`${label} changes nothing.`);
    if (effect.window !== undefined) {
      const { fromHour, toHour } = effect.window ?? {};
      if (!isWholeIn(fromHour, 0, 23) || !isWholeIn(toHour, 0, 23) || fromHour === toHour) {
        problems.push(`${label} window needs two different whole hours from 0 to 23.`);
      }
    }
  });
  return problems.length > 0 ? problems : totalProblems(raw as RoomEffect[]);
}

/** Totals are judged as if every window were open at once. */
function totalProblems(effects: readonly RoomEffect[]): string[] {
  const problems: string[] = [];
  let favor = 0;
  const penalties = new Map<ClassName, number>();
  for (const { target, ...effect } of effects) {
    for (const stat of ROOM_EFFECT_STATS) {
      const percent = effect[stat] ?? 0;
      if (percent === 0) continue;
      if (helpsParty(target, stat, percent)) favor += Math.abs(percent);
      else if (target.kind === 'class') penalties.set(target.className, (penalties.get(target.className) ?? 0) + Math.abs(percent));
    }
  }
  if (favor > MAX_ROOM_FAVOR_PERCENT) problems.push(`effects help the party by ${favor}% in total; at most ${MAX_ROOM_FAVOR_PERCENT}% is allowed.`);
  for (const [className, percent] of penalties) {
    if (percent > MAX_CLASS_PENALTY_PERCENT) problems.push(`effects weaken ${className} by ${percent}% in total; one class may lose at most ${MAX_CLASS_PENALTY_PERCENT}%.`);
  }
  const fighters: [string, ModifiedFighter][] = [
    ...ALL_CLASS_NAMES.map((className): [string, ModifiedFighter] => [className, { side: 'player', className }]),
    ...[...new Set(['', ...effects.flatMap(e => (e.target.kind === 'monster_ids' ? e.target.monsterIds : []))])]
      .map((id): [string, ModifiedFighter] => [id ? `monster '${id}'` : 'every monster', { side: 'monster', id }]),
  ];
  const seen = new Set<string>();
  for (const [name, fighter] of fighters) {
    for (const stat of ROOM_EFFECT_STATS) {
      const total = effects.reduce((sum, e) => sum + (targets(e.target, fighter) ? e[stat] ?? 0 : 0), 0);
      if (Math.abs(total) <= MAX_ROOM_EFFECT_TOTAL_PERCENT || seen.has(`${stat}:${total}`)) continue;
      seen.add(`${stat}:${total}`);
      problems.push(`effects change ${name}'s ${STAT_NAMES[stat]} by ${total}% in total; at most ${MAX_ROOM_EFFECT_TOTAL_PERCENT}% either way is allowed.`);
    }
  }
  return problems;
}

/** Copies only the known fields, once `roomEffectProblems` found nothing wrong. */
export function cleanRoomEffects(effects: readonly RoomEffect[]): RoomEffect[] {
  return effects.map(effect => {
    const { target } = effect;
    const out: RoomEffect = {
      target: target.kind === 'class' ? { kind: 'class', className: target.className }
        : target.kind === 'monster_ids'
          ? { kind: 'monster_ids', monsterIds: [...new Set(target.monsterIds)], ...(target.groupName ? { groupName: target.groupName.trim() } : {}) }
          : { kind: target.kind },
    };
    if (effect.name) out.name = effect.name.trim();
    if (effect.window) out.window = { fromHour: effect.window.fromHour, toHour: effect.window.toHour };
    for (const stat of ROOM_EFFECT_STATS) if (effect[stat]) out[stat] = effect[stat];
    return out;
  });
}

// --- Text ---

export function signedPercent(percent: number): string {
  return `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`;
}

function targetText(target: RoomEffectTarget): string {
  switch (target.kind) {
    case 'party': return 'Your party';
    case 'class': return `${target.className}s`;
    case 'monsters': return 'Monsters';
    case 'monster_ids': return target.groupName ?? 'Some monsters';
  }
}

/** "Swamp mist: Your party −5% speed". The window is left to the caller, which knows the reader's clock. */
export function describeRoomEffect(effect: RoomEffect): string {
  const changes = ROOM_EFFECT_STATS.filter(stat => effect[stat]).map(stat => `${signedPercent(effect[stat] as number)} ${STAT_NAMES[stat]}`);
  return `${effect.name ? `${effect.name}: ` : ''}${targetText(effect.target)} ${changes.join(', ')}`;
}

/** "+25% XP, +10% gold". Empty without any. */
export function describeRewards(rewards: RewardPercents | undefined): string {
  const names: Record<RewardField, string> = { xpPercent: 'XP', goldPercent: 'gold', dropPercent: 'item drops' };
  return REWARD_FIELDS.filter(field => rewards?.[field]).map(field => `${signedPercent(rewards![field]!)} ${names[field]}`).join(', ');
}
