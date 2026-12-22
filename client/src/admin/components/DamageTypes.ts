import { DAMAGE_TYPES, isDamageType, isElement, resistanceMatrix, resistanceText } from '@idle-party-rpg/shared';
import type { DamageType, MonsterDefinition, Resistance, ResistanceCell } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';

function typeLabel(type: DamageType): string {
  return type[0].toUpperCase() + type.slice(1);
}

/** `<option>`s for every damage type. A stored type the game doesn't know stays selected. */
export function damageTypeOptions(selected: string | undefined, blankLabel?: string): string {
  const blank = blankLabel === undefined ? '' : `<option value="" ${selected ? '' : 'selected'}>${escapeHtml(blankLabel)}</option>`;
  const unknown = selected && !isDamageType(selected)
    ? `<option value="${escapeHtml(selected)}" selected>Unknown: ${escapeHtml(selected)}</option>` : '';
  return blank + unknown + DAMAGE_TYPES.map(type =>
    `<option value="${type}" ${type === selected ? 'selected' : ''}>${typeLabel(type)}</option>`).join('');
}

export function damageTypePill(type: string): string {
  return `<span class="admin-pill admin-pill-${escapeHtml(type)}">${escapeHtml(type)}</span>`;
}

function cellText({ percent, flat }: Pick<ResistanceCell, 'percent' | 'flat'>): string {
  return [resistanceText(percent), flat > 0 ? `flat ${flat}` : ''].filter(Boolean).join(', ') || 'normal';
}

/** A row per damage type: how the monster stands to it, and the numbers behind that. */
export function resistanceGridHtml(resistances: readonly Resistance[]): string {
  return DAMAGE_TYPES.map((type) => {
    const entry = resistances.find(r => r.damageType === type);
    const follows = isElement(type) && !entry;
    const same = isElement(type)
      ? `<label class="mf-res-same-label"><input type="checkbox" class="mf-res-same" ${follows ? 'checked' : ''}>Same as magical</label>` : '';
    const off = follows ? 'disabled' : '';
    return `
      <div class="monster-resistance-row admin-form-row" data-type="${type}" role="group" aria-label="${typeLabel(type)}">
        <span class="mf-res-name">${damageTypePill(type)}</span>
        <label>Flat<input type="number" class="mf-res-flat" value="${escapeValue(entry?.flatReduction ?? 0)}" min="0" step="any" ${off}></label>
        <label>%<input type="number" class="mf-res-percent" value="${escapeValue(entry?.percentReduction ?? 0)}" min="-100" max="100" step="any" ${off}></label>
        ${same}
        <span class="admin-form-hint mf-res-text"></span>
      </div>`;
  }).join('');
}

/** What the grid says now. An element's own row counts even at 0, since it replaces the magical one. */
export function readResistanceGrid(root: ParentNode): Resistance[] {
  return [...root.querySelectorAll<HTMLElement>('.monster-resistance-row')].flatMap((row) => {
    const number = (selector: string): number => parseFloat(row.querySelector<HTMLInputElement>(selector)!.value) || 0;
    const damageType = row.dataset.type as DamageType;
    const same = row.querySelector<HTMLInputElement>('.mf-res-same');
    if (same?.checked) return [];
    const entry = { damageType, flatReduction: number('.mf-res-flat'), percentReduction: number('.mf-res-percent') };
    return same || entry.flatReduction || entry.percentReduction ? [entry] : [];
  });
}

export function wireResistanceGrid(list: HTMLElement): void {
  const sync = (): void => {
    const [{ cells }] = resistanceMatrix([{ id: '', resistances: readResistanceGrid(list) }]);
    for (const row of list.querySelectorAll<HTMLElement>('.monster-resistance-row')) {
      const follows = !!row.querySelector<HTMLInputElement>('.mf-res-same')?.checked;
      for (const input of row.querySelectorAll<HTMLInputElement>('input[type="number"]')) input.disabled = follows;
      row.querySelector('.mf-res-text')!.textContent = cellText(cells.find(cell => cell.type === row.dataset.type)!);
    }
  };
  list.addEventListener('input', sync);
  list.addEventListener('change', sync);
  sync();
}

/** Monsters down, damage types across. */
export function resistanceTableHtml(monsters: readonly MonsterDefinition[]): string {
  const names = new Map(monsters.map(monster => [monster.id, monster.name]));
  const rows = resistanceMatrix(monsters).map(({ monsterId, cells }) => `
    <tr>
      <th scope="row">${escapeHtml(names.get(monsterId) ?? monsterId)}</th>
      ${cells.map(cell => `<td${cell.percent < 0 ? ' class="monster-weak"' : ''}>${cellText(cell) === 'normal' && !cell.fromMagical
    ? '<span class="admin-muted">normal</span>'
    : `${escapeHtml(cellText(cell))}${cell.fromMagical ? ' <span class="admin-muted">(as magical)</span>' : ''}`}</td>`).join('')}
    </tr>`).join('');
  return `
    <div class="admin-table-wrap" tabindex="0" role="region" aria-label="Weaknesses"><table class="admin-table">
      <thead><tr><th scope="col">Monster</th>${DAMAGE_TYPES.map(type => `<th scope="col">${typeLabel(type)}</th>`).join('')}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${DAMAGE_TYPES.length + 1}">No monsters here.</td></tr>`}</tbody>
    </table></div>`;
}
