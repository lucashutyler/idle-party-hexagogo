import type { AssignableGuildRank, ClientSocialState, GuildFocus, GuildInfo, GuildLogEntry, GuildLogKind, GuildMemberEntry, GuildMuteInfo, GuildMuteMinutes, GuildPermission, GuildPermissions } from '@idle-party-rpg/shared';
import {
  ASSIGNABLE_GUILD_RANKS, DEFAULT_GUILD_PERMISSIONS, GUILD_ACHIEVEMENTS, GRANTABLE_GUILD_PERMISSIONS, GUILD_FOCUSES, GUILD_FOCUS_LABELS, GUILD_MUTE_MINUTES, GUILD_PERMISSION_LABELS, GUILD_RANK_LABELS, MAX_GUILD_DESCRIPTION,
  MAX_GUILD_MOTD, MAX_GUILD_TAG, cleanGuildDescription, cleanGuildMotd, guildRankOf, guildRanksToGive, isAssignableGuildRank, parseGuildTag,
} from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { formatChatDay, formatChatTime } from './chatModel';
import { ownGuildRank } from './guildPanel';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { setHtml } from './render';

const SAVE_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const TAG_SHAPE = 'A guild tag is 2 to 5 letters or numbers.';

type IsSaved = (guild: GuildInfo, members: readonly GuildMemberEntry[], social: ClientSocialState) => boolean;

export interface GuildFormOptions {
  title: string;
  body: string;
  saveLabel?: string;
  /** What to send, a reason it can't be sent, or null when nothing would change. */
  read: (form: HTMLFormElement) => { send: () => boolean; isSaved: IsSaved } | string | null;
}

/** A form that stays open with what was typed until the guild shows the change, so a refusal loses nothing. */
export function openGuildForm(gameClient: GameClient, options: GuildFormOptions): { form: HTMLFormElement; close: () => void } {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog guild-form" role="dialog" aria-modal="true" aria-label="${escapeHtml(options.title)}"><form novalidate>
      <div class="confirm-title">${escapeHtml(options.title)}</div>
      ${options.body}
      <div class="confirm-note guild-form-error" data-danger="1" role="alert" hidden></div>
      <div class="confirm-actions">
        <button type="button" class="pixel-btn confirm-cancel">Cancel</button>
        <button type="submit" class="pixel-btn confirm-ok">${escapeHtml(options.saveLabel ?? 'Save')}</button>
      </div>
    </form></div>
  `;
  const form = overlay.querySelector('form')!;
  const save = form.querySelector<HTMLButtonElement>('.confirm-ok')!;
  const error = form.querySelector<HTMLElement>('.guild-form-error')!;
  const saveLabel = save.textContent;
  let waitingFor: IsSaved | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const showError = (message: string): void => {
    clearTimeout(timer);
    waitingFor = null;
    save.disabled = false;
    save.textContent = saveLabel;
    error.textContent = message;
    error.hidden = message === '';
  };
  const unsubscribeState = gameClient.subscribe((state) => {
    const social = state.social;
    if (!social) return;
    if (!social.guild || waitingFor?.(social.guild, social.guildMembers ?? [], social)) close();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (waitingFor && code === 'guild_refused') showError(message);
  });
  const close = (): void => {
    clearTimeout(timer);
    unsubscribeState();
    unsubscribeErrors();
    release(overlay);
    overlay.remove();
  };

  overlay.addEventListener('click', (e) => e.stopPropagation());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (waitingFor) return;
    const change = options.read(form);
    if (change === null) {
      close();
      return;
    }
    if (typeof change === 'string') {
      showError(change);
      return;
    }
    showError('');
    waitingFor = change.isSaved;
    if (!change.send()) {
      showError(OFFLINE_NOTICE);
      return;
    }
    save.disabled = true;
    save.textContent = 'Saving…';
    timer = setTimeout(() => showError(NO_ANSWER), SAVE_TIMEOUT_MS);
  });
  form.querySelector('.confirm-cancel')!.addEventListener('click', close);

  document.body.appendChild(overlay);
  bringToFront(overlay, close);
  return { form, close };
}

function wireCounter(form: HTMLFormElement, field: HTMLTextAreaElement, max: number): void {
  const counter = form.querySelector(`[data-counter="${field.name}"]`)!;
  const paint = (): void => { counter.textContent = `${field.value.length} / ${max}`; };
  field.addEventListener('input', paint);
  paint();
}

export function openGuildInfoForm(gameClient: GameClient): void {
  const guild = gameClient.lastState?.social?.guild;
  if (!guild) return;
  const field = (name: string, label: string, value: string, max: number, rows: number, hint: string): string => `
    <label class="guild-form-field">
      <span class="guild-form-label">${label}<span class="guild-form-counter" data-counter="${name}"></span></span>
      <textarea class="suspension-textarea" name="${name}" maxlength="${max}" rows="${rows}">${escapeHtml(value)}</textarea>
      <span class="guild-form-hint">${hint}</span>
    </label>`;
  const { form } = openGuildForm(gameClient, {
    title: 'Edit guild page',
    body: field('motd', 'Message of the day', guild.motd ?? '', MAX_GUILD_MOTD, 3, 'Each member sees it in guild chat once, now or when they next log in.')
      + field('description', 'About the guild', guild.description ?? '', MAX_GUILD_DESCRIPTION, 6, 'Shown here to every member, with your name.'),
    read: (f) => {
      const value = (name: string): string => f.querySelector<HTMLTextAreaElement>(`[name="${name}"]`)!.value;
      const motd = cleanGuildMotd(value('motd'));
      const description = cleanGuildDescription(value('description'));
      const changes = {
        ...(motd !== (guild.motd ?? '') ? { motd } : {}),
        ...(description !== (guild.description ?? '') ? { description } : {}),
      };
      if (Object.keys(changes).length === 0) return null;
      return {
        send: () => gameClient.sendSetGuildInfo(changes),
        isSaved: g => (changes.motd === undefined || (g.motd ?? '') === motd) && (changes.description === undefined || (g.description ?? '') === description),
      };
    },
  });
  wireCounter(form, form.querySelector('[name="motd"]')!, MAX_GUILD_MOTD);
  wireCounter(form, form.querySelector('[name="description"]')!, MAX_GUILD_DESCRIPTION);
}

export function openGuildTagForm(gameClient: GameClient): void {
  const guild = gameClient.lastState?.social?.guild;
  if (!guild) return;
  openGuildForm(gameClient, {
    title: guild.tag ? 'Change tag' : 'Set a tag',
    body: `<label class="guild-form-field">
      <span class="guild-form-label">Tag</span>
      <input class="social-search guild-tag-input" type="text" name="tag" maxlength="${MAX_GUILD_TAG}" autocomplete="off" autocapitalize="characters" value="${escapeHtml(guild.tag ?? '')}" />
      <span class="guild-form-hint">2 to 5 letters or numbers. Everyone sees it beside your members' names. Leave it empty for no tag.</span>
    </label>`,
    read: (f) => {
      const typed = f.querySelector<HTMLInputElement>('[name="tag"]')!.value.trim();
      const tag = typed ? parseGuildTag(typed) : '';
      if (tag === null) return TAG_SHAPE;
      if (tag === (guild.tag ?? '')) return null;
      return { send: () => gameClient.sendSetGuildTag(tag), isSaved: g => (g.tag ?? '') === tag };
    },
  });
}

function samePermissions(a: GuildPermissions, b: GuildPermissions): boolean {
  return ASSIGNABLE_GUILD_RANKS.every(rank => a[rank].length === b[rank].length && a[rank].every(p => b[rank].includes(p)));
}

function currentPermissions(guild: GuildInfo): GuildPermissions {
  const { officer, member, recruit } = guild.permissions ?? DEFAULT_GUILD_PERMISSIONS;
  return { officer: [...officer], member: [...member], recruit: [...recruit] };
}

export function openGuildRankSettings(gameClient: GameClient): void {
  const guild = gameClient.lastState?.social?.guild;
  if (!guild) return;
  const before = currentPermissions(guild);
  const joinRank = guild.joinRank ?? 'member';
  const { guildWarRev, guildHallFloors } = gameClient.lastState?.social ?? {};
  const hidden: ReadonlySet<GuildPermission> = new Set<GuildPermission>([...(guildWarRev === undefined ? ['war' as const] : []), ...(guildHallFloors ? [] : ['hall' as const])]);
  const rankHtml = ASSIGNABLE_GUILD_RANKS.map(rank => `
    <fieldset class="guild-form-ranks">
      <legend>${GUILD_RANK_LABELS[rank]}</legend>
      ${GRANTABLE_GUILD_PERMISSIONS[rank].filter(p => !hidden.has(p)).map(permission => `
        <label class="report-reason"><input type="checkbox" name="${rank}" value="${permission}"${before[rank].includes(permission) ? ' checked' : ''}> ${GUILD_PERMISSION_LABELS[permission]}</label>`).join('')}
    </fieldset>`).join('');
  const joinHtml = (['member', 'recruit'] as const).map(rank => `
    <label class="report-reason"><input type="radio" name="joinRank" value="${rank}"${joinRank === rank ? ' checked' : ''}> ${GUILD_RANK_LABELS[rank]}</label>`).join('');
  openGuildForm(gameClient, {
    title: 'Rank settings',
    body: `<div class="confirm-body">Choose what each rank can do. The leader can do everything.</div>
      ${rankHtml}
      <fieldset class="guild-form-ranks"><legend>New members start as</legend>${joinHtml}</fieldset>`,
    read: (f) => {
      const checked = (rank: AssignableGuildRank): GuildPermissions[AssignableGuildRank] =>
        GRANTABLE_GUILD_PERMISSIONS[rank].filter(p => (hidden.has(p) ? before[rank].includes(p) : f.querySelector<HTMLInputElement>(`[name="${rank}"][value="${p}"]`)!.checked));
      const permissions: GuildPermissions = { officer: checked('officer'), member: checked('member'), recruit: checked('recruit') };
      const start = f.querySelector<HTMLInputElement>('[name="joinRank"][value="recruit"]')!.checked ? 'recruit' : 'member';
      if (start === joinRank && samePermissions(permissions, before)) return null;
      return {
        send: () => gameClient.sendSetGuildPermissions(permissions, start),
        isSaved: g => (g.joinRank ?? 'member') === start && samePermissions(currentPermissions(g), permissions),
      };
    },
  });
}

/** `onTransfer` is offered to the leader only. */
export function openGuildMemberRank(gameClient: GameClient, username: string, onTransfer: () => void): void {
  const state = gameClient.lastState;
  const social = state?.social ?? null;
  const own = ownGuildRank(social, state?.username ?? '');
  const guild = social?.guild;
  const member = (social?.guildMembers ?? []).find(m => m.username === username);
  if (!guild || !own || !member) return;
  const current = guildRankOf(guild, member);
  const choices = guildRanksToGive(guild, own, current);
  if (choices.length === 0) return;

  const { form, close } = openGuildForm(gameClient, {
    title: `${username}'s rank`,
    body: `<div class="report-reasons" role="radiogroup" aria-label="Rank">
        ${ASSIGNABLE_GUILD_RANKS.filter(rank => rank === current || choices.includes(rank)).map(rank => `
          <label class="report-reason"><input type="radio" name="rank" value="${rank}"${rank === current ? ' checked' : ''}> ${GUILD_RANK_LABELS[rank]}</label>`).join('')}
      </div>
      ${own === 'leader' ? '<button type="button" class="pixel-btn guild-form-transfer">Make guild leader…</button>' : ''}`,
    read: (f) => {
      const rank = f.querySelector<HTMLInputElement>('[name="rank"]:checked')?.value;
      if (!isAssignableGuildRank(rank) || rank === current) return null;
      return {
        send: () => gameClient.sendSetGuildRank(username, rank),
        isSaved: (g, members) => members.some(m => m.username === username && guildRankOf(g, m) === rank),
      };
    },
  });
  form.querySelector('.guild-form-transfer')?.addEventListener('click', () => {
    close();
    onTransfer();
  });
}

/** The leader's choice of whether the guild is in the finder, and what it says there. */
export function openGuildListingForm(gameClient: GameClient): void {
  const guild = gameClient.lastState?.social?.guild;
  if (!guild) return;
  const listed = guild.listed !== false;
  const focus = guild.focus ?? null;
  openGuildForm(gameClient, {
    title: 'Guild finder',
    body: `<label class="report-reason"><input type="checkbox" name="listed"${listed ? ' checked' : ''}> List this guild and take applications</label>
      <label class="guild-form-field">
        <span class="guild-form-label">Focus</span>
        <select class="guild-finder-select" name="focus">
          <option value="">No focus</option>
          ${GUILD_FOCUSES.map(f => `<option value="${f}"${f === focus ? ' selected' : ''}>${GUILD_FOCUS_LABELS[f]}</option>`).join('')}
        </select>
        <span class="guild-form-hint">Everyone can see a listed guild's name, tag, leader, size, activity, average level and focus.</span>
      </label>`,
    read: (f) => {
      const nextListed = f.querySelector<HTMLInputElement>('[name="listed"]')!.checked;
      const nextFocus = (f.querySelector<HTMLSelectElement>('[name="focus"]')!.value || null) as GuildFocus | null;
      if (nextListed === listed && nextFocus === focus) return null;
      return {
        send: () => gameClient.sendSetGuildListing(nextListed, nextFocus),
        isSaved: g => (g.listed !== false) === nextListed && (g.focus ?? null) === nextFocus,
      };
    },
  });
}

function muteLengthLabel(minutes: GuildMuteMinutes): string {
  if (minutes === null) return 'Until someone lifts it';
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

export function openGuildMuteForm(gameClient: GameClient, username: string): void {
  const social = gameClient.lastState?.social;
  if (!social?.guild) return;
  const where = social.guildAlliance ? 'guild and alliance chat' : 'guild chat';
  openGuildForm(gameClient, {
    title: `Mute ${username} in ${where}?`,
    body: `<div class="confirm-body">They can still read ${where}, and they are told how long the mute lasts.</div>
      <div class="report-reasons" role="radiogroup" aria-label="How long">
        ${GUILD_MUTE_MINUTES.map((minutes, i) => `
          <label class="report-reason"><input type="radio" name="minutes" value="${i}"${i === 0 ? ' checked' : ''}> ${muteLengthLabel(minutes)}</label>`).join('')}
      </div>`,
    saveLabel: 'Mute',
    read: (f) => {
      const minutes = GUILD_MUTE_MINUTES[Number(f.querySelector<HTMLInputElement>('[name="minutes"]:checked')!.value)];
      return {
        send: () => gameClient.sendMuteGuildMember(username, minutes),
        isSaved: (_guild, _members, social) => (social.guildMutes ?? []).some(m => m.username === username),
      };
    },
  });
}

export function muteEndText(mute: GuildMuteInfo): string {
  if (mute.until === null) return 'Until someone lifts it';
  const day = formatChatDay(mute.until);
  return `Until ${day === 'Today' ? '' : `${day}, `}${formatChatTime(mute.until)}`;
}

const LOG_FILTERS: readonly { id: string; label: string; kinds: readonly GuildLogKind[] | null }[] = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'invited', label: 'Invites', kinds: ['invited'] },
  { id: 'joined', label: 'Joined', kinds: ['created', 'joined', 'accepted', 'declined'] },
  { id: 'left', label: 'Left', kinds: ['left', 'removed'] },
  { id: 'ranks', label: 'Ranks', kinds: ['rank', 'leader', 'permissions', 'bank_limits'] },
  { id: 'info', label: 'Message and tag', kinds: ['info', 'cleared'] },
  { id: 'alliances', label: 'Alliances', kinds: ['ally_joined', 'ally_ended'] },
  { id: 'chat', label: 'Chat', kinds: ['muted', 'unmuted', 'message_removed'] },
  { id: 'events', label: 'Events', kinds: ['event_planned', 'event_cancelled', 'achievement', 'level', 'perk', 'hall_style', 'hall'] },
  { id: 'rooms', label: 'Guild rooms', kinds: ['war_team', 'war_won', 'war_kept', 'war_lost', 'war_failed'] },
];

const INFO_FIELDS: Readonly<Record<NonNullable<GuildLogEntry['field']>, string>> = {
  motd: 'the message of the day',
  description: 'the description',
  tag: 'the guild tag',
  finder: 'the guild finder settings',
  event: 'a planned event',
};

const UNFOUND_ROOM = 'a room you haven\'t found';

export function guildLogText(entry: GuildLogEntry): string {
  const { actor, target = 'someone' } = entry;
  switch (entry.kind) {
    case 'created': return `${actor} started the guild.`;
    case 'invited': return `${actor} invited ${target}.`;
    case 'joined': return `${actor} joined.`;
    case 'left': return `${actor} left.`;
    case 'removed': return `${actor} removed ${target}.`;
    case 'rank': return `${actor} changed ${target}'s rank to ${entry.rank ? GUILD_RANK_LABELS[entry.rank] : 'another rank'}.`;
    case 'leader': return `${target} took over as leader from ${actor}.`;
    case 'info': return `${actor} changed ${entry.field ? INFO_FIELDS[entry.field] : 'the guild'}.`;
    case 'permissions': return `${actor} changed the rank settings.`;
    case 'accepted': return `${actor} accepted ${target}'s application.`;
    case 'declined': return `${actor} turned down ${target}'s application.`;
    case 'muted': return `${actor} muted ${target} in guild chat${typeof entry.minutes === 'number' ? ` for ${muteLengthLabel(entry.minutes)}` : ' until someone lifts it'}.`;
    case 'unmuted': return `${actor} unmuted ${target} in guild chat.`;
    case 'message_removed': return `${actor} removed a chat message by ${target}.`;
    case 'bank_limits': return `${actor} changed the bank limits.`;
    case 'event_planned': return `${actor} planned an event: ${entry.detail ?? 'no name'}.`;
    case 'event_cancelled': return `${actor} cancelled an event: ${entry.detail ?? 'no name'}.`;
    case 'achievement': return `${actor} earned ${GUILD_ACHIEVEMENTS.find(a => a.id === entry.detail)?.name ?? 'an achievement'}.`;
    case 'level': return `${actor} reached level ${entry.detail ?? '?'}.`;
    case 'perk': return `${actor} chose a guild perk: ${entry.detail ?? 'no name'}.`;
    case 'hall_style': return entry.detail === undefined ? `${actor} gave the guild hall its usual look again.` : `${actor} changed the look of the guild hall: ${entry.detail}.`;
    case 'hall': return `${actor} laid a floor in the guild hall: ${entry.detail ?? 'no name'}${entry.gold ? `, for ${entry.gold.toLocaleString()} gold from the bank` : ''}.`;
    case 'ally_joined': return `${actor} made an alliance with ${entry.detail ?? 'another guild'}.`;
    case 'ally_ended': return `${actor} ended the alliance with ${entry.detail ?? 'another guild'}.`;
    case 'war_team': return `${actor} changed the team for ${entry.detail ?? UNFOUND_ROOM}.`;
    case 'war_won': return `${actor} won ${entry.detail ?? UNFOUND_ROOM}.`;
    case 'war_kept': return `${actor} kept ${entry.detail ?? UNFOUND_ROOM}.`;
    case 'war_failed': return `${actor} attacked ${entry.detail ?? UNFOUND_ROOM} and didn't take it.`;
    case 'war_lost': return `${actor} lost ${entry.detail ?? UNFOUND_ROOM}.`;
    case 'cleared': return `${actor} cleared ${entry.field ? INFO_FIELDS[entry.field] : 'the guild page'}.`;
  }
}

/** Entries come newest first. */
export function guildLogRowsHtml(entries: readonly GuildLogEntry[], filter: string): string {
  const kinds = LOG_FILTERS.find(f => f.id === filter)?.kinds ?? null;
  const shown = kinds ? entries.filter(e => kinds.includes(e.kind)) : entries;
  if (shown.length === 0) return `<div class="ui-empty">${entries.length === 0 ? 'Nothing has been recorded yet.' : 'Nothing like that has been recorded yet.'}</div>`;
  let day = '';
  return shown.map((entry) => {
    const entryDay = formatChatDay(entry.at);
    const header = entryDay === day ? '' : `<div class="social-group-header">${escapeHtml(entryDay)}</div>`;
    day = entryDay;
    return `${header}<div class="guild-log-row"><span class="guild-log-time">${escapeHtml(formatChatTime(entry.at))}</span><span>${escapeHtml(guildLogText(entry))}</span></div>`;
  }).join('');
}

export function openGuildLog(gameClient: GameClient): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Guild log">
      <div class="player-options-header">
        <span class="player-options-title">Guild log</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-filters">
        ${LOG_FILTERS.map(f => `<button type="button" class="social-filter-btn" data-filter="${f.id}">${f.label}</button>`).join('')}
      </div>
      <div class="guild-log-body"></div>
    </div>
  `;
  const body = overlay.querySelector('.guild-log-body')!;
  let filter = 'all';
  let entries: readonly GuildLogEntry[] | null = null;
  let problem = '';

  const paint = (): void => {
    for (const btn of overlay.querySelectorAll<HTMLElement>('[data-filter]')) {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    if (entries) setHtml(body, guildLogRowsHtml(entries, filter));
    else if (problem) setHtml(body, `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`);
    else setHtml(body, '<div class="ui-empty">Loading…</div>');
  };
  const request = (): void => {
    problem = gameClient.sendRequestGuildLog() ? '' : OFFLINE_NOTICE;
    paint();
  };
  const unsubscribeLog = gameClient.onGuildLog((message) => {
    entries = message.entries;
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (entries || code !== 'guild_refused') return;
    problem = message;
    paint();
  });
  const close = (): void => {
    unsubscribeLog();
    unsubscribeErrors();
    release(overlay);
    overlay.remove();
  };

  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const chip = target.closest<HTMLElement>('[data-filter]');
    if (chip) {
      filter = chip.dataset.filter!;
      paint();
      body.scrollTop = 0;
    } else if (target.closest('.guild-log-retry')) {
      request();
    } else if (target === overlay || target.closest('.player-options-close')) {
      close();
    }
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_log' });
  wireFocusOnInteract(overlay);
  request();
}
