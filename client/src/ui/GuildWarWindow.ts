import type {
  GuildWarHistoryEntry, GuildWarMatchSummary, GuildWarRoomView, GuildWarStanding, ServerGuildWarHistoryMessage, ServerGuildWarMessage, WarLineup,
} from '@idle-party-rpg/shared';
import { classIconHtml } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { openGuildWarBattle } from './GuildWarBattleWindow';
import { guildWarFeed } from './guildWarFeed';
import { openGuildWarTeamEditor } from './GuildWarTeamEditor';
import {
  CONTESTED_ICON, battleClockText, historyResultHtml, historyRoomText, ownerText, rewardTargetText, rewardText, roomTitle, warDayText, warGuildHtml,
} from './guildWarText';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { guestRefusal } from './visiting';
import { renderSegments, wireSegments } from './Segments';

const CLOCK_MS = 15_000;

type Tab = 'rooms' | 'history' | 'leaderboard';
type Order = 'daysHeld' | 'rooms' | 'mostRooms';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'rooms', label: 'Rooms' },
  { id: 'history', label: 'History' },
  { id: 'leaderboard', label: 'Ranks' },
];
const ORDERS: readonly { id: Order; label: string; unit: (n: number) => string }[] = [
  { id: 'daysHeld', label: 'Days held', unit: n => (n === 1 ? 'day' : 'days') },
  { id: 'rooms', label: 'Held now', unit: n => (n === 1 ? 'room' : 'rooms') },
  { id: 'mostRooms', label: 'Most at once', unit: n => (n === 1 ? 'room' : 'rooms') },
];

export interface GuildWarWindowOptions {
  /** Opens on this room. */
  roomId?: string;
  /** Without it there is no Show on map. */
  showRoom?: (roomId: string) => void;
}

/** Own rooms first, then those being attacked, then the rest by name. */
export function sortWarRooms(rooms: readonly GuildWarRoomView[], ownGuildId: string | undefined): GuildWarRoomView[] {
  const rank = (room: GuildWarRoomView): number => (ownGuildId && room.owner?.guildId === ownGuildId ? 0 : room.team ? 1 : 2);
  return [...rooms].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Null when there is nothing to say about the reader's own guild here. */
function ownStake(room: GuildWarRoomView, ownGuildId: string | undefined): { text: string; warn: boolean } | null {
  if (!ownGuildId) return null;
  const fighters = room.team?.length ?? 0;
  const count = `${fighters} ${fighters === 1 ? 'fighter' : 'fighters'}`;
  if (room.owner?.guildId === ownGuildId) return fighters > 0 ? { text: `Defending with ${count}`, warn: false } : { text: 'No team is defending it', warn: true };
  return fighters > 0 ? { text: `Attacking with ${count}`, warn: false } : null;
}

function roomRowHtml(room: GuildWarRoomView, data: ServerGuildWarMessage): string {
  const ownGuildId = data.guild?.guildId;
  const stake = ownStake(room, ownGuildId);
  const rivals = room.attackers?.filter(({ guild }) => guild.guildId !== ownGuildId) ?? [];
  const other = rivals.length < (room.attackers?.length ?? 0) ? 'other ' : '';
  return `
    <button type="button" class="war-room" data-room-id="${escapeHtml(room.roomId)}" data-own="${room.owner && room.owner.guildId === ownGuildId ? 1 : 0}">
      <span class="war-room-text">
        <span class="war-room-name">${escapeHtml(roomTitle(room.name))}</span>
        <span class="war-room-sub">${escapeHtml(ownerText(room, ownGuildId))}</span>
        <span class="war-room-sub">${escapeHtml(rewardText(room.reward, data.itemDefinitions))} a day</span>
        ${stake ? `<span class="war-room-stake" data-warn="${stake.warn ? 1 : 0}">${escapeHtml(stake.text)}</span>` : ''}
        ${rivals.length > 0 ? `<span class="war-room-stake" data-warn="1">${CONTESTED_ICON} ${rivals.length} ${other}${rivals.length === 1 ? 'guild attacks' : 'guilds attack'}</span>` : ''}
      </span>
      <span class="war-room-more" aria-hidden="true">›</span>
    </button>`;
}

export function warRoomsHtml(data: ServerGuildWarMessage, guildSize: number): string {
  const { rooms, guild, maxRoomsPerGuild, minGuildMembers, minFighterLevel, minMemberHours } = data;
  const notes = guild ? [
    guildSize < minGuildMembers ? `Your guild needs ${minGuildMembers} members to fight for a room.` : '',
    maxRoomsPerGuild > 0 ? `Rooms held and attacked: ${guild.roomsUsed} of ${maxRoomsPerGuild}.` : '',
    `Fighters must be level ${minFighterLevel} or higher${minMemberHours > 0 ? `, in the guild for ${minMemberHours} ${minMemberHours === 1 ? 'hour' : 'hours'}` : ''} and have found the room.`,
  ].filter(Boolean) : [];
  return `
    ${notes.length > 0 ? `<div class="guild-bank-note">${escapeHtml(notes.join(' '))}</div>` : ''}
    ${rooms.length > 0
    ? `<div class="war-rooms">${sortWarRooms(rooms, guild?.guildId).map(room => roomRowHtml(room, data)).join('')}</div>`
    : '<div class="ui-empty">You haven\'t found a guild room yet. They show up here once you do.</div>'}`;
}

function lineupHtml({ guild, fighters }: WarLineup): string {
  return `<div class="war-team-line"><span class="war-team-guild">${warGuildHtml(guild)}</span>${fighters.map(f =>
    `<span class="war-fighter">${classIconHtml(f.className)}${escapeHtml(f.username)} <span class="war-fighter-level">Lv ${f.level}</span></span>`).join('')}</div>`;
}

function section(title: string, html: string): string {
  return `<div class="social-group-header">${title}</div>${html}`;
}

export function warRoomHtml(room: GuildWarRoomView, data: ServerGuildWarMessage, history: string, canShow: boolean): string {
  const { guild } = data;
  const stake = ownStake(room, guild?.guildId);
  const team = room.team ?? [];
  const blocked = new Map((room.cannotFight ?? []).map(({ username, reason }) => [username, reason]));
  const held = room.owner?.guildId === guild?.guildId;
  const full = !!guild && !held && team.length === 0 && data.maxRoomsPerGuild > 0 && guild.roomsUsed >= data.maxRoomsPerGuild;
  const canPick = !!guild?.canAssign && (team.length > 0 || (!data.locked && !full));
  const attackers = room.attackers?.filter(({ guild: { guildId } }) => team.length === 0 || guildId !== guild?.guildId);
  const ownTeam = team.map(({ username }) => {
    const member = guild?.members.find(m => m.username === username);
    const reason = blocked.get(username);
    return `<span class="war-fighter">${classIconHtml(member?.className)}${escapeHtml(username)}${member ? ` <span class="war-fighter-level">Lv ${member.level}</span>` : ''}</span>`
      + (reason ? `<span class="war-member-refusal">${escapeHtml(reason)}</span>` : '');
  }).join('');
  return `
    <button type="button" class="social-action-btn war-back">◀ All rooms</button>
    <div class="war-detail-name">${escapeHtml(roomTitle(room.name))}</div>
    <div class="war-detail-line">${escapeHtml(ownerText(room, guild?.guildId))}</div>
    <div class="war-detail-line">Each day: ${escapeHtml(rewardText(room.reward, data.itemDefinitions))}</div>
    <div class="war-detail-line war-detail-dim">${escapeHtml(rewardTargetText(room.reward))}. The holder is paid only if it had a fighter there.</div>
    ${stake ? `<div class="war-room-stake" data-warn="${stake.warn ? 1 : 0}">${escapeHtml(stake.text)}</div>` : ''}
    <div class="war-detail-actions">
      ${canPick ? `<button type="button" class="social-action-btn add-friend war-pick">${team.length > 0 ? 'Change team' : 'Pick team'}</button>` : ''}
      ${canShow ? '<button type="button" class="social-action-btn war-show">Show on map</button>' : ''}
    </div>
    ${guild?.canAssign && full ? `<div class="guild-bank-note">Your guild already holds and attacks ${data.maxRoomsPerGuild} ${data.maxRoomsPerGuild === 1 ? 'room' : 'rooms'}, the most it can.</div>` : ''}
    ${ownTeam ? section('Your team', `<div class="war-team-line">${ownTeam}</div>`) : ''}
    ${room.defenders && !held ? section('Defending', lineupHtml(room.defenders)) : ''}
    ${attackers ? section(ownTeam && !held ? 'Also attacking' : 'Attacking', attackers.length > 0 ? attackers.map(lineupHtml).join('') : '<div class="guild-bank-note">No other guild attacks it today.</div>')
    : '<div class="guild-bank-note">Teams show here once they lock.</div>'}
    ${section('Changes of hands', history)}`;
}

function matchHtml(match: GuildWarMatchSummary): string {
  const { a, b, winnerId, battleId } = match;
  const [winner, loser] = winnerId === a.guildId ? [a, b] : [b, a];
  return `<div class="war-match"><span class="war-match-text">${warGuildHtml(winner)} beat ${warGuildHtml(loser)}</span>`
    + (battleId ? `<button type="button" class="social-action-btn war-read" data-battle-id="${escapeHtml(battleId)}" aria-label="${escapeHtml(`Read log: ${winner.name} beat ${loser.name}`)}">Read log</button>` : '')
    + '</div>';
}

/** Round by round, with the fight against the holder last. */
function bracketHtml(matches: readonly GuildWarMatchSummary[]): string {
  let round: number | null | undefined;
  return matches.map((match) => {
    const label = match.round === round ? '' : `<div class="war-round">${match.round === null ? 'Against the holder' : `Round ${match.round}`}</div>`;
    round = match.round;
    return label + matchHtml(match);
  }).join('');
}

/** `inRoom` leaves out the room's name, which is already above. */
export function warHistoryHtml(entries: readonly GuildWarHistoryEntry[], more: boolean, inRoom: boolean): string {
  if (entries.length === 0) return `<div class="ui-empty">${inRoom ? 'It hasn\'t changed hands lately.' : 'Your guild hasn\'t fought for a room yet.'}</div>`;
  return entries.map(entry => `
    <div class="war-entry">
      <div class="war-entry-day">${escapeHtml(warDayText(entry.day))}</div>
      ${inRoom ? '' : `<div class="war-entry-room">${escapeHtml(historyRoomText(entry))}</div>`}
      <div class="war-entry-result">${historyResultHtml(entry)}</div>
      ${inRoom ? '' : bracketHtml(entry.matches ?? [])}
    </div>`).join('') + (more ? '<button type="button" class="social-action-btn war-older">Show older</button>' : '');
}

/** Guilds with none of it are left out, and equals share a rank. */
export function warStandingsHtml(standings: readonly GuildWarStanding[], order: Order, ownGuildId: string | undefined): string {
  const { unit } = ORDERS.find(o => o.id === order)!;
  const ranked = standings.filter(s => s[order] > 0).sort((a, b) => b[order] - a[order] || a.guild.name.localeCompare(b.guild.name));
  if (ranked.length === 0) return '<div class="ui-empty">No guild has held a room yet.</div>';
  return `<div class="social-user-list social-rank-list">${ranked.map((standing) => {
    const score = standing[order];
    const rank = ranked.findIndex(s => s[order] === score) + 1;
    const own = standing.guild.guildId === ownGuildId;
    return `
      <div class="social-user-row social-rank-row${own ? ' self' : ''}">
        <span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>
        <span class="social-user-text">
          <span class="social-user-name">${warGuildHtml(standing.guild)}</span>
          ${own ? '<span class="social-user-sub">Your guild</span>' : ''}
        </span>
        <span class="guild-score">${score.toLocaleString()} ${unit(score)}</span>
      </div>`;
  }).join('')}</div>`;
}

interface HistoryPage {
  entries: GuildWarHistoryEntry[];
  more: boolean;
  leaderboard: GuildWarStanding[];
}

const FOCUS_CLASSES = ['war-ready', 'war-back', 'war-pick', 'war-show', 'war-older', 'guild-log-retry'];

/** Finds a button of the window's body again after a repaint. */
function focusKeyOf(el: Element | null): string | null {
  if (!(el instanceof HTMLElement)) return null;
  const { roomId, battleId, order } = el.dataset;
  if (roomId) return `[data-room-id="${CSS.escape(roomId)}"]`;
  if (battleId) return `[data-battle-id="${CSS.escape(battleId)}"]`;
  if (order) return `[data-order="${order}"]`;
  const name = FOCUS_CLASSES.find(c => el.classList.contains(c));
  return name ? `.${name}` : null;
}

/** Every guild room the player has found, their guild's teams there, past battles and the ranking. */
export function openGuildWar(gameClient: GameClient, options: GuildWarWindowOptions = {}): void {
  const feed = guildWarFeed(gameClient);
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal war-modal" role="dialog" aria-label="Guild rooms">
      <div class="player-options-header">
        <span class="player-options-title">Guild rooms</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="war-top"></div>
      <div class="war-tabs"></div>
      <div class="guild-log-body"></div>
    </div>`;
  const top = overlay.querySelector('.war-top')!;
  const tabs = overlay.querySelector<HTMLElement>('.war-tabs')!;
  const body = overlay.querySelector('.guild-log-body')!;
  let tab: Tab = 'rooms';
  let roomId = options.roomId ?? null;
  let order: Order = 'daysHeld';
  let readying = false;
  /** By room id; the reader's own guild under ''. */
  const pages = new Map<string, HistoryPage>();
  let historyProblem = '';
  let historyWaiting = false;
  let historyFor = '';
  let battleAt = feed.data?.nextAt;

  const wantedHistory = (): string | null => (tab !== 'rooms' ? '' : roomId);
  const retryHtml = (problem: string): string => `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`;

  const topHtml = (): string => {
    const { data } = feed;
    if (!data) return '';
    const clock = battleClockText(data);
    return `<div class="war-clock"><strong>Next battle:</strong> ${escapeHtml(clock.when)}</div>
      ${clock.teams ? `<div class="war-clock-teams">${escapeHtml(clock.teams)}</div>` : ''}`;
  };
  const readyHtml = ({ guild }: ServerGuildWarMessage): string => {
    if (!guild) return '<div class="guild-bank-note">Join a guild to fight for these rooms.</div>';
    return `
      <button type="button" class="war-ready" role="switch" aria-checked="${guild.ready}"${readying ? ' aria-disabled="true"' : ''}>
        <span class="war-ready-text"><span class="war-ready-name">Fight for my guild</span>
        <span class="war-ready-sub">${guild.ready ? 'You can be put on a team.' : 'Turn on to be put on a team.'} You fight as you are, also while you\'re away, and never lose anything.</span></span>
        <span class="war-switch" aria-hidden="true"></span>
      </button>`;
  };
  const historyHtml = (key: string, html: (page: HistoryPage) => string): string => {
    const page = pages.get(key);
    if (page) return html(page) + (historyProblem ? `<div class="guild-bank-problem" role="alert">${escapeHtml(historyProblem)}</div>` : '');
    return historyProblem ? retryHtml(historyProblem) : '<div class="ui-empty">Loading…</div>';
  };
  const bodyHtml = (): string => {
    const { data } = feed;
    const refusal = guestRefusal('guild');
    if (refusal !== null) return `<div class="ui-empty">${escapeHtml(refusal)}</div>`;
    if (!data) return feed.problem ? retryHtml(feed.problem) : '<div class="ui-empty">Loading…</div>';
    const ownGuildId = data.guild?.guildId;
    if (tab === 'leaderboard') {
      return `<div class="guild-log-filters war-orders">${ORDERS.map(o => `<button type="button" class="social-filter-btn${o.id === order ? ' active' : ''}" data-order="${o.id}" aria-pressed="${o.id === order}">${o.label}</button>`).join('')}</div>
        ${historyHtml('', page => warStandingsHtml(page.leaderboard, order, ownGuildId))}`;
    }
    if (tab === 'history') {
      return data.guild
        ? historyHtml('', page => warHistoryHtml(page.entries, page.more, false))
        : '<div class="ui-empty">Your guild\'s battles show here once you\'re in one.</div>';
    }
    const room = data.rooms.find(r => r.roomId === roomId);
    if (room) return warRoomHtml(room, data, historyHtml(room.roomId, page => warHistoryHtml(page.entries, page.more, true)), !!options.showRoom);
    return readyHtml(data) + warRoomsHtml(data, gameClient.lastState?.social?.guildMembers?.length ?? 0);
  };
  const paint = (): void => {
    const [topNow, tabsNow, bodyNow] = [topHtml(), renderSegments(TABS, tab), bodyHtml()];
    deferWhilePressed(top, () => setHtml(top, topNow));
    deferWhilePressed(tabs, () => setHtml(tabs, tabsNow));
    deferWhilePressed(body, () => {
      const active = document.activeElement;
      const focused = body.contains(active) ? focusKeyOf(active) : null;
      if (setHtml(body, bodyNow) && focused) body.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
    });
  };

  const askHistory = (before?: number): void => {
    const key = wantedHistory();
    if (key === null || guestRefusal('guild') !== null) return;
    historyFor = key;
    historyWaiting = gameClient.sendRequestGuildWarHistory(key || undefined, before);
    historyProblem = historyWaiting ? '' : OFFLINE_NOTICE;
  };
  const show = (next: { tab?: Tab; roomId?: string | null }): void => {
    const left = roomId;
    tab = next.tab ?? tab;
    roomId = next.roomId ?? null;
    const key = wantedHistory();
    if (key !== null) askHistory();
    paint();
    body.scrollTop = 0;
    if (next.tab) return;
    const target = roomId ? '.war-back' : left ? `[data-room-id="${CSS.escape(left)}"]` : null;
    if (target) body.querySelector<HTMLElement>(target)?.focus();
  };
  const stepBack = (): boolean => {
    if (tab !== 'rooms' || !feed.data?.rooms.some(r => r.roomId === roomId)) return false;
    show({ roomId: null });
    return true;
  };

  const unsubscribes = [
    feed.onChange(() => {
      readying = false;
      const next = feed.data?.nextAt;
      if (next !== undefined && next !== battleAt) {
        if (battleAt !== undefined) askHistory();
        battleAt = next;
      }
      paint();
    }),
    gameClient.onGuildWarHistory((message: ServerGuildWarHistoryMessage) => {
      const key = message.roomId ?? '';
      const page = pages.get(key);
      const entries = message.before === undefined || !page ? message.entries : [...page.entries.filter(e => e.id >= message.before!), ...message.entries];
      pages.set(key, { entries, more: message.more, leaderboard: message.leaderboard });
      if (key === historyFor) {
        historyWaiting = false;
        historyProblem = '';
      }
      paint();
    }),
    gameClient.onServerError((message, code) => {
      if (code !== 'guild_refused' && code !== 'rate_limited' && code !== 'view_only') return;
      readying = false;
      if (historyWaiting) {
        historyWaiting = false;
        historyProblem = message;
      }
      paint();
    }),
    gameClient.subscribe(() => feed.ensure()),
  ];
  const clock = setInterval(() => {
    paint();
    feed.ensure();
  }, CLOCK_MS);
  const close = (): void => {
    clearInterval(clock);
    for (const stop of unsubscribes) stop();
    release(overlay);
    overlay.remove();
  };

  wireSegments(tabs, id => show({ tab: id as Tab }));
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const room = target.closest<HTMLElement>('.war-room')?.dataset.roomId;
    const battleId = target.closest<HTMLElement>('.war-read')?.dataset.battleId;
    const nextOrder = target.closest<HTMLElement>('[data-order]')?.dataset.order;
    if (room) show({ roomId: room });
    else if (battleId) openGuildWarBattle(gameClient, battleId);
    else if (nextOrder) {
      order = nextOrder as Order;
      paint();
    } else if (target.closest('.war-back')) show({ roomId: null });
    else if (target.closest('.war-pick') && roomId) openGuildWarTeamEditor(gameClient, roomId);
    else if (target.closest('.war-show') && roomId) {
      const shown = roomId;
      close();
      options.showRoom?.(shown);
    } else if (target.closest('.war-older')) {
      const page = pages.get(wantedHistory() ?? '');
      askHistory(page?.entries[page.entries.length - 1]?.id);
      paint();
    } else if (target.closest('.war-ready') && feed.data?.guild) {
      if (readying) return;
      readying = gameClient.sendSetGuildWarReady(!feed.data.guild.ready);
      if (!readying) showMapToast(document.body, OFFLINE_NOTICE);
      paint();
    } else if (target.closest('.guild-log-retry')) {
      if (!feed.data) feed.retry();
      if (wantedHistory() !== null) askHistory();
      paint();
    } else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_war', back: stepBack });
  wireFocusOnInteract(overlay);
  feed.refresh();
  if (roomId) askHistory();
  paint();
}
