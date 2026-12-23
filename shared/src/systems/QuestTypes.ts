import { reputationRefusal } from './FactionTypes.js';
import type { ReputationChange, ReputationContext, ReputationRequirement } from './FactionTypes.js';
import type { MonsterTier } from './MonsterTypes.js';

// --- Quest types ---

export type QuestStatus = 'accepted' | 'in_progress' | 'ready' | 'completed';

/** Quest scope: solo (only own actions count) or party_shared (any member's action credits the party). */
export type QuestScope = 'solo' | 'party_shared';

export type QuestRepeat = 'once' | 'weekly';

/** Who must be in the fight for a kill to count. */
export interface QuestPartyRule {
  /** At least this many players; hired fighters don't count. */
  minPlayers?: number;
  /** No hired fighter may be in the fight. */
  noHires?: boolean;
}

interface ObjectiveStep {
  /** 1-based step of a staged quest. It counts only once every earlier step is done. Default 1. */
  stage?: number;
}

/** Kill objective — kill `count` of `monsterId`. */
export interface KillObjective extends ObjectiveStep {
  kind: 'kill';
  monsterId: string;
  count: number;
  party?: QuestPartyRule;
}

/** Hunt objective — kill `count` monsters that pass every filter given. Needs at least one filter. */
export interface HuntObjective extends ObjectiveStep {
  kind: 'hunt';
  count: number;
  /** Any of these monsters. A prop counts only when it is named here. */
  monsterIds?: string[];
  tier?: MonsterTier;
  /** Only kills in a room of this zone; never on a dungeon floor. */
  zoneId?: string;
  party?: QuestPartyRule;
}

/** Collect objective — own `count` of `itemId` (checked dynamically against inventory). */
export interface CollectObjective extends ObjectiveStep {
  kind: 'collect';
  itemId: string;
  count: number;
}

/** Visit objective — set foot on `tileId`. Always count: 1. */
export interface VisitObjective extends ObjectiveStep {
  kind: 'visit';
  tileId: string;
}

/** Clear objective — finish `count` runs of `dungeonId`. */
export interface ClearObjective extends ObjectiveStep {
  kind: 'clear';
  dungeonId: string;
  count: number;
}

/** The screens a quest can ask a player to open. */
export const QUEST_SCREENS = ['help', 'codex', 'quests', 'hero', 'map', 'craft', 'party', 'settings'] as const;
export type QuestScreen = typeof QUEST_SCREENS[number];

/** Open objective — open `screen` once. Only the player, at the game, can do it. Always count: 1. */
export interface OpenObjective extends ObjectiveStep {
  kind: 'open';
  screen: QuestScreen;
}

export type QuestObjective = KillObjective | HuntObjective | CollectObjective | VisitObjective | ClearObjective | OpenObjective;

/** One monster of a won fight, as quests see it. */
export interface QuestKill {
  monsterId: string;
  tier: MonsterTier;
  passive?: boolean;
  /** The room's zone; absent on a dungeon floor. */
  zoneId?: string;
  players: number;
  hires: number;
}

export interface XpReward { kind: 'xp'; amount: number; }
export interface GoldReward { kind: 'gold'; amount: number; }
export interface ItemReward { kind: 'item'; itemId: string; quantity: number; }
/** Teaches a recipe that has to be learned. */
export interface RecipeReward { kind: 'recipe'; recipeId: string; }
/** Standing with a faction, gained or lost. */
export interface ReputationReward extends ReputationChange { kind: 'reputation'; }

export type QuestReward = XpReward | GoldReward | ItemReward | RecipeReward | ReputationReward;

export interface QuestDefinition {
  id: string;
  name: string;
  description: string;
  scope: QuestScope;
  objectives: QuestObjective[];
  rewards: QuestReward[];
  /** Quest IDs that must be completed before this one can be accepted. */
  prerequisiteQuestIds?: string[];
  /** Minimum player level required to accept. */
  requiredLevel?: number;
  /** Standing needed to accept. Never on the main story, or on a quest it waits for. */
  requiredReputation?: ReputationRequirement;
  /** Repeat cadence. Defaults to 'once'. */
  repeat?: QuestRepeat;
  /** NPC speech shown to the player after they turn in this quest. */
  completionText?: string;
  /** What the log says under each step of a staged quest; index 0 is step 1. */
  stageTexts?: string[];
  /** A player who hasn't turned this quest in gains no XP once they reach this level. */
  levelCap?: number;
  /** Turning this quest in ends the tutorial. At most one quest has it. */
  endsTutorial?: true;
}

/** The level a player can't pass yet, and the quest that lifts it. */
export interface LevelLimit {
  level: number;
  questId: string;
  questName: string;
}

/**
 * Per-player progress for an accepted quest.
 * `progress` is a parallel array — index matches `objectives` index.
 * For kill/visit: integer count up to objective.count (visit max = 1).
 * For collect: snapshot of last computed inventory count.
 */
export interface QuestProgressEntry {
  questId: string;
  status: QuestStatus;
  progress: number[];
  acceptedAt: string;
}

/** Per-player history of completed (turned-in) quests. */
export interface CompletedQuestEntry {
  questId: string;
  completedAt: string;
}

/** Content marks the main story by this name prefix only. See docs/architecture/content.md → Main story. */
export const MAIN_QUEST_PREFIX = 'Progress:';

export type MainStoryStepStatus = 'active' | 'available' | 'needs_level';

/** One quest the player can work on next to move the main story along. */
export interface MainStoryStep {
  questId: string;
  name: string;
  status: MainStoryStepStatus;
  requiredLevel?: number;
  /** For a step that isn't itself main: the name of the main quest it unblocks. */
  leadsTo?: string;
  /** NPCs standing in some room who offer this quest. */
  giverNpcIds?: string[];
  /** Set while the quest's level limit still binds this player. */
  levelCap?: number;
  /** The quest holding the player's level limit, or one it waits on. */
  liftsLimit?: true;
}

export interface QuestGuide {
  /** Every active step, then a few of the others; active first, then what can be taken now, then level-locked. */
  steps: MainStoryStep[];
  /** The main quests among the player's active quests and the quests they can take now. */
  mainQuestIds: string[];
  /** Where each active quest that belongs to a chain stands in it. */
  chains?: QuestChainView[];
  /** What the quests turned in so far opened, latest turn-in first. */
  next?: QuestChainNext[];
}

export interface QuestChainView {
  questId: string;
  /** The last few finished steps before this one, oldest first. */
  finished: { questId: string; name: string }[];
  /** Finished steps before those. */
  earlier?: number;
  /** Some quest waits on this one. */
  more?: true;
}

/** Named only when the player has found a room where someone hands it out. */
export interface QuestChainNext {
  /** A stand-in id while the quest is unnamed. */
  questId: string;
  /** The finished quest it follows. */
  afterId: string;
  main?: true;
  /** Set while the player's level is too low; the quest is then unnamed. */
  requiredLevel?: number;
  /** The standing the player still needs, in words; the quest is then unnamed. */
  refusal?: string;
  name?: string;
  npcName?: string;
  roomId?: string;
}

// --- Helpers ---

export function isMainQuest(quest: Pick<QuestDefinition, 'name'>): boolean {
  return quest.name.startsWith(MAIN_QUEST_PREFIX);
}

/** The name without the main-story prefix. */
export function questTitle(quest: Pick<QuestDefinition, 'name'>): string {
  return isMainQuest(quest) ? quest.name.slice(MAIN_QUEST_PREFIX.length).trim() : quest.name;
}

/** Whether the quest holds a level limit over a player of this level; one they've already passed doesn't bind. */
export function levelCapBinds(quest: Pick<QuestDefinition, 'levelCap' | 'repeat'>, playerLevel: number): quest is { levelCap: number } {
  const cap = quest.levelCap;
  return typeof cap === 'number' && Number.isFinite(cap) && cap >= playerLevel && (quest.repeat ?? 'once') === 'once';
}

/** The lowest limit among quests this player hasn't turned in, or null when nothing holds them back. */
export function pendingLevelLimit(
  quests: Iterable<QuestDefinition>,
  completedQuestIds: ReadonlySet<string>,
  playerLevel: number,
): LevelLimit | null {
  let limit: LevelLimit | null = null;
  for (const quest of quests) {
    if (!levelCapBinds(quest, playerLevel) || completedQuestIds.has(quest.id)) continue;
    if (!limit || quest.levelCap < limit.level || (quest.levelCap === limit.level && quest.id < limit.questId)) {
      limit = { level: quest.levelCap, questId: quest.id, questName: quest.name };
    }
  }
  return limit;
}

/** Whether XP is paused for a player of this level under `limit`. */
export function xpPaused(limit: Pick<LevelLimit, 'level'> | null | undefined, playerLevel: number): boolean {
  return !!limit && playerLevel >= limit.level;
}

/** Get the target count for an objective (1 for visit and open, N for the rest). */
export function getObjectiveTarget(obj: QuestObjective): number {
  return obj.kind === 'visit' || obj.kind === 'open' ? 1 : obj.count;
}

export function isQuestScreen(value: unknown): value is QuestScreen {
  return (QUEST_SCREENS as readonly unknown[]).includes(value);
}

/** The screens this player's quests are waiting for them to open. */
export function questScreensWanted(
  active: readonly QuestProgressEntry[],
  quests: Readonly<Record<string, QuestDefinition>>,
): Set<QuestScreen> {
  const wanted = new Set<QuestScreen>();
  for (const entry of active) {
    const def = quests[entry.questId];
    def?.objectives.forEach((obj, i) => {
      if (obj.kind === 'open' && (entry.progress[i] ?? 0) < 1 && isObjectiveOpen(def, entry.progress, i)) wanted.add(obj.screen);
    });
  }
  return wanted;
}

/** True if every objective hits its target. */
export function objectivesComplete(quest: QuestDefinition, progress: number[]): boolean {
  if (progress.length !== quest.objectives.length) return false;
  for (let i = 0; i < quest.objectives.length; i++) {
    if (progress[i] < getObjectiveTarget(quest.objectives[i])) return false;
  }
  return true;
}

export function objectiveStage(obj: QuestObjective): number {
  const stage = obj.stage;
  return typeof stage === 'number' && Number.isFinite(stage) && stage >= 1 ? Math.floor(stage) : 1;
}

/** How many steps the quest has; 1 for a quest without stages. */
export function questStageCount(quest: Pick<QuestDefinition, 'objectives'>): number {
  let count = 1;
  for (const obj of quest.objectives) count = Math.max(count, objectiveStage(obj));
  return count;
}

/** The step being worked on: the lowest with an unfinished objective, or the last once all are done. */
export function currentStage(quest: Pick<QuestDefinition, 'objectives'>, progress: readonly number[]): number {
  let lowest = Infinity;
  quest.objectives.forEach((obj, i) => {
    if ((progress[i] ?? 0) < getObjectiveTarget(obj)) lowest = Math.min(lowest, objectiveStage(obj));
  });
  return Number.isFinite(lowest) ? lowest : questStageCount(quest);
}

/** Whether objective `index` can gain progress now: its step is the current one or an earlier one. */
export function isObjectiveOpen(quest: Pick<QuestDefinition, 'objectives'>, progress: readonly number[], index: number): boolean {
  const obj = quest.objectives[index];
  return !!obj && objectiveStage(obj) <= currentStage(quest, progress);
}

/** The first unfinished objective of the current step, or -1 once all are done. */
export function nextObjectiveIndex(quest: Pick<QuestDefinition, 'objectives'>, progress: readonly number[]): number {
  const stage = currentStage(quest, progress);
  return quest.objectives.findIndex((obj, i) => objectiveStage(obj) === stage && (progress[i] ?? 0) < getObjectiveTarget(obj));
}

export function partyRuleMet(rule: QuestPartyRule | undefined, kill: Pick<QuestKill, 'players' | 'hires'>): boolean {
  if (!rule) return true;
  if (rule.minPlayers !== undefined && kill.players < rule.minPlayers) return false;
  return !(rule.noHires && kill.hires > 0);
}

/** Whether this kill counts toward a kill or hunt objective. */
export function killCounts(obj: KillObjective | HuntObjective, kill: QuestKill): boolean {
  if (!partyRuleMet(obj.party, kill)) return false;
  if (obj.kind === 'kill') return obj.monsterId === kill.monsterId;
  const named = obj.monsterIds?.length ? obj.monsterIds.includes(kill.monsterId) : undefined;
  if (named === false) return false;
  if (kill.passive && !named) return false;
  if (obj.tier !== undefined && obj.tier !== kill.tier) return false;
  if (obj.zoneId !== undefined && obj.zoneId !== kill.zoneId) return false;
  return named === true || obj.tier !== undefined || obj.zoneId !== undefined;
}

/** Compute the status from progress numbers. */
export function computeStatus(quest: QuestDefinition, progress: number[]): QuestStatus {
  if (objectivesComplete(quest, progress)) return 'ready';
  const anyProgress = progress.some(p => p > 0);
  return anyProgress ? 'in_progress' : 'accepted';
}

export const SOLO_QUEST_IN_PARTY_REASON = 'Solo quest — leave your party first.';
export const WEEKLY_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export interface QuestAcceptContext {
  playerLevel: number;
  activeQuestIds: ReadonlySet<string>;
  completedQuestIds: ReadonlySet<string>;
  weeklyCompletions: Readonly<Record<string, string>>;
  now?: Date;
  /** Player members only (henchmen don't count). Omit to skip the solo-scope check. */
  partySize?: number;
  /** Omit for a player with no standing anywhere, which keeps gated quests shut. */
  reputation?: ReputationContext;
}

const NO_REPUTATION: ReputationContext = { standings: {}, factionOf: () => undefined };

/**
 * Check whether a player can accept a quest right now.
 * Returns null if acceptable, or a string reason if blocked.
 */
export function canAcceptQuest(quest: QuestDefinition, ctx: QuestAcceptContext): string | null {
  if (ctx.activeQuestIds.has(quest.id)) return 'Already accepted.';

  if (quest.requiredLevel != null && ctx.playerLevel < quest.requiredLevel) {
    return `Requires level ${quest.requiredLevel}.`;
  }

  if (quest.prerequisiteQuestIds && quest.prerequisiteQuestIds.length > 0) {
    for (const prereqId of quest.prerequisiteQuestIds) {
      if (!ctx.completedQuestIds.has(prereqId)) return 'Prerequisite quest not completed.';
    }
  }

  const repeat = quest.repeat ?? 'once';
  if (repeat === 'once') {
    if (ctx.completedQuestIds.has(quest.id)) return 'Already completed.';
  } else if (repeat === 'weekly') {
    const lastIso = ctx.weeklyCompletions[quest.id];
    if (lastIso) {
      const lastDate = new Date(lastIso);
      const now = ctx.now ?? new Date();
      const diffMs = now.getTime() - lastDate.getTime();
      if (diffMs < WEEKLY_COOLDOWN_MS) return 'Available again next week.';
    }
  }

  const standingProblem = reputationRefusal(quest.requiredReputation, ctx.reputation ?? NO_REPUTATION);
  if (standingProblem) return standingProblem;

  if (quest.scope === 'solo' && ctx.partySize !== undefined && ctx.partySize > 1) {
    return SOLO_QUEST_IN_PARTY_REASON;
  }

  return null;
}

/**
 * The ids among `questIds` this player can accept now, deduped and sorted.
 * Unknown ids are skipped. Party size is ignored, so a solo quest still counts while partied.
 */
export function acceptableQuestIds(
  questIds: Iterable<string>,
  quests: Readonly<Record<string, QuestDefinition>>,
  ctx: Omit<QuestAcceptContext, 'partySize'>,
): string[] {
  const acceptable = new Set<string>();
  for (const id of questIds) {
    const quest = quests[id];
    if (quest && canAcceptQuest(quest, ctx) === null) acceptable.add(id);
  }
  return [...acceptable].sort();
}

/** The earliest time after `nowMs` that a weekly cooldown in `weeklyCompletions` ends, or Infinity. */
export function nextWeeklyReopening(weeklyCompletions: Readonly<Record<string, string>>, nowMs: number): number {
  let next = Infinity;
  for (const iso of Object.values(weeklyCompletions)) {
    const reopensAt = new Date(iso).getTime() + WEEKLY_COOLDOWN_MS;
    if (reopensAt > nowMs && reopensAt < next) next = reopensAt;
  }
  return next;
}

/** Initialize a fresh progress array for a quest (all zeros). */
export function initialProgress(quest: QuestDefinition): number[] {
  return quest.objectives.map(() => 0);
}
