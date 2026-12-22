import type { DungeonRecordMetric, DungeonRecordRow, ServerDungeonRecordsMessage } from '@idle-party-rpg/shared';
import { DUNGEON_RECORD_LABELS, DUNGEON_RECORD_ROWS, classIconHtml } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { formatRunDuration } from './DungeonResultModal';
import { escapeHtml } from './ItemIcon';
import { deferWhilePressed, setHtml } from './render';

const METRIC_NOTES: Readonly<Record<DungeonRecordMetric, string>> = {
  fastest: 'From entering the dungeon to clearing its last floor.',
  damage: 'One player, over the whole run.',
  least_taken: 'The whole party together, over the whole run.',
};

function valueText(metric: DungeonRecordMetric, value: number): string {
  return metric === 'fastest' ? formatRunDuration(value) : Math.round(value).toLocaleString();
}

function rowHtml({ rank, value, at, holders }: DungeonRecordRow, metric: DungeonRecordMetric, self: string | undefined): string {
  const own = holders.some(holder => holder.username === self);
  const names = holders.map(({ username, className, level }) => {
    const name = escapeHtml(username);
    return `<button type="button" class="dungeon-record-player social-user-name-clickable" data-username="${name}">${classIconHtml(className)}`
      + `<span class="dungeon-record-name">${name}</span><span class="dungeon-record-level">Lv ${level}</span></button>`;
  }).join('');
  const date = new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `
    <div class="social-user-row social-rank-row dungeon-record-row${own ? ' self' : ''}">
      <span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>
      <div class="dungeon-record-players">${names}</div>
      <div class="dungeon-record-value"><strong>${valueText(metric, value)}</strong><span>${escapeHtml(date)}</span></div>
    </div>`;
}

export function dungeonRecordsHtml({ board }: ServerDungeonRecordsMessage, metric: DungeonRecordMetric, self: string | undefined): string {
  const rows = board?.records.find(record => record.metric === metric)?.rows ?? [];
  return `
    <div class="social-user-count">${METRIC_NOTES[metric]} Levels are from the day of the run.</div>
    ${rows.length > 0
    ? `<div class="social-user-list social-rank-list">${rows.map(row => rowHtml(row, metric, self)).join('')}</div>
      ${rows.length === DUNGEON_RECORD_ROWS ? `<div class="social-user-count">Showing the best ${DUNGEON_RECORD_ROWS}.</div>` : ''}`
    : '<div class="ui-empty">Nobody has set this record yet. Clear every floor in one go to be the first.</div>'}`;
}

/** The Dungeons tab of the leaderboard window: the records of the dungeons this player has found. */
export class DungeonRecordsPanel {
  private message: ServerDungeonRecordsMessage | null = null;
  private problem = '';
  private dungeonId: string | undefined;
  private metric: DungeonRecordMetric | undefined;
  private readonly unsubscribe: (() => void)[];

  constructor(
    private readonly root: HTMLElement,
    private readonly gameClient: GameClient,
    private readonly onUserClick: (username: string, anchor: HTMLElement) => void,
  ) {
    root.addEventListener('click', e => this.onClick(e.target as Element));
    root.addEventListener('change', (e) => {
      const select = (e.target as Element).closest<HTMLSelectElement>('.dungeon-record-pick');
      if (select) this.show(select.value);
    });
    this.unsubscribe = [
      gameClient.onDungeonRecords((message) => {
        this.message = message;
        this.problem = '';
        this.dungeonId = message.board?.dungeonId;
        this.paint();
      }),
      gameClient.onServerError((message, code) => {
        if (root.hidden || code !== 'dungeon_records_refused') return;
        this.problem = message;
        this.paint();
      }),
    ];
  }

  /** Asks for the records again. Without an id it stays on the dungeon already shown. */
  show(dungeonId?: string): void {
    this.dungeonId = dungeonId ?? this.dungeonId;
    if (this.message?.board?.dungeonId !== this.dungeonId) this.message = null;
    this.problem = this.gameClient.sendRequestDungeonRecords(this.dungeonId) ? '' : OFFLINE_NOTICE;
    this.paint();
  }

  destroy(): void {
    for (const stop of this.unsubscribe) stop();
  }

  private onClick(target: Element): void {
    const name = target.closest<HTMLElement>('.social-user-name-clickable');
    const metric = target.closest<HTMLElement>('[data-metric]')?.dataset.metric;
    if (name?.dataset.username) this.onUserClick(name.dataset.username, name);
    else if (metric) {
      this.metric = metric as DungeonRecordMetric;
      this.paint();
    } else if (target.closest('.dungeon-records-retry')) this.show();
  }

  private paint(): void {
    deferWhilePressed(this.root, () => setHtml(this.root, this.html()));
  }

  private html(): string {
    const { message } = this;
    if (this.problem) {
      return `<div class="ui-empty">${escapeHtml(this.problem)}<br><button type="button" class="pixel-btn dungeon-records-retry">Try again</button></div>`;
    }
    if (!message) return '<div class="ui-empty">Loading…</div>';
    if (!message.board) return '<div class="ui-empty">Find a dungeon entrance to see its records here.</div>';
    const { dungeonId, records } = message.board;
    const metric = records.some(record => record.metric === this.metric) ? this.metric! : records[0].metric;
    const options = message.dungeons
      .map(({ id, name }) => `<option value="${escapeHtml(id)}"${id === dungeonId ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
    const chips = records.map(record => `<button type="button" class="social-filter-btn${record.metric === metric ? ' active' : ''}"`
      + ` aria-pressed="${record.metric === metric}" data-metric="${record.metric}">${DUNGEON_RECORD_LABELS[record.metric]}</button>`).join('');
    return `
      <select class="dungeon-record-pick" aria-label="Dungeon">${options}</select>
      <div class="guild-scores-chips">${chips}</div>
      <div class="guild-scores">${dungeonRecordsHtml(message, metric, this.gameClient.lastState?.username)}</div>`;
  }
}
