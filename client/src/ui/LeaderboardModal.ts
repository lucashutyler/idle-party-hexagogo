import type { ClientSocialState, PlayerListEntry, ServerStateMessage } from '@idle-party-rpg/shared';
import { isBlockedUser } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { ArenaLadderPanel } from './ArenaLadderPanel';
import { DungeonRecordsPanel } from './DungeonRecordsPanel';
import { GuildLeaderboard } from './GuildLeaderboard';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { patchRows, playerRowHtml } from './playerRow';
import { deferWhilePressed, setHtml } from './render';
import { SeasonPanel } from './SeasonPanel';
import type { SeasonPart } from './SeasonPanel';
import { renderSegments, wireSegments } from './Segments';

const ROWS_STEP = 100;
const GROW_MARGIN_PX = 600;
const SEARCH_DEBOUNCE_MS = 120;

const TABS = [{ id: 'players', label: 'Players' }, { id: 'guilds', label: 'Guilds' }, { id: 'dungeons', label: 'Dungeons' }];
const SEASON_TAB = { id: 'season', label: 'Season' };
const ARENA_TAB = { id: 'arena', label: 'Arena' };

type SortMode = 'level' | 'status' | 'name';
type Filter = 'all' | 'room' | 'zone' | 'friends' | 'guild';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'room', label: 'Room' },
  { id: 'zone', label: 'Zone' },
  { id: 'friends', label: 'Friends' },
  { id: 'guild', label: 'Guild' },
];

function sortLabel(mode: SortMode): string {
  if (mode === 'level') return 'Top';
  if (mode === 'status') return 'Status';
  return 'A-Z';
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Every player ranked by level, guilds by their week, the best clears of each dungeon, the season and the arenas, in a window opened from Settings or People. The player list is windowed: 100 rows plus your own,
 * growing on scroll. See docs/architecture/client.md → Leaderboard.
 */
export class LeaderboardModal {
  private overlay: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private guilds: GuildLeaderboard | null = null;
  private dungeons: DungeonRecordsPanel | null = null;
  private season: SeasonPanel | null = null;
  private arena: ArenaLadderPanel | null = null;
  private tab = 'players';
  private hasSeason = false;
  private unsubscribe?: () => void;
  private search = '';
  private sortBy: SortMode = 'level';
  private filterBy: Filter = 'all';
  private rowLimit = ROWS_STEP;
  private shownRows: string[] = [];
  private lastKey = '';
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private gameClient: GameClient,
    private worldCache: WorldCache,
    private onUserClick: (username: string, anchor: HTMLElement) => void,
  ) {}

  openDungeon(dungeonId: string): void {
    this.open();
    this.showTab('dungeons', { dungeonId });
  }

  openSeason(part: SeasonPart, occurrence?: string): void {
    this.open();
    this.showTab('season', { part, occurrence });
  }

  open(): void {
    if (this.overlay) {
      bringToFront(this.overlay);
      return;
    }
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay leaderboard-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal leaderboard-modal" role="dialog" aria-label="Leaderboard">
        <div class="player-options-header">
          <span class="player-options-title">🏆 Leaderboard</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="leaderboard-tabs"></div>
        <div class="leaderboard-guilds social-panel" hidden></div>
        <div class="leaderboard-dungeons social-panel" hidden></div>
        <div class="leaderboard-season social-panel" hidden></div>
        <div class="leaderboard-arena social-panel" hidden></div>
        <div class="leaderboard-body social-panel">
          <div class="social-users-toolbar">
            <div class="social-toolbar-search">
              <input class="social-search" type="search" placeholder="Search..." aria-label="Search players" autocomplete="off" />
              <button type="button" class="social-sort-btn" title="Change the order">${sortLabel(this.sortBy)}</button>
            </div>
            <div class="social-toolbar-btns">
              ${FILTERS.map(f => `<button type="button" class="social-filter-btn${this.filterBy === f.id ? ' active' : ''}" aria-pressed="${this.filterBy === f.id}" data-filter="${f.id}">${f.label}</button>`).join('')}
            </div>
            <div class="social-rank-summary">
              <span class="social-user-count"></span>
              <button type="button" class="social-rank-you"></button>
            </div>
          </div>
          <div class="social-user-list social-rank-list"></div>
          <button type="button" class="social-action-btn social-rank-more" hidden></button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.body = overlay.querySelector('.leaderboard-body');
    this.shownRows = [];
    this.rowLimit = ROWS_STEP;

    const close = (): void => this.close();
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.player-options-close')!.addEventListener('click', close);
    this.guilds = new GuildLeaderboard(overlay.querySelector('.leaderboard-guilds')!, this.gameClient);
    this.dungeons = new DungeonRecordsPanel(overlay.querySelector('.leaderboard-dungeons')!, this.gameClient, this.onUserClick);
    this.season = new SeasonPanel(overlay.querySelector('.leaderboard-season')!, this.gameClient, this.onUserClick, (hasOne) => {
      this.hasSeason = hasOne;
      this.paintTabs();
    });
    this.season.ask();
    this.arena = new ArenaLadderPanel(overlay.querySelector('.leaderboard-arena')!, this.gameClient, this.onUserClick);
    this.body!.addEventListener('click', (e) => this.onClick(e));
    wireSegments(overlay.querySelector('.leaderboard-tabs')!, tab => this.showTab(tab));
    this.showTab('players');
    overlay.querySelector('.social-search')!.addEventListener('input', (e) => {
      this.search = (e.target as HTMLInputElement).value;
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        this.rowLimit = ROWS_STEP;
        this.renderRows();
      }, SEARCH_DEBOUNCE_MS);
    });
    this.body!.addEventListener('scroll', () => {
      const el = this.body!;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < GROW_MARGIN_PX) this.grow();
    }, { passive: true });

    this.unsubscribe = this.gameClient.subscribe((state) => {
      if (this.body) deferWhilePressed(this.body, () => this.update(state));
    });
    bringToFront(overlay, close, { view: 'leaderboard' });
    wireFocusOnInteract(overlay);
    this.renderRows();
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.searchTimer);
    this.guilds?.destroy();
    this.guilds = null;
    this.dungeons?.destroy();
    this.dungeons = null;
    this.season?.destroy();
    this.season = null;
    this.arena?.destroy();
    this.arena = null;
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.body = null;
  }

  private showTab(tab: string, { dungeonId, part, occurrence }: { dungeonId?: string; part?: SeasonPart; occurrence?: string } = {}): void {
    if (!this.overlay || !this.body) return;
    this.tab = tab;
    this.paintTabs();
    this.body.hidden = tab !== 'players';
    this.overlay.querySelector<HTMLElement>('.leaderboard-guilds')!.hidden = tab !== 'guilds';
    this.overlay.querySelector<HTMLElement>('.leaderboard-dungeons')!.hidden = tab !== 'dungeons';
    this.overlay.querySelector<HTMLElement>('.leaderboard-season')!.hidden = tab !== 'season';
    this.overlay.querySelector<HTMLElement>('.leaderboard-arena')!.hidden = tab !== 'arena';
    if (tab === 'guilds') this.guilds?.show();
    if (tab === 'dungeons') this.dungeons?.show(dungeonId);
    if (tab === 'season') this.season?.show(part, occurrence);
    if (tab === 'arena') this.arena?.show();
  }

  /** The Season and Arena tabs are only there when the world has something to show in them. */
  private paintTabs(): void {
    const tabs = this.overlay?.querySelector('.leaderboard-tabs');
    if (!tabs) return;
    deferWhilePressed(tabs, () => {
      const items = [...TABS, ...(this.hasSeason || this.tab === SEASON_TAB.id ? [SEASON_TAB] : []), ...(this.worldCache.hasArenas() ? [ARENA_TAB] : [])];
      setHtml(tabs, renderSegments(items, this.tab));
      tabs.querySelector('.ui-segment.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  private update(state: ServerStateMessage): void {
    const social = state.social;
    if (!social) return;
    const key = JSON.stringify({
      players: (social.allPlayers ?? []).map(p => `${p.username}:${p.level ?? ''}:${p.guildTag ?? ''}:${p.look ? JSON.stringify(p.look) : ''}`),
      online: social.onlinePlayers ?? [],
      friends: social.friends ?? [],
      blocked: Object.keys(social.blockedUsers ?? {}),
    });
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.renderRows();
  }

  private onClick(e: Event): void {
    const target = e.target as HTMLElement;
    const name = target.closest<HTMLElement>('.social-user-name-clickable');
    if (name?.dataset.username) {
      this.onUserClick(name.dataset.username, name);
      return;
    }
    const btn = target.closest<HTMLButtonElement>('button');
    if (!btn || !this.overlay) return;
    if (btn.matches('.social-filter-btn')) {
      this.filterBy = btn.dataset.filter as Filter;
      for (const b of this.body!.querySelectorAll('.social-filter-btn')) {
        const active = b.getAttribute('data-filter') === this.filterBy;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      this.rowLimit = ROWS_STEP;
      this.renderRows();
    } else if (btn.matches('.social-sort-btn')) {
      this.sortBy = this.sortBy === 'level' ? 'status' : this.sortBy === 'status' ? 'name' : 'level';
      btn.textContent = sortLabel(this.sortBy);
      this.rowLimit = ROWS_STEP;
      this.renderRows();
    } else if (btn.matches('.social-rank-you')) {
      this.body!.querySelector('.social-rank-row.self')?.scrollIntoView({ block: 'center' });
    } else if (btn.matches('.social-rank-more')) {
      this.grow();
    }
  }

  private grow(): void {
    const total = this.data()?.players.length ?? 0;
    if (this.rowLimit >= total) return;
    this.rowLimit += ROWS_STEP;
    this.renderRows();
  }

  private data(): { players: PlayerListEntry[]; ranks: Map<string, number>; online: Set<string>; social: ClientSocialState } | null {
    const state = this.gameClient.lastState;
    const social = state?.social;
    if (!state || !social) return null;
    const online = new Set(social.onlinePlayers ?? []);
    const friends = new Set(social.friends ?? []);
    const byLevel = [...(social.allPlayers ?? [])].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.username.localeCompare(b.username));
    const ranks = new Map(byLevel.map((p, i) => [p.username, i + 1]));

    let players = byLevel;
    const q = this.search.trim().toLowerCase();
    if (q) players = players.filter(p => p.username.toLowerCase().includes(q));
    players = this.applyFilter(state, players, friends, new Set((social.guildMembers ?? []).map(m => m.username)));
    if (this.sortBy === 'name') {
      players = [...players].sort((a, b) => a.username.localeCompare(b.username));
    } else if (this.sortBy === 'status') {
      players = [...players].sort((a, b) =>
        Number(online.has(b.username)) - Number(online.has(a.username))
        || Number(friends.has(b.username)) - Number(friends.has(a.username))
        || a.username.localeCompare(b.username));
    }
    return { players, ranks, online, social };
  }

  private applyFilter(state: ServerStateMessage, players: PlayerListEntry[], friends: Set<string>, guild: Set<string>): PlayerListEntry[] {
    const others = state.otherPlayers ?? [];
    switch (this.filterBy) {
      case 'friends': return players.filter(p => friends.has(p.username));
      case 'guild': return players.filter(p => guild.has(p.username));
      case 'room': {
        const room = new Set(others
          .filter(p => p.col === state.party.col && p.row === state.party.row && (!p.mapId || p.mapId === state.currentMapId))
          .map(p => p.username));
        return players.filter(p => room.has(p.username));
      }
      case 'zone': {
        // `otherPlayers[].zone` holds the raw zone key, while `state.zoneName` is its display name.
        const zone = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row)?.zone ?? state.zoneName;
        const inZone = new Set(others.filter(p => p.zone === zone).map(p => p.username));
        return players.filter(p => inZone.has(p.username));
      }
      default: return players;
    }
  }

  private renderRows(): void {
    const data = this.data();
    const overlay = this.overlay;
    const list = this.body?.querySelector('.social-rank-list');
    if (!data || !overlay || !list) return;
    this.shownRows = patchRows(list, this.shownRows, this.rowsHtml(data));

    const remaining = data.players.length - this.rowLimit;
    const more = overlay.querySelector<HTMLElement>('.social-rank-more');
    if (more) {
      more.hidden = remaining <= 0;
      more.textContent = remaining > 0 ? `Show more (${remaining.toLocaleString()} left)` : '';
    }
    const count = this.body!.querySelector('.social-user-count');
    if (count) count.textContent = plural(data.players.length, 'player');
    const self = this.gameClient.lastState?.username ?? '';
    const you = overlay.querySelector<HTMLElement>('.social-rank-you');
    if (you) {
      const listed = data.players.some(p => p.username === self);
      you.hidden = !listed;
      you.textContent = listed ? `You: #${data.ranks.get(self)}` : '';
    }
  }

  /** The first `rowLimit` players, plus the player's own row if that cuts it off. */
  private rowsHtml(data: NonNullable<ReturnType<LeaderboardModal['data']>>): string[] {
    const { players, ranks, online, social } = data;
    if (players.length === 0) return ['<div class="ui-empty">No players found.</div>'];
    const self = this.gameClient.lastState?.username;
    const friends = new Set(social.friends ?? []);
    const row = (p: PlayerListEntry): string => {
      const rank = ranks.get(p.username) ?? 0;
      const isSelf = p.username === self;
      const notes: string[] = [];
      if (p.className) notes.push(escapeHtml(p.className));
      if (isSelf) notes.push('You');
      else if (friends.has(p.username)) notes.push('Friend');
      if (isBlockedUser(p.username, social.blockedUsers ?? {})) notes.push('Blocked');
      return playerRowHtml({
        username: p.username,
        online: online.has(p.username),
        className: p.className,
        guildTag: p.guildTag,
        look: p.look,
        sub: notes.join(' · '),
        lead: `<span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>`,
        trail: p.level !== undefined && p.level !== null ? `<span class="social-user-level">Lv ${p.level}</span>` : '',
        rowClass: `social-rank-row${isSelf ? ' self' : ''}`,
      });
    };
    const group = (label: string, count: number): string => `<div class="social-rank-group">${label} <span class="social-group-count">${count}</span></div>`;
    const onlineCount = this.sortBy === 'status' ? players.filter(p => online.has(p.username)).length : -1;
    const rows: string[] = [];
    players.slice(0, this.rowLimit).forEach((p, i) => {
      if (i === 0 && onlineCount > 0) rows.push(group('Online', onlineCount));
      if (i === onlineCount) rows.push(group('Offline', players.length - onlineCount));
      rows.push(row(p));
    });
    const selfRow = players.slice(this.rowLimit).find(p => p.username === self);
    if (selfRow) rows.push(row(selfRow));
    return rows;
  }
}
