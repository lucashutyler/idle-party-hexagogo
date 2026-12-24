import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import type { MapSearch, MapSearchChoice } from '../ui/MapSearch';
import type {
  ServerStateMessage,
  RecipeDefinition,
  ItemDefinition,
  ItemLookup,
  SetDefinition,
  ClientCraftingState,
  ClientCommission,
  CommissionCrafter,
  CraftJob,
  CraftQueueState,
} from '@idle-party-rpg/shared';
import {
  ENQUEUE_ERROR_TEXT,
  ENHANCE_ACTION_LABELS,
  canQueueRecipe,
  craftSuccessChance,
  enhanceTargets,
  getEquippedItemIds,
  getOwnedItemIds,
  makesRune,
  stationBlock,
  MAX_CRAFT_QUEUE,
} from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { OFFLINE_NOTICE } from '../network/GameClient';
import { noteSubView } from '../network/ActivityTracker';
import { deferWhilePressed, setHtml } from '../ui/render';
import { RARITY_COLORS, escapeHtml, rarityKey, rarityWordHtml, renderItemIcon, wireRoleButtons } from '../ui/ItemIcon';
import { closeItemPopup, showItemPopup } from '../ui/ItemPopup';
import { renderEquipCompareBlock } from '../ui/EquipCompare';
import { artworkUrl, renderTrackedImg, withoutArtLoadState } from '../ui/assets';
import { roomTypeHere, stationNamesHtml } from '../ui/craftStation';
import { confirmDialog } from '../ui/ConfirmDialog';
import { showMapToast } from '../ui/MapToast';
import { runePlace } from '../ui/runes';
import { renderSegments, wireSegments } from '../ui/Segments';
import {
  ENHANCE_ACTION_GLYPHS,
  clientItemLookup,
  eligibleCrafters,
  formatDuration,
  itemKeyName,
  openEnhancePicker,
  percentText,
} from '../ui/EnhancePicker';
import { guestOff } from '../ui/visiting';

const PROGRESS_TICK_MS = 1000;
const HOUR_MS = 60 * 60 * 1000;
interface JobStack {
  job: CraftJob;
  /** Place of the first of them in the queue. */
  index: number;
  count: number;
}

/** Neighbouring jobs for the same thing share a row. */
function stackJobs(jobs: readonly CraftJob[]): JobStack[] {
  const stacks: JobStack[] = [];
  jobs.forEach((job, index) => {
    const last = stacks[stacks.length - 1];
    const plain = !job.targetKey && !job.commission && !job.artisan;
    if (last && plain && JSON.stringify(last.job) === JSON.stringify(job)) last.count++;
    else stacks.push({ job, index, count: 1 });
  });
  return stacks;
}

const NOTHING_QUEUED: CraftQueueState = { activeStartedAtMs: null, jobs: [] };

/** Blocked recipes sink in this order: the closer to craftable, the higher. */
const BLOCK_RANK: Record<string, number> = {
  // Level with craftable, or the list would jump as the party walks.
  wrong_station: 0,
  missing_ingredients: 1, no_target: 1, craft_level_too_low: 2, level_too_low: 2, not_learned: 3, class_restricted: 3,
};

type CraftFilter = 'all' | 'craftable' | 'commissions';

export class CraftingScreen implements Screen {
  private container: HTMLElement;
  private scroller: HTMLElement;
  private headEl: HTMLElement;
  private queueEl: HTMLElement;
  private segmentsEl: HTMLElement;
  private recipesEl: HTMLElement;
  private gameClient: GameClient;
  private worldCache?: WorldCache;
  private isActive = false;
  private unsubscribe?: () => void;
  private progressTimer?: ReturnType<typeof setInterval>;
  private filter: CraftFilter = 'all';
  private lastRecipesKey = '';
  private detailOverlay: HTMLElement | null = null;
  private closePicker: (() => void) | null = null;
  private roomPicker: MapSearch | null = null;
  private showRoom?: (roomId: string) => void;

  private lastState: ClientCraftingState | null = null;
  private lastInventory: Record<string, number> = {};
  private lastEquipment: Record<string, string | null> = {};
  private lastItemDefs: Record<string, ItemDefinition> = {};
  private lastSetDefs: Record<string, SetDefinition> = {};
  private lastClassName: string | null = null;
  private lastLevel = 0;
  private lastGold = 0;
  private knownRecipeIds: string[] = [];
  private roomTypeId: string | undefined;
  private inDungeon = false;
  private lastUsername = '';
  private lastCommissions: ClientCommission[] = [];
  private lastCrafters: CommissionCrafter[] = [];
  private lookup: ItemLookup = () => undefined;

  constructor(containerId: string, gameClient: GameClient, worldCache?: WorldCache) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.gameClient = gameClient;
    this.worldCache = worldCache;
    this.scroller = document.createElement('div');
    this.scroller.className = 'craft-screen';
    this.scroller.innerHTML = `
      <div class="craft-head"></div>
      <section class="craft-section craft-queue-section"></section>
      <div class="craft-segments"></div>
      <section class="craft-section craft-recipes-section"></section>
    `;
    this.headEl = this.scroller.querySelector('.craft-head')!;
    this.queueEl = this.scroller.querySelector('.craft-queue-section')!;
    this.segmentsEl = this.scroller.querySelector('.craft-segments')!;
    this.recipesEl = this.scroller.querySelector('.craft-recipes-section')!;
    this.container.replaceChildren(this.scroller);
    this.scroller.addEventListener('click', (e) => this.onClick(e));
    wireRoleButtons(this.scroller);
    wireSegments(this.segmentsEl, (id) => {
      this.setSubTab(id);
      this.render();
    });
  }

  setShowRoom(showRoom: (roomId: string) => void): void {
    this.showRoom = showRoom;
  }

  onActivate(): void {
    this.isActive = true;
    this.unsubscribe = this.gameClient.subscribe(() => {
      deferWhilePressed(this.scroller, () => {
        const state = this.gameClient.lastState;
        if (this.isActive && state) this.updateFromState(state);
      });
    });
    const state = this.gameClient.lastState;
    if (state) this.updateFromState(state);
  }

  onDeactivate(): void {
    this.isActive = false;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.syncProgressTimer();
    this.closeDetails();
    this.closePicker?.();
    this.closePicker = null;
    this.roomPicker?.close();
    this.roomPicker = null;
  }

  prebuild(): void {
    const state = this.gameClient.lastState;
    if (state) this.updateFromState(state);
  }

  setSubTab(id: string): void {
    this.filter = id === 'craftable' || id === 'commissions' ? id : 'all';
    noteSubView('craft', this.filter);
  }

  getSubTab(): string {
    return this.filter;
  }

  private updateFromState(state: ServerStateMessage): void {
    this.lastState = state.crafting && state.craftingCatalog ? { ...state.crafting, ...state.craftingCatalog } : null;
    this.lastInventory = state.character?.inventory ?? {};
    this.lastEquipment = state.character?.equipment ?? {};
    this.lastItemDefs = state.itemDefinitions ?? {};
    this.lastSetDefs = state.setDefinitions ?? {};
    this.lastClassName = state.character?.className ?? null;
    this.lastLevel = state.character?.level ?? 0;
    this.lastGold = state.character?.gold ?? 0;
    this.knownRecipeIds = state.character?.knownRecipeIds ?? [];
    this.roomTypeId = roomTypeHere(state, this.worldCache);
    this.inDungeon = !!state.dungeon;
    this.lastUsername = state.username ?? '';
    this.lastCommissions = state.social?.commissions ?? [];
    this.lastCrafters = (state.social?.commissionCrafters ?? []).filter(c => c.username !== this.lastUsername);
    this.lookup = clientItemLookup({ ...this.lastState?.itemDefs, ...this.lastItemDefs });
    this.render();
    this.syncProgressTimer();
  }

  private get craftLevel(): number {
    return this.lastState?.skillLevel ?? 1;
  }

  private syncProgressTimer(): void {
    const running = this.isActive && !!this.lastState?.activeProgress;
    if (running && this.progressTimer === undefined) {
      this.updateProgressBar();
      this.progressTimer = setInterval(() => this.updateProgressBar(), PROGRESS_TICK_MS);
    } else if (!running && this.progressTimer !== undefined) {
      clearInterval(this.progressTimer);
      this.progressTimer = undefined;
    }
  }

  private updateProgressBar(): void {
    if (!this.lastState?.activeProgress) return;
    const fill = this.queueEl.querySelector<HTMLElement>('.craft-progress-fill[data-active="1"]');
    const status = this.queueEl.querySelector<HTMLElement>('.craft-queue-status[data-active="1"]');
    if (!fill || !status) return;
    const ap = this.lastState.activeProgress;
    const elapsed = Math.max(0, Math.min(ap.durationMs, Date.now() - ap.startedAtMs));
    fill.style.transform = `scaleX(${elapsed / ap.durationMs})`;
    status.textContent = `${formatDuration((ap.durationMs - elapsed) / 1000)} remaining`;
  }

  private render(): void {
    const c = this.lastState;
    if (!c) {
      setHtml(this.headEl, `<div class="craft-locked"><h2>No character</h2><p>Pick a class first.</p></div>`);
      setHtml(this.queueEl, '');
      setHtml(this.segmentsEl, '');
      setHtml(this.recipesEl, '');
      this.lastRecipesKey = '';
      return;
    }
    const recipes = this.sortedRecipes(c);
    const craftable = recipes.filter(r => this.ownBlock(r) === null);
    const waiting = this.lastCommissions.filter(cm => cm.crafter === this.lastUsername && !cm.accepted).length;
    setHtml(this.headEl, this.renderSkillHeader(c));
    if (setHtml(this.queueEl, this.renderQueue(c))) this.updateProgressBar();
    setHtml(this.segmentsEl, renderSegments([
      { id: 'all', label: 'All' },
      { id: 'craftable', label: 'Craftable', badge: craftable.length },
      { id: 'commissions', label: 'Commissions', badge: waiting },
    ], this.filter));
    const recipesHtml = this.filter === 'commissions'
      ? this.renderCommissions(c)
      : this.renderRecipes(c, this.filter === 'craftable' ? craftable : recipes);
    const recipesKey = withoutArtLoadState(recipesHtml);
    // A failed image never recovers in place: only a rewrite brings its art back.
    if (recipesKey !== this.lastRecipesKey || this.recipesEl.querySelector('.asset-failed')) {
      this.lastRecipesKey = recipesKey;
      setHtml(this.recipesEl, recipesHtml);
    }
  }

  private onClick(e: Event): void {
    const target = e.target as Element;
    const btn = target.closest<HTMLButtonElement>('button');
    if (btn) {
      if (btn.disabled) return;
      const recipeId = btn.dataset.recipeId;
      const commissionId = btn.dataset.commission;
      if (commissionId) {
        if (btn.dataset.answer === 'withdraw') this.gameClient.sendCommissionWithdraw(commissionId);
        else this.gameClient.sendCommissionRespond(commissionId, btn.dataset.answer === 'accept');
      } else if (btn.dataset.station) {
        void this.findStation(btn.dataset.station);
      } else if (btn.matches('.craft-queue-btn') && recipeId) {
        this.queueRecipe(recipeId);
      } else if (btn.matches('.craft-ask-btn') && recipeId) {
        this.askSomeone(recipeId);
      } else if (btn.matches('.craft-cancel-btn')) {
        const idx = Number(btn.dataset.index);
        if (Number.isFinite(idx)) this.gameClient.sendCraftCancel(idx);
      }
      return;
    }
    const resultId = target.closest<HTMLElement>('[data-result-item]')?.dataset.resultItem;
    if (resultId) this.showDetails(resultId);
  }

  private allRecipes(): RecipeDefinition[] {
    return [...this.lastState?.recipes ?? [], ...this.lastState?.commissionRecipes ?? []];
  }

  private findRecipe(id: string): RecipeDefinition | undefined {
    return this.allRecipes().find(r => r.id === id);
  }

  private queueRecipe(recipeId: string): void {
    const recipe = this.findRecipe(recipeId);
    const c = this.lastState;
    if (!recipe || !c) return;
    if (makesRune(recipe, this.lookup)) {
      void this.pickRuneRoom(recipe);
      return;
    }
    if (!recipe.enhance) {
      this.gameClient.sendCraftQueue(recipe.id);
      return;
    }
    this.openPicker(recipe, {
      kind: 'self', queue: c.queue, className: this.lastClassName, level: this.lastLevel, craftLevel: this.craftLevel,
      knownRecipeIds: this.knownRecipeIds, roomTypeId: this.roomTypeId,
    }, ({ choice }) => this.gameClient.sendCraftQueue(recipe.id, choice));
  }

  private pickRuneRoom(recipe: RecipeDefinition): Promise<void> {
    return this.openRoomSearch(roomId => void this.confirmRune(recipe, roomId), {
      title: 'Where should it lead?',
      note: 'Type to find any room you have found, on every map.',
    });
  }

  private findStation(typeName: string): Promise<void> {
    return this.openRoomSearch(roomId => this.showRoom?.(roomId), undefined, typeName);
  }

  private async openRoomSearch(onPick: (roomId: string) => void, choice?: MapSearchChoice, query?: string): Promise<void> {
    const loaded = await import('../ui/MapSearch').catch(() => null);
    if (!loaded) {
      showMapToast(document.body, OFFLINE_NOTICE);
      return;
    }
    if (!this.isActive || !this.worldCache) return;
    this.roomPicker?.close();
    this.roomPicker = new loaded.MapSearch(this.gameClient, this.worldCache, onPick, choice);
    this.roomPicker.open(query);
  }

  private async confirmRune(recipe: RecipeDefinition, roomId: string): Promise<void> {
    const what = this.lookupItem(recipe.result?.itemId ?? '')?.name ?? recipe.name;
    const go = await confirmDialog({
      title: `Make ${what} to ${this.runePlace(roomId)}?`,
      body: "This can't be changed later. To use it, everyone in the party must have found the room and be allowed in.",
      confirmLabel: 'Make it',
    });
    if (go) this.gameClient.sendCraftRune(recipe.id, roomId);
  }

  private runePlace(roomId: string): string {
    return this.worldCache ? runePlace(roomId, new Set(this.gameClient.lastState?.unlocked), this.worldCache) : 'a room';
  }

  private askSomeone(recipeId: string): void {
    const recipe = this.findRecipe(recipeId);
    if (!recipe) return;
    this.openPicker(recipe, { kind: 'commission', crafters: this.lastCrafters, gold: this.lastGold }, ({ choice, crafter, tipGold }) => {
      if (crafter) this.gameClient.sendCommissionRequest(crafter, recipe.id, choice, tipGold);
    }, stationNamesHtml(recipe, this.worldCache));
  }

  private openPicker(
    recipe: RecipeDefinition,
    mode: Parameters<typeof openEnhancePicker>[0]['mode'],
    onConfirm: Parameters<typeof openEnhancePicker>[0]['onConfirm'],
    stationHtml?: string,
  ): void {
    this.closePicker?.();
    this.closePicker = openEnhancePicker({
      recipe,
      mode,
      inventory: this.lastInventory,
      itemDefs: { ...this.lastState?.itemDefs, ...this.lastItemDefs },
      stationHtml,
      onConfirm,
    });
  }

  private lookupItem(id: string): ItemDefinition | undefined {
    return this.lookup(id);
  }

  private showDetails(itemId: string): void {
    const def = this.lookupItem(itemId);
    if (!def) return;
    this.closeDetails();
    this.detailOverlay = showItemPopup(def, {
      itemDefs: { ...this.lastItemDefs, ...this.lastState?.itemDefs },
      setDefs: this.lastSetDefs,
      ownedItemIds: getOwnedItemIds(this.lastInventory, this.lastEquipment),
      equippedItemIds: getEquippedItemIds(this.lastEquipment),
      className: this.lastClassName,
      skills: this.worldCache?.getSkillContent().skills,
      extraHtml: renderEquipCompareBlock(def, this.lastEquipment, { ...this.lastItemDefs, ...this.lastState?.itemDefs }),
      codexLink: true,
    });
  }

  private closeDetails(): void {
    if (this.detailOverlay) closeItemPopup(this.detailOverlay);
    this.detailOverlay = null;
  }

  private renderSkillHeader(c: ClientCraftingState): string {
    const xpRatio = c.skillXpForNext > 0
      ? Math.min(1, Math.max(0, c.skillXp / c.skillXpForNext))
      : 0;
    return `
      <div class="craft-skill-header">
        <div class="craft-skill-row">
          <div class="craft-skill-name">${escapeHtml(c.skillName)}</div>
          <div class="craft-skill-level">Level ${c.skillLevel}</div>
          <div class="craft-skill-xptext">${c.skillXp} / ${c.skillXpForNext} XP</div>
        </div>
        <div class="craft-skill-xpbar"><div class="craft-skill-xpfill" style="transform:scaleX(${xpRatio})"></div></div>
      </div>
    `;
  }

  private itemIcon(key: string, extraClass: string, qty?: number): string {
    const def = this.lookupItem(key);
    return def ? renderItemIcon(key, def, { qty, extraClass }) : `<div class="item-square item-square-empty ${extraClass}"></div>`;
  }

  private glyphIcon(recipe: RecipeDefinition, extraClass: string): string {
    const glyph = ENHANCE_ACTION_GLYPHS[recipe.enhance?.action ?? ''] ?? '🛠️';
    return `<div class="item-square craft-enhance-glyph ${extraClass}" aria-hidden="true"><span class="item-square-emoji">${glyph}</span></div>`;
  }

  private jobTags(job: CraftJob): string {
    if (job.commission) return `<span class="craft-job-tag">For ${escapeHtml(job.commission.owner)}</span>`;
    if (job.artisan) return '<span class="craft-job-tag">Artisan</span>';
    return '';
  }

  private renderQueue(c: ClientCraftingState): string {
    const title = `<h2>Queue (${c.queue.jobs.length} / ${MAX_CRAFT_QUEUE})</h2>`;
    if (c.queue.jobs.length === 0) {
      return `${title}<div class="craft-queue-empty">Queue is empty. Pick a recipe below.</div>`;
    }
    const rows = stackJobs(c.queue.jobs).map(({ job, index: idx, count }) => {
      const recipe = this.findRecipe(job.recipeId);
      const target = job.targetKey ? ` on ${itemKeyName(job.targetKey, this.lookup)}` : '';
      const place = job.destinationTileId ? ` to ${this.runePlace(job.destinationTileId)}` : '';
      const name = `${recipe ? recipe.name : job.recipeId}${target}${place}`;
      const active = idx === 0 ? c.activeProgress : null;
      let progressBlock = '';
      let statusText = '';
      if (active) {
        progressBlock = `
          <div class="craft-progress" aria-hidden="true">
            <div class="craft-progress-fill" data-active="1" data-started="${active.startedAtMs}"></div>
          </div>
        `;
      } else if (recipe) {
        statusText = `Queued: ${formatDuration(recipe.durationSeconds)}${count > 1 ? ' each' : ''}`;
      } else {
        statusText = 'Queued';
      }
      const iconKey = job.targetKey ?? recipe?.result?.itemId;
      const icon = iconKey ? this.itemIcon(iconKey, 'craft-queue-icon') : '';
      return `
        <div class="craft-queue-row">
          ${icon}
          <div class="craft-queue-text">
            <div class="craft-queue-name">${escapeHtml(name)}${count > 1 ? ` <span class="craft-queue-count">×${count}</span>` : ''}${this.jobTags(job)}</div>
            <div class="craft-queue-status" ${active ? 'data-active="1"' : ''}>${escapeHtml(statusText)}</div>
          </div>
          <button class="craft-cancel-btn" data-index="${idx + count - 1}">${count > 1 ? 'Cancel 1' : 'Cancel'}</button>
          ${progressBlock}
        </div>
      `;
    }).join('');
    return `${title}<div class="craft-queue-list">${rows}</div>`;
  }

  /** The recipe's own blocker, ignoring how full the queue is. */
  private ownBlock(recipe: RecipeDefinition): string | null {
    const check = canQueueRecipe(recipe, this.lastInventory, NOTHING_QUEUED, this.lastClassName, this.lastLevel, {
      craftLevel: this.craftLevel,
      lookup: this.lookup,
      knownRecipeIds: this.knownRecipeIds,
      roomTypeId: this.roomTypeId,
    });
    if (check.ok) return null;
    if (check.reason === 'no_target' && recipe.enhance) {
      return enhanceTargets(recipe, this.lastInventory, this.lookup).length > 0 ? stationBlock(recipe, this.roomTypeId) : 'no_target';
    }
    return check.reason;
  }

  private sortedRecipes(c: ClientCraftingState): RecipeDefinition[] {
    const rank = (recipe: RecipeDefinition): number => {
      const block = this.ownBlock(recipe);
      return block === null ? 0 : BLOCK_RANK[block] ?? 4;
    };
    return [...c.recipes].sort((a, b) =>
      rank(a) - rank(b)
      || (a.requiredLevel ?? 0) - (b.requiredLevel ?? 0)
      || (a.requiredCraftLevel ?? 0) - (b.requiredCraftLevel ?? 0));
  }

  private renderRecipes(c: ClientCraftingState, recipes: RecipeDefinition[]): string {
    if (c.recipes.length === 0) {
      return `<div class="ui-empty">No recipes available.</div>`;
    }
    if (recipes.length === 0) {
      return `<div class="ui-empty">Nothing you can craft right now. Check All to see what each recipe needs.</div>`;
    }
    return `<div class="craft-recipe-list">${recipes.map(r => this.renderRecipeCard(c, r)).join('')}</div>`;
  }

  private ingredientsHtml(recipe: RecipeDefinition): string {
    return recipe.ingredients.map(ing => {
      const def = this.lookupItem(ing.itemId);
      const name = def?.name ?? ing.itemId;
      const have = this.lastInventory[ing.itemId] ?? 0;
      const cls = have >= ing.quantity ? 'craft-ing' : 'craft-ing craft-recipe-ing-missing';
      const color = RARITY_COLORS[def?.rarity ?? 'common'] ?? RARITY_COLORS.common;
      const art = renderTrackedImg(artworkUrl('item', ing.itemId), { className: 'craft-ing-img', lazy: true });
      return `<span class="${cls}"><span class="craft-ing-icon" style="--rarity:${color}">${art}</span><span class="rarity-name">${escapeHtml(name)}${def ? rarityWordHtml(def.rarity) : ''} ${have}/${ing.quantity}</span></span>`;
    }).join('');
  }

  /** Where the job has to be started, and whether the player is there. */
  private stationLine(recipe: RecipeDefinition): string {
    const names = stationNamesHtml(recipe, this.worldCache, !!this.showRoom);
    if (!names) return '';
    const here = stationBlock(recipe, this.roomTypeId) === null;
    return `<div class="craft-station${here ? ' here' : ''}">Start it in: ${names}${here ? '. You are there now.' : ''}</div>`;
  }

  private stationReason(): string {
    return `${this.inDungeon ? 'Leave the dungeon and go' : 'Go'} there to start this. You can leave once it's queued.`;
  }

  private classTag(recipe: RecipeDefinition): string {
    return recipe.classRestriction && recipe.classRestriction.length > 0
      ? `<span class="craft-class-tag">${escapeHtml(recipe.classRestriction.join('/'))}</span>` : '';
  }

  private renderRecipeCard(c: ClientCraftingState, recipe: RecipeDefinition): string {
    const chance = craftSuccessChance(this.craftLevel, recipe.requiredCraftLevel);
    const meta = [
      formatDuration(recipe.durationSeconds),
      recipe.xpReward && recipe.xpReward > 0 ? `${recipe.xpReward} XP` : '',
      recipe.requiredLevel != null ? `Lv ${recipe.requiredLevel}` : '',
      recipe.requiredCraftLevel != null ? `Craft Lv ${recipe.requiredCraftLevel}` : '',
      recipe.requiredCraftLevel != null && chance > 0 ? `${percentText(chance)} success` : '',
    ].filter(Boolean).join(' · ');

    const ownBlock = this.ownBlock(recipe);
    const block = ownBlock ?? (c.queue.jobs.length >= MAX_CRAFT_QUEUE ? 'queue_full' : null);
    const reason = block ? this.reasonText(block, recipe) : '';

    let media: string;
    let resultLine = '';
    let detailAttr = '';
    let mediaLabel = recipe.name;
    if (recipe.result) {
      const resultDef = this.lookupItem(recipe.result.itemId);
      const resultName = resultDef?.name ?? recipe.result.itemId;
      mediaLabel = `${resultName}, ${rarityKey(resultDef?.rarity)}, details`;
      detailAttr = ` data-result-item="${escapeHtml(recipe.result.itemId)}"`;
      media = this.itemIcon(recipe.result.itemId, 'craft-recipe-icon', recipe.result.quantity);
      if (resultName !== recipe.name) {
        resultLine = `<div class="craft-recipe-result">Makes ${escapeHtml(resultName)}${recipe.result.quantity > 1 ? ` ×${recipe.result.quantity}` : ''}</div>`;
      }
    } else {
      media = this.glyphIcon(recipe, 'craft-recipe-icon');
      const what = recipe.description ?? ENHANCE_ACTION_LABELS[recipe.enhance?.action ?? 'upgrade'];
      resultLine = `<div class="craft-recipe-result">${escapeHtml(what)}</div>`;
    }

    const canAsk = !!recipe.enhance && eligibleCrafters(recipe, this.lastCrafters).length > 0;
    const askBtn = canAsk
      ? `<button class="craft-ask-btn" data-recipe-id="${escapeHtml(recipe.id)}"${guestOff('commission')}>Ask someone</button>`
      : '';
    const queueLabel = recipe.enhance ? 'Choose' : makesRune(recipe, this.lookup) ? 'Pick room' : 'Queue';

    return `
      <div class="craft-recipe-card${ownBlock ? ' blocked' : ''}"${detailAttr}>
        <div class="craft-recipe-media" role="button" tabindex="0"><span class="visually-hidden">${escapeHtml(mediaLabel)}</span><span class="craft-recipe-art" aria-hidden="true">${media}</span></div>
        <div class="craft-recipe-info">
          <div class="craft-recipe-name">${escapeHtml(recipe.name)}${this.classTag(recipe)}</div>
          ${this.stationLine(recipe)}
          <div class="craft-recipe-meta">${meta}</div>
          ${recipe.ingredients.length > 0 ? `<div class="craft-recipe-ings">${this.ingredientsHtml(recipe)}</div>` : ''}
          ${resultLine}
          ${reason ? `<div class="craft-recipe-reason" data-reason="${block}">${escapeHtml(reason)}</div>` : ''}
        </div>
        <div class="craft-recipe-actions">
          <button class="craft-queue-btn" data-recipe-id="${escapeHtml(recipe.id)}" ${block ? 'disabled' : ''}>${queueLabel}</button>
          ${askBtn}
        </div>
      </div>
    `;
  }

  private reasonText(reason: string, recipe: RecipeDefinition): string {
    switch (reason) {
      case 'queue_full': return 'Queue is full';
      case 'level_too_low': return `Requires level ${recipe.requiredLevel}`;
      case 'craft_level_too_low': return `Requires craft level ${recipe.requiredCraftLevel}`;
      case 'class_restricted': return `${(recipe.classRestriction ?? []).join(', ')} only`;
      case 'not_learned': return 'Not learned yet: find its recipe first';
      case 'missing_ingredients': return 'Missing materials';
      case 'wrong_station': return this.stationReason();
      case 'no_target': return 'Nothing in your bags it can work on';
      default: return ENQUEUE_ERROR_TEXT[reason as keyof typeof ENQUEUE_ERROR_TEXT] ?? '';
    }
  }

  private renderCommissions(c: ClientCraftingState): string {
    const me = this.lastUsername;
    const incoming = this.lastCommissions.filter(cm => cm.crafter === me);
    const outgoing = this.lastCommissions.filter(cm => cm.owner === me);
    const blocks: string[] = [];
    blocks.push(this.commissionGroup('Requests for you', incoming, 'in',
      'Nobody has asked you for work. Party members, friends and guildmates can send you their gear to work on.'));
    blocks.push(this.commissionGroup('Your requests', outgoing, 'out',
      'Ask someone of another class to upgrade, socket or enchant your gear. Your item comes back when the work is done.'));
    blocks.push(this.renderAskList(c));
    return blocks.join('');
  }

  private commissionGroup(title: string, list: ClientCommission[], side: 'in' | 'out', empty: string): string {
    const rows = list.map(cm => this.commissionRow(cm, side)).join('');
    return `<div class="craft-commission-group">
      <h2>${escapeHtml(title)}${list.length > 0 ? ` (${list.length})` : ''}</h2>
      ${rows ? `<div class="craft-commission-list">${rows}</div>` : `<div class="craft-queue-empty">${escapeHtml(empty)}</div>`}
    </div>`;
  }

  private commissionRow(cm: ClientCommission, side: 'in' | 'out'): string {
    const item = itemKeyName(cm.targetKey, this.lookup);
    const insert = cm.insertItemId ? ` with ${itemKeyName(cm.insertItemId, this.lookup)}` : '';
    const who = side === 'in' ? cm.owner : cm.crafter;
    const title = `${cm.recipeName} on ${item}${insert}`;
    const status = cm.accepted
      ? (side === 'in' ? 'In your queue' : `${who} is working on it`)
      : (side === 'in' ? `From ${who} · expires ${expiryText(cm.expiresAt)}` : `Waiting for ${who} · expires ${expiryText(cm.expiresAt)}`);
    const facts = [
      status,
      cm.tipGold > 0 ? `${cm.tipGold.toLocaleString()}g tip` : '',
      `${side === 'in' ? 'Your' : 'Their'} chance ${percentText(cm.successChance)}`,
    ].filter(Boolean).join(' · ');
    const id = escapeHtml(cm.id);
    const recipe = cm.accepted ? undefined : this.findRecipe(cm.recipeId);
    const away = side === 'in' && !!recipe && stationBlock(recipe, this.roomTypeId) !== null;
    let station = '';
    if (recipe && side === 'in') station = this.stationLine(recipe) + (away ? `<div class="craft-recipe-reason" data-reason="wrong_station">${this.stationReason()}</div>` : '');
    else if (recipe?.stationTypeIds?.length) station = `<div class="craft-station">${escapeHtml(who)} has to start it in: ${stationNamesHtml(recipe, this.worldCache)}</div>`;
    const actions = cm.accepted
      ? ''
      : side === 'in'
        ? `<button class="craft-queue-btn" data-commission="${id}" data-answer="accept"${away ? ' disabled' : ''}>Accept</button><button class="craft-cancel-btn" data-commission="${id}" data-answer="decline">Decline</button>`
        : `<button class="craft-cancel-btn" data-commission="${id}" data-answer="withdraw">Withdraw</button>`;
    return `<div class="craft-commission-row">
      ${this.itemIcon(cm.targetKey, 'craft-queue-icon')}
      <div class="craft-queue-text">
        <div class="craft-queue-name">${escapeHtml(title)}</div>
        <div class="craft-queue-status">${escapeHtml(facts)}</div>
        ${station}
      </div>
      ${actions ? `<div class="craft-commission-actions">${actions}</div>` : ''}
    </div>`;
  }

  private renderAskList(c: ClientCraftingState): string {
    const seen = new Set<string>();
    const recipes = [...c.recipes, ...c.commissionRecipes ?? []]
      .filter(r => r.enhance && !seen.has(r.id) && seen.add(r.id))
      .sort((a, b) => (a.classRestriction?.[0] ?? '').localeCompare(b.classRestriction?.[0] ?? '')
        || (a.requiredCraftLevel ?? 0) - (b.requiredCraftLevel ?? 0));
    const rows = recipes.map(recipe => {
      const crafters = eligibleCrafters(recipe, this.lastCrafters);
      const sub = crafters.length > 0
        ? `${crafters.length === 1 ? crafters[0].username : `${crafters.length} people`} can do this`
        : 'Nobody you know can do this yet';
      return `<div class="craft-commission-row">
        ${this.glyphIcon(recipe, 'craft-queue-icon')}
        <div class="craft-queue-text">
          <div class="craft-queue-name">${escapeHtml(recipe.name)}${this.classTag(recipe)}</div>
          <div class="craft-queue-status">${escapeHtml(sub)}</div>
        </div>
        <button class="craft-ask-btn" data-recipe-id="${escapeHtml(recipe.id)}"${guestOff('commission') || (crafters.length > 0 ? '' : ' disabled')}>Ask</button>
      </div>`;
    }).join('');
    return `<div class="craft-commission-group">
      <h2>Ask for work</h2>
      ${rows ? `<div class="craft-commission-list">${rows}</div>` : '<div class="craft-queue-empty">No work to ask for.</div>'}
    </div>`;
  }
}

function expiryText(expiresAt: number): string {
  const left = expiresAt - Date.now();
  if (left <= HOUR_MS) return 'within the hour';
  return `in ${Math.ceil(left / HOUR_MS)}h`;
}
