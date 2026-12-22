import {
  MAX_ROOM_REWARD_GOLD, MAX_ROOM_REWARD_ITEMS, MAX_ROOM_REWARD_QUANTITY, ROOM_REWARD_TARGETS, cleanDefendable, defendableProblems,
} from '@idle-party-rpg/shared';
import type { DefendableRoom, ItemDefinition, RoomRewardItem, RoomRewardTarget } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';

type ItemName = Pick<ItemDefinition, 'id' | 'name'>;

export const REWARD_TARGET_LABELS: Record<RoomRewardTarget, string> = {
  bank: 'The guild\'s bank',
  defenders: 'The room\'s fighters, shared out',
};

export interface DefendableRoomOptions {
  defendable: DefendableRoom | undefined;
  items: readonly ItemName[];
  readOnly: boolean;
  /** Undefined when guilds don't fight over the room. Not called while the reward has problems. */
  onChange?: (defendable: DefendableRoom | undefined) => void;
}

/** "500 gold, 2x Iron Ore (50%)" */
export function rewardText({ gold, items = [] }: DefendableRoom, itemName: (id: string) => string): string {
  const parts = items.map(({ itemId, quantity, chance }) =>
    `${quantity}x ${itemName(itemId)}${chance === undefined ? '' : ` (${percentOf(chance)}%)`}`);
  return [...(gold ? [`${gold.toLocaleString()} gold`] : []), ...parts].join(', ');
}

/** The room editor's part for guild rooms: whether the room is one, and the owner's daily reward. */
export function mountDefendableRoom(host: HTMLElement, { defendable, items, readOnly, onChange }: DefendableRoomOptions): void {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  const disabled = readOnly ? ' disabled' : '';
  const box = document.createElement('div');
  box.className = 'defendable-room';
  host.replaceChildren(box);
  box.innerHTML = `
    <label class="admin-form-checkbox"><input type="checkbox" class="dr-on"${defendable ? ' checked' : ''}${disabled}> Guild room</label>
    <div class="admin-form-hint">Guilds fight over it once a day. The Guild War tab sets when and how.</div>
    <div class="dr-reward admin-form-fieldset">
      <label>Gold a day<input type="number" class="dr-gold" min="1" max="${MAX_ROOM_REWARD_GOLD}" step="1" value="${escapeValue(defendable?.gold)}"${disabled}></label>
      <div class="dr-items">${(defendable?.items ?? []).map(entry => rowHtml(entry, sorted, disabled)).join('')}</div>
      ${readOnly ? '' : '<button type="button" class="admin-btn admin-btn-sm dr-add">+ Add item</button>'}
      <label>Goes to<select class="dr-to"${disabled}>${ROOM_REWARD_TARGETS.map(to =>
        `<option value="${to}"${to === defendable?.to ? ' selected' : ''}>${escapeHtml(REWARD_TARGET_LABELS[to])}</option>`).join('')}</select></label>
      <div class="admin-form-hint dr-problems" role="status"></div>
    </div>`;
  const on = box.querySelector<HTMLInputElement>('.dr-on')!;
  const rows = box.querySelector<HTMLElement>('.dr-items')!;
  const problemsEl = box.querySelector<HTMLElement>('.dr-problems')!;
  const showReward = (): void => { box.querySelector<HTMLElement>('.dr-reward')!.hidden = !on.checked; };
  const changed = (): void => {
    showReward();
    if (!on.checked) { onChange?.(undefined); return; }
    const draft = readReward(box);
    const problems = defendableProblems(draft);
    problemsEl.textContent = problems.length > 0 ? `Not saved yet: ${problems.join(' ')}` : '';
    if (problems.length === 0) onChange?.(cleanDefendable(draft));
  };

  showReward();
  box.addEventListener('change', changed);
  box.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.dr-add')) {
      if (rows.children.length >= MAX_ROOM_REWARD_ITEMS) return;
      rows.insertAdjacentHTML('beforeend', rowHtml({ itemId: '', quantity: 1 }, sorted, disabled));
    } else if (target.closest('.dr-remove')) {
      target.closest('.dr-item')?.remove();
    } else return;
    changed();
  });
}

function percentOf(chance: number): number {
  return Number((chance * 100).toFixed(4));
}

function rowHtml({ itemId, quantity, chance }: RoomRewardItem, items: readonly ItemName[], disabled: string): string {
  const known = !itemId || items.some(item => item.id === itemId);
  const option = (id: string, label: string): string => `<option value="${escapeHtml(id)}"${id === itemId ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  return `
    <div class="dr-item admin-form-fieldset">
      <label>Item<select class="dr-item-id"${disabled}>${option('', 'Choose an item')}${known ? '' : option(itemId, `Missing: ${itemId}`)}${items.map(item => option(item.id, item.name)).join('')}</select></label>
      <div class="admin-form-grid">
        <label>Amount<input type="number" class="dr-quantity" min="1" max="${MAX_ROOM_REWARD_QUANTITY}" step="1" value="${escapeValue(quantity)}"${disabled}></label>
        <label>Chance %<input type="number" class="dr-chance" min="0" max="100" step="any" value="${chance === undefined ? '' : percentOf(chance)}" placeholder="100"${disabled}></label>
      </div>
      ${disabled ? '' : '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger dr-remove">Remove item</button>'}
    </div>`;
}

function readReward(box: HTMLElement): DefendableRoom {
  const field = (root: HTMLElement, selector: string): string => root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!.value.trim();
  const gold = field(box, '.dr-gold');
  const items = [...box.querySelectorAll<HTMLElement>('.dr-item')].map((row): RoomRewardItem => {
    const chance = field(row, '.dr-chance');
    return {
      itemId: field(row, '.dr-item-id'),
      quantity: Number(field(row, '.dr-quantity')),
      ...(chance && Number(chance) !== 100 ? { chance: Number(chance) / 100 } : {}),
    };
  });
  return { ...(gold ? { gold: Number(gold) } : {}), ...(items.length > 0 ? { items } : {}), to: field(box, '.dr-to') as RoomRewardTarget };
}
