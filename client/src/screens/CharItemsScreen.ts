import type { GameClient } from '../network/GameClient';
import { confirmDialog } from '../ui/ConfirmDialog';
import type {
  ServerStateMessage,
  ServerEquipBlockedMessage,
  MailboxEntry,
  TradeOffer,
  TradeState,
  ClassName,
  EquipSlot,
  ItemDefinition,
  SetDefinition,
  SkillDefinition,
  ActiveElixir,
  PlayerLook,
  SetLook,
} from '@idle-party-rpg/shared';
import { ELEMENT_RESIST_FIELDS, MAX_STATUS_RESIST_PERCENT, SOLO_HELP_FULL_LEVELS, SOLO_HELP_LAST_LEVEL, STATUS_RESIST_FIELDS, activeSetLook, computeActiveSetBonuses, elementResistPercent, knowsRecipe, statusResistPercent, townNameOf } from '@idle-party-rpg/shared';
import { COMBAT_PACE, MAX_GOLD, MAX_STACK, itemSellValue, paceHitDamage, describePotion, describeElixirBonuses, isElixirActive } from '@idle-party-rpg/shared';
import {
  computeEquipmentBonuses,
  classIconHtml,
  CLASS_DEFINITIONS,
  CLASS_GLYPHS,
  getSkillsForClass,
  getOwnedItemIds,
  getEquippedItemIds,
  canClassEquipItem,
  getItemEffectText,
  resolveActionOrder,
} from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { noteSubView } from '../network/ActivityTracker';
import type { WorldCache } from '../network/WorldCache';
import {
  RARITY_ORDER,
  SLOT_LABELS,
  renderItemIcon,
  renderItemCell,
  renderEmptySlotIcon,
  RARITY_COLORS,
  rarityNameHtml,
  escapeHtml,
  wireRoleButtons,
  writeItemSquareQty,
} from '../ui/ItemIcon';
import { ITEM_POPUP_CLOSE_HTML, renderItemPopupContent } from '../ui/ItemPopup';
import { renderEquipCompareBlock } from '../ui/EquipCompare';
import { artworkUrl, missingAssetRetryCount, renderTrackedImg } from '../ui/assets';
import { bringToFront, registerDismiss, release } from '../ui/ModalStack';
import { LoadoutsModal, loadoutsButtonHtml } from '../ui/LoadoutsModal';
import { LookWindow, lookButtonHtml } from '../ui/LookWindow';
import { closeHomes, openHomes } from '../ui/openHomes';
import { companionHtml, ownLook, paintDye } from '../ui/look';
import { setLookHtml } from '../ui/setLook';
import { ItemDrag } from '../ui/ItemDrag';
import { itemWarning } from '../ui/bulkSale';
import { openMarket } from '../ui/MarketWindow';
import { canSalvage, salvageConfirm, salvageLimit } from '../ui/salvage';
import { doorHiresText } from '../ui/travelWarnings';
import { ELEMENT_RESIST_TOOLTIPS } from '../ui/damageTypes';
import { classAttackSkill, renderSkillCardChip, renderSkillCardMeta } from '../ui/SkillCardChip';
import { BestiaryCard, BestiaryModal } from '../ui/BestiaryModal';
import { explorationCardHtml } from '../ui/ExplorationCard';
import { FactionsPane } from '../ui/factions';
import { deferWhilePressed, setHtml } from '../ui/render';
import { renderSegments, wireSegments } from '../ui/Segments';
import { pausedLimit } from '../ui/QuestLogModel';
import { xpGaugeLines, xpSinceLine } from '../ui/XpGaugeText';
import { guestOff } from '../ui/visiting';

/** First row of the gear grid. */
const LEFT_SLOTS: EquipSlot[] = ['head', 'shoulders', 'chest', 'gloves', 'foot', 'mainhand'];

/** Second row of the gear grid. */
const RIGHT_SLOTS: EquipSlot[] = ['back', 'necklace', 'bracers', 'ring', 'relic', 'offhand'];

/** Bag items an equipment slot accepts. */
const SLOT_ACCEPTS: Partial<Record<EquipSlot, EquipSlot[]>> = {
  mainhand: ['mainhand', 'twohanded'],
};

/** An item on its way from the bag, or from the slot it is worn in. */
interface DraggedItem {
  itemId: string;
  slot?: EquipSlot;
}

const DAY_MS = 24 * 60 * 60 * 1000;

type SortMode = 'rarity' | 'type' | 'newest';

type HeroTab = 'gear' | 'skills' | 'stats' | 'factions';

const HERO_TABS: readonly HeroTab[] = ['gear', 'skills', 'stats', 'factions'];
const HERO_TAB_KEY = 'heroTab';
const PRIORITY_PENDING_MS = 3000;

function isHeroTab(value: string | null): value is HeroTab {
  return HERO_TABS.includes(value as HeroTab);
}

function slotAccepts(slot: EquipSlot, equipSlot: EquipSlot): boolean {
  return (SLOT_ACCEPTS[slot] ?? [slot]).includes(equipSlot);
}

/** When a player's gift goes back to them, or '' for one that stays. */
function expiryText(entry: MailboxEntry, now: number): string {
  if (entry.expiresAt === undefined) return '';
  const days = Math.ceil((entry.expiresAt - now) / DAY_MS);
  if (days <= 1) return 'Goes back to them within a day';
  return `Goes back to them in ${days} days`;
}

/** Display order within the inventory when sorting by type (and matching header buckets). */
const SLOT_ORDER: Record<string, number> = {
  head: 0, shoulders: 1, chest: 2, bracers: 3, gloves: 4,
  mainhand: 5, offhand: 6, twohanded: 7, foot: 8,
  ring: 9, necklace: 10, back: 11, relic: 12,
};

/** Rarity buckets in display order (best first). */
const RARITY_BUCKET_ORDER = ['heirloom', 'legendary', 'epic', 'rare', 'uncommon', 'common', 'janky'];

/** Tooltip descriptions for the condensed stat-card abbreviations. */
const STAT_TOOLTIPS: Record<string, { full: string; desc: string }> = {
  ATK: { full: 'Attack', desc: 'Damage you deal per attack (base + equipment).' },
  DR: { full: 'Damage Reduction', desc: 'Reduces incoming physical damage (per hit).' },
  MR: { full: 'Magic Resistance', desc: 'Reduces incoming magical damage, fire, cold, nature and dark included. Holy damage is unaffected.' },
  HP: { full: 'Hit Points', desc: 'Maximum health pool.' },
  stunResistPercent: { full: 'Stun Resistance', desc: `Stuns and silences on you end sooner. Never above ${MAX_STATUS_RESIST_PERCENT}%.` },
  dotResistPercent: { full: 'Poison and Bleed Resistance', desc: `Poisons, bleeds and curses hurt you less. Never above ${MAX_STATUS_RESIST_PERCENT}%.` },
  ...ELEMENT_RESIST_TOOLTIPS,
  SOLO: {
    full: 'On your own',
    desc: `In rooms, monsters above your level lose this much of their level advantage while you fight alone. It fades from ${SOLO_HELP_FULL_LEVELS + 1} levels above and ends at ${SOLO_HELP_LAST_LEVEL}. Hires count as company, and bosses lose nothing.`,
  },
};

export class CharItemsScreen implements Screen {
  private container: HTMLElement;
  private gameClient: GameClient;
  private worldCache: WorldCache;
  private isActive = false;

  private contentEl!: HTMLElement;
  private segmentsEl!: HTMLElement;
  private tab: HeroTab = 'gear';
  private tabScrollTop: Record<HeroTab, number> = { gear: 0, skills: 0, stats: 0, factions: 0 };
  private factionsPane!: FactionsPane;
  private hasFactions = false;
  private skillsNeedAttention = false;

  private portraitEl!: HTMLElement;
  private bannerTitleEl!: HTMLElement;
  private equipLeftCol!: HTMLElement;
  private equipRightCol!: HTMLElement;
  private skillStripEl!: HTMLElement;
  private priorityEl!: HTMLElement;
  private priorityFocus: { skillId: string; move: string } | null = null;
  private pendingPriority: { order: string[]; expiresAt: number } | null = null;

  private statCardEl!: HTMLElement;
  private statListEl!: HTMLElement;
  private metaRowEl!: HTMLElement;
  private xpFill!: HTMLElement;
  private xpLabelEl!: HTMLElement;
  private xpGaugeEl!: HTMLElement;
  private xpSinceEl!: HTMLElement;
  private longFightTimer: ReturnType<typeof setTimeout> | undefined;
  private summaryXpLabelEl!: HTMLElement;
  private summaryXpFill!: HTMLElement;
  private summarySkillsEl!: HTMLElement;
  private classPassiveEl!: HTMLElement;
  private bestiaryCard!: BestiaryCard;
  private bestiaryModal: BestiaryModal;
  private loadoutsModal: LoadoutsModal;
  private readonly lookWindow: LookWindow;
  private showRoom?: (roomId: string) => void;
  private lastLookKey = '';
  private explorationEl!: HTMLElement;
  private lastExplorationKey = '';

  private inventoryGrid!: HTMLElement;
  private consumablesEl!: HTMLElement;
  private lastBelt: (string | null)[] = [];
  private lastElixir: ActiveElixir | null = null;
  private lastConsumablesKey = '';
  private inventoryCountEl!: HTMLElement;
  private mailboxContainer!: HTMLElement;
  private tradesContainer!: HTMLElement;
  private sentTradesContainer!: HTMLElement;
  private modalOverlay!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private sortSelect!: HTMLSelectElement;

  private unsubscribe?: () => void;
  private unsubEquipBlocked?: () => void;
  private unsubBestiary?: () => void;
  private unsubErrors?: () => void;

  private itemDefs: Record<string, ItemDefinition> = {};
  private itemDefsJson = '';
  private itemDefsVersion = 0;
  private setDefs: Record<string, SetDefinition> = {};

  private lastEquipment: Record<string, string | null> = {};
  private lastInventory: Record<string, number> = {};
  private questKeptItemIds = new Set<string>();
  private lastClassName = '';
  private lastMailbox: MailboxEntry[] = [];
  private lastProposedTrades: TradeState[] = [];
  private lastUsername = '';

  private lastEquipKey = '';
  private lastInvKey = '';
  private renderedInvOrderKey = '';
  private renderedInvCounts: Record<string, number> = {};
  private invCountsPatched = false;
  private lastSkillKey = '';
  private lastMailboxKey = '';
  private lastTradesKey = '';
  private lastHeroKey = '';
  private lastStatKey = '';

  private searchFilter = '';
  private sortMode: SortMode = 'type';
  private sortPrefLoaded = false;

  private skillPopupOpen = false;
  private statTooltipTeardown?: () => void;
  private onOpenTrade?: (tradeId: string) => void;
  private drag!: ItemDrag<DraggedItem>;
  private sellZone!: HTMLElement;
  /** A push arrived while an item was being dragged. */
  private repaintAfterDrag = false;

  constructor(containerId: string, gameClient: GameClient, worldCache: WorldCache) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.gameClient = gameClient;
    this.worldCache = worldCache;
    this.bestiaryModal = new BestiaryModal(gameClient);
    this.loadoutsModal = new LoadoutsModal(gameClient);
    this.lookWindow = new LookWindow(gameClient, worldCache);

    this.buildDOM();
  }

  setOnOpenTrade(cb: (tradeId: string) => void): void {
    this.onOpenTrade = cb;
  }

  setSubTab(sub: string): void {
    if (isHeroTab(sub)) this.selectTab(sub);
  }

  getSubTab(): string {
    return this.tab;
  }

  onActivate(): void {
    this.isActive = true;

    this.unsubscribe = this.gameClient.subscribe(() => deferWhilePressed(this.container, () => this.repaint()));

    this.unsubEquipBlocked = this.gameClient.onEquipBlocked((msg) => {
      if (this.isActive) this.showEquipBlockedModal(msg);
    });

    this.unsubErrors = this.gameClient.onServerError((message, code) => {
      if (this.isActive && code === 'item_use_refused') this.showNotice("That didn't work", message);
    });

    this.unsubBestiary = this.gameClient.onBestiary(() => deferWhilePressed(this.container, () => this.repaint()));
    if (this.gameClient.lastState?.character?.mastery) this.gameClient.requestBestiary();

    const state = this.gameClient.lastState;
    if (state) this.updateFromState(state);
  }

  setShowRoom(showRoom: (roomId: string) => void): void {
    this.showRoom = showRoom;
  }

  onDeactivate(): void {
    this.isActive = false;
    this.drag.cancel();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.unsubEquipBlocked?.();
    this.unsubEquipBlocked = undefined;
    this.unsubBestiary?.();
    this.unsubBestiary = undefined;
    this.unsubErrors?.();
    this.unsubErrors = undefined;
    clearTimeout(this.longFightTimer);
    this.bestiaryModal.close();
    this.loadoutsModal.close();
    this.lookWindow.close();
    closeHomes();
    this.hideModal();
    this.closeSkillPopup();
    this.removeStatTooltip();
  }

  /** A repaint would replace the dragged cell and the places it can go, so it waits for the drag to end, however long. */
  private repaint(): void {
    if (this.drag.active) {
      this.repaintAfterDrag = true;
      return;
    }
    const state = this.gameClient.lastState;
    if (this.isActive && state) this.updateFromState(state);
  }

  prebuild(): void {
    const state = this.gameClient.lastState;
    if (state) this.updateFromState(state);
  }

  private buildDOM(): void {
    const savedTab = sessionStorage.getItem(HERO_TAB_KEY);
    if (isHeroTab(savedTab)) this.tab = savedTab;

    this.container.innerHTML = `
      <div class="charitems-content" data-hero-tab="${this.tab}">
        <div class="hero-segments"></div>

        <div class="hero-pane hero-pane-gear" data-pane="gear">
          <div class="items-mailbox"></div>
          <div class="items-trades"></div>

          <div class="hero-loadout">
            <div class="hero-banner">
              <div class="charitems-portrait hero-portrait"></div>
              <div class="hero-banner-main">
                <div class="hero-banner-title"></div>
                <div class="charitems-stat-card"></div>
              </div>
            </div>
            <div class="items-equip-panel">
              <div class="items-equip-col items-equip-left"></div>
              <div class="items-equip-col items-equip-right"></div>
            </div>
            <button type="button" class="hero-loadouts-btn">Loadouts</button>
            <div class="hero-summary">
              <div class="hero-summary-xp">
                <div class="character-xp-label"><span>XP</span><span class="hero-summary-xp-numbers"></span></div>
                <div class="charitems-xp-bar" aria-hidden="true"><div class="charitems-xp-fill"></div></div>
              </div>
              <div class="hero-summary-skills"></div>
              <div class="hero-summary-links">
                <button type="button" class="hero-summary-link" data-nav="items:skills">All skills</button>
                <button type="button" class="hero-summary-link" data-nav="items:stats">All stats</button>
              </div>
            </div>
          </div>

          <div class="hero-inventory">
            <div class="hero-consumables"></div>
            <div class="items-search-sort">
              <div class="hero-inv-head">
                <div class="items-section-label">Inventory <span class="items-section-count"></span></div>
                <button type="button" class="social-action-btn hero-market-btn"${guestOff('market')}>Market</button>
              </div>
              <input type="text" class="items-search-input" placeholder="Search..." aria-label="Search items" enterkeyhint="search" />
              <select class="items-sort-select" aria-label="Sort items">
                <option value="type">Type</option>
                <option value="rarity">Rarity</option>
                <option value="newest">Newest</option>
              </select>
            </div>
            <div class="items-inv-grid"></div>
          </div>

          <div class="items-trades-sent"></div>
        </div>

        <div class="hero-pane hero-pane-skills" data-pane="skills">
          <button type="button" class="hero-loadouts-btn">Loadouts</button>
          <div class="charitems-skills-strip"></div>
          <div class="hero-priority"></div>
        </div>

        <div class="hero-pane hero-pane-stats" data-pane="stats">
          <div class="hero-stats-col">
            <div class="charitems-meta-row"></div>
            <div class="charitems-xp-bar-wrap">
              <div class="character-xp-label">
                <span>XP</span>
                <span class="charitems-xp-numbers">0 / 100</span>
              </div>
              <div class="charitems-xp-bar" aria-hidden="true">
                <div class="charitems-xp-fill"></div>
              </div>
              <div class="charitems-xp-gauge"></div>
              <div class="charitems-xp-rate-row">
                <span class="charitems-xp-rate-since"></span>
                <button type="button" class="charitems-xp-rate-reset" aria-label="Reset the XP counter">&#x21bb;</button>
              </div>
            </div>
            <button type="button" class="hero-look-btn" hidden></button>
            <button type="button" class="hero-home-btn" hidden></button>
            <div class="hero-stat-list"></div>
            <div class="charitems-passive-info"></div>
          </div>
          <div class="hero-stats-side">
            <div class="charitems-bestiary"></div>
            <div class="hero-exploration"></div>
          </div>
        </div>

        <div class="hero-pane hero-pane-factions" data-pane="factions"></div>
      </div>
      <div class="items-sell-zone" hidden></div>
      <div class="items-modal-overlay" style="display:none"></div>
    `;

    this.contentEl = this.container.querySelector('.charitems-content')!;
    this.segmentsEl = this.container.querySelector('.hero-segments')!;
    wireSegments(this.segmentsEl, (id) => {
      if (isHeroTab(id)) this.selectTab(id);
    });
    this.renderSegmentBar();
    wireRoleButtons(this.contentEl);
    this.container.querySelector('.hero-market-btn')!.addEventListener('click', () => openMarket(this.gameClient, this.worldCache));
    for (const btn of this.container.querySelectorAll('.hero-loadouts-btn')) {
      btn.addEventListener('click', () => this.loadoutsModal.open());
    }

    this.container.querySelector('.hero-look-btn')!.addEventListener('click', () => this.lookWindow.open());
    this.container.querySelector('.hero-home-btn')!.addEventListener('click', () => void openHomes(this.gameClient, { showRoom: roomId => this.showRoom?.(roomId) }));

    this.portraitEl = this.container.querySelector('.charitems-portrait')!;
    this.bannerTitleEl = this.container.querySelector('.hero-banner-title')!;
    const slotsContainer = this.container.querySelector('.items-equip-panel')!;
    this.equipLeftCol = slotsContainer.querySelector('.items-equip-left')!;
    this.equipRightCol = slotsContainer.querySelector('.items-equip-right')!;

    this.skillStripEl = this.container.querySelector('.charitems-skills-strip')!;
    this.priorityEl = this.container.querySelector('.hero-priority')!;
    this.statCardEl = this.container.querySelector('.charitems-stat-card')!;
    this.statListEl = this.container.querySelector('.hero-stat-list')!;
    this.metaRowEl = this.container.querySelector('.charitems-meta-row')!;
    this.xpFill = this.container.querySelector('.hero-pane-stats .charitems-xp-fill')!;
    this.summaryXpLabelEl = this.container.querySelector('.hero-summary-xp-numbers')!;
    this.summaryXpFill = this.container.querySelector('.hero-summary .charitems-xp-fill')!;
    this.summarySkillsEl = this.container.querySelector('.hero-summary-skills')!;
    this.xpLabelEl = this.container.querySelector('.charitems-xp-numbers')!;
    this.xpGaugeEl = this.container.querySelector('.charitems-xp-gauge')!;
    this.xpSinceEl = this.container.querySelector('.charitems-xp-rate-since')!;
    this.classPassiveEl = this.container.querySelector('.charitems-passive-info')!;
    const bestiaryEl = this.container.querySelector<HTMLElement>('.charitems-bestiary')!;
    this.bestiaryCard = new BestiaryCard(bestiaryEl);
    bestiaryEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.bestiary-view-all')) this.bestiaryModal.open();
    });
    this.explorationEl = this.container.querySelector('.hero-exploration')!;
    this.factionsPane = new FactionsPane(this.container.querySelector('.hero-pane-factions')!, this.worldCache);

    this.inventoryGrid = this.container.querySelector('.items-inv-grid')!;
    this.consumablesEl = this.container.querySelector('.hero-consumables')!;
    this.consumablesEl.addEventListener('click', (e) => {
      const itemId = (e.target as HTMLElement).closest<HTMLElement>('[data-consumable-item]')?.dataset.consumableItem;
      if (itemId && this.itemDefs[itemId]) this.showItemPopup(itemId, 'inventory', undefined);
    });
    wireRoleButtons(this.consumablesEl);
    this.inventoryCountEl = this.container.querySelector('.hero-inventory .items-section-count')!;
    this.mailboxContainer = this.container.querySelector('.items-mailbox')!;
    this.tradesContainer = this.container.querySelector('.items-trades')!;
    this.sentTradesContainer = this.container.querySelector('.items-trades-sent')!;
    this.modalOverlay = this.container.querySelector('.items-modal-overlay')!;
    this.searchInput = this.container.querySelector('.items-search-input')!;
    this.sortSelect = this.container.querySelector('.items-sort-select')!;

    this.container.querySelector('.charitems-xp-rate-reset')!.addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Reset the XP counter?', confirmLabel: 'Reset' })) return;
      this.gameClient.resetXpRate();
    });

    this.mailboxContainer.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-mb-action]') as HTMLButtonElement | null;
      if (!btn) return;
      const action = btn.getAttribute('data-mb-action');
      const id = btn.getAttribute('data-entry-id');
      if (!id) return;
      if (action === 'accept') this.gameClient.sendAcceptGift(id);
      if (action === 'deny') this.gameClient.sendDenyGift(id);
      if (action === 'discard') void this.discardGift(id);
    });
    this.tradesContainer.addEventListener('click', (e) => this.onTradeClick(e));
    this.sentTradesContainer.addEventListener('click', (e) => this.onTradeClick(e));

    this.modalOverlay.addEventListener('click', (e) => this.onModalClick(e));
    wireRoleButtons(this.modalOverlay);

    this.searchInput.addEventListener('input', () => {
      this.searchFilter = this.searchInput.value.toLowerCase();
      this.renderInventory();
    });
    this.sortSelect.addEventListener('change', () => {
      this.sortMode = this.sortSelect.value as SortMode;
      this.persistSortPref();
      this.renderInventory();
    });

    slotsContainer.addEventListener('click', (e) => {
      const slotEl = (e.target as HTMLElement).closest('.items-equip-slot-square[data-slot]') as HTMLElement | null;
      if (!slotEl) return;
      const slot = slotEl.getAttribute('data-slot') as EquipSlot;
      const itemId = slotEl.getAttribute('data-item-id');
      if (slot && itemId) {
        this.showItemPopup(itemId, 'equipped', slot);
      } else if (slot) {
        this.showSlotPicker(slot);
      }
    });

    this.inventoryGrid.addEventListener('click', (e) => {
      const cell = (e.target as HTMLElement).closest('.item-cell');
      const itemId = cell?.querySelector('.item-square[data-item]')?.getAttribute('data-item');
      if (itemId) this.showItemPopup(itemId, 'inventory', undefined);
    });

    this.sellZone = this.container.querySelector('.items-sell-zone')!;
    this.drag = new ItemDrag<DraggedItem>(this.container.querySelector<HTMLElement>('.hero-pane-gear')!, {
      sourceAt: (target) => this.dragSourceAt(target),
      onStart: ({ item }) => this.markDropTargets(item),
      targetAt: (under) => under.closest<HTMLElement>('.item-drop-ok, .item-drop-blocked'),
      onEnd: () => this.endDrag(),
      onDrop: (item, target) => this.dropItem(item, target),
      scroller: this.contentEl,
    });

    this.skillStripEl.addEventListener('click', (e) => {
      const slot = (e.target as HTMLElement).closest('.charitems-skill-slot[data-slot-index]') as HTMLElement | null;
      if (!slot) return;
      if (slot.classList.contains('locked')) return;
      const idx = parseInt(slot.getAttribute('data-slot-index')!, 10);
      this.openSkillPopup(idx);
    });

    this.priorityEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-priority-move]');
      const skillId = btn?.closest<HTMLElement>('[data-skill-id]')?.dataset.skillId;
      if (btn && skillId) this.movePriority(skillId, btn.dataset.priorityMove!);
    });

    this.statCardEl.addEventListener('click', (e) => {
      const stat = (e.target as HTMLElement).closest('.charitems-stat');
      const labelEl = stat?.querySelector<HTMLElement>('.charitems-stat-label[data-tooltip]');
      if (!labelEl) return;
      e.stopPropagation();
      this.showStatTooltip(labelEl);
    });
  }

  private dragSourceAt(target: Element): { item: DraggedItem; el: HTMLElement } | null {
    const worn = target.closest<HTMLElement>('.items-equip-slot-square[data-slot]');
    if (worn) {
      const itemId = worn.dataset.itemId;
      return itemId ? { item: { itemId, slot: worn.dataset.slot as EquipSlot }, el: worn } : null;
    }
    const square = target.closest('.items-inv-grid .item-cell')?.querySelector<HTMLElement>('.item-square[data-item]');
    const itemId = square?.dataset.item;
    return square && itemId && this.itemDefs[itemId] ? { item: { itemId }, el: square } : null;
  }

  private markDropTargets({ itemId, slot }: DraggedItem): void {
    const def = this.itemDefs[itemId];
    if (slot) {
      this.inventoryGrid.closest('.hero-inventory')!.classList.add('item-drop-ok');
      return;
    }
    for (const el of this.container.querySelectorAll<HTMLElement>('.items-equip-slot-square[data-slot]')) {
      if (!def?.equipSlot || !slotAccepts(el.dataset.slot as EquipSlot, def.equipSlot) || el.dataset.itemId === itemId) continue;
      el.classList.add(this.canUse(def) ? 'item-drop-ok' : 'item-drop-blocked');
    }
    const kept = this.questKeptItemIds.has(itemId);
    this.sellZone.textContent = kept ? 'Needed for a quest' : `Drop here to sell (${this.sellPrice(def)}g each)`;
    this.sellZone.classList.toggle('item-drop-ok', !kept);
    this.sellZone.hidden = false;
  }

  private endDrag(): void {
    for (const el of this.container.querySelectorAll('.item-drop-ok, .item-drop-blocked')) el.classList.remove('item-drop-ok', 'item-drop-blocked');
    this.sellZone.hidden = true;
    if (!this.repaintAfterDrag) return;
    this.repaintAfterDrag = false;
    this.repaint();
  }

  /** The bag may have changed during the drag, so everything is checked again against the latest state. */
  private dropItem({ itemId, slot }: DraggedItem, target: HTMLElement): void {
    const def = this.itemDefs[itemId];
    if (!def) return;
    if (slot) {
      if (this.lastEquipment[slot] === itemId) this.gameClient.sendUnequipItem(slot);
      return;
    }
    if ((this.lastInventory[itemId] ?? 0) < 1) return;
    if (target === this.sellZone) {
      if (this.questKeptItemIds.has(itemId)) this.showItemPopup(itemId, 'inventory', undefined);
      else this.startSell(itemId, def, () => this.hideModal());
    } else if (this.canUse(def)) {
      this.gameClient.sendEquipItem(itemId);
    } else {
      this.showItemPopup(itemId, 'inventory', undefined);
      this.pulseClassRestriction();
    }
  }

  private selectTab(tab: HeroTab): void {
    if (tab === this.tab) return;
    this.tabScrollTop[this.tab] = this.contentEl.scrollTop;
    this.tab = tab;
    this.contentEl.dataset.heroTab = tab;
    this.contentEl.scrollTop = this.tabScrollTop[tab];
    this.renderSegmentBar();
    sessionStorage.setItem(HERO_TAB_KEY, tab);
    noteSubView('items', tab);
  }

  private renderSegmentBar(): void {
    const waitingTrades = this.lastProposedTrades.filter(t => this.isWaitingOnMe(t)).length;
    setHtml(this.segmentsEl, renderSegments([
      { id: 'gear', label: 'Gear', badge: this.lastMailbox.length + waitingTrades },
      { id: 'skills', label: 'Skills', badge: this.skillsNeedAttention },
      { id: 'stats', label: 'Stats' },
      ...(this.hasFactions ? [{ id: 'factions', label: 'Factions' }] : []),
    ], this.tab));
  }

  private isWaitingOnMe(trade: TradeState): boolean {
    return trade.lastUpdatedBy !== this.lastUsername;
  }

  private onTradeClick(e: Event): void {
    const target = e.target as HTMLElement;
    const cancelBtn = target.closest<HTMLButtonElement>('button[data-trade-cancel]');
    if (cancelBtn) {
      const id = cancelBtn.getAttribute('data-trade-cancel');
      if (id) void this.confirmCancelTrade(id);
      return;
    }
    const id = target.closest('[data-trade-id]')?.getAttribute('data-trade-id');
    if (id) this.onOpenTrade?.(id);
  }

  private async confirmCancelTrade(tradeId: string): Promise<void> {
    const confirmed = await confirmDialog({
      title: 'Cancel this trade?',
      body: 'The offer will be withdrawn.',
      confirmLabel: 'Cancel trade',
      cancelLabel: 'Keep trade',
      danger: true,
    });
    if (confirmed) this.gameClient.sendCancelTrade(tradeId);
  }

  /** An unchanged field is the same object between pushes, so definitions are only serialised when a new object arrives. */
  private noteItemDefinitions(defs: Record<string, ItemDefinition>): void {
    if (defs === this.itemDefs) return;
    this.itemDefs = defs;
    const json = JSON.stringify(defs);
    if (json === this.itemDefsJson) return;
    this.itemDefsJson = json;
    this.itemDefsVersion++;
  }

  private updateFromState(state: ServerStateMessage): void {
    const char = state.character;
    if (!char) return;

    this.noteItemDefinitions(state.itemDefinitions ?? {});
    this.patchSellLabel();
    this.setDefs = state.setDefinitions ?? {};
    this.lastEquipment = { ...char.equipment };
    this.lastInventory = { ...char.inventory };
    this.questKeptItemIds = new Set(char.questKeptItemIds ?? []);
    this.lastClassName = char.className;
    this.lastMailbox = state.social?.mailbox ?? [];
    this.lastProposedTrades = state.social?.proposedTrades ?? [];
    this.lastUsername = state.username ?? '';
    this.lastBelt = char.potionBelt ?? [];
    this.lastElixir = isElixirActive(char.activeElixir, Date.now()) ? char.activeElixir : null;

    if (!this.sortPrefLoaded && this.lastUsername) {
      this.sortPrefLoaded = true;
      const saved = this.loadSortPref();
      if (saved && saved !== this.sortMode) {
        this.sortMode = saved;
        this.sortSelect.value = saved;
      }
    }

    this.renderHomeButton(state);
    const setLook = activeSetLook(char.equipment, this.setDefs, char.className);
    const lookKey = JSON.stringify([char.className, state.cosmetics?.worn, state.cosmetics?.owned, state.victoryPose, this.worldCache.contentGeneration, setLook, missingAssetRetryCount()]);
    if (lookKey !== this.lastLookKey) {
      this.lastLookKey = lookKey;
      this.renderLook(state, char.className, setLook);
    }

    const heroKey = `${char.className}|${this.attackType(char)}|${missingAssetRetryCount()}`;
    if (heroKey !== this.lastHeroKey) {
      this.lastHeroKey = heroKey;
      this.renderClassPassive(char);
    }

    const equipKey = JSON.stringify(char.equipment) + '|' + this.itemDefsVersion;
    if (equipKey !== this.lastEquipKey) {
      this.lastEquipKey = equipKey;
      this.renderEquipment(char);
    }

    const invKey = JSON.stringify(char.inventory) + '|' + char.className + '|' + this.itemDefsVersion;
    if (invKey !== this.lastInvKey) {
      this.lastInvKey = invKey;
      this.renderInventory();
    }

    const consumablesKey = this.consumablesKey();
    if (consumablesKey !== this.lastConsumablesKey) {
      this.lastConsumablesKey = consumablesKey;
      this.renderConsumables();
    }

    const skillKey = JSON.stringify(char.skillLoadout) + '|' + char.level
      + '|' + this.worldCache.contentGeneration
      + '|' + JSON.stringify(char.grantedSkillIds ?? []);
    if (!this.skillPopupOpen && skillKey !== this.lastSkillKey) {
      this.lastSkillKey = skillKey;
      this.renderSkillStrip(state);
    }

    const paused = pausedLimit(char);
    const statKey = JSON.stringify({
      d: char.baseDamage,
      hp: char.maxHp,
      type: this.attackType(char),
      eq: char.equipment,
      lvl: char.level,
      gold: char.gold,
      xp: char.xp,
      xpNext: char.xpForNextLevel,
      paused: paused?.questId,
      solo: state.soloHelp,
      defs: this.itemDefsVersion,
    });
    if (statKey !== this.lastStatKey) {
      this.lastStatKey = statKey;
      this.renderStatCard(state);
      this.renderBannerTitle(char.className, char.level);
      this.renderMetaRow(char.className, char.level, char.gold);
      this.renderXpBar(char.xp, char.xpForNextLevel, !!paused);
    }

    this.renderXpGauge(state);

    const loadoutsLabel = loadoutsButtonHtml(char);
    for (const btn of this.container.querySelectorAll('.hero-loadouts-btn')) setHtml(btn, loadoutsLabel);

    this.bestiaryCard.update(char.mastery, this.gameClient.lastBestiary?.entries ?? [], char.level);
    this.renderExploration(state.unlocked ?? []);

    const mailboxKey = this.itemDefsVersion + '|' + JSON.stringify(this.lastMailbox.map(e => [e, this.mailboxHeld(e), this.purseTooFull(e), expiryText(e, Date.now())]));
    if (mailboxKey !== this.lastMailboxKey) {
      this.lastMailboxKey = mailboxKey;
      this.renderMailbox();
    }

    const tradesKey = this.itemDefsVersion + '|' + JSON.stringify(this.lastProposedTrades.map(t => [t.id, t.status, t.lastUpdatedBy, t.initiator.items.length, t.target?.items.length ?? 0, t.initiator.gold ?? 0, t.target?.gold ?? 0]));
    if (tradesKey !== this.lastTradesKey) {
      this.lastTradesKey = tradesKey;
      this.renderProposedTrades();
    }

    this.hasFactions = this.factionsPane.update(state);
    if (this.tab === 'factions' && !this.hasFactions && this.worldCache.isLoaded) this.selectTab('gear');
    this.renderSegmentBar();
  }

  private renderHomeButton({ home }: ServerStateMessage): void {
    const button = this.container.querySelector<HTMLElement>('.hero-home-btn')!;
    button.hidden = !home;
    if (home) setHtml(button, `<span class="hero-loadouts-label">Home</span><span class="hero-loadouts-detail">${escapeHtml(home.name ?? 'Not there any more')}</span>`);
  }

  private renderLook({ cosmetics, victoryPose }: ServerStateMessage, className: string, setLook: SetLook | null): void {
    const look = ownLook(cosmetics);
    this.renderPortrait(className, look, setLook);
    paintDye(this.portraitEl, look);
    const button = this.container.querySelector<HTMLElement>('.hero-look-btn')!;
    const poses = this.worldCache.getEmotes('victory');
    button.hidden = !cosmetics && poses.length === 0;
    if (!button.hidden) setHtml(button, lookButtonHtml(cosmetics, poses, victoryPose));
  }

  private renderPortrait(className: string, look: PlayerLook | undefined, setLook: SetLook | null): void {
    const img = renderTrackedImg(artworkUrl('class', className), {
      className: 'hero-portrait-img',
      alt: `${className} portrait`,
      lazy: true,
    });
    const glyph = CLASS_GLYPHS[className] ?? escapeHtml(className.charAt(0));
    this.portraitEl.innerHTML = `${setLookHtml(setLook)}${img}<span class="hero-portrait-glyph" aria-hidden="true">${glyph}</span>${companionHtml(look)}`;
  }

  private attackType({ className, damageType }: { className: string; damageType?: string }): string {
    return classAttackSkill(className, this.worldCache.getSkillContent().skills)?.damageType
      ?? damageType ?? CLASS_DEFINITIONS[className as ClassName]?.damageType ?? '';
  }

  private renderClassPassive(char: { className: string; damageType?: string }): void {
    const def = CLASS_DEFINITIONS[char.className as ClassName];
    if (!def) {
      this.classPassiveEl.textContent = '';
      return;
    }
    this.classPassiveEl.innerHTML = `
      <strong>${escapeHtml(def.displayName)}</strong> &middot; <em>${escapeHtml(this.attackType(char))}</em><br>
      ${escapeHtml(def.description)}
    `;
  }

  private renderEquipment(char: { equipment: Record<string, string | null>; className: string }): void {
    const renderSlotSquare = (slot: EquipSlot) => {
      const itemId = char.equipment[slot];
      const def = itemId ? this.itemDefs[itemId] : null;
      const dataAttrs: Record<string, string> = { slot, 'item-id': itemId ?? '' };
      if (def && itemId) {
        return renderItemIcon(itemId, def, {
          showSlotIcon: true,
          slotOverride: slot,
          showSetIndicator: true,
          setDefs: this.setDefs,
          extraClass: 'items-equip-slot-square',
          dataAttrs,
          interactive: true,
        });
      }
      return renderEmptySlotIcon(slot, { extraClass: 'items-equip-slot-square', dataAttrs, interactive: true });
    };

    setHtml(this.equipLeftCol, LEFT_SLOTS.map(renderSlotSquare).join(''));
    setHtml(this.equipRightCol, RIGHT_SLOTS.map(renderSlotSquare).join(''));
  }

  private renderSkillStrip(state: ServerStateMessage): void {
    const char = state.character;
    if (!char) return;

    const slots = this.worldCache.getSlotSchedule(char.className);
    const equipped = new Set(char.skillLoadout.equippedSkills.filter(Boolean) as string[]);
    const available = [...(char.skillLoadout.unlockedSkills ?? []), ...(char.grantedSkillIds ?? [])]
      .filter(id => !equipped.has(id))
      .map(id => this.worldCache.getSkill(id));
    const attack = classAttackSkill(char.className, this.worldCache.getSkillContent().skills);
    let html = attack
      ? `<div class="charitems-skill-slot filled attack">
          <span class="charitems-skill-slot-kind">Always on</span>
          <span class="charitems-skill-slot-name">${escapeHtml(attack.name)}</span>
          ${renderSkillCardMeta(attack, char.className)}
          <span class="charitems-skill-slot-desc">${escapeHtml(attack.description)}</span>
        </div>`
      : '';
    let attention = false;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const isUnlocked = char.level >= slot.unlocksAtLevel;
      const equippedId = char.skillLoadout.equippedSkills[i] ?? null;
      const skill = equippedId ? this.worldCache.getSkill(equippedId) : null;
      const kind = slot.type === 'active' ? 'Active' : 'Passive';

      if (!isUnlocked) {
        html += `<div class="charitems-skill-slot locked">
          <span class="charitems-skill-slot-kind">${kind}</span>
          <span class="charitems-skill-slot-name">Unlocks at Lv ${slot.unlocksAtLevel}</span>
        </div>`;
      } else if (skill) {
        html += `<div class="charitems-skill-slot filled ${skill.type}" data-slot-index="${i}" role="button" tabindex="0">
          <span class="charitems-skill-slot-name">${escapeHtml(skill.name)}</span>
          ${renderSkillCardMeta(skill, char.className)}
          <span class="charitems-skill-slot-desc">${escapeHtml(skill.description)}</span>
        </div>`;
      } else {
        const canFill = available.some(s => s?.type === slot.type);
        attention ||= canFill;
        html += `<div class="charitems-skill-slot empty${canFill ? ' can-fill' : ''}" data-slot-index="${i}" role="button" tabindex="0">
          <span class="charitems-skill-slot-kind">${kind}</span>
          <span class="charitems-skill-slot-name">${canFill ? `Choose ${slot.type === 'active' ? 'an active' : 'a passive'} skill` : 'Empty slot'}</span>
        </div>`;
      }
    }
    this.skillsNeedAttention = attention;
    setHtml(this.skillStripEl, html || '<div class="ui-empty">No skill slots yet.</div>');
    this.renderSummarySkills(char.skillLoadout.equippedSkills);
    this.renderPriority(char);
  }

  private actionOrder(char: NonNullable<ServerStateMessage['character']>): SkillDefinition[] {
    const equipped = char.skillLoadout.equippedSkills.map(id => (id ? this.worldCache.getSkill(id) ?? null : null));
    const attack = classAttackSkill(char.className, this.worldCache.getSkillContent().skills);
    return resolveActionOrder(equipped, attack, char.skillLoadout.actionOrder);
  }

  private renderPriority(char: NonNullable<ServerStateMessage['character']>): void {
    const order = this.actionOrder(char);
    if (order.length < 2 || !this.worldCache.hasServerSkillCatalog()) {
      setHtml(this.priorityEl, '');
      return;
    }
    const rows = order.map((skill, i) => `
      <li class="hero-priority-row" data-skill-id="${escapeHtml(skill.id)}">
        <span class="hero-priority-rank">${i + 1}</span>
        <span class="hero-priority-name">${escapeHtml(skill.name)}</span>
        ${renderSkillCardChip(skill)}
        <button type="button" class="hero-priority-move" data-priority-move="up" aria-label="Move ${escapeHtml(skill.name)} up"${i === 0 ? ' disabled' : ''}>▲</button>
        <button type="button" class="hero-priority-move" data-priority-move="down" aria-label="Move ${escapeHtml(skill.name)} down"${i === order.length - 1 ? ' disabled' : ''}>▼</button>
      </li>`).join('');
    setHtml(this.priorityEl, `
      <div class="hero-priority-title">Priority</div>
      <div class="hero-priority-note">Instant skills fire on their own. Changes apply from the next fight.</div>
      <ol class="hero-priority-list">${rows}</ol>`);
    this.restorePriorityFocus();
  }

  private movePriority(skillId: string, move: string): void {
    const char = this.gameClient.lastState?.character;
    if (!char) return;
    const order = this.priorityToMove(char);
    const from = order.indexOf(skillId);
    const to = from + (move === 'up' ? -1 : 1);
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    this.priorityFocus = { skillId, move };
    this.pendingPriority = { order: [...order], expiresAt: Date.now() + PRIORITY_PENDING_MS };
    this.gameClient.sendSetActionOrder(order);
  }

  /** The last order sent while the server's push may still be on its way, so a quick second tap builds on the first. */
  private priorityToMove(char: NonNullable<ServerStateMessage['character']>): string[] {
    const current = this.actionOrder(char).map(skill => skill.id);
    const pending = this.pendingPriority;
    if (pending && Date.now() < pending.expiresAt && pending.order.length === current.length && pending.order.every(id => current.includes(id))) {
      return [...pending.order];
    }
    this.pendingPriority = null;
    return current;
  }

  /** Repainting the list drops focus from the button just pressed. */
  private restorePriorityFocus(): void {
    if (!this.priorityFocus) return;
    const { skillId, move } = this.priorityFocus;
    this.priorityFocus = null;
    const rows = [...this.priorityEl.querySelectorAll<HTMLElement>('.hero-priority-row')];
    const row = rows.find(r => r.dataset.skillId === skillId);
    const buttons = row ? [...row.querySelectorAll<HTMLButtonElement>('[data-priority-move]')] : [];
    (buttons.find(b => b.dataset.priorityMove === move && !b.disabled) ?? buttons.find(b => !b.disabled))?.focus({ preventScroll: true });
  }

  private renderSummarySkills(equippedIds: readonly (string | null)[]): void {
    const rows = equippedIds
      .map(id => (id ? this.worldCache.getSkill(id) : null))
      .filter((skill): skill is SkillDefinition => !!skill)
      .map(skill => `<li class="hero-summary-skill ${skill.type}">${escapeHtml(skill.name)}</li>`);
    setHtml(this.summarySkillsEl, rows.length > 0
      ? `<ul class="hero-summary-skill-list">${rows.join('')}</ul>`
      : '<div class="hero-summary-empty">No skills equipped</div>');
  }

  private openSkillPopup(slotIndex: number): void {
    this.closeSkillPopup();

    const state = this.gameClient.lastState;
    if (!state?.character) return;
    const char = state.character;
    const slot = this.worldCache.getSlotSchedule(char.className)[slotIndex];
    if (!slot) return;

    const equippedId = char.skillLoadout.equippedSkills[slotIndex] ?? null;
    const equippedNow = equippedId ? this.worldCache.getSkill(equippedId) : null;

    const equippedIds = new Set(char.skillLoadout.equippedSkills.filter(Boolean) as string[]);
    const unlockedIds = new Set(char.skillLoadout.unlockedSkills);
    const grantedIds = new Set(char.grantedSkillIds ?? []);
    const classSkills = getSkillsForClass(char.className as ClassName, this.worldCache.getSkillContent());

    type Candidate = { skill: SkillDefinition; locked: boolean; granted: boolean };
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    for (const skill of classSkills) {
      if (skill.type !== slot.type) continue;
      seen.add(skill.id);
      const isUnlocked = unlockedIds.has(skill.id);
      const isGranted = grantedIds.has(skill.id);
      if (isUnlocked || isGranted) {
        if (equippedIds.has(skill.id) && skill.id !== equippedId) continue;
        candidates.push({ skill, locked: false, granted: !isUnlocked });
      } else if (skill.unlockLevel !== null) {
        candidates.push({ skill, locked: true, granted: false });
      }
    }

    const grantedExtras: SkillDefinition[] = [];
    for (const id of grantedIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const skill = this.worldCache.getSkill(id);
      if (!skill || skill.type !== slot.type) continue;
      if (equippedIds.has(id) && id !== equippedId) continue;
      grantedExtras.push(skill);
    }
    grantedExtras.sort((a, b) => a.sortOrder - b.sortOrder);
    for (const skill of grantedExtras) {
      candidates.push({ skill, locked: false, granted: true });
    }

    const overlay = document.createElement('div');
    overlay.className = 'charitems-skill-popup-overlay';

    let rowsHtml = '';
    if (candidates.length === 0) {
      rowsHtml = `<div class="charitems-skill-popup-empty">No other ${slot.type} skills available.</div>`;
    } else {
      rowsHtml = candidates.map(({ skill: s, locked, granted }) => {
        const isCurrent = s.id === equippedId;
        const classes = ['charitems-skill-row', s.type];
        if (locked) classes.push('locked');
        const attrs = locked
          ? `data-locked="1"`
          : isCurrent
            ? `data-skill-id="${escapeHtml(s.id)}" data-current="1"`
            : `data-skill-id="${escapeHtml(s.id)}" role="button" tabindex="0"`;
        const tagline = locked
          ? `<div class="charitems-skill-row-locklabel">Unlocks at Lv ${s.unlockLevel}</div>`
          : granted
            ? `<div class="charitems-skill-row-locklabel">Granted by equipment</div>`
            : '';
        return `<div class="${classes.join(' ')}" ${attrs}>
          <div class="charitems-skill-row-name">${escapeHtml(s.name)}${isCurrent ? ' &middot; equipped' : ''}</div>
          <div class="charitems-skill-row-meta">${renderSkillCardMeta(s, char.className)}</div>
          ${tagline}
          <div class="charitems-skill-row-desc">${escapeHtml(s.description)}</div>
        </div>`;
      }).join('');
    }

    overlay.innerHTML = `
      <div class="charitems-skill-popup" role="dialog" aria-modal="true" aria-label="Choose a skill">
        <div class="charitems-skill-popup-title">Slot ${slotIndex + 1} &middot; ${slot.type === 'active' ? 'Active' : 'Passive'} skill</div>
        ${equippedNow ? `<div class="charitems-skill-popup-current">Currently: <strong>${escapeHtml(equippedNow.name)}</strong></div>` : ''}
        <div class="charitems-skill-popup-list">${rowsHtml}</div>
        <div class="charitems-skill-popup-actions">
          <button class="charitems-skill-popup-btn cancel-btn">Cancel</button>
          ${equippedNow ? `<button class="charitems-skill-popup-btn danger clear-btn">Clear slot</button>` : ''}
        </div>
      </div>
    `;

    const close = () => this.closeSkillPopup();

    document.body.appendChild(overlay);
    bringToFront(overlay, close, { view: 'skill_picker' });
    this.skillPopupOpen = true;

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.cancel-btn')?.addEventListener('click', close);
    overlay.querySelector('.clear-btn')?.addEventListener('click', () => {
      this.gameClient.sendUnequipSkill(slotIndex);
      close();
    });

    overlay.querySelectorAll<HTMLElement>('.charitems-skill-row').forEach(row => {
      row.addEventListener('click', () => {
        if (row.getAttribute('data-locked') === '1') return;
        const id = row.getAttribute('data-skill-id');
        const isCurrent = row.getAttribute('data-current') === '1';
        if (!id || isCurrent) return;
        this.gameClient.sendEquipSkill(id, slotIndex);
        close();
      });
    });
    wireRoleButtons(overlay);
    overlay.querySelector<HTMLElement>('.charitems-skill-row[role="button"]')?.focus({ preventScroll: true });
  }

  private closeSkillPopup(): void {
    document.querySelectorAll<HTMLElement>('.charitems-skill-popup-overlay').forEach(el => {
      release(el);
      el.remove();
    });
    this.skillPopupOpen = false;
  }

  private renderStatCard(state: ServerStateMessage): void {
    const char = state.character;
    if (!char) return;
    const bonuses = computeEquipmentBonuses(char.equipment, this.itemDefs, char.level);

    const baseAtk = char.baseDamage;
    const atkLow = paceHitDamage(COMBAT_PACE, char.className, baseAtk + bonuses.bonusAttackMin);
    const atkHigh = paceHitDamage(COMBAT_PACE, char.className, baseAtk + bonuses.bonusAttackMax);
    const atkVal = atkLow === atkHigh ? `${atkLow}` : `${atkLow}-${atkHigh}`;
    const atkType = this.attackType(char);

    const drVal = bonuses.damageReductionMax > 0
      ? (bonuses.damageReductionMin === bonuses.damageReductionMax
          ? `${bonuses.damageReductionMax}`
          : `${bonuses.damageReductionMin}-${bonuses.damageReductionMax}`)
      : '0';
    const mrVal = bonuses.magicReductionMax > 0
      ? (bonuses.magicReductionMin === bonuses.magicReductionMax
          ? `${bonuses.magicReductionMax}`
          : `${bonuses.magicReductionMin}-${bonuses.magicReductionMax}`)
      : '0';

    const stats = [
      { key: 'ATK', value: atkVal, sub: atkType },
      { key: 'DR', value: drVal, sub: '' },
      { key: 'MR', value: mrVal, sub: '' },
      { key: 'HP', value: String(char.maxHp), sub: '' },
    ];

    setHtml(this.statCardEl, stats.map(({ key, value }) => `
      <div class="charitems-stat">
        <span class="charitems-stat-value">${value}</span>
        <span class="charitems-stat-label" data-tooltip="${key}">${key}</span>
      </div>
    `).join(''));

    const setBonuses = computeActiveSetBonuses(char.equipment, this.setDefs, char.className).bonuses;
    const elixirBonuses = this.lastElixir ? this.itemDefs[this.lastElixir.itemId]?.elixir?.bonuses : undefined;
    const resists = [
      ...ELEMENT_RESIST_FIELDS.map(key => ({ key, percent: elementResistPercent(key, bonuses, setBonuses, elixirBonuses) })),
      ...STATUS_RESIST_FIELDS.map(key => ({ key, percent: statusResistPercent(key, bonuses, setBonuses, elixirBonuses) })),
    ]
      .filter(({ percent }) => percent > 0)
      .map(({ key, percent }) => ({ key, value: `${percent}%`, sub: '' }));

    const solo = state.soloHelp ? [{ key: 'SOLO', value: `${state.soloHelp}%`, sub: '' }] : [];

    setHtml(this.statListEl, [...stats, ...resists, ...solo].map(({ key, value, sub }) => `
      <div class="hero-stat-row">
        <div class="hero-stat-row-head">
          <span class="hero-stat-row-name">${STAT_TOOLTIPS[key].full}${sub ? ` <span class="charitems-stat-sub">${escapeHtml(sub)}</span>` : ''}</span>
          <span class="hero-stat-row-value">${value}</span>
        </div>
        <div class="hero-stat-row-desc">${STAT_TOOLTIPS[key].desc}</div>
      </div>
    `).join(''));
  }

  private renderBannerTitle(className: string, level: number): void {
    setHtml(this.bannerTitleEl, `<span class="hero-banner-class">${escapeHtml(className)}</span><span class="hero-banner-level">Lv ${level}</span>`);
  }

  private renderMetaRow(className: string, level: number, gold: number): void {
    setHtml(this.metaRowEl, `
      <span><strong>${classIconHtml(className)} ${escapeHtml(className)}</strong></span>
      <span>Lv <strong>${level}</strong></span>
      <span>Gold <strong>${gold.toLocaleString()}</strong></span>
    `);
  }

  private renderXpBar(xp: number, xpForNextLevel: number, paused: boolean): void {
    const numbers = paused ? 'XP paused' : `${xp.toLocaleString()} / ${xpForNextLevel.toLocaleString()}`;
    this.xpLabelEl.textContent = numbers;
    this.summaryXpLabelEl.textContent = numbers;
    const ratio = xpForNextLevel > 0 ? Math.min(1, xp / xpForNextLevel) : 0;
    for (const fill of [this.xpFill, this.summaryXpFill]) {
      fill.style.transform = `scaleX(${ratio})`;
      fill.parentElement?.toggleAttribute('data-paused', paused);
    }
  }

  private renderXpGauge(state: ServerStateMessage): void {
    const char = state.character;
    if (!char) return;
    const gauge = state.xpGauge;
    clearTimeout(this.longFightTimer);
    const longAt = gauge?.longFightInMs === undefined ? null : this.gameClient.lastStateAt + gauge.longFightInMs;
    const longFight = longAt !== null && Date.now() >= longAt;
    if (longAt !== null && !longFight && this.isActive) {
      this.longFightTimer = setTimeout(() => {
        deferWhilePressed(this.container, () => {
          const current = this.gameClient.lastState;
          if (this.isActive && current) this.renderXpGauge(current);
        });
      }, longAt - Date.now());
    }
    const lines = xpGaugeLines(gauge, char, longFight, pausedLimit(char), !!state.guildHall);
    setHtml(this.xpGaugeEl, `<div class="charitems-xp-gauge-rate">${escapeHtml(lines.rate)}</div>`
      + (lines.level === null ? '' : `<div class="charitems-xp-gauge-level">${escapeHtml(lines.level)}</div>`));
    setHtml(this.xpSinceEl, escapeHtml(xpSinceLine(char.xpRate.startTime, char.xpRate.totalXp)));
  }

  private renderExploration(unlocked: readonly string[]): void {
    const key = `${unlocked.length}|${this.worldCache.contentGeneration}`;
    if (key === this.lastExplorationKey) return;
    this.lastExplorationKey = key;
    setHtml(this.explorationEl, explorationCardHtml(this.worldCache.roomsFoundByMap(unlocked)));
  }

  private showStatTooltip(anchor: HTMLElement): void {
    this.removeStatTooltip();
    const key = anchor.getAttribute('data-tooltip') ?? '';
    const info = STAT_TOOLTIPS[key];
    if (!info) return;

    const tooltip = document.createElement('div');
    tooltip.className = 'charitems-stat-tooltip';
    tooltip.innerHTML = `
      <div class="charitems-stat-tooltip-title">${escapeHtml(info.full)}</div>
      <div>${escapeHtml(info.desc)}</div>
    `;
    document.body.appendChild(tooltip);

    const rect = anchor.getBoundingClientRect();
    const maxLeft = window.innerWidth - tooltip.offsetWidth - 8;
    tooltip.style.left = `${Math.max(8, Math.min(maxLeft, rect.left + rect.width / 2 - tooltip.offsetWidth / 2))}px`;
    tooltip.style.top = `${rect.bottom + 6}px`;

    registerDismiss(tooltip, () => this.removeStatTooltip());
    const closeOnClick = () => this.removeStatTooltip();
    const armTimer = setTimeout(() => document.addEventListener('click', closeOnClick), 0);
    this.statTooltipTeardown = () => {
      clearTimeout(armTimer);
      document.removeEventListener('click', closeOnClick);
    };
  }

  private removeStatTooltip(): void {
    this.statTooltipTeardown?.();
    this.statTooltipTeardown = undefined;
    document.querySelectorAll<HTMLElement>('.charitems-stat-tooltip').forEach(el => {
      release(el);
      el.remove();
    });
  }

  private renderInventory(): void {
    const entries = Object.entries(this.lastInventory).filter(([, count]) => count > 0);
    this.inventoryCountEl.textContent = entries.length > 0 ? `(${entries.length})` : '';
    if (entries.length === 0) {
      this.setInventoryHtml(false, '<div class="items-empty">No items yet</div>');
      return;
    }

    let filtered = entries;
    if (this.searchFilter) {
      filtered = filtered.filter(([id]) => {
        const def = this.itemDefs[id];
        return def && def.name.toLowerCase().includes(this.searchFilter);
      });
    }

    filtered = [...filtered];
    const rarityRank = (id: string): number =>
      RARITY_ORDER[this.itemDefs[id]?.rarity ?? 'common'] ?? 5;
    const slotRank = (id: string): number => {
      const slot = this.itemDefs[id]?.equipSlot;
      return slot ? (SLOT_ORDER[slot] ?? 99) : 100;
    };

    if (this.sortMode === 'rarity') {
      filtered.sort(([aId], [bId]) => rarityRank(aId) - rarityRank(bId));
    } else if (this.sortMode === 'type') {
      filtered.sort(([aId], [bId]) => {
        const slotDelta = slotRank(aId) - slotRank(bId);
        if (slotDelta !== 0) return slotDelta;
        return rarityRank(aId) - rarityRank(bId);
      });
    }

    if (filtered.length === 0) {
      this.setInventoryHtml(false, '<div class="items-empty">No matches</div>');
      return;
    }

    const grouped = this.sortMode === 'rarity' || this.sortMode === 'type';
    const orderKey = this.invOrderKey(grouped, filtered);
    if (orderKey === this.renderedInvOrderKey) {
      this.patchInventoryCounts(filtered);
      return;
    }
    this.setInventoryHtml(grouped, grouped
      ? this.renderGroupedInventory(filtered)
      : filtered.map(([itemId, count]) => this.renderInventoryEntry(itemId, count)).join(''));
    this.renderedInvOrderKey = orderKey;
    this.renderedInvCounts = Object.fromEntries(filtered);
  }

  /** Everything a bag cell's markup depends on except its count. */
  private invOrderKey(grouped: boolean, entries: [string, number][]): string {
    return JSON.stringify([grouped, this.sortMode, this.lastClassName, this.itemDefsVersion, entries.map(([id]) => id)]);
  }

  /** A stack growing rewrites one badge, so looting doesn't rebuild the whole bag. */
  private patchInventoryCounts(entries: [string, number][]): void {
    const changed = new Map(entries.filter(([id, count]) => this.renderedInvCounts[id] !== count));
    if (changed.size === 0) return;
    this.inventoryGrid.querySelectorAll<HTMLElement>('.item-square[data-item]').forEach(square => {
      const count = changed.get(square.dataset.item ?? '');
      if (count !== undefined) writeItemSquareQty(square, count);
    });
    this.renderedInvCounts = Object.fromEntries(entries);
    this.invCountsPatched = true;
  }

  private setInventoryHtml(grouped: boolean, html: string): void {
    this.renderedInvOrderKey = '';
    this.inventoryGrid.classList.toggle('items-inv-grid-grouped', grouped);
    // setHtml skips markup it wrote last, which no longer matches the DOM once a badge was patched.
    if (this.invCountsPatched) setHtml(this.inventoryGrid, '');
    this.invCountsPatched = false;
    setHtml(this.inventoryGrid, html);
  }

  private canUse(def: ItemDefinition): boolean {
    return !this.lastClassName || canClassEquipItem(def, this.lastClassName);
  }

  private renderInventoryEntry(itemId: string, count: number): string {
    const def = this.itemDefs[itemId];
    if (!def) return '';
    return renderItemCell(itemId, def, {
      qty: count,
      showSlotIcon: true,
      showSetIndicator: true,
      setDefs: this.setDefs,
      dataAttrs: { item: itemId },
      unusable: !!def.equipSlot && !this.canUse(def),
    });
  }

  private renderGroupedInventory(entries: [string, number][]): string {
    const buckets = new Map<string, [string, number][]>();
    for (const [id, count] of entries) {
      const def = this.itemDefs[id];
      const key = this.getBucketKey(def);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push([id, count]);
    }

    const orderedKeys = this.sortMode === 'rarity'
      ? RARITY_BUCKET_ORDER.filter(k => buckets.has(k))
      : ['gear', 'material'].filter(k => buckets.has(k));

    let html = '';
    for (const key of orderedKeys) {
      const items = buckets.get(key);
      if (!items) continue;
      html += `<div class="charitems-inv-group"><div class="charitems-inv-group-header">${escapeHtml(this.formatBucketLabel(key))}</div>`;
      html += `<div class="charitems-inv-group-items">${items.map(([id, count]) => this.renderInventoryEntry(id, count)).join('')}</div></div>`;
    }
    return html;
  }

  private getBucketKey(def: ItemDefinition | undefined): string {
    if (this.sortMode === 'rarity') return def?.rarity ?? 'common';
    return def?.equipSlot ? 'gear' : 'material';
  }

  private formatBucketLabel(key: string): string {
    if (key === 'material') return 'Materials';
    return key.charAt(0).toUpperCase() + key.slice(1);
  }

  private ownsAnyPotion(): boolean {
    return Object.entries(this.lastInventory).some(([id, count]) => count > 0 && !!this.itemDefs[id]?.potion);
  }

  private consumablesKey(): string {
    const elixirMinutes = this.lastElixir ? Math.ceil((this.lastElixir.expiresAtMs - Date.now()) / 60_000) : 0;
    const belt = this.lastBelt.map(id => (id ? [id, this.lastInventory[id] ?? 0] : null));
    return JSON.stringify([belt, this.lastElixir?.itemId ?? null, elixirMinutes, this.ownsAnyPotion(), this.itemDefsVersion]);
  }

  private renderConsumables(): void {
    const beltIds = this.lastBelt.filter((id): id is string => !!id);
    if (beltIds.length === 0 && !this.lastElixir && !this.ownsAnyPotion()) {
      setHtml(this.consumablesEl, '');
      return;
    }
    const slots = this.lastBelt.map(id => {
      const def = id ? this.itemDefs[id] : undefined;
      const count = id ? this.lastInventory[id] ?? 0 : 0;
      if (!id || !def?.potion) {
        return `<div class="hero-consumable hero-consumable-empty">
          <div class="item-square item-square-empty hero-row-icon"></div>
          <div class="hero-consumable-text"><div class="hero-consumable-label">Potion belt</div><div class="hero-consumable-sub">Empty. Tap a potion in your bags to wear it.</div></div>
        </div>`;
      }
      const sub = count > 0 ? `×${count} · ${describePotion(def.potion)}` : 'None left in your bags';
      return `<div class="hero-consumable" role="button" tabindex="0" data-consumable-item="${escapeHtml(id)}">
        ${renderItemIcon(id, def, { extraClass: 'hero-row-icon' })}
        <div class="hero-consumable-text"><div class="hero-consumable-label">Potion belt</div><div class="hero-consumable-sub${count > 0 ? '' : ' hero-consumable-warn'}">${escapeHtml(def.name)} ${escapeHtml(sub)}</div></div>
      </div>`;
    }).join('');
    let elixirHtml = '';
    const elixir = this.lastElixir;
    const elixirDef = elixir ? this.itemDefs[elixir.itemId] : undefined;
    if (elixir && elixirDef) {
      const minutes = Math.max(1, Math.ceil((elixir.expiresAtMs - Date.now()) / 60_000));
      const left = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
      const buff = elixirDef.elixir ? describeElixirBonuses(elixirDef.elixir.bonuses) : '';
      elixirHtml = `<div class="hero-consumable" role="button" tabindex="0" data-consumable-item="${escapeHtml(elixir.itemId)}">
        ${renderItemIcon(elixir.itemId, elixirDef, { extraClass: 'hero-row-icon' })}
        <div class="hero-consumable-text"><div class="hero-consumable-label">${escapeHtml(elixirDef.name)} · ${left} left</div><div class="hero-consumable-sub">${escapeHtml(buff)}</div></div>
      </div>`;
    }
    setHtml(this.consumablesEl, `${slots}${elixirHtml}`);
  }

  private mailboxHeld({ itemId }: MailboxEntry): number {
    return itemId ? this.lastInventory[itemId] ?? 0 : 0;
  }

  private purseTooFull({ gold }: MailboxEntry): boolean {
    return !!gold && gold + (this.gameClient.lastState?.character?.gold ?? 0) > MAX_GOLD;
  }

  private async discardGift(id: string): Promise<void> {
    const confirmed = await confirmDialog({ title: 'Discard this gift?', body: 'You won\'t get it back.', confirmLabel: 'Discard', danger: true });
    if (confirmed) this.gameClient.sendDenyGift(id, true);
  }

  private renderMailbox(): void {
    if (this.lastMailbox.length === 0) {
      setHtml(this.mailboxContainer, '');
      return;
    }
    const rows = this.lastMailbox.map(entry => {
      const { itemId, gold, message, quantity = 1 } = entry;
      const def = itemId ? this.itemDefs[itemId] : undefined;
      const color = def ? (RARITY_COLORS[def.rarity] ?? 'var(--text-1)') : 'var(--text-1)';
      const held = this.mailboxHeld(entry);
      const willOverflow = !!itemId && held + quantity > MAX_STACK;
      const note = entry.commission
        ? '<span class="mailbox-note">(back from a commission)</span>'
        : entry.market ? `<span class="mailbox-note">(${entry.market === 'sold' ? 'for something you sold' : 'didn\'t sell'})</span>`
        : entry.returned ? '<span class="mailbox-note">(returned)</span>' : '';
      const purseFull = this.purseTooFull(entry);
      const overflow = willOverflow
        ? `<div class="mailbox-warn">Inventory full: would exceed ${MAX_STACK} (${held} + ${quantity})</div>`
        : purseFull ? '<div class="mailbox-warn">You can\'t carry that much gold. Spend some first.</div>' : '';
      const expiry = expiryText(entry, Date.now());
      const icon = itemId && def ? renderItemIcon(itemId, def, { extraClass: 'hero-row-icon' }) : '';
      const refuse = entry.staffGiftId || entry.war || entry.returned
        ? `<button class="social-action-btn remove-friend" data-mb-action="discard" data-entry-id="${escapeHtml(entry.id)}">Discard</button>`
        : `<button class="social-action-btn remove-friend" data-mb-action="deny" data-entry-id="${escapeHtml(entry.id)}">Decline</button>`;
      return `<div class="mailbox-row${message ? ' mailbox-row-noted' : ''}">
        ${icon}
        <div class="mailbox-info">
          <div class="mailbox-from">From <strong>${escapeHtml(entry.fromUsername)}</strong> ${note}</div>
          ${itemId ? `<div class="mailbox-item">
            <span class="mailbox-item-name" style="color:${color}">${escapeHtml(def?.name ?? itemId)}</span>
            <span class="mailbox-item-qty">×${quantity}</span>
          </div>` : ''}
          ${gold ? `<div class="mailbox-item mailbox-gold">${gold.toLocaleString()} gold</div>` : ''}
          ${expiry ? `<div class="mailbox-expiry">${escapeHtml(expiry)}</div>` : ''}
          ${overflow}
        </div>
        <div class="mailbox-actions">
          <button class="social-action-btn add-friend" data-mb-action="accept" data-entry-id="${escapeHtml(entry.id)}"${willOverflow || purseFull ? ' disabled' : ''}>Accept</button>
          ${entry.commission || entry.market ? '' : refuse}
        </div>
        ${message ? `<div class="mailbox-message">${escapeHtml(message)}</div>` : ''}
      </div>`;
    }).join('');
    setHtml(this.mailboxContainer, `
      <div class="items-section-label">Mailbox <span class="items-section-count">(${this.lastMailbox.length})</span></div>
      <div class="mailbox-list">${rows}</div>
    `);
  }

  private renderProposedTrades(): void {
    const waiting = this.lastProposedTrades.filter(t => this.isWaitingOnMe(t));
    const sent = this.lastProposedTrades.filter(t => !this.isWaitingOnMe(t));
    this.renderTradeGroup(this.tradesContainer, 'Trades for you', waiting);
    this.renderTradeGroup(this.sentTradesContainer, 'Sent trades', sent);
  }

  private renderTradeGroup(container: HTMLElement, label: string, trades: TradeState[]): void {
    if (trades.length === 0) {
      setHtml(container, '');
      return;
    }
    const rows = trades.map(t => {
      const partner = t.initiator.username === this.lastUsername
        ? (t.target?.username ?? '')
        : t.initiator.username;
      const waitingOnMe = this.isWaitingOnMe(t);
      const status = waitingOnMe
        ? (t.status === 'countered' ? 'Confirm or counter' : 'Awaiting your response')
        : (t.status === 'countered' ? 'Waiting for partner to confirm' : 'Waiting for partner');
      const [mine, theirs] = t.initiator.username === this.lastUsername ? [t.initiator, t.target] : [t.target, t.initiator];
      const summarize = (offer: TradeOffer | null) => {
        const parts = (offer?.items ?? []).map(({ itemId, quantity }) => {
          const def = this.itemDefs[itemId];
          const text = `${def?.name ?? itemId} ×${quantity}`;
          return `<span class="trade-row-item">${def ? rarityNameHtml(text, def.rarity) : escapeHtml(text)}</span>`;
        });
        if (offer?.gold) parts.push(`<span class="trade-row-item trade-gold">${offer.gold.toLocaleString()} gold</span>`);
        return parts.join(', ') || '<span class="trade-row-empty">nothing</span>';
      };
      return `<div class="trade-row${waitingOnMe ? ' trade-row-attention' : ''}" data-trade-id="${escapeHtml(t.id)}">
        <div class="trade-row-main">
          <div class="trade-row-partner">${escapeHtml(partner)}</div>
          <div class="trade-row-status">${escapeHtml(status)}</div>
          <div class="trade-row-offers">
            <div class="trade-row-side"><span class="trade-row-label">You:</span> ${summarize(mine)}</div>
            <div class="trade-row-side"><span class="trade-row-label">Them:</span> ${summarize(theirs)}</div>
          </div>
        </div>
        <div class="trade-row-actions">
          <button class="social-action-btn add-friend" data-trade-id="${escapeHtml(t.id)}">Open</button>
          <button class="social-action-btn remove-friend" data-trade-cancel="${escapeHtml(t.id)}">Cancel</button>
        </div>
      </div>`;
    }).join('');
    setHtml(container, `
      <div class="items-section-label">${label} <span class="items-section-count">(${trades.length})</span></div>
      <div class="trade-list">${rows}</div>
    `);
  }

  private openModal(innerHtml: string, popupClass = ''): void {
    this.drag.cancel();
    this.modalOverlay.innerHTML = `
      <div class="item-popup-overlay">
        <div class="item-popup${popupClass ? ` ${popupClass}` : ''}" role="dialog" aria-modal="true">${ITEM_POPUP_CLOSE_HTML}${innerHtml}</div>
      </div>
    `;
    this.modalOverlay.querySelector('.item-popup')!
      .setAttribute('aria-label', this.modalOverlay.querySelector('.item-popup-name')?.textContent ?? 'Item');
    this.modalOverlay.style.display = 'flex';
    bringToFront(this.modalOverlay, () => this.hideModal(), { view: 'item' });
  }

  private onModalClick(e: Event): void {
    const target = e.target as HTMLElement;
    if (target.classList.contains('item-popup-overlay') || target === this.modalOverlay || target.closest('.item-popup-close')) {
      this.hideModal();
      return;
    }
    const equipId = target.closest('[data-picker-equip]')?.getAttribute('data-picker-equip');
    if (equipId) {
      this.gameClient.sendEquipItem(equipId);
      this.hideModal();
      return;
    }
    const itemId = target.closest('[data-picker-item]')?.getAttribute('data-picker-item');
    if (itemId) this.showItemPopup(itemId, 'inventory', undefined);
  }

  private bagItemsForSlot(slot: EquipSlot): string[] {
    return Object.entries(this.lastInventory)
      .filter(([id, count]) => {
        const equipSlot = this.itemDefs[id]?.equipSlot;
        return count > 0 && !!equipSlot && slotAccepts(slot, equipSlot);
      })
      .map(([id]) => id)
      .sort((a, b) => {
        const usable = Number(this.canUse(this.itemDefs[b])) - Number(this.canUse(this.itemDefs[a]));
        if (usable !== 0) return usable;
        return (RARITY_ORDER[this.itemDefs[a].rarity] ?? 5) - (RARITY_ORDER[this.itemDefs[b].rarity] ?? 5);
      });
  }

  private showSlotPicker(slot: EquipSlot): void {
    const label = SLOT_LABELS[slot] ?? slot;
    const ids = this.bagItemsForSlot(slot);
    const skills = this.worldCache.getSkillContent().skills;
    const rows = ids.map(id => {
      const def = this.itemDefs[id];
      const color = RARITY_COLORS[def.rarity] ?? 'var(--text-1)';
      const usable = this.canUse(def);
      const effect = getItemEffectText(def, skills);
      const action = usable
        ? `<button type="button" class="pixel-btn popup-action-equip" data-picker-equip="${escapeHtml(id)}">Equip</button>`
        : `<span class="hero-picker-note">${escapeHtml((def.classRestriction ?? []).join(', '))} only</span>`;
      return `<div class="hero-picker-row ui-row${usable ? '' : ' item-cell-unusable'}" data-picker-item="${escapeHtml(id)}" role="button" tabindex="0">
        ${renderItemIcon(id, def, { extraClass: 'hero-row-icon' })}
        <div class="ui-row-main">
          <div class="ui-row-title" style="color:${color}">${escapeHtml(def.name)}</div>
          <div class="ui-row-sub">${escapeHtml(effect)}</div>
        </div>
        <div class="ui-row-actions">${action}</div>
      </div>`;
    }).join('');
    this.openModal(`
      <div class="item-popup-name">${escapeHtml(label)}</div>
      ${rows
        ? `<div class="hero-picker-list">${rows}</div>`
        : `<div class="ui-empty">Nothing in your bag fits this slot.</div>`}
    `, 'hero-slot-picker');
  }

  private showItemPopup(itemId: string, context: 'equipped' | 'inventory', equippedSlot?: EquipSlot): void {
    const def = this.itemDefs[itemId];
    if (!def) return;

    const ownedItemIds = getOwnedItemIds(this.lastInventory, this.lastEquipment);
    const equippedItemIds = getEquippedItemIds(this.lastEquipment);

    const count = this.lastInventory[itemId] ?? 0;
    let actionsHtml = '';
    if (context === 'equipped' && equippedSlot) {
      if (this.bagItemsForSlot(equippedSlot).length > 0) {
        actionsHtml += `<button class="popup-action-equip popup-action-change" data-slot="${equippedSlot}">Change</button>`;
      }
      actionsHtml += `<button class="popup-action-unequip" data-slot="${equippedSlot}">Unequip</button>`;
    } else if (context === 'inventory') {
      if (def.equipSlot) {
        const heldSlot = def.equipSlot === 'twohanded' ? 'mainhand' : def.equipSlot;
        const alreadyEquipped = this.lastEquipment[heldSlot] === itemId;
        if (alreadyEquipped) {
          actionsHtml += `<button class="popup-action-equip" data-item="${escapeHtml(itemId)}" disabled aria-disabled="true">Equipped</button>`;
        } else {
          const blocked = this.canUse(def) ? '' : ' popup-action-blocked';
          actionsHtml += `<button class="popup-action-equip${blocked}" data-item="${escapeHtml(itemId)}">Equip</button>`;
        }
      }
      if (def.potion && count > 0) {
        const belted = this.lastBelt.includes(itemId);
        actionsHtml += belted
          ? '<button class="popup-action-belt" data-belt="off">Take off belt</button>'
          : '<button class="popup-action-belt" data-belt="on">Put on belt</button>';
      }
      if (def.elixir && count > 0) {
        const blocked = this.canUse(def) ? '' : ' popup-action-blocked';
        actionsHtml += `<button class="popup-action-drink${blocked}">Drink</button>`;
      }
      const kept = this.questKeptItemIds.has(itemId);
      if (def.teachesRecipeId && count > 0 && !kept) actionsHtml += this.learnButtonHtml(def.teachesRecipeId);
      if (def.portal && count > 0 && !kept) actionsHtml += '<button class="popup-action-portal">Open portal</button>';
      if (def.variant?.destinationTileId && count > 0 && !kept) actionsHtml += '<button class="popup-action-portal">Use rune</button>';
      if (this.questKeptItemIds.has(itemId)) {
        actionsHtml += '<span class="popup-action-kept">Needed for a quest</span>';
      } else {
        actionsHtml += `<button class="popup-action-sell" data-item="${escapeHtml(itemId)}">${this.sellLabel(def)}</button>`;
        if (count > 0) actionsHtml += `<button class="popup-action-market"${guestOff('market')}>Sell on Market</button>`;
        if (count > 0 && canSalvage(def, this.itemDefs)) actionsHtml += '<button class="popup-action-salvage">Salvage</button>';
        actionsHtml += `<button class="popup-action-destroy danger" data-item="${escapeHtml(itemId)}" data-max="${count}">Destroy</button>`;
      }
    }

    const extraHtml = context === 'inventory' ? renderEquipCompareBlock(def, this.lastEquipment, this.itemDefs) : '';

    this.openModal(renderItemPopupContent(def, {
      itemDefs: this.itemDefs,
      setDefs: this.setDefs,
      ownedItemIds,
      equippedItemIds,
      className: this.lastClassName || null,
      skills: this.worldCache.getSkillContent().skills,
      actionsHtml,
      extraHtml,
      codexLink: true,
    }));

    this.modalOverlay.querySelector('.popup-action-change')?.addEventListener('click', () => {
      if (equippedSlot) this.showSlotPicker(equippedSlot);
    });

    const unequipBtn = this.modalOverlay.querySelector('.popup-action-unequip') as HTMLElement | null;
    if (unequipBtn) {
      unequipBtn.addEventListener('click', () => {
        const slot = unequipBtn.getAttribute('data-slot');
        if (slot) this.gameClient.sendUnequipItem(slot);
        this.hideModal();
      });
    }

    const equipBtn = this.modalOverlay.querySelector('.popup-action-equip:not(.popup-action-change)') as HTMLElement | null;
    if (equipBtn) {
      equipBtn.addEventListener('click', () => {
        const id = equipBtn.getAttribute('data-item');
        if (!id) { this.hideModal(); return; }
        const eDef = this.itemDefs[id];
        if (eDef && !this.canUse(eDef)) {
          this.pulseClassRestriction();
          return;
        }
        this.gameClient.sendEquipItem(id);
        this.hideModal();
      });
    }

    const backToItem = () => this.showItemPopup(itemId, 'inventory', undefined);

    this.modalOverlay.querySelector<HTMLElement>('.popup-action-belt')?.addEventListener('click', (e) => {
      const on = (e.currentTarget as HTMLElement).dataset.belt === 'on';
      const slot = on ? Math.max(0, this.lastBelt.indexOf(null)) : this.lastBelt.indexOf(itemId);
      if (slot >= 0) this.gameClient.sendSetPotionBelt(slot, on ? itemId : null);
      this.hideModal();
    });

    this.modalOverlay.querySelector('.popup-action-drink')?.addEventListener('click', () => void this.drinkElixir(itemId, def));

    this.modalOverlay.querySelector('.popup-action-learn')?.addEventListener('click', () => {
      this.gameClient.sendLearnRecipe(itemId);
      this.hideModal();
    });

    this.modalOverlay.querySelector('.popup-action-portal')?.addEventListener('click', () => void this.openPortal(itemId, def));

    this.modalOverlay.querySelector('.popup-action-salvage')?.addEventListener('click', () => this.startSalvage(itemId, def));

    this.modalOverlay.querySelector('.popup-action-sell')?.addEventListener('click', () => this.startSell(itemId, def, backToItem));

    this.modalOverlay.querySelector('.popup-action-market')?.addEventListener('click', () => {
      this.hideModal();
      openMarket(this.gameClient, this.worldCache, { sellItemId: itemId });
    });

    const destroyBtn = this.modalOverlay.querySelector('.popup-action-destroy') as HTMLElement | null;
    if (destroyBtn) {
      destroyBtn.addEventListener('click', () => {
        const max = parseInt(destroyBtn.getAttribute('data-max') ?? '1', 10);
        if (max === 1) {
          this.showConfirmModal(
            `Destroy ${def.name}?`,
            'This item will be permanently lost.',
            () => this.whenNotQuestKept(itemId, () => this.gameClient.sendDestroyItems(itemId, 1)),
            backToItem,
          );
        } else {
          this.showCountModal({
            itemName: def.name,
            max,
            verb: 'Destroy',
            danger: true,
            onConfirm: (n) => this.whenNotQuestKept(itemId, () => this.gameClient.sendDestroyItems(itemId, n)),
            onCancel: backToItem,
          });
        }
      });
    }
  }

  private async drinkElixir(itemId: string, def: ItemDefinition): Promise<void> {
    if (!this.canUse(def)) {
      this.pulseClassRestriction();
      return;
    }
    const active = this.lastElixir ? this.itemDefs[this.lastElixir.itemId] : undefined;
    if (active) {
      this.hideModal();
      const go = await confirmDialog({
        title: `Drink ${def.name}?`,
        body: `Your ${active.name} ends early: only one elixir works at a time.`,
        confirmLabel: 'Drink',
      });
      if (!go) return;
    }
    this.gameClient.sendDrinkElixir(itemId);
    this.hideModal();
  }

  private learnButtonHtml(recipeId: string): string {
    const state = this.gameClient.lastState;
    const recipe = state?.craftingCatalog?.recipes.find(r => r.id === recipeId);
    if (!recipe) return '<span class="popup-action-kept">Your class can\'t learn this</span>';
    if (knowsRecipe(recipe, state?.character?.knownRecipeIds)) return '<span class="popup-action-kept">You know this recipe</span>';
    return `<button class="popup-action-learn">Learn ${escapeHtml(recipe.name)}</button>`;
  }

  private async openPortal(itemId: string, def: ItemDefinition): Promise<void> {
    const state = this.gameClient.lastState;
    const runeRoomId = def.variant?.destinationTileId;
    const room = this.worldCache.getTileByGuid(runeRoomId ?? state?.character?.boundRoomId ?? '');
    if (!state || !room) {
      this.showNotice(def.name, runeRoomId
        ? 'The room it leads to is gone. You can still sell it.'
        : 'You have no town to go to yet. Stand in a town and choose "Make this your town" first.');
      return;
    }
    if (runeRoomId && !state.unlocked?.includes(runeRoomId)) {
      this.showNotice(def.name, 'Everyone in your party has to find the room it leads to first, and you haven\'t yet.');
      return;
    }
    if (state.dungeon) {
      this.showNotice(def.name, 'Leave the dungeon first.');
      return;
    }
    const me = state.social?.party?.members.find(m => m.username === state.username);
    if (me?.role === 'member') {
      this.showNotice(def.name, `Only the party owner or a leader can ${runeRoomId ? 'use a teleport rune' : 'open a portal'}.`);
      return;
    }
    this.hideModal();
    const hires = doorHiresText(state, this.worldCache.getMaps(), room.mapId);
    const go = await confirmDialog({
      title: runeRoomId ? `Use the rune to ${room.name || 'Unnamed Room'}?` : `Open a portal to ${townNameOf(room)}?`,
      body: `Your whole party goes there right away. This uses up one ${def.name}.`,
      note: hires ? { text: hires, danger: true } : undefined,
      confirmLabel: 'Go',
    });
    if (go) this.gameClient.sendUsePortal(itemId);
  }

  private sellLabel(def: ItemDefinition): string {
    return `Sell (${this.sellPrice(def)}g each)`;
  }

  /** The rate moves with the party while an item's window is open. */
  private patchSellLabel(): void {
    const button = this.modalOverlay.querySelector<HTMLElement>('.popup-action-sell');
    const def = this.itemDefs[button?.dataset.item ?? ''];
    if (button && def && button.textContent !== this.sellLabel(def)) button.textContent = this.sellLabel(def);
  }

  private sellPrice(def: ItemDefinition): number {
    return itemSellValue(def, this.gameClient.lastState?.sellPercent);
  }

  private startSell(itemId: string, def: ItemDefinition, onCancel: () => void): void {
    const seenPercent = this.gameClient.lastState?.sellPercent ?? 100;
    const loadoutItems = new Set((this.gameClient.lastState?.character?.loadouts ?? []).flatMap(l => Object.values(l.equipment)));
    const warning = itemWarning(itemId, def, loadoutItems, getEquippedItemIds(this.lastEquipment));
    this.showCountModal({
      itemName: def.name,
      max: this.lastInventory[itemId] ?? 0,
      verb: 'Sell',
      danger: warning !== null,
      unitGold: itemSellValue(def, seenPercent),
      warning: warning ? `${warning}. You can't get sold items back.` : undefined,
      onConfirm: (n) => this.whenNotQuestKept(itemId, () => this.gameClient.sendShopSell(itemId, n, seenPercent)),
      onCancel,
    });
  }

  private startSalvage(itemId: string, def: ItemDefinition): void {
    const max = salvageLimit(itemId, this.lastInventory, this.itemDefs);
    if (max === 0) {
      this.showNotice(`Can't salvage ${def.name}`, 'Your bags might not have room for the materials. Use or sell some first.');
    } else if (max === 1) {
      void this.confirmSalvage(itemId, 1);
    } else {
      this.showCountModal({
        itemName: def.name,
        max,
        verb: 'Salvage',
        danger: true,
        onConfirm: (n) => void this.confirmSalvage(itemId, n),
        onCancel: () => this.showItemPopup(itemId, 'inventory', undefined),
      });
    }
  }

  private async confirmSalvage(itemId: string, count: number): Promise<void> {
    const state = this.gameClient.lastState;
    const options = state ? salvageConfirm(state, itemId, count) : null;
    if (!options) return;
    this.hideModal();
    if (await confirmDialog(options)) this.whenNotQuestKept(itemId, () => this.gameClient.sendSalvageItems(itemId, count));
  }

  private showNotice(title: string, message: string): void {
    this.openModal(`
      <div class="item-popup-name">${escapeHtml(title)}</div>
      <div class="item-popup-stats items-modal-prompt">${escapeHtml(message)}</div>
      <div class="item-popup-actions"><button class="items-modal-cancel">OK</button></div>
    `);
    this.modalOverlay.querySelector('.items-modal-cancel')!.addEventListener('click', () => this.hideModal());
  }

  /** A push may have marked the item as needed for a quest while a prompt was open; its popup then says so. */
  private whenNotQuestKept(itemId: string, send: () => void): void {
    if (this.questKeptItemIds.has(itemId)) {
      this.showItemPopup(itemId, 'inventory', undefined);
      return;
    }
    send();
    this.hideModal();
  }

  private showConfirmModal(title: string, message: string, onConfirm: () => void, onCancel = () => this.hideModal()): void {
    this.openModal(`
      <div class="item-popup-name">${escapeHtml(title)}</div>
      <div class="item-popup-stats items-modal-prompt">${escapeHtml(message)}</div>
      <div class="item-popup-actions">
        <button class="items-modal-confirm danger">Destroy</button>
        <button class="items-modal-cancel">Cancel</button>
      </div>
    `);
    this.modalOverlay.querySelector('.items-modal-confirm')!.addEventListener('click', onConfirm);
    this.modalOverlay.querySelector('.items-modal-cancel')!.addEventListener('click', onCancel);
  }

  /** Pick 1..max of a stack; with `unitGold` it also shows what that many are worth. */
  private showCountModal(opts: {
    itemName: string;
    max: number;
    verb: string;
    danger: boolean;
    unitGold?: number;
    warning?: string;
    onConfirm: (count: number) => void;
    onCancel: () => void;
  }): void {
    const { itemName, verb, danger, unitGold, warning, onConfirm, onCancel } = opts;
    const max = Math.max(1, opts.max);
    const totalText = (n: number) => (unitGold === undefined ? '' : `Total: ${(n * unitGold).toLocaleString()} gold`);
    const picker = max > 1
      ? `<div class="item-popup-stats items-modal-prompt">How many? (1-${max})</div>
        <div class="items-modal-count-row">
          <button class="items-modal-btn items-modal-minus" aria-label="One fewer">-</button>
          <span class="items-modal-count-value">1</span>
          <button class="items-modal-btn items-modal-plus" aria-label="One more">+</button>
          <button class="items-modal-btn items-modal-max">Max</button>
        </div>`
      : '';
    this.openModal(`
      <div class="item-popup-name">${escapeHtml(verb)} ${escapeHtml(itemName)}</div>
      ${picker}
      ${unitGold === undefined ? '' : `<div class="items-modal-total">${totalText(1)}</div>`}
      ${warning ? `<div class="items-modal-warning">${escapeHtml(warning)}</div>` : ''}
      <div class="item-popup-actions">
        <button class="items-modal-confirm${danger ? ' danger' : ''}">${escapeHtml(verb)}</button>
        <button class="items-modal-cancel">Cancel</button>
      </div>
    `);

    const countEl = this.modalOverlay.querySelector('.items-modal-count-value');
    const totalEl = this.modalOverlay.querySelector('.items-modal-total');
    let count = 1;
    const updateCount = (n: number) => {
      count = Math.max(1, Math.min(max, n));
      if (countEl) countEl.textContent = String(count);
      if (totalEl) totalEl.textContent = totalText(count);
    };

    this.modalOverlay.querySelector('.items-modal-minus')?.addEventListener('click', () => updateCount(count - 1));
    this.modalOverlay.querySelector('.items-modal-plus')?.addEventListener('click', () => updateCount(count + 1));
    this.modalOverlay.querySelector('.items-modal-max')?.addEventListener('click', () => updateCount(max));
    this.modalOverlay.querySelector('.items-modal-confirm')!.addEventListener('click', () => onConfirm(count));
    this.modalOverlay.querySelector('.items-modal-cancel')!.addEventListener('click', onCancel);
  }

  private showEquipBlockedModal(msg: ServerEquipBlockedMessage): void {
    const newDef = this.itemDefs[msg.itemId];
    const oldDef = this.itemDefs[msg.blockedByItemId];
    const newName = newDef?.name ?? 'item';
    const oldName = oldDef?.name ?? 'item';

    this.showConfirmModal(
      'Inventory full!',
      `Destroy equipped ${oldName} to equip ${newName}?`,
      () => {
        this.gameClient.sendEquipItemForceDestroy(msg.itemId);
        this.hideModal();
      }
    );
  }

  private hideModal(): void {
    this.modalOverlay.style.display = 'none';
    this.modalOverlay.innerHTML = '';
    release(this.modalOverlay);
  }

  /** localStorage key for the inventory sort choice — keyed per username so
   *  alts on the same browser keep their own preference. */
  private sortPrefKey(): string | null {
    return this.lastUsername ? `inventorySort:${this.lastUsername}` : null;
  }
  private loadSortPref(): SortMode | null {
    const key = this.sortPrefKey();
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      if (raw === 'rarity' || raw === 'type' || raw === 'newest') return raw;
    } catch { /* ignore */ }
    return null;
  }
  private persistSortPref(): void {
    const key = this.sortPrefKey();
    if (!key) return;
    try { localStorage.setItem(key, this.sortMode); } catch { /* ignore */ }
  }

  /** Restarting needs a forced reflow, so repeated Equip presses pulse again. */
  private pulseClassRestriction(): void {
    const row = this.modalOverlay.querySelector('[data-class-restriction]') as HTMLElement | null;
    if (!row) return;
    row.classList.remove('class-restriction-pulse');
    void row.offsetWidth;
    row.classList.add('class-restriction-pulse');
  }
}
