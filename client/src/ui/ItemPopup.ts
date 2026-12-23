import type { ItemDefinition, SetDefinition, SkillDefinition } from '@idle-party-rpg/shared';
import { getItemEffectText, getSetsForItem, getSetTierText, setLookAt, getSetDisplayName, getActiveBreakpoint, canClassEquipItem, baseItemId, describeSalvage, describeVariant } from '@idle-party-rpg/shared';
import { RARITY_COLORS, SLOT_LABELS, SHINY_RARITIES, getItemInitials, escapeHtml } from './ItemIcon';
import { artworkUrl, renderTrackedImg } from './assets';
import { bringToFront, release } from './ModalStack';
import { codexTargetAttr } from './codexLinks';
import { runeDestination } from './runes';

export const ITEM_POPUP_CLOSE_HTML = '<button type="button" class="item-popup-close" aria-label="Close">&times;</button>';

export interface ItemPopupOptions {
  /** Item definitions for looking up set piece names */
  itemDefs?: Record<string, ItemDefinition>;
  setDefs?: Record<string, SetDefinition>;
  /** Set of item IDs the player owns (inventory + equipped) */
  ownedItemIds?: Set<string>;
  /** Set of item IDs currently equipped */
  equippedItemIds?: Set<string>;
  /** Skill catalog — lets effect/set-bonus lines render 'Grants skill: X' by name */
  skills?: Record<string, SkillDefinition>;
  /**
   * Class context for set filtering. When provided, only sets the class can activate
   * are shown. When omitted, every set containing the item is listed (admin / preview).
   */
  className?: string | null;
  /** Action buttons HTML (empty string for read-only view) */
  actionsHtml?: string;
  /** Extra HTML rendered between the set sections and the action buttons (e.g. the equip comparison). */
  extraHtml?: string;
  /** An "Open in Codex" link under the stats, for an item the viewer owns or is being shown. */
  codexLink?: boolean;
}

const COMING_SOON = 'Not usable yet — coming soon!';

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function itemTypeLabel(def: ItemDefinition): string {
  if (def.potion) return 'Combat potion';
  if (def.elixir) return 'Elixir';
  if (def.teachesRecipeId) return 'Recipe scroll';
  if (def.portal) return 'Town portal scroll';
  if (def.rune) return 'Teleport rune';
  if (def.combatScroll) return 'Combat scroll';
  if (def.furnishing) return 'Furniture';
  if (def.socketable) return 'Gem';
  if (def.enchantment) return 'Enchant';
  return def.consumable ? 'Consumable' : 'Material';
}

function itemUseText(def: ItemDefinition): string | null {
  if (def.potion) return 'Put it on your potion belt; you drink it in a fight when it is needed.';
  if (def.elixir) return 'Drink it from your bags for a timed buff.';
  if (def.teachesRecipeId) return 'Read it from your bags to learn the recipe for good.';
  if (def.portal) return 'The party owner or a leader reads it to take the whole party to their town. Choose yours with "Make this your town" in that town\'s room details on the map.';
  if (def.rune && def.variant) return 'The party owner or a leader uses it up to take the whole party there. Everyone in the party must have found the room and be allowed in.';
  if (def.rune) return 'Whoever crafts it picks a room they have found. It takes the whole party there once, if everyone has found that room and is allowed in.';
  if (def.combatScroll) return 'Carry it in your bags. In a dungeon or against a boss, tap Scroll beside your skills on the Battle screen, then pick who it helps.';
  if (def.furnishing) return 'Put it in your home, or give it to your guild for its hall.';
  if (def.socketable) return 'A crafter sets it into a socket on your gear.';
  if (def.enchantment) return 'A Priest puts it on your gear.';
  return def.consumable ? COMING_SOON : null;
}

/** Sets list base items, so owned upgraded copies count as their base. */
function baseIdSet(ids: Set<string> | undefined): Set<string> | undefined {
  return ids ? new Set([...ids].map(baseItemId)) : undefined;
}

/**
 * Create the inner HTML for an item popup (without the overlay wrapper).
 * Useful for embedding in other modals.
 */
export function renderItemPopupContent(def: ItemDefinition, options?: ItemPopupOptions): string {
  const color = RARITY_COLORS[def.rarity] ?? 'var(--text-1)';
  const artStyle = `--rarity:${color}${def.iconColor ? `;--item-bg:${escapeHtml(def.iconColor)}` : ''}`;
  const initials = getItemInitials(def.name);
  const shinyClass = SHINY_RARITIES.has(def.rarity) ? ` item-rarity-${def.rarity}` : '';

  // Build stat lines
  const statLines: string[] = [];
  const effect = getItemEffectText(def, options?.skills);
  if (effect && effect !== 'Material' && effect !== 'No bonus') {
    statLines.push(`<div><span class="stat-label">Effect</span><span>${escapeHtml(effect)}</span></div>`);
  }
  if (def.equipSlot) {
    statLines.push(`<div><span class="stat-label">Slot</span><span>${SLOT_LABELS[def.equipSlot] ?? def.equipSlot}</span></div>`);
    if (def.material) statLines.push(`<div><span class="stat-label">Material</span><span>${escapeHtml(capitalize(def.material))}</span></div>`);
  } else {
    statLines.push(`<div><span class="stat-label">Type</span><span>${itemTypeLabel(def)}</span></div>`);
  }
  for (const line of describeVariant(def, id => options?.itemDefs?.[id])) {
    statLines.push(`<div class="item-popup-variant"><span class="stat-label">Work</span><span>${escapeHtml(line)}</span></div>`);
  }
  const place = runeDestination(def);
  if (place) statLines.push(`<div class="item-popup-leads"><span class="stat-label">Leads to</span><span>${escapeHtml(place)}</span></div>`);
  const use = itemUseText(def);
  if (use) {
    const soon = use === COMING_SOON ? ' class="item-popup-coming-soon"' : '';
    statLines.push(`<div><span class="stat-label">Use</span><span${soon}>${escapeHtml(use)}</span></div>`);
  }
  statLines.push(`<div><span class="stat-label">Rarity</span><span style="color:${color}">${escapeHtml(def.rarity.charAt(0).toUpperCase() + def.rarity.slice(1))}</span></div>`);
  if (def.value != null && def.value > 0) {
    statLines.push(`<div><span class="stat-label">Value</span><span>${def.value}g</span></div>`);
  }
  const salvage = describeSalvage(def, id => options?.itemDefs?.[id]);
  if (salvage.length > 0) {
    statLines.push(`<div><span class="stat-label">Salvage</span><span>${escapeHtml(salvage.join(', '))}</span></div>`);
  }
  // Set info section — list every applicable set the item belongs to.
  const setDefs = options?.setDefs ?? {};
  const ownedItemIds = baseIdSet(options?.ownedItemIds);
  const equippedItemIds = baseIdSet(options?.equippedItemIds);
  const itemDefs = options?.itemDefs ?? {};
  const className = options?.className;

  if (def.classRestriction && def.classRestriction.length > 0) {
    // Color the class names: green if the viewing player can equip the item,
    // red if not. The wrapper has a data attribute so the equip-restricted
    // animation can target it for an in-place attention pulse.
    const allowed = !!className && canClassEquipItem(def, className);
    const restrictClass = allowed ? 'item-popup-class-allowed' : 'item-popup-class-denied';
    const cls = def.classRestriction.map(c => `<span class="${restrictClass}">${escapeHtml(c)}</span>`).join(', ');
    statLines.push(`<div data-class-restriction="1"><span class="stat-label">Class</span><span>${cls}</span></div>`);
  }

  const matchingSets = getSetsForItem(def.id, setDefs, className);
  const setHtmlBlocks = matchingSets.map(set => {
    let ownedCount = 0;
    let equippedCount = 0;
    for (const id of set.itemIds) {
      if (ownedItemIds?.has(id) || equippedItemIds?.has(id)) ownedCount++;
      if (equippedItemIds?.has(id)) equippedCount++;
    }

    const piecesHtml = set.itemIds.map(pieceId => {
      const pieceDef = itemDefs[pieceId];
      const pieceName = pieceDef?.name ?? pieceId;
      const isEquipped = equippedItemIds?.has(pieceId) ?? false;
      const isOwned = ownedItemIds?.has(pieceId) ?? false;
      const cssClass = isEquipped ? 'equipped' : isOwned ? 'owned' : '';
      const check = isOwned || isEquipped ? (isEquipped ? '&#9745; ' : '&#9744; ') : '&#9744; ';
      return `<div class="item-popup-set-piece ${cssClass}">${check}${escapeHtml(pieceName)}</div>`;
    }).join('');

    const activeBp = getActiveBreakpoint(set, equippedCount);
    const bps = set.breakpoints ?? [];
    const breakpointLines = bps.map(bp => {
      const isActive = activeBp && activeBp.piecesRequired === bp.piecesRequired;
      const isUnlocked = bp.piecesRequired <= equippedCount;
      const className = isActive ? 'active' : isUnlocked ? 'unlocked' : '';
      const prefix = isActive ? '&#9656; ' : isUnlocked ? '&#10003; ' : '&#9744; ';
      return `<div class="item-popup-set-bp ${className}">${prefix}${bp.piecesRequired}pc: ${escapeHtml(getSetTierText({ ...bp, look: setLookAt(set, bp.piecesRequired) }, options?.skills))}</div>`;
    }).join('');

    const headerName = escapeHtml(getSetDisplayName(set));

    return `
      <div class="item-popup-set-section">
        <div class="item-popup-set-head">${renderTrackedImg(artworkUrl('set', set.id), { className: 'item-popup-set-img' })}<div class="item-popup-set-name">${headerName} (${equippedCount}/${set.itemIds.length})</div></div>
        <div class="item-popup-set-pieces">${piecesHtml}</div>
        <div class="item-popup-set-breakpoints">${breakpointLines}</div>
      </div>`;
  }).join('');

  const actionsHtml = options?.actionsHtml ?? '';
  const extraHtml = options?.extraHtml ?? '';

  const artworkInner = def.iconEmoji
    ? `<span class="item-popup-emoji">${escapeHtml(def.iconEmoji)}</span>`
    : `${renderTrackedImg(artworkUrl('item', def.id), { className: 'item-popup-img' })}<span class="item-popup-initials">${escapeHtml(initials)}</span>`;

  return `
    <div class="item-popup-artwork${shinyClass}" style="${artStyle}">
      ${artworkInner}
    </div>
    <div class="item-popup-name" style="color:${color}">${escapeHtml(def.name)}</div>
    ${def.description ? `<div class="item-popup-flavor">${escapeHtml(def.description)}</div>` : ''}
    <div class="item-popup-stats">${statLines.join('')}</div>
    ${options?.codexLink ? `<button type="button" class="codex-link item-popup-codex" data-codex="${codexTargetAttr({ kind: 'item', id: baseItemId(def.id) })}">Open in Codex ›</button>` : ''}
    ${setHtmlBlocks}
    ${extraHtml}
    ${actionsHtml ? `<div class="item-popup-actions">${actionsHtml}</div>` : ''}
  `;
}

/**
 * Show an item popup modal overlay on the modal stack. Returns the overlay element.
 * Caller is responsible for wiring action button click handlers.
 */
export function showItemPopup(def: ItemDefinition, options?: ItemPopupOptions): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'item-popup-overlay';
  overlay.innerHTML = `<div class="item-popup" role="dialog" aria-modal="true" aria-label="${escapeHtml(def.name)}">${ITEM_POPUP_CLOSE_HTML}${renderItemPopupContent(def, options)}</div>`;

  const close = () => closeItemPopup(overlay);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as Element).closest('.item-popup-close')) close();
  });

  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'item' });
  return overlay;
}

export function closeItemPopup(overlay: HTMLElement): void {
  release(overlay);
  overlay.remove();
}
