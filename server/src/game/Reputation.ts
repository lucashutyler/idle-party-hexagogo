import { applyReputation } from '@idle-party-rpg/shared';
import type { FactionOf, ReputationChange, ReputationSource, StandingChange, Standings } from '@idle-party-rpg/shared';
import { isJsonObject } from './JsonFiles.js';

/** One player's standing with every faction they have dealt with. See docs/architecture/content.md → Factions. */
export class Reputation {
  private readonly held: Record<string, number> = Object.create(null) as Record<string, number>;
  private tierRevision = 0;

  static fromSave(saved: unknown): Reputation {
    const reputation = new Reputation();
    if (!isJsonObject(saved)) return reputation;
    for (const [factionId, standing] of Object.entries(saved)) {
      if (Number.isSafeInteger(standing)) reputation.held[factionId] = standing as number;
    }
    return reputation;
  }

  /** Undefined for a player no faction knows, so older saves stay as they were. */
  toSave(): Record<string, number> | undefined {
    return Object.keys(this.held).length > 0 ? { ...this.held } : undefined;
  }

  get standings(): Standings {
    return this.held;
  }

  /** Moves when a gate could have opened or shut. */
  get revision(): number {
    return this.tierRevision;
  }

  /** Counts one event, and returns the standings it moved. */
  apply(changes: readonly ReputationChange[], factionOf: FactionOf, source: ReputationSource): StandingChange[] {
    const moved = applyReputation(this.held, changes, factionOf, source);
    for (const { factionId, after } of moved) this.held[factionId] = after;
    if (moved.some(({ tierBefore, tierAfter }) => tierBefore !== tierAfter)) this.tierRevision++;
    return moved;
  }

  clear(): void {
    for (const factionId of Object.keys(this.held)) delete this.held[factionId];
    this.tierRevision++;
  }
}
