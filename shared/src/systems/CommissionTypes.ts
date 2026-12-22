import type { ClassName } from './CharacterStats.js';
import type { CraftJob, EnhanceChoice, ItemStack } from './CraftingTypes.js';

/** Open commissions a player may have sent and still waiting or under way. */
export const MAX_COMMISSIONS_OUT = 3;
/** Requests a crafter may have waiting on an answer. */
export const MAX_COMMISSIONS_IN = 5;
export const COMMISSION_EXPIRY_MS = 48 * 60 * 60 * 1000;
export const MAX_COMMISSION_TIP = 100_000;

/**
 * Work one player asks another to do on their item. The item, any insert and the materials sit in
 * escrow until the job ends or the request is turned down. See docs/architecture/social.md → Commissions.
 */
export interface Commission {
  id: string;
  owner: string;
  crafter: string;
  recipeId: string;
  choice: EnhanceChoice;
  escrow: ItemStack[];
  tipGold: number;
  createdAt: number;
  /** Set once the crafter takes it on; the job then sits in their craft queue. */
  acceptedAt?: number;
}

/** A commission as either side sees it. */
export interface ClientCommission {
  id: string;
  owner: string;
  crafter: string;
  recipeId: string;
  recipeName: string;
  targetKey: string;
  insertItemId?: string;
  tipGold: number;
  createdAt: number;
  expiresAt: number;
  accepted: boolean;
  /** The crafter's chance of success, 0 to 1. */
  successChance: number;
}

/** Someone this player could ask for work: a party member, friend or guildmate. */
export interface CommissionCrafter {
  username: string;
  className: ClassName;
  level: number;
  craftLevel: number;
  /** The enhancement recipes they had to learn and did. Absent when none. */
  knownRecipeIds?: string[];
}

export function commissionJob(commission: Commission): CraftJob {
  return {
    recipeId: commission.recipeId,
    ...commission.choice,
    commission: { id: commission.id, owner: commission.owner },
  };
}

export function isCommissionExpired(commission: Commission, now: number): boolean {
  return commission.acceptedAt === undefined && now - commission.createdAt >= COMMISSION_EXPIRY_MS;
}

export interface ClientCommissionRequestMessage {
  type: 'commission_request';
  crafter: string;
  recipeId: string;
  choice: EnhanceChoice;
  tipGold?: number;
}

export interface ClientCommissionRespondMessage {
  type: 'commission_respond';
  id: string;
  accept: boolean;
}

/** The owner takes back a request the crafter hasn't started. */
export interface ClientCommissionWithdrawMessage {
  type: 'commission_withdraw';
  id: string;
}
