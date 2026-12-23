import { idProblems, textProblems } from './CosmeticTypes.js';
import { MAX_EMOJI_LENGTH, hasKey, isFields, isOneEmoji, isWhole, listProblems, unknownFields } from './FieldChecks.js';

export interface FactionTier {
  name: string;
  /** The standing this tier starts at. */
  at: number;
  /** A title given for keeps on climbing to this tier. */
  cosmeticId?: string;
}

export interface FactionOpponent {
  factionId: string;
  /** Percent of a gain with this faction that is lost with that one. */
  percent: number;
}

/** A group whose opinion of a player goes up and down. See docs/architecture/content.md → Factions. */
export interface FactionDefinition {
  id: string;
  name: string;
  description: string;
  /** One emoji. */
  icon?: string;
  /** Lowest first; the first starts at `min`. */
  tiers: FactionTier[];
  min: number;
  max: number;
  /** Kills never bring a standing below this, or lift it above `killCap`. Quests can. */
  killFloor: number;
  killCap: number;
  opposes?: FactionOpponent[];
}

export interface ReputationChange {
  factionId: string;
  amount: number;
}

export interface ReputationRequirement {
  factionId: string;
  /** Index into the faction's `tiers`. */
  tier: number;
}

/** Standing by faction id. A faction the player has never dealt with is absent, and counts as 0. */
export type Standings = Readonly<Record<string, number>>;
export type FactionOf = (id: string) => FactionDefinition | undefined;
export type ReputationSource = 'kill' | 'quest';

export interface ReputationContext {
  standings: Standings;
  factionOf: FactionOf;
}

export interface StandingChange {
  factionId: string;
  before: number;
  after: number;
  tierBefore: number;
  tierAfter: number;
}

/** Something a tier opens, from the shops and quest givers this player knows. */
export interface FactionUnlock {
  tier: number;
  kind: 'title' | 'quest' | 'shop' | 'goods' | 'dice';
  /** The title, the quest, or what is for sale. The shop itself for `shop` and `dice`. */
  name: string;
  /** The shop that sells the goods. */
  shop?: string;
}

export const MAX_FACTIONS = 50;
export const MIN_FACTION_TIERS = 2;
export const MAX_FACTION_TIERS = 10;
export const MAX_FACTION_NAME = 40;
export const MAX_FACTION_TIER_NAME = 30;
export const MAX_FACTION_DESCRIPTION = 500;
export const MAX_STANDING = 1_000_000;
/** On one monster. */
export const MAX_REPUTATION_CHANGES = 4;

const FACTION_FIELDS: readonly (keyof FactionDefinition)[] = ['id', 'name', 'description', 'icon', 'tiers', 'min', 'max', 'killFloor', 'killCap', 'opposes'];

const isReference = (id: unknown): id is string => typeof id === 'string' && id !== '';
const repeated = (ids: readonly unknown[]): unknown[] => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];

function tierProblems(tiers: unknown, min: unknown, max: unknown): string[] {
  const problems = listProblems(tiers, 'tiers', MIN_FACTION_TIERS, MAX_FACTION_TIERS, (tier, i) => [
    ...unknownFields(tier, ['name', 'at', 'cosmeticId'], `tier ${i}`),
    ...textProblems(tier.name, `tier ${i} name`, MAX_FACTION_TIER_NAME),
    ...(isWhole(tier.at, -MAX_STANDING, MAX_STANDING) ? [] : [`tier ${i} at must be a whole number.`]),
    ...(tier.cosmeticId === undefined || isReference(tier.cosmeticId) ? [] : [`tier ${i} cosmeticId must be the id of a title, or left out.`]),
  ]);
  if (problems.length > 0) return problems;
  const rows = tiers as FactionTier[];
  if (rows[0].at !== min) problems.push('the first tier must start at min.');
  if (rows.some(({ at }, i) => i > 0 && at <= rows[i - 1].at)) problems.push('each tier must start higher than the one before it.');
  if (typeof max === 'number' && rows[rows.length - 1].at > max) problems.push('the last tier starts above max, so nobody could reach it.');
  rows.forEach(({ at, cosmeticId }, i) => {
    if (cosmeticId !== undefined && at <= 0) problems.push(`tier ${i} starts at 0 or below, where players begin, so it can't give a title.`);
  });
  return problems;
}

function boundProblems({ min, max, killFloor, killCap }: Record<string, unknown>): string[] {
  const fine = isWhole(min, -MAX_STANDING, 0) && isWhole(max, 0, MAX_STANDING) && min < max;
  if (!fine) return [`min and max must be whole numbers from -${MAX_STANDING} to ${MAX_STANDING}, with 0 between them or at one end.`];
  return isWhole(killFloor, min, 0) && isWhole(killCap, 0, max) ? [] : ['killFloor must be a whole number from min to 0, and killCap one from 0 to max.'];
}

function opponentProblems(opposes: unknown, id: unknown): string[] {
  if (opposes === undefined) return [];
  const problems = listProblems(opposes, 'opposes', 0, MAX_FACTIONS - 1, (entry, i) => [
    ...unknownFields(entry, ['factionId', 'percent'], `opposes ${i}`),
    ...(isReference(entry.factionId) ? [] : [`opposes ${i} needs a factionId.`]),
    ...(entry.factionId === id ? ['a faction can\'t oppose itself.'] : []),
    ...(isWhole(entry.percent, 1, 100) ? [] : [`opposes ${i} percent must be a whole number from 1 to 100.`]),
  ]);
  return problems.length > 0 ? problems : repeated((opposes as FactionOpponent[]).map(({ factionId }) => factionId)).map(twice => `opposes '${String(twice)}' more than once.`);
}

/** What is wrong with a faction by itself, whatever it is handed. Its opponents and titles are checked against content elsewhere. */
export function factionProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  return [
    ...unknownFields(raw, FACTION_FIELDS, 'the faction'),
    ...idProblems(raw.id),
    ...textProblems(raw.name, 'name', MAX_FACTION_NAME),
    ...textProblems(raw.description, 'description', MAX_FACTION_DESCRIPTION),
    ...(raw.icon === undefined || isOneEmoji(raw.icon) ? [] : [`icon must be one emoji, at most ${MAX_EMOJI_LENGTH} characters.`]),
    ...boundProblems(raw),
    ...tierProblems(raw.tiers, raw.min, raw.max),
    ...opponentProblems(raw.opposes, raw.id),
  ];
}

export function factionCountProblem(count: number): string | null {
  return count > MAX_FACTIONS ? `There can be at most ${MAX_FACTIONS} factions; this would make ${count}.` : null;
}

function isReputationAmount(value: unknown): boolean {
  return isWhole(value, -MAX_STANDING, MAX_STANDING) && value !== 0;
}

/** Problems of one change, wherever it is written. */
export function reputationChangeProblems({ factionId, amount }: { factionId?: unknown; amount?: unknown }): string[] {
  return [
    ...(isReference(factionId) ? [] : ['needs a factionId.']),
    ...(isReputationAmount(amount) ? [] : [`amount must be a whole number from -${MAX_STANDING} to ${MAX_STANDING}, and not 0.`]),
  ];
}

/** Problems of a monster's `reputation`. */
export function monsterReputationProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  const problems = listProblems(raw, 'reputation', 0, MAX_REPUTATION_CHANGES, (entry, i) => [
    ...unknownFields(entry, ['factionId', 'amount'], `reputation ${i}`),
    ...reputationChangeProblems(entry).map(problem => `reputation ${i} ${problem}`),
  ]);
  return problems.length > 0 ? problems : repeated((raw as ReputationChange[]).map(({ factionId }) => factionId)).map(twice => `reputation names faction '${String(twice)}' more than once.`);
}

/** Problems of a gate by itself. */
export function reputationRequirementProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  const fine = isFields(raw) && Object.keys(raw).every(key => key === 'factionId' || key === 'tier')
    && isReference(raw.factionId) && isWhole(raw.tier, 0, MAX_FACTION_TIERS - 1);
  return fine ? [] : ['requiredReputation must be { factionId, tier }, where tier is the place of a tier in the faction\'s list, counted from 0.'];
}

/** Why a sound gate can't work with these factions, or null. */
export function reputationGateProblem({ factionId, tier }: ReputationRequirement, factionOf: FactionOf): string | null {
  const faction = factionOf(factionId);
  if (!faction) return `requiredReputation names unknown faction '${factionId}'.`;
  return faction.tiers?.[tier] ? null : `requiredReputation asks for tier ${tier} of faction '${factionId}', which has no such tier.`;
}

export function standingWith(standings: Standings, factionId: string): number {
  return hasKey(standings, factionId) ? standings[factionId] : 0;
}

/** Index of the tier a standing is in. */
export function factionTierAt({ tiers }: Pick<FactionDefinition, 'tiers'>, standing: number): number {
  return Math.max(0, tiers.filter(({ at }) => at <= standing).length - 1);
}

/** Titles this standing has earned. */
export function titlesEarned({ tiers }: Pick<FactionDefinition, 'tiers'>, standing: number): string[] {
  return tiers.flatMap(({ at, cosmeticId }) => (cosmeticId !== undefined && at > 0 && at <= standing ? [cosmeticId] : []));
}

/** Why a gate stays shut for this player, or null when it is open. One that names nothing real stays shut. */
export function reputationRefusal(required: ReputationRequirement | undefined, { standings, factionOf }: ReputationContext): string | null {
  if (!required) return null;
  const faction = factionOf(required.factionId);
  const tier = faction?.tiers[required.tier];
  if (!faction || !tier) return 'Nobody can get this right now.';
  return standingWith(standings, faction.id) >= tier.at ? null : `Needs ${tier.name} with ${faction.name}.`;
}

/** What changes add up to, by faction, once each gain has cost its opponents: one step only, and before any limit. */
export function netReputation(changes: readonly ReputationChange[], factionOf: FactionOf): Map<string, number> {
  const totals = new Map<string, number>();
  const add = (to: Map<string, number>, factionId: string, amount: number) => to.set(factionId, (to.get(factionId) ?? 0) + amount);
  for (const { factionId, amount } of changes) if (factionOf(factionId)) add(totals, factionId, amount);

  const net = new Map(totals);
  for (const [factionId, gain] of totals) {
    if (gain <= 0) continue;
    for (const { factionId: rival, percent } of factionOf(factionId)!.opposes ?? []) {
      if (factionOf(rival)) add(net, rival, -Math.floor(gain * percent / 100));
    }
  }
  return net;
}

/** What one event does to a player's standings. Lists only what moved. See docs/architecture/content.md → Factions. */
export function applyReputation(standings: Standings, changes: readonly ReputationChange[], factionOf: FactionOf, source: ReputationSource): StandingChange[] {
  const moved: StandingChange[] = [];
  for (const [factionId, amount] of netReputation(changes, factionOf)) {
    const faction = factionOf(factionId)!;
    const before = standingWith(standings, factionId);
    const after = standingAfter(faction, before, amount, source);
    if (after !== before) moved.push({ factionId, before, after, tierBefore: factionTierAt(faction, before), tierAfter: factionTierAt(faction, after) });
  }
  return moved;
}

function standingAfter({ min, max, killFloor, killCap }: FactionDefinition, before: number, amount: number, source: ReputationSource): number {
  if (amount === 0) return before;
  const low = source === 'kill' ? Math.min(before, killFloor) : min;
  const high = source === 'kill' ? Math.max(before, killCap) : max;
  return Math.min(max, Math.max(min, Math.min(high, Math.max(low, before + amount))));
}
