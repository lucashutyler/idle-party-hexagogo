import {
  COSMETIC_KIND_INFO, MAX_SEASON_DAYS, MAX_SEASON_LADDERS, MAX_SEASON_LADDER_NAME, MAX_SEASON_LEVEL, MAX_SEASON_NAME, MAX_SEASON_RANK, MAX_SEASON_REWARDS,
  MAX_SEASON_REWARD_COSMETICS, MAX_SEASON_TEXT, MIN_SEASON_DAYS, SEASON_BOARD_INFO, SEASON_GUILD_MEMBER_DAYS, currentSeasonRun, isSoldCosmetic, nextSeasonStart, seasonProblems,
} from '@idle-party-rpg/shared';
import type { PastSeasonView, SeasonAdminStatus, SeasonBoard, SeasonDefinition, SeasonLadder, SeasonReward, SeasonRow, SeasonSchedule } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { LinkTarget } from '../cutscenes/sceneLinks';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, fetchAdmin, postAdmin, putAdmin } from '../api';
import { openModal } from '../components/Modal';
import { option, targetOptions } from '../components/TargetOptions';
import { utcText } from './WorldEventsTab';

type SeasonsReply = { seasons: Record<string, SeasonDefinition> };

const SHOWN_PLACES = 10;

/** A time as the reader's clock and UTC show it. */
export function bothTimes(ms: number): string {
  return `${new Date(ms).toLocaleString()} (${utcText(ms)})`;
}

function scheduleText(schedule: SeasonSchedule, now: number): string {
  const run = currentSeasonRun(schedule, now);
  const next = nextSeasonStart(schedule, now);
  const kind = schedule.kind === 'quarterly' ? 'Every quarter' : 'Once';
  if (run) return `${kind}: until ${bothTimes(run.endsAt)}`;
  return next ? `${kind}: from ${bothTimes(next)}` : `${kind}: over`;
}

type ArenaNamesById = Readonly<Record<string, { name: string }>> | undefined;

function boardText(board: SeasonBoard, arenas: ArenaNamesById): string {
  const { label } = SEASON_BOARD_INFO[board.kind];
  if (board.kind === 'arena') return `${label}, ${arenas?.[board.arenaId]?.name ?? board.arenaId}`;
  return board.kind === 'player_xp' ? `${label}, levels ${board.minLevel} to ${board.maxLevel}` : label;
}

function rowHtml(season: SeasonDefinition, readOnly: boolean, now: number, arenas: ArenaNamesById): string {
  const problems = seasonProblems(season);
  const id = escapeHtml(String(season.id));
  const cells = problems.length > 0 ? `<td colspan="2">${escapeHtml(problems.join(' '))}</td>` : `
        <td>${escapeHtml(scheduleText(season.schedule, now))}</td>
        <td>${season.ladders.map(({ name, board }) => `<div>${escapeHtml(`${name} (${boardText(board, arenas)})`)}</div>`).join('')}</td>`;
  return `
      <tr>
        <td>${escapeHtml(String(season.icon ?? ''))}</td>
        <td>${escapeHtml(String(season.name))}</td>${cells}
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button type="button" class="admin-btn admin-btn-sm se-edit" data-id="${id}">Edit</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger se-delete" data-id="${id}">Delete</button>
        </td>`}
      </tr>`;
}

/** Seasons in the version shown, and the one under way on this server. */
export class SeasonsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const seasons = Object.values(content.seasons ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    const now = Date.now();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Seasons <span class="admin-count-badge">${seasons.length}</span></h2>
          ${readOnly ? '' : '<button type="button" class="admin-btn" id="se-add">+ Add Season</button>'}
        </div>
        <p class="admin-form-hint">A season's ladders start afresh, arena ratings among them. When it ends, the top places keep titles and badges. Levels, gear, gold and everything else stay as they are. Only one season can run at a time.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th></th><th>Name</th><th>When</th><th>Ladders</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${seasons.map(season => rowHtml(season, readOnly, now, content.arenas)).join('')}</tbody>
          </table>
        </div>
        <div class="admin-page-header"><h2>On this server now</h2></div>
        <div id="se-status"><p class="admin-form-hint">Loading…</p></div>
      </div>`;
    container.querySelector('#se-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.se-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.se-delete').forEach(btn => btn.addEventListener('click', () => void this.deleteSeason(btn.dataset.id!, ctx)));
    void this.loadStatus(container.querySelector('#se-status')!, ctx);
  }

  openEntry(id: string, ctx: AdminContext): void {
    const season = ctx.getDisplayContent()?.seasons?.[id];
    if (season && !ctx.isReadOnly()) this.openForm(season, ctx);
  }

  private async loadStatus(el: HTMLElement, ctx: AdminContext): Promise<void> {
    try {
      this.showStatus(el, await fetchAdmin<SeasonAdminStatus>('/api/admin/season-status'), ctx);
    } catch {
      el.innerHTML = '<p class="admin-form-hint">Couldn\'t load the season.</p>';
    }
  }

  private showStatus(el: HTMLElement, status: SeasonAdminStatus, ctx: AdminContext): void {
    el.innerHTML = seasonStatusHtml(status, ctx.me?.isSuperAdmin === true, ctx.getDisplayContent()?.arenas);
    const { current } = status;
    if (!current) return;
    el.querySelectorAll<HTMLButtonElement>('.se-end').forEach(btn => btn.addEventListener('click', async () => {
      const award = btn.dataset.award === 'true';
      const outcome = award ? 'Its top places get their prizes, and these can\'t be taken back.' : 'Nobody gets a prize.';
      if (!confirm(`End "${current.name}" now for everyone? ${outcome} This run can't be started again.`)) return;
      btn.disabled = true;
      try {
        const reply = await postAdmin<{ status: SeasonAdminStatus }>('/api/admin/season-status/end', { occurrence: current.occurrence, award });
        this.showStatus(el, reply.status, ctx);
      } catch (err) {
        btn.disabled = false;
        alert(err instanceof Error ? err.message : 'Network error');
      }
    }));
  }

  private openForm(season: SeasonDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const prizes: LinkTarget[] = Object.values(content.cosmetics ?? {})
      .filter(cosmetic => !isSoldCosmetic(cosmetic))
      .map(({ id, name, kind }) => ({ id, label: name, group: COSMETIC_KIND_INFO[kind]?.label ?? kind }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const arenas: LinkTarget[] = Object.values(content.arenas ?? {}).map(({ id, name }) => ({ id, label: name })).sort((a, b) => a.label.localeCompare(b.label));
    const once = season?.schedule?.kind === 'once' ? season.schedule : null;
    const modal = openModal({
      title: season ? `Edit: ${escapeHtml(String(season.name))}` : 'Add Season',
      width: '720px',
      bodyHtml: `
        <div class="admin-form-grid">
          <label>Name<input type="text" id="sef-name" maxlength="${MAX_SEASON_NAME}" value="${escapeHtml(String(season?.name ?? ''))}"></label>
          <label>Icon (emoji)<input type="text" id="sef-icon" value="${escapeHtml(String(season?.icon ?? ''))}"></label>
        </div>
        <label>What players read<textarea id="sef-description" rows="2" maxlength="${MAX_SEASON_TEXT}">${escapeHtml(String(season?.description ?? ''))}</textarea></label>
        <fieldset class="admin-form-fieldset">
          <legend>When (all times UTC)</legend>
          <label>Runs<select id="sef-kind">${option(['quarterly', 'Every quarter'], once ? 'once' : 'quarterly')}${option(['once', 'Once'], once ? 'once' : 'quarterly')}</select></label>
          <div class="admin-form-grid" id="sef-once">
            <label>Starts<input type="datetime-local" id="sef-starts" step="1" value="${inputTime(once?.startsAt)}"></label>
            <label>Ends<input type="datetime-local" id="sef-ends" step="1" value="${inputTime(once?.endsAt)}"></label>
          </div>
          <div class="admin-form-hint" id="sef-times" role="status"></div>
        </fieldset>
        <div id="sef-ladders">${(season?.ladders ?? []).map(ladder => ladderHtml(ladder, prizes, arenas)).join('')}</div>
        <button type="button" class="admin-btn admin-btn-sm" id="sef-add-ladder">+ Add ladder</button>
        <div class="admin-form-hint">A season under way keeps its dates, its ladders and what they count. New texts and prizes reach it once this is live. A season never runs twice over the same dates, even if you change them: for another run, set a start after its last end or add a new season. A guild's place pays every member who joined at least ${SEASON_GUILD_MEMBER_DAYS} days before the end.</div>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="sef-save" type="button">${season ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="sef-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    wireForm(root, prizes, arenas);
    root.querySelector('#sef-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#sef-save')!.addEventListener('click', () => void this.save(readSeasonForm(root, season?.id ?? crypto.randomUUID()), ctx, modal.close));
  }

  private async save(season: SeasonDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = seasonProblems(season);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const data = await putAdmin<SeasonsReply>(`/api/admin/seasons/${encodeURIComponent(season.id)}${ctx.versionQueryParam()}`, season);
      ctx.patchVersionContent({ seasons: data.seasons });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteSeason(id: string, ctx: AdminContext): Promise<void> {
    const season = ctx.getDisplayContent()?.seasons?.[id];
    if (!season || !confirm(`Delete season "${season.name}"? If it is under way, it still runs to its end and gives its prizes.`)) return;
    try {
      const data = await deleteAdmin<SeasonsReply>(`/api/admin/seasons/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ seasons: data.seasons });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

const inputTime = (iso: string | undefined): string => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 19) : '');

function ladderHtml({ id, name, board, rewards }: SeasonLadder, prizes: readonly LinkTarget[], arenas: readonly LinkTarget[]): string {
  const levels = board.kind === 'player_xp' ? board : { minLevel: 1, maxLevel: MAX_SEASON_LEVEL };
  const kinds = (Object.keys(SEASON_BOARD_INFO) as SeasonBoard['kind'][]).map(kind => option([kind, SEASON_BOARD_INFO[kind].label], board.kind)).join('');
  return `
        <fieldset class="admin-form-fieldset se-ladder" data-id="${escapeHtml(id)}">
          <legend>Ladder</legend>
          <div class="admin-form-grid">
            <label>Name<input type="text" class="se-ladder-name" maxlength="${MAX_SEASON_LADDER_NAME}" value="${escapeHtml(name)}"></label>
            <label>Counts<select class="se-board">${kinds}</select></label>
            <label class="se-levels">From level<input type="number" class="se-min" min="1" max="${MAX_SEASON_LEVEL}" step="1" value="${levels.minLevel}"></label>
            <label class="se-levels">To level<input type="number" class="se-max" min="1" max="${MAX_SEASON_LEVEL}" step="1" value="${levels.maxLevel}"></label>
            <label class="se-arena-field">Arena<select class="se-arena">${targetOptions(arenas, board.kind === 'arena' ? board.arenaId : '')}</select></label>
          </div>
          <div class="admin-form-hint se-board-text"></div>
          <div class="se-rewards">${rewards.map(reward => rewardHtml(reward, prizes)).join('')}</div>
          <button type="button" class="admin-btn admin-btn-sm se-add-reward">+ Add prize</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger se-remove-ladder">Remove ladder</button>
        </fieldset>`;
}

function rewardHtml({ toRank, cosmeticIds }: SeasonReward, prizes: readonly LinkTarget[]): string {
  const picks = Array.from({ length: MAX_SEASON_REWARD_COSMETICS }, (_, i) => `<label>Prize ${i + 1}<select class="se-prize">${targetOptions(prizes, cosmeticIds[i] ?? '')}</select></label>`);
  return `
            <div class="admin-form-grid se-reward">
              <label>Down to place<input type="number" class="se-rank" min="1" max="${MAX_SEASON_RANK}" step="1" value="${toRank}"></label>
              ${picks.join('')}
              <div><button type="button" class="admin-btn admin-btn-sm admin-btn-danger se-remove-reward">Remove prize</button></div>
            </div>`;
}

function wireForm(root: HTMLElement, prizes: readonly LinkTarget[], arenas: readonly LinkTarget[]): void {
  const kind = root.querySelector<HTMLSelectElement>('#sef-kind')!;
  const ladders = root.querySelector<HTMLElement>('#sef-ladders')!;
  const show = (): void => {
    root.querySelector<HTMLElement>('#sef-once')!.hidden = kind.value !== 'once';
    root.querySelector('#sef-times')!.textContent = formTimesText(readSchedule(root), Date.now());
    for (const ladder of ladders.querySelectorAll<HTMLElement>('.se-ladder')) {
      const board = ladder.querySelector<HTMLSelectElement>('.se-board')!.value as SeasonBoard['kind'];
      ladder.querySelectorAll<HTMLElement>('.se-levels').forEach(field => { field.hidden = board !== 'player_xp'; });
      ladder.querySelector<HTMLElement>('.se-arena-field')!.hidden = board !== 'arena';
      ladder.querySelector('.se-board-text')!.textContent = SEASON_BOARD_INFO[board]?.description ?? '';
    }
  };
  root.addEventListener('change', show);
  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const ladder = target.closest('.se-ladder');
    if (target.closest('.se-remove-reward')) target.closest('.se-reward')?.remove();
    else if (target.closest('.se-remove-ladder')) ladder?.remove();
    else if (target.closest('.se-add-reward')) {
      const rewards = ladder!.querySelector('.se-rewards')!;
      const last = rewards.querySelector<HTMLInputElement>('.se-reward:last-child .se-rank');
      if (rewards.children.length < MAX_SEASON_REWARDS) rewards.insertAdjacentHTML('beforeend', rewardHtml({ toRank: last ? Number(last.value) + 1 : 1, cosmeticIds: [] }, prizes));
    } else if (target.closest('#sef-add-ladder') && ladders.children.length < MAX_SEASON_LADDERS) {
      ladders.insertAdjacentHTML('beforeend', ladderHtml({ id: crypto.randomUUID(), name: '', board: { kind: 'player_xp', minLevel: 1, maxLevel: MAX_SEASON_LEVEL }, rewards: [] }, prizes, arenas));
      show();
    }
  });
  show();
}

function formTimesText(schedule: SeasonSchedule, now: number): string {
  if (schedule.kind === 'quarterly') return `From each 1 January, April, July and October to the next. It starts as soon as it is live, even late in a quarter, and gives its prizes when that quarter ends. This quarter ends on ${bothTimes(nextSeasonStart(schedule, now)!)}.`;
  const [startsAt, endsAt] = [Date.parse(schedule.startsAt), Date.parse(schedule.endsAt)];
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return `${MIN_SEASON_DAYS} to ${MAX_SEASON_DAYS} days.`;
  return `On your clock: ${new Date(startsAt).toLocaleString()} to ${new Date(endsAt).toLocaleString()}.`;
}

function readSchedule(root: ParentNode): SeasonSchedule {
  const value = (selector: string): string => root.querySelector<HTMLInputElement>(selector)!.value.trim();
  if (value('#sef-kind') === 'quarterly') return { kind: 'quarterly' };
  const utcIso = (selector: string): string => {
    const time = Date.parse(`${value(selector)}Z`);
    return Number.isFinite(time) ? new Date(time).toISOString() : '';
  };
  return { kind: 'once', startsAt: utcIso('#sef-starts'), endsAt: utcIso('#sef-ends') };
}

export function readSeasonForm(root: ParentNode, id: string): SeasonDefinition {
  const valueIn = (parent: ParentNode, selector: string): string => parent.querySelector<HTMLInputElement>(selector)!.value.trim();
  const icon = valueIn(root, '#sef-icon');
  const ladders = [...root.querySelectorAll<HTMLElement>('.se-ladder')].map((ladder): SeasonLadder => {
    const kind = valueIn(ladder, '.se-board') as SeasonBoard['kind'];
    return {
      id: ladder.dataset.id!, name: valueIn(ladder, '.se-ladder-name'),
      board: kind === 'player_xp' ? { kind, minLevel: Number(valueIn(ladder, '.se-min')), maxLevel: Number(valueIn(ladder, '.se-max')) }
        : kind === 'arena' ? { kind, arenaId: valueIn(ladder, '.se-arena') } : { kind },
      rewards: [...ladder.querySelectorAll<HTMLElement>('.se-reward')].map(reward => ({
        toRank: Number(valueIn(reward, '.se-rank')),
        cosmeticIds: [...reward.querySelectorAll<HTMLSelectElement>('.se-prize')].map(select => select.value).filter(Boolean),
      })),
    };
  });
  return { id, name: valueIn(root, '#sef-name'), description: valueIn(root, '#sef-description'), ...(icon ? { icon } : {}), schedule: readSchedule(root), ladders };
}

function standingsHtml(ladders: readonly { name: string; board: SeasonBoard; rows: readonly SeasonRow[] }[], arenas: ArenaNamesById): string {
  return ladders.map(({ name, board, rows }) => `
          <h4>${escapeHtml(`${name} (${boardText(board, arenas)})`)}</h4>
          ${rows.length === 0 ? '<p class="admin-form-hint">Nobody has a score.</p>' : `<ol class="se-standings">${rows.slice(0, SHOWN_PLACES).map(({ rank, name: who, score }) =>
            `<li value="${Number(rank)}">${escapeHtml(who ?? 'A former player')}: ${Number(score).toLocaleString()}</li>`).join('')}</ol>`}`).join('');
}

function pastHtml(season: PastSeasonView & { owed?: number }, arenas: ArenaNamesById): string {
  return `
        <details>
          <summary>${escapeHtml(season.name)}, ended ${escapeHtml(bothTimes(season.endsAt))}${season.owed ? `. ${Number(season.owed)} player(s) still wait for their prizes` : ''}</summary>
          ${standingsHtml(season.ladders, arenas)}
        </details>`;
}

export function seasonStatusHtml({ current, next, past }: SeasonAdminStatus, canEnd: boolean, arenas?: ArenaNamesById): string {
  const now = current ? `
        <h3>${escapeHtml(current.name)}</h3>
        <p>${escapeHtml(`From ${bothTimes(current.startsAt)} to ${bothTimes(current.endsAt)}.`)}</p>
        ${standingsHtml(current.ladders, arenas)}
        ${canEnd ? `<div class="admin-modal-actions">
          <button type="button" class="admin-btn admin-btn-danger se-end" data-award="true">End now and give prizes</button>
          <button type="button" class="admin-btn admin-btn-danger se-end" data-award="false">End now without prizes</button>
        </div>` : ''}` : '<p class="admin-form-hint">No season is running.</p>';
  return `${now}
        ${next ? `<p>${escapeHtml(`Next: ${next.name}, ${bothTimes(next.startsAt)}.`)}</p>` : ''}
        ${past.length > 0 ? `<h3>Past seasons</h3>${past.map(season => pastHtml(season, arenas)).join('')}` : ''}`;
}
