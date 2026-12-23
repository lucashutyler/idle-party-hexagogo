import {
  MAX_WORLD_EVENT_MINUTES, bossCountProblem, bossScheduleProblems, effectiveMonsterLevel, encounterMonsterIds, isBossEncounter, isGuildHallType, isTileTraversable, schedulesOverlap, xpForNextLevel,
} from '@idle-party-rpg/shared';
import type { BossSchedule, EncounterDefinition, MonsterDefinition, TileTypeDefinition, WorldData, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import type { SavedBossNotice } from './GameStateStore.js';
import type { ContentSnapshot } from './VersionStore.js';

const SHORT_WINDOW_MINUTES = 30;
const MINUTE_MS = 60_000;

/** The content a schedule points into. */
export interface BossWorld {
  world: Pick<WorldData, 'defaultMapId' | 'startTile'>;
  room(id: string): WorldTileDefinition | undefined;
  tileType(id: string): TileTypeDefinition | undefined;
  encounter(id: string): EncounterDefinition | undefined;
  monsters: Readonly<Record<string, MonsterDefinition>>;
  hasItem(id: string): boolean;
}

export function bossWorldOf(content: Pick<ContentStore, 'getWorld' | 'getTileById' | 'getTileType' | 'getEncounter' | 'getAllMonsters' | 'getItem'>): BossWorld {
  return {
    world: content.getWorld(),
    room: id => content.getTileById(id),
    tileType: id => content.getTileType(id),
    encounter: id => content.getEncounter(id),
    monsters: content.getAllMonsters(),
    hasItem: id => content.getItem(id) !== undefined,
  };
}

function bossWorldIn(snapshot: ContentSnapshot): BossWorld {
  const byId = <T extends { id: string }>(list: readonly T[] | undefined) => new Map((list ?? []).map(entry => [entry.id, entry]));
  const rooms = byId(snapshot.world.tiles);
  const types = byId(snapshot.tileTypes);
  const encounters = byId(snapshot.encounters);
  const items = byId(snapshot.items);
  return {
    world: snapshot.world,
    room: id => rooms.get(id),
    tileType: id => types.get(id),
    encounter: id => encounters.get(id),
    monsters: Object.fromEntries(byId(snapshot.monsters)),
    hasItem: id => items.has(id),
  };
}

/** Why no timed boss may rise in this room, or null. Rooms that must stay safe belong here. */
function bossRoomProblem(room: WorldTileDefinition, { world, tileType }: BossWorld): string | null {
  if (!isTileTraversable(room.type, tileType(room.type))) return `names room '${room.name}', which can't be walked into.`;
  if (isGuildHallType(tileType(room.type))) return `names room '${room.name}', which is a guild hall.`;
  const isStart = room.mapId === world.defaultMapId && room.col === world.startTile.col && room.row === world.startTile.row;
  return isStart ? `names room '${room.name}', where new players start.` : null;
}

/** What keeps a boss from being fought at all. */
export function bossPlaceProblems({ tileId, encounterId }: Pick<BossSchedule, 'tileId' | 'encounterId'>, content: BossWorld): string[] {
  const problems: string[] = [];
  const room = content.room(tileId);
  const wrongRoom = room ? bossRoomProblem(room, content) : `names unknown room '${tileId}'.`;
  if (wrongRoom) problems.push(wrongRoom);
  const encounter = content.encounter(encounterId);
  if (!encounter) problems.push(`names unknown encounter '${encounterId}'.`);
  else if (!isBossEncounter(encounter, content.monsters)) problems.push(`names encounter '${encounterId}', which can come without a boss or raid monster.`);
  return problems;
}

/** `removeBrokenLinks` drops a reward whose item is gone. */
function rewardLinkProblems(boss: BossSchedule, content: BossWorld): string[] {
  return (boss.rewards ?? []).flatMap(({ itemId }, index) => (content.hasItem(itemId) ? [] : [`reward ${index + 1} names unknown item '${itemId}'.`]));
}

function clashProblems(boss: BossSchedule, others: Iterable<BossSchedule>): string[] {
  const problems: string[] = [];
  for (const other of others) {
    if (other.id === boss.id || other.tileId !== boss.tileId || bossScheduleProblems(other).length > 0) continue;
    if (schedulesOverlap(boss.schedule, other.schedule)) problems.push(`is up at the same time as '${other.id}' in the same room.`);
  }
  return problems;
}

/** Everything wrong with one schedule in the content it would join. */
export function bossProblemsIn(boss: BossSchedule, content: BossWorld, others: Iterable<BossSchedule>): string[] {
  const problems = bossScheduleProblems(boss);
  return problems.length > 0 ? problems : [...bossPlaceProblems(boss, content), ...rewardLinkProblems(boss, content), ...clashProblems(boss, others)];
}

export function findBossIssues(snapshot: ContentSnapshot): { id: string; message: string; fixable: boolean }[] {
  const bosses = snapshot.bossSchedules ?? [];
  if (bosses.length === 0) return [];
  const content = bossWorldIn(snapshot);
  const issues: { id: string; message: string; fixable: boolean }[] = [];
  bosses.forEach((boss, index) => {
    const id = String(boss?.id ?? `#${index}`);
    // Each clashing pair is told once, about the later one.
    const add = (problems: string[], fixable: boolean) => { for (const problem of problems) issues.push({ id, message: `Timed boss '${id}' ${problem}`, fixable }); };
    const wrong = bossScheduleProblems(boss);
    add(wrong, false);
    if (wrong.length > 0) return;
    add([...bossPlaceProblems(boss, content), ...clashProblems(boss, bosses.slice(0, index))], false);
    add(rewardLinkProblems(boss, content), true);
  });
  const tooMany = bossCountProblem(bosses.length);
  if (tooMany) issues.push({ id: bosses[bosses.length - 1].id, message: tooMany, fixable: false });
  return issues;
}

/**
 * A save's claims: boss id → the start of the last appearance that paid. A boss that is gone keeps its claim for as
 * long as one appearance can last, because a deploy may bring it back.
 */
export function restoreBossClaims(saved: unknown, bosses: Readonly<Record<string, BossSchedule>>, now: number): Map<string, number> {
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return new Map();
  const known = new Set(Object.keys(bosses));
  const oldest = now - MAX_WORLD_EVENT_MINUTES * MINUTE_MS;
  return new Map(Object.entries(saved as Record<string, unknown>).filter((claim): claim is [string, number] =>
    typeof claim[1] === 'number' && Number.isFinite(claim[1]) && (known.has(claim[0]) || claim[1] > oldest)));
}

/** How long a player's save remembers a boss notification: longer than one can be ahead of its boss. */
export const BOSS_NOTICE_MEMORY_MS = 24 * 60 * MINUTE_MS;

export function restoreBossNotices(saved: unknown, now: number): Map<string, SavedBossNotice> {
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return new Map();
  return recentBossNotices(Object.entries(saved as Record<string, Partial<SavedBossNotice> | null>).flatMap(([id, notice]) =>
    (typeof notice?.at === 'number' && Number.isFinite(notice.at) ? [[id, { at: notice.at, ...(notice.held === true ? { held: true as const } : {}) }] as const] : [])), now);
}

export function recentBossNotices(notices: Iterable<readonly [string, SavedBossNotice]>, now: number): Map<string, SavedBossNotice> {
  return new Map([...notices].filter(([, { at }]) => at > now - BOSS_NOTICE_MEMORY_MS));
}

export const bossInRoom = (bosses: Iterable<BossSchedule>, tileId: string) => find(bosses, boss => boss.tileId === tileId);
export const bossWithEncounter = (bosses: Iterable<BossSchedule>, encounterId: string) => find(bosses, boss => boss.encounterId === encounterId);
export const bossRewarding = (bosses: Iterable<BossSchedule>, itemId: string) => find(bosses, boss => !!boss.rewards?.some(entry => entry.itemId === itemId));

function find(bosses: Iterable<BossSchedule>, matches: (boss: BossSchedule) => boolean): BossSchedule | undefined {
  for (const boss of bosses) if (matches(boss)) return boss;
  return undefined;
}

/** Bosses few players could catch. */
export function shortBosses(bosses: readonly BossSchedule[]): BossSchedule[] {
  return bosses.filter(({ schedule }) => {
    const minutes = schedule.kind === 'once' ? (Date.parse(schedule.endsAt) - Date.parse(schedule.startsAt)) / MINUTE_MS : schedule.durationMinutes;
    return minutes < SHORT_WINDOW_MINUTES;
  });
}

/** Bosses whose XP alone is worth more than a level to a player of the boss's level. */
export function bossesWithBigXp(bosses: readonly BossSchedule[], monsters: readonly MonsterDefinition[], encounters: readonly EncounterDefinition[]): BossSchedule[] {
  const monstersById = Object.fromEntries(monsters.map(monster => [monster.id, monster]));
  const encountersById = Object.fromEntries(encounters.map(encounter => [encounter.id, encounter]));
  return bosses.filter(({ encounterId, rewardXp = 0 }) => {
    const levels = encounterMonsterIds(encounterId, monstersById, encountersById).map(id => effectiveMonsterLevel(monstersById[id]).level);
    return levels.length > 0 && rewardXp > xpForNextLevel(Math.max(...levels));
  });
}
