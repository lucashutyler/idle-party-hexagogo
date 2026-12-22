import { ALL_CLASS_NAMES } from '@idle-party-rpg/shared';
import type { AudiencePreview, ClassName, StaffAudience, StaffAudienceFilter, StaffToolOptions } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

/** What the form holds, as typed. Starts on named players so a stray click can't reach everyone. */
export interface AudienceForm {
  kind: StaffAudience['kind'];
  names: string;
  classNames: ClassName[];
  minLevel: string;
  maxLevel: string;
  activeDays: string;
  guildId: string;
  zoneId: string;
}

export function emptyAudienceForm(): AudienceForm {
  return { kind: 'players', names: '', classNames: [], minLevel: '', maxLevel: '', activeDays: '', guildId: '', zoneId: '' };
}

/** What to send to the server, which refuses anything incomplete. */
export function toAudience(form: AudienceForm): StaffAudience {
  if (form.kind === 'everyone') return { kind: 'everyone' };
  if (form.kind === 'players') return { kind: 'players', usernames: form.names.split(/[\s,]+/).filter(Boolean) };
  const filter: StaffAudienceFilter = { kind: 'filter' };
  if (form.classNames.length > 0) filter.classNames = [...form.classNames];
  if (form.minLevel) filter.minLevel = Number(form.minLevel);
  if (form.maxLevel) filter.maxLevel = Number(form.maxLevel);
  if (form.activeDays) filter.activeDays = Number(form.activeDays);
  if (form.guildId) filter.guildId = form.guildId;
  if (form.zoneId) filter.zoneId = form.zoneId;
  return filter;
}

const KIND_LABELS: Record<AudienceForm['kind'], string> = { players: 'Named players', filter: 'Players who match', everyone: 'Everyone' };

export function audienceFieldsHtml(form: AudienceForm, options: StaffToolOptions): string {
  const kinds = (Object.keys(KIND_LABELS) as AudienceForm['kind'][]).map(kind => `
    <label class="admin-checkbox"><input type="radio" name="audience-kind" value="${kind}"${form.kind === kind ? ' checked' : ''}> ${KIND_LABELS[kind]}</label>`).join('');
  return `<fieldset class="admin-form-fieldset">
    <legend>Who gets it</legend>
    <div class="admin-form-row">${kinds}</div>
    ${form.kind === 'players' ? namesHtml(form) : form.kind === 'filter' ? filtersHtml(form, options) : '<p class="admin-form-hint">Every player with a character who isn\'t suspended.</p>'}
  </fieldset>`;
}

function namesHtml(form: AudienceForm): string {
  return `<label class="admin-form-fullrow">Usernames, separated by spaces, commas or new lines
    <textarea data-audience="names" rows="2">${escapeHtml(form.names)}</textarea></label>`;
}

function filtersHtml(form: AudienceForm, { guilds, zones }: StaffToolOptions): string {
  const option = (id: string, label: string, chosen: string) => `<option value="${escapeHtml(id)}"${id === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const number = (key: 'minLevel' | 'maxLevel' | 'activeDays', label: string) =>
    `<label>${label}<input type="number" min="1" step="1" data-audience="${key}" value="${escapeHtml(form[key])}"></label>`;
  return `
    <p class="admin-form-hint">A player has to match everything you set here.</p>
    <div class="admin-form-row">${ALL_CLASS_NAMES.map(name => `
      <label class="admin-checkbox"><input type="checkbox" data-audience-class="${name}"${form.classNames.includes(name) ? ' checked' : ''}> ${name}</label>`).join('')}
    </div>
    <div class="admin-form-grid">
      ${number('minLevel', 'Lowest level')}
      ${number('maxLevel', 'Highest level')}
      ${number('activeDays', 'Active in the last (days)')}
      <label>Guild<select data-audience="guildId">${option('', 'Any', form.guildId)}${guilds.map(g => option(g.id, `${g.name} (${g.members})`, form.guildId)).join('')}</select></label>
      <label>Zone they are in now<select data-audience="zoneId">${option('', 'Any', form.zoneId)}${zones.map(z => option(z.id, z.name, form.zoneId)).join('')}</select></label>
    </div>`;
}

/** `onChange` runs after any edit; `onKind` also needs the fields drawn again. */
export function wireAudienceFields(root: HTMLElement, form: AudienceForm, onChange: () => void, onKind: () => void): void {
  root.querySelectorAll<HTMLInputElement>('[name="audience-kind"]').forEach(radio => radio.addEventListener('change', () => {
    form.kind = radio.value as AudienceForm['kind'];
    onKind();
  }));
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-audience]').forEach(field => field.addEventListener('input', () => {
    form[field.dataset.audience as 'names' | 'minLevel' | 'maxLevel' | 'activeDays' | 'guildId' | 'zoneId'] = field.value;
    onChange();
  }));
  root.querySelectorAll<HTMLInputElement>('[data-audience-class]').forEach(box => box.addEventListener('change', () => {
    const name = box.dataset.audienceClass as ClassName;
    form.classNames = box.checked ? [...form.classNames, name] : form.classNames.filter(other => other !== name);
    onChange();
  }));
}

export const FORM_CHANGED = 'You changed the form while the preview was loading. Preview it again.';

export function playerCount(count: number): string {
  return `${count.toLocaleString()} player${count === 1 ? '' : 's'}`;
}

/** Who a preview reaches, and who was named but won't get it. */
export function recipientsHtml(preview: AudiencePreview): string {
  const rest = preview.count - preview.sample.length;
  const names = preview.sample.map(escapeHtml).join(', ') + (rest > 0 ? ` and ${rest.toLocaleString()} more` : '');
  const missed = (names: readonly string[], why: string) => (names.length > 0 ? `<p class="admin-error">${why}: ${names.map(escapeHtml).join(', ')}</p>` : '');
  return `
    <p><strong>${playerCount(preview.count)}</strong>${preview.audienceLabel ? `: ${escapeHtml(preview.audienceLabel)}` : ''}</p>
    ${names ? `<p class="admin-muted">${names}</p>` : ''}
    ${missed(preview.unknownNames, 'No player has this name')}
    ${missed(preview.unreachableNames, 'Suspended or no character, so they get nothing')}`;
}
