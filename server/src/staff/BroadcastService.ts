import { MAX_BROADCAST_TEXT, OUTBOUND_CHANNELS, cleanStaffText, describeEventModifiers, isWorldEventNotice, worldEventNoticeId } from '@idle-party-rpg/shared';
import type { ActiveWorldEvent, BroadcastPreview, BroadcastTopic, BroadcastView, OutboundChannel, StaffAudience } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../game/PlayerManager.js';
import { WORLD_EVENTS_PER_DAY } from '../game/social/NotificationService.js';
import type { NotifyVars } from '../game/social/NotificationService.js';
import { renameInList, renamed } from '../game/UsernameKeyed.js';
import { SAMPLE_NAMES } from './GiftService.js';
import type { StaffActor } from './GiftService.js';
import { parseStaffAudience, renameInAudience } from './StaffAudience.js';
import type { StaffAudiences } from './StaffAudience.js';
import { StaffLog } from './StaffLogStore.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffPreviews, StaffRefusal } from './StaffPreviews.js';

export const BROADCASTS_PER_HOUR = 5;
/** Pushes, emails and Discord messages go out a few at a time, so the email provider doesn't refuse a burst. */
export const OUTBOUND_PER_SECOND = 10;
/** Starts at the same moment are recorded a little after it. */
const START_NOTICE_GRACE_MS = 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** What a player's settings are checked against for each topic. */
const TOPIC_EVENTS: Readonly<Record<BroadcastTopic, string>> = {
  general: 'server_announcement',
  world_event: 'world_announcement',
};

export interface BroadcastRecord extends BroadcastView {
  audience: StaffAudience;
}

interface BroadcastDraft {
  audience: StaffAudience;
  audienceLabel: string;
  text: string;
  critical: boolean;
  topic: BroadcastTopic;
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
  private readonly worldEventsBeingRecorded = new Set<BroadcastRecord>();
  private readonly runsHandled = new Set<string>();
  /** Players an announcement has yet to reach, a list for each on its way. */
  private readonly unreached = new Set<string[]>();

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

  preview(actor: StaffActor, raw: { audience?: unknown; text?: unknown; critical?: unknown; topic?: unknown; channels?: unknown }): BroadcastPreview {
    const text = typeof raw.text === 'string' ? cleanStaffText(raw.text) : '';
    if (!text) throw new StaffRefusal('Write the announcement first.');
    if (text.length > MAX_BROADCAST_TEXT) throw new StaffRefusal(`An announcement can be at most ${MAX_BROADCAST_TEXT} characters.`);
    if (raw.critical !== undefined && typeof raw.critical !== 'boolean') throw new StaffRefusal('critical must be true or false.');
    const topic = parseTopic(raw.topic);
    if (topic === 'world_event' && raw.critical) throw new StaffRefusal('World event news can\'t be critical: players choose whether they get it.');
    const channels = parseChannels(raw.channels);
    if (channels.includes('discord') && !this.deps.playerManager().notify.channelsSetUp().includes('discord')) throw new StaffRefusal('Discord isn\'t set up on this server.');
    const audience = parseStaffAudience(raw.audience);
    const { usernames: chosen, label, unknownNames, unreachableNames } = this.deps.audiences.resolve(audience, { withGuests: true });
    const { notify } = this.deps.playerManager();
    const eventKey = TOPIC_EVENTS[topic];
    const usernames = topic === 'general'
      ? chosen
      : chosen.filter(username => (['in_app', ...channels] as const).some(channel => notify.reaches(username, eventKey, channel)));
    const draft: BroadcastDraft = { audience, audienceLabel: label, text, critical: raw.critical === true, topic, channels, recipients: usernames };
    return {
      ...this.previews.put(actor.email, draft),
      audienceLabel: label,
      count: usernames.length,
      sample: usernames.slice(0, SAMPLE_NAMES),
      unknownNames,
      unreachableNames,
      text,
      critical: draft.critical,
      topic,
      channels,
      optedIn: Object.fromEntries(channels.map(channel => [
        channel, usernames.filter(username => notify.reaches(username, eventKey, channel)).length,
      ])),
    };
  }

  /** Sends a preview. Asking again with the same id returns the first send. */
  async send(actor: StaffActor, previewId: string): Promise<BroadcastView> {
    const running = this.running.get(previewId);
    if (running) return running;
    const earlier = this.log.find(previewId);
    if (earlier) return toView(earlier);

    const { recipients: chosen, ...draft } = this.previews.get(previewId, actor.email);
    const recipients = [...chosen];
    if (recipients.length === 0) throw new StaffRefusal('Nobody would get this.');
    const since = this.now() - HOUR_MS;
    if (this.log.all().filter(entry => entry.createdAt > since && !isWorldEventNotice(entry.id)).length + this.running.size >= BROADCASTS_PER_HOUR) {
      throw new StaffRefusal(`${BROADCASTS_PER_HOUR} announcements have gone out in the last hour. Wait before you send another.`, 429);
    }

    const isWorldEvent = draft.topic === 'world_event';
    if (isWorldEvent && this.worldEventsToday() >= WORLD_EVENTS_PER_DAY) {
      throw new StaffRefusal(`World event news has gone out ${WORLD_EVENTS_PER_DAY} times in the last 24 hours. Wait before you send more.`, 429);
    }

    this.previews.drop(previewId);
    this.unreached.add(recipients);
    const record: BroadcastRecord = { ...draft, id: previewId, by: actor.label, createdAt: this.now(), recipientCount: recipients.length };
    if (isWorldEvent) this.worldEventsBeingRecorded.add(record);
    const done = this.log.add(record).then(() => {
      console.log(`[Broadcast] ${actor.label} sent announcement ${record.id} to ${recipients.length} player(s)`);
      this.deliver(record, recipients);
      return toView(record);
    }).finally(() => {
      this.unreached.delete(recipients);
      this.running.delete(previewId);
      this.worldEventsBeingRecorded.delete(record);
    });
    this.running.set(previewId, done);
    return done;
  }

  /** The log keeps the names an announcement went to. */
  rename(oldUsername: string, newUsername: string): void {
    for (const usernames of this.unreached) renameInList(usernames, oldUsername, newUsername);
    this.previews.rewrite(draft => ({
      ...draft,
      audience: renameInAudience(draft.audience, oldUsername, newUsername),
      recipients: draft.recipients.map(name => renamed(name, oldUsername, newUsername)),
    }));
  }

  /** Tells players about each running event once per run. Past the daily limit a run stays without a notice. */
  announceWorldEvents(events: readonly ActiveWorldEvent[]): void {
    for (const event of events) {
      const id = worldEventNoticeId(event);
      if (this.runsHandled.has(id)) continue;
      this.runsHandled.add(id);
      if (this.log.find(id)) continue;
      if (this.worldEventsToday() >= WORLD_EVENTS_PER_DAY || this.wasHeldBackAtStart(event)) {
        console.log(`[Broadcast] No notice for world event ${event.id}: ${WORLD_EVENTS_PER_DAY} went out in the last 24 hours`);
        continue;
      }
      this.announceRun(id, event).catch(err => console.error(`[Broadcast] Notice for world event ${event.id} failed:`, err));
    }
  }

  /** Read from the log, so a start over the limit stays silent after a restart too. */
  private wasHeldBackAtStart({ startsAt }: ActiveWorldEvent): boolean {
    const until = startsAt + START_NOTICE_GRACE_MS;
    return this.log.all().filter(entry => entry.topic === 'world_event' && entry.createdAt > until - DAY_MS && entry.createdAt <= until).length >= WORLD_EVENTS_PER_DAY;
  }

  private async announceRun(id: string, event: ActiveWorldEvent): Promise<void> {
    const { notify } = this.deps.playerManager();
    const channels = notify.channelsSetUp();
    const audience: StaffAudience = { kind: 'everyone' };
    const { usernames, label } = this.deps.audiences.resolve(audience, { withGuests: true });
    const recipients = usernames.filter(username => (['in_app', ...channels] as const).some(channel => notify.reaches(username, TOPIC_EVENTS.world_event, channel)));
    const effects = describeEventModifiers(event.modifiers);
    const text = cleanStaffText(`${event.name} has started! ${event.description}${effects ? ` (${effects})` : ''}`).slice(0, MAX_BROADCAST_TEXT);
    const record: BroadcastRecord = {
      id, by: 'World event', createdAt: this.now(), audience, audienceLabel: label, text,
      critical: false, topic: 'world_event', channels, recipientCount: recipients.length,
    };
    this.worldEventsBeingRecorded.add(record);
    this.unreached.add(recipients);
    try {
      await this.log.add(record);
    } finally {
      this.worldEventsBeingRecorded.delete(record);
      this.unreached.delete(recipients);
    }
    this.deliver(record, recipients);
  }

  /** World event news to everyone in the last 24 hours. A daily event's news from yesterday doesn't count, though it can be a moment late. */
  worldEventsToEveryoneToday(): number {
    return this.worldEventsSince(this.now() - DAY_MS + START_NOTICE_GRACE_MS).filter(({ audience }) => audience.kind === 'everyone').length;
  }

  private worldEventsToday(): number {
    return this.worldEventsSince(this.now() - DAY_MS).length;
  }

  private worldEventsSince(since: number): BroadcastRecord[] {
    return [...this.log.all().filter(entry => entry.topic === 'world_event' && entry.createdAt > since), ...this.worldEventsBeingRecorded];
  }

  private deliver({ id, text, critical, channels, topic = 'general' }: BroadcastRecord, previewed: readonly string[]): void {
    const pm = this.deps.playerManager();
    const eventKey = TOPIC_EVENTS[topic];
    const recipients = previewed.filter(username => this.deps.audiences.canBeTold(username));
    const inGame = topic === 'general' ? recipients : recipients.filter(username => pm.notify.reaches(username, eventKey, 'in_app'));
    pm.broadcastServerMessage(text, new Set(inGame));
    const title = topic === 'world_event' ? 'World event' : critical ? 'Important notice' : 'Announcement';
    const vars = { title, body: text, entryId: id };
    for (const username of inGame) {
      pm.notify.notify(username, critical ? 'server_notice' : eventKey, { ...vars, onlyChannels: ['in_app'] });
    }
    const outside = recipients.filter(username => channels.some(channel => pm.notify.reaches(username, eventKey, channel)));
    this.sendOutside(outside, eventKey, critical, { ...vars, onlyChannels: channels });
  }

  private sendOutside(usernames: string[], eventKey: string, critical: boolean, vars: NotifyVars): void {
    if (usernames.length === 0) {
      this.unreached.delete(usernames);
      return;
    }
    this.unreached.add(usernames);
    const { notify } = this.deps.playerManager();
    for (const username of usernames.splice(0, OUTBOUND_PER_SECOND)) {
      const inInbox = critical || notify.reaches(username, eventKey, 'in_app');
      notify.notify(username, eventKey, { ...vars, inInbox });
    }
    setTimeout(() => this.sendOutside(usernames, eventKey, critical, vars), 1000).unref();
  }
}

function parseTopic(raw: unknown): BroadcastTopic {
  if (raw === undefined) return 'general';
  if (raw !== 'general' && raw !== 'world_event') throw new StaffRefusal('topic must be general or world_event.');
  return raw;
}

function parseChannels(raw: unknown): OutboundChannel[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every(channel => (OUTBOUND_CHANNELS as readonly unknown[]).includes(channel))) {
    throw new StaffRefusal(`channels may hold ${OUTBOUND_CHANNELS.join(', ')}.`);
  }
  return OUTBOUND_CHANNELS.filter(channel => raw.includes(channel));
}

function toView({ audience: _audience, ...record }: BroadcastRecord): BroadcastView {
  return record;
}
