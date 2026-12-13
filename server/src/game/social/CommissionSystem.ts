import { randomUUID } from 'crypto';
import { isCommissionExpired } from '@idle-party-rpg/shared';
import type { Commission } from '@idle-party-rpg/shared';

/** Open commissions by id. Pure state; PlayerManager moves the items. See docs/architecture/social.md → Commissions. */
export class CommissionSystem {
  private commissions = new Map<string, Commission>();

  restore(commissions: readonly Commission[]): void {
    this.commissions = new Map(commissions.map(c => [c.id, structuredClone(c)]));
  }

  snapshot(): Commission[] {
    return Array.from(this.commissions.values(), c => structuredClone(c));
  }

  add(fields: Omit<Commission, 'id'>): Commission {
    const commission: Commission = { id: `com_${randomUUID()}`, ...fields };
    this.commissions.set(commission.id, commission);
    return commission;
  }

  get(id: string): Commission | undefined {
    return this.commissions.get(id);
  }

  remove(id: string): Commission | undefined {
    const commission = this.commissions.get(id);
    this.commissions.delete(id);
    return commission;
  }

  markAccepted(id: string, now: number): void {
    const commission = this.commissions.get(id);
    if (commission) commission.acceptedAt = now;
  }

  involving(username: string): Commission[] {
    return Array.from(this.commissions.values()).filter(c => c.owner === username || c.crafter === username);
  }

  sentBy(owner: string): Commission[] {
    return Array.from(this.commissions.values()).filter(c => c.owner === owner);
  }

  waitingOn(crafter: string): Commission[] {
    return Array.from(this.commissions.values()).filter(c => c.crafter === crafter && c.acceptedAt === undefined);
  }

  expired(now: number): Commission[] {
    return Array.from(this.commissions.values()).filter(c => isCommissionExpired(c, now));
  }

  all(): Commission[] {
    return Array.from(this.commissions.values());
  }

  /** Moves a player's commissions to their new name. */
  rename(oldUsername: string, newUsername: string): void {
    for (const commission of this.commissions.values()) {
      if (commission.owner === oldUsername) commission.owner = newUsername;
      if (commission.crafter === oldUsername) commission.crafter = newUsername;
    }
  }
}
