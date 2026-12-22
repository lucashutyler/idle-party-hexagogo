import { randomInt, randomUUID } from 'crypto';
import {
  MAX_GIFT_CODES_PER_SET, MAX_GIFT_CODE_LABEL, MAX_GIFT_CODE_LENGTH, MAX_GIFT_CODE_MS, MAX_GIFT_CODE_USES, MIN_GIFT_CODE_LENGTH,
  STAFF_SENDER_NAME, cleanStaffText, isWholeItemCount, normalizeGiftCode,
} from '@idle-party-rpg/shared';
import type { GiftCodeReward, GiftCodeSetView, GiftCodeStatus, MailboxContents } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import type { ContentStore } from '../game/ContentStore.js';
import { isJsonObject } from '../game/JsonFiles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { StaffActor } from './GiftService.js';
import type { StaffAudiences } from './StaffAudience.js';
import { StaffLog } from './StaffLogStore.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffRefusal } from './StaffPreviews.js';
import { parseStaffContents } from './staffContents.js';

/** Without I, L, O, U, 0 and 1, which are easy to misread. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_GROUPS = 3;
const CODE_GROUP_LENGTH = 4;

export interface GiftCodeRedemption {
  id: string;
  email: string;
  username: string;
  code: string;
  at: number;
  /** Counted, but maybe not in the mailbox yet. */
  pending?: true;
}

export interface GiftCodeSet {
  id: string;
  label: string;
  by: string;
  createdAt: number;
  contents: MailboxContents;
  itemName?: string;
  /** As staff read them out; compared with `normalizeGiftCode`. */
  codes: string[];
  usesPerCode: number;
  startsAt?: number;
  expiresAt: number;
  offAt?: number;
  offBy?: string;
  redemptions: GiftCodeRedemption[];
}

export interface GiftCodeServiceDeps {
  playerManager: () => PlayerManager;
  contentStore: () => ContentStore;
  accountStore: AccountStore;
  audiences: StaffAudiences;
  store: StaffLogStore<GiftCodeSet>;
  now?: () => number;
}

/** Codes players type for a gift from staff. See docs/architecture/social.md → Gift codes. */
export class GiftCodeService {
  private readonly log: StaffLog<GiftCodeSet>;
  private readonly setByCode = new Map<string, { setId: string; code: string }>();
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: GiftCodeServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.log = new StaffLog(deps.store);
  }

  /** Call once the mailboxes are restored and before any player can connect. */
  async load(): Promise<void> {
    await this.log.load();
    const { mailboxes } = this.deps.playerManager();
    for (const set of this.log.all()) {
      this.indexCodes(set);
      if (!set.redemptions.some(redemption => redemption.pending)) continue;
      const arrived = set.redemptions.filter(redemption => !redemption.pending || mailboxes.holdsEntry(entryIdOf(redemption)));
      await this.log.replace({ ...set, redemptions: arrived.map(settled) });
    }
  }

  list(): GiftCodeSetView[] {
    return [...this.log.all()].reverse().map(set => this.toView(set));
  }

  create(actor: StaffActor, raw: unknown): Promise<GiftCodeSetView> {
    return this.inOrder(async () => {
      if (!isJsonObject(raw)) throw new StaffRefusal('Say what the code gives.');
      const contents = parseStaffContents(raw.contents, this.deps.contentStore());
      const itemName = contents.itemId ? this.deps.contentStore().getItem(contents.itemId)?.name : undefined;
      const set: GiftCodeSet = {
        id: randomUUID(),
        label: parseLabel(raw.label),
        by: actor.label,
        createdAt: this.now(),
        contents,
        ...(itemName ? { itemName } : {}),
        ...this.parseTimes(raw.startsAt, raw.expiresAt),
        ...this.parseCodes(raw),
        redemptions: [],
      };
      await this.log.add(set);
      this.indexCodes(set);
      console.log(`[Gifts] ${actor.label} made ${set.codes.length} gift code(s) in set ${set.id}`);
      return this.toView(set);
    });
  }

  turnOff(actor: StaffActor, id: string): Promise<GiftCodeSetView> {
    return this.inOrder(async () => {
      const set = this.log.find(id);
      if (!set) throw new StaffRefusal('Those codes are not in the list.', 404);
      if (set.offAt !== undefined) return this.toView(set);
      const off: GiftCodeSet = { ...set, offAt: this.now(), offBy: actor.label };
      await this.log.replace(off);
      console.log(`[Gifts] ${actor.label} turned off gift code set ${id}`);
      return this.toView(off);
    });
  }

  /** Puts a code's gift in the player's mailbox, once per account and set. */
  redeem(username: string, rawCode: string): Promise<GiftCodeReward> {
    return this.inOrder(async () => {
      const { set, code } = this.findUsable(rawCode);
      const account = this.deps.accountStore.findByUsername(username);
      if (!account || !this.deps.audiences.canReceive(username)) throw new StaffRefusal('Choose a class first.', 409);
      const mine = set.redemptions.find(redemption => redemption.email === account.email);
      if (mine && !mine.pending) throw new StaffRefusal('You already used this gift.', 409);
      if (!mine && usesOf(set, code) >= set.usesPerCode) throw new StaffRefusal('That code has been used up.', 409);
      if (set.contents.itemId && !this.deps.contentStore().getItem(set.contents.itemId)) {
        throw new StaffRefusal('This gift can\'t be delivered right now. Try again later.', 409);
      }

      const redemption: GiftCodeRedemption = mine ?? { id: randomUUID(), email: account.email, username, code, at: this.now(), pending: true };
      const reserved = mine ? set : { ...set, redemptions: [...set.redemptions, redemption] };
      if (!mine) await this.log.replace(reserved);
      await this.deliver(username, reserved, redemption);
      return { contents: set.contents, ...(set.itemName ? { itemName: set.itemName } : {}) };
    });
  }

  /** After a failure the redemption stays pending: the gift may be on disk already, and asking again sends the same one. */
  private async deliver(username: string, set: GiftCodeSet, redemption: GiftCodeRedemption): Promise<void> {
    const entry = {
      ...set.contents, id: entryIdOf(redemption), fromUsername: STAFF_SENDER_NAME, sentAt: this.now(), staffGiftId: set.id,
    };
    const done: GiftCodeSet = { ...set, redemptions: set.redemptions.map(other => (other.id === redemption.id ? settled(other) : other)) };
    await this.deps.playerManager().deliverStaffGifts(new Map([[username, [entry]]]), () => this.log.replace(done));
  }

  private findUsable(rawCode: string): { set: GiftCodeSet; code: string } {
    const found = this.setByCode.get(normalizeGiftCode(rawCode));
    const set = found && this.log.find(found.setId);
    const now = this.now();
    if (!set || set.offAt !== undefined || (set.startsAt ?? 0) > now) throw new StaffRefusal('That code isn\'t valid.', 404);
    if (set.expiresAt <= now) throw new StaffRefusal('That code has run out.', 409);
    return { set, code: found.code };
  }

  private parseTimes(startsAt: unknown, expiresAt: unknown): Pick<GiftCodeSet, 'startsAt' | 'expiresAt'> {
    const now = this.now();
    if (!isWholeItemCount(expiresAt) || expiresAt <= now) throw new StaffRefusal('Choose an end time that is still to come.');
    if (expiresAt > now + MAX_GIFT_CODE_MS) throw new StaffRefusal('A code can work for at most a year.');
    if (startsAt === undefined || startsAt === null) return { expiresAt };
    if (!isWholeItemCount(startsAt) || startsAt >= expiresAt) throw new StaffRefusal('The start must be before the end.');
    return { startsAt, expiresAt };
  }

  private parseCodes({ kind, code, uses, count }: Record<string, unknown>): Pick<GiftCodeSet, 'codes' | 'usesPerCode'> {
    if (kind === 'batch') {
      if (!isWholeItemCount(count) || count > MAX_GIFT_CODES_PER_SET) throw new StaffRefusal(`Make 1 to ${MAX_GIFT_CODES_PER_SET} codes at a time.`);
      return { codes: this.makeCodes(count), usesPerCode: 1 };
    }
    if (kind !== 'shared') throw new StaffRefusal('Choose one shared code or many codes.');
    if (!isWholeItemCount(uses) || uses > MAX_GIFT_CODE_USES) {
      throw new StaffRefusal(`The number of uses must be a whole number from 1 to ${MAX_GIFT_CODE_USES.toLocaleString('en-US')}.`);
    }
    const typed = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!typed) return { codes: this.makeCodes(1), usesPerCode: uses };
    const compared = normalizeGiftCode(typed);
    if (!/^[A-Z0-9]+$/.test(compared) || compared.length < MIN_GIFT_CODE_LENGTH || compared.length > MAX_GIFT_CODE_LENGTH) {
      throw new StaffRefusal(`A code is ${MIN_GIFT_CODE_LENGTH} to ${MAX_GIFT_CODE_LENGTH} letters and digits. Dashes and spaces don't count.`);
    }
    const holder = this.setByCode.get(compared);
    const taken = holder && this.log.find(holder.setId);
    if (taken && taken.offAt === undefined && taken.expiresAt > this.now()) {
      throw new StaffRefusal(`"${taken.label}" already uses that code. Turn it off first, or choose another.`, 409);
    }
    return { codes: [typed], usesPerCode: uses };
  }

  private makeCodes(count: number): string[] {
    const made = new Set<string>();
    while (made.size < count) {
      const code = randomCode();
      if (!this.setByCode.has(normalizeGiftCode(code))) made.add(code);
    }
    return [...made];
  }

  /** A word that is used again belongs to the newest set. */
  private indexCodes(set: GiftCodeSet): void {
    for (const code of set.codes) this.setByCode.set(normalizeGiftCode(code), { setId: set.id, code });
  }

  /** One at a time, so two requests can't both take the last use. */
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work);
    this.queue = done.catch(() => {});
    return done;
  }

  private toView({ redemptions, ...set }: GiftCodeSet): GiftCodeSetView {
    return {
      ...set,
      status: this.statusOf({ ...set, redemptions }),
      uses: redemptions.map(({ email, username, code, at }) => (
        { username: this.deps.accountStore.findByEmail(email)?.username ?? username, code, at })).reverse(),
    };
  }

  private statusOf(set: GiftCodeSet): GiftCodeStatus {
    const now = this.now();
    if (set.offAt !== undefined) return 'off';
    if (set.expiresAt <= now) return 'ended';
    if ((set.startsAt ?? 0) > now) return 'waiting';
    return set.redemptions.length >= set.codes.length * set.usesPerCode ? 'used_up' : 'on';
  }
}

function entryIdOf(redemption: GiftCodeRedemption): string {
  return `gift_code_${redemption.id}`;
}

function settled({ pending: _pending, ...redemption }: GiftCodeRedemption): GiftCodeRedemption {
  return redemption;
}

function usesOf(set: GiftCodeSet, code: string): number {
  return set.redemptions.filter(redemption => redemption.code === code).length;
}

function parseLabel(raw: unknown): string {
  const label = typeof raw === 'string' ? cleanStaffText(raw) : '';
  if (!label || label.length > MAX_GIFT_CODE_LABEL) throw new StaffRefusal(`Give these codes a name of up to ${MAX_GIFT_CODE_LABEL} characters.`);
  return label;
}

function randomCode(): string {
  const group = () => Array.from({ length: CODE_GROUP_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  return Array.from({ length: CODE_GROUPS }, group).join('-');
}
