import { randomInt, randomUUID } from 'crypto';
import {
  GIFT_CODE_USES_SHOWN, MAX_GIFT_CODES_PER_SET, MAX_GIFT_CODE_LABEL, MAX_GIFT_CODE_LENGTH, MAX_GIFT_CODE_MS, MAX_GIFT_CODE_USES, MIN_GIFT_CODE_LENGTH,
  STAFF_SENDER_NAME, cleanStaffText, isWholeItemCount, normalizeGiftCode,
} from '@idle-party-rpg/shared';
import type { GiftCodeReward, GiftCodeSetView, GiftCodeStatus, MailboxContents } from '@idle-party-rpg/shared';
import type { Account, AccountStore } from '../auth/AccountStore.js';
import type { ContentStore } from '../game/ContentStore.js';
import { isJsonObject } from '../game/JsonFiles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import { renameFields } from '../game/UsernameKeyed.js';
import type { StaffActor } from './GiftService.js';
import { GiftCodeUses } from './GiftCodeUses.js';
import type { GiftCodeUse, GiftCodeUseStore } from './GiftCodeUseStore.js';
import type { StaffAudiences } from './StaffAudience.js';
import { StaffLog } from './StaffLogStore.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffRefusal } from './StaffPreviews.js';
import { parseStaffContents } from './staffContents.js';

/** Without I, L, O, U, 0 and 1, which are easy to misread. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_GROUPS = 3;
const CODE_GROUP_LENGTH = 4;

/** Their gifts go in one write of the mailbox file, so a crowd doesn't wait for one each. */
const REDEEMED_TOGETHER = 100;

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
}

export interface GiftCodeServiceDeps {
  playerManager: () => PlayerManager;
  contentStore: () => ContentStore;
  accountStore: AccountStore;
  audiences: StaffAudiences;
  store: StaffLogStore<GiftCodeSet>;
  useStore: GiftCodeUseStore;
  now?: () => number;
}

interface Asked {
  username: string;
  code: string;
  resolve: (reward: GiftCodeReward) => void;
  reject: (reason: unknown) => void;
}

/** Codes players type for a gift from staff. See docs/architecture/social.md → Gift codes. */
export class GiftCodeService {
  private readonly log: StaffLog<GiftCodeSet>;
  private readonly uses: GiftCodeUses;
  private asked: Asked[] = [];
  private readonly setByCode = new Map<string, { setId: string; code: string }>();
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: GiftCodeServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.log = new StaffLog(deps.store);
    this.uses = new GiftCodeUses(deps.useStore);
  }

  /** Call once the mailboxes are restored and before any player can connect. */
  async load(): Promise<void> {
    await this.log.load();
    const { mailboxes } = this.deps.playerManager();
    for (const set of this.log.all()) this.indexCodes(set);
    await this.uses.load(use => mailboxes.holdsEntry(entryIdOf(use)));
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

  rename(oldUsername: string, newUsername: string): void {
    for (const asked of this.asked) renameFields(asked, ['username'], oldUsername, newUsername);
    const uses = this.uses.rename(oldUsername, newUsername);
    if (uses.length === 0) return;
    this.inOrder(() => this.uses.rewrite(uses)).catch(err => console.error('[Gifts] Could not save gift code uses after a rename:', err));
  }

  /** Puts a code's gift in the player's mailbox, once per account and set. */
  async redeem(username: string, code: string): Promise<GiftCodeReward> {
    this.check(username, code);
    return new Promise((resolve, reject) => {
      this.asked.push({ username, code, resolve, reject });
      void this.inOrder(() => this.redeemAsked());
    });
  }

  /** Each run settles at least the oldest request, and each request starts a run, so none is left waiting. */
  private async redeemAsked(): Promise<void> {
    const batch = new Map<string, { asked: Asked; set: GiftCodeSet; use: GiftCodeUse }>();
    const fresh: GiftCodeUse[] = [];
    const later: Asked[] = [];
    for (const asked of this.asked.splice(0, REDEEMED_TOGETHER)) {
      try {
        const { account, set, code, mine } = this.check(asked.username, asked.code);
        if (batch.has(account.username)) {
          later.push(asked);
          continue;
        }
        const use: GiftCodeUse = mine ?? { id: randomUUID(), setId: set.id, email: account.email, username: account.username, code, at: this.now(), pending: true };
        if (!mine) {
          this.uses.count(use);
          fresh.push(use);
        }
        batch.set(account.username, { asked, set, use });
      } catch (err) {
        asked.reject(err);
      }
    }
    this.asked.unshift(...later);
    try {
      if (fresh.length > 0) await this.uses.save(fresh);
      if (batch.size > 0) await this.deliver([...batch.values()]);
      for (const { asked, set } of batch.values()) asked.resolve({ contents: set.contents, ...(set.itemName ? { itemName: set.itemName } : {}) });
    } catch (err) {
      for (const { asked } of batch.values()) asked.reject(err);
    }
  }

  /** After a failure a use stays pending: the gift may be on disk already, and asking again sends the same one. */
  private async deliver(batch: readonly { set: GiftCodeSet; use: GiftCodeUse }[]): Promise<void> {
    const gifts = new Map(batch.map(({ set, use }) => [use.username, [{
      ...set.contents, id: entryIdOf(use), fromUsername: STAFF_SENDER_NAME, sentAt: this.now(), staffGiftId: set.id,
    }]]));
    await this.deps.playerManager().deliverStaffGifts(gifts, () => this.uses.settle(batch.map(({ use }) => use)));
  }

  /** What this player would get for a code, or a refusal. `mine` is a use of theirs whose gift hasn't arrived. */
  private check(username: string, rawCode: string): { account: Account & { username: string }; set: GiftCodeSet; code: string; mine?: GiftCodeUse } {
    const account = this.deps.accountStore.findByUsername(username);
    const unfinished = account && this.findUnfinished(account.email, normalizeGiftCode(rawCode));
    const { set, code } = unfinished ?? this.findUsable(rawCode);
    if (!isNamed(account) || !this.deps.audiences.canReceive(username)) throw new StaffRefusal('Choose a class first.', 409);
    const mine = this.uses.by(set.id, account.email);
    if (mine && !mine.pending) throw new StaffRefusal('You already used this gift.', 409);
    if (!mine && this.uses.countOfCode(set.id, code) >= set.usesPerCode) throw new StaffRefusal('That code has been used up.', 409);
    if (set.contents.itemId && !this.deps.contentStore().getItem(set.contents.itemId)) {
      throw new StaffRefusal('This gift can\'t be delivered right now. Try again later.', 409);
    }
    return { account, set, code, mine };
  }

  /** A use that failed half way is still owed, even if its codes have been turned off or have expired since. */
  private findUnfinished(email: string, compared: string): { set: GiftCodeSet; code: string } | undefined {
    for (const set of this.log.all()) {
      const use = this.uses.by(set.id, email);
      if (use?.pending && set.codes.some(code => normalizeGiftCode(code) === compared)) return { set, code: use.code };
    }
    return undefined;
  }

  private findUsable(rawCode: string): { set: GiftCodeSet; code: string } {
    const found = this.setByCode.get(normalizeGiftCode(rawCode));
    const set = found && this.log.find(found.setId);
    const now = this.now();
    if (!set || set.offAt !== undefined || (set.startsAt ?? 0) > now) throw new StaffRefusal('That code isn\'t valid.', 404);
    if (set.expiresAt <= now) throw new StaffRefusal('That code has expired.', 409);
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

  /** All the uses of a batch, so staff can see which codes are left, but only the newest of a shared code. */
  private toView(set: GiftCodeSet): GiftCodeSetView {
    const uses = this.uses.of(set.id);
    return {
      ...set,
      status: this.statusOf(set, uses.length),
      useCount: uses.length,
      uses: (set.codes.length > 1 ? uses : uses.slice(-GIFT_CODE_USES_SHOWN)).map(({ email, username, code, at }) => (
        { username: this.deps.accountStore.findByEmail(email)?.username ?? username, code, at })).reverse(),
    };
  }

  private statusOf(set: GiftCodeSet, useCount: number): GiftCodeStatus {
    const now = this.now();
    if (set.offAt !== undefined) return 'off';
    if (set.expiresAt <= now) return 'ended';
    if ((set.startsAt ?? 0) > now) return 'waiting';
    return useCount >= set.codes.length * set.usesPerCode ? 'used_up' : 'on';
  }
}

function entryIdOf(use: GiftCodeUse): string {
  return `gift_code_${use.id}`;
}

function isNamed(account: Account | null): account is Account & { username: string } {
  return !!account?.username;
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
