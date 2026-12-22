import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { EnhanceAction, EnhanceSpec, ItemDefinition, ItemMaterial, RecipeDefinition, RecipeIngredient } from '@idle-party-rpg/shared';
import { ALL_CLASS_NAMES, ENHANCE_ACTIONS, ENHANCE_ACTION_LABELS, ITEM_MATERIALS, MAX_STATION_TYPES, MAX_UPGRADE_LEVEL, isTileTraversable } from '@idle-party-rpg/shared';
import { escapeHtml, putAdmin, deleteAdmin } from '../api';
import { openModal } from '../components/Modal';

function recipeOutcomeText(r: RecipeDefinition, items: Record<string, ItemDefinition>): string {
  if (r.result) return `${items[r.result.itemId]?.name ?? r.result.itemId} ×${r.result.quantity}`;
  if (!r.enhance) return '—';
  const label = ENHANCE_ACTION_LABELS[r.enhance.action] ?? r.enhance.action;
  const level = r.enhance.action === 'upgrade' && r.enhance.toLevel ? ` to +${r.enhance.toLevel}` : '';
  const mats = r.enhance.materials?.length ? ` (${r.enhance.materials.join(', ')})` : '';
  return `${label}${level}${mats}`;
}

export class RecipesTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const recipes = Object.values(content.recipes ?? {});
    const items = content.items ?? {};
    const tileTypes = content.tileTypes ?? {};
    const readOnly = ctx.isReadOnly();

    const rows = recipes.map(r => {
      const cls = r.classRestriction && r.classRestriction.length > 0
        ? r.classRestriction.join(', ') : '<span class="admin-form-hint">any</span>';
      const ings = r.ingredients.map(i => {
        const name = items[i.itemId]?.name ?? i.itemId;
        return `${escapeHtml(name)} ×${i.quantity}`;
      }).join(', ');
      const actions = readOnly ? '' : `
        <td class="admin-actions-cell">
          <button class="admin-btn admin-btn-sm recipe-edit-btn" data-id="${r.id}">Edit</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger recipe-delete-btn" data-id="${r.id}">Del</button>
        </td>
      `;
      return `<tr>
        <td>${escapeHtml(r.name)}${r.mustLearn ? ' <span class="admin-form-hint">(must be learned)</span>' : ''}</td>
        <td>${cls}</td>
        <td>${escapeHtml(recipeOutcomeText(r, items))}</td>
        <td>${ings || '<span class="admin-form-hint">none</span>'}</td>
        <td>${r.stationTypeIds?.length ? escapeHtml(r.stationTypeIds.map(id => tileTypes[id]?.name ?? id).join(', ')) : '<span class="admin-form-hint">anywhere</span>'}</td>
        <td>${r.requiredCraftLevel ?? '—'}</td>
        <td>${r.durationSeconds}s</td>
        <td>${r.xpReward ?? 0}</td>
        ${actions}
      </tr>`;
    }).join('');

    const addBtn = readOnly ? '' : '<button class="admin-btn" id="recipe-add-btn">+ Add Recipe</button>';
    const actionsHeader = readOnly ? '' : '<th>Actions</th>';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Recipes <span class="admin-count-badge">${recipes.length}</span></h2>
          ${addBtn}
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Class</th><th>Result</th><th>Ingredients</th><th>Started in</th><th>Craft Lv</th><th>Duration</th><th>XP</th>${actionsHeader}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#recipe-add-btn')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.recipe-edit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const recipe = (ctx.getDisplayContent()?.recipes ?? {})[btn.dataset.id!];
        if (recipe) this.openForm(recipe, ctx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.recipe-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deleteRecipe(ctx, btn.dataset.id!));
    });
  }

  openEntry(id: string, ctx: AdminContext): void {
    const entry = ctx.getDisplayContent()?.recipes?.[id];
    if (entry && !ctx.isReadOnly()) this.openForm(entry, ctx);
  }

  private openForm(recipe: RecipeDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const isNew = !recipe;
    const r: RecipeDefinition = recipe ?? {
      id: '',
      name: '',
      description: '',
      classRestriction: [],
      durationSeconds: 60,
      xpReward: 10,
      ingredients: [{ itemId: '', quantity: 1 }],
      result: { itemId: '', quantity: 1 },
    };

    const items = Object.values(content.items)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const itemOption = (selectedId: string) => items.map(item =>
      `<option value="${escapeHtml(item.id)}" ${item.id === selectedId ? 'selected' : ''}>${escapeHtml(item.name)}</option>`
    ).join('');

    const classChecks = ALL_CLASS_NAMES.map(c => {
      const checked = (r.classRestriction ?? []).includes(c) ? 'checked' : '';
      return `<label class="admin-checkbox"><input type="checkbox" class="rcf-class" value="${c}" ${checked}> ${c}</label>`;
    }).join('');

    const ingredientRow = (idx: number, ing: RecipeIngredient) => `
      <div class="admin-form-row rcf-ing-row" data-idx="${idx}">
        <select class="rcf-ing-item" style="flex:1">${itemOption(ing.itemId)}</select>
        <label>Qty <input type="number" class="rcf-ing-qty" value="${ing.quantity}" min="1" style="width:70px"></label>
        <button type="button" class="admin-btn admin-btn-sm admin-btn-danger rcf-ing-remove">×</button>
      </div>
    `;

    const ingredientsHtml = r.ingredients.map((ing, i) => ingredientRow(i, ing)).join('');
    const result = r.result ?? { itemId: '', quantity: 1 };
    const enhance: EnhanceSpec = r.enhance ?? { action: 'upgrade', toLevel: 1 };
    const isEnhance = !!r.enhance;
    const actionOptions = ENHANCE_ACTIONS.map(a =>
      `<option value="${a}" ${a === enhance.action ? 'selected' : ''}>${escapeHtml(ENHANCE_ACTION_LABELS[a])}</option>`).join('');
    const materialChecks = ITEM_MATERIALS.map(m => {
      const checked = (enhance.materials ?? []).includes(m) ? 'checked' : '';
      return `<label class="admin-checkbox"><input type="checkbox" class="rcf-material" value="${m}" ${checked}> ${m}</label>`;
    }).join('');

    const chosen = r.stationTypeIds ?? [];
    const types = content.tileTypes ?? {};
    const stationChecks = [
      ...Object.values(types).filter(type => chosen.includes(type.id) || isTileTraversable(type.id, type))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        .map(type => ({ id: type.id, label: `${type.icon} ${type.name}${isTileTraversable(type.id, type) ? '' : ' (can\'t be walked into)'}` })),
      ...chosen.filter(id => !types[id]).map(id => ({ id, label: `${id} (missing)` })),
    ].map(({ id, label }) =>
      `<label class="admin-checkbox"><input type="checkbox" class="rcf-station" value="${escapeHtml(id)}" ${chosen.includes(id) ? 'checked' : ''}> ${escapeHtml(label)}</label>`).join('');

    const bodyHtml = `
      <input type="hidden" id="rcf-id" value="${escapeHtml(r.id)}">
      <div class="admin-form-grid">
        <label>Name<input type="text" id="rcf-name" value="${escapeHtml(r.name)}"></label>
        <label>Duration (sec)<input type="number" id="rcf-duration" value="${r.durationSeconds}" min="1"></label>
        <label>Required Level<input type="number" id="rcf-required-level" value="${r.requiredLevel ?? ''}" min="1" placeholder="None"></label>
        <label>XP Reward<input type="number" id="rcf-xp" value="${r.xpReward ?? 0}" min="0"></label>
        <label>Required Craft Level<input type="number" id="rcf-craft-level" value="${r.requiredCraftLevel ?? ''}" min="1" placeholder="Always succeeds"></label>
        <label>Kind<select id="rcf-kind">
          <option value="make" ${isEnhance ? '' : 'selected'}>Makes an item</option>
          <option value="enhance" ${isEnhance ? 'selected' : ''}>Works on an item</option>
        </select></label>
      </div>
      <label class="admin-checkbox"><input type="checkbox" id="rcf-must-learn" ${r.mustLearn ? 'checked' : ''}> Must be learned (from a recipe scroll or a quest reward). Town artisans can always do it.</label>
      <p class="admin-form-hint">Success chance from the worker's craft level: equal 10%, +1 25%, +2 50%, +3 or more 100%. A failure uses up the materials, never the gear.</p>
      <label>Description<textarea id="rcf-description" rows="2" placeholder="Flavor text shown on the recipe card.">${escapeHtml(r.description ?? '')}</textarea></label>
      <fieldset class="admin-form-fieldset">
        <legend>Class restriction <span class="admin-form-hint">(none = anyone can craft)</span></legend>
        <div class="admin-checkbox-row">${classChecks}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Started in <span class="admin-form-hint">(none = anywhere, up to ${MAX_STATION_TYPES} tile types)</span></legend>
        <p class="admin-form-hint">The player must stand in a room of one of these types when they queue the job, and can walk on while it runs. Town artisans don't need it.</p>
        <div class="admin-checklist">${stationChecks}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Ingredients</legend>
        <div id="rcf-ings">${ingredientsHtml}</div>
        <button type="button" class="admin-btn admin-btn-sm" id="rcf-ing-add">+ Add ingredient</button>
      </fieldset>
      <fieldset class="admin-form-fieldset" id="rcf-result-set" ${isEnhance ? 'hidden' : ''}>
        <legend>Result</legend>
        <div class="admin-form-row">
          <select id="rcf-result-item" style="flex:1">${itemOption(result.itemId)}</select>
          <label>Qty <input type="number" id="rcf-result-qty" value="${result.quantity}" min="1" style="width:70px"></label>
        </div>
      </fieldset>
      <fieldset class="admin-form-fieldset" id="rcf-enhance-set" ${isEnhance ? '' : 'hidden'}>
        <legend>Enhancement <span class="admin-form-hint">(works on an item the player picks from their bags)</span></legend>
        <div class="admin-form-row">
          <label>Action <select id="rcf-enhance-action">${actionOptions}</select></label>
          <label class="rcf-upgrade-only">Upgrades to + <input type="number" id="rcf-enhance-level" value="${enhance.toLevel ?? 1}" min="1" max="${MAX_UPGRADE_LEVEL}" style="width:60px"></label>
        </div>
        <div class="admin-checkbox-row rcf-upgrade-only"><span class="admin-form-hint">Materials (none = any):</span> ${materialChecks}</div>
      </fieldset>
      <div class="admin-modal-actions">
        <button class="admin-btn" id="rcf-save" type="button">${isNew ? 'Add' : 'Save'}</button>
        <button class="admin-btn admin-btn-secondary" id="rcf-cancel" type="button">Cancel</button>
      </div>
    `;
    const modal = openModal({
      title: isNew ? 'Add Recipe' : `Edit: ${r.name}`,
      bodyHtml,
      width: '640px',
    });
    const root = modal.body;

    const ingsContainer = root.querySelector<HTMLElement>('#rcf-ings')!;
    const renumber = () => {
      ingsContainer.querySelectorAll<HTMLElement>('.rcf-ing-row').forEach((el, i) => { el.dataset.idx = String(i); });
    };
    const wireRowRemove = (row: HTMLElement) => {
      row.querySelector<HTMLButtonElement>('.rcf-ing-remove')?.addEventListener('click', () => {
        row.remove();
        renumber();
      });
    };
    ingsContainer.querySelectorAll<HTMLElement>('.rcf-ing-row').forEach(wireRowRemove);

    root.querySelector<HTMLButtonElement>('#rcf-ing-add')?.addEventListener('click', () => {
      const idx = ingsContainer.querySelectorAll('.rcf-ing-row').length;
      const wrapper = document.createElement('div');
      wrapper.innerHTML = ingredientRow(idx, { itemId: items[0]?.id ?? '', quantity: 1 });
      const newRow = wrapper.firstElementChild as HTMLElement;
      ingsContainer.appendChild(newRow);
      wireRowRemove(newRow);
    });

    const kindSelect = root.querySelector<HTMLSelectElement>('#rcf-kind')!;
    const actionSelect = root.querySelector<HTMLSelectElement>('#rcf-enhance-action')!;
    const syncKind = () => {
      const enhancing = kindSelect.value === 'enhance';
      root.querySelector<HTMLElement>('#rcf-result-set')!.hidden = enhancing;
      root.querySelector<HTMLElement>('#rcf-enhance-set')!.hidden = !enhancing;
      root.querySelectorAll<HTMLElement>('.rcf-upgrade-only').forEach(el => { el.hidden = actionSelect.value !== 'upgrade'; });
    };
    kindSelect.addEventListener('change', syncKind);
    actionSelect.addEventListener('change', syncKind);
    syncKind();

    root.querySelector('#rcf-cancel')?.addEventListener('click', modal.close);
    root.querySelector('#rcf-save')?.addEventListener('click', () => this.saveForm(root, ctx, modal.close));
  }

  private async saveForm(root: HTMLElement, ctx: AdminContext, close: () => void): Promise<void> {
    const existingId = (root.querySelector('#rcf-id') as HTMLInputElement).value.trim();
    const name = (root.querySelector('#rcf-name') as HTMLInputElement).value.trim();
    const description = (root.querySelector('#rcf-description') as HTMLTextAreaElement).value.trim();
    const durationSeconds = parseInt((root.querySelector('#rcf-duration') as HTMLInputElement).value);
    const requiredLevel = parseInt((root.querySelector('#rcf-required-level') as HTMLInputElement).value);
    const xpReward = parseInt((root.querySelector('#rcf-xp') as HTMLInputElement).value) || 0;
    const requiredCraftLevel = parseInt((root.querySelector('#rcf-craft-level') as HTMLInputElement).value);
    const resultItemId = (root.querySelector('#rcf-result-item') as HTMLSelectElement).value;
    const resultQty = parseInt((root.querySelector('#rcf-result-qty') as HTMLInputElement).value);
    const enhancing = (root.querySelector('#rcf-kind') as HTMLSelectElement).value === 'enhance';

    if (!name) { alert('Name is required.'); return; }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) { alert('Duration must be > 0.'); return; }
    if (!enhancing && !resultItemId) { alert('Result item is required.'); return; }
    if (!enhancing && (!Number.isFinite(resultQty) || resultQty <= 0)) { alert('Result quantity must be > 0.'); return; }

    let enhance: EnhanceSpec | undefined;
    if (enhancing) {
      const action = (root.querySelector('#rcf-enhance-action') as HTMLSelectElement).value as EnhanceAction;
      enhance = { action };
      if (action === 'upgrade') {
        const toLevel = parseInt((root.querySelector('#rcf-enhance-level') as HTMLInputElement).value);
        if (!Number.isInteger(toLevel) || toLevel < 1 || toLevel > MAX_UPGRADE_LEVEL) {
          alert(`Upgrade level must be 1 to ${MAX_UPGRADE_LEVEL}.`);
          return;
        }
        enhance.toLevel = toLevel;
        const materials: ItemMaterial[] = [];
        root.querySelectorAll<HTMLInputElement>('.rcf-material:checked').forEach(cb => materials.push(cb.value as ItemMaterial));
        if (materials.length > 0) enhance.materials = materials;
      }
    }

    const ingredients: RecipeIngredient[] = [];
    root.querySelectorAll<HTMLElement>('.rcf-ing-row').forEach(row => {
      const itemId = (row.querySelector('.rcf-ing-item') as HTMLSelectElement).value;
      const qty = parseInt((row.querySelector('.rcf-ing-qty') as HTMLInputElement).value);
      if (itemId && Number.isFinite(qty) && qty > 0) {
        ingredients.push({ itemId, quantity: qty });
      }
    });
    if (!enhancing && ingredients.length === 0) { alert('At least one ingredient is required.'); return; }

    const classRestriction: string[] = [];
    root.querySelectorAll<HTMLInputElement>('.rcf-class:checked').forEach(cb => classRestriction.push(cb.value));

    const stationTypeIds = [...root.querySelectorAll<HTMLInputElement>('.rcf-station:checked')].map(cb => cb.value);
    if (stationTypeIds.length > MAX_STATION_TYPES) { alert(`Pick at most ${MAX_STATION_TYPES} tile types to start it in.`); return; }

    const id = existingId || crypto.randomUUID();
    const recipeDef: RecipeDefinition = {
      id,
      name,
      description: description || undefined,
      classRestriction: classRestriction.length > 0 ? classRestriction : undefined,
      requiredLevel: Number.isFinite(requiredLevel) && requiredLevel > 1 ? requiredLevel : undefined,
      requiredCraftLevel: Number.isFinite(requiredCraftLevel) && requiredCraftLevel >= 1 ? requiredCraftLevel : undefined,
      durationSeconds,
      xpReward,
      ingredients,
      ...((root.querySelector('#rcf-must-learn') as HTMLInputElement).checked ? { mustLearn: true } : {}),
      ...(stationTypeIds.length > 0 ? { stationTypeIds } : {}),
      ...(enhance ? { enhance } : { result: { itemId: resultItemId, quantity: resultQty } }),
    };

    try {
      const data = await putAdmin<{ recipes: Record<string, RecipeDefinition> }>(
        `/api/admin/recipes/${encodeURIComponent(id)}${ctx.versionQueryParam()}`, recipeDef);
      ctx.patchVersionContent({ recipes: data.recipes });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteRecipe(ctx: AdminContext, id: string): Promise<void> {
    const recipe = (ctx.getDisplayContent()?.recipes ?? {})[id];
    if (!recipe) return;
    if (!confirm(`Delete recipe "${recipe.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ recipes: Record<string, RecipeDefinition> }>(
        `/api/admin/recipes/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ recipes: data.recipes });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
