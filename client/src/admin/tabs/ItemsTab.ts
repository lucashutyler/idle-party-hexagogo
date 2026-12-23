import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { MAX_FURNISHING_SIZE, COMBAT_SCROLL_KINDS, COMBAT_SCROLL_LABELS, MAX_BOOSTER_REWARD_PERCENT, REWARD_FIELDS, rewardPercentProblems, EQUIP_SLOTS, DISPLAY_EQUIP_SLOTS, ALL_CLASS_NAMES, ITEM_MATERIALS, ELEMENT_RESIST_FIELDS, ELEMENT_RESIST_LABELS, ELIXIR_BONUS_FIELDS, MAX_ELEMENT_RESIST_PERCENT, MAX_ELIXIR_MINUTES, MAX_STACK, MAX_STATUS_RESIST_PERCENT, describeElixirBonuses, describePotion, elementResistTexts, statusResistTexts } from '@idle-party-rpg/shared';
import type { CombatScrollKind, ElementResistField, ItemDefinition, ItemRarity, EquipSlot, SkillDefinition, ItemMaterial, PotionEffect, ElixirBonuses, SalvageEntry, StatusResistField } from '@idle-party-rpg/shared';
import { escapeHtml, putAdmin, deleteAdmin } from '../api';
import { openModal } from '../components/Modal';
import { itemPreviewHtml, itemSourcesHtml, readItemPreview } from '../components/ItemReadout';

const RARITIES: ItemRarity[] = ['janky', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'heirloom'];

const ELIXIR_BONUS_LABELS: Record<keyof ElixirBonuses, string> = {
  damagePercent: 'Damage %',
  damageResistancePercent: 'Damage resist %',
  cooldownReduction: 'Cooldown -s',
  bonusAttackMin: 'Attack min',
  bonusAttackMax: 'Attack max',
  damageReductionMin: 'DR min',
  damageReductionMax: 'DR max',
  magicReductionMin: 'MR min',
  magicReductionMax: 'MR max',
  flatHp: 'HP',
  percentHp: 'HP %',
  stunResistPercent: 'Stun resist %',
  dotResistPercent: 'Poison/bleed resist %',
  ...ELEMENT_RESIST_LABELS,
  xpPercent: 'XP from fights %',
  goldPercent: 'Gold from fights %',
  dropPercent: 'Item drops %',
};

const RESIST_INPUTS: { field: StatusResistField | ElementResistField; label: string; max: number }[] = [
  { field: 'stunResistPercent', label: 'Stun Resist %', max: MAX_STATUS_RESIST_PERCENT },
  { field: 'dotResistPercent', label: 'Poison/Bleed Resist %', max: MAX_STATUS_RESIST_PERCENT },
  ...ELEMENT_RESIST_FIELDS.map(field => ({ field, label: `${ELEMENT_RESIST_LABELS[field]} %`, max: MAX_ELEMENT_RESIST_PERCENT })),
];

function itemUseSummary(i: ItemDefinition): string | null {
  if (i.potion) return `Potion: ${describePotion(i.potion)}`;
  if (i.elixir) return `Elixir ${i.elixir.durationMinutes}m: ${describeElixirBonuses(i.elixir.bonuses)}`;
  if (i.portal) return 'Town portal';
  if (i.rune) return 'Teleport rune';
  if (i.combatScroll) return `Combat scroll: ${COMBAT_SCROLL_LABELS[i.combatScroll.kind]}`;
  if (i.teachesRecipeId) return 'Recipe scroll';
  if (i.furnishing) return `Furniture: ${i.furnishing.width} by ${i.furnishing.height}`;
  if (i.socketable) return 'Gem';
  if (i.enchantment) return 'Enchant';
  return null;
}

// Curated palette for icon emojis (potions, reagents, scrolls, food, misc consumables).
const ITEM_EMOJI_PALETTE = [
  '🧪', '⚗️', '🧫', '🧬', '💊', '🩸', '💧', '🌿', '🍄', '🌹',
  '🍷', '🍶', '🥃', '🍵', '☕', '🥤', '🧃', '🍯', '🥛', '🍼',
  '🔥', '❄️', '⚡', '✨', '💫', '🌟', '🌀', '☄️', '🌙', '☀️',
  '🦴', '👁', '🪶', '🍞', '🍎', '🍇', '🍓', '🥩', '🧀', '🥖',
  '📜', '🗝', '🔮', '💎', '🔱', '⚱️', '🏺', '🪔', '🧿', '⚙',
];

export class ItemsTab implements Tab {
  private slotFilter = 'all';

  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const allItems = Object.values(content.items);
    const readOnly = ctx.isReadOnly();

    const slotOptions = ['all', ...EQUIP_SLOTS, 'twohanded', 'none'].map(slot => {
      const selected = this.slotFilter === slot ? ' selected' : '';
      const label = slot === 'none' ? 'No Slot' : slot.charAt(0).toUpperCase() + slot.slice(1);
      return `<option value="${slot}"${selected}>${label}</option>`;
    }).join('');

    const items = allItems.filter(i => {
      if (this.slotFilter === 'all') return true;
      if (this.slotFilter === 'none') return !i.equipSlot;
      if (this.slotFilter === 'twohanded') return i.equipSlot === 'twohanded';
      return i.equipSlot === this.slotFilter;
    });

    const itemSetMap = new Map<string, string>();
    if (content.sets) {
      for (const set of Object.values(content.sets)) {
        for (const itemId of set.itemIds) itemSetMap.set(itemId, set.name);
      }
    }

    const rows = items.map(i => {
      const effects: string[] = [];
      if (i.bonusAttackMin != null && i.bonusAttackMax != null && i.bonusAttackMax > 0) {
        effects.push(`+${i.bonusAttackMin}-${i.bonusAttackMax} Atk`);
      }
      if (i.damageReductionMin != null && i.damageReductionMax != null && i.damageReductionMax > 0) {
        effects.push(`${i.damageReductionMin}-${i.damageReductionMax} DR`);
      }
      if (i.magicReductionMin != null && i.magicReductionMax != null && i.magicReductionMax > 0) {
        effects.push(`${i.magicReductionMin}-${i.magicReductionMax} MR`);
      }
      if (i.grantedSkillIds && i.grantedSkillIds.length > 0) {
        const names = i.grantedSkillIds.map(sid => content.skills?.[sid]?.name ?? sid).join(', ');
        effects.push(`Grants: ${names}`);
      }
      effects.push(...elementResistTexts(i), ...statusResistTexts(i));
      const use = itemUseSummary(i);
      if (use) effects.push(use);
      if (i.salvage?.length) effects.push(`Salvage: ${i.salvage.map(e => `${e.quantity}× ${content.items[e.itemId]?.name ?? e.itemId}`).join(', ')}`);
      if (i.material) effects.push(i.material);
      const setName = itemSetMap.get(i.id) ?? '—';

      const actions = readOnly
        ? `<td class="admin-actions-cell"><button class="admin-btn admin-btn-sm item-view-btn" data-id="${i.id}">View</button></td>`
        : `<td class="admin-actions-cell">
            <button class="admin-btn admin-btn-sm item-edit-btn" data-id="${i.id}">Edit</button>
            <button class="admin-btn admin-btn-sm admin-btn-danger item-delete-btn" data-id="${i.id}">Del</button>
          </td>`;

      const consumableTag = i.consumable ? ' <span class="admin-form-hint">(consumable)</span>' : '';
      const emojiSwatch = i.iconEmoji
        ? `<span class="admin-thumb" style="display:inline-flex;align-items:center;justify-content:center;background:${i.iconColor ?? '#888'};border-radius:3px">${escapeHtml(i.iconEmoji)}</span>`
        : `<img src="/item-artwork/${i.id}.png" class="admin-thumb" onerror="this.style.display='none'">`;

      return `
        <tr>
          <td>${emojiSwatch}${escapeHtml(i.name)}${consumableTag}</td>
          <td><span class="rarity-${i.rarity}">${i.rarity}</span></td>
          <td>${i.equipSlot ?? (i.consumable ? 'consumable' : '—')}</td>
          <td>${effects.length > 0 ? escapeHtml(effects.join(', ')) : (i.consumable ? 'No use set' : 'Material')}</td>
          <td>${i.value ?? 1}</td>
          <td>${escapeHtml(setName)}</td>
          ${actions}
        </tr>
      `;
    }).join('');

    const addBtn = readOnly ? '' : '<button class="admin-btn" id="item-add-btn">+ Add Item</button>';
    const actionsHeader = '<th>Actions</th>';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Items <span class="admin-count-badge">${items.length} of ${allItems.length}</span></h2>
          ${addBtn}
        </div>
        <div class="admin-filter-bar">
          <label class="admin-inline-field">Slot <select id="item-slot-filter">${slotOptions}</select></label>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Rarity</th>
                <th>Slot</th>
                <th>Effects</th>
                <th>Value</th>
                <th>Set</th>
                ${actionsHeader}
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#item-slot-filter')?.addEventListener('change', e => {
      this.slotFilter = (e.target as HTMLSelectElement).value;
      ctx.rerenderTab();
    });
    container.querySelector('#item-add-btn')?.addEventListener('click', () => {
      this.openForm(null, ctx);
    });
    container.querySelectorAll<HTMLButtonElement>('.item-edit-btn, .item-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id!;
        const item = ctx.getDisplayContent()?.items[id];
        if (item) this.openForm(item, ctx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.item-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id!;
        this.deleteItem(ctx, id);
      });
    });
  }

  openEntry(id: string, ctx: AdminContext): void {
    const entry = ctx.getDisplayContent()?.items?.[id];
    if (entry) this.openForm(entry, ctx);
  }

  private openForm(item: ItemDefinition | null, ctx: AdminContext): void {
    const isNew = !item;
    const readOnly = ctx.isReadOnly();
    const i = item ?? { id: '', name: '', rarity: 'common' as const };
    const content = ctx.getDisplayContent();

    const skills = Object.values(ctx.getDisplayContent()?.skills ?? {})
      .sort((a, b) => a.className.localeCompare(b.className) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    const granted = new Set(i.grantedSkillIds ?? []);
    const skillRows = skills.map(s => this.skillChecklistRowHtml(s, granted.has(s.id))).join('');

    const rarityOptions = RARITIES.map(r =>
      `<option value="${r}" ${i.rarity === r ? 'selected' : ''}>${r}</option>`
    ).join('');

    const slotOptions = ['', ...DISPLAY_EQUIP_SLOTS, 'twohanded'].map(s =>
      `<option value="${s}" ${(i.equipSlot ?? '') === s ? 'selected' : ''}>${s || '(none — material)'}</option>`
    ).join('');

    const classRestrictions = Array.isArray(i.classRestriction) ? i.classRestriction : [];
    const classCheckboxes = ALL_CLASS_NAMES.map(c =>
      `<label class="admin-checkbox">
        <input type="checkbox" class="if-class-check" value="${c}" ${classRestrictions.includes(c) ? 'checked' : ''}>
        ${c}
      </label>`
    ).join('');

    const materialOptions = ['', ...ITEM_MATERIALS].map(m =>
      `<option value="${m}" ${(i.material ?? '') === m ? 'selected' : ''}>${m || '(none)'}</option>`).join('');
    const useKind = i.potion ? 'potion' : i.elixir ? 'elixir' : i.teachesRecipeId ? 'recipe' : i.portal ? 'portal' : i.rune ? 'rune' : i.combatScroll ? 'scroll' : i.furnishing ? 'furniture' : '';
    const taughtRecipes = Object.values(ctx.getDisplayContent()?.recipes ?? {})
      .filter(recipe => recipe.mustLearn || recipe.id === i.teachesRecipeId)
      .sort((a, b) => a.name.localeCompare(b.name));
    const recipeOptions = taughtRecipes.map(recipe =>
      `<option value="${escapeHtml(recipe.id)}" ${recipe.id === i.teachesRecipeId ? 'selected' : ''}>${escapeHtml(recipe.name)}</option>`).join('');
    const salvageItems = Object.values(ctx.getDisplayContent()?.items ?? {})
      .filter(other => other.id !== i.id)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const salvageRowHtml = (entry: SalvageEntry) => `
      <div class="admin-form-row if-salvage-row">
        <select class="if-salvage-item" style="flex:1"><option value="">(item…)</option>${salvageItems.map(other =>
          `<option value="${escapeHtml(other.id)}" ${other.id === entry.itemId ? 'selected' : ''}>${escapeHtml(other.name)}</option>`).join('')}</select>
        <label>Qty <input type="number" class="if-salvage-qty" value="${entry.quantity}" min="1" max="${MAX_STACK}" style="width:70px"></label>
        <label>Chance % <input type="number" class="if-salvage-chance" value="${Math.round((entry.chance ?? 1) * 10000) / 100}" min="0.01" max="100" step="any" style="width:80px"></label>
        <button type="button" class="admin-btn admin-btn-sm admin-btn-danger if-salvage-remove">×</button>
      </div>`;
    const resistInputs = RESIST_INPUTS.map(({ field, label, max }) =>
      `<label>${label}<input type="number" class="if-resist" data-field="${field}" value="${i[field] ?? 0}" min="0" max="${max}"></label>`).join('');
    const potion: PotionEffect = i.potion ?? { kind: 'heal', amount: 15 };
    const potionKindOptions = (['heal', 'cure', 'revive'] as const).map(k =>
      `<option value="${k}" ${potion.kind === k ? 'selected' : ''}>${k}</option>`).join('');
    const scrollKindOptions = COMBAT_SCROLL_KINDS.map(k =>
      `<option value="${k}" ${i.combatScroll?.kind === k ? 'selected' : ''}>${COMBAT_SCROLL_LABELS[k]}</option>`).join('');
    const elixirBonuses: ElixirBonuses = i.elixir?.bonuses ?? {};
    const elixirInputs = ELIXIR_BONUS_FIELDS.map(field =>
      `<label>${ELIXIR_BONUS_LABELS[field]}<input type="number" class="if-elixir-bonus" data-field="${field}" value="${elixirBonuses[field] ?? ''}" step="1"></label>`).join('')
      + REWARD_FIELDS.map(field =>
        `<label>${ELIXIR_BONUS_LABELS[field]}<input type="number" class="if-elixir-bonus" data-field="${field}" value="${elixirBonuses[field] ?? ''}" min="0" max="${MAX_BOOSTER_REWARD_PERCENT[field]}" step="1"></label>`).join('');

    const artworkPreview = i.id
      ? `<img src="/item-artwork/${i.id}.png" class="admin-art-preview" onerror="this.style.display='none'">`
      : '';

    const bodyHtml = `
      <input type="hidden" id="if-id" value="${escapeHtml(i.id)}">
      <div class="admin-form-grid">
        <label>Name<input type="text" id="if-name" value="${escapeHtml(i.name)}"></label>
        <label>Rarity<select id="if-rarity">${rarityOptions}</select></label>
        <label>Equip Slot<select id="if-equipSlot">${slotOptions}</select></label>
        <label>Attack Min<input type="number" id="if-atkMin" value="${i.bonusAttackMin ?? 0}" min="0"></label>
        <label>Attack Max<input type="number" id="if-atkMax" value="${i.bonusAttackMax ?? 0}" min="0"></label>
        <label>DR Min<input type="number" id="if-drMin" value="${i.damageReductionMin ?? 0}" min="0"></label>
        <label>DR Max<input type="number" id="if-drMax" value="${i.damageReductionMax ?? 0}" min="0"></label>
        <label>MR Min<input type="number" id="if-mrMin" value="${i.magicReductionMin ?? 0}" min="0"></label>
        <label>MR Max<input type="number" id="if-mrMax" value="${i.magicReductionMax ?? 0}" min="0"></label>
        ${resistInputs}
        <label>Value<input type="number" id="if-value" value="${i.value ?? 1}" min="0"></label>
      </div>
      <div class="admin-form-hint">Stun resist shortens stuns and silences; poison/bleed resist cuts damage over time. Fire, cold, nature and dark resistance take a share off that damage after MR. Gear, sets and elixirs together count for at most ${MAX_STATUS_RESIST_PERCENT}% for stun and poison, and ${MAX_ELEMENT_RESIST_PERCENT}% for each of the others.</div>
      <fieldset class="admin-form-fieldset">
        <legend>In play</legend>
        <div id="if-preview"></div>
      </fieldset>
      ${content && !isNew ? `<fieldset class="admin-form-fieldset">
        <legend>Where it comes from</legend>
        ${itemSourcesHtml(i.id, content)}
      </fieldset>` : ''}
      <label>Description <span class="admin-form-hint">(optional flavor text, up to 200 characters)</span>
        <textarea id="if-description" rows="2" maxlength="200">${escapeHtml(i.description ?? '')}</textarea>
      </label>
      <fieldset class="admin-form-fieldset">
        <legend>Display & Type</legend>
        <div class="admin-form-grid">
          <label class="admin-form-checkbox">
            <input type="checkbox" id="if-consumable" ${i.consumable ? 'checked' : ''}>
            Consumable (used up when used; set a Use below)
          </label>
          <label>Icon Emoji <input type="text" id="if-iconEmoji" value="${escapeHtml(i.iconEmoji ?? '')}" placeholder="🧪" maxlength="8"></label>
          <label>Icon Color <input type="color" id="if-iconColor" value="${escapeHtml(i.iconColor ?? '#888888')}"></label>
          <label>Material <span class="admin-form-hint">(which class can upgrade it)</span><select id="if-material">${materialOptions}</select></label>
          <label class="admin-form-checkbox"><input type="checkbox" id="if-socketable" ${i.socketable ? 'checked' : ''}> Gem (goes in a socket; its stats add to the gear)</label>
          <label class="admin-form-checkbox"><input type="checkbox" id="if-enchantment" ${i.enchantment ? 'checked' : ''}> Enchant (a Priest puts it on gear; its stats add to the gear)</label>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:8px">
          ${ITEM_EMOJI_PALETTE.map(e => `<button type="button" class="if-emoji-pick" data-emoji="${escapeHtml(e)}" title="${escapeHtml(e)}" style="font-size:1.3em;padding:4px 6px;background:var(--admin-panel);border:1px solid var(--admin-border);border-radius:var(--admin-radius-sm);cursor:pointer;line-height:1">${escapeHtml(e)}</button>`).join('')}
        </div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Use</legend>
        <div class="admin-form-grid">
          <label>Kind<select id="if-use-kind">
            <option value="" ${useKind === '' ? 'selected' : ''}>(none)</option>
            <option value="potion" ${useKind === 'potion' ? 'selected' : ''}>Combat potion (potion belt)</option>
            <option value="elixir" ${useKind === 'elixir' ? 'selected' : ''}>Elixir (timed buff)</option>
            <option value="recipe" ${useKind === 'recipe' ? 'selected' : ''}>Recipe scroll (teaches a recipe)</option>
            <option value="portal" ${useKind === 'portal' ? 'selected' : ''}>Town portal scroll</option>
            <option value="rune" ${useKind === 'rune' ? 'selected' : ''}>Teleport rune (made for one room)</option>
            <option value="scroll" ${useKind === 'scroll' ? 'selected' : ''}>Combat scroll (used by hand in a hard fight)</option>
            <option value="furniture" ${useKind === 'furniture' ? 'selected' : ''}>Furniture (for homes and guild halls)</option>
          </select></label>
        </div>
        <div class="admin-form-grid if-use-potion">
          <label>Effect<select id="if-potion-kind">${potionKindOptions}</select></label>
          <label class="if-potion-heal">Heal amount<input type="number" id="if-potion-amount" value="${potion.kind === 'heal' ? potion.amount : 15}" min="1"></label>
          <label class="if-potion-heal">Drink below HP %<input type="number" id="if-potion-below" value="${potion.kind === 'heal' ? potion.belowHpPercent ?? '' : ''}" min="1" max="99" placeholder="40"></label>
          <label class="if-potion-revive">Revive at HP %<input type="number" id="if-potion-hp" value="${potion.kind === 'revive' ? potion.hpPercent : 30}" min="1" max="100"></label>
        </div>
        <div class="if-use-elixir">
          <div class="admin-form-grid">
            <label>Duration (minutes)<input type="number" id="if-elixir-minutes" value="${i.elixir?.durationMinutes ?? 30}" min="1" max="${MAX_ELIXIR_MINUTES}"></label>
            ${elixirInputs}
          </div>
          <div class="admin-form-hint">Use Class Restriction below to make the elixir one class only. XP, gold and item drops make it a booster: at most ${MAX_BOOSTER_REWARD_PERCENT.xpPercent}% each, for won fights. XP and gold go to the drinker; drops are rolled for the party, so only its best one counts.</div>
        </div>
        <div class="admin-form-grid if-use-recipe">
          <label>Recipe <span class="admin-form-hint">(only recipes marked "Must be learned")</span><select id="if-teaches"><option value="">(recipe…)</option>${recipeOptions}</select></label>
        </div>
        <div class="admin-form-hint if-use-portal">Takes the reader's whole party to the town the reader is bound to. Only owners and leaders can use it, and not in a dungeon. Everyone must have found that room and pass its gate.</div>
        <div class="admin-form-hint if-use-rune">Make it the result of a recipe. Whoever crafts it picks a room they have found, and using it takes their whole party there. Owners and leaders only, not in a dungeon, and everyone must have found the room and pass its gate. Copies from drops, shops or quests lead nowhere.</div>
        <div class="if-use-scroll">
          <div class="admin-form-grid"><label>Effect<select id="if-scroll-kind">${scrollKindOptions}</select></label></div>
          <div class="admin-form-hint">A player picks who it helps, themselves or an ally, and it is used up. It works in dungeons, against timed bosses, and while a boss or raid monster lives: one scroll per player per fight. Win forecasts don't count it. Use Class Restriction below to make it one class only.</div>
        </div>
        <div class="if-use-furniture">
          <div class="admin-form-grid">
            <label>Squares wide<input type="number" id="if-furniture-width" value="${i.furnishing?.width ?? 1}" min="1" max="${MAX_FURNISHING_SIZE}" step="1"></label>
            <label>Squares deep<input type="number" id="if-furniture-height" value="${i.furnishing?.height ?? 1}" min="1" max="${MAX_FURNISHING_SIZE}" step="1"></label>
          </div>
          <div class="admin-form-hint">Players put it on the floor of their home or guild hall, where its artwork is drawn over these squares. It gives no bonus. Untick Consumable.</div>
        </div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Salvage <span class="admin-form-hint">(materials from breaking one down; empty = can't be salvaged)</span></legend>
        <div id="if-salvage">${(i.salvage ?? []).map(salvageRowHtml).join('')}</div>
        <button type="button" class="admin-btn admin-btn-sm" id="if-salvage-add">+ Add material</button>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Class Restriction</legend>
        <div class="admin-checkbox-row">${classCheckboxes}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Grants Skills <span id="if-skill-count" class="admin-form-hint"></span></legend>
        <div class="admin-form-hint">Granted skills become equippable (into a matching slot) while this item is equipped.</div>
        <div class="admin-checklist-toolbar">
          <input type="search" id="if-skill-search" placeholder="Search skills…" autocomplete="off">
        </div>
        <div class="admin-checklist" id="if-skill-list">${skillRows}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Artwork</legend>
        ${artworkPreview}
        ${readOnly ? '' : `
          <input type="file" id="if-artwork-file" accept="image/png">
          <div class="admin-modal-actions">
            <button class="admin-btn admin-btn-sm" id="if-artwork-upload" type="button">Upload</button>
            <button class="admin-btn admin-btn-sm admin-btn-danger" id="if-artwork-remove" type="button">Remove Artwork</button>
          </div>
        `}
      </fieldset>
    `;
    const actionsHtml = readOnly
      ? `<div class="admin-modal-actions admin-modal-actions-readonly">
          <span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>
          <button class="admin-btn admin-btn-secondary" id="if-cancel" type="button">Close</button>
        </div>`
      : `<div class="admin-modal-actions">
          <button class="admin-btn" id="if-save" type="button">${isNew ? 'Add' : 'Save'}</button>
          <button class="admin-btn admin-btn-secondary" id="if-cancel" type="button">Cancel</button>
        </div>`;
    const wrappedBody = readOnly
      ? `<fieldset class="admin-form-readonly-wrap" disabled>${bodyHtml}</fieldset>${actionsHtml}`
      : `${bodyHtml}${actionsHtml}`;
    const titlePrefix = isNew ? 'Add' : (readOnly ? 'View' : 'Edit');
    const modal = openModal({
      title: isNew ? 'Add Item' : `${titlePrefix}: ${i.name}`,
      bodyHtml: wrappedBody,
      width: '720px',
    });
    const root = modal.body;

    const useKindSelect = root.querySelector<HTMLSelectElement>('#if-use-kind')!;
    const potionKindSelect = root.querySelector<HTMLSelectElement>('#if-potion-kind')!;
    const syncUse = () => {
      root.querySelector<HTMLElement>('.if-use-potion')!.hidden = useKindSelect.value !== 'potion';
      root.querySelector<HTMLElement>('.if-use-elixir')!.hidden = useKindSelect.value !== 'elixir';
      root.querySelector<HTMLElement>('.if-use-recipe')!.hidden = useKindSelect.value !== 'recipe';
      root.querySelector<HTMLElement>('.if-use-portal')!.hidden = useKindSelect.value !== 'portal';
      root.querySelector<HTMLElement>('.if-use-rune')!.hidden = useKindSelect.value !== 'rune';
      root.querySelector<HTMLElement>('.if-use-scroll')!.hidden = useKindSelect.value !== 'scroll';
      root.querySelector<HTMLElement>('.if-use-furniture')!.hidden = useKindSelect.value !== 'furniture';
      root.querySelectorAll<HTMLElement>('.if-potion-heal').forEach(el => { el.hidden = potionKindSelect.value !== 'heal'; });
      root.querySelectorAll<HTMLElement>('.if-potion-revive').forEach(el => { el.hidden = potionKindSelect.value !== 'revive'; });
    };
    useKindSelect.addEventListener('change', syncUse);
    potionKindSelect.addEventListener('change', syncUse);
    syncUse();

    const preview = root.querySelector<HTMLElement>('#if-preview')!;
    const syncPreview = () => { preview.innerHTML = itemPreviewHtml(readItemPreview(root, i), content?.skills); };
    root.addEventListener('input', syncPreview);
    syncPreview();

    const salvageList = root.querySelector<HTMLElement>('#if-salvage')!;
    salvageList.addEventListener('click', e => {
      (e.target as HTMLElement).closest('.if-salvage-remove')?.closest('.if-salvage-row')?.remove();
    });
    root.querySelector('#if-salvage-add')?.addEventListener('click', () => {
      salvageList.insertAdjacentHTML('beforeend', salvageRowHtml({ itemId: '', quantity: 1 }));
    });

    root.querySelector('#if-cancel')?.addEventListener('click', modal.close);
    root.querySelector('#if-save')?.addEventListener('click', () => this.saveForm(root, ctx, modal.close));
    root.querySelector('#if-artwork-upload')?.addEventListener('click', () => this.uploadArtwork(root));
    root.querySelector('#if-artwork-remove')?.addEventListener('click', () => this.removeArtwork(root));

    // Emoji palette: clicking a swatch sets the iconEmoji input.
    const emojiInput = root.querySelector<HTMLInputElement>('#if-iconEmoji');
    root.querySelectorAll<HTMLButtonElement>('.if-emoji-pick').forEach(btn => {
      btn.addEventListener('click', () => {
        if (emojiInput) emojiInput.value = btn.dataset.emoji ?? '';
      });
    });

    this.wireSkillFilter(root);
  }

  private skillChecklistRowHtml(skill: SkillDefinition, checked: boolean): string {
    const haystack = `${skill.name} ${skill.className} ${skill.type} ${skill.id}`.toLowerCase();
    return `
      <label class="admin-checkbox if-skill-row" data-skill-search="${escapeHtml(haystack)}">
        <input type="checkbox" class="if-skill-check" value="${escapeHtml(skill.id)}" ${checked ? 'checked' : ''}>
        ${escapeHtml(skill.name)}
        <span class="admin-form-hint">${skill.className} · ${skill.type}</span>
      </label>
    `;
  }

  private wireSkillFilter(root: HTMLElement): void {
    const search = root.querySelector<HTMLInputElement>('#if-skill-search');
    const list = root.querySelector<HTMLElement>('#if-skill-list');
    const countEl = root.querySelector<HTMLElement>('#if-skill-count');
    if (!list) return;

    const apply = () => {
      const q = (search?.value ?? '').trim().toLowerCase();
      let shown = 0;
      let total = 0;
      list.querySelectorAll<HTMLElement>('.if-skill-row').forEach(row => {
        total++;
        const visible = !q || (row.dataset.skillSearch ?? '').includes(q);
        row.style.display = visible ? '' : 'none';
        if (visible) shown++;
      });
      const checked = list.querySelectorAll('.if-skill-check:checked').length;
      if (countEl) {
        countEl.textContent = shown === total
          ? `(${checked} granted of ${total})`
          : `(${checked} granted, ${shown} of ${total} shown)`;
      }
    };

    search?.addEventListener('input', apply);
    list.addEventListener('change', apply);
    apply();
  }

  private async uploadArtwork(root: HTMLElement): Promise<void> {
    const id = (root.querySelector('#if-id') as HTMLInputElement).value.trim();
    if (!id) { alert('Save the item first before uploading artwork.'); return; }
    const fileInput = root.querySelector('#if-artwork-file') as HTMLInputElement;
    if (!fileInput?.files?.length) { alert('Select a PNG file first.'); return; }
    const formData = new FormData();
    formData.append('artwork', fileInput.files[0]);
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(id)}/artwork`, {
        method: 'POST', credentials: 'include', body: formData,
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to upload artwork');
        return;
      }
      alert('Artwork uploaded successfully.');
    } catch {
      alert('Network error uploading artwork.');
    }
  }

  private async removeArtwork(root: HTMLElement): Promise<void> {
    const id = (root.querySelector('#if-id') as HTMLInputElement).value.trim();
    if (!id) return;
    if (!confirm('Remove artwork for this item?')) return;
    try {
      const res = await fetch(`/api/admin/items/${encodeURIComponent(id)}/artwork`, {
        method: 'DELETE', credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to remove artwork');
        return;
      }
      alert('Artwork removed.');
    } catch {
      alert('Network error removing artwork.');
    }
  }

  private async saveForm(root: HTMLElement, ctx: AdminContext, close: () => void): Promise<void> {
    const existingId = (root.querySelector('#if-id') as HTMLInputElement).value.trim();
    const name = (root.querySelector('#if-name') as HTMLInputElement).value.trim();
    const rarity = (root.querySelector('#if-rarity') as HTMLSelectElement).value as ItemRarity;
    const equipSlot = (root.querySelector('#if-equipSlot') as HTMLSelectElement).value || undefined;
    const bonusAttackMin = parseInt((root.querySelector('#if-atkMin') as HTMLInputElement).value) || 0;
    const bonusAttackMax = parseInt((root.querySelector('#if-atkMax') as HTMLInputElement).value) || 0;
    const damageReductionMin = parseInt((root.querySelector('#if-drMin') as HTMLInputElement).value) || 0;
    const damageReductionMax = parseInt((root.querySelector('#if-drMax') as HTMLInputElement).value) || 0;
    const magicReductionMin = parseInt((root.querySelector('#if-mrMin') as HTMLInputElement).value) || 0;
    const magicReductionMax = parseInt((root.querySelector('#if-mrMax') as HTMLInputElement).value) || 0;
    const value = parseInt((root.querySelector('#if-value') as HTMLInputElement).value) || 1;
    const consumable = (root.querySelector('#if-consumable') as HTMLInputElement).checked;
    const iconEmoji = (root.querySelector('#if-iconEmoji') as HTMLInputElement).value.trim();
    const iconColorRaw = (root.querySelector('#if-iconColor') as HTMLInputElement).value;

    if (!name) { alert('Name is required.'); return; }
    const content = ctx.getDisplayContent();
    if (content) {
      const dup = Object.values(content.items).find(it => it.name === name && it.id !== existingId);
      if (dup) { alert(`An item named "${name}" already exists.`); return; }
    }
    const id = existingId || crypto.randomUUID();
    const item: ItemDefinition = { id, name, rarity };
    const description = (root.querySelector('#if-description') as HTMLTextAreaElement).value.trim();
    if (description) item.description = description;
    if (equipSlot) item.equipSlot = equipSlot as EquipSlot;

    const classRestriction: string[] = [];
    root.querySelectorAll<HTMLInputElement>('.if-class-check').forEach(cb => {
      if (cb.checked) classRestriction.push(cb.value);
    });
    if (classRestriction.length > 0) item.classRestriction = classRestriction;

    const grantedSkillIds: string[] = [];
    root.querySelectorAll<HTMLInputElement>('.if-skill-check').forEach(cb => {
      if (cb.checked) grantedSkillIds.push(cb.value);
    });
    if (grantedSkillIds.length > 0) item.grantedSkillIds = grantedSkillIds;

    if (bonusAttackMin > 0 || bonusAttackMax > 0) { item.bonusAttackMin = bonusAttackMin; item.bonusAttackMax = bonusAttackMax; }
    if (damageReductionMin > 0 || damageReductionMax > 0) { item.damageReductionMin = damageReductionMin; item.damageReductionMax = damageReductionMax; }
    if (magicReductionMin > 0 || magicReductionMax > 0) { item.magicReductionMin = magicReductionMin; item.magicReductionMax = magicReductionMax; }
    if (value !== 1) item.value = value;
    for (const input of root.querySelectorAll<HTMLInputElement>('.if-resist')) {
      const resist = Number(input.value) || 0;
      if (!Number.isInteger(resist) || resist < 0 || resist > Number(input.max)) {
        alert(`Resistances must be whole numbers from 0 to ${input.max}.`);
        return;
      }
      if (resist > 0) item[input.dataset.field as StatusResistField | ElementResistField] = resist;
    }
    const salvage: SalvageEntry[] = [];
    for (const row of root.querySelectorAll<HTMLElement>('.if-salvage-row')) {
      const itemId = row.querySelector<HTMLSelectElement>('.if-salvage-item')!.value;
      const quantity = Number(row.querySelector<HTMLInputElement>('.if-salvage-qty')!.value);
      const chance = Number(row.querySelector<HTMLInputElement>('.if-salvage-chance')!.value);
      if (!itemId) { alert('Each salvage line needs an item.'); return; }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_STACK) { alert(`Salvage quantity must be 1 to ${MAX_STACK}.`); return; }
      if (!(chance > 0 && chance <= 100)) { alert('Salvage chance must be above 0 and at most 100.'); return; }
      salvage.push({ itemId, quantity, ...(chance < 100 ? { chance: chance / 100 } : {}) });
    }
    if (salvage.length > 0) item.salvage = salvage;
    const material = (root.querySelector('#if-material') as HTMLSelectElement).value;
    if (material) item.material = material as ItemMaterial;
    if ((root.querySelector('#if-socketable') as HTMLInputElement).checked) item.socketable = true;
    if ((root.querySelector('#if-enchantment') as HTMLInputElement).checked) item.enchantment = true;
    const useKind = (root.querySelector('#if-use-kind') as HTMLSelectElement).value;
    const num = (sel: string) => parseInt((root.querySelector(sel) as HTMLInputElement).value);
    if (useKind === 'potion') {
      const kind = (root.querySelector('#if-potion-kind') as HTMLSelectElement).value;
      if (kind === 'heal') {
        const amount = num('#if-potion-amount');
        if (!Number.isFinite(amount) || amount <= 0) { alert('Heal amount must be > 0.'); return; }
        const below = num('#if-potion-below');
        item.potion = { kind: 'heal', amount, ...(Number.isFinite(below) && below > 0 && below < 100 ? { belowHpPercent: below } : {}) };
      } else if (kind === 'revive') {
        const hpPercent = num('#if-potion-hp');
        if (!Number.isFinite(hpPercent) || hpPercent < 1 || hpPercent > 100) { alert('Revive HP % must be 1 to 100.'); return; }
        item.potion = { kind: 'revive', hpPercent };
      } else {
        item.potion = { kind: 'cure' };
      }
      item.consumable = true;
    } else if (useKind === 'elixir') {
      const durationMinutes = num('#if-elixir-minutes');
      if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > MAX_ELIXIR_MINUTES) {
        alert(`Elixir duration must be 1 to ${MAX_ELIXIR_MINUTES} minutes.`);
        return;
      }
      const bonuses: ElixirBonuses = {};
      root.querySelectorAll<HTMLInputElement>('.if-elixir-bonus').forEach(input => {
        const n = parseInt(input.value);
        if (Number.isFinite(n) && n !== 0) bonuses[input.dataset.field as keyof ElixirBonuses] = n;
      });
      const problems = rewardPercentProblems(bonuses, MAX_BOOSTER_REWARD_PERCENT);
      if (problems.length > 0) { alert(problems.join('\n')); return; }
      item.elixir = { durationMinutes, bonuses };
      item.consumable = true;
    } else if (useKind === 'recipe') {
      const teachesRecipeId = (root.querySelector('#if-teaches') as HTMLSelectElement).value;
      if (!teachesRecipeId) { alert('Pick the recipe this scroll teaches.'); return; }
      item.teachesRecipeId = teachesRecipeId;
      item.consumable = true;
    } else if (useKind === 'portal') {
      item.portal = true;
      item.consumable = true;
    } else if (useKind === 'rune') {
      item.rune = true;
      item.consumable = true;
    } else if (useKind === 'scroll') {
      item.combatScroll = { kind: (root.querySelector('#if-scroll-kind') as HTMLSelectElement).value as CombatScrollKind };
      item.consumable = true;
    } else if (useKind === 'furniture') {
      item.furnishing = { width: num('#if-furniture-width'), height: num('#if-furniture-height') };
    }
    if (consumable) item.consumable = true;
    if (iconEmoji) item.iconEmoji = iconEmoji;
    // Only persist iconColor if the user has set an emoji (otherwise the default rarity color applies).
    if (iconEmoji && iconColorRaw && iconColorRaw !== '#888888') item.iconColor = iconColorRaw;

    try {
      const data = await putAdmin<{ items: Record<string, ItemDefinition> }>(
        `/api/admin/items/${encodeURIComponent(id)}${ctx.versionQueryParam()}`, item);
      ctx.patchVersionContent({ items: data.items });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteItem(ctx: AdminContext, id: string): Promise<void> {
    const item = ctx.getDisplayContent()?.items[id];
    if (!item) return;
    if (!confirm(`Delete item "${item.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ items: Record<string, ItemDefinition> }>(
        `/api/admin/items/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ items: data.items });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
