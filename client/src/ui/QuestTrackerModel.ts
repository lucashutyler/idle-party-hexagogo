import type {
  LevelLimit,
  MainStoryStep,
  NpcDefinition,
  QuestDefinition,
  QuestObjective,
  QuestProgressEntry,
  ServerStateMessage,
  WorldMapMeta,
} from '@idle-party-rpg/shared';
import { getObjectiveTarget, nextObjectiveIndex, questTitle } from '@idle-party-rpg/shared';
import {
  huntTargetText,
  openScreenText,
  pausedLimit,
  pausedLimitText,
  splitMainQuests,
  stepGiverLocations,
  turnInLocations,
  type NpcRoom,
} from './QuestLogModel';

export type TrackerAction =
  | { type: 'room'; roomId: string }
  | { type: 'npc'; npcId: string }
  | { type: 'log' };

/** The one goal shown under the Battle header. See docs/architecture/client.md → Battle tracker. */
export interface TrackerLine {
  /** `paused`: XP is paused, and this is the quest that lifts it. */
  kind: 'main' | 'here' | 'paused';
  title: string;
  detail: string;
  /** Progress such as "9/15"; kept whole when the detail is cut short. */
  count?: string;
  action: TrackerAction;
}

export interface TrackerLookups {
  getAllNpcs(): readonly NpcDefinition[];
  getNpc(id: string): NpcDefinition | undefined;
  getRoomsWithNpc(npcId: string): readonly NpcRoom[];
  getTileByGuid(id: string): NpcRoom | undefined;
  getMaps(): readonly WorldMapMeta[];
  /** Maps the player can open from the tracker besides the party's own. */
  viewableMapIds?(unlockedIds: readonly string[]): ReadonlySet<string>;
}

type TrackerState = Pick<
  ServerStateMessage,
  'activeQuests' | 'questDefinitions' | 'questResolutions' | 'questGuide' | 'offeredQuestIds' | 'availableQuestIds'
  | 'questGiverNpcId' | 'currentMapId' | 'unlocked'
> & { character?: { level: number; levelLimit?: LevelLimit } | null };

/** The quest that lifts a pause on XP, else the player's most pressing main-story goal, else a quest someone in this room offers; null when there's none. */
export function trackerLine(state: TrackerState | null | undefined, lookups: TrackerLookups): TrackerLine | null {
  if (!state) return null;
  const guide = state.questGuide;
  const defs = state.questDefinitions ?? {};
  const paused = pausedLimit(state.character);
  if (paused) return pausedLine(paused, state, lookups);

  const main = splitMainQuests(state.activeQuests ?? [], guide).main.filter(entry => defs[entry.questId]);

  const ready = main.find(entry => entry.status === 'ready');
  if (ready) return turnInLine(defs[ready.questId], state, lookups);

  for (const entry of main) {
    const line = objectiveLine(entry, defs[entry.questId], state, lookups);
    if (line) return line;
  }

  const available = guide?.steps.find(step => step.status === 'available');
  if (available) return talkLine(available, state, lookups);

  const levelLocked = guide?.steps.find(step => step.status === 'needs_level');
  if (levelLocked) {
    const level = levelLocked.requiredLevel ? `Reach level ${levelLocked.requiredLevel}` : 'Level up to continue';
    return { kind: 'main', title: questTitle(levelLocked), detail: level, action: { type: 'log' } };
  }

  return hereLine(state, lookups);
}

function pausedLine(limit: LevelLimit, state: TrackerState, lookups: TrackerLookups): TrackerLine {
  const defs = state.questDefinitions ?? {};
  for (const step of (state.questGuide?.steps ?? []).filter(s => s.liftsLimit)) {
    const entry = (state.activeQuests ?? []).find(active => active.questId === step.questId);
    const def = defs[step.questId];
    let line: TrackerLine | null = null;
    if (entry && def) line = entry.status === 'ready' ? turnInLine(def, state, lookups) : objectiveLine(entry, def, state, lookups);
    else if (step.status === 'available') line = talkLine(step, state, lookups);
    if (line) return { ...line, kind: 'paused' };
  }
  return { kind: 'paused', title: questTitle({ name: limit.questName }), detail: pausedLimitText(limit).title, action: { type: 'log' } };
}

function turnInLine(def: QuestDefinition, state: TrackerState, lookups: TrackerLookups): TrackerLine {
  const title = questTitle(def);
  const giverHere = state.questGiverNpcId ? lookups.getNpc(state.questGiverNpcId) : undefined;
  if (giverHere?.questIds?.includes(def.id)) {
    return { kind: 'main', title, detail: `Turn in to ${giverHere.name}`, action: { type: 'npc', npcId: giverHere.id } };
  }
  const locations = turnInLocations(def.id, lookups.getAllNpcs(), id => lookups.getRoomsWithNpc(id), new Set(state.unlocked ?? []));
  const onThisMap = locations.find(loc => loc.roomId && loc.mapId === state.currentMapId);
  if (onThisMap?.roomId) {
    return { kind: 'main', title, detail: `Turn in to ${onThisMap.npcName}`, action: { type: 'room', roomId: onThisMap.roomId } };
  }
  const elsewhere = locations[0];
  if (!elsewhere) return { kind: 'main', title, detail: 'Ready to turn in', action: { type: 'log' } };
  return { kind: 'main', title, detail: `Turn in to ${elsewhere.npcName}${onMapText(elsewhere.mapId, lookups)}`, action: { type: 'log' } };
}

function objectiveLine(
  entry: QuestProgressEntry,
  def: QuestDefinition,
  state: TrackerState,
  lookups: TrackerLookups,
): TrackerLine | null {
  const index = nextObjectiveIndex(def, entry.progress);
  if (index < 0) return null;
  const objective = def.objectives[index];
  const title = questTitle(def);
  const { detail, count } = objectiveShort(objective, entry.progress[index] ?? 0, state);
  if (objective.kind !== 'visit') return { kind: 'main', title, detail, count, action: { type: 'log' } };

  const room = lookups.getTileByGuid(objective.tileId);
  const action: TrackerAction = { type: 'room', roomId: objective.tileId };
  if (room?.mapId === state.currentMapId) return { kind: 'main', title, detail, action };
  const viewable = !!room && !!lookups.viewableMapIds?.(state.unlocked ?? []).has(room.mapId);
  return { kind: 'main', title, detail: `${detail}${onMapText(room?.mapId, lookups)}`, action: viewable ? action : { type: 'log' } };
}

function talkLine(step: MainStoryStep, state: TrackerState, lookups: TrackerLookups): TrackerLine {
  const title = questTitle(step);
  const giverHere = state.questGiverNpcId && step.giverNpcIds?.includes(state.questGiverNpcId)
    ? lookups.getNpc(state.questGiverNpcId)
    : undefined;
  if (giverHere) return { kind: 'main', title, detail: `Talk to ${giverHere.name}`, action: { type: 'npc', npcId: giverHere.id } };

  const npcs = lookups.getAllNpcs();
  const where = stepGiverLocations(step, npcs, id => lookups.getRoomsWithNpc(id), new Set(state.unlocked ?? []), state.currentMapId)[0];
  const npcName = where?.npcName ?? npcs.find(npc => step.giverNpcIds?.includes(npc.id))?.name;
  const talk = npcName ? `Talk to ${npcName}` : 'Find who offers it';
  if (where?.roomId && where.mapId === state.currentMapId) return { kind: 'main', title, detail: talk, action: { type: 'room', roomId: where.roomId } };
  return { kind: 'main', title, detail: `${talk}${onMapText(where?.mapId, lookups)}`, action: { type: 'log' } };
}

function hereLine(state: TrackerState, lookups: TrackerLookups): TrackerLine | null {
  const available = new Set(state.availableQuestIds ?? []);
  if (!state.questGiverNpcId || !(state.offeredQuestIds ?? []).some(id => available.has(id))) return null;
  const npc = lookups.getNpc(state.questGiverNpcId);
  if (!npc) return null;
  return { kind: 'here', title: `${npc.name} has work for you`, detail: '', action: { type: 'npc', npcId: npc.id } };
}

/** One line's worth: "Goblin" + "9/15", "elite monsters in Vale" + "3/50", "Pelt" + "0/1", "Visit Old Mill". */
export function objectiveShort(
  objective: QuestObjective,
  progress: number,
  state: Pick<TrackerState, 'questResolutions'>,
): { detail: string; count?: string } {
  const resolutions = state.questResolutions;
  if (objective.kind === 'visit') {
    const tile = resolutions?.tiles[objective.tileId];
    return { detail: `Visit ${tile?.name || (tile?.zoneName ? `a room in ${tile.zoneName}` : 'a room')}` };
  }
  if (objective.kind === 'open') return { detail: openScreenText(objective.screen) };
  const target = getObjectiveTarget(objective);
  const count = `${Math.min(progress, target)}/${target}`;
  if (objective.kind === 'kill') return { detail: resolutions?.monsters[objective.monsterId] ?? 'Monster', count };
  if (objective.kind === 'hunt') return { detail: huntTargetText(objective, resolutions), count };
  if (objective.kind === 'clear') return { detail: `Clear ${resolutions?.dungeons?.[objective.dungeonId] ?? 'a dungeon'}`, count };
  return { detail: resolutions?.items[objective.itemId] ?? 'Item', count };
}

function onMapText(mapId: string | undefined, lookups: TrackerLookups): string {
  const name = mapId ? lookups.getMaps().find(map => map.id === mapId)?.name : undefined;
  if (!name) return '';
  return /^the\s/i.test(name) ? ` on ${name} map` : ` on the ${name} map`;
}
