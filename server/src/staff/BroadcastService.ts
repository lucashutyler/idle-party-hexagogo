import { MAX_BROADCAST_TEXT, OUTBOUND_CHANNELS, cleanStaffText } from '@idle-party-rpg/shared';
import type { BroadcastPreview, BroadcastView, OutboundChannel, StaffAudience } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../game/PlayerManager.js';
import { SAMPLE_NAMES } from './GiftService.js';
import type { StaffActor } from './GiftService.js';
import { parseStaffAudience } from './StaffAudience.js';
import type { StaffAudiences } from './StaffAudience.js';
import { StaffLog } from './StaffLogStore.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffPreviews, StaffRefusal } from './StaffPreviews.js';

export const BROADCASTS_PER_HOUR = 5;
/** Pushes and emails go out a few at a time, so the email provider doesn't refuse a burst. */
export const OUTBOUND_PER_SECOND = 10;
const HOUR_MS = 60 * 60_000;

export interface BroadcastRecord extends BroadcastView {
  audience: StaffAudience;
}

interface BroadcastDraft {
  audience: StaffAudience;
  audienceLabel: string;
  text: string;
  critical: boolean;
  channels: OutboundChannel[];
  recipients: string[];
}

export interface BroadcastServiceDeps {
  playerManager: () => PlayerManager;
  audiences: StaffAudiences;
  store: StaffLogStore<BroadcastRecord>;
  now?: () => number;
}

/** Announcements from staff to Server chat and notifications. See docs/architecture/notifications.md → Broadcasts. */
export class BroadcastService {
  private readonly log: StaffLog<BroadcastRecord>;
  private readonly previews: StaffPreviews<BroadcastDraft>;
  private readonly running = new Map<string, Promise<BroadcastView>>();
  private readonly now: () => number;

  constructor(private readonly deps: BroadcastServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.log = new StaffLog(deps.store);
    this.previews = new StaffPreviews(this.now);
  }

  load(): Promise<void> {
    return this.log.load();
  }

  list(): BroadcastView[] {
    return [...this.log.all()].reverse().map(toView);
  }

  preview(actor: StaffActor, raw: { audience?: unknown; text?: unknown; critical?: unknown; channels?: unknown }): BroadcastPreview {
    const text = typeof raw.text === 'string' ? cleanStaffText(raw.text) : '';
    if (!text) throw new StaffRefusal('Write the announcement first.');
    if (text.length > MAX_BROADCAST_TEXT) throw new StaffRefusal(`An announcement can be at most ${MAX_BROADCAST_TEXT} characters.`);
    if (raw.critical !== undefined && typeof raw.critical !== 'boolean') throw new StaffRefusal('critical must be true or false.');
    const channels = parseChannels(raw.channels);
    const audience = parseStaffAudience(raw.audience);
    const { usernames, label, unknownNames, unreachableNames } = this.deps.audiences.resolve(audience);
    const draft: BroadcastDraft = { audience, audienceLabel: label, text, critical: raw.critical === true, channels, recipients: usernames };
    const { notify } = this.deps.playerManager();
    return {
      ...this.previews.put(actor.email, draft),
      audienceLabel: label,
      count: usernames.length,
      sample: usernames.slice(0, SAMPLE_NAMES),
      unknownNames,
      unreachableNames,
      text,
      critical: draft.critical,
      channels,
      optedIn: Object.fromEntries(channels.map(channel => [
        channel, usernames.filter(username => notify.reaches(username, 'server_announcement', channel)).length,
      ])),
    };
  }

  /** Sends a preview. Asking again with the same id returns the first send. */
  async send(actor: StaffActor, previewId: string): Promise<BroadcastView> {
    const running = this.running.get(previewId);
    if (running) return running;
    const earlier = this.log.find(previewId);
    if (earlier) return toView(earlier);

    const { recipients, ...draft } = this.previews.get(previewId, actor.email);
    if (recipients.length === 0) throw new StaffRefusal('Nobody would get this.');
    const since = this.now() - HOUR_MS;
    if (this.log.all().filter(entry => entry.createdAt > since).length + this.running.size >= BROADCASTS_PER_HOUR) {
      throw new StaffRefusal(`${BROADCASTS_PER_HOUR} announcements have gone out in the last hour. Wait before you send another.`, 429);
    }

    this.previews.drop(previewId);
    const record: BroadcastRecord = { ...draft, id: previewId, by: actor.label, createdAt: this.now(), recipientCount: recipients.length };
    const done = this.log.add(record).then(() => {
      console.log(`[Broadcast] ${actor.label} sent announcement ${record.id} to ${recipients.length} player(s)`);
      this.deliver(record, recipients);
      return toView(record);
    }).finally(() => this.running.delete(previewId));
    this.running.set(previewId, done);
    return done;
  }

  private deliver({ text, critical, channels }: BroadcastRecord, previewed: readonly string[]): void {
    const pm = this.deps.playerManager();
    const recipients = previewed.filter(username => this.deps.audiences.canReceive(username));
    pm.broadcastServerMessage(text, new Set(recipients));
    const title = critical ? 'Important notice' : 'Announcement';
    for (const username of recipients) {
      pm.notify.notify(username, critical ? 'server_notice' : 'server_announcement', { title, body: text, onlyChannels: ['in_app'] });
    }
    const outside = recipients.filter(username => channels.some(channel => pm.notify.reaches(username, 'server_announcement', channel)));
    this.sendOutside(outside, critical, { title, body: text, onlyChannels: channels });
  }

  private sendOutside(usernames: readonly string[], critical: boolean, vars: { title: string; body: string; onlyChannels: OutboundChannel[] }): void {
    if (usernames.length === 0) return;
    const { notify } = this.deps.playerManager();
    for (const username of usernames.slice(0, OUTBOUND_PER_SECOND)) {
      const inInbox = critical || notify.reaches(username, 'server_announcement', 'in_app');
      notify.notify(username, 'server_announcement', { ...vars, inInbox });
    }
    setTimeout(() => this.sendOutside(usernames.slice(OUTBOUND_PER_SECOND), critical, vars), 1000).unref();
  }
}

function parseChannels(raw: unknown): OutboundChannel[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every(channel => (OUTBOUND_CHANNELS as readonly unknown[]).includes(channel))) {
    throw new StaffRefusal('channels may hold browser_push and email.');
  }
  return OUTBOUND_CHANNELS.filter(channel => raw.includes(channel));
}

function toView({ audience: _audience, ...record }: BroadcastRecord): BroadcastView {
  return record;
}
