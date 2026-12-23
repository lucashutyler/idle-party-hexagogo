import {
  ALL_CLASS_NAMES, DEFAULT_HARVEST_VERB, MAX_HARVEST_ICON, MAX_HARVEST_LOOT, MAX_HARVEST_NAME, MAX_HARVEST_VERB, MAX_HARVEST_WAIT_MINUTES,
  MAX_STACK, MIN_HARVEST_WAIT_MINUTES, harvestProblems,
} from '@idle-party-rpg/shared';
import type { ClassName, DungeonReward, HarvestNode, ItemDefinition } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

export type NamedItem = Pick<ItemDefinition, 'id' | 'name'>;

export interface HarvestNodeResult {
  /** Undefined when there is none, or when it can't be saved yet. */
  harvest: HarvestNode | undefined;
  problems: string[];
}

export interface HarvestNodeOptions {
  harvest: HarvestNode | undefined;
  items: readonly NamedItem[];
  readOnly: boolean;
  onChange?: (result: HarvestNodeResult) => void;
}

export interface HarvestNodeEditor {
  read(): HarvestNodeResult;
}

/** One harvest node of a tile type or a room, shared by both forms. */
export function mountHarvestNode(host: HTMLElement, { harvest, items, readOnly, onChange }: HarvestNodeOptions): HarvestNodeEditor {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  const disabled = readOnly ? ' disabled' : '';
  const box = document.createElement('div');
  host.replaceChildren(box);
  box.innerHTML = `
    <div class="admin-form-grid">
      <label>Name (players see it)<input type="text" class="hn-name" maxlength="${MAX_HARVEST_NAME}" value="${escapeHtml(harvest?.name ?? '')}" placeholder="Iron vein"${disabled}></label>
      <label>Icon (emoji)<input type="text" class="hn-icon" maxlength="${MAX_HARVEST_ICON}" value="${escapeHtml(harvest?.icon ?? '')}"${disabled}></label>
      <label>Button word<input type="text" class="hn-verb" maxlength="${MAX_HARVEST_VERB}" value="${escapeHtml(harvest?.verb ?? '')}" placeholder="${DEFAULT_HARVEST_VERB}"${disabled}></label>
      <label>Wait (minutes)<input type="number" class="hn-wait" min="${MIN_HARVEST_WAIT_MINUTES}" max="${MAX_HARVEST_WAIT_MINUTES}" step="1" value="${harvest?.waitMinutes ?? 60}"${disabled}></label>
      <label>Min level<input type="number" class="hn-level" min="1" step="1" value="${harvest?.minLevel ?? ''}" placeholder="(none)"${disabled}></label>
    </div>
    <div class="admin-form-label-text">What it gives</div>
    <div class="hn-loot">${(harvest?.loot ?? []).map(entry => lootRowHtml(entry, sorted, disabled)).join('')}</div>
    ${readOnly ? '' : '<button type="button" class="admin-btn admin-btn-sm hn-add">+ Add item</button>'}
    <div class="admin-form-hint room-effect-problems hn-problems" role="status"></div>
    <div class="admin-form-hint">Each item is rolled by itself, once per harvest. Give one a chance of 1, so nobody waits for nothing. Players never see the items or their odds. Not used in dungeons.</div>`;
  const loot = box.querySelector<HTMLElement>('.hn-loot')!;
  const problemsEl = box.querySelector<HTMLElement>('.hn-problems')!;

  const read = (): HarvestNodeResult => {
    const draft = readNode(box, [...loot.querySelectorAll<HTMLElement>('.hn-loot-row')]);
    const problems = harvestProblems(draft);
    return { harvest: problems.length > 0 ? undefined : draft, problems };
  };
  const showProblems = ({ problems }: HarvestNodeResult): void => {
    problemsEl.textContent = problems.length > 0 ? `Can't be saved yet: ${problems.join(' ')}` : '';
  };
  const changed = (): void => {
    const result = read();
    showProblems(result);
    onChange?.(result);
  };

  box.addEventListener('change', changed);
  box.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.hn-add')) {
      if (loot.children.length >= MAX_HARVEST_LOOT) return;
      loot.insertAdjacentHTML('beforeend', lootRowHtml({ itemId: '', chance: 1 }, sorted, disabled));
    } else if (target.closest('.hn-remove')) {
      target.closest('.hn-loot-row')?.remove();
    } else return;
    changed();
  });
  if (!harvest) showProblems(read());
  return { read };
}

export function lootRowHtml({ itemId, chance, minQty = 1, maxQty = minQty, classRestriction }: DungeonReward, items: readonly NamedItem[], disabled: string): string {
  const missing = itemId && !items.some(({ id }) => id === itemId) ? [{ id: itemId, name: `(missing) ${itemId}` }] : [];
  const options = [...missing, ...items].map(({ id, name }) =>
    `<option value="${escapeHtml(id)}"${id === itemId ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
  const classes = ALL_CLASS_NAMES.map(name =>
    `<label class="admin-checkbox"><input type="checkbox" class="hn-class" value="${name}"${classRestriction?.includes(name) ? ' checked' : ''}${disabled}> ${name}</label>`).join('');
  return `
    <div class="admin-form-row hn-loot-row">
      <select class="hn-item" aria-label="Item"${disabled}><option value="">(pick an item)</option>${options}</select>
      <label>Chance<input type="number" class="hn-chance" min="0" max="1" step="any" value="${chance}"${disabled}></label>
      <label>Min<input type="number" class="hn-min" min="1" max="${MAX_STACK}" step="1" value="${minQty}"${disabled}></label>
      <label>Max<input type="number" class="hn-max" min="1" max="${MAX_STACK}" step="1" value="${maxQty}"${disabled}></label>
      ${disabled ? '' : '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger hn-remove" aria-label="Remove item">×</button>'}
      <div class="df-reward-classes"><span class="admin-form-hint">Classes (none = any):</span>${classes}</div>
    </div>`;
}

function readNode(box: HTMLElement, rows: readonly HTMLElement[]): HarvestNode {
  const value = (selector: string): string => box.querySelector<HTMLInputElement>(selector)!.value.trim();
  return {
    name: value('.hn-name'),
    ...(value('.hn-icon') ? { icon: value('.hn-icon') } : {}),
    ...(value('.hn-verb') ? { verb: value('.hn-verb') } : {}),
    waitMinutes: Number(value('.hn-wait')),
    ...(value('.hn-level') ? { minLevel: Number(value('.hn-level')) } : {}),
    loot: rows.map(readLoot),
  };
}

export function readLoot(row: HTMLElement): DungeonReward {
  const value = (selector: string): string => row.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!.value;
  const classRestriction = [...row.querySelectorAll<HTMLInputElement>('.hn-class')].filter(box => box.checked).map(box => box.value as ClassName);
  return {
    itemId: value('.hn-item'), chance: Number(value('.hn-chance')), minQty: Number(value('.hn-min')), maxQty: Number(value('.hn-max')),
    ...(classRestriction.length > 0 ? { classRestriction } : {}),
  };
}
