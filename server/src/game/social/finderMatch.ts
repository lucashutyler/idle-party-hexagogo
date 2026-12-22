import { DEFAULT_FINDER_PARTY_SIZE, MAX_PARTY_SIZE, MIN_FINDER_PARTY_SIZE, validateDungeonEntry } from '@idle-party-rpg/shared';
import type { DungeonDefinition, DungeonFinderSeat } from '@idle-party-rpg/shared';

/** How long the longest-waiting player waits for a full group before a smaller one will do. */
export const FULL_GROUP_WAIT_MS = 60_000;
const CANDIDATES_PER_SEARCH = 60;
const STEPS_PER_SEARCH = 500;

export interface FinderPlayer extends DungeonFinderSeat {
  username: string;
}

/** A player or a whole party looking for a group. */
export interface FinderCandidate {
  id: string;
  since: number;
  minSize?: number;
  players: readonly FinderPlayer[];
  /** Entrances everyone in it has found and can walk to. */
  rooms: readonly string[];
}

export interface FinderMatch {
  candidates: FinderCandidate[];
  roomId: string;
}

export function finderGroupCap(dungeon: DungeonDefinition): number {
  return Math.min(MAX_PARTY_SIZE, dungeon.entryRequirements?.maxPartySize ?? MAX_PARTY_SIZE);
}

/** The fewest players a candidate goes with. */
export function wantedSize(dungeon: DungeonDefinition, minSize: number | undefined): number {
  const required = dungeon.entryRequirements?.minPartySize;
  const wanted = Math.max(minSize ?? required ?? DEFAULT_FINDER_PARTY_SIZE, required ?? 0, MIN_FINDER_PARTY_SIZE);
  return Math.min(wanted, finderGroupCap(dungeon));
}

export function groupProblem(dungeon: DungeonDefinition, players: readonly FinderPlayer[]): string | null {
  return validateDungeonEntry(dungeon, players.map(player => ({ ...player, hasRequiredItem: true })));
}

/** Why no group could ever form around these players, whoever joins them. */
export function partyProblem(dungeon: DungeonDefinition, players: readonly FinderPlayer[]): string | null {
  const cap = finderGroupCap(dungeon);
  if (cap < MIN_FINDER_PARTY_SIZE) return `${dungeon.name} is for one player at a time.`;
  if (players.length > cap) return `Your party is too large for ${dungeon.name}: it takes at most ${cap}.`;
  if (players.length === cap) return `Your party is already full for ${dungeon.name}.`;
  const { minDistinctClasses = 0, maxDistinctClasses = Infinity } = dungeon.entryRequirements ?? {};
  const classes = classesOf(players).size;
  if (classes > maxDistinctClasses || classes + cap - players.length < minDistinctClasses) return `Your party's classes don't fit the rules of ${dungeon.name}.`;
  return null;
}

/**
 * The first group to offer, from candidates in the order they started waiting. Among those who fit, a class the group
 * lacks goes first, then the longest wait.
 */
export function findGroup(dungeon: DungeonDefinition, candidates: readonly FinderCandidate[], isBlocked: (a: string, b: string) => boolean, now: number): FinderMatch | null {
  for (let i = 0; i < candidates.length; i++) {
    const match = groupAround(dungeon, candidates[i], candidates.slice(i + 1), isBlocked, now);
    if (match) return match;
  }
  return null;
}

function classesOf(players: readonly FinderPlayer[]): Set<string> {
  return new Set(players.map(player => player.className));
}

function groupAround(dungeon: DungeonDefinition, anchor: FinderCandidate, others: readonly FinderCandidate[], isBlocked: (a: string, b: string) => boolean, now: number): FinderMatch | null {
  const cap = finderGroupCap(dungeon);
  const maxClasses = dungeon.entryRequirements?.maxDistinctClasses ?? Infinity;
  const takesFewer = now - anchor.since >= FULL_GROUP_WAIT_MS;
  let stepsLeft = STEPS_PER_SEARCH;
  let best: FinderMatch | null = null;
  let bestSize = 0;

  const fits = (group: readonly FinderPlayer[], rooms: readonly string[], next: FinderCandidate): boolean =>
    group.length + next.players.length <= cap
    && next.rooms.some(room => rooms.includes(room))
    && classesOf([...group, ...next.players]).size <= maxClasses
    && !group.some(a => next.players.some(b => isBlocked(a.username, b.username)));

  /** True once a full group is found. */
  const grow = (chosen: FinderCandidate[], rooms: readonly string[], pool: readonly FinderCandidate[]): boolean => {
    const group = chosen.flatMap(candidate => candidate.players);
    const isFull = group.length === cap;
    const isEnough = chosen.length > 1 && chosen.every(candidate => group.length >= wantedSize(dungeon, candidate.minSize));
    if (isEnough && (isFull || takesFewer) && group.length > bestSize && !groupProblem(dungeon, group)) {
      best = { candidates: chosen, roomId: rooms[0] };
      bestSize = group.length;
      if (isFull) return true;
    }
    if (isFull) return false;

    const classes = classesOf(group);
    const bringsNewClass = (candidate: FinderCandidate): number => Number(candidate.players.some(player => !classes.has(player.className)));
    const next = pool.filter(candidate => fits(group, rooms, candidate)).sort((a, b) => bringsNewClass(b) - bringsNewClass(a) || a.since - b.since);
    for (let i = 0; i < next.length && stepsLeft > 0; i++) {
      stepsLeft--;
      if (grow([...chosen, next[i]], rooms.filter(room => next[i].rooms.includes(room)), next.slice(i + 1))) return true;
    }
    return false;
  };

  const pool = others.filter(candidate => fits(anchor.players, anchor.rooms, candidate)).slice(0, CANDIDATES_PER_SEARCH);
  const seats = pool.reduce((sum, candidate) => sum + candidate.players.length, anchor.players.length);
  if (!takesFewer && seats < cap) return null;
  grow([anchor], anchor.rooms, pool);
  return best;
}
