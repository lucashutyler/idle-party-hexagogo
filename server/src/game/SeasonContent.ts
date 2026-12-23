import { isSoldCosmetic, seasonCountProblem, seasonProblems, seasonsOverlap } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, SeasonDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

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

function problemsOf(season: SeasonDefinition, cosmetic: CosmeticLookup, others: Iterable<SeasonDefinition>): SeasonProblem[] {
  const own = seasonProblems(season);
  return own.length > 0 ? own.map(message => ({ message, fixable: false })) : [...prizeProblems(season, cosmetic), ...clashProblems(season, others)];
}

/** Everything wrong with one season in the content it would join. */
export function seasonProblemsIn(season: SeasonDefinition, cosmetic: CosmeticLookup, others: Iterable<SeasonDefinition>): string[] {
  return problemsOf(season, cosmetic, others).map(({ message }) => message);
}

export function findSeasonIssues(snapshot: ContentSnapshot): (SeasonProblem & { id: string })[] {
  const seasons = snapshot.seasons ?? [];
  const cosmetics = new Map((snapshot.cosmetics ?? []).map(cosmetic => [cosmetic?.id, cosmetic]));
  const issues = seasons.flatMap((season, index) => {
    const id = String(season?.id ?? `#${index}`);
    return problemsOf(season, cosmeticId => cosmetics.get(cosmeticId), seasons.slice(0, index)).map(({ message, fixable }) => ({ id, message: `Season '${id}': ${message}`, fixable }));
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

/** Why a cosmetic can't be saved while a season gives it, or null. */
export function givenCosmeticProblem(cosmetic: CosmeticDefinition, seasons: Iterable<SeasonDefinition>): string | null {
  const season = isSoldCosmetic(cosmetic) ? seasonGiving(cosmetic.id, seasons) : undefined;
  return season ? `Cannot make this a ${cosmetic.kind}: season "${season.name}" gives it, and seasons can give only titles and badges.` : null;
}

/** Why a cosmetic can't be deleted, or null. */
export function deletedPrizeProblem(cosmeticId: string, seasons: Iterable<SeasonDefinition>): string | null {
  const season = seasonGiving(cosmeticId, seasons);
  return season ? `Cannot delete: cosmetic is a prize of season "${season.name}".` : null;
}
