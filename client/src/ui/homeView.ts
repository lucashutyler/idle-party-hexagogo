import { HOME_VISITORS, HOME_VISITOR_LABELS, fitsInHome } from '@idle-party-rpg/shared';
import type { FloorPlan, FurnishedFloor, HomeHereRow, HomePlanDefinition, HomeSpot, ItemDefinition, OwnHome, PlacedPiece, SizedPiece } from '@idle-party-rpg/shared';
import { artworkUrl, placeholderUrl, renderTrackedImg } from './assets';
import { escapeHtml } from './ItemIcon';
import { guestRefusal } from './visiting';

export type ItemDefs = Readonly<Record<string, ItemDefinition>>;

/** Where furniture that isn't on the floor is. */
export interface FurnitureSource {
  /** "in {name}" */
  name: string;
  /** On the button that puts a piece back. */
  putBack: string;
  /** It also takes a piece the game doesn't have right now. */
  takesUnknown?: true;
}
export const YOUR_BAGS: FurnitureSource = { name: 'your bags', putBack: 'To bags' };
export const GUILD_BANK_SOURCE: FurnitureSource = { name: 'the guild bank', putBack: 'To bank', takesUnknown: true };

/** A piece picked up: a new one, or one that stands at `from`. `at` is where it would go. */
export interface Held {
  itemId: string;
  from?: HomeSpot;
  at: HomeSpot;
}

const isAt = (piece: HomeSpot, spot: HomeSpot | undefined): boolean => !!spot && piece.col === spot.col && piece.row === spot.row;

export function pieceName(itemId: string, defs: ItemDefs): string {
  return defs[itemId]?.name ?? 'Furniture';
}

function sizeOf(itemId: string, defs: ItemDefs): { width: number; height: number } {
  return defs[itemId]?.furnishing ?? { width: 1, height: 1 };
}

export function sizedPieces(placed: readonly PlacedPiece[], defs: ItemDefs, without?: HomeSpot): SizedPiece[] {
  return placed.filter(piece => !isAt(piece, without)).map(({ itemId, col, row }) => ({ col, row, ...sizeOf(itemId, defs) }));
}

export function fitsHeld(floor: FloorPlan, placed: readonly PlacedPiece[], held: Held, defs: ItemDefs): boolean {
  return fitsInHome(floor, sizedPieces(placed, defs, held.from), { ...held.at, ...sizeOf(held.itemId, defs) });
}

/** Keeps the whole piece on the floor. */
export function clampSpot(floor: FloorPlan, itemId: string, { col, row }: HomeSpot, defs: ItemDefs): HomeSpot {
  const { width, height } = sizeOf(itemId, defs);
  return { col: Math.max(0, Math.min(floor.cols - width, col)), row: Math.max(0, Math.min(floor.rows - height, row)) };
}

export function placeText({ col, row }: HomeSpot): string {
  return `column ${col + 1}, row ${row + 1}`;
}

/** Where a piece picked up is, and whether it fits there. */
export function heldText(floor: FloorPlan, placed: readonly PlacedPiece[], held: Held, defs: ItemDefs): string {
  return `${pieceName(held.itemId, defs)}, ${placeText(held.at)}. ${fitsHeld(floor, placed, held, defs) ? 'It fits.' : "It doesn't fit there."}`;
}

function artHtml(itemId: string, defs: ItemDefs): string {
  const def = defs[itemId];
  const name = def?.name ?? 'Furniture';
  return renderTrackedImg(artworkUrl('item', itemId), { className: 'home-piece-img', fallback: placeholderUrl(name, { glyph: def?.iconEmoji }) });
}

function areaStyle({ col, row, width, height }: SizedPiece): string {
  return `style="grid-area:${row + 1}/${col + 1}/span ${height}/span ${width}"`;
}

/** The floor from above. With `held` undefined and `canEdit` false it is only a picture: the text list says what is there. */
export function floorHtml(floor: FloorPlan, placed: readonly PlacedPiece[], defs: ItemDefs, canEdit: boolean, { held, styleId }: { held?: Held; styleId?: string } = {}): string {
  const { cols, rows, blocked = [] } = floor;
  const squares = Array.from({ length: cols * rows }, (_, i) => {
    const [col, row] = [i % cols, Math.floor(i / cols)];
    const isBlocked = blocked.some(spot => isAt(spot, { col, row }));
    return `<span class="home-square${isBlocked ? ' blocked' : ''}"${canEdit ? ` data-square="${col},${row}"` : ''} style="grid-area:${row + 1}/${col + 1}"></span>`;
  }).join('');
  const pieces = placed.map(piece => {
    const area = areaStyle({ ...piece, ...sizeOf(piece.itemId, defs) });
    const art = artHtml(piece.itemId, defs);
    if (!canEdit) return `<span class="home-piece" ${area}>${art}</span>`;
    const isHeld = isAt(piece, held?.from);
    return `<button type="button" class="home-piece${isHeld ? ' held' : ''}" data-piece="${piece.col},${piece.row}" aria-pressed="${isHeld}" aria-label="${escapeHtml(`${defs[piece.itemId]?.name ?? 'Furniture'}, ${placeText(piece)}`)}" ${area}>${art}</button>`;
  }).join('');
  const ghost = held ? `<span class="home-ghost${fitsHeld(floor, placed, held, defs) ? '' : ' bad'}" ${areaStyle({ ...held.at, ...sizeOf(held.itemId, defs) })}>${artHtml(held.itemId, defs)}</span>` : '';
  const label = canEdit ? ` role="group" aria-label="${escapeHtml(`${floor.name}, ${cols} by ${rows}`)}"` : ' aria-hidden="true"';
  const own = artworkUrl('home-bg', floor.id);
  const art = styleId === undefined ? renderTrackedImg(own, { className: 'home-floor-img' }) : renderTrackedImg(artworkUrl('guild-hall', styleId), { className: 'home-floor-img', fallback: own });
  return `<div class="home-floor${styleId === undefined ? '' : ' styled'}" style="--home-cols:${cols};--home-rows:${rows}"${label}>
      ${art}${squares}${pieces}${ghost}
    </div>`;
}

/** "Oak Table ×2, Rug", for reading what a picture shows. */
export function piecesText(placed: readonly PlacedPiece[], defs: ItemDefs): string {
  const counts = new Map<string, number>();
  for (const { itemId } of placed) counts.set(itemId, (counts.get(itemId) ?? 0) + 1);
  return [...counts].map(([itemId, count]) => `${defs[itemId]?.name ?? 'Furniture'}${count > 1 ? ` ×${count}` : ''}`).join(', ');
}

export interface PieceRow {
  itemId: string;
  /** How many are in the bags, or the guild bank. */
  loose: number;
  stored: number;
}

/** What could be put on the floor: stored pieces, and furniture in the bags or the guild bank. */
export function piecesToPlace({ stored }: Pick<FurnishedFloor, 'stored'>, loose: Readonly<Record<string, number>>, defs: ItemDefs): PieceRow[] {
  const rows = new Map<string, PieceRow>(stored.map(({ itemId, quantity }) => [itemId, { itemId, loose: 0, stored: quantity }]));
  for (const [itemId, count] of Object.entries(loose)) {
    if (!defs[itemId]?.furnishing || count < 1) continue;
    rows.set(itemId, { itemId, stored: rows.get(itemId)?.stored ?? 0, loose: count });
  }
  return [...rows.values()].sort((a, b) => (defs[a.itemId]?.name ?? '').localeCompare(defs[b.itemId]?.name ?? ''));
}

export function pieceRowHtml({ itemId, loose, stored }: PieceRow, defs: ItemDefs, canPlace: boolean, isHeld: boolean, source: FurnitureSource): string {
  const def = defs[itemId];
  const where = [...(stored > 0 ? [`${stored} stored here`] : []), ...(loose > 0 ? [`${loose} in ${source.name}`] : [])].join(', ');
  const name = def ? escapeHtml(def.name) : 'Something that isn\'t in the game right now';
  const unstore = stored > 0 && (def || source.takesUnknown)
    ? `<button type="button" class="social-action-btn" data-home="unstore" data-item="${escapeHtml(itemId)}" aria-label="Put ${name} in ${source.name}">${source.putBack}</button>` : '';
  if (!def) return `<li class="home-row"><span class="home-row-text">${name}<small>${where}</small></span>${unstore && `<span class="home-row-actions">${unstore}</span>`}</li>`;
  const { width, height } = sizeOf(itemId, defs);
  const place = canPlace && def.furnishing
    ? `<button type="button" class="social-action-btn" data-home="pick" data-item="${escapeHtml(itemId)}" aria-pressed="${isHeld}" aria-label="Place ${name}">Place</button>` : '';
  return `<li class="home-row">
      <span class="home-row-art" aria-hidden="true">${artHtml(itemId, defs)}</span>
      <span class="home-row-text">${name}<small>${def.furnishing ? `${width} by ${height}, ` : ''}${where}</small></span>
      <span class="home-row-actions">${place}${unstore}</span>
    </li>`;
}

export function heldToolsHtml(floor: FloorPlan, placed: readonly PlacedPiece[], held: Held, defs: ItemDefs, source: FurnitureSource): string {
  const fits = fitsHeld(floor, placed, held, defs);
  const arrow = (way: string, icon: string) => `<button type="button" class="social-action-btn home-arrow" data-home="nudge" data-way="${way}" aria-label="One square ${way}">${icon}</button>`;
  return `<div class="home-tools" role="group" aria-label="${escapeHtml(defs[held.itemId]?.name ?? 'Furniture')}">
      <p class="home-note">Tap a square to put ${escapeHtml(defs[held.itemId]?.name ?? 'it')} there, or use the arrows. It is at ${placeText(held.at)}${fits ? '' : ", where it doesn't fit"}.</p>
      <div class="home-arrows">${arrow('left', '←')}${arrow('up', '↑')}${arrow('down', '↓')}${arrow('right', '→')}</div>
      <div class="home-tool-row">
        <button type="button" class="social-action-btn add-friend" data-home="put" aria-disabled="${!fits}">Put it here</button>
        ${held.from ? `<button type="button" class="social-action-btn" data-home="take">${source.putBack}</button>` : ''}
        <button type="button" class="social-action-btn" data-home="cancel">Cancel</button>
      </div>
    </div>`;
}

export function visitorOptionsHtml(selected: OwnHome['visitors']): string {
  return HOME_VISITORS.map(value => `<option value="${value}"${value === selected ? ' selected' : ''}>${HOME_VISITOR_LABELS[value]}</option>`).join('');
}

export function homeHereHtml({ username, className, level, planName }: HomeHereRow): string {
  const name = escapeHtml(username);
  return `<li class="home-row">
      <span class="home-row-text">${name}<small>${escapeHtml([className, `Lv ${level}`].filter(Boolean).join(' '))}, ${escapeHtml(planName)}</small></span>
      <span class="home-row-actions"><button type="button" class="social-action-btn add-friend" data-home="visit" data-owner="${name}" aria-label="Visit ${name}">Visit</button></span>
    </li>`;
}

/** Why the player can't move in, or null. */
export function claimProblem(plan: HomePlanDefinition, level: number, gold: number): string | null {
  if (level < (plan.requiredLevel ?? 1)) return `Needs level ${plan.requiredLevel}`;
  return gold < plan.price ? `You need ${(plan.price - gold).toLocaleString()} more gold` : null;
}

/** `problem` keeps the button from working. `action` is what it does: "Move in". */
export function planHtml(plan: HomePlanDefinition, problem: string | null, action: string): string {
  problem = guestRefusal('house')?.replace(/\.$/, '') ?? problem;
  const free = plan.cols * plan.rows - (plan.blocked?.length ?? 0);
  return `<li class="home-plan">
      <span class="home-plan-name">${escapeHtml(plan.name)}</span>
      ${floorHtml(plan, [], {}, false)}
      <span class="home-plan-text">${escapeHtml(plan.description)}</span>
      <small>${plan.cols} by ${plan.rows}, ${free} squares free${problem ? `. ${escapeHtml(problem)}.` : ''}</small>
      <button type="button" class="social-action-btn add-friend" data-home="claim" data-plan="${escapeHtml(plan.id)}" aria-disabled="${problem !== null}">${action} for ${plan.price > 0 ? `${plan.price.toLocaleString()} gold` : 'free'}</button>
    </li>`;
}
