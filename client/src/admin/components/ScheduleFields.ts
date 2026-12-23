import { WORLD_EVENT_WEEKDAYS } from '@idle-party-rpg/shared';
import type { WorldEventSchedule } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

/** The times of a world event or a timed boss, all in UTC. */
export function scheduleFieldsHtml(schedule: WorldEventSchedule | undefined, defaultMinutes: number): string {
  const once = schedule?.kind === 'once' ? schedule : null;
  const weekly = schedule?.kind === 'weekly' ? schedule : null;
  const inputTime = (iso: string | undefined): string => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 16) : '');
  return `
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
              <label>Lasts (minutes)<input type="number" id="wef-minutes" min="1" step="1" value="${weekly?.durationMinutes ?? defaultMinutes}"></label>
            </div>
          </div>
        </fieldset>`;
}

/** Shows the fields of the chosen kind only. */
export function wireScheduleFields(root: ParentNode): void {
  const kind = root.querySelector<HTMLSelectElement>('#wef-kind')!;
  const showKind = (): void => {
    root.querySelector<HTMLElement>('#wef-once')!.hidden = kind.value !== 'once';
    root.querySelector<HTMLElement>('#wef-weekly')!.hidden = kind.value !== 'weekly';
  };
  kind.addEventListener('change', showKind);
  showKind();
}

export function readScheduleFields(root: ParentNode): WorldEventSchedule {
  const value = (selector: string): string => root.querySelector<HTMLInputElement>(selector)!.value.trim();
  const utcIso = (selector: string): string => {
    const time = Date.parse(`${value(selector)}Z`);
    return Number.isFinite(time) ? new Date(time).toISOString() : '';
  };
  return value('#wef-kind') === 'weekly'
    ? {
        kind: 'weekly',
        days: [...root.querySelectorAll<HTMLInputElement>('.wef-day')].filter(box => box.checked).map(box => Number(box.value)),
        time: value('#wef-time').slice(0, 5),
        durationMinutes: Number(value('#wef-minutes')),
      }
    : { kind: 'once', startsAt: utcIso('#wef-starts'), endsAt: utcIso('#wef-ends') };
}
