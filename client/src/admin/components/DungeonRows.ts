import { ALL_CLASS_NAMES } from '@idle-party-rpg/shared';
import type { ClassName, DungeonReward, EncounterDefinition, EncounterTableEntry, ItemDefinition } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';

export function encounterRowHtml(prefix: string, index: number, entry: EncounterTableEntry, encounters: EncounterDefinition[]): string {
  const options = `<option value="">—</option>` + encounters.map(e =>
    `<option value="${escapeValue(e.id)}" ${e.id === entry.encounterId ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
  ).join('');
  return `
    <div class="admin-form-row df-enc-row" data-prefix="${prefix}" data-row-index="${index}">
      <select class="df-enc-id" aria-label="Encounter">${options}</select>
      <label>Weight<input type="number" class="df-enc-weight" value="${escapeValue(entry.weight)}" min="1"></label>
      <button class="admin-btn admin-btn-sm admin-btn-danger df-enc-remove" type="button" aria-label="Remove encounter">×</button>
    </div>
  `;
}

export function rewardRowHtml(prefix: string, index: number, reward: DungeonReward, items: ItemDefinition[]): string {
  const options = `<option value="">—</option>` + items.map(i =>
    `<option value="${escapeValue(i.id)}" ${i.id === reward.itemId ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
  ).join('');
  const classChecks = ALL_CLASS_NAMES.map(cn => `
    <label class="admin-checkbox">
      <input type="checkbox" class="df-reward-class" value="${cn}" ${reward.classRestriction?.includes(cn) ? 'checked' : ''}>
      ${cn}
    </label>
  `).join('');
  return `
    <div class="admin-form-row df-reward-row" data-prefix="${prefix}" data-row-index="${index}">
      <select class="df-reward-item" aria-label="Reward item">${options}</select>
      <label>Chance<input type="number" class="df-reward-chance" value="${escapeValue(reward.chance)}" min="0" max="1" step="0.01"></label>
      <label>Min<input type="number" class="df-reward-min" value="${escapeValue(reward.minQty ?? 1)}" min="1"></label>
      <label>Max<input type="number" class="df-reward-max" value="${escapeValue(reward.maxQty ?? 1)}" min="1"></label>
      <button class="admin-btn admin-btn-sm admin-btn-danger df-reward-remove" type="button" aria-label="Remove reward">×</button>
      <div class="df-reward-classes"><span class="admin-form-hint">Classes (none = any):</span>${classChecks}</div>
    </div>
  `;
}

export function wireRowRemovers(root: HTMLElement): void {
  root.querySelectorAll<HTMLButtonElement>('.df-enc-remove').forEach(btn => {
    btn.onclick = () => btn.closest('.df-enc-row')?.remove();
  });
  root.querySelectorAll<HTMLButtonElement>('.df-reward-remove').forEach(btn => {
    btn.onclick = () => btn.closest('.df-reward-row')?.remove();
  });
}

/** Parse one reward row into a DungeonReward, or null if it has no item / invalid chance. */
export function parseRewardRow(row: HTMLElement): DungeonReward | null {
  const itemId = (row.querySelector('.df-reward-item') as HTMLSelectElement).value;
  const chance = parseFloat((row.querySelector('.df-reward-chance') as HTMLInputElement).value);
  if (!itemId || !Number.isFinite(chance)) return null;
  const minQty = parseInt((row.querySelector('.df-reward-min') as HTMLInputElement).value) || 1;
  const maxQty = parseInt((row.querySelector('.df-reward-max') as HTMLInputElement).value) || 1;
  const reward: DungeonReward = { itemId, chance, minQty, maxQty };
  const classRestriction: ClassName[] = [];
  row.querySelectorAll<HTMLInputElement>('.df-reward-class').forEach(cb => {
    if (cb.checked) classRestriction.push(cb.value as ClassName);
  });
  if (classRestriction.length) reward.classRestriction = classRestriction;
  return reward;
}
