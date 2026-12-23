import type { ClientSocialState, GuildListQuery, GuildListing } from '@idle-party-rpg/shared';
import {
  DEFAULT_GUILD_LIST_QUERY, GUILD_ACTIVITIES, GUILD_FOCUSES, GUILD_FOCUS_LABELS, GUILD_SIZES, GUILD_SIZE_RANGES, MAX_GUILD_MEMBERS, parseGuildListQuery,
} from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { guildTagHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const SEARCH_DEBOUNCE_MS = 300;

const SIZE_LABELS: Readonly<Record<typeof GUILD_SIZES[number], string>> = {
  any: 'Any size',
  small: `Up to ${GUILD_SIZE_RANGES.small[1]} members`,
  medium: `${GUILD_SIZE_RANGES.medium[0]} to ${GUILD_SIZE_RANGES.medium[1]} members`,
  large: `${GUILD_SIZE_RANGES.large[0]} members or more`,
};
const ACTIVITY_LABELS: Readonly<Record<typeof GUILD_ACTIVITIES[number], string>> = {
  any: 'Any activity',
  online: 'Someone online now',
  week: 'Active this week',
};

type Standing = Pick<ClientSocialState, 'guildInvites' | 'ownGuildApplications'>;

function actionHtml(guild: GuildListing, standing: Standing, sending: ReadonlySet<string>): string {
  const button = (action: string, label: string, tone = ''): string =>
    `<button type="button" class="social-action-btn${tone}" data-finder="${action}" data-guild-id="${escapeHtml(guild.id)}" aria-label="${escapeHtml(`${label}: ${guild.name}`)}"${sending.has(guild.id) ? ' disabled' : ''}>${label}</button>`;
  if ((standing.guildInvites ?? []).some(i => i.guildId === guild.id)) return button('accept', 'Accept invite', ' add-friend');
  if ((standing.ownGuildApplications ?? []).some(a => a.guildId === guild.id)) return button('withdraw', 'Withdraw');
  if (guild.members >= MAX_GUILD_MEMBERS) return '<span class="social-badge">Full</span>';
  return button('apply', 'Apply', ' add-friend');
}

export function guildListingHtml(guild: GuildListing, standing: Standing, sending: ReadonlySet<string>): string {
  const applied = (standing.ownGuildApplications ?? []).some(a => a.guildId === guild.id);
  return `
    <div class="social-user-row guild-finder-row">
      <span class="social-user-text">
        <span class="social-user-name">${escapeHtml(guild.name)}${guildTagHtml(guild.tag)}</span>
        <span class="social-user-sub">${guild.members} / ${MAX_GUILD_MEMBERS} members · ${guild.online} online · ${guild.activeThisWeek} active this week</span>
        <span class="social-user-sub">${guild.guildLevel === undefined ? '' : `Guild level ${guild.guildLevel} · `}Average member level ${guild.averageLevel} · Leader: ${escapeHtml(guild.leaderUsername)}</span>
        ${guild.focus ? `<span class="social-user-sub">${GUILD_FOCUS_LABELS[guild.focus]}</span>` : ''}
        ${applied ? '<span class="social-user-sub guild-finder-applied">Application sent</span>' : ''}
      </span>
      <div class="social-user-actions">${actionHtml(guild, standing, sending)}</div>
    </div>`;
}

function selectHtml(name: 'size' | 'activity' | 'focus', label: string, options: readonly (readonly [string, string])[]): string {
  return `<select class="guild-finder-select" name="${name}" aria-label="${label}">${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select>`;
}

/** Search the listed guilds and apply. Closes by itself once the player is in a guild. */
export function openGuildFinder(gameClient: GameClient): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-finder-modal" role="dialog" aria-label="Find a guild">
      <div class="player-options-header">
        <span class="player-options-title">Find a guild</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-finder-filters">
        <input class="social-search" type="search" name="search" maxlength="20" placeholder="Name or tag..." aria-label="Search guilds" autocomplete="off" />
        ${selectHtml('size', 'Guild size', GUILD_SIZES.map(size => [size, SIZE_LABELS[size]]))}
        ${selectHtml('activity', 'Activity', GUILD_ACTIVITIES.map(activity => [activity, ACTIVITY_LABELS[activity]]))}
        ${selectHtml('focus', 'Focus', [['any', 'Any focus'], ...GUILD_FOCUSES.map(focus => [focus, GUILD_FOCUS_LABELS[focus]] as const)])}
      </div>
      <div class="guild-finder-body"></div>
    </div>
  `;
  const body = overlay.querySelector('.guild-finder-body')!;
  const field = (name: string): string => overlay.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!.value;
  let query: GuildListQuery = { ...DEFAULT_GUILD_LIST_QUERY };
  let guilds: GuildListing[] = [];
  let total = 0;
  let status: 'loading' | 'ready' | 'failed' = 'loading';
  let problem = '';
  const sending = new Set<string>();
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const resultsHtml = (): string => {
    const failed = `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`;
    if (guilds.length === 0) {
      if (status === 'failed') return failed;
      return `<div class="ui-empty">${status === 'loading' ? 'Loading…' : 'No guild fits. Try fewer filters.'}</div>`;
    }
    const standing = gameClient.lastState?.social ?? {};
    const left = total - guilds.length;
    return `<div class="social-user-count">${total} ${total === 1 ? 'guild' : 'guilds'}</div>
      <div class="social-user-list">${guilds.map(g => guildListingHtml(g, standing, sending)).join('')}</div>
      ${status === 'failed' ? failed : left > 0 ? `<button type="button" class="social-action-btn guild-finder-more"${status === 'loading' ? ' disabled' : ''}>Show more (${left} left)</button>` : ''}`;
  };
  const paint = (): void => deferWhilePressed(body, () => setHtml(body, resultsHtml()));
  const ask = (next: GuildListQuery): void => {
    query = parseGuildListQuery(next);
    status = gameClient.sendRequestGuildList(query) ? 'loading' : 'failed';
    problem = status === 'failed' ? OFFLINE_NOTICE : '';
    paint();
  };
  const search = (): void => {
    clearTimeout(searchTimer);
    guilds = [];
    total = 0;
    ask({ search: field('search'), size: field('size'), activity: field('activity'), focus: field('focus'), page: 0 } as GuildListQuery);
  };

  const unsubscribeList = gameClient.onGuildList((message) => {
    if (JSON.stringify(parseGuildListQuery(message.query)) !== JSON.stringify(query)) return;
    const known = new Set(guilds.map(g => g.id));
    guilds = [...guilds, ...message.guilds.filter(g => !known.has(g.id))];
    total = message.guilds.length > 0 ? Math.max(message.total, guilds.length) : guilds.length;
    status = 'ready';
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (code !== 'guild_refused') return;
    if (sending.size > 0) {
      sending.clear();
    } else if (status === 'loading') {
      status = 'failed';
      problem = message;
    }
    paint();
  });
  const unsubscribeState = gameClient.subscribe((state) => {
    if (!state.social) return;
    if (state.social.guild) {
      close();
      return;
    }
    sending.clear();
    paint();
  });
  const close = (): void => {
    clearTimeout(searchTimer);
    unsubscribeList();
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const act = (action: string | undefined, guildId: string): void => {
    const sent = action === 'apply' ? gameClient.sendApplyGuild(guildId)
      : action === 'withdraw' ? gameClient.sendWithdrawGuildApplication(guildId)
        : gameClient.sendAcceptGuildInvite(guildId);
    if (sent) sending.add(guildId);
    paint();
  };

  overlay.querySelector('[name="search"]')!.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, SEARCH_DEBOUNCE_MS);
  });
  overlay.addEventListener('change', (e) => {
    if ((e.target as Element).matches('select')) search();
  });
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-finder]');
    if (button) act(button.dataset.finder, button.dataset.guildId!);
    else if (target.closest('.guild-finder-more')) ask({ ...query, page: query.page + 1 });
    else if (target.closest('.guild-log-retry')) ask(query);
    else if (target === overlay || target.closest('.player-options-close')) close();
  });

  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_finder' });
  wireFocusOnInteract(overlay);
  search();
}
