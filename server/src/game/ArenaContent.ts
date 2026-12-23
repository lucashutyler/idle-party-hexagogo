import { arenaCountProblem, arenaProblems, isSoldCosmetic, nextStart, currentOccurrence } from '@idle-party-rpg/shared';
import type { ArenaDefinition, CosmeticDefinition, SeasonDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** Cosmetic ids that tournaments under way would give or still owe, each with the tournament's name. */
export type ArenaPrizesInPlay = () => ReadonlyMap<string, string>;

interface ArenaProblem {
  message: string;
  /** `removeBrokenLinks` clears it. */
  fixable: boolean;
}

function problemsOf(arena: ArenaDefinition, cosmetic: (id: string) => CosmeticDefinition | undefined): ArenaProblem[] {
  const own = arenaProblems(arena);
  if (own.length > 0) return own.map(message => ({ message, fixable: false }));
  return prizesOf(arena).flatMap(({ tournament, id }): ArenaProblem[] => {
    const prize = cosmetic(id);
    if (!prize) return [{ message: `tournament '${tournament}' gives unknown cosmetic '${id}'.`, fixable: true }];
    return isSoldCosmetic(prize) ? [{ message: `tournament '${tournament}' gives '${id}', a ${prize.kind}; a tournament can give only titles and badges.`, fixable: false }] : [];
  });
}

function prizesOf({ tournaments = [] }: ArenaDefinition): { tournament: string; id: string }[] {
  return tournaments.flatMap(({ name, rewards = [] }) => rewards.flatMap(({ cosmeticIds }) => cosmeticIds.map(id => ({ tournament: name, id }))));
}

/** Everything wrong with one arena in the content it would join. */
export function arenaProblemsIn(arena: ArenaDefinition, cosmetic: (id: string) => CosmeticDefinition | undefined): string[] {
  return problemsOf(arena, cosmetic).map(({ message }) => message);
}

export function findArenaIssues({ arenas = [], cosmetics = [] }: ContentSnapshot): (ArenaProblem & { id: string })[] {
  const known = new Map(cosmetics.map(cosmetic => [cosmetic?.id, cosmetic]));
  const seen = new Set<string>();
  const issues = arenas.flatMap((arena, index) => {
    const id = String(arena?.id ?? `#${index}`);
    const twice = seen.has(id) ? [{ message: 'has the same id as another arena.', fixable: false }] : [];
    seen.add(id);
    return [...twice, ...problemsOf(arena, cosmeticId => known.get(cosmeticId))].map(({ message, fixable }) => ({ id, message: `Arena '${id}': ${message}`, fixable }));
  });
  const tooMany = arenaCountProblem(arenas.length);
  return tooMany ? [...issues, { id: '', message: tooMany, fixable: false }] : issues;
}

/** Drops tournament prizes that no longer exist, and places left without any. Returns how many prizes went. */
export function dropUnknownArenaPrizes({ tournaments = [] }: ArenaDefinition, known: ReadonlySet<string>): number {
  let removed = 0;
  for (const tournament of tournaments) {
    if (!tournament.rewards) continue;
    for (const reward of tournament.rewards) {
      const kept = reward.cosmeticIds.filter(id => known.has(id));
      removed += reward.cosmeticIds.length - kept.length;
      reward.cosmeticIds = kept;
    }
    tournament.rewards = tournament.rewards.filter(({ cosmeticIds }) => cosmeticIds.length > 0);
  }
  return removed;
}

function tournamentGiving(cosmeticId: string, arenas: readonly ArenaDefinition[], inPlay?: ArenaPrizesInPlay): string | undefined {
  const given = arenas.filter(arena => arenaProblems(arena).length === 0).flatMap(prizesOf).find(({ id }) => id === cosmeticId);
  return given?.tournament ?? inPlay?.().get(cosmeticId);
}

/** Why a cosmetic can't be saved while a tournament gives it, or null. Pass `inPlay` for live content. */
export function wonCosmeticProblem(cosmetic: CosmeticDefinition, arenas: readonly ArenaDefinition[], inPlay?: ArenaPrizesInPlay): string | null {
  const tournament = isSoldCosmetic(cosmetic) ? tournamentGiving(cosmetic.id, arenas, inPlay) : undefined;
  return tournament === undefined ? null : `Cannot make this a ${cosmetic.kind}: arena tournament "${tournament}" gives it, and tournaments can give only titles and badges.`;
}

/** Why a cosmetic can't be deleted, or null. Pass `inPlay` for live content. */
export function deletedArenaPrizeProblem(cosmeticId: string, arenas: readonly ArenaDefinition[], inPlay?: ArenaPrizesInPlay): string | null {
  const tournament = tournamentGiving(cosmeticId, arenas, inPlay);
  return tournament === undefined ? null : `Cannot delete: cosmetic is a prize of arena tournament "${tournament}".`;
}

/** Why an arena can't be deleted, or null. */
export function deletedArenaProblem(arenaId: string, seasons: Iterable<SeasonDefinition>): string | null {
  const season = [...seasons].find(({ ladders }) => Array.isArray(ladders) && ladders.some(({ board }) => board?.kind === 'arena' && board.arenaId === arenaId));
  return season ? `Cannot delete: season "${season.name}" has a ladder of this arena. Close the arena instead, or take the ladder out first.` : null;
}

/** Prizes of tournaments under way that this version doesn't have, or has as something a tournament can't give. */
export function arenaPrizesLost({ cosmetics = [] }: ContentSnapshot, inPlay: ArenaPrizesInPlay): { id: string }[] {
  const wearable = new Set(cosmetics.filter(cosmetic => !isSoldCosmetic(cosmetic)).map(({ id }) => id));
  return [...inPlay().keys()].filter(id => !wearable.has(id)).map(id => ({ id }));
}

/** What a deploy that has happened did to arenas, in plain words. */
export function arenaWarnings(deployed: ContentSnapshot, inPlay: ArenaPrizesInPlay): string[] {
  const unlisted = arenaPrizesLost(deployed, inPlay).filter(({ id }) => tournamentGiving(id, deployed.arenas ?? []) === undefined);
  return [
    ...findArenaIssues(deployed).map(({ message }) => message),
    ...unlisted.map(({ id }) => `Arena tournament "${inPlay().get(id)}" gives cosmetic '${id}', which this version lacks or sells, so its winners get nothing they can wear.`),
  ];
}

export function hasPastTournament({ tournaments = [] }: ArenaDefinition, now: number): boolean {
  return tournaments.some(({ schedule }) => currentOccurrence(schedule, now) === null && nextStart(schedule, now) === null);
}
