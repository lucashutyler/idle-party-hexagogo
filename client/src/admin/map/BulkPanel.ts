import type { ContentData } from '../types';
import { escapeHtml, escapeValue } from '../api';
import { renderEncounterRows } from './EncounterRows';
import type { BrushPlan, RoomBrush } from './mapFill';

interface BulkPanelOptions {
  content: ContentData | null;
  brush: RoomBrush;
  /** Rooms marked, not counting empty spots. */
  markedRooms: number;
  markedTotal: number;
  addEmpty: boolean;
  plan: () => BrushPlan;
  onAddEmpty: (on: boolean) => void;
  onApply: () => void;
  onDelete: () => void;
  onClear: () => void;
}

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

export function applyLabel(plan: BrushPlan): string {
  const parts: string[] = [];
  if (plan.changed > 0) parts.push(`Change ${plural(plan.changed, 'room')}`);
  if (plan.added > 0) parts.push(`${parts.length > 0 ? 'add' : 'Add'} ${plural(plan.added, 'room')}`);
  return parts.join(', ') || 'Nothing to change';
}

/** The sidebar for painting: what to write, how many rooms it touches, and Apply. */
export function renderBulkPanel(sidebar: HTMLElement, opts: BulkPanelOptions): void {
  const { content, brush } = opts;
  const option = (id: string, label: string, current: string | null): string =>
    `<option value="${escapeValue(id)}"${id === current ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const keep = '<option value="">Leave as is</option>';
  const types = Object.values(content?.tileTypes ?? {}).filter(t => t.id !== 'void')
    .map(t => option(t.id, `${t.traversable ? '' : '(X) '}${t.name}`, brush.type)).join('');
  const zones = Object.values(content?.zones ?? {}).map(z => option(z.id, z.displayName, brush.zone)).join('');

  sidebar.innerHTML = `
    <div class="admin-map-sidebar-header">
      <span>Paint Rooms</span>
      <span class="admin-pill">${plural(opts.markedRooms, 'room')} marked</span>
    </div>
    <div class="admin-map-sidebar-fields">
      <div class="admin-form-hint">Mark rooms on the map, choose what to change, then apply. Names, shops, NPCs and everything else you leave as is are kept.</div>
      <label>Type<select id="brush-type">${keep}${types}</select></label>
      <label>Zone<select id="brush-zone">${keep}${zones}</select></label>
      <label>Encounters<select id="brush-encounters">
        ${option('keep', 'Leave as is', brush.encounters)}
        ${option('zone', "Use the zone's encounters", brush.encounters)}
        ${option('own', 'Set custom encounters', brush.encounters)}
      </select></label>
      <div id="brush-encounter-rows" style="${brush.encounters === 'own' ? '' : 'display:none'}"></div>
      <label class="admin-form-checkbox">
        <input type="checkbox" id="brush-add-empty"${opts.addEmpty ? ' checked' : ''}>
        Also mark empty spots, to add rooms there
      </label>
      <button class="admin-btn admin-btn-primary" id="brush-apply" type="button"></button>
      <div id="brush-problem" class="admin-map-sidebar-error"></div>
      <div class="admin-map-bulk-actions">
        <button class="admin-btn" id="brush-clear" type="button"${opts.markedTotal > 0 ? '' : ' disabled'}>Clear marks</button>
        <button class="admin-btn admin-btn-danger" id="brush-delete" type="button"${opts.markedRooms > 0 ? '' : ' disabled'}>Delete ${plural(opts.markedRooms, 'room')}</button>
      </div>
    </div>
  `;

  const find = <T extends HTMLElement>(id: string): T => sidebar.querySelector<T>(`#${id}`)!;
  const refreshApply = (): void => {
    const plan = opts.plan();
    const apply = find<HTMLButtonElement>('brush-apply');
    apply.textContent = applyLabel(plan);
    apply.disabled = !!plan.problem || plan.changed + plan.added === 0;
    find('brush-problem').textContent = plan.problem ?? '';
  };

  const typeSelect = find<HTMLSelectElement>('brush-type');
  typeSelect.addEventListener('change', () => { brush.type = typeSelect.value || null; refreshApply(); });
  const zoneSelect = find<HTMLSelectElement>('brush-zone');
  zoneSelect.addEventListener('change', () => { brush.zone = zoneSelect.value || null; refreshApply(); });

  const rows = find('brush-encounter-rows');
  renderEncounterRows(rows, () => brush.encounterTable, Object.values(content?.encounters ?? {}), false, refreshApply);
  const encounterSelect = find<HTMLSelectElement>('brush-encounters');
  encounterSelect.addEventListener('change', () => {
    brush.encounters = encounterSelect.value as RoomBrush['encounters'];
    rows.style.display = brush.encounters === 'own' ? '' : 'none';
    refreshApply();
  });

  const addEmpty = find<HTMLInputElement>('brush-add-empty');
  addEmpty.addEventListener('change', () => opts.onAddEmpty(addEmpty.checked));
  find('brush-apply').addEventListener('click', opts.onApply);
  find('brush-clear').addEventListener('click', opts.onClear);
  find('brush-delete').addEventListener('click', opts.onDelete);
  refreshApply();
}
