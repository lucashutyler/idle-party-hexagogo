import {
  DEFAULT_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ICON, MAX_BOSS_NAME, MAX_BOSS_REWARDS, MAX_BOSS_REWARD_XP, MAX_BOSS_TEXT, MAX_GOLD,
  bossScheduleProblems, currentOccurrence, isBossEncounter,
} from '@idle-party-rpg/shared';
import type { BossSchedule, DungeonReward } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { ContentData } from '../types';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, putAdmin } from '../api';
import { linkTargets, targetEntry } from '../cutscenes/sceneLinks';
import { lootRowHtml, readLoot } from '../components/HarvestNode';
import type { NamedItem } from '../components/HarvestNode';
import { openModal } from '../components/Modal';
import { readScheduleFields, scheduleFieldsHtml, wireScheduleFields } from '../components/ScheduleFields';
import { numberOf, targetOptions } from '../components/TargetOptions';
import { scheduleText, statusText } from './WorldEventsTab';

type BossesReply = { bossSchedules: Record<string, BossSchedule> };

function rewardText({ rewardXp, rewardGold, rewards }: BossSchedule): string {
  return [
    rewardXp ? `${rewardXp} XP` : '', rewardGold ? `${rewardGold} gold` : '', rewards?.length ? `${rewards.length} item${rewards.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(', ') || 'Only the fight';
}

function rowHtml(boss: BossSchedule, content: ContentData, readOnly: boolean, now: number): string {
  const problems = bossScheduleProblems(boss);
  const id = escapeHtml(String(boss.id));
  const cells = problems.length > 0 ? `<td colspan="5">${escapeHtml(problems.join(' '))}</td>` : `
        <td>${escapeHtml(targetEntry(content, 'room', boss.tileId)?.label ?? 'missing')}</td>
        <td>${escapeHtml(content.encounters?.[boss.encounterId]?.name ?? 'missing')}</td>
        <td>${escapeHtml(scheduleText(boss.schedule))}</td>
        <td>${escapeHtml(statusText(boss.schedule, now))}</td>
        <td>${escapeHtml(rewardText(boss))}</td>`;
  return `<tr>
        <td>${escapeHtml(String(boss.icon ?? ''))}</td>
        <td>${escapeHtml(String(boss.name))}</td>${cells}
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button class="admin-btn admin-btn-sm bs-edit" data-id="${id}">Edit</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger bs-delete" data-id="${id}">Del</button>
        </td>`}
      </tr>`;
}

export class BossSchedulesTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const bosses = Object.values(content.bossSchedules ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    const now = Date.now();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Timed Bosses <span class="admin-count-badge">${bosses.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="bs-add">+ Add Timed Boss</button>'}
        </div>
        <p class="admin-form-hint">While a boss is up, every party that stands in its room fights its own copy. Each player is paid once each time it rises, and can help others after that for nothing. The status is this version's plan: only the deployed version's bosses rise.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th></th><th>Name</th><th>Room</th><th>Encounter</th><th>When</th><th>Status</th><th>Reward</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${bosses.map(boss => rowHtml(boss, content, readOnly, now)).join('')}</tbody>
          </table>
        </div>
      </div>
    `;
    container.querySelector('#bs-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.bs-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.bs-delete').forEach(btn => btn.addEventListener('click', () => void this.deleteBoss(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const boss = ctx.getDisplayContent()?.bossSchedules?.[id];
    if (boss && !ctx.isReadOnly()) this.openForm(boss, ctx);
  }

  private openForm(boss: BossSchedule | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const items: NamedItem[] = Object.values(content.items ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const encounters = Object.values(content.encounters ?? {})
      .filter(encounter => isBossEncounter(encounter, content.monsters ?? {}))
      .map(({ id, name }) => ({ id, label: name })).sort((a, b) => a.label.localeCompare(b.label));
    const rowOf = (reward: DungeonReward): string => lootRowHtml(reward, items, '');
    const modal = openModal({
      title: boss ? `Edit: ${escapeHtml(String(boss.name))}` : 'Add Timed Boss',
      width: '640px',
      bodyHtml: `
        <div class="admin-form-grid">
          <label>Name<input type="text" id="bsf-name" maxlength="${MAX_BOSS_NAME}" value="${escapeHtml(String(boss?.name ?? ''))}"></label>
          <label>Icon (emoji)<input type="text" id="bsf-icon" maxlength="${MAX_BOSS_ICON}" value="${escapeHtml(String(boss?.icon ?? ''))}"></label>
          <label>Room<select id="bsf-room">${targetOptions(linkTargets(content, 'room'), String(boss?.tileId ?? ''))}</select></label>
          <label>Encounter<select id="bsf-encounter">${targetOptions(encounters, String(boss?.encounterId ?? ''))}</select></label>
        </div>
        <div class="admin-form-hint">Only encounters that always bring a boss or raid monster are listed.</div>
        <label>What players read<textarea id="bsf-description" rows="2" maxlength="${MAX_BOSS_TEXT}">${escapeHtml(String(boss?.description ?? ''))}</textarea></label>
        ${scheduleFieldsHtml(boss?.schedule, 60)}
        <label>Announce this many minutes before<input type="number" id="bsf-announce" min="0" max="${MAX_BOSS_ANNOUNCE_MINUTES}" step="1" value="${boss?.announceMinutes ?? ''}" placeholder="${DEFAULT_BOSS_ANNOUNCE_MINUTES}"></label>
        <div class="admin-form-hint">One line in server chat that names the room. Players who turned on notifications for timed bosses and have found the room also get one then, at most 3 a day. 0 sends neither: players hear nothing until the boss is up.</div>
        <fieldset class="admin-form-fieldset">
          <legend>Reward, once per player each time it rises</legend>
          <div class="admin-form-grid">
            <label>XP<input type="number" id="bsf-xp" min="0" max="${MAX_BOSS_REWARD_XP}" step="1" value="${boss?.rewardXp ?? ''}"></label>
            <label>Gold<input type="number" id="bsf-gold" min="0" max="${MAX_GOLD}" step="1" value="${boss?.rewardGold ?? ''}"></label>
          </div>
          <div id="bsf-rewards">${(boss?.rewards ?? []).map(rowOf).join('')}</div>
          <button type="button" class="admin-btn admin-btn-sm" id="bsf-add-reward">+ Add item</button>
          <div class="admin-form-hint">This comes on top of what the monsters themselves pay. Each item is rolled by itself for each player.</div>
        </fieldset>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="bsf-save" type="button">${boss ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="bsf-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    wireScheduleFields(root);
    const rewards = root.querySelector<HTMLElement>('#bsf-rewards')!;
    rewards.addEventListener('click', event => {
      if ((event.target as HTMLElement).closest('.hn-remove')) (event.target as HTMLElement).closest('.hn-loot-row')?.remove();
    });
    root.querySelector('#bsf-add-reward')!.addEventListener('click', () => {
      if (rewards.children.length < MAX_BOSS_REWARDS) rewards.insertAdjacentHTML('beforeend', rowOf({ itemId: '', chance: 1 }));
    });
    root.querySelector('#bsf-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#bsf-save')!.addEventListener('click', () => void this.save(boss, readBossForm(root, boss?.id ?? crypto.randomUUID()), ctx, modal.close));
  }

  private async save(before: BossSchedule | null, boss: BossSchedule, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = bossScheduleProblems(boss);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    if (before && opensAgain(before, boss, Date.now())
      && !confirm('This boss is up now, and it would start at another time. If this goes live while it is up, everyone who already had their reward can get it again. Save anyway?')) return;
    try {
      const data = await putAdmin<BossesReply>(`/api/admin/boss-schedules/${encodeURIComponent(boss.id)}${ctx.versionQueryParam()}`, boss);
      ctx.patchVersionContent({ bossSchedules: data.bossSchedules });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteBoss(id: string, ctx: AdminContext): Promise<void> {
    const boss = ctx.getDisplayContent()?.bossSchedules?.[id];
    if (!boss || !confirm(`Delete timed boss "${boss.name}"?`)) return;
    try {
      const data = await deleteAdmin<BossesReply>(`/api/admin/boss-schedules/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ bossSchedules: data.bossSchedules });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

/** Whether a boss that is up would count as a new appearance after this change. */
export function opensAgain(before: BossSchedule, after: BossSchedule, now: number): boolean {
  const running = bossScheduleProblems(before).length === 0 ? currentOccurrence(before.schedule, now) : null;
  const next = running && currentOccurrence(after.schedule, now);
  return !!next && next.startsAt > running.startsAt;
}

export function readBossForm(root: ParentNode, id: string): BossSchedule {
  const input = (selector: string): HTMLInputElement => root.querySelector<HTMLInputElement>(selector)!;
  const value = (selector: string): string => input(selector).value.trim();
  const boss: BossSchedule = {
    id, name: value('#bsf-name'), description: value('#bsf-description'), tileId: value('#bsf-room'), encounterId: value('#bsf-encounter'), schedule: readScheduleFields(root),
  };
  if (value('#bsf-icon')) boss.icon = value('#bsf-icon');
  const numbers = { announceMinutes: numberOf(input('#bsf-announce')), rewardXp: numberOf(input('#bsf-xp')), rewardGold: numberOf(input('#bsf-gold')) };
  for (const [field, number] of Object.entries(numbers) as [keyof typeof numbers, number | undefined][]) if (number !== undefined) boss[field] = number;
  const rewards = [...root.querySelectorAll<HTMLElement>('.hn-loot-row')].map(readLoot);
  if (rewards.length > 0) boss.rewards = rewards;
  return boss;
}
