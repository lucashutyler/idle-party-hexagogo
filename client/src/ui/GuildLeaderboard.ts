import type { GuildScoreOrder, GuildScoreRow, GuildScoreTable, ServerGuildLeaderboardMessage } from '@idle-party-rpg/shared';
import { GUILD_LEADERBOARD_ROWS, guildWeekEnd } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { guildTagHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';
import { deferWhilePressed, setHtml } from './render';

type Week = 'current' | 'last';

const ORDER_LABELS: Readonly<Record<GuildScoreOrder, string>> = { xp: 'XP', clears: 'Dungeons' };
const WEEK_LABELS: Readonly<Record<Week, string>> = { current: 'This week', last: 'Last week' };

function rankOf(row: GuildScoreRow, order: GuildScoreOrder): number | null {
  return order === 'xp' ? row.xpRank : row.clearsRank;
}

function scoreText(row: GuildScoreRow, order: GuildScoreOrder): string {
  if (order === 'xp') return `${row.xp.toLocaleString()} XP`;
  return `${row.clears.toLocaleString()} ${row.clears === 1 ? 'dungeon' : 'dungeons'}`;
}

function dateText(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function rowHtml(row: GuildScoreRow, order: GuildScoreOrder, own: boolean): string {
  const rank = rankOf(row, order)!;
  return `
    <div class="social-user-row social-rank-row${own ? ' self' : ''}">
      <span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>
      <span class="social-user-text">
        <span class="social-user-name">${escapeHtml(row.name)}${guildTagHtml(row.tag)}</span>
        ${own ? '<span class="social-user-sub">Your guild</span>' : ''}
      </span>
      <span class="guild-score">${scoreText(row, order)}</span>
    </div>`;
}

function winnersHtml(last: GuildScoreTable): string {
  const line = (order: GuildScoreOrder): string => {
    const winners = last.rows.filter(row => rankOf(row, order) === 1);
    if (winners.length === 0) return '';
    return `<div>${ORDER_LABELS[order]}: <strong>${winners.map(w => escapeHtml(w.name)).join(', ')}</strong> (${scoreText(winners[0], order)})</div>`;
  };
  const lines = line('xp') + line('clears');
  return lines ? `<div class="guild-winners"><div class="social-guild-label">Last week's winners</div>${lines}</div>` : '';
}

/** Rows by rank; guilds with none of that score are left out. */
export function guildScoresHtml(message: ServerGuildLeaderboardMessage, week: Week, order: GuildScoreOrder, ownGuildId: string | undefined): string {
  const table = message[week];
  if (!table) return '<div class="ui-empty">No week has finished yet.</div>';
  const ranked = table.rows
    .filter(row => rankOf(row, order) !== null)
    .sort((a, b) => rankOf(a, order)! - rankOf(b, order)! || a.name.localeCompare(b.name));
  const rows = ranked.filter(row => rankOf(row, order)! <= GUILD_LEADERBOARD_ROWS || row.guildId === ownGuildId);
  const when = week === 'current' ? `Resets ${dateText(guildWeekEnd(table.weekStart))}` : `Ended ${dateText(guildWeekEnd(table.weekStart))}`;
  return `
    ${week === 'current' && message.last ? winnersHtml(message.last) : ''}
    <div class="social-user-count">${when}</div>
    ${rows.length > 0
    ? `<div class="social-user-list social-rank-list">${rows.map(row => rowHtml(row, order, row.guildId === ownGuildId)).join('')}</div>`
    : '<div class="ui-empty">No guild has scored yet.</div>'}`;
}

/** The Guilds tab of the leaderboard window. Scores are asked for each time it is shown. */
export class GuildLeaderboard {
  private scores: ServerGuildLeaderboardMessage | null = null;
  private problem = '';
  private week: Week = 'current';
  private order: GuildScoreOrder = 'xp';
  private readonly list: HTMLElement;
  private readonly unsubscribe: (() => void)[];

  constructor(private readonly root: HTMLElement, private readonly gameClient: GameClient) {
    const chips = (kind: 'week' | 'order', labels: Readonly<Record<string, string>>): string =>
      `<div class="guild-scores-chips">${Object.entries(labels).map(([id, label]) => `<button type="button" class="social-filter-btn" data-${kind}="${id}">${label}</button>`).join('')}</div>`;
    root.innerHTML = `${chips('week', WEEK_LABELS)}${chips('order', ORDER_LABELS)}<div class="guild-scores"></div>`;
    this.list = root.querySelector('.guild-scores')!;
    root.addEventListener('click', e => this.onClick(e.target as Element));
    this.unsubscribe = [
      gameClient.onGuildLeaderboard((message) => {
        this.scores = message;
        this.paint();
      }),
      gameClient.onServerError((message, code) => {
        if (this.scores || root.hidden || code !== 'guild_refused') return;
        this.problem = message;
        this.paint();
      }),
    ];
  }

  show(): void {
    this.problem = this.gameClient.sendRequestGuildLeaderboard() ? '' : OFFLINE_NOTICE;
    this.paint();
  }

  destroy(): void {
    for (const stop of this.unsubscribe) stop();
  }

  private onClick(target: Element): void {
    const { week, order } = target.closest<HTMLElement>('.social-filter-btn')?.dataset ?? {};
    if (week) this.week = week as Week;
    else if (order) this.order = order as GuildScoreOrder;
    else if (target.closest('.guild-log-retry')) {
      this.show();
      return;
    } else return;
    this.paint();
  }

  private paint(): void {
    for (const chip of this.root.querySelectorAll<HTMLElement>('.social-filter-btn')) {
      const active = chip.dataset.week === this.week || chip.dataset.order === this.order;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    const ownGuildId = this.gameClient.lastState?.social?.guild?.id;
    const html = this.scores
      ? guildScoresHtml(this.scores, this.week, this.order, ownGuildId)
      : this.problem
        ? `<div class="ui-empty">${escapeHtml(this.problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`
        : '<div class="ui-empty">Loading…</div>';
    deferWhilePressed(this.list, () => setHtml(this.list, html));
  }
}
