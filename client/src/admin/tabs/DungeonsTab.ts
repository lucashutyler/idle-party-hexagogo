import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type {
  DungeonDefinition,
  DungeonFloor,
  DungeonReward,
  DungeonEntryRequirements,
  EncounterTableEntry,
  ItemDefinition,
  EncounterDefinition,
  ClassName,
  DungeonRecordMetric,
} from '@idle-party-rpg/shared';
import { ALL_CLASS_NAMES, DUNGEON_RECORD_LABELS, DUNGEON_RECORD_METRICS, MAX_GRID_SIDE, dungeonRecordMetrics } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue, putAdmin, deleteAdmin } from '../api';
import { openModal, type ModalHandle } from '../components/Modal';

const ENTRY_REQUIREMENT_KEYS: readonly (keyof DungeonEntryRequirements)[] = [
  'minLevel', 'maxLevel', 'requiredItemId', 'consumeRequiredItem', 'requiredClasses', 'minPartySize', 'maxPartySize',
  'minDistinctClasses', 'maxDistinctClasses',
];

function parseFloorFactor(input: HTMLInputElement): number | undefined {
  const value = parseFloat(input.value);
  return Number.isFinite(value) ? value : undefined;
}

export class DungeonsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const dungeons = Object.values(content.dungeons ?? {});
    const readOnly = ctx.isReadOnly();

    const rows = dungeons.map(d => {
      const reqs = this.summarizeEntry(d.entryRequirements);
      const actions = readOnly
        ? `<td class="admin-actions-cell"><button class="admin-btn admin-btn-sm dungeon-view-btn" data-id="${escapeValue(d.id)}">View</button></td>`
        : `<td class="admin-actions-cell">
            <button class="admin-btn admin-btn-sm dungeon-edit-btn" data-id="${escapeValue(d.id)}">Edit</button>
            <button class="admin-btn admin-btn-sm admin-btn-danger dungeon-delete-btn" data-id="${escapeValue(d.id)}">Del</button>
          </td>`;
      return `<tr>
        <td>${escapeHtml(d.name)}</td>
        <td>${d.floors.length}</td>
        <td>${escapeHtml(reqs)}</td>
        ${actions}
      </tr>`;
    }).join('');

    const addBtn = readOnly ? '' : '<button class="admin-btn" id="dungeon-add-btn">+ Add Dungeon</button>';
    const actionsHeader = '<th>Actions</th>';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Dungeons <span class="admin-count-badge">${dungeons.length}</span></h2>
          ${addBtn}
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Floors</th><th>Entry</th>${actionsHeader}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#dungeon-add-btn')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.dungeon-edit-btn, .dungeon-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dungeon = (ctx.getDisplayContent()?.dungeons ?? {})[btn.dataset.id!];
        if (dungeon) this.openForm(dungeon, ctx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.dungeon-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deleteDungeon(ctx, btn.dataset.id!));
    });
  }

  private summarizeEntry(reqs?: DungeonEntryRequirements): string {
    if (!reqs) return '—';
    const parts: string[] = [];
    if (reqs.minLevel != null) parts.push(`Lv≥${reqs.minLevel}`);
    if (reqs.maxLevel != null) parts.push(`Lv≤${reqs.maxLevel}`);
    if (reqs.requiredItemId) parts.push(`item:${reqs.requiredItemId}${reqs.consumeRequiredItem ? ' (consume)' : ''}`);
    if (reqs.requiredClasses?.length) parts.push(`class:${reqs.requiredClasses.join('/')}`);
    if (reqs.minPartySize != null) parts.push(`party≥${reqs.minPartySize}`);
    if (reqs.maxPartySize != null) parts.push(`party≤${reqs.maxPartySize}`);
    if (reqs.minDistinctClasses != null) parts.push(`classes≥${reqs.minDistinctClasses}`);
    if (reqs.maxDistinctClasses != null) parts.push(`classes≤${reqs.maxDistinctClasses}`);
    return parts.length ? parts.join(', ') : '—';
  }

  openEntry(id: string, ctx: AdminContext): void {
    const entry = ctx.getDisplayContent()?.dungeons?.[id];
    if (entry) this.openForm(entry, ctx);
  }

  private openForm(dungeon: DungeonDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const isNew = !dungeon;
    const readOnly = ctx.isReadOnly();
    const d: DungeonDefinition = dungeon ?? {
      id: '',
      name: '',
      description: '',
      floors: [],
      entryRequirements: {},
      firstClearRewards: [],
    };

    const items = Object.values(content.items)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const encounters = Object.values(content.encounters)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const reqs = d.entryRequirements ?? {};
    const classCheckboxes = ALL_CLASS_NAMES.map(cn => `
      <label class="admin-checkbox">
        <input type="checkbox" class="df-req-class" value="${cn}" ${reqs.requiredClasses?.includes(cn) ? 'checked' : ''}>
        ${cn}
      </label>
    `).join('');

    const kept = dungeonRecordMetrics(d);
    const recordCheckboxes = DUNGEON_RECORD_METRICS.map(metric => `
      <label class="admin-checkbox">
        <input type="checkbox" class="df-record" value="${metric}" ${kept.includes(metric) ? 'checked' : ''}>
        ${DUNGEON_RECORD_LABELS[metric]}
      </label>
    `).join('');

    const itemOptions = `<option value="">— none —</option>` + items.map(i =>
      `<option value="${escapeValue(i.id)}" ${i.id === reqs.requiredItemId ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
    ).join('');

    const floorRows = d.floors.map((f, i) => this.floorRowHtml(i, f, encounters, items, i)).join('');
    const firstClearRows = (d.firstClearRewards ?? []).map((r, i) => this.rewardRowHtml('df-first-clear', i, r, items)).join('');

    const formHtml = `
      <input type="hidden" id="df-id" value="${escapeHtml(d.id)}">
      <div class="admin-form-grid">
        <label>Name<input type="text" id="df-name" value="${escapeHtml(d.name)}"></label>
      </div>
      <label>Description<textarea id="df-description" rows="2">${escapeHtml(d.description ?? '')}</textarea></label>

      <fieldset class="admin-form-fieldset">
        <legend>Floors ${readOnly ? '' : '<button class="admin-btn admin-btn-sm" id="df-add-floor" type="button">+ Floor</button>'}</legend>
        <div id="df-floor-list">${floorRows}</div>
      </fieldset>

      <fieldset class="admin-form-fieldset">
        <legend>Entry Requirements</legend>
        <div class="admin-form-grid">
          <label>Min Level<input type="number" id="df-req-min-level" value="${escapeValue(reqs.minLevel)}" min="1"></label>
          <label>Max Level<input type="number" id="df-req-max-level" value="${escapeValue(reqs.maxLevel)}" min="1"></label>
          <label>Min Party Size<input type="number" id="df-req-min-party" value="${escapeValue(reqs.minPartySize)}" min="1"></label>
          <label>Max Party Size<input type="number" id="df-req-max-party" value="${escapeValue(reqs.maxPartySize)}" min="1"></label>
          <label title="Fewest different classes among the players entering; 5 = one of each">Min Distinct Classes<input type="number" id="df-req-min-classes" value="${escapeValue(reqs.minDistinctClasses)}" min="1" max="5"></label>
          <label title="Most different classes among the players entering; 1 = everyone the same class">Max Distinct Classes<input type="number" id="df-req-max-classes" value="${escapeValue(reqs.maxDistinctClasses)}" min="1" max="5"></label>
        </div>
        <div class="admin-form-grid">
          <label>Required Item
            <select id="df-req-item">${itemOptions}</select>
          </label>
          <label class="admin-checkbox">
            <input type="checkbox" id="df-req-consume" ${reqs.consumeRequiredItem ? 'checked' : ''}>
            Consume on entry
          </label>
        </div>
        <fieldset class="admin-form-fieldset">
          <legend>Allowed Classes (none checked = any)</legend>
          <div class="admin-checklist">${classCheckboxes}</div>
        </fieldset>
      </fieldset>

      <fieldset class="admin-form-fieldset">
        <legend>Records</legend>
        <div class="admin-form-hint">Kept for full clears and shown to every player who has found the dungeon. An unticked record is hidden and nothing new is added to it.</div>
        <div class="admin-checklist">${recordCheckboxes}</div>
      </fieldset>

      <fieldset class="admin-form-fieldset">
        <legend>First-Clear Rewards ${readOnly ? '' : '<button class="admin-btn admin-btn-sm" id="df-add-first-clear" type="button">+ Reward</button>'}</legend>
        <div class="admin-form-hint">Granted once per player on the first ever clear. XP and Gold are flat bonuses; item rewards roll by chance.</div>
        <div class="admin-form-grid">
          <label>Bonus XP<input type="number" id="df-first-clear-xp" value="${escapeValue(d.firstClearXp)}" min="0"></label>
          <label>Bonus Gold<input type="number" id="df-first-clear-gold" value="${escapeValue(d.firstClearGold)}" min="0"></label>
        </div>
        <div id="df-first-clear-list">${firstClearRows}</div>
      </fieldset>
    `;

    const actionsHtml = readOnly
      ? `<div class="admin-modal-actions admin-modal-actions-readonly">
          <span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>
          <button class="admin-btn admin-btn-secondary" id="df-cancel" type="button">Close</button>
        </div>`
      : `<div class="admin-modal-actions">
          <button class="admin-btn" id="df-save" type="button">${isNew ? 'Add' : 'Save'}</button>
          <button class="admin-btn admin-btn-secondary" id="df-cancel" type="button">Cancel</button>
        </div>`;

    // <fieldset disabled> cascades the disabled state to every nested input/select/textarea/button.
    const bodyHtml = readOnly
      ? `<fieldset class="admin-form-readonly-wrap" disabled>${formHtml}</fieldset>${actionsHtml}`
      : `${formHtml}${actionsHtml}`;

    const titlePrefix = isNew ? 'Add' : (readOnly ? 'View' : 'Edit');
    const modal = openModal({
      title: isNew ? 'Add Dungeon' : `${titlePrefix}: ${d.name}`,
      bodyHtml,
      width: '880px',
    });
    const root = modal.body;

    this.wireFloorControls(root, encounters, items);
    this.wireRewardControls(root, 'df-first-clear', items);
    root.querySelector('#df-floor-list')?.addEventListener('input', (e) => {
      const floorEl = (e.target as HTMLElement).closest<HTMLElement>('.df-floor-cols, .df-floor-rows')?.closest<HTMLElement>('.df-floor');
      if (!floorEl) return;
      const side = (name: string): number => parseInt(floorEl.querySelector<HTMLInputElement>(name)!.value);
      floorEl.querySelector('.df-floor-grid-slot')!.innerHTML = this.floorGridHtml(Number(floorEl.dataset.floorIndex), side('.df-floor-cols'), side('.df-floor-rows'));
    });

    root.querySelector('#df-add-floor')?.addEventListener('click', () => {
      const list = root.querySelector('#df-floor-list');
      if (!list) return;
      const index = this.nextFloorIndex(root);
      const blank: DungeonFloor = {
        floorNumber: list.children.length + 1,
        gridShape: { cols: 3, rows: 3 },
        encounterTable: [],
        rewards: [],
      };
      list.insertAdjacentHTML('beforeend', this.floorRowHtml(index, blank, encounters, items));
      this.wireFloorControls(root, encounters, items);
    });

    root.querySelector('#df-cancel')?.addEventListener('click', modal.close);
    root.querySelector('#df-save')?.addEventListener('click', () => this.saveForm(root, ctx, modal, dungeon));
  }

  private nextFloorIndex(root: HTMLElement): number {
    let max = -1;
    root.querySelectorAll<HTMLElement>('.df-floor').forEach(el => {
      max = Math.max(max, Number(el.dataset.floorIndex) || 0);
    });
    return max + 1;
  }

  private floorRowHtml(
    index: number,
    floor: DungeonFloor,
    encounters: EncounterDefinition[],
    items: ItemDefinition[],
    originalIndex?: number,
  ): string {
    const rewardRows = (floor.rewards ?? []).map((r, i) => this.rewardRowHtml(`df-floor-${index}-reward`, i, r, items)).join('');
    const encounterRows = (floor.encounterTable ?? []).map((e, i) => this.encounterRowHtml(`df-floor-${index}-enc`, i, e, encounters)).join('');
    return `
      <fieldset class="admin-form-fieldset df-floor" data-floor-index="${index}"${originalIndex !== undefined ? ` data-orig-floor="${originalIndex}"` : ''}>
        <legend>
          Floor ${index + 1}
          <button class="admin-btn admin-btn-sm admin-btn-danger df-floor-remove" type="button" data-floor-index="${index}">×</button>
        </legend>
        <div class="admin-form-grid">
          <label>Floor Number<input type="number" class="df-floor-number" value="${escapeValue(floor.floorNumber)}" min="1"></label>
          <label>Grid Cols<input type="number" class="df-floor-cols" value="${escapeValue(floor.gridShape.cols)}" min="1" max="${MAX_GRID_SIDE}"></label>
          <label>Grid Rows<input type="number" class="df-floor-rows" value="${escapeValue(floor.gridShape.rows)}" min="1" max="${MAX_GRID_SIDE}"></label>
          <label class="admin-checkbox">
            <input type="checkbox" class="df-floor-boss" ${floor.isBoss ? 'checked' : ''}>
            Boss floor
          </label>
          <label title="0 to 1: what this floor's monsters pay in XP. Blank pays in full. First-clear rewards are untouched.">XP factor<input type="number" class="df-floor-xp-factor" value="${escapeValue(floor.xpFactor)}" min="0" max="1" step="any"></label>
          <label title="0 to 1: what this floor's monsters pay in coin. Blank pays in full. First-clear rewards are untouched.">Coin factor<input type="number" class="df-floor-coin-factor" value="${escapeValue(floor.coinFactor)}" min="0" max="1" step="any"></label>
        </div>
        <div class="df-floor-grid-wrap">
          <div class="admin-form-hint">Where random encounters put their monsters on this floor: the left column is nearest the party, and a grid with fewer cells than monsters fields fewer. Placed encounters bring their own grid. The party's is always 3x3.</div>
          <div class="df-floor-grid-slot">${this.floorGridHtml(index, floor.gridShape.cols, floor.gridShape.rows)}</div>
        </div>
        <fieldset class="admin-form-fieldset">
          <legend>Encounter Table <button class="admin-btn admin-btn-sm df-floor-add-enc" type="button" data-floor-index="${index}">+ Encounter</button></legend>
          <div class="df-floor-enc-list" data-floor-index="${index}">${encounterRows}</div>
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Floor Rewards <button class="admin-btn admin-btn-sm df-floor-add-reward" type="button" data-floor-index="${index}">+ Reward</button></legend>
          <div class="df-floor-reward-list" data-floor-index="${index}">${rewardRows}</div>
        </fieldset>
      </fieldset>
    `;
  }

  private floorGridHtml(floorIndex: number, cols: number, rows: number): string {
    const safeCols = Math.max(1, Math.min(MAX_GRID_SIDE, cols || 1));
    const safeRows = Math.max(1, Math.min(MAX_GRID_SIDE, rows || 1));
    const cells: string[] = [];
    for (let r = 0; r < safeRows; r++) {
      for (let c = 0; c < safeCols; c++) {
        cells.push(`<div class="df-floor-grid-cell" data-col="${c}" data-row="${r}"></div>`);
      }
    }
    return `
      <div class="df-floor-grid-preview" data-floor-index="${floorIndex}"
           style="grid-template-columns: repeat(${safeCols}, var(--df-cell-size, 36px));">
        ${cells.join('')}
      </div>
    `;
  }

  private encounterRowHtml(prefix: string, index: number, entry: EncounterTableEntry, encounters: EncounterDefinition[]): string {
    const options = `<option value="">—</option>` + encounters.map(e =>
      `<option value="${escapeValue(e.id)}" ${e.id === entry.encounterId ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
    ).join('');
    return `
      <div class="admin-form-row df-enc-row" data-prefix="${prefix}" data-row-index="${index}">
        <select class="df-enc-id">${options}</select>
        <label>Weight<input type="number" class="df-enc-weight" value="${escapeValue(entry.weight)}" min="1"></label>
        <button class="admin-btn admin-btn-sm admin-btn-danger df-enc-remove" type="button">×</button>
      </div>
    `;
  }

  private rewardRowHtml(prefix: string, index: number, reward: DungeonReward, items: ItemDefinition[]): string {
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
        <select class="df-reward-item">${options}</select>
        <label>Chance<input type="number" class="df-reward-chance" value="${escapeValue(reward.chance)}" min="0" max="1" step="0.01"></label>
        <label>Min<input type="number" class="df-reward-min" value="${escapeValue(reward.minQty ?? 1)}" min="1"></label>
        <label>Max<input type="number" class="df-reward-max" value="${escapeValue(reward.maxQty ?? 1)}" min="1"></label>
        <button class="admin-btn admin-btn-sm admin-btn-danger df-reward-remove" type="button">×</button>
        <div class="df-reward-classes"><span class="admin-form-hint">Classes (none = any):</span>${classChecks}</div>
      </div>
    `;
  }

  private wireFloorControls(root: HTMLElement, encounters: EncounterDefinition[], items: ItemDefinition[]): void {
    root.querySelectorAll<HTMLButtonElement>('.df-floor-remove').forEach(btn => {
      btn.onclick = () => btn.closest('.df-floor')?.remove();
    });
    root.querySelectorAll<HTMLElement>('.df-floor').forEach(floorEl => {
      const floorIndex = floorEl.getAttribute('data-floor-index') ?? '0';
      const colsInput = floorEl.querySelector<HTMLInputElement>('.df-floor-cols');
      const rowsInput = floorEl.querySelector<HTMLInputElement>('.df-floor-rows');
      const refreshGrid = () => {
        const wrap = floorEl.querySelector<HTMLElement>('.df-floor-grid-wrap');
        if (!wrap) return;
        const cols = parseInt(colsInput?.value ?? '3') || 3;
        const rows = parseInt(rowsInput?.value ?? '3') || 3;
        const hint = wrap.querySelector('.admin-form-hint');
        if (hint) hint.textContent = `Floor layout (${cols}×${rows}). Cells are placeholders — content tools coming soon.`;
        const oldGrid = wrap.querySelector('.df-floor-grid-preview');
        if (oldGrid) oldGrid.outerHTML = this.floorGridHtml(parseInt(floorIndex), cols, rows);
      };
      colsInput?.addEventListener('input', refreshGrid);
      rowsInput?.addEventListener('input', refreshGrid);
    });
    root.querySelectorAll<HTMLButtonElement>('.df-floor-add-enc').forEach(btn => {
      btn.onclick = () => {
        const floorIndex = btn.dataset.floorIndex!;
        const list = root.querySelector(`.df-floor-enc-list[data-floor-index="${floorIndex}"]`);
        if (!list) return;
        const index = list.children.length;
        const firstId = encounters[0]?.id ?? '';
        const entry: EncounterTableEntry = { encounterId: firstId, weight: 1 };
        list.insertAdjacentHTML('beforeend', this.encounterRowHtml(`df-floor-${floorIndex}-enc`, index, entry, encounters));
        this.wireRowRemovers(root);
      };
    });
    root.querySelectorAll<HTMLButtonElement>('.df-floor-add-reward').forEach(btn => {
      btn.onclick = () => {
        const floorIndex = btn.dataset.floorIndex!;
        const list = root.querySelector(`.df-floor-reward-list[data-floor-index="${floorIndex}"]`);
        if (!list) return;
        const index = list.children.length;
        const firstId = items[0]?.id ?? '';
        const reward: DungeonReward = { itemId: firstId, chance: 1, minQty: 1, maxQty: 1 };
        list.insertAdjacentHTML('beforeend', this.rewardRowHtml(`df-floor-${floorIndex}-reward`, index, reward, items));
        this.wireRowRemovers(root);
      };
    });
    this.wireRowRemovers(root);
  }

  private wireRewardControls(root: HTMLElement, prefix: string, items: ItemDefinition[]): void {
    root.querySelector(`#${prefix === 'df-first-clear' ? 'df-add-first-clear' : ''}`)?.addEventListener('click', () => {
      const list = root.querySelector(`#${prefix}-list`);
      if (!list) return;
      const index = list.children.length;
      const firstId = items[0]?.id ?? '';
      const reward: DungeonReward = { itemId: firstId, chance: 1, minQty: 1, maxQty: 1 };
      list.insertAdjacentHTML('beforeend', this.rewardRowHtml(prefix, index, reward, items));
      this.wireRowRemovers(root);
    });
    this.wireRowRemovers(root);
  }

  private wireRowRemovers(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>('.df-enc-remove').forEach(btn => {
      btn.onclick = () => btn.closest('.df-enc-row')?.remove();
    });
    root.querySelectorAll<HTMLButtonElement>('.df-reward-remove').forEach(btn => {
      btn.onclick = () => btn.closest('.df-reward-row')?.remove();
    });
  }

  /** Parse one reward row into a DungeonReward, or null if it has no item / invalid chance. */
  private parseRewardRow(row: HTMLElement): DungeonReward | null {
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

  private async saveForm(
    root: HTMLElement,
    ctx: AdminContext,
    modal: ModalHandle,
    original: DungeonDefinition | null,
  ): Promise<void> {
    const existingId = (root.querySelector('#df-id') as HTMLInputElement).value.trim();
    const name = (root.querySelector('#df-name') as HTMLInputElement).value.trim();
    if (!name) { alert('Name is required.'); return; }
    const id = existingId || crypto.randomUUID();
    const description = (root.querySelector('#df-description') as HTMLTextAreaElement).value.trim();

    const floors: DungeonFloor[] = [];
    root.querySelectorAll<HTMLElement>('.df-floor').forEach((floorEl) => {
      const origIndex = floorEl.dataset.origFloor;
      const originalFloor = origIndex !== undefined ? original?.floors[parseInt(origIndex)] : undefined;
      const floorNumber = parseInt((floorEl.querySelector('.df-floor-number') as HTMLInputElement).value) || floors.length + 1;
      const cols = parseInt((floorEl.querySelector('.df-floor-cols') as HTMLInputElement).value) || 3;
      const rows = parseInt((floorEl.querySelector('.df-floor-rows') as HTMLInputElement).value) || 3;
      const isBoss = (floorEl.querySelector('.df-floor-boss') as HTMLInputElement).checked;
      const xpFactor = parseFloorFactor(floorEl.querySelector('.df-floor-xp-factor') as HTMLInputElement);
      const coinFactor = parseFloorFactor(floorEl.querySelector('.df-floor-coin-factor') as HTMLInputElement);
      const encounterTable: EncounterTableEntry[] = [];
      floorEl.querySelectorAll<HTMLElement>('.df-enc-row').forEach(row => {
        const encounterId = (row.querySelector('.df-enc-id') as HTMLSelectElement).value;
        const weight = parseInt((row.querySelector('.df-enc-weight') as HTMLInputElement).value) || 0;
        if (encounterId && weight > 0) encounterTable.push({ encounterId, weight });
      });
      const rewards: DungeonReward[] = [];
      floorEl.querySelectorAll<HTMLElement>('.df-reward-row').forEach(row => {
        const r = this.parseRewardRow(row);
        if (r) rewards.push(r);
      });
      floors.push({
        ...originalFloor,
        floorNumber,
        gridShape: { ...originalFloor?.gridShape, cols, rows },
        encounterTable,
        isBoss: isBoss ? true : undefined,
        rewards: rewards.length ? rewards : undefined,
        xpFactor,
        coinFactor,
      });
    });

    const reqs: DungeonEntryRequirements = { ...original?.entryRequirements };
    for (const key of ENTRY_REQUIREMENT_KEYS) delete reqs[key];
    const minLevel = parseInt((root.querySelector('#df-req-min-level') as HTMLInputElement).value);
    const maxLevel = parseInt((root.querySelector('#df-req-max-level') as HTMLInputElement).value);
    const minParty = parseInt((root.querySelector('#df-req-min-party') as HTMLInputElement).value);
    const maxParty = parseInt((root.querySelector('#df-req-max-party') as HTMLInputElement).value);
    if (Number.isFinite(minLevel) && minLevel > 0) reqs.minLevel = minLevel;
    if (Number.isFinite(maxLevel) && maxLevel > 0) reqs.maxLevel = maxLevel;
    if (Number.isFinite(minParty) && minParty > 0) reqs.minPartySize = minParty;
    if (Number.isFinite(maxParty) && maxParty > 0) reqs.maxPartySize = maxParty;
    const minClasses = parseInt((root.querySelector('#df-req-min-classes') as HTMLInputElement).value);
    const maxClasses = parseInt((root.querySelector('#df-req-max-classes') as HTMLInputElement).value);
    if (Number.isFinite(minClasses)) reqs.minDistinctClasses = minClasses;
    if (Number.isFinite(maxClasses)) reqs.maxDistinctClasses = maxClasses;
    const requiredItemId = (root.querySelector('#df-req-item') as HTMLSelectElement).value;
    if (requiredItemId) {
      reqs.requiredItemId = requiredItemId;
      if ((root.querySelector('#df-req-consume') as HTMLInputElement).checked) {
        reqs.consumeRequiredItem = true;
      }
    }
    const requiredClasses: ClassName[] = [];
    root.querySelectorAll<HTMLInputElement>('.df-req-class').forEach(cb => {
      if (cb.checked) requiredClasses.push(cb.value as ClassName);
    });
    if (requiredClasses.length) reqs.requiredClasses = requiredClasses;

    const firstClearRewards: DungeonReward[] = [];
    root.querySelectorAll<HTMLElement>('#df-first-clear-list .df-reward-row').forEach(row => {
      const r = this.parseRewardRow(row);
      if (r) firstClearRewards.push(r);
    });

    const firstClearXp = parseInt((root.querySelector('#df-first-clear-xp') as HTMLInputElement).value);
    const firstClearGold = parseInt((root.querySelector('#df-first-clear-gold') as HTMLInputElement).value);

    const recordBoxes = [...root.querySelectorAll<HTMLInputElement>('.df-record')];
    const records = recordBoxes.filter(box => box.checked).map(box => box.value as DungeonRecordMetric);

    const dungeon: DungeonDefinition = {
      ...original,
      id,
      name,
      floors,
      description: description || undefined,
      entryRequirements: Object.keys(reqs).length ? reqs : undefined,
      firstClearRewards: firstClearRewards.length ? firstClearRewards : undefined,
      records: records.length === recordBoxes.length ? undefined : records,
      firstClearXp: Number.isFinite(firstClearXp) && firstClearXp > 0 ? firstClearXp : undefined,
      firstClearGold: Number.isFinite(firstClearGold) && firstClearGold > 0 ? firstClearGold : undefined,
    };

    try {
      const data = await putAdmin<{ dungeons: Record<string, DungeonDefinition> }>(
        `/api/admin/dungeons/${encodeURIComponent(id)}${ctx.versionQueryParam()}`, dungeon);
      ctx.patchVersionContent({ dungeons: data.dungeons });
      modal.close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteDungeon(ctx: AdminContext, id: string): Promise<void> {
    const dungeon = (ctx.getDisplayContent()?.dungeons ?? {})[id];
    if (!dungeon) return;
    if (!confirm(`Delete dungeon "${dungeon.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ dungeons: Record<string, DungeonDefinition> }>(
        `/api/admin/dungeons/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ dungeons: data.dungeons });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
