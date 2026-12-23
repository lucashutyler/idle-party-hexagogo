import { MAX_SEASON_LEVEL, isSoldCosmetic, seasonBracketOf, seasonCountProblem, seasonProblems, seasonsOverlap } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, SeasonDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** Cosmetic ids that the season under way would give with these seasons as content, each with its name. */
export type PrizesInPlay = (seasons: Iterable<SeasonDefinition>) => ReadonlyMap<string, string>;

type CosmeticLookup = (id: string) => CosmeticDefinition | undefined;

interface SeasonProblem {
  message: string;
  /** `removeBrokenLinks` clears it. */
  fixable: boolean;
}

function prizeProblems({ ladders }: SeasonDefinition, cosmetic: CosmeticLookup): SeasonProblem[] {
  return ladders.flatMap(({ name, rewards }) => rewards.flatMap(({ cosmeticIds }) => cosmeticIds.flatMap((id): SeasonProblem[] => {
    const prize = cosmetic(id);
    if (!prize) return [{ message: `ladder '${name}' gives unknown cosmetic '${id}'.`, fixable: true }];
    return isSoldCosmetic(prize) ? [{ message: `ladder '${name}' gives '${id}', a ${prize.kind}; a season can give only titles and badges.`, fixable: false }] : [];
  })));
}

function clashProblems(season: SeasonDefinition, others: Iterable<SeasonDefinition>): SeasonProblem[] {
  return [...others]
    .filter(other => other.id !== season.id && seasonProblems(other).length === 0 && seasonsOverlap(season.schedule, other.schedule))
    .map(other => ({ message: `runs at the same time as '${other.id}'. A quarterly season is always on, so no other can stand beside it.`, fixable: false }));
}

function arenaBoardProblems({ ladders }: SeasonDefinition, arenaIds: ReadonlySet<string>): SeasonProblem[] {
  return ladders.flatMap(({ name, board }) => (board.kind === 'arena' && !arenaIds.has(board.arenaId)
    ? [{ message: `ladder '${name}' is for unknown arena '${board.arenaId}'.`, fixable: false }] : []));
}

function problemsOf(season: SeasonDefinition, cosmetic: CosmeticLookup, arenaIds: ReadonlySet<string>, others: Iterable<SeasonDefinition>): SeasonProblem[] {
  const own = seasonProblems(season);
  return own.length > 0 ? own.map(message => ({ message, fixable: false })) : [...prizeProblems(season, cosmetic), ...arenaBoardProblems(season, arenaIds), ...clashProblems(season, others)];
}

/** Everything wrong with one season in the content it would join. */
export function seasonProblemsIn(season: SeasonDefinition, cosmetic: CosmeticLookup, arenaIds: ReadonlySet<string>, others: Iterable<SeasonDefinition>): string[] {
  return problemsOf(season, cosmetic, arenaIds, others).map(({ message }) => message);
}

export function findSeasonIssues(snapshot: ContentSnapshot): (SeasonProblem & { id: string })[] {
  const seasons = snapshot.seasons ?? [];
  const cosmetics = new Map((snapshot.cosmetics ?? []).map(cosmetic => [cosmetic?.id, cosmetic]));
  const arenaIds = new Set((snapshot.arenas ?? []).map(arena => arena?.id));
  const issues = seasons.flatMap((season, index) => {
    const id = String(season?.id ?? `#${index}`);
    return problemsOf(season, cosmeticId => cosmetics.get(cosmeticId), arenaIds, seasons.slice(0, index)).map(({ message, fixable }) => ({ id, message: `Season '${id}': ${message}`, fixable }));
  });
  const tooMany = seasonCountProblem(seasons.length);
  return tooMany ? [...issues, { id: '', message: tooMany, fixable: false }] : issues;
}

/** Drops prizes that no longer exist, and places left without any. Returns how many prizes went. */
export function dropUnknownPrizes({ ladders }: SeasonDefinition, known: ReadonlySet<string>): number {
  let removed = 0;
  for (const ladder of ladders) {
    for (const reward of ladder.rewards) {
      const kept = reward.cosmeticIds.filter(id => known.has(id));
      removed += reward.cosmeticIds.length - kept.length;
      reward.cosmeticIds = kept;
    }
    ladder.rewards = ladder.rewards.filter(({ cosmeticIds }) => cosmeticIds.length > 0);
  }
  return removed;
}

function seasonGiving(cosmeticId: string, seasons: Iterable<SeasonDefinition>): SeasonDefinition | undefined {
  return [...seasons].find(season => seasonProblems(season).length === 0
    && season.ladders.some(({ rewards }) => rewards.some(({ cosmeticIds }) => cosmeticIds.includes(cosmeticId))));
}

/** Why a cosmetic can't be saved while a season gives it, or null. Pass `inPlay` for live content. */
export function givenCosmeticProblem(cosmetic: CosmeticDefinition, seasons: readonly SeasonDefinition[], inPlay?: PrizesInPlay): string | null {
  if (!isSoldCosmetic(cosmetic)) return null;
  const season = seasonGiving(cosmetic.id, seasons)?.name ?? inPlay?.(seasons).get(cosmetic.id);
  return season === undefined ? null : `Cannot make this a ${cosmetic.kind}: season "${season}" gives it, and seasons can give only titles and badges.`;
}

/** Why a cosmetic can't be deleted, or null. Pass `inPlay` for live content. */
export function deletedPrizeProblem(cosmeticId: string, seasons: readonly SeasonDefinition[], inPlay?: PrizesInPlay): string | null {
  const given = seasonGiving(cosmeticId, seasons)?.name;
  if (given !== undefined) return `Cannot delete: cosmetic is a prize of season "${given}".`;
  const running = inPlay?.(seasons).get(cosmeticId);
  return running === undefined ? null : `Cannot delete: season "${running}" is still running or paying out, and cosmetic is one of its prizes.`;
}

/** Prizes of the season under way that this version doesn't have, or has as something a season can't give. */
export function prizesLost({ seasons = [], cosmetics = [] }: ContentSnapshot, inPlay: PrizesInPlay): { id: string }[] {
  const wearable = new Set(cosmetics.filter(cosmetic => !isSoldCosmetic(cosmetic)).map(({ id }) => id));
  return [...inPlay(seasons).keys()].filter(id => !wearable.has(id)).map(id => ({ id }));
}

/** What a deploy that has happened did to seasons, in plain words. */
export function seasonWarnings(deployed: ContentSnapshot, inPlay: PrizesInPlay): string[] {
  const unlisted = prizesLost(deployed, inPlay).filter(({ id }) => !seasonGiving(id, deployed.seasons ?? []));
  return [
    ...findSeasonIssues(deployed).map(({ message }) => message),
    ...unlisted.map(({ id }) => `The season under way gives cosmetic '${id}', which this version lacks or sells, so its winners get nothing they can wear.`),
  ];
}

export function isPastSeason({ schedule }: SeasonDefinition, now: number): boolean {
  return schedule.kind === 'once' && Date.parse(schedule.endsAt) <= now;
}

export function givesNothing({ ladders }: SeasonDefinition): boolean {
  return ladders.every(({ rewards }) => rewards.length === 0);
}

/** Players at some level score on none of its ladders of players, though it has some. */
export function leavesLevelsOut({ ladders }: SeasonDefinition): boolean {
  return ladders.some(({ board }) => board.kind === 'player_xp')
    && Array.from({ length: MAX_SEASON_LEVEL }, (_, i) => i + 1).some(level => !seasonBracketOf(ladders, level));
}
