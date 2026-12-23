import { ALL_CLASS_NAMES } from './CharacterStats.js';
import type { ClassName } from './CharacterStats.js';
import { ELIXIR_BONUS_FIELDS, addBonuses, describeElixirBonuses } from './ConsumableTypes.js';
import type { DungeonDefinition, DungeonFloor, DungeonReward } from './DungeonTypes.js';
import { pickWeightedEncounter } from './EncounterTypes.js';
import { roomEffectProblems } from './FightModifiers.js';
import type { RoomEffect } from './FightModifiers.js';
import { MAX_GRID_SIDE, isGridShape } from './GridShape.js';
import type { GridShape } from './GridShape.js';
import type { SetBonuses } from './SetTypes.js';
import type { EncounterTableEntry } from './ZoneTypes.js';

/** A change to one floor's fight that a run may draw. */
export interface RoguelikeTwist {
  name: string;
  weight: number;
  /** No `window`: a drawn twist lasts for its floor. */
  effects: RoomEffect[];
}

/** What a stretch of floors is drawn from. A run's difficulty comes only from here. */
export interface RoguelikeBand {
  /** First and last floor, from 1. The bands together cover every floor once. */
  fromFloor: number;
  toFloor: number;
  gridShape: GridShape;
  encounterTable: EncounterTableEntry[];
  isBoss?: boolean;
  rewards?: DungeonReward[];
  xpFactor?: number;
  coinFactor?: number;
  twists?: RoguelikeTwist[];
  /** 0 to 1, for each floor. Absent is 0. */
  twistChance?: number;
}

export type BoonBonuses = Omit<SetBonuses, 'grantedSkillIds'>;

export type BoonTarget = { kind: 'party' } | { kind: 'class'; className: ClassName };

/** A bonus the party picks between floors and keeps until the run ends. */
export interface RoguelikeBoon {
  id: string;
  name: string;
  description?: string;
  /** An emoji. */
  icon: string;
  weight: number;
  /** How often one run may take it. Absent is once. */
  maxPicks?: number;
  target: BoonTarget;
  bonuses: BoonBonuses;
}

export interface RoguelikeRules {
  floorCount: number;
  bands: RoguelikeBand[];
  boons: RoguelikeBoon[];
  /** Boons offered after each floor. Absent is 3. */
  choices?: number;
}

/** One floor as a run drew it. Saved whole, so a content change never redraws a run. */
export interface RolledFloor {
  encounterId: string;
  gridShape: GridShape;
  isBoss?: true;
  xpFactor?: number;
  coinFactor?: number;
  rewards?: DungeonReward[];
  twist?: { name: string; effects: RoomEffect[] };
}

export interface BoonOffer {
  id: string;
  boonIds: string[];
  /** Wall-clock time the choice closes. */
  endsAt: number;
  /** Boon id by username. */
  votes: Record<string, string>;
}

/** Coins and items won in a run but not paid yet. */
export interface RunPot {
  gold: number;
  items: Record<string, number>;
  /** Which monster dropped what: item counts by monster id, for the Codex once they are paid. */
  drops?: Record<string, Record<string, number>>;
}

export interface RoguelikeRunState {
  /** Names this run's drawn floors in forecast keys. */
  id: string;
  floors: RolledFloor[];
  /** Boons taken, in order; one taken twice is here twice. */
  boonIds: string[];
  offer?: BoonOffer;
  /** By username. */
  pot: Record<string, RunPot>;
}

/** The part of a run one player sees. Boon names and bonuses come from the dungeon's own boons. */
export interface RoguelikeRunInfo {
  boons: { id: string; count: number }[];
  twist?: { name: string; effects: RoomEffect[] };
  offer?: {
    id: string;
    boonIds: string[];
    msLeft: number;
    /** Votes by boon id. */
    votes: Record<string, number>;
    /** The viewer's own vote. */
    mine?: string;
  };
  /** The viewer's own. */
  pot: { gold: number; itemCount: number };
}

/** A floor as a fight, a forecast or a list reads it, fixed or drawn. */
export type RunFloor = DungeonFloor & Pick<RolledFloor, 'twist'>;

export const ROGUELIKE_LIMITS = {
  floorCount: { min: 1, max: 30 },
  bands: { min: 1, max: 30 },
  boons: { min: 2, max: 60 },
  twists: { min: 0, max: 20 },
  choices: { min: 2, max: 3 },
  maxPicks: { min: 1, max: 5 },
} as const;
export const DEFAULT_BOON_CHOICES = 3;
export const MAX_BOON_NAME = 40;
export const MAX_BOON_DESCRIPTION = 200;
const MAX_BOON_ICON = 16;
const MAX_WEIGHT = 1_000_000;

/** How long a party with someone online may take over a boon. */
export const BOON_CHOICE_MS = 20_000;

const FLAT_BONUS_MAX: Partial<Record<keyof BoonBonuses, number>> = {
  cooldownReduction: 2,
  bonusAttackMin: 10_000, bonusAttackMax: 10_000,
  damageReductionMin: 10_000, damageReductionMax: 10_000,
  magicReductionMin: 10_000, magicReductionMax: 10_000,
  flatHp: 1_000_000,
};
const PERCENT_BONUS_MAX = 25;

export function boonBonusMax(field: keyof BoonBonuses): number {
  return FLAT_BONUS_MAX[field] ?? PERCENT_BONUS_MAX;
}

const BONUS_RANGES = [
  ['bonusAttackMin', 'bonusAttackMax'], ['damageReductionMin', 'damageReductionMax'], ['magicReductionMin', 'magicReductionMax'],
] as const satisfies readonly (readonly [keyof BoonBonuses, keyof BoonBonuses])[];

// --- Reading a dungeon's floors ---

function bandFloor(band: RoguelikeBand, floorNumber: number): DungeonFloor {
  const { gridShape, encounterTable, isBoss, rewards, xpFactor, coinFactor } = band;
  return {
    floorNumber, gridShape, encounterTable,
    ...(isBoss ? { isBoss } : {}),
    ...(rewards ? { rewards } : {}),
    ...(xpFactor !== undefined ? { xpFactor } : {}),
    ...(coinFactor !== undefined ? { coinFactor } : {}),
  };
}

function bandOf(rules: RoguelikeRules, floorNumber: number): RoguelikeBand | undefined {
  return rules.bands?.find(band => floorNumber >= band.fromFloor && floorNumber <= band.toFloor);
}

/** Every floor in order, as it stands before a run draws anything: a roguelike floor has its band's whole table. */
export function dungeonFloors(dungeon: Pick<DungeonDefinition, 'floors' | 'roguelike'>): DungeonFloor[] {
  const { floors, roguelike } = dungeon;
  if (!roguelike) return floors ?? [];
  const count = Math.min(roguelike.floorCount, ROGUELIKE_LIMITS.floorCount.max);
  const out: DungeonFloor[] = [];
  for (let floorNumber = 1; floorNumber <= count; floorNumber++) {
    const band = bandOf(roguelike, floorNumber);
    if (band) out.push(bandFloor(band, floorNumber));
  }
  return out;
}

export type FloorSource = DungeonFloor | RoguelikeBand;

/** Everything a dungeon was authored with that has an encounter table and rewards, each once: its floors and its bands. */
export function floorSources(dungeon: Pick<DungeonDefinition, 'floors' | 'roguelike'>): FloorSource[] {
  return [...(dungeon.floors ?? []), ...(dungeon.roguelike?.bands ?? [])];
}

/** The floors a run is on: the ones it drew, else the dungeon's own. */
export function runFloors(dungeon: Pick<DungeonDefinition, 'floors'>, run: { roguelike?: RoguelikeRunState }): RunFloor[] {
  if (!run.roguelike) return dungeon.floors;
  return run.roguelike.floors.map(({ encounterId, ...floor }, index) => ({
    ...floor, floorNumber: index + 1, encounterTable: [{ encounterId, weight: 1 }],
  }));
}

// --- Drawing ---

function pickWeighted<T extends { weight: number }>(list: readonly T[], rng: () => number): T | undefined {
  let roll = rng() * list.reduce((sum, entry) => sum + entry.weight, 0);
  for (const entry of list) {
    roll -= entry.weight;
    if (roll <= 0) return entry;
  }
  return list[list.length - 1];
}

/** The twist a floor of this band gets this time, if any. */
export function rollTwist({ twists = [], twistChance = 0 }: Pick<RoguelikeBand, 'twists' | 'twistChance'>, rng: () => number): RolledFloor['twist'] {
  if (twists.length === 0 || rng() >= twistChance) return undefined;
  const { name, effects } = pickWeighted(twists, rng)!;
  return { name, effects };
}

export function rollFloors(rules: RoguelikeRules, rng: () => number): RolledFloor[] {
  return dungeonFloors({ floors: [], roguelike: rules }).map(({ floorNumber, gridShape, encounterTable, isBoss, rewards, xpFactor, coinFactor }) => {
    const twist = rollTwist(bandOf(rules, floorNumber)!, rng);
    return {
      encounterId: pickWeightedEncounter(encounterTable, rng)?.encounterId ?? '',
      gridShape: { ...gridShape },
      ...(isBoss ? { isBoss: true as const } : {}),
      ...(xpFactor !== undefined ? { xpFactor } : {}),
      ...(coinFactor !== undefined ? { coinFactor } : {}),
      ...(rewards?.length ? { rewards: structuredCopy(rewards) } : {}),
      ...(twist ? { twist: structuredCopy(twist) } : {}),
    };
  });
}

function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function countOf(boonIds: readonly string[], id: string): number {
  return boonIds.filter(taken => taken === id).length;
}

function boonFits({ target }: RoguelikeBoon, classes: readonly string[]): boolean {
  return target.kind === 'party' || classes.includes(target.className);
}

/** Boons to choose from after a floor. Fewer than two means there is no choice to make. */
export function rollOffer(rules: RoguelikeRules, taken: readonly string[], partyClasses: readonly string[], rng: () => number): string[] {
  const left = rules.boons.filter(boon => boonFits(boon, partyClasses) && countOf(taken, boon.id) < (boon.maxPicks ?? 1));
  const offered: string[] = [];
  while (left.length > 0 && offered.length < (rules.choices ?? DEFAULT_BOON_CHOICES)) {
    const pick = pickWeighted(left, rng)!;
    left.splice(left.indexOf(pick), 1);
    offered.push(pick.id);
  }
  return offered;
}

/** Most votes wins; a tie goes to the owner's vote, then to the earliest option. With no votes at all, the earliest. */
export function tallyVotes({ boonIds, votes }: Pick<BoonOffer, 'boonIds' | 'votes'>, ownerName: string | undefined): string | undefined {
  const cast = new Map(Object.entries(votes));
  const count = (id: string): number => [...cast.values()].filter(vote => vote === id).length;
  const most = Math.max(0, ...boonIds.map(count));
  const tied = boonIds.filter(id => count(id) === most);
  const ownerVote = ownerName === undefined ? undefined : cast.get(ownerName);
  return ownerVote !== undefined && tied.includes(ownerVote) ? ownerVote : tied[0];
}

/** What the boons taken add up to for one class, or undefined for nothing. */
export function boonBonusesFor(className: string, boonIds: readonly string[], rules: RoguelikeRules | undefined): SetBonuses | undefined {
  let total: SetBonuses | undefined;
  for (const id of boonIds) {
    const boon = rules?.boons.find(b => b.id === id);
    if (boon && boonFits(boon, [className])) total = addBonuses(total ?? {}, boon.bonuses);
  }
  return total;
}

/** "Your party: +10% damage". */
export function describeBoon({ target, bonuses }: Pick<RoguelikeBoon, 'target' | 'bonuses'>): string {
  return `${target.kind === 'party' ? 'Your party' : `${target.className}s`}: ${describeElixirBonuses(bonuses)}`;
}

// --- The pot ---

export function potOf(run: Pick<RoguelikeRunState, 'pot'>, username: string): RunPot {
  return Object.prototype.hasOwnProperty.call(run.pot, username) ? run.pot[username] : { gold: 0, items: {} };
}

export function addToPot(run: Pick<RoguelikeRunState, 'pot'>, username: string, gold: number, items: readonly { itemId: string; quantity: number; monsterId?: string }[]): void {
  const pot = potOf(run, username);
  pot.gold += gold;
  for (const { itemId, quantity, monsterId } of items) {
    pot.items[itemId] = (pot.items[itemId] ?? 0) + quantity;
    if (monsterId === undefined) continue;
    const drops = (pot.drops ??= {});
    const counts = (drops[monsterId] ??= {});
    counts[itemId] = (counts[itemId] ?? 0) + quantity;
  }
  run.pot[username] = pot;
}

export function potItemCount({ items }: RunPot): number {
  return Object.values(items).reduce((sum, quantity) => sum + quantity, 0);
}

export function isPotEmpty(pot: RunPot): boolean {
  return pot.gold <= 0 && potItemCount(pot) === 0;
}

// --- Saves ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function sanitizeCounts(raw: unknown): Record<string, number> {
  return Object.fromEntries(Object.entries(isRecord(raw) ? raw : {}).filter((entry): entry is [string, number] => isAmount(entry[1])));
}

function sanitizeOffer(raw: unknown, known: (id: unknown) => id is string): BoonOffer | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !Array.isArray(raw.boonIds) || typeof raw.endsAt !== 'number' || !Number.isFinite(raw.endsAt)) return undefined;
  const boonIds = [...new Set(raw.boonIds.filter(known))];
  if (boonIds.length === 0) return undefined;
  const votes = Object.entries(isRecord(raw.votes) ? raw.votes : {}).filter((entry): entry is [string, string] => boonIds.includes(entry[1] as string));
  return { id: raw.id, boonIds, endsAt: raw.endsAt, votes: Object.fromEntries(votes) };
}

/** A run read back from a save. With floors nothing can be made of it has none, which ends it and pays the pot. */
export function sanitizeRoguelikeRun(raw: unknown, rules: RoguelikeRules | undefined): RoguelikeRunState | undefined {
  if (!isRecord(raw)) return undefined;
  const known = (id: unknown): id is string => typeof id === 'string' && !!rules?.boons.some(boon => boon.id === id);
  const floors = Array.isArray(raw.floors) && raw.floors.every(floor => isRecord(floor) && typeof floor.encounterId === 'string') ? raw.floors as RolledFloor[] : [];
  const pot = Object.entries(isRecord(raw.pot) ? raw.pot : {}).map(([username, share]): [string, RunPot] => {
    const { gold, items, drops } = isRecord(share) ? share : {};
    return [username, {
      gold: isAmount(gold) ? gold : 0,
      items: sanitizeCounts(items),
      ...(isRecord(drops) ? { drops: Object.fromEntries(Object.entries(drops).map(([monsterId, counts]) => [monsterId, sanitizeCounts(counts)])) } : {}),
    }];
  });
  const offer = sanitizeOffer(raw.offer, known);
  return structuredCopy({
    id: typeof raw.id === 'string' ? raw.id : '',
    floors,
    boonIds: Array.isArray(raw.boonIds) ? raw.boonIds.filter(known) : [],
    ...(offer ? { offer } : {}),
    pot: Object.fromEntries(pot),
  });
}

// --- Validation ---

function isWhole(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isWeight(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_WEIGHT;
}

function isText(value: unknown, max: number): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function isFraction(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

const WEIGHT_RULE = `weight must be a number above 0, at most ${MAX_WEIGHT}.`;

function bandProblems(raw: unknown, label: string): string[] {
  if (!isRecord(raw)) return [`${label} must be an object.`];
  const problems: string[] = [];
  const { gridShape, encounterTable, isBoss, rewards, twists, twistChance } = raw;
  if (!isGridShape(gridShape)) problems.push(`${label} gridShape must be {cols, rows}, each a whole number from 1 to ${MAX_GRID_SIDE}.`);
  if (!Array.isArray(encounterTable) || encounterTable.length === 0) problems.push(`${label} needs at least one encounter.`);
  else if (!encounterTable.every(entry => isRecord(entry) && typeof entry.encounterId === 'string' && isWeight(entry.weight))) {
    problems.push(`${label} encounterTable entries need an encounterId and a weight above 0.`);
  }
  if (isBoss !== undefined && typeof isBoss !== 'boolean') problems.push(`${label} isBoss must be true or false.`);
  for (const key of ['xpFactor', 'coinFactor', 'twistChance'] as const) {
    if (raw[key] !== undefined && !isFraction(raw[key])) problems.push(`${label} ${key} must be a number from 0 to 1, or omitted.`);
  }
  if (rewards !== undefined && !(Array.isArray(rewards) && rewards.every(reward => isRecord(reward) && typeof reward.itemId === 'string' && isFraction(reward.chance)))) {
    problems.push(`${label} rewards must be a list of {itemId, chance (0 to 1), ...}.`);
  }
  if (twists === undefined) {
    if (isFraction(twistChance) && twistChance !== 0) problems.push(`${label} has a twistChance but no twists.`);
    return problems;
  }
  if (!Array.isArray(twists) || twists.length > ROGUELIKE_LIMITS.twists.max) return [...problems, `${label} twists must be a list of at most ${ROGUELIKE_LIMITS.twists.max}.`];
  if (twists.length > 0 && !twistChance) problems.push(`${label} has twists that never come up: give it a twistChance above 0.`);
  twists.forEach((twist: unknown, index) => {
    const name = `${label} twist ${index + 1}`;
    if (!isRecord(twist)) {
      problems.push(`${name} must be an object.`);
      return;
    }
    if (!isText(twist.name, MAX_BOON_NAME)) problems.push(`${name} name must be 1 to ${MAX_BOON_NAME} characters.`);
    if (!isWeight(twist.weight)) problems.push(`${name} ${WEIGHT_RULE}`);
    if (!Array.isArray(twist.effects) || twist.effects.length === 0) problems.push(`${name} needs at least one effect.`);
    else if (twist.effects.some(effect => isRecord(effect) && effect.window !== undefined)) problems.push(`${name} effects can't have a window.`);
    else problems.push(...roomEffectProblems(twist.effects).map(problem => `${name} ${problem}`));
  });
  return problems;
}

/** What is wrong with one boon on its own. */
export function boonProblems(raw: unknown): string[] {
  if (!isRecord(raw)) return ['boon must be an object.'];
  const label = `boon '${String(raw.id)}'`;
  const problems: string[] = [];
  const { id, name, description, icon, weight, maxPicks, target, bonuses } = raw;
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) || id in Object.prototype) problems.push(`${label} id must be 1 to 64 letters, numbers, _ or -.`);
  if (!isText(name, MAX_BOON_NAME)) problems.push(`${label} name must be 1 to ${MAX_BOON_NAME} characters.`);
  if (description !== undefined && !(typeof description === 'string' && description.length <= MAX_BOON_DESCRIPTION)) problems.push(`${label} description must be at most ${MAX_BOON_DESCRIPTION} characters.`);
  if (!isText(icon, MAX_BOON_ICON)) problems.push(`${label} icon must be an emoji.`);
  if (!isWeight(weight)) problems.push(`${label} ${WEIGHT_RULE}`);
  const picks = ROGUELIKE_LIMITS.maxPicks;
  if (maxPicks !== undefined && !isWhole(maxPicks, picks.min, picks.max)) problems.push(`${label} maxPicks must be a whole number from ${picks.min} to ${picks.max}, or omitted for 1.`);
  const isParty = isRecord(target) && target.kind === 'party';
  const isClass = isRecord(target) && target.kind === 'class' && (ALL_CLASS_NAMES as readonly unknown[]).includes(target.className);
  if (!isParty && !isClass) problems.push(`${label} target must be {kind: 'party'} or {kind: 'class', className} with one of ${ALL_CLASS_NAMES.join(', ')}.`);
  if (!isRecord(bonuses)) return [...problems, `${label} bonuses must be an object.`];
  const given = Object.entries(bonuses).filter(([, value]) => value !== undefined);
  if (given.length === 0) problems.push(`${label} gives nothing.`);
  for (const [field, value] of given) {
    if (field === 'grantedSkillIds') problems.push(`${label} can't grant skills: that could give a class another class's role.`);
    else if (!(ELIXIR_BONUS_FIELDS as readonly string[]).includes(field)) problems.push(`${label} has no bonus called ${field}: use ${ELIXIR_BONUS_FIELDS.join(', ')}.`);
    else {
      const max = boonBonusMax(field as keyof BoonBonuses);
      if (!isWhole(value, field.endsWith('Min') ? 0 : 1, max)) problems.push(`${label} ${field} must be a whole number of at most ${max}.`);
    }
  }
  for (const [min, max] of BONUS_RANGES) {
    if (Number(bonuses[min] ?? 0) > Number(bonuses[max] ?? 0)) problems.push(`${label} ${min} must not be above ${max}.`);
  }
  return problems;
}

/** What is wrong with a dungeon's `roguelike` part, unknown ids aside. Empty without one. */
export function roguelikeProblems({ floors, roguelike, entryRequirements }: Pick<DungeonDefinition, 'floors' | 'roguelike' | 'entryRequirements'>): string[] {
  if (roguelike === undefined) return [];
  if (!isRecord(roguelike)) return ['roguelike must be an object.'];
  const { floorCount, bands, boons, choices } = roguelike as Partial<RoguelikeRules>;
  const limits = ROGUELIKE_LIMITS;
  const problems: string[] = [];
  if (floors && floors.length > 0) problems.push('has both floors and roguelike: leave floors empty, or take roguelike out.');
  const countOk = isWhole(floorCount, limits.floorCount.min, limits.floorCount.max);
  if (!countOk) problems.push(`roguelike.floorCount must be a whole number from ${limits.floorCount.min} to ${limits.floorCount.max}.`);
  if (choices !== undefined && !isWhole(choices, limits.choices.min, limits.choices.max)) problems.push(`roguelike.choices must be ${limits.choices.min} or ${limits.choices.max}, or omitted for ${DEFAULT_BOON_CHOICES}.`);

  if (!Array.isArray(bands) || !isWhole(bands.length, limits.bands.min, limits.bands.max)) {
    problems.push(`roguelike.bands must be a list of ${limits.bands.min} to ${limits.bands.max}.`);
  } else {
    bands.forEach((band, index) => problems.push(...bandProblems(band, `roguelike band ${index + 1}`)));
    const badRange = bands.findIndex(band => !isRecord(band) || !isWhole(band.fromFloor, 1, limits.floorCount.max) || !isWhole(band.toFloor, band.fromFloor, limits.floorCount.max));
    if (badRange >= 0) problems.push(`roguelike band ${badRange + 1} fromFloor and toFloor must be whole numbers from 1, with toFloor not below fromFloor.`);
    else if (countOk) {
      const covers = (floor: number): number => bands.filter(band => floor >= band.fromFloor && floor <= band.toFloor).length;
      for (let floor = 1; floor <= floorCount!; floor++) {
        if (covers(floor) !== 1) problems.push(`roguelike.bands must cover floor ${floor} once (${covers(floor)} do).`);
      }
      if (bands.some(band => band.toFloor > floorCount!)) problems.push(`roguelike.bands go past the last floor (${floorCount}).`);
    }
  }

  if (!Array.isArray(boons) || !isWhole(boons.length, limits.boons.min, limits.boons.max)) {
    return [...problems, `roguelike.boons must be a list of ${limits.boons.min} to ${limits.boons.max}.`];
  }
  const boonFaults = boons.flatMap(boon => boonProblems(boon).map(problem => `roguelike ${problem}`));
  problems.push(...boonFaults);
  const ids = boons.map(boon => boon?.id);
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) problems.push(`roguelike has two boons called '${String(id)}'.`);
  if (boonFaults.length > 0) return problems;
  const allowed = entryRequirements?.requiredClasses?.length ? entryRequirements.requiredClasses : ALL_CLASS_NAMES;
  const short = allowed.filter(className => boons.filter(boon => boonFits(boon, [className])).length < 2);
  if (short.length > 0) problems.push(`roguelike needs at least two boons that a lone ${short.join(', ')} can use.`);
  return problems;
}
