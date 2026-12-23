import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { CosmeticDefinition, DiceTable, HenchmanDefinition, ItemDefinition, RecipeDefinition, ReputationRequirement, ShopDefinition, ShopItem, ShopService } from '@idle-party-rpg/shared';
import { ARTISAN_MAX_UPGRADE, COSMETIC_KIND_INFO, isSoldCosmetic, BUYBACK_PERCENT_RANGE, ENHANCE_ACTION_LABELS, MARKUP_PERCENT_RANGE, markupPrice, shopPriceProblems, MAX_DICE_STAKES, diceLossPer100, diceTableProblems } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue, putAdmin, deleteAdmin } from '../api';
import { openModal } from '../components/Modal';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { byName, gateOptions, readGate } from '../components/FactionFields';
import { targetOptions } from '../components/TargetOptions';

type FormContent = Pick<NonNullable<ReturnType<AdminContext['getDisplayContent']>>, 'items' | 'recipes' | 'cosmetics' | 'factions'>;
type ShopPercent = 'markupPercent' | 'buybackPercent';

export const SHOP_PERCENT_FIELDS: Readonly<Record<ShopPercent, { label: string; hint: string; min: number; max: number }>> = {
  markupPercent: { label: 'Markup (percent)', hint: "Price of every item left without one, as a percent of its value. Empty, those items cost their value.", ...MARKUP_PERCENT_RANGE },
  buybackPercent: { label: 'Buyback (percent)', hint: "What selling in this shop's room pays, as a percent of an item's value. It only counts when it is more than selling pays elsewhere.", ...BUYBACK_PERCENT_RANGE },
};
const SHOP_PERCENTS = Object.keys(SHOP_PERCENT_FIELDS) as ShopPercent[];

function percentFieldHtml(key: ShopPercent, value: number | undefined): string {
  const { label, hint, min, max } = SHOP_PERCENT_FIELDS[key];
  return `<label>${escapeHtml(label)}<input type="number" id="shf-${key}" min="${min}" max="${max}" step="1" value="${escapeValue(value)}"><span class="admin-form-hint">${escapeHtml(hint)} From ${min} to ${max}.</span></label>`;
}

/** NaN for text that isn't a number, which the input itself reports as empty. */
function readNumber(input: HTMLInputElement): number | undefined {
  const typed = input.value.trim();
  if (input.validity.badInput) return NaN;
  return typed === '' ? undefined : Number(typed);
}

function readPercent(root: ParentNode, key: ShopPercent): number | undefined {
  return readNumber(root.querySelector<HTMLInputElement>(`#shf-${key}`)!);
}

const DICE_NUMBERS = {
  dailyStakeLimit: { label: 'Most a player can stake a day', hint: 'In gold, counted over every table. A day starts at 00:00 UTC.', step: '1' },
  evenPays: { label: 'Under 7 and Over 7 pay', hint: 'What a win gives back in all, for each gold staked. Below 2.28.', step: '0.01' },
  sevenPays: { label: 'Exactly 7 pays', hint: 'The same for Exactly 7. Below 5.70.', step: '0.01' },
} as const;
type DiceNumber = keyof typeof DICE_NUMBERS;
const DICE_NUMBER_KEYS = Object.keys(DICE_NUMBERS) as DiceNumber[];
const NEW_DICE_PAYS: Partial<DiceTable> = { evenPays: 2, sevenPays: 5 };

function diceFormHtml(table: DiceTable | undefined): string {
  const shown = table ?? NEW_DICE_PAYS;
  return `
    <div class="admin-form-hint">A game of two dice, for gold only. Players lose gold on average, and see the odds first. It is simulated gambling, so check the rules and age limits where your game is offered before you add one.</div>
    <label class="admin-checkbox"><input type="checkbox" id="shf-dice" ${table ? 'checked' : ''}> This shop has a dice table</label>
    <div class="admin-form-grid" id="shf-dice-fields">
      <label>Stakes<input type="text" id="shf-dice-stakes" inputmode="numeric" value="${escapeHtml((shown.stakes ?? []).join(', '))}" placeholder="5, 20, 100"><span class="admin-form-hint">Up to ${MAX_DICE_STAKES} amounts of gold, smallest first, with commas between.</span></label>
      ${DICE_NUMBER_KEYS.map(key => `<label>${DICE_NUMBERS[key].label}<input type="number" id="shf-dice-${key}" min="1" step="${DICE_NUMBERS[key].step}" value="${escapeValue(shown[key])}"><span class="admin-form-hint">${DICE_NUMBERS[key].hint}</span></label>`).join('')}
      <span class="admin-form-hint" id="shf-dice-note" role="status"></span>
    </div>`;
}

function readDice(root: ParentNode): DiceTable | undefined {
  if (!root.querySelector<HTMLInputElement>('#shf-dice')!.checked) return undefined;
  const typed = root.querySelector<HTMLInputElement>('#shf-dice-stakes')!.value.trim();
  const numbers = Object.fromEntries(DICE_NUMBER_KEYS.map(key => [key, readNumber(root.querySelector<HTMLInputElement>(`#shf-dice-${key}`)!) ?? NaN]));
  const stakes = typed === '' ? [] : typed.split(',').map(part => (part.trim() === '' ? NaN : Number(part)));
  return { stakes, ...numbers } as DiceTable;
}

function diceInLabels(problem: string): string {
  const labels: Record<string, string> = { stakes: 'Stakes', ...Object.fromEntries(DICE_NUMBER_KEYS.map(key => [key, DICE_NUMBERS[key].label])) };
  return problem.replace(/(?:diceTable\.)?\b(stakes|dailyStakeLimit|evenPays|sevenPays)\b/g, (found, key: string) => (found === 'stakes' ? found : `"${labels[key]}"`));
}

function wireDice(root: HTMLElement): void {
  const fields = root.querySelector<HTMLElement>('#shf-dice-fields')!;
  const show = (): void => {
    const table = readDice(root);
    fields.style.display = table ? '' : 'none';
    if (!table) return;
    const problems = diceTableProblems(table);
    root.querySelector('#shf-dice-note')!.textContent = problems.length > 0
      ? problems.map(diceInLabels).join(' ')
      : `Of every 100 gold staked, players lose about ${diceLossPer100('under', table.evenPays)} on Under 7 or Over 7 and ${diceLossPer100('seven', table.sevenPays)} on Exactly 7.`;
  };
  root.querySelector('#shf-dice')!.addEventListener('change', show);
  fields.addEventListener('input', show);
  show();
}

type GoodsKind = 'item' | 'cosmetic';
const goodsKey = (kind: GoodsKind, id: string): string => `${kind}:${id}`;

function goodsGateRowHtml(key: string, required: ReputationRequirement | undefined, { items, cosmetics, factions }: FormContent): string {
  const goods = [
    ...Object.values(items).sort(byName).map(({ id, name }) => ({ id: goodsKey('item', id), label: name, group: 'Items' })),
    ...Object.values(cosmetics ?? {}).filter(isSoldCosmetic).sort(byName).map(({ id, name }) => ({ id: goodsKey('cosmetic', id), label: name, group: 'Dyes and companions' })),
  ];
  return `
      <div class="admin-form-row shf-gate-row">
        <select class="shf-gate-goods" aria-label="Goods">${targetOptions(goods, key)}</select>
        <select class="shf-gate-tier" aria-label="Needs">${gateOptions(factions, required)}</select>
        <button type="button" class="admin-btn admin-btn-sm admin-btn-danger shf-gate-remove" aria-label="Remove">×</button>
      </div>`;
}

function gatesHtml(shop: ShopDefinition, content: FormContent): string {
  const lines = [
    ...shop.inventory.map(({ itemId, requiredReputation }) => ({ key: goodsKey('item', itemId), requiredReputation })),
    ...(shop.cosmetics ?? []).map(({ cosmeticId, requiredReputation }) => ({ key: goodsKey('cosmetic', cosmeticId), requiredReputation })),
  ].filter(({ requiredReputation }) => requiredReputation);
  const gated = shop.requiredReputation ?? shop.diceTable?.requiredReputation ?? lines[0];
  if (!gated && Object.keys(content.factions ?? {}).length === 0) return '';
  return `
      <fieldset class="admin-form-fieldset" id="shf-gates">
        <legend>Faction standing</legend>
        <div class="admin-form-hint">Players see what they can't buy yet, and what it needs. Hires and selling are always open.</div>
        <div class="admin-form-grid">
          <label>Everything here needs<select id="shf-gate-shop">${gateOptions(content.factions, shop.requiredReputation)}</select></label>
          <label>The dice table needs<select id="shf-gate-dice">${gateOptions(content.factions, shop.diceTable?.requiredReputation)}</select></label>
        </div>
        <div id="shf-gate-list">${lines.map(({ key, requiredReputation }) => goodsGateRowHtml(key, requiredReputation, content)).join('')}</div>
        <button type="button" class="admin-btn admin-btn-sm" id="shf-add-gate">+ One item, dye or companion</button>
      </fieldset>`;
}

function wireGates(root: HTMLElement, content: FormContent): void {
  root.querySelector('#shf-gates')?.addEventListener('click', ({ target }) => {
    const button = target as HTMLElement;
    if (button.id === 'shf-add-gate') root.querySelector('#shf-gate-list')!.insertAdjacentHTML('beforeend', goodsGateRowHtml('', undefined, content));
    else if (button.closest('.shf-gate-remove')) button.closest('.shf-gate-row')!.remove();
  });
}

function readGoodsGates(root: ParentNode): Map<string, ReputationRequirement> {
  const gates = new Map<string, ReputationRequirement>();
  for (const row of root.querySelectorAll('.shf-gate-row')) {
    const required = readGate(row.querySelector<HTMLSelectElement>('.shf-gate-tier')!.value);
    const key = row.querySelector<HTMLSelectElement>('.shf-gate-goods')!.value;
    if (key && required) gates.set(key, required);
  }
  return gates;
}

/** Puts the gates read from the form on what the shop sells, and names the goods it doesn't sell. */
function applyGates(root: ParentNode, shop: ShopDefinition, { items, cosmetics = {} }: FormContent): string[] {
  const gates = readGoodsGates(root);
  const gateOf = (selector: string): ReputationRequirement | undefined => readGate(root.querySelector<HTMLSelectElement>(selector)?.value ?? '');
  const put = (line: { requiredReputation?: ReputationRequirement }, required: ReputationRequirement | undefined): void => {
    if (required) line.requiredReputation = required;
  };
  const take = (key: string): ReputationRequirement | undefined => {
    const required = gates.get(key);
    gates.delete(key);
    return required;
  };
  put(shop, gateOf('#shf-gate-shop'));
  if (shop.diceTable) put(shop.diceTable, gateOf('#shf-gate-dice'));
  for (const line of shop.inventory) put(line, take(goodsKey('item', line.itemId)));
  for (const line of shop.cosmetics ?? []) put(line, take(goodsKey('cosmetic', line.cosmeticId)));
  return [...gates.keys()].map((key) => {
    const id = key.slice(key.indexOf(':') + 1);
    return `"${(key.startsWith('item:') ? items : cosmetics)[id]?.name ?? id}" needs standing, but this shop doesn't sell it.`;
  });
}

function cosmeticRowHtml({ id, name, kind }: CosmeticDefinition, price: number | undefined): string {
  return `
    <div class="admin-shop-row">
      <label class="admin-checkbox">
        <input type="checkbox" class="shf-cosmetic-check" value="${escapeHtml(id)}" ${price !== undefined ? 'checked' : ''}>
        ${escapeHtml(name)} <span class="admin-form-hint">${escapeHtml(COSMETIC_KIND_INFO[kind]?.label ?? kind)}</span>
      </label>
      <label>Price <input type="number" class="shf-cosmetic-price" data-cosmetic-id="${escapeHtml(id)}" value="${escapeValue(price)}" min="1"></label>
    </div>`;
}

export class ShopsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const shops = Object.values(content.shops ?? {});
    const readOnly = ctx.isReadOnly();

    const rows = shops.map(s => {
      const actions = readOnly
        ? `<td class="admin-actions-cell"><button class="admin-btn admin-btn-sm shop-view-btn" data-id="${s.id}">View</button></td>`
        : `<td class="admin-actions-cell">
            <button class="admin-btn admin-btn-sm shop-edit-btn" data-id="${s.id}">Edit</button>
            <button class="admin-btn admin-btn-sm admin-btn-danger shop-delete-btn" data-id="${s.id}">Del</button>
          </td>`;
      return `<tr><td>${escapeHtml(s.name)}</td><td>${s.inventory.length}</td><td>${s.services?.length ?? 0}</td><td>${s.cosmetics?.length ?? 0}</td><td>${s.diceTable ? 'Yes' : ''}</td>${actions}</tr>`;
    }).join('');

    const addBtn = readOnly ? '' : '<button class="admin-btn" id="shop-add-btn">+ Add Shop</button>';
    const actionsHeader = '<th>Actions</th>';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Shops <span class="admin-count-badge">${shops.length}</span></h2>
          ${addBtn}
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Items</th><th>Services</th><th>Cosmetics</th><th>Dice</th>${actionsHeader}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#shop-add-btn')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.shop-edit-btn, .shop-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const shop = (ctx.getDisplayContent()?.shops ?? {})[btn.dataset.id!];
        if (shop) this.openForm(shop, ctx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.shop-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deleteShop(ctx, btn.dataset.id!));
    });
  }

  openEntry(id: string, ctx: AdminContext): void {
    const entry = ctx.getDisplayContent()?.shops?.[id];
    if (entry) this.openForm(entry, ctx);
  }

  private openForm(shop: ShopDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const isNew = !shop;
    const readOnly = ctx.isReadOnly();
    const s: ShopDefinition = shop ?? { id: '', name: '', inventory: [] };
    // Alphabetize items by name (case-insensitive) so the inventory list is easy to scan.
    const items = Object.values(content.items)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const priceMap = new Map<string, number | undefined>();
    const inShop = new Set<string>();
    for (const si of s.inventory) { priceMap.set(si.itemId, si.price); inShop.add(si.itemId); }

    const henchmen = Object.values(content.henchmen ?? {})
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const forHire = new Set(s.henchmanIds ?? []);
    const henchmanRows = henchmen.length > 0
      ? henchmen.map(h => this.henchmanChecklistRowHtml(h, forHire.has(h.id))).join('')
      : '<div class="admin-form-hint">No henchmen defined yet. Create some on the Henchmen tab.</div>';

    const servicePrice = new Map((s.services ?? []).map(sv => [sv.recipeId, sv.price]));
    const enhanceRecipes = Object.values(content.recipes ?? {})
      .filter(r => !!r.enhance)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const serviceRows = enhanceRecipes.length > 0
      ? enhanceRecipes.map(r => this.serviceRowHtml(r, servicePrice.get(r.id))).join('')
      : '<div class="admin-form-hint">No enhancement recipes yet. Add one on the Recipes tab (Kind: Works on an item).</div>';

    const cosmeticPrice = new Map((s.cosmetics ?? []).map(line => [line.cosmeticId, line.price]));
    const cosmeticRows = Object.values(content.cosmetics ?? {})
      .filter(cosmetic => isSoldCosmetic(cosmetic) || cosmeticPrice.has(cosmetic.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .map(cosmetic => cosmeticRowHtml(cosmetic, cosmeticPrice.get(cosmetic.id)))
      .join('') || '<div class="admin-form-hint">No dyes or companions yet. Add one on the Cosmetics tab.</div>';

    const itemRows = items.map(item => {
      const checked = inShop.has(item.id);
      return `
        <div class="admin-shop-row" data-item-name="${escapeHtml(item.name.toLowerCase())}">
          <label class="admin-checkbox">
            <input type="checkbox" class="shf-item-check" value="${item.id}" ${checked ? 'checked' : ''}>
            ${escapeHtml(item.name)}
          </label>
          <label>Price <input type="number" class="shf-item-price" data-item-id="${item.id}" value="${escapeValue(priceMap.get(item.id))}" min="0"></label>
        </div>
      `;
    }).join('');

    const formHtml = `
      <input type="hidden" id="shf-id" value="${escapeHtml(s.id)}">
      <div class="admin-form-grid">
        <label>Name<input type="text" id="shf-name" value="${escapeHtml(s.name)}"></label>
        ${SHOP_PERCENTS.map(key => percentFieldHtml(key, s[key])).join('')}
      </div>
      <fieldset class="admin-form-fieldset">
        <legend>Inventory</legend>
        <div class="admin-form-hint">Leave a price empty to charge the one shown in grey.</div>
        <div class="admin-checklist-toolbar" id="shf-own-prices">
          <span class="admin-form-hint" role="status"></span>
          <button class="admin-btn admin-btn-sm admin-btn-secondary" type="button">Clear these prices</button>
        </div>
        <div class="admin-checklist-toolbar">
          <input type="search" id="shf-item-search" placeholder="Search items…" autocomplete="off">
          <label class="admin-checkbox">
            <input type="checkbox" id="shf-show-stocked-only">
            Show only stocked
          </label>
          <span id="shf-item-count" class="admin-form-hint"></span>
        </div>
        <div class="admin-checklist admin-checklist-tall" id="shf-item-list">${itemRows}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Artisan services</legend>
        <div class="admin-form-hint">The shop's artisan does this work for gold, for any class, at 50% success. Artisans only upgrade to +${ARTISAN_MAX_UPGRADE} and only open an item's first socket.</div>
        <div class="admin-checklist" id="shf-service-list">${serviceRows}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Dyes and companions</legend>
        <div class="admin-form-hint">Each player buys one once and keeps it. They change nothing but looks.</div>
        <div class="admin-checklist" id="shf-cosmetic-list">${cosmeticRows}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Dice table</legend>
        ${diceFormHtml(s.diceTable)}
      </fieldset>
      ${gatesHtml(s, content)}
      <fieldset class="admin-form-fieldset">
        <legend>Henchmen for hire <span id="shf-hench-count" class="admin-form-hint"></span></legend>
        <div class="admin-form-hint">Players hire these from this shop's room; the hire lasts until the party leaves the map.</div>
        <div class="admin-checklist-toolbar">
          <input type="search" id="shf-hench-search" placeholder="Search henchmen…" autocomplete="off">
        </div>
        <div class="admin-checklist" id="shf-hench-list">${henchmanRows}</div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Artwork</legend>
        ${renderArtworkSection({ kind: 'shop', id: s.id })}
      </fieldset>
    `;
    const actionsHtml = readOnly
      ? `<div class="admin-modal-actions admin-modal-actions-readonly">
          <span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>
          <button class="admin-btn admin-btn-secondary" id="shf-cancel" type="button">Close</button>
        </div>`
      : `<div class="admin-modal-actions">
          <button class="admin-btn" id="shf-save" type="button">${isNew ? 'Add' : 'Save'}</button>
          <button class="admin-btn admin-btn-secondary" id="shf-cancel" type="button">Cancel</button>
        </div>`;
    const bodyHtml = readOnly
      ? `<fieldset class="admin-form-readonly-wrap" disabled>${formHtml}</fieldset>${actionsHtml}`
      : `${formHtml}${actionsHtml}`;
    const titlePrefix = isNew ? 'Add' : (readOnly ? 'View' : 'Edit');
    const modal = openModal({
      title: isNew ? 'Add Shop' : `${titlePrefix}: ${s.name}`,
      bodyHtml,
      width: '720px',
    });
    const root = modal.body;

    this.wireItemFilter(root);
    this.wireHenchmanFilter(root);
    this.wireComputedPrices(root, content.items);
    wireDice(root);
    wireGates(root, content);
    wireArtworkSection(root, { kind: 'shop', id: s.id });

    root.querySelector('#shf-cancel')?.addEventListener('click', modal.close);
    root.querySelector('#shf-save')?.addEventListener('click', () => this.saveForm(root, content, ctx, modal.close));
  }

  private wireComputedPrices(root: HTMLElement, items: Record<string, ItemDefinition>): void {
    const { min, max } = MARKUP_PERCENT_RANGE;
    const ownPrices = root.querySelector<HTMLElement>('#shf-own-prices')!;
    const stocked = (): HTMLInputElement[] => [...root.querySelectorAll<HTMLElement>('#shf-item-list .admin-shop-row')]
      .filter(row => row.querySelector<HTMLInputElement>('.shf-item-check')!.checked)
      .map(row => row.querySelector<HTMLInputElement>('.shf-item-price')!);
    const showOwnPrices = (): void => {
      const lines = stocked();
      const own = lines.filter(input => readNumber(input) !== undefined).length;
      ownPrices.style.display = own > 0 && readPercent(root, 'markupPercent') !== undefined ? '' : 'none';
      ownPrices.querySelector('span')!.textContent = `Stocked items with a price of their own, which the markup doesn't change: ${own} of ${lines.length}.`;
    };
    const apply = (): void => {
      const markup = readPercent(root, 'markupPercent') ?? 100;
      const usable = markup >= min && markup <= max;
      for (const input of root.querySelectorAll<HTMLInputElement>('.shf-item-price')) {
        input.placeholder = usable ? String(markupPrice(items[input.dataset.itemId!], markup)) : '';
      }
      showOwnPrices();
    };
    root.querySelector('#shf-markupPercent')!.addEventListener('input', apply);
    root.querySelector('#shf-item-list')!.addEventListener('input', showOwnPrices);
    ownPrices.querySelector('button')!.addEventListener('click', () => {
      for (const input of stocked()) input.value = '';
      showOwnPrices();
    });
    apply();
  }

  private wireItemFilter(root: HTMLElement): void {
    const search = root.querySelector<HTMLInputElement>('#shf-item-search');
    const stockedOnly = root.querySelector<HTMLInputElement>('#shf-show-stocked-only');
    const list = root.querySelector<HTMLElement>('#shf-item-list');
    const countEl = root.querySelector<HTMLElement>('#shf-item-count');
    if (!list) return;

    const apply = () => {
      const q = (search?.value ?? '').trim().toLowerCase();
      const onlyStocked = stockedOnly?.checked ?? false;
      let shown = 0;
      let total = 0;
      list.querySelectorAll<HTMLElement>('.admin-shop-row').forEach(row => {
        total++;
        const name = row.dataset.itemName ?? '';
        const checked = row.querySelector<HTMLInputElement>('.shf-item-check')?.checked ?? false;
        const matchesQuery = !q || name.includes(q);
        const matchesStock = !onlyStocked || checked;
        const visible = matchesQuery && matchesStock;
        row.style.display = visible ? '' : 'none';
        if (visible) shown++;
      });
      if (countEl) countEl.textContent = shown === total ? `${total} items` : `${shown} of ${total}`;
    };

    search?.addEventListener('input', apply);
    stockedOnly?.addEventListener('change', apply);
    // Re-apply when toggling a checkbox so the "stocked only" filter updates live.
    list.addEventListener('change', e => {
      const target = e.target as HTMLElement;
      if (target.classList?.contains('shf-item-check') && stockedOnly?.checked) apply();
    });

    apply();
  }

  private serviceRowHtml(recipe: RecipeDefinition, price: number | undefined): string {
    const action = recipe.enhance ? ENHANCE_ACTION_LABELS[recipe.enhance.action] : '';
    const capped = recipe.enhance?.action === 'upgrade' && (recipe.enhance.toLevel ?? 1) > ARTISAN_MAX_UPGRADE;
    const note = capped ? ' <span class="admin-form-hint">(above the artisan cap; players will be refused)</span>' : '';
    return `
      <div class="admin-shop-row">
        <label class="admin-checkbox">
          <input type="checkbox" class="shf-service-check" value="${escapeHtml(recipe.id)}" ${price !== undefined ? 'checked' : ''}>
          ${escapeHtml(recipe.name)} <span class="admin-form-hint">${escapeHtml(action)}</span>${note}
        </label>
        <label>Price <input type="number" class="shf-service-price" data-recipe-id="${escapeHtml(recipe.id)}" value="${price ?? 100}" min="0"></label>
      </div>
    `;
  }

  private henchmanChecklistRowHtml(henchman: HenchmanDefinition, checked: boolean): string {
    const haystack = `${henchman.name} ${henchman.className} ${henchman.id}`.toLowerCase();
    return `
      <label class="admin-checkbox shf-hench-row" data-henchman-search="${escapeHtml(haystack)}">
        <input type="checkbox" class="shf-hench-check" value="${escapeHtml(henchman.id)}" ${checked ? 'checked' : ''}>
        ${escapeHtml(henchman.emoji)} ${escapeHtml(henchman.name)}
        <span class="admin-form-hint">Lv ${henchman.level} · ${henchman.maxHp} HP</span>
      </label>
    `;
  }

  private wireHenchmanFilter(root: HTMLElement): void {
    const search = root.querySelector<HTMLInputElement>('#shf-hench-search');
    const list = root.querySelector<HTMLElement>('#shf-hench-list');
    const countEl = root.querySelector<HTMLElement>('#shf-hench-count');
    if (!list) return;

    const apply = () => {
      const q = (search?.value ?? '').trim().toLowerCase();
      let shown = 0;
      let total = 0;
      list.querySelectorAll<HTMLElement>('.shf-hench-row').forEach(row => {
        total++;
        const visible = !q || (row.dataset.henchmanSearch ?? '').includes(q);
        row.style.display = visible ? '' : 'none';
        if (visible) shown++;
      });
      const checked = list.querySelectorAll('.shf-hench-check:checked').length;
      if (countEl) {
        countEl.textContent = shown === total
          ? `(${checked} offered of ${total})`
          : `(${checked} offered, ${shown} of ${total} shown)`;
      }
    };

    search?.addEventListener('input', apply);
    list.addEventListener('change', apply);
    apply();
  }

  private async saveForm(root: HTMLElement, content: FormContent, ctx: AdminContext, close: () => void): Promise<void> {
    const { items, recipes = {}, cosmetics: allCosmetics = {} } = content;
    const existingId = (root.querySelector('#shf-id') as HTMLInputElement).value.trim();
    const name = (root.querySelector('#shf-name') as HTMLInputElement).value.trim();
    if (!name) { alert('Name is required.'); return; }
    const id = existingId || crypto.randomUUID();

    const markupPercent = readPercent(root, 'markupPercent');
    const buybackPercent = readPercent(root, 'buybackPercent');
    const inventory: ShopItem[] = [];
    root.querySelectorAll<HTMLInputElement>('.shf-item-check').forEach(cb => {
      if (cb.checked) {
        const itemId = cb.value;
        const priceInput = root.querySelector(`.shf-item-price[data-item-id="${itemId}"]`) as HTMLInputElement;
        const price = readNumber(priceInput);
        if (price !== undefined) inventory.push({ itemId, price: Math.trunc(price) });
        else inventory.push(markupPercent === undefined ? { itemId, price: markupPrice(items[itemId], 100) } : { itemId });
      }
    });

    const henchmanIds: string[] = [];
    root.querySelectorAll<HTMLInputElement>('.shf-hench-check').forEach(cb => {
      if (cb.checked) henchmanIds.push(cb.value);
    });

    const services: ShopService[] = [];
    const unreadServices: string[] = [];
    root.querySelectorAll<HTMLInputElement>('.shf-service-check').forEach(cb => {
      if (!cb.checked) return;
      const priceInput = root.querySelector(`.shf-service-price[data-recipe-id="${CSS.escape(cb.value)}"]`) as HTMLInputElement | null;
      if (priceInput?.validity.badInput) unreadServices.push(`The price of "${recipes[cb.value]?.name ?? cb.value}" isn't a number.`);
      const price = Math.max(0, parseInt(priceInput?.value ?? '') || 0);
      services.push({ recipeId: cb.value, price });
    });

    const cosmetics = [...root.querySelectorAll<HTMLInputElement>('.shf-cosmetic-check')].filter(cb => cb.checked).map(cb => ({
      cosmeticId: cb.value,
      price: readNumber(root.querySelector<HTMLInputElement>(`.shf-cosmetic-price[data-cosmetic-id="${CSS.escape(cb.value)}"]`)!) ?? NaN,
    }));

    const shopDef: ShopDefinition = {
      id, name, inventory,
      henchmanIds: henchmanIds.length > 0 ? henchmanIds : undefined,
      services: services.length > 0 ? services : undefined,
      cosmetics: cosmetics.length > 0 ? cosmetics : undefined,
      markupPercent, buybackPercent,
      diceTable: readDice(root),
    };
    const unsold = applyGates(root, shopDef, content);
    const problems = shopPriceProblems(shopDef);
    if (problems.length + unreadServices.length + unsold.length > 0) {
      const inLabels = (text: string): string => SHOP_PERCENTS.reduce((shown, key) => shown.replace(key, `"${SHOP_PERCENT_FIELDS[key].label}"`), text)
        .replace(/^sells (cosmetic )?'(.+)' at/, (_all, isCosmetic: string | undefined, id: string) => `"${(isCosmetic ? allCosmetics : items)[id]?.name ?? id}" is sold at`);
      alert([...problems.map(problem => inLabels(diceInLabels(problem))), ...unreadServices, ...unsold].join('\n'));
      return;
    }
    try {
      const data = await putAdmin<{ shops: Record<string, ShopDefinition> }>(
        `/api/admin/shops/${encodeURIComponent(id)}${ctx.versionQueryParam()}`, shopDef);
      ctx.patchVersionContent({ shops: data.shops });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteShop(ctx: AdminContext, id: string): Promise<void> {
    const shop = (ctx.getDisplayContent()?.shops ?? {})[id];
    if (!shop) return;
    if (!confirm(`Delete shop "${shop.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ shops: Record<string, ShopDefinition> }>(
        `/api/admin/shops/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ shops: data.shops });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
