import type {
  CommissionCrafter,
  CraftQueueState,
  EnhanceChoice,
  EnqueueError,
  ItemDefinition,
  ItemLookup,
  RecipeDefinition,
} from '@idle-party-rpg/shared';
import {
  ARTISAN_SUCCESS_CHANCE,
  ENHANCE_ACTION_LABELS,
  ENQUEUE_ERROR_TEXT,
  MAX_COMMISSION_TIP,
  canQueueRecipe,
  craftSuccessChance,
  crafterBlock,
  describeVariant,
  enhanceTargets,
  getItemEffectText,
  parseItemKey,
  resolveItemVariant,
} from '@idle-party-rpg/shared';
import { ITEM_POPUP_CLOSE_HTML } from './ItemPopup';
import { RARITY_COLORS, escapeHtml, renderItemIcon, wireRoleButtons } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { setHtml } from './render';

export type EnhancePickerMode =
  | { kind: 'self'; queue: CraftQueueState; className: string | null; level: number; craftLevel: number; knownRecipeIds: readonly string[]; roomTypeId?: string }
  | { kind: 'commission'; crafters: CommissionCrafter[]; gold: number }
  | { kind: 'artisan'; shopId: string; price: number; gold: number; queue: CraftQueueState };

export interface EnhancePickerResult {
  choice: EnhanceChoice;
  crafter?: string;
  tipGold: number;
}

export interface EnhancePickerOptions {
  recipe: RecipeDefinition;
  mode: EnhancePickerMode;
  inventory: Record<string, number>;
  itemDefs: Record<string, ItemDefinition>;
  /** Commissions only: the rooms the crafter has to be in to accept, as HTML. */
  stationHtml?: string;
  onConfirm: (result: EnhancePickerResult) => void;
}

const NOTHING_QUEUED: CraftQueueState = { activeStartedAtMs: null, jobs: [] };

export const ENHANCE_ACTION_GLYPHS: Record<string, string> = {
  upgrade: '🔨',
  open_socket: '⛏️',
  insert_gem: '💎',
  remove_gem: '🪛',
  enchant: '✨',
  remove_enchant: '🧹',
};

/** Item lookup over the client's defs; a base item only known through an owned copy borrows that copy's slot and material. */
export function clientItemLookup(itemDefs: Record<string, ItemDefinition>): ItemLookup {
  const baseOf = (id: string): ItemDefinition | undefined => itemDefs[id] ?? baseFromVariant(itemDefs, id);
  return id => itemDefs[id] ?? resolveItemVariant(id, baseOf) ?? baseOf(id);
}

function baseFromVariant(itemDefs: Record<string, ItemDefinition>, baseId: string): ItemDefinition | undefined {
  const copy = Object.values(itemDefs).find(def => def.variant?.baseId === baseId);
  if (!copy) return undefined;
  const name = (copy.variant?.upgrade ?? 0) > 0 ? copy.name.replace(/ \+\d+$/, '') : copy.name;
  return { ...copy, id: baseId, name, variant: undefined };
}

/** A readable name for any item key, even one the client has no definition for. */
export function itemKeyName(key: string, lookup: ItemLookup): string {
  const def = lookup(key);
  if (def) return def.name;
  const parts = parseItemKey(key);
  return parts ? parts.baseId.replace(/_/g, ' ') : key;
}

export function percentText(chance: number): string {
  return `${Math.round(chance * 100)}%`;
}

export function eligibleCrafters(recipe: RecipeDefinition, crafters: CommissionCrafter[]): CommissionCrafter[] {
  return crafters.filter(c => crafterBlock(recipe, c.className, c.level, c.craftLevel, c.knownRecipeIds) === null);
}

export function openEnhancePicker(options: EnhancePickerOptions): () => void {
  return new EnhancePicker(options).close;
}

class EnhancePicker {
  private overlay: HTMLElement;
  private body: HTMLElement;
  private options: EnhancePickerOptions;
  private lookup: ItemLookup;
  private targetKey: string | null = null;
  private insertItemId: string | null = null;
  private socketIndex: number | null = null;
  private crafter: string | null = null;
  private tipGold = 0;

  constructor(options: EnhancePickerOptions) {
    this.options = options;
    this.lookup = clientItemLookup(options.itemDefs);
    const targets = this.targets();
    if (targets.length === 1) this.pickTarget(targets[0]);
    const crafters = this.crafters();
    if (crafters.length === 1) this.crafter = crafters[0].username;

    this.overlay = document.createElement('div');
    this.overlay.className = 'item-popup-overlay';
    this.overlay.innerHTML = `<div class="item-popup enhance-picker" role="dialog" aria-modal="true" aria-label="${escapeHtml(options.recipe.name)}">${ITEM_POPUP_CLOSE_HTML}<div class="enhance-picker-body"></div></div>`;
    this.body = this.overlay.querySelector('.enhance-picker-body')!;
    this.overlay.addEventListener('click', (e) => this.onClick(e));
    this.overlay.addEventListener('input', (e) => this.onInput(e));
    wireRoleButtons(this.overlay);
    document.body.appendChild(this.overlay);
    bringToFront(this.overlay, this.close, { view: 'enhance' });
    this.render();
  }

  readonly close = (): void => {
    release(this.overlay);
    this.overlay.remove();
  };

  private get recipe(): RecipeDefinition {
    return this.options.recipe;
  }

  private get action(): string {
    return this.recipe.enhance?.action ?? 'upgrade';
  }

  private targets(): string[] {
    return enhanceTargets(this.recipe, this.options.inventory, this.lookup);
  }

  private inserts(): string[] {
    const wanted = this.action === 'insert_gem' ? 'socketable' : this.action === 'enchant' ? 'enchantment' : null;
    if (!wanted) return [];
    return Object.entries(this.options.inventory)
      .filter(([id, count]) => count > 0 && !!this.lookup(id)?.[wanted])
      .map(([id]) => id);
  }

  private filledSockets(): number[] {
    const parts = this.targetKey ? parseItemKey(this.targetKey) : null;
    if (!parts) return [];
    return parts.sockets.flatMap((gem, index) => (gem ? [index] : []));
  }

  private crafters(): CommissionCrafter[] {
    const mode = this.options.mode;
    return mode.kind === 'commission' ? eligibleCrafters(this.recipe, mode.crafters) : [];
  }

  private pickTarget(key: string): void {
    this.targetKey = key;
    const filled = this.filledSockets();
    this.socketIndex = filled.length > 0 ? filled[0] : null;
  }

  private choice(): EnhanceChoice | null {
    if (!this.targetKey) return null;
    const choice: EnhanceChoice = { targetKey: this.targetKey };
    if (this.insertItemId) choice.insertItemId = this.insertItemId;
    if (this.action === 'remove_gem' && this.socketIndex !== null) choice.socketIndex = this.socketIndex;
    return choice;
  }

  private successChance(): number | null {
    const mode = this.options.mode;
    const required = this.recipe.requiredCraftLevel;
    if (mode.kind === 'self') return craftSuccessChance(mode.craftLevel, required);
    if (mode.kind === 'artisan') return required == null ? 1 : ARTISAN_SUCCESS_CHANCE;
    const crafter = mode.crafters.find(c => c.username === this.crafter);
    return crafter ? craftSuccessChance(crafter.craftLevel, required) : null;
  }

  /** Why the confirm button is off, or null when everything is picked and allowed. */
  private blocker(): string | null {
    const choice = this.choice();
    if (!choice) return 'Pick an item to work on.';
    const needsInsert = this.action === 'insert_gem' || this.action === 'enchant';
    if (needsInsert && !choice.insertItemId) return this.action === 'enchant' ? 'Pick an enchant.' : 'Pick a gem.';
    const mode = this.options.mode;
    let check: { ok: true } | { ok: false; reason: EnqueueError };
    if (mode.kind === 'self') {
      check = canQueueRecipe(this.recipe, this.options.inventory, mode.queue, mode.className, mode.level, { craftLevel: mode.craftLevel, lookup: this.lookup, knownRecipeIds: mode.knownRecipeIds, roomTypeId: mode.roomTypeId }, choice);
    } else if (mode.kind === 'artisan') {
      if (mode.gold < mode.price) return `You need ${mode.price} gold.`;
      check = canQueueRecipe(this.recipe, this.options.inventory, mode.queue, null, 0, { lookup: this.lookup, artisan: { shopId: mode.shopId, gold: mode.price } }, choice);
    } else {
      const crafter = mode.crafters.find(c => c.username === this.crafter);
      if (!crafter) return 'Pick who should do the work.';
      if (this.tipGold > mode.gold) return 'You don\'t have that much gold for the tip.';
      check = canQueueRecipe(this.recipe, this.options.inventory, NOTHING_QUEUED, crafter.className, crafter.level, { craftLevel: crafter.craftLevel, lookup: this.lookup, knownRecipeIds: crafter.knownRecipeIds, skipStation: true }, choice);
    }
    return check.ok ? null : ENQUEUE_ERROR_TEXT[check.reason];
  }

  private onClick(e: Event): void {
    const target = e.target as Element;
    if (target === this.overlay || target.closest('.item-popup-close')) {
      this.close();
      return;
    }
    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) {
      const value = pick.dataset.value ?? '';
      if (pick.dataset.pick === 'target') this.pickTarget(value);
      else if (pick.dataset.pick === 'insert') this.insertItemId = value;
      else if (pick.dataset.pick === 'socket') this.socketIndex = Number(value);
      else if (pick.dataset.pick === 'crafter') this.crafter = value;
      this.render();
      return;
    }
    if (target.closest('.enhance-confirm')) this.confirm();
  }

  private onInput(e: Event): void {
    const input = e.target as HTMLInputElement;
    if (!input.matches('.enhance-tip-input')) return;
    const value = Math.floor(Number(input.value));
    this.tipGold = Number.isFinite(value) ? Math.max(0, Math.min(MAX_COMMISSION_TIP, value)) : 0;
    this.renderFooter();
  }

  private confirm(): void {
    const choice = this.choice();
    if (!choice || this.blocker()) return;
    this.options.onConfirm({ choice, crafter: this.crafter ?? undefined, tipGold: this.tipGold });
    this.close();
  }

  private render(): void {
    const recipe = this.recipe;
    const sections = [this.renderTargets()];
    if (this.action === 'insert_gem' || this.action === 'enchant') sections.push(this.renderInserts());
    if (this.action === 'remove_gem' && this.filledSockets().length > 1) sections.push(this.renderSockets());
    if (this.options.mode.kind === 'commission') sections.push(this.renderCrafters(), this.renderTip());
    setHtml(this.body, `
      <div class="item-popup-name">${escapeHtml(recipe.name)}</div>
      <div class="enhance-sub">${escapeHtml(this.subline())}</div>
      ${recipe.description ? `<div class="enhance-desc">${escapeHtml(recipe.description)}</div>` : ''}
      ${sections.join('')}
      <div class="enhance-footer"></div>
    `);
    this.renderFooter();
  }

  private subline(): string {
    const recipe = this.recipe;
    const mats = recipe.ingredients.map(ing => {
      const have = this.options.inventory[ing.itemId] ?? 0;
      return `${itemKeyName(ing.itemId, this.lookup)} ${have}/${ing.quantity}`;
    });
    const mode = this.options.mode;
    return [
      ENHANCE_ACTION_LABELS[this.action as keyof typeof ENHANCE_ACTION_LABELS] ?? 'Work',
      formatDuration(recipe.durationSeconds),
      ...mats,
      mode.kind === 'artisan' ? `${mode.price} gold` : '',
    ].filter(Boolean).join(' · ');
  }

  private renderFooter(): void {
    const footer = this.body.querySelector<HTMLElement>('.enhance-footer');
    if (!footer) return;
    const chance = this.successChance();
    const blocker = this.blocker();
    const losses = this.action === 'insert_gem' ? 'the materials and the gem are' : this.action === 'enchant' ? 'the materials and the enchant are' : 'the materials are';
    const chanceLine = chance === null
      ? ''
      : chance >= 1
        ? '<div class="enhance-chance">Success is certain.</div>'
        : `<div class="enhance-chance">Success chance <strong>${percentText(chance)}</strong>. On a failure ${losses} used up; the item comes back unchanged.</div>`;
    const station = this.options.stationHtml
      ? `<div class="craft-station">To accept, ${escapeHtml(this.crafter ?? 'the crafter')} has to be in: ${this.options.stationHtml}</div>` : '';
    const label = this.options.mode.kind === 'self' ? 'Queue'
      : this.options.mode.kind === 'artisan' ? `Hire (${this.options.mode.price}g)` : 'Send request';
    setHtml(footer, `
      ${chanceLine}
      ${station}
      ${blocker ? `<div class="enhance-blocker">${escapeHtml(blocker)}</div>` : ''}
      <div class="item-popup-actions"><button type="button" class="pixel-btn enhance-confirm"${blocker ? ' disabled' : ''}>${escapeHtml(label)}</button></div>
    `);
  }

  private section(title: string, rows: string, empty: string): string {
    return `<div class="enhance-step"><div class="enhance-step-label">${escapeHtml(title)}</div>${rows || `<div class="ui-empty">${escapeHtml(empty)}</div>`}</div>`;
  }

  private itemRow(kind: 'target' | 'insert', key: string, selected: boolean, sub: string): string {
    const def = this.lookup(key);
    if (!def) return '';
    const color = RARITY_COLORS[def.rarity] ?? 'var(--text-1)';
    const count = this.options.inventory[key] ?? 0;
    return `<div class="ui-row enhance-pick${selected ? ' is-selected' : ''}" role="button" tabindex="0" aria-pressed="${selected}" data-pick="${kind}" data-value="${escapeHtml(key)}">
      ${renderItemIcon(key, def, { qty: count, extraClass: 'hero-row-icon' })}
      <div class="ui-row-main">
        <div class="ui-row-title" style="color:${color}">${escapeHtml(def.name)}</div>
        <div class="ui-row-sub">${escapeHtml(sub)}</div>
      </div>
    </div>`;
  }

  private renderTargets(): string {
    const rows = this.targets().map(key => {
      const def = this.lookup(key);
      const sub = def ? [...describeVariant(def, this.lookup), getItemEffectText(def)].filter(Boolean).join(' · ') : '';
      return this.itemRow('target', key, key === this.targetKey, sub);
    }).join('');
    return this.section('Item', rows, 'Nothing in your bags this can work on. Gear you are wearing has to come off first.');
  }

  private renderInserts(): string {
    const rows = this.inserts().map(id => {
      const def = this.lookup(id);
      return this.itemRow('insert', id, id === this.insertItemId, def ? getItemEffectText(def) : '');
    }).join('');
    const isEnchant = this.action === 'enchant';
    return this.section(isEnchant ? 'Enchant' : 'Gem', rows, isEnchant ? 'You have no enchants. A Priest inscribes them.' : 'You have no gems. A Bard cuts them.');
  }

  private renderSockets(): string {
    const parts = this.targetKey ? parseItemKey(this.targetKey) : null;
    const rows = this.filledSockets().map(index => {
      const gem = parts?.sockets[index] ?? '';
      const selected = index === this.socketIndex;
      return `<button type="button" class="enhance-socket${selected ? ' is-selected' : ''}" aria-pressed="${selected}" data-pick="socket" data-value="${index}">Socket ${index + 1}: ${escapeHtml(itemKeyName(gem, this.lookup))}</button>`;
    }).join('');
    return this.section('Socket', `<div class="enhance-sockets">${rows}</div>`, '');
  }

  private renderCrafters(): string {
    const required = this.recipe.requiredCraftLevel;
    const rows = this.crafters().map(c => {
      const selected = c.username === this.crafter;
      const chance = craftSuccessChance(c.craftLevel, required);
      return `<div class="ui-row enhance-pick${selected ? ' is-selected' : ''}" role="button" tabindex="0" aria-pressed="${selected}" data-pick="crafter" data-value="${escapeHtml(c.username)}">
        <div class="ui-row-main">
          <div class="ui-row-title">${escapeHtml(c.username)}</div>
          <div class="ui-row-sub">${escapeHtml(`${c.className} Lv ${c.level} · Craft Lv ${c.craftLevel}`)}</div>
        </div>
        <div class="ui-row-actions"><span class="enhance-crafter-chance">${percentText(chance)}</span></div>
      </div>`;
    }).join('');
    return this.section('Crafter', rows, 'No party member, friend or guildmate can do this work yet.');
  }

  private renderTip(): string {
    const mode = this.options.mode;
    const max = mode.kind === 'commission' ? Math.min(MAX_COMMISSION_TIP, mode.gold) : 0;
    return `<div class="enhance-step">
      <label class="enhance-step-label" for="enhance-tip">Tip (optional)</label>
      <div class="enhance-tip">
        <input id="enhance-tip" class="enhance-tip-input" type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${this.tipGold}" />
        <span class="enhance-tip-note">gold, paid to them when the work is done</span>
      </div>
    </div>`;
  }
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds - m * 60);
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}
