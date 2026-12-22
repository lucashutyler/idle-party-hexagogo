import {
  MAX_EVENT_MONSTER_PERCENT, MAX_EVENT_REWARD_PERCENT, MAX_WORLD_EVENT_NAME, MAX_WORLD_EVENT_TEXT, WORLD_EVENT_WEEKDAYS,
  currentOccurrence, describeEventModifiers, nextStart, worldEventProblems,
} from '@idle-party-rpg/shared';
import type { EventModifiers, WorldEventDefinition, WorldEventSchedule } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, putAdmin } from '../api';
import { openModal } from '../components/Modal';

type EventsReply = { worldEvents: Record<string, WorldEventDefinition> };

const MODIFIER_INPUTS: [keyof EventModifiers, string, number][] = [
  ['xpPercent', 'XP %', MAX_EVENT_REWARD_PERCENT.xpPercent],
  ['goldPercent', 'Gold %', MAX_EVENT_REWARD_PERCENT.goldPercent],
  ['dropPercent', 'Item drops %', MAX_EVENT_REWARD_PERCENT.dropPercent],
  ['monsterHpPercent', 'Monster HP %', MAX_EVENT_MONSTER_PERCENT],
  ['monsterDamagePercent', 'Monster damage %', MAX_EVENT_MONSTER_PERCENT],
];

/** "2026-12-21 18:00 UTC" */
export function utcText(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function scheduleText(schedule: WorldEventSchedule): string {
  if (schedule.kind === 'once') return `${utcText(Date.parse(schedule.startsAt))} to ${utcText(Date.parse(schedule.endsAt))}`;
  const days = [...schedule.days].sort((a, b) => a - b).map(day => WORLD_EVENT_WEEKDAYS[day].slice(0, 3)).join(', ');
  return `${days} at ${schedule.time} UTC for ${schedule.durationMinutes} min`;
}

export function statusText(schedule: WorldEventSchedule, now: number): string {
  const run = currentOccurrence(schedule, now);
  if (run) return `On until ${utcText(run.endsAt)}`;
  const next = nextStart(schedule, now);
  return next === null ? 'Over' : `Next ${utcText(next)}`;
}

export class WorldEventsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const events = Object.values(content.worldEvents ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const readOnly = ctx.isReadOnly();
    const now = Date.now();
    const rows = events.map(event => {
      const problems = worldEventProblems(event);
      const when = problems.length > 0 ? `<td colspan="2">${escapeHtml(problems.join(' '))}</td>`
        : `<td>${escapeHtml(scheduleText(event.schedule))}</td><td>${escapeHtml(statusText(event.schedule, now))}</td>`;
      return `<tr>
        <td>${escapeHtml(event.icon ?? '')}</td>
        <td>${escapeHtml(event.name)}</td>
        ${when}
        <td>${escapeHtml(describeEventModifiers(event.modifiers ?? {}) || 'Nothing')}</td>
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button class="admin-btn admin-btn-sm we-edit" data-id="${escapeHtml(event.id)}">Edit</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger we-delete" data-id="${escapeHtml(event.id)}">Del</button>
        </td>`}
      </tr>`;
    }).join('');

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>World Events <span class="admin-count-badge">${events.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="we-add">+ Add World Event</button>'}
        </div>
        <p class="admin-form-hint">An event changes every fight in the world while it runs, dungeons included. The status is this version's plan: only the deployed version's events run.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th></th><th>Name</th><th>When</th><th>Status</th><th>Changes</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
    container.querySelector('#we-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.we-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.we-delete').forEach(btn => btn.addEventListener('click', () => void this.deleteEvent(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const event = ctx.getDisplayContent()?.worldEvents?.[id];
    if (event && !ctx.isReadOnly()) this.openForm(event, ctx);
  }

  private openForm(event: WorldEventDefinition | null, ctx: AdminContext): void {
    const once = event?.schedule?.kind === 'once' ? event.schedule : null;
    const weekly = event?.schedule?.kind === 'weekly' ? event.schedule : null;
    const inputTime = (iso: string | undefined): string => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 16) : '');
    const modal = openModal({
      title: event ? `Edit: ${event.name}` : 'Add World Event',
      width: '560px',
      bodyHtml: `
        <div class="admin-form-grid">
          <label>Name<input type="text" id="wef-name" maxlength="${MAX_WORLD_EVENT_NAME}" value="${escapeHtml(event?.name ?? '')}" placeholder="Blood Moon"></label>
          <label>Icon (emoji)<input type="text" id="wef-icon" maxlength="16" value="${escapeHtml(event?.icon ?? '')}" placeholder="🌕"></label>
        </div>
        <label>What players read<textarea id="wef-description" rows="2" maxlength="${MAX_WORLD_EVENT_TEXT}">${escapeHtml(event?.description ?? '')}</textarea></label>
        <fieldset class="admin-form-fieldset">
          <legend>When (all times UTC)</legend>
          <label>Repeats<select id="wef-kind">
            <option value="once"${weekly ? '' : ' selected'}>Once</option>
            <option value="weekly"${weekly ? ' selected' : ''}>Every week</option>
          </select></label>
          <div class="admin-form-grid" id="wef-once">
            <label>Starts<input type="datetime-local" id="wef-starts" value="${inputTime(once?.startsAt)}"></label>
            <label>Ends<input type="datetime-local" id="wef-ends" value="${inputTime(once?.endsAt)}"></label>
          </div>
          <div id="wef-weekly">
            <div class="admin-checklist">${WORLD_EVENT_WEEKDAYS.map((day, i) => `<label class="admin-checkbox"><input type="checkbox" class="wef-day" value="${i}"${weekly?.days.includes(i) ? ' checked' : ''}> ${day}</label>`).join('')}</div>
            <div class="admin-form-grid">
              <label>Starts at<input type="time" id="wef-time" value="${escapeHtml(weekly?.time ?? '18:00')}"></label>
              <label>Lasts (minutes)<input type="number" id="wef-minutes" min="1" step="1" value="${weekly?.durationMinutes ?? 120}"></label>
            </div>
          </div>
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Changes to every fight</legend>
          <div class="admin-form-grid">${MODIFIER_INPUTS.map(([field, label, max]) =>
            `<label>${label}<input type="number" class="wef-modifier" data-field="${field}" min="0" max="${max}" step="1" value="${event?.modifiers?.[field] ?? ''}"></label>`).join('')}</div>
          <div class="admin-form-hint">Events running at the same time add up, within the same limits. First-clear rewards never change.</div>
        </fieldset>
        <label class="admin-form-checkbox"><input type="checkbox" id="wef-announce"${event?.announce === false ? '' : ' checked'}> Send players a notice when it starts, and show a message when it starts and ends</label>
        <div class="admin-form-hint">World event news goes out at most 3 times in 24 hours, yours from the Broadcast tab included. Past that, an event starts without a notice.</div>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="wef-save" type="button">${event ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="wef-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    const kind = root.querySelector<HTMLSelectElement>('#wef-kind')!;
    const showKind = (): void => {
      root.querySelector<HTMLElement>('#wef-once')!.hidden = kind.value !== 'once';
      root.querySelector<HTMLElement>('#wef-weekly')!.hidden = kind.value !== 'weekly';
    };
    kind.addEventListener('change', showKind);
    showKind();
    root.querySelector('#wef-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#wef-save')!.addEventListener('click', () => void this.save(readWorldEventForm(root, event?.id ?? crypto.randomUUID()), ctx, modal.close));
  }

  private async save(event: WorldEventDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = worldEventProblems(event);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const data = await putAdmin<EventsReply>(`/api/admin/world-events/${encodeURIComponent(event.id)}${ctx.versionQueryParam()}`, event);
      ctx.patchVersionContent({ worldEvents: data.worldEvents });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteEvent(id: string, ctx: AdminContext): Promise<void> {
    const event = ctx.getDisplayContent()?.worldEvents?.[id];
    if (!event || !confirm(`Delete world event "${event.name}"?`)) return;
    try {
      const data = await deleteAdmin<EventsReply>(`/api/admin/world-events/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ worldEvents: data.worldEvents });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

export function readWorldEventForm(root: ParentNode, id: string): WorldEventDefinition {
  const value = (selector: string): string => root.querySelector<HTMLInputElement>(selector)!.value.trim();
  const utcIso = (selector: string): string => {
    const time = Date.parse(`${value(selector)}Z`);
    return Number.isFinite(time) ? new Date(time).toISOString() : '';
  };
  const schedule: WorldEventSchedule = value('#wef-kind') === 'weekly'
    ? {
        kind: 'weekly',
        days: [...root.querySelectorAll<HTMLInputElement>('.wef-day')].filter(box => box.checked).map(box => Number(box.value)),
        time: value('#wef-time').slice(0, 5),
        durationMinutes: Number(value('#wef-minutes')),
      }
    : { kind: 'once', startsAt: utcIso('#wef-starts'), endsAt: utcIso('#wef-ends') };
  const modifiers: EventModifiers = {};
  for (const input of root.querySelectorAll<HTMLInputElement>('.wef-modifier')) {
    const percent = Number(input.value);
    if (percent) modifiers[input.dataset.field as keyof EventModifiers] = percent;
  }
  const event: WorldEventDefinition = { id, name: value('#wef-name'), description: value('#wef-description'), schedule, modifiers };
  if (value('#wef-icon')) event.icon = value('#wef-icon');
  if (!root.querySelector<HTMLInputElement>('#wef-announce')!.checked) event.announce = false;
  return event;
}
