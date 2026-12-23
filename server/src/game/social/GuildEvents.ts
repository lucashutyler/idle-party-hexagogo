import { randomUUID } from 'crypto';
import {
  GUILD_EVENT_KEEP_MS, GUILD_EVENT_MAX_AHEAD_MS, GUILD_EVENT_MIN_LEAD_MS, GUILD_EVENT_REMINDER_MS, GUILD_LOG_STAFF, MAX_GUILD_EVENT_TITLE,
  cleanGuildEventTitle, isGuildEventAnswer, outranks,
} from '@idle-party-rpg/shared';
import type { GuildEventInfo, GuildLogEntry, ReportedGuildEvent } from '@idle-party-rpg/shared';
import { hasBlockedTermInText } from '../../auth/nameFilter.js';
import type { GuildData, SavedGuildEvent } from './GuildStore.js';
import { GUILD_TEXT_BLOCKED, RANK_REFUSALS, NOT_IN_A_GUILD, OUTRANKED } from './GuildSystem.js';
import type { GuildSystem } from './GuildSystem.js';

export const GUILD_EVENT_NOT_FOUND = 'That event is no longer planned.';

const namesEvent = (entry: GuildLogEntry, title: string): boolean =>
  (entry.kind === 'event_planned' || entry.kind === 'event_cancelled') && entry.detail === title;

export interface GuildEventReminder {
  guild: GuildData;
  event: SavedGuildEvent;
  usernames: string[];
}

/** The dates a guild has planned. See docs/architecture/social.md → Guild events. */
export class GuildEvents {
  constructor(private readonly guilds: GuildSystem, private readonly now: () => number = () => Date.now()) {}

  /** `dungeonId` has been checked against the content by the caller. Whoever plans an event is going. */
  create(actor: string, text: string, startsAt: number, dungeonId?: string): GuildData | string {
    const guild = this.guilds.getPlayerGuild(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.guilds.allows(guild, actor, 'events')) return RANK_REFUSALS.events;
    const title = cleanGuildEventTitle(text);
    if (!title) return 'Give the event a name.';
    if (title.length > MAX_GUILD_EVENT_TITLE) return `An event's name can be up to ${MAX_GUILD_EVENT_TITLE} characters.`;
    if (hasBlockedTermInText(title)) return GUILD_TEXT_BLOCKED;
    const muted = this.guilds.muteRefusal(guild, actor);
    if (muted) return muted;
    const wait = startsAt - this.now();
    if (!Number.isFinite(startsAt) || wait < GUILD_EVENT_MIN_LEAD_MS) return 'Pick a time at least 5 minutes from now.';
    if (wait > GUILD_EVENT_MAX_AHEAD_MS) return 'Pick a time in the next 60 days.';
    const planned = this.listed(guild);
    const { eventSlots } = this.guilds.limitsOf(guild);
    if (planned.length >= eventSlots) return `A guild can have ${eventSlots} events planned. Cancel one first.`;

    const event: SavedGuildEvent = {
      id: randomUUID(),
      title,
      ...(dungeonId ? { dungeonId } : {}),
      startsAt,
      createdBy: actor,
      replies: [{ username: actor, answer: 'going' }],
      ...(wait <= GUILD_EVENT_REMINDER_MS ? { reminded: true as const } : {}),
    };
    guild.events = [...planned, event];
    this.guilds.record(guild, { kind: 'event_planned', actor, detail: title });
    return guild;
  }

  /** Your own, or with the permission one planned by a lower rank or by someone who has left. */
  cancel(actor: string, id: string): GuildData | string {
    const guild = this.guilds.getPlayerGuild(actor);
    if (!guild) return NOT_IN_A_GUILD;
    const event = this.listed(guild).find(e => e.id === id);
    if (!event) return GUILD_EVENT_NOT_FOUND;
    if (event.createdBy !== actor) {
      if (!this.guilds.allows(guild, actor, 'events')) return RANK_REFUSALS.events;
      const planner = guild.members.some(m => m.username === event.createdBy);
      if (planner && !outranks(this.guilds.rankOf(guild, actor), this.guilds.rankOf(guild, event.createdBy))) return OUTRANKED;
    }
    this.setEvents(guild, this.listed(guild).filter(e => e.id !== id));
    this.guilds.record(guild, { kind: 'event_cancelled', actor, detail: event.title });
    return guild;
  }

  /** What staff can remove: events still planned, and `reported` ones the guild's log still names. */
  removable(guild: GuildData, reported: readonly ReportedGuildEvent[] = []): ReportedGuildEvent[] {
    const planned = this.listed(guild).map(({ id, title }) => ({ id, title }));
    const gone = reported.filter(({ id, title }) => !planned.some(e => e.id === id) && guild.log?.some(entry => namesEvent(entry, title)));
    return [...planned, ...gone];
  }

  /** Takes an event and its name out of the guild for the staff. False when `removable` doesn't list it. */
  removeForStaff(guild: GuildData, id: string, reported: readonly ReportedGuildEvent[] = []): boolean {
    const event = this.removable(guild, reported).find(e => e.id === id);
    if (!event) return false;
    this.setEvents(guild, this.listed(guild).filter(e => e.id !== id));
    guild.log = guild.log?.map((entry) => {
      if (!namesEvent(entry, event.title)) return entry;
      const { detail: _detail, ...rest } = entry;
      return rest;
    });
    this.guilds.record(guild, { kind: 'cleared', actor: GUILD_LOG_STAFF, field: 'event' });
    return true;
  }

  answer(username: string, id: string, answer: unknown): GuildData | string {
    const guild = this.guilds.getPlayerGuild(username);
    if (!guild) return NOT_IN_A_GUILD;
    if (!isGuildEventAnswer(answer)) return 'That isn\'t an answer.';
    const event = this.listed(guild).find(e => e.id === id);
    if (!event) return GUILD_EVENT_NOT_FOUND;
    event.replies = [...event.replies.filter(r => r.username !== username), { username, answer }];
    return guild;
  }

  /** Soonest first. */
  view(guild: GuildData): GuildEventInfo[] {
    return this.listed(guild)
      .map(({ reminded: _reminded, ...event }) => event)
      .sort((a, b) => a.startsAt - b.startsAt);
  }

  /** Events starting soon that haven't been announced, each only once, with who said they would or might come. */
  takeDueReminders(): GuildEventReminder[] {
    const now = this.now();
    const due: GuildEventReminder[] = [];
    for (const guild of this.guilds.getAll()) {
      for (const event of guild.events ?? []) {
        if (event.reminded || event.startsAt - now > GUILD_EVENT_REMINDER_MS) continue;
        event.reminded = true;
        if (event.startsAt > now) due.push({ guild, event, usernames: event.replies.filter(r => r.answer !== 'no').map(r => r.username) });
      }
    }
    return due;
  }

  /** Drops events that are over. Returns the guilds that lost one. */
  prune(): GuildData[] {
    return this.guilds.getAll().filter((guild) => {
      const listed = this.listed(guild);
      if (listed.length === (guild.events?.length ?? 0)) return false;
      this.setEvents(guild, listed);
      return true;
    });
  }

  private listed(guild: GuildData): SavedGuildEvent[] {
    const cutoff = this.now() - GUILD_EVENT_KEEP_MS;
    return (guild.events ?? []).filter(event => event.startsAt > cutoff);
  }

  private setEvents(guild: GuildData, events: SavedGuildEvent[]): void {
    if (events.length > 0) guild.events = events;
    else delete guild.events;
  }
}
