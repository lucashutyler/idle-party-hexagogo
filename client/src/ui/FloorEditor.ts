import { firstFreeSpot } from '@idle-party-rpg/shared';
import type { FloorPlan, HomeEdit, HomeSpot, PlacedPiece } from '@idle-party-rpg/shared';
import { clampSpot, fitsHeld, floorHtml, heldToolsHtml, pieceRowHtml, sizedPieces } from './homeView';
import type { FurnitureSource, Held, ItemDefs, PieceRow } from './homeView';
import { ItemDrag } from './ItemDrag';
import { showMapToast } from './MapToast';

const STEPS: Readonly<Record<string, HomeSpot>> = { left: { col: -1, row: 0 }, right: { col: 1, row: 0 }, up: { col: 0, row: -1 }, down: { col: 0, row: 1 } };

function spotOf(value: string | undefined): HomeSpot {
  const [col, row] = (value ?? '').split(',').map(Number);
  return { col, row };
}

export interface FloorNow {
  /** Absent when the floor isn't in the game any more. */
  plan?: FloorPlan;
  /** Id of the guild hall look drawn as the floor. */
  styleId?: string;
  placed: readonly PlacedPiece[];
  /** What can be placed on it. */
  rows: readonly PieceRow[];
}

export interface FloorEditorHost {
  source: FurnitureSource;
  /** Undefined while there is no floor the player can arrange. */
  floor(): FloorNow | undefined;
  defs(): ItemDefs;
  send(edit: HomeEdit): boolean;
  render(): void;
}

/** Arranging furniture in a window with a `.home-main`, a `.home-body` that scrolls and a `.home-status`: by tap, arrows or drag. */
export class FloorEditor {
  private held: Held | undefined;
  private readonly drag: ItemDrag<HomeSpot>;

  constructor(private readonly overlay: HTMLElement, private readonly host: FloorEditorHost) {
    this.drag = new ItemDrag<HomeSpot>(overlay, {
      sourceAt: (target) => {
        const el = target.closest<HTMLElement>('[data-piece]');
        return el ? { el, item: spotOf(el.dataset.piece) } : null;
      },
      onStart: () => overlay.querySelector('.home-floor')?.classList.add('dragging'),
      targetAt: under => under.closest<HTMLElement>('[data-square]'),
      onEnd: () => overlay.querySelector('.home-floor')?.classList.remove('dragging'),
      onDrop: (from, target) => {
        this.pickUp(from);
        if (!this.held) this.pickUp(from);
        this.putAt(spotOf(target.dataset.square));
      },
      scroller: overlay.querySelector<HTMLElement>('.home-body')!,
    });
  }

  close(): void {
    this.held = undefined;
    this.drag.cancel();
  }

  letGo(): void {
    this.held = undefined;
  }

  /** Lets go of a piece that is no longer there to place or move. */
  checkHeld(): void {
    const { held } = this;
    const floor = this.host.floor();
    if (!held || !floor) return;
    const isThere = held.from
      ? floor.placed.some(({ itemId, col, row }) => itemId === held.itemId && col === held.from!.col && row === held.from!.row)
      : floor.rows.some(({ itemId }) => itemId === held.itemId);
    if (!isThere) this.held = undefined;
  }

  /** Whether the click was on the floor or one of its tools. */
  onClick(target: HTMLElement): boolean {
    const square = target.closest<HTMLElement>('[data-square]');
    if (square) {
      this.putAt(spotOf(square.dataset.square));
      return true;
    }
    const piece = target.closest<HTMLElement>('[data-piece]');
    if (piece) {
      this.pickUp(spotOf(piece.dataset.piece));
      return true;
    }
    const { home = '', item = '', way = '' } = target.closest<HTMLElement>('[data-home]')?.dataset ?? {};
    switch (home) {
      case 'pick': this.pick(item); return true;
      case 'unstore': this.host.send({ op: 'unstore', itemId: item }); return true;
      case 'nudge': this.nudge(STEPS[way]); return true;
      case 'put': if (this.held) this.putAt(this.held.at); return true;
      case 'take': if (this.held?.from) this.host.send({ op: 'take', ...this.held.from }); return true;
      case 'cancel': this.hold(undefined); return true;
      default: return false;
    }
  }

  /** The floor with its tools. Empty without a plan. */
  floorHtml(): string {
    const { held } = this;
    const { plan, placed = [], styleId } = this.host.floor() ?? {};
    if (!plan) return '';
    const defs = this.host.defs();
    const hint = placed.length > 0 ? `Tap a piece to move it or put it back in ${this.host.source.name}.` : 'Pick a piece below to place it.';
    return `${floorHtml(plan, placed, defs, true, { held, styleId })}
      ${held ? heldToolsHtml(plan, placed, held, defs, this.host.source) : `<p class="home-note">${hint}</p>`}`;
  }

  /** Empty when there is nothing to place. */
  rowsHtml(): string {
    const { held } = this;
    const { plan, rows = [] } = this.host.floor() ?? {};
    if (rows.length === 0) return '';
    const defs = this.host.defs();
    return `<ul class="home-rows">${rows.map(row => pieceRowHtml(row, defs, !!plan, !held?.from && held?.itemId === row.itemId, this.host.source)).join('')}</ul>`;
  }

  private pick(itemId: string): void {
    const floor = this.host.floor();
    const isHeld = this.held?.itemId === itemId && !this.held.from;
    if (!floor?.plan || isHeld) return this.hold(undefined);
    const defs = this.host.defs();
    const size = defs[itemId]?.furnishing;
    if (!size) return;
    const at = firstFreeSpot(floor.plan, sizedPieces(floor.placed, defs), size);
    this.hold({ itemId, at: at ?? { col: 0, row: 0 } });
    if (!at) showMapToast(document.body, 'There is no free place it fits in.');
    this.overlay.querySelector('.home-main')?.scrollIntoView?.({ block: 'start' });
  }

  private pickUp(spot: HomeSpot): void {
    const piece = this.host.floor()?.placed.find(({ col, row }) => col === spot.col && row === spot.row);
    const isHeld = this.held?.from?.col === spot.col && this.held.from.row === spot.row;
    this.hold(piece && !isHeld ? { itemId: piece.itemId, from: spot, at: spot } : undefined);
  }

  private hold(held: Held | undefined): void {
    this.held = held;
    this.host.render();
  }

  private nudge({ col, row }: HomeSpot): void {
    const plan = this.host.floor()?.plan;
    if (!this.held || !plan) return;
    const { at, itemId } = this.held;
    this.hold({ ...this.held, at: clampSpot(plan, itemId, { col: at.col + col, row: at.row + row }, this.host.defs()) });
  }

  /** Sends it when it fits there, and otherwise shows that it doesn't. */
  private putAt(spot: HomeSpot): void {
    const floor = this.host.floor();
    if (!this.held || !floor?.plan) return;
    const defs = this.host.defs();
    const at = clampSpot(floor.plan, this.held.itemId, spot, defs);
    const held = { ...this.held, at };
    if (!fitsHeld(floor.plan, floor.placed, held, defs)) {
      this.hold(held);
      const status = this.overlay.querySelector('.home-status');
      if (status) status.textContent = "It doesn't fit there.";
      return;
    }
    const { itemId, from } = held;
    const isSent = this.host.send(from ? { op: 'move', ...from, toCol: at.col, toRow: at.row } : { op: 'place', itemId, ...at });
    if (isSent) this.hold(undefined);
  }
}
