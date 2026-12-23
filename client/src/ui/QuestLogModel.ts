import type {
  CompletedQuestEntry,
  HuntObjective,
  LevelLimit,
  MainStoryStep,
  MonsterTier,
  NpcDefinition,
  QuestChainNext,
  QuestDefinition,
  QuestGuide,
  QuestObjective,
  QuestPartyRule,
  QuestProgressEntry,
  QuestReward,
  QuestScreen,
  QuestStatus,
  ServerStateMessage,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { currentStage, levelCapBinds, objectiveStage, questStageCount, questTitle, xpPaused } from '@idle-party-rpg/shared';

/** What a quest the player's finished ones opened is called; unnamed until they have found someone who hands it out. */
export function nextQuestText(next: QuestChainNext, roomName?: string): string {
  if (next.requiredLevel !== undefined) return `A new quest opens at level ${next.requiredLevel}.`;
  if (next.refusal) return `A new quest opens with better standing. ${next.refusal}`;
  if (!next.name) return 'A new quest is waiting somewhere you haven\'t found yet.';
  const who = [next.npcName, roomName].filter(Boolean).join(', ');
  return `${questTitle({ name: next.name })}: talk to ${who}`;
}

export interface CompletedQuestSummary {
  questId: string;
  lastCompletedAt: string;
  timesCompleted: number;
}

export interface NpcLocation {
  npcName: string;
  npcEmoji: string;
  roomId?: string;
  mapId?: string;
  roomName?: string;
  zoneName?: string;
  /** Set on quest-giver rows: this NPC hands out a main-story quest the player can take now. */
  main?: boolean;
}

export interface SplitQuests {
  main: QuestProgressEntry[];
  other: QuestProgressEntry[];
}

export type NpcRoom = Pick<WorldTileDefinition, 'id' | 'mapId' | 'name' | 'zoneName'>;

/** A staged quest's current step, as the cards show it. */
export interface QuestStepView {
  step: number;
  steps: number;
  text?: string;
}

const TIER_TEXT: Record<MonsterTier, string> = {
  trash: 'common monsters',
  elite: 'elite monsters',
  boss: 'bosses',
  raid: 'raid bosses',
};

// must match the weekly cooldown in canAcceptQuest (shared QuestTypes.ts)
export const WEEKLY_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

const STATUS_RANK: Record<QuestStatus, number> = {
  ready: 0,
  in_progress: 1,
  accepted: 2,
  completed: 3,
};

/** Ready-to-turn-in first, then in progress, then untouched; oldest accepted first within each. */
export function sortActiveQuests(entries: readonly QuestProgressEntry[]): QuestProgressEntry[] {
  return [...entries].sort((a, b) =>
    STATUS_RANK[a.status] - STATUS_RANK[b.status] || timeOf(a.acceptedAt) - timeOf(b.acceptedAt));
}

/** One row per quest (weekly quests repeat in the history), most recently completed first. */
export function summarizeCompletedQuests(completed: readonly CompletedQuestEntry[]): CompletedQuestSummary[] {
  const byQuest = new Map<string, CompletedQuestSummary>();
  for (const { questId, completedAt } of completed) {
    const row = byQuest.get(questId);
    if (!row) {
      byQuest.set(questId, { questId, lastCompletedAt: completedAt, timesCompleted: 1 });
      continue;
    }
    row.timesCompleted++;
    if (timeOf(completedAt) > timeOf(row.lastCompletedAt)) row.lastCompletedAt = completedAt;
  }
  return [...byQuest.values()].sort((a, b) => timeOf(b.lastCompletedAt) - timeOf(a.lastCompletedAt));
}

/** When a weekly quest completed at `lastCompletedAt` can be taken again, or null if it already can. */
export function weeklyAvailableAgainAt(lastCompletedAt: string, now: Date = new Date()): Date | null {
  const availableAt = timeOf(lastCompletedAt) + WEEKLY_COOLDOWN_MS;
  return availableAt > now.getTime() ? new Date(availableAt) : null;
}

/**
 * Every NPC that accepts the quest, with one entry per explored room it stands in.
 * An NPC whose rooms are all unexplored is still named, without a room; one placed nowhere is skipped.
 */
export function turnInLocations(
  questId: string,
  npcs: readonly NpcDefinition[],
  roomsWithNpc: (npcId: string) => readonly NpcRoom[],
  unlockedIds: ReadonlySet<string>,
): NpcLocation[] {
  const locations: NpcLocation[] = [];
  for (const npc of npcs) {
    if (!npc.questIds?.includes(questId)) continue;
    const rooms = roomsWithNpc(npc.id);
    if (rooms.length === 0) continue;
    const explored = rooms.filter(room => unlockedIds.has(room.id));
    if (explored.length === 0) {
      locations.push({ npcName: npc.name, npcEmoji: npc.emoji });
      continue;
    }
    for (const room of explored) {
      locations.push(locationIn(npc, room));
    }
  }
  return locations;
}

/**
 * Every explored room where an NPC who can hand out one of `availableQuestIds` stands: those with a
 * main-story quest first, then those on `currentMapId`.
 */
export function giverLocations(
  availableQuestIds: Iterable<string>,
  npcs: readonly NpcDefinition[],
  roomsWithNpc: (npcId: string) => readonly NpcRoom[],
  unlockedIds: ReadonlySet<string>,
  mainQuestIds: Iterable<string> = [],
  currentMapId?: string,
): NpcLocation[] {
  const available = new Set(availableQuestIds);
  if (available.size === 0) return [];
  const main = new Set([...mainQuestIds].filter(id => available.has(id)));
  const locations: NpcLocation[] = [];
  for (const npc of npcs) {
    if (!npc.questIds?.some(id => available.has(id))) continue;
    const offersMain = npc.questIds.some(id => main.has(id));
    for (const room of roomsWithNpc(npc.id)) {
      if (!unlockedIds.has(room.id)) continue;
      locations.push({ ...locationIn(npc, room), main: offersMain });
    }
  }
  return locations.sort((a, b) =>
    Number(b.main) - Number(a.main) || onMap(b, currentMapId) - onMap(a, currentMapId));
}

/** Active quests split into the main story, in the guide's order, and the rest. Without a guide everything is "other". */
export function splitMainQuests(entries: readonly QuestProgressEntry[], guide: QuestGuide | undefined): SplitQuests {
  const sorted = sortActiveQuests(entries);
  if (!guide) return { main: [], other: sorted };
  const mainIds = new Set(guide.mainQuestIds);
  const stepOrder = new Map<string, number>();
  guide.steps.forEach((step, i) => {
    if (step.status === 'active') stepOrder.set(step.questId, i);
  });
  const rank = (entry: QuestProgressEntry) => stepOrder.get(entry.questId) ?? guide.steps.length;
  const main = sorted.filter(entry => mainIds.has(entry.questId) || stepOrder.has(entry.questId));
  const other = sorted.filter(entry => !mainIds.has(entry.questId) && !stepOrder.has(entry.questId));
  return { main: main.sort((a, b) => rank(a) - rank(b)), other };
}

/** Every room a step's givers stand in, unexplored ones too: explored first, then those on `currentMapId`. */
export function stepGiverLocations(
  step: Pick<MainStoryStep, 'giverNpcIds'>,
  npcs: readonly NpcDefinition[],
  roomsWithNpc: (npcId: string) => readonly NpcRoom[],
  unlockedIds: ReadonlySet<string>,
  currentMapId?: string,
): NpcLocation[] {
  const giverIds = new Set(step.giverNpcIds ?? []);
  const explored = (loc: NpcLocation) => Number(!!loc.roomId && unlockedIds.has(loc.roomId));
  const locations: NpcLocation[] = [];
  for (const npc of npcs) {
    if (!giverIds.has(npc.id)) continue;
    for (const room of roomsWithNpc(npc.id)) locations.push(locationIn(npc, room));
  }
  return locations.sort((a, b) => explored(b) - explored(a) || onMap(b, currentMapId) - onMap(a, currentMapId));
}

/** The one upcoming step worth showing: one that lifts a level limit, else the first whose giver stands on `currentMapId`, else the first anywhere. */
export function nextStoryStep(
  guide: QuestGuide | undefined,
  roomsWithNpc: (npcId: string) => readonly NpcRoom[],
  currentMapId?: string,
): MainStoryStep | undefined {
  const upcoming = (guide?.steps ?? []).filter(step => step.status !== 'active');
  const limit = upcoming.find(step => step.status === 'available' && step.liftsLimit);
  const onThisMap = upcoming.find(step =>
    (step.giverNpcIds ?? []).some(npcId => roomsWithNpc(npcId).some(room => room.mapId === currentMapId)));
  return limit ?? onThisMap ?? upcoming[0];
}

const SCREEN_TEXT: Record<QuestScreen, { name: string; where?: string }> = {
  help: { name: 'Help', where: 'in Settings: tap your portrait' },
  codex: { name: 'the Codex', where: 'in Settings: tap your portrait' },
  quests: { name: 'the Quest Log' },
  hero: { name: 'the Hero screen' },
  map: { name: 'the Map' },
  craft: { name: 'the Craft screen' },
  party: { name: 'the Party screen' },
  settings: { name: 'Settings', where: 'tap your portrait' },
};

/** "Open Help", and with `where` "Open Help (in Settings: tap your portrait)". */
export function openScreenText(screen: QuestScreen, where = false): string {
  const text = SCREEN_TEXT[screen];
  if (!text) return 'Open a screen';
  return where && text.where ? `Open ${text.name} (${text.where})` : `Open ${text.name}`;
}

/** What a quest's level limit means for a player of `level`; '' when it holds nothing over them. */
export function levelLimitText(quest: Pick<QuestDefinition, 'levelCap' | 'repeat'>, level: number | undefined): string {
  if (level === undefined || !levelCapBinds(quest, level)) return '';
  return level >= quest.levelCap
    ? 'Your XP is paused until you turn this in.'
    : `Your XP stops at level ${quest.levelCap} until you turn this in.`;
}

/** The limit while it has XP paused, else null. */
export function pausedLimit(character: { level: number; levelLimit?: LevelLimit } | null | undefined): LevelLimit | null {
  const limit = character?.levelLimit;
  return limit && character && xpPaused(limit, character.level) ? limit : null;
}

/** "XP paused at level 3" and what lifts it. */
export function pausedLimitText(limit: LevelLimit): { title: string; fix: string } {
  return { title: `XP paused at level ${limit.level}`, fix: `Turn in "${questTitle({ name: limit.questName })}" to level up again` };
}

/** Whether turning `quest` in now would waste its XP reward. */
export function xpRewardLost(quest: { id: string; rewards: readonly QuestReward[] }, paused: LevelLimit | null): boolean {
  return !!paused && paused.questId !== quest.id && quest.rewards.some(reward => reward.kind === 'xp' && reward.amount > 0);
}

/** What a hunt objective counts, in words: "Goblin or Rat", "elite monsters in the Dig", "monsters in the Dig". */
export function huntTargetText(obj: HuntObjective, resolutions: ServerStateMessage['questResolutions']): string {
  const names = (obj.monsterIds ?? []).map(id => resolutions?.monsters[id]).filter((name): name is string => !!name);
  const what = names.length > 0 ? orList(names) : obj.tier ? TIER_TEXT[obj.tier] : 'monsters';
  const zone = obj.zoneId ? resolutions?.zones?.[obj.zoneId] : undefined;
  return zone ? `${what} in ${zone}` : what;
}

/** " — 3+ players, no hired fighters", or '' without a rule. */
export function partyRuleText(rule: QuestPartyRule | undefined): string {
  const parts: string[] = [];
  if (rule?.minPlayers && rule.minPlayers > 1) parts.push(`${rule.minPlayers}+ players`);
  if (rule?.noHires) parts.push('no hired fighters');
  return parts.length > 0 ? ` — ${parts.join(', ')}` : '';
}

/** The current step of a staged quest, or null for a quest with one step. */
export function questStepView(def: Pick<QuestDefinition, 'objectives' | 'stageTexts'>, progress: readonly number[]): QuestStepView | null {
  const steps = questStageCount(def);
  if (steps <= 1) return null;
  const step = currentStage(def, progress);
  const text = def.stageTexts?.[step - 1]?.trim();
  return { step, steps, ...(text ? { text } : {}) };
}

/** The objectives a card lists, each with its index into the quest's own list: the current step's only. */
export function stepObjectives(def: Pick<QuestDefinition, 'objectives'>, progress: readonly number[]): { obj: QuestObjective; index: number }[] {
  const step = currentStage(def, progress);
  return def.objectives.map((obj, index) => ({ obj, index })).filter(({ obj }) => objectiveStage(obj) === step);
}

/** Someone in this room has a quest the player can take now. */
export function questOfferedHere(
  state: { offeredQuestIds?: readonly string[]; availableQuestIds?: readonly string[] } | null | undefined,
): boolean {
  const available = new Set(state?.availableQuestIds ?? []);
  return (state?.offeredQuestIds ?? []).some(id => available.has(id));
}

/** "A", "A or B", "A, B or C"; past three names, "A, B or 3 more". */
function orList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  const long = names.length > 3;
  const lead = names.slice(0, long ? 2 : names.length - 1);
  return `${lead.join(', ')} or ${long ? `${names.length - 2} more` : names[names.length - 1]}`;
}

function locationIn(npc: NpcDefinition, room: NpcRoom): NpcLocation {
  return {
    npcName: npc.name,
    npcEmoji: npc.emoji,
    roomId: room.id,
    mapId: room.mapId,
    roomName: room.name,
    zoneName: room.zoneName,
  };
}

function onMap(loc: NpcLocation, mapId: string | undefined): number {
  return Number(mapId !== undefined && loc.mapId === mapId);
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}
