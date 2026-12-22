import type { EncounterDefinition, EncounterTableEntry } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';

/** Renders an editable encounter table into `section`. Edits `entries` in place, then calls `onChange`. */
export function renderEncounterRows(
  section: HTMLElement,
  entries: () => EncounterTableEntry[],
  encounters: EncounterDefinition[],
  readOnly: boolean,
  onChange: () => void,
): void {
  const disabled = readOnly ? ' disabled' : '';
  const rows = entries().map((e, i) => {
    const options = encounters.map(enc =>
      `<option value="${escapeValue(enc.id)}" ${enc.id === e.encounterId ? 'selected' : ''}>${escapeHtml(enc.name)}</option>`
    ).join('');
    return `
      <div class="admin-form-row sidebar-enc-row" data-index="${i}">
        <select class="sidebar-enc-encounter"${disabled}>${options}</select>
        <label>W <input type="number" class="sidebar-enc-weight" value="${escapeValue(e.weight)}" min="1" step="1"${disabled}></label>
        ${readOnly ? '' : '<button class="admin-btn admin-btn-sm admin-btn-danger sidebar-enc-remove" type="button">×</button>'}
      </div>
    `;
  }).join('');
  const addBtn = readOnly ? '' : '<button class="admin-btn admin-btn-sm sidebar-enc-add" type="button">+ Encounter</button>';
  section.innerHTML = `${addBtn}<div>${rows}</div>`;

  const rerender = (): void => {
    renderEncounterRows(section, entries, encounters, readOnly, onChange);
    onChange();
  };
  section.querySelector('.sidebar-enc-add')?.addEventListener('click', () => {
    if (encounters.length === 0) return;
    entries().push({ encounterId: encounters[0].id, weight: 1 });
    rerender();
  });
  section.querySelectorAll<HTMLElement>('.sidebar-enc-row').forEach((row, index) => {
    row.querySelector('.sidebar-enc-remove')?.addEventListener('click', () => {
      entries().splice(index, 1);
      rerender();
    });
    row.querySelector('.sidebar-enc-encounter')?.addEventListener('change', e => {
      const entry = entries()[index];
      if (entry) { entry.encounterId = (e.target as HTMLSelectElement).value; onChange(); }
    });
    row.querySelector('.sidebar-enc-weight')?.addEventListener('input', e => {
      const entry = entries()[index];
      if (entry) { entry.weight = parseInt((e.target as HTMLInputElement).value) || 1; onChange(); }
    });
  });
}
