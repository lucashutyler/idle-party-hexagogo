import type { MailboxContents } from './SocialTypes.js';

export const MIN_GIFT_CODE_LENGTH = 6;
export const MAX_GIFT_CODE_LENGTH = 24;
export const MAX_GIFT_CODES_PER_SET = 500;
export const MAX_GIFT_CODE_USES = 100_000;
/** How many uses of a shared code the World Manager lists. */
export const GIFT_CODE_USES_SHOWN = 200;
export const MAX_GIFT_CODE_LABEL = 80;
export const MAX_GIFT_CODE_MS = 366 * 24 * 60 * 60_000;

/** One word many players can use, or many codes that each work once. */
export type GiftCodeKind = 'shared' | 'batch';

export type GiftCodeStatus = 'waiting' | 'on' | 'used_up' | 'ended' | 'off';

/** What the World Manager sends to make codes. */
export interface GiftCodeRequest {
  label: string;
  kind: GiftCodeKind;
  /** The word for a shared code. Without one, the server makes it up. */
  code?: string;
  /** For a shared code. */
  uses?: number;
  /** How many codes, for a batch. */
  count?: number;
  contents: MailboxContents;
  startsAt?: number;
  expiresAt: number;
}

export interface GiftCodeSetView {
  id: string;
  label: string;
  by: string;
  createdAt: number;
  contents: MailboxContents;
  itemName?: string;
  codes: string[];
  usesPerCode: number;
  startsAt?: number;
  expiresAt: number;
  offAt?: number;
  offBy?: string;
  status: GiftCodeStatus;
  useCount: number;
  /** Newest first. Every use of a batch, or the last `GIFT_CODE_USES_SHOWN` of a shared code. */
  uses: { username: string; code: string; at: number }[];
}

/** What a code gave. It is in the player's mailbox. */
export interface GiftCodeReward {
  contents: MailboxContents;
  itemName?: string;
}

/** How a code is compared: capitals, spaces and dashes don't matter. */
export function normalizeGiftCode(code: string): string {
  return code.toUpperCase().replace(/[\s\-\u2010-\u2015]/g, '');
}
