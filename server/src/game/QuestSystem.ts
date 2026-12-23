import {
  computeStatus,
  objectivesComplete,
  canAcceptQuest,
  getObjectiveTarget,
  objectiveStage,
  questStageCount,
  currentStage,
  isObjectiveOpen,
  killCounts,
} from '@idle-party-rpg/shared';
import type {
  QuestDefinition,
  QuestObjective,
  QuestKill,
  QuestScreen,
  QuestProgressEntry,
  CompletedQuestEntry,
  QuestStatus,
  QuestReward,
  ReputationContext,
} from '@idle-party-rpg/shared';

/**
 * Quest scope behavior summary:
 *  - 'solo':         only acceptable while the player is in a solo party (party size === 1).
 *  - 'party_shared': acceptable any time.
 *  After acceptance, both scopes credit the player for kills/visits in any combat or
 *  movement they participate in. The scope is enforced at accept time, not at progress time.
 *  Staged quests: see docs/architecture/content.md → Quest system.
 */
export interface QuestEvent {
  /** `stage`: a step of a staged quest was finished and the next one opened. */
  type: 'accepted' | 'progress' | 'stage' | 'ready' | 'turned_in' | 'abandoned';
  questId: string;
  username: string;
}

export interface QuestSystemSaveData {
  active: QuestProgressEntry[];
  completed: CompletedQuestEntry[];
  weeklyCompletions: Record<string, string>;
}

export interface TurnInResult {
  success: boolean;
  error?: string;
  rewards?: QuestReward[];
}

export class QuestSystem {
  private active: Map<string, QuestProgressEntry> = new Map();
  private completed: CompletedQuestEntry[] = [];
  private weeklyCompletions: Record<string, string> = {};
  private revision = 0;
  private username: () => string;
  private onEvent?: (event: QuestEvent) => void;
  private currentTileId?: () => string | undefined;
  private inventoryCount?: (itemId: string) => number;

  /** `currentTileId` and `inventoryCount`: a step that opens onto the party's own room, or onto items already carried, counts at once. */
  constructor(
    username: () => string,
    onEvent?: (event: QuestEvent) => void,
    currentTileId?: () => string | undefined,
    inventoryCount?: (itemId: string) => number,
  ) {
    this.username = username;
    this.onEvent = onEvent;
    this.currentTileId = currentTileId;
    this.inventoryCount = inventoryCount;
  }

  // --- Accessors ---

  getActiveProgress(): QuestProgressEntry[] {
    return Array.from(this.active.values());
  }

  getActiveQuestIds(): Set<string> {
    return new Set(this.active.keys());
  }

  getCompletedQuestIds(): Set<string> {
    return new Set(this.completed.map(c => c.questId));
  }

  getCompleted(): CompletedQuestEntry[] {
    return this.completed.slice();
  }

  getWeeklyCompletions(): Record<string, string> {
    return { ...this.weeklyCompletions };
  }

  /** Bumped whenever which quests are active, completed or cooling down changes; progress doesn't count. */
  getRevision(): number {
    return this.revision;
  }

  hasAccepted(questId: string): boolean {
    return this.active.has(questId);
  }

  getProgress(questId: string): QuestProgressEntry | undefined {
    return this.active.get(questId);
  }

  // --- Mutations ---

  /**
   * Accept a quest. Returns null on success, or an error reason.
   * `partySize` is used to enforce 'solo' scope (must be in a party of 1).
   * A visit objective for `currentTileId`, the room the party stands in, counts at once.
   */
  accept(
    quest: QuestDefinition,
    ctx: { playerLevel: number; partySize: number; currentTileId?: string; reputation?: ReputationContext },
  ): string | null {
    const reason = canAcceptQuest(quest, {
      playerLevel: ctx.playerLevel,
      activeQuestIds: this.getActiveQuestIds(),
      completedQuestIds: this.getCompletedQuestIds(),
      weeklyCompletions: this.weeklyCompletions,
      partySize: ctx.partySize,
      reputation: ctx.reputation,
    });
    if (reason) return reason;

    const progress = quest.objectives.map(() => 0);
    creditRoom(quest, progress, ctx.currentTileId ?? this.currentTileId?.());
    const entry: QuestProgressEntry = {
      questId: quest.id,
      status: computeStatus(quest, progress),
      progress,
      acceptedAt: new Date().toISOString(),
    };
    this.active.set(quest.id, entry);
    this.revision++;
    this.fire({ type: 'accepted', questId: quest.id, username: this.username() });
    if (entry.status === 'ready') this.fire({ type: 'ready', questId: quest.id, username: this.username() });
    return null;
  }

  /** Drops an accepted quest and its progress. Returns false when it wasn't active. */
  abandon(questId: string): boolean {
    if (!this.active.delete(questId)) return false;
    this.revision++;
    this.fire({ type: 'abandoned', questId, username: this.username() });
    return true;
  }

  /** Counts one monster of a won fight. Returns the quest IDs whose status changed (e.g., entered 'ready'). */
  applyKill(kill: QuestKill, quests: Record<string, QuestDefinition>): string[] {
    return this.advance(quests, obj => (obj.kind === 'kill' || obj.kind === 'hunt') && killCounts(obj, kill));
  }

  /** Counts a room the party set foot in. Returns the quest IDs whose status changed. */
  applyVisit(tileId: string, quests: Record<string, QuestDefinition>): string[] {
    return this.advance(quests, obj => obj.kind === 'visit' && obj.tileId === tileId);
  }

  /** Counts one finished run of a dungeon. Returns the quest IDs whose status changed. */
  applyClear(dungeonId: string, quests: Record<string, QuestDefinition>): string[] {
    return this.advance(quests, obj => obj.kind === 'clear' && obj.dungeonId === dungeonId);
  }

  /** Counts a screen the player opened. Returns the quest IDs whose status changed. */
  applyOpen(screen: QuestScreen, quests: Record<string, QuestDefinition>): string[] {
    return this.advance(quests, obj => obj.kind === 'open' && obj.screen === screen);
  }

  /**
   * Fit every active entry to its quest as authored now, then recompute collect-objective progress
   * from current inventory ownership counts. Called before exposing state to the client.
   * Fires `ready` for each entry that becomes ready here.
   */
  recomputeCollect(
    quests: Readonly<Record<string, QuestDefinition>>,
    getInventoryCount: (itemId: string) => number,
  ): void {
    for (const entry of this.active.values()) {
      const def = quests[entry.questId];
      if (!def) continue;
      const before = entry.status;
      fitProgress(entry, def);
      const stageBefore = currentStage(def, entry.progress);
      syncCollect(def, entry.progress, getInventoryCount);
      this.settle(entry, def, stageBefore, before);
    }
  }

  /** Fit every active entry to its quest as authored now: an edited objective count must not strand a holder. */
  reconcile(quests: Readonly<Record<string, QuestDefinition>>): void {
    for (const entry of this.active.values()) {
      const def = quests[entry.questId];
      if (def) reconcileEntry(entry, def);
    }
  }

  /**
   * Turn in a ready quest. Returns rewards to be granted by the caller, or an error.
   * The caller is responsible for actually consuming collect items and granting XP/gold/items.
   * `consumeCollectItems` callback is given (itemId, count) pairs to deduct from inventory.
   */
  turnIn(
    questId: string,
    quests: Record<string, QuestDefinition>,
    consumeCollectItems: (itemId: string, count: number) => boolean,
    getInventoryCount: (itemId: string) => number,
  ): TurnInResult {
    const entry = this.active.get(questId);
    if (!entry) return { success: false, error: 'Quest not accepted.' };

    const def = quests[questId];
    if (!def) return { success: false, error: 'Quest definition missing.' };

    fitProgress(entry, def);
    syncCollect(def, entry.progress, getInventoryCount);
    entry.status = computeStatus(def, entry.progress);

    if (!objectivesComplete(def, entry.progress)) {
      return { success: false, error: 'Objectives incomplete.' };
    }

    // Verify and deduct collect items
    for (const obj of def.objectives) {
      if (obj.kind !== 'collect') continue;
      if (getInventoryCount(obj.itemId) < obj.count) {
        return { success: false, error: 'Missing required items.' };
      }
    }
    for (const obj of def.objectives) {
      if (obj.kind !== 'collect') continue;
      const ok = consumeCollectItems(obj.itemId, obj.count);
      if (!ok) return { success: false, error: 'Failed to consume items.' };
    }

    this.active.delete(questId);
    const completedAt = new Date().toISOString();
    this.completed.push({ questId, completedAt });
    if ((def.repeat ?? 'once') === 'weekly') {
      this.weeklyCompletions[questId] = completedAt;
    }
    this.revision++;
    this.fire({ type: 'turned_in', questId, username: this.username() });

    return { success: true, rewards: def.rewards };
  }

  // --- Persistence ---

  toSaveData(): QuestSystemSaveData {
    return {
      active: Array.from(this.active.values()).map(e => ({
        questId: e.questId,
        status: e.status,
        progress: [...e.progress],
        acceptedAt: e.acceptedAt,
      })),
      completed: [...this.completed],
      weeklyCompletions: { ...this.weeklyCompletions },
    };
  }

  /** With `quests`, saved progress is fitted to the quests as authored now. */
  loadFromSaveData(data: QuestSystemSaveData, quests?: Readonly<Record<string, QuestDefinition>>): void {
    this.active.clear();
    for (const entry of data.active) {
      this.active.set(entry.questId, {
        questId: entry.questId,
        status: entry.status,
        progress: [...entry.progress],
        acceptedAt: entry.acceptedAt,
      });
    }
    this.completed = [...data.completed];
    this.weeklyCompletions = { ...data.weeklyCompletions };
    this.revision++;
    if (quests) this.reconcile(quests);
  }

  // --- Helpers (also used by tests) ---

  /** For UI: status filter helper. */
  isStatus(questId: string, status: QuestStatus): boolean {
    return this.active.get(questId)?.status === status;
  }

  /** For UI: get the target for an objective index on a given quest. */
  static getTarget(quest: QuestDefinition, objectiveIndex: number): number {
    return getObjectiveTarget(quest.objectives[objectiveIndex]);
  }

  // --- Private ---

  /** Adds one to every unfinished objective of the current step that `counts` accepts. */
  private advance(quests: Record<string, QuestDefinition>, counts: (obj: QuestObjective) => boolean): string[] {
    const transitioned: string[] = [];
    for (const entry of this.active.values()) {
      const def = quests[entry.questId];
      if (!def) continue;
      reconcileEntry(entry, def);
      if (entry.status === 'ready') continue;
      const before = entry.status;
      const stageBefore = currentStage(def, entry.progress);
      this.openSteps(def, entry.progress);
      const stage = currentStage(def, entry.progress);
      let counted = false;
      def.objectives.forEach((obj, i) => {
        if (entry.progress[i] >= getObjectiveTarget(obj) || objectiveStage(obj) > stage || !counts(obj)) return;
        entry.progress[i] += 1;
        counted = true;
      });
      if (this.settle(entry, def, stageBefore, before)) transitioned.push(entry.questId);
      if (counted) this.fire({ type: 'progress', questId: entry.questId, username: this.username() });
    }
    return transitioned;
  }

  /** Sets the status after a progress change and fires `ready` or `stage`. Returns whether the status changed. */
  private settle(entry: QuestProgressEntry, def: QuestDefinition, stageBefore: number, statusBefore: QuestStatus): boolean {
    this.openSteps(def, entry.progress);
    entry.status = computeStatus(def, entry.progress);
    if (entry.status === 'ready') {
      if (statusBefore !== 'ready') this.fire({ type: 'ready', questId: entry.questId, username: this.username() });
    } else if (currentStage(def, entry.progress) > stageBefore) {
      this.fire({ type: 'stage', questId: entry.questId, username: this.username() });
    }
    return entry.status !== statusBefore;
  }

  private openSteps(def: QuestDefinition, progress: number[]): void {
    for (let pass = questStageCount(def); pass > 0; pass--) {
      const stage = currentStage(def, progress);
      creditRoom(def, progress, this.currentTileId?.());
      if (this.inventoryCount) syncCollect(def, progress, this.inventoryCount);
      if (currentStage(def, progress) === stage) return;
    }
  }

  private fire(event: QuestEvent): void {
    this.onEvent?.(event);
  }
}

/** Ticks open visit objectives for the room the party stands in; a step it finishes can open the next. */
function creditRoom(def: QuestDefinition, progress: number[], tileId: string | undefined): void {
  if (!tileId) return;
  for (let pass = questStageCount(def); pass > 0; pass--) {
    let credited = false;
    def.objectives.forEach((obj, i) => {
      if (obj.kind !== 'visit' || obj.tileId !== tileId || progress[i] >= 1 || !isObjectiveOpen(def, progress, i)) return;
      progress[i] = 1;
      credited = true;
    });
    if (!credited) return;
  }
}

/** Collect progress follows the inventory, but only for steps that are open; a later step shows 0 until then. */
function syncCollect(def: QuestDefinition, progress: number[], getInventoryCount: (itemId: string) => number): void {
  for (let pass = questStageCount(def); pass > 0; pass--) {
    const stage = currentStage(def, progress);
    let changed = false;
    def.objectives.forEach((obj, i) => {
      if (obj.kind !== 'collect') return;
      const value = objectiveStage(obj) <= stage ? Math.min(obj.count, getInventoryCount(obj.itemId)) : 0;
      if (progress[i] === value) return;
      progress[i] = value;
      changed = true;
    });
    if (!changed) return;
  }
}

/** Pads or truncates progress to the authored objectives and clamps each value to its target. */
function fitProgress(entry: QuestProgressEntry, def: QuestDefinition): void {
  const { progress } = entry;
  progress.length = def.objectives.length;
  for (let i = 0; i < progress.length; i++) {
    const value = progress[i];
    progress[i] = Number.isFinite(value) ? Math.min(getObjectiveTarget(def.objectives[i]), Math.max(0, value)) : 0;
  }
}

function reconcileEntry(entry: QuestProgressEntry, def: QuestDefinition): void {
  fitProgress(entry, def);
  entry.status = computeStatus(def, entry.progress);
}
