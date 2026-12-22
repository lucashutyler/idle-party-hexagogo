import { EVERYONE_CONFIRMATION, STAFF_SENDER_NAME } from '@idle-party-rpg/shared';
import type { GiftBatchView, GiftPreview, MailboxContents, MailboxEntry, StaffAudience } from '@idle-party-rpg/shared';
import type { ContentStore } from '../game/ContentStore.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import { renamed } from '../game/UsernameKeyed.js';
import { StaffLog } from './StaffLogStore.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffPreviews, StaffRefusal } from './StaffPreviews.js';
import { parseStaffAudience, renameInAudience } from './StaffAudience.js';
import type { StaffAudiences } from './StaffAudience.js';
import { parseStaffContents } from './staffContents.js';

export const SAMPLE_NAMES = 20;

export interface StaffActor {
  email: string;
  label: string;
}

/** One send, as recorded. `recipients` is fixed when it is confirmed. */
export interface GiftBatch {
  id: string;
  by: string;
  createdAt: number;
  audience: StaffAudience;
  audienceLabel: string;
  contents: MailboxContents;
  itemName?: string;
  recipients: string[];
  status: 'sending' | 'sent';
  sentAt?: number;
  sentCount?: number;
}

type GiftDraft = Pick<GiftBatch, 'audience' | 'audienceLabel' | 'contents' | 'itemName' | 'recipients'> & { confirmation?: string };

export interface GiftServiceDeps {
  playerManager: () => PlayerManager;
  contentStore: () => ContentStore;
  audiences: StaffAudiences;
  store: StaffLogStore<GiftBatch>;
  now?: () => number;
}

/** Items and gold from staff, sent through the mailbox. See docs/architecture/social.md → Gifts from staff. */
export class GiftService {
  private readonly log: StaffLog<GiftBatch>;
  private readonly previews: StaffPreviews<GiftDraft>;
  private readonly running = new Map<string, Promise<GiftBatchView>>();
  private readonly now: () => number;

  constructor(private readonly deps: GiftServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.log = new StaffLog(deps.store);
    this.previews = new StaffPreviews(this.now);
  }

  /** Call once the mailboxes are restored and before any player can connect. */
  async load(): Promise<void> {
    await this.log.load();
    const { mailboxes } = this.deps.playerManager();
    for (const batch of this.log.all()) {
      // The mailbox file is written whole, so one gift from this send in it means they all arrived.
      if (batch.status !== 'sending' || !mailboxes.holdsStaffGift(batch.id)) continue;
      await this.log.replace({ ...batch, status: 'sent', sentAt: this.now(), sentCount: batch.recipients.length });
      console.log(`[Gifts] Gift ${batch.id} had arrived before the restart; marked as sent`);
    }
  }

  list(): GiftBatchView[] {
    return [...this.log.all()].reverse().map(toView);
  }

  preview(actor: StaffActor, rawAudience: unknown, rawContents: unknown): GiftPreview {
    const contents = parseStaffContents(rawContents, this.deps.contentStore());
    const audience = parseStaffAudience(rawAudience);
    const { usernames, label, isEveryone, unknownNames, unreachableNames } = this.deps.audiences.resolve(audience);
    const itemName = contents.itemId ? this.deps.contentStore().getItem(contents.itemId)?.name : undefined;
    const draft: GiftDraft = {
      audience, audienceLabel: label, contents, recipients: usernames,
      ...(itemName ? { itemName } : {}),
      ...(isEveryone ? { confirmation: EVERYONE_CONFIRMATION } : {}),
    };
    return {
      ...this.previews.put(actor.email, draft),
      audienceLabel: label,
      count: usernames.length,
      sample: usernames.slice(0, SAMPLE_NAMES),
      unknownNames,
      unreachableNames,
      contents,
      ...(itemName ? { itemName } : {}),
      ...(draft.confirmation ? { confirmation: draft.confirmation } : {}),
    };
  }

  /** Sends a preview. The preview's id becomes the send's, so asking again can't send twice. */
  async send(actor: StaffActor, previewId: string, confirmation: unknown): Promise<GiftBatchView> {
    if (this.running.has(previewId) || this.log.find(previewId)) return this.continue(previewId);

    const { confirmation: expected, ...draft } = this.previews.get(previewId, actor.email);
    if (draft.recipients.length === 0) throw new StaffRefusal('Nobody would get this.');
    if (expected && confirmation !== expected) throw new StaffRefusal(`Type ${expected} to send this to every player.`);
    parseStaffContents(draft.contents, this.deps.contentStore());

    this.previews.drop(previewId);
    const batch: GiftBatch = { ...draft, id: previewId, by: actor.label, createdAt: this.now(), status: 'sending' };
    return this.run(batch, async () => {
      await this.log.add(batch);
      console.log(`[Gifts] ${actor.label} is sending gift ${batch.id} to ${batch.recipients.length} player(s)`);
      return this.deliver(this.log.find(batch.id) ?? batch);
    });
  }

  /** Gifts still to go out follow their players; a finished send keeps the names it went to. */
  rename(oldUsername: string, newUsername: string): void {
    const move = <T extends Pick<GiftBatch, 'audience' | 'recipients'>>(gift: T): T => ({
      ...gift,
      audience: renameInAudience(gift.audience, oldUsername, newUsername),
      recipients: gift.recipients.map(name => renamed(name, oldUsername, newUsername)),
    });
    this.previews.rewrite(move);
    this.log.rewrite(batch => (batch.status === 'sending' && batch.recipients.includes(oldUsername) ? move(batch) : batch));
  }

  /** Finishes a send that stopped before anyone got it. A finished one is left alone. */
  async continue(id: string): Promise<GiftBatchView> {
    const running = this.running.get(id);
    if (running) return running;
    const batch = this.log.find(id);
    if (!batch) throw new StaffRefusal('That gift is not in the log.', 404);
    if (batch.status === 'sent') return toView(batch);
    parseStaffContents(batch.contents, this.deps.contentStore());
    return this.run(batch, () => this.deliver(batch));
  }

  private run(batch: GiftBatch, work: () => Promise<GiftBatchView>): Promise<GiftBatchView> {
    const done = work().finally(() => this.running.delete(batch.id));
    this.running.set(batch.id, done);
    return done;
  }

  private async deliver(batch: GiftBatch): Promise<GiftBatchView> {
    const sentAt = this.now();
    const recipients = batch.recipients.filter(username => this.deps.audiences.canReceive(username));
    const gifts = new Map(recipients.map((username): [string, MailboxEntry[]] => [username, [{
      ...batch.contents,
      id: `gift_${batch.id}_${username}`,
      fromUsername: STAFF_SENDER_NAME,
      sentAt,
      staffGiftId: batch.id,
    }]]));
    const sent: GiftBatch = { ...batch, status: 'sent', sentAt, sentCount: recipients.length };
    await this.deps.playerManager().deliverStaffGifts(gifts, () => this.log.replace(sent));
    console.log(`[Gifts] Gift ${batch.id} reached ${recipients.length} player(s)`);
    return toView(sent);
  }
}

function toView({ audience: _audience, recipients, ...batch }: GiftBatch): GiftBatchView {
  return { ...batch, recipientCount: recipients.length };
}
