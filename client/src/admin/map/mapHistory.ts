import { diffRoomFields, invertWorldEdit, sameRoomValue } from '@idle-party-rpg/shared';
import type { WorldEdit, WorldTileDefinition } from '@idle-party-rpg/shared';

export interface HistoryStep {
  label: string;
  edit: WorldEdit;
}

interface StoredStep extends HistoryStep {
  mergeKey?: string;
  at: number;
}

const MAX_STEPS = 100;
/** Autosaves of the same field this close together are one step. */
const MERGE_WINDOW_MS = 2000;

/** Undo and redo steps for one draft. A step is only settled once the server has applied it. */
export class MapHistory {
  private undoSteps: StoredStep[] = [];
  private redoSteps: StoredStep[] = [];

  get nextUndo(): HistoryStep | null {
    return this.undoSteps[this.undoSteps.length - 1] ?? null;
  }

  get nextRedo(): HistoryStep | null {
    return this.redoSteps[this.redoSteps.length - 1] ?? null;
  }

  clear(): void {
    this.undoSteps = [];
    this.redoSteps = [];
  }

  /** Adds a finished edit. Edits with the same `mergeKey` in quick succession join the step before. */
  record(label: string, edit: WorldEdit, options: { mergeKey?: string; now?: number } = {}): void {
    const { mergeKey, now = Date.now() } = options;
    const last = this.undoSteps[this.undoSteps.length - 1];
    const canMerge = !!mergeKey && this.redoSteps.length === 0 && last?.mergeKey === mergeKey && now - last.at <= MERGE_WINDOW_MS;
    this.redoSteps = [];
    if (canMerge) {
      const merged = mergeRoomUpdates(last.edit, edit);
      if (merged === 'nothing') { this.undoSteps.pop(); return; }
      if (merged) {
        this.undoSteps[this.undoSteps.length - 1] = { ...last, edit: merged, at: now };
        return;
      }
    }
    this.undoSteps.push({ label, edit, mergeKey, at: now });
    if (this.undoSteps.length > MAX_STEPS) this.undoSteps.shift();
  }

  /** Moves the top undo step to redo, holding what undoing it really changed; null drops it. */
  settleUndo(applied: WorldEdit | null): void {
    const step = this.undoSteps.pop();
    if (step && applied) this.redoSteps.push({ label: step.label, edit: invertWorldEdit(applied), at: 0 });
  }

  settleRedo(applied: WorldEdit | null): void {
    const step = this.redoSteps.pop();
    if (step && applied) this.undoSteps.push({ label: step.label, edit: applied, at: 0 });
  }
}

/** Two single-room edits as one, 'nothing' when they cancel out, or null when they don't follow on. */
function mergeRoomUpdates(first: WorldEdit, second: WorldEdit): WorldEdit | 'nothing' | null {
  const a = first.updates?.[0];
  const b = second.updates?.[0];
  if (!a || !b || a.ids.length !== 1 || a.ids[0] !== b.ids[0] || !sameRoomValue(a.after, b.before)) return null;
  const change = diffRoomFields(a.before as Partial<WorldTileDefinition>, b.after as Partial<WorldTileDefinition>);
  return change ? { updates: [{ ids: a.ids, ...change }] } : 'nothing';
}
