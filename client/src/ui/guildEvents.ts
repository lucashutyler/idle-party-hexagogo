import type { ClientSocialState, GuildEventAnswer, GuildEventInfo, GuildInfo, GuildMemberEntry, GuildRank } from '@idle-party-rpg/shared';
import {
  GUILD_EVENT_ANSWERS, GUILD_EVENT_ANSWER_LABELS, GUILD_EVENT_MAX_AHEAD_MS, GUILD_EVENT_REMINDER_MS, MAX_GUILD_EVENT_TITLE, cleanGuildEventTitle, guildRankAllows, guildRankOf, outranks,
} from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { openGuildForm } from './GuildWindows';
import { escapeHtml } from './ItemIcon';

/** In the reader's own time zone. */
export function guildEventTimeText(startsAt: number): string {
  return new Date(startsAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function unansweredGuildEvents(social: ClientSocialState | null, self: string, now = Date.now()): number {
  return (social?.guildEvents ?? []).filter(e => e.startsAt > now && !e.replies.some(r => r.username === self)).length;
}

/** The server decides again. */
export function canCancelGuildEvent(guild: GuildInfo, own: GuildRank, self: string, members: readonly GuildMemberEntry[], event: GuildEventInfo): boolean {
  if (event.createdBy === self) return true;
  if (!guildRankAllows(guild, own, 'events')) return false;
  const planner = members.find(m => m.username === event.createdBy);
  return !planner || outranks(own, guildRankOf(guild, planner));
}

function repliesHtml(event: GuildEventInfo): string {
  return GUILD_EVENT_ANSWERS.flatMap((answer) => {
    const names = event.replies.filter(r => r.answer === answer).map(r => r.username);
    return names.length === 0 ? [] : [`<div class="guild-event-replies">${GUILD_EVENT_ANSWER_LABELS[answer]} (${names.length}): ${names.map(escapeHtml).join(', ')}</div>`];
  }).join('');
}

export function guildEventHtml(event: GuildEventInfo, options: { self: string; canCancel: boolean; dungeonName?: string; now?: number }): string {
  const { self, canCancel, dungeonName, now = Date.now() } = options;
  const own = event.replies.find(r => r.username === self)?.answer;
  const id = escapeHtml(event.id);
  const title = escapeHtml(event.title);
  const answer = (value: GuildEventAnswer): string =>
    `<button type="button" class="social-filter-btn guild-event-answer${own === value ? ' active' : ''}" data-event-id="${id}" data-answer="${value}" aria-pressed="${own === value}">${GUILD_EVENT_ANSWER_LABELS[value]}</button>`;
  return `
    <div class="guild-event" role="group" aria-label="${title}">
      <div class="guild-event-title">${title}</div>
      <div class="social-user-sub guild-event-when">${escapeHtml(guildEventTimeText(event.startsAt))}${event.startsAt <= now ? ' · Started' : ''}</div>
      <div class="social-user-sub">Planned by ${escapeHtml(event.createdBy)}${dungeonName ? ` · ${escapeHtml(dungeonName)}` : ''}</div>
      ${repliesHtml(event)}
      <div class="guild-event-actions">
        ${GUILD_EVENT_ANSWERS.map(answer).join('')}
        ${canCancel ? `<button type="button" class="social-action-btn remove-friend guild-event-cancel" data-event-id="${id}">Cancel event</button>` : ''}
      </div>
    </div>`;
}

/** The value a `datetime-local` field takes for a moment, in local time. */
export function localDateTimeValue(at: number): string {
  const d = new Date(at);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The next full hour that still leaves time for the reminder. */
export function defaultEventStart(now: number): number {
  const start = new Date(now + GUILD_EVENT_REMINDER_MS + 60 * 60_000);
  return start.setMinutes(0, 0, 0);
}

export function openGuildEventForm(gameClient: GameClient, dungeons: readonly { id: string; name: string }[]): void {
  const state = gameClient.lastState;
  if (!state?.social?.guild) return;
  const self = state.username;
  const now = Date.now();
  const start = defaultEventStart(now);
  openGuildForm(gameClient, {
    title: 'Plan an event',
    saveLabel: 'Plan event',
    body: `
      <label class="guild-form-field">
        <span class="guild-form-label">Name</span>
        <input class="social-search" type="text" name="title" maxlength="${MAX_GUILD_EVENT_TITLE}" autocomplete="off" />
      </label>
      <label class="guild-form-field">
        <span class="guild-form-label">Starts</span>
        <input class="social-search" type="datetime-local" name="startsAt" value="${localDateTimeValue(start)}" min="${localDateTimeValue(now)}" max="${localDateTimeValue(now + GUILD_EVENT_MAX_AHEAD_MS)}" />
        <span class="guild-form-hint">Your own time. Each member sees it in theirs.</span>
      </label>
      ${dungeons.length > 0 ? `<label class="guild-form-field">
        <span class="guild-form-label">Dungeon</span>
        <select class="guild-finder-select" name="dungeonId">
          <option value="">No dungeon</option>
          ${dungeons.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`).join('')}
        </select>
      </label>` : ''}
      <div class="guild-form-hint">Members who answer Going or Maybe get a reminder 15 minutes before.</div>`,
    read: (f) => {
      const title = cleanGuildEventTitle(f.querySelector<HTMLInputElement>('[name="title"]')!.value);
      if (!title) return 'Give the event a name.';
      const startsAt = new Date(f.querySelector<HTMLInputElement>('[name="startsAt"]')!.value).getTime();
      if (!Number.isFinite(startsAt)) return 'Pick a day and a time.';
      const dungeonId = f.querySelector<HTMLSelectElement>('[name="dungeonId"]')?.value || undefined;
      const known = new Set((gameClient.lastState?.social?.guildEvents ?? []).map(e => e.id));
      return {
        send: () => gameClient.sendCreateGuildEvent(title, startsAt, dungeonId),
        isSaved: (_guild, _members, social) => (social.guildEvents ?? []).some(e => !known.has(e.id) && e.createdBy === self && e.title === title && e.startsAt === startsAt),
      };
    },
  });
}
