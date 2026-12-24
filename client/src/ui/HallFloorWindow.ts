import type { ClientGuildHallFloorMessage, GuildHallFloor, HomePlanDefinition, ServerGuildHallFloorMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { FloorEditor } from './FloorEditor';
import { GUILD_BANK_SOURCE, floorHtml, piecesText, piecesToPlace, planHtml } from './homeView';
import type { ItemDefs } from './homeView';
import { hallTitle } from './guildHall';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed } from './render';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = "The guild hall didn't answer. Close this and try again.";
const FLOOR_GONE = "This floor isn't in the game any more. The furniture is safe: put it in the guild bank, or lay another floor and place it there.";
const NO_FLOOR = 'There is no floor here yet. Lay one, and put furniture from the guild bank on it.';

/** Why the guild can't lay this floor, or null. */
export function layProblem(plan: HomePlanDefinition, { guildLevel, bankGold, goldLeft }: NonNullable<GuildHallFloor['furnish']>): string | null {
  if (guildLevel < (plan.requiredLevel ?? 1)) return `Needs guild level ${plan.requiredLevel}`;
  if (bankGold < plan.price) return `The guild bank needs ${(plan.price - bankGold).toLocaleString()} more gold`;
  return goldLeft !== null && goldLeft < plan.price ? `Your rank can spend ${goldLeft.toLocaleString()} more gold from the bank today` : null;
}

/** The floor of a guild hall: to look at for anyone in it, to arrange for members who may. See docs/architecture/social.md → Furnishing the guild hall. */
export class HallFloorWindow {
  private overlay: HTMLElement | null = null;
  private unsubscribes: (() => void)[] = [];
  private hall: GuildHallFloor | null = null;
  private defs: ItemDefs = {};
  private problem = '';
  private room = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private editor?: FloorEditor;

  constructor(private readonly gameClient: GameClient, private readonly guildId: string) {}

  open(): void {
    this.close();
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal home-modal" role="dialog" aria-label="Guild hall">
        <div class="player-options-header">
          <h2 class="player-options-title">Guild hall</h2>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="home-body" tabindex="-1">
          <p class="home-status visually-hidden" role="status"></p>
          <div class="home-main"></div>
          <div class="home-places"></div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    overlay.addEventListener('click', e => this.onClick(e));
    this.editor = new FloorEditor(overlay, {
      source: GUILD_BANK_SOURCE,
      floor: () => {
        const { hall } = this;
        if (!hall?.furnish) return undefined;
        const loose = Object.fromEntries(hall.furnish.bank.map(({ itemId, quantity }) => [itemId, quantity]));
        return { plan: hall.plan, styleId: hall.styleId, placed: hall.placed, rows: piecesToPlace(hall.furnish, loose, this.defs) };
      },
      defs: () => this.defs,
      send: edit => this.send({ type: 'edit_guild_hall', guildId: this.guildId, ...edit }),
      render: () => this.render(),
    });
    bringToFront(overlay, () => this.close(), { view: 'guild_hall_floor' });
    wireFocusOnInteract(overlay);
    this.unsubscribes = [
      this.gameClient.onGuildHallFloor(message => this.onFloor(message)),
      this.gameClient.onServerError((message, code) => {
        if (code !== 'hall_refused') return;
        showMapToast(document.body, message);
        this.editor?.refused();
        if (!this.hall) this.close();
      }),
      this.gameClient.onConnection((connected) => { if (connected) this.ask(); }),
      this.gameClient.subscribe(state => this.onState(state)),
    ];
    this.ask();
    this.render();
  }

  close(): void {
    clearTimeout(this.timer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
    this.hall = null;
    this.problem = '';
    this.editor?.close();
    if (!this.overlay) return;
    this.gameClient.sendGuildHallFloor({ type: 'leave_guild_hall_floor' });
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }

  private ask(): void {
    clearTimeout(this.timer);
    if (!this.send({ type: 'request_guild_hall_floor', guildId: this.guildId })) return;
    this.timer = setTimeout(() => {
      this.problem = this.hall ? '' : NO_ANSWER;
      this.render();
    }, ANSWER_TIMEOUT_MS);
  }

  private onFloor({ hall, itemDefinitions }: ServerGuildHallFloorMessage): void {
    clearTimeout(this.timer);
    if (!hall) {
      this.close();
      showMapToast(document.body, "You can't look around in that guild hall any more.");
      return;
    }
    if (hall.guildId !== this.guildId) return;
    this.problem = '';
    this.hall = hall;
    this.defs = itemDefinitions ?? {};
    this.editor?.update();
    this.render();
  }

  /** Whether the party is in the hall changes what the window says. */
  private onState(state: ServerStateMessage): void {
    const room = state.guildHall?.guildId ?? '';
    if (room === this.room) return;
    this.room = room;
    this.render();
  }

  private onClick(e: Event): void {
    const target = e.target as HTMLElement;
    if (target === this.overlay || target.closest('.player-options-close')) {
      this.close();
      return;
    }
    const button = target.closest<HTMLElement>('[data-home]');
    if (button?.getAttribute('aria-disabled') === 'true' || this.editor?.onClick(target)) return;
    if (button?.dataset.home === 'claim') void this.lay(button.dataset.plan ?? '');
  }

  private async lay(planId: string): Promise<void> {
    const plan = this.hall?.furnish?.plans.find(({ id }) => id === planId);
    if (!plan) return;
    const price = plan.price > 0 ? `The guild bank pays ${plan.price.toLocaleString()} gold` : 'Free';
    const ok = await confirmDialog({
      title: `Lay ${plan.name}?`,
      body: this.hall?.furnish?.laid ? `${price}. It replaces the current floor, and the guild gets no gold back. Furniture that doesn't fit is stored.` : `${price}.`,
      confirmLabel: 'Lay it',
    });
    if (ok && this.overlay) this.send({ type: 'lay_guild_hall_floor', guildId: this.guildId, planId, seenPrice: plan.price });
  }

  private send(message: ClientGuildHallFloorMessage): boolean {
    const isSent = this.gameClient.sendGuildHallFloor(message);
    if (!isSent) showMapToast(document.body, OFFLINE_NOTICE);
    return isSent;
  }

  private render(): void {
    const { overlay } = this;
    if (!overlay) return;
    const title = this.hall ? hallTitle(this.hall.guildName) : 'Guild hall';
    overlay.querySelector('.player-options-title')!.textContent = title;
    overlay.querySelector('.home-modal')!.setAttribute('aria-label', title);
    const part = (selector: string, html: () => string): void => {
      const el = overlay.querySelector<HTMLElement>(selector)!;
      deferWhilePressed(el, () => { this.editor?.paint(el, html()); });
    };
    part('.home-main', () => this.mainHtml());
    part('.home-places', () => this.plansHtml());
  }

  private mainHtml(): string {
    const { hall } = this;
    if (!hall) return `<div class="ui-empty">${escapeHtml(this.problem || 'Loading…')}</div>`;
    const { plan, placed, styleId, furnish } = hall;
    const heading = plan ? `<h3 class="home-heading">${escapeHtml(plan.name)}</h3>` : '';
    if (!furnish) {
      if (!plan) return '<p class="home-note">There is no floor here any more.</p>';
      const text = piecesText(placed, this.defs);
      return `${heading}${floorHtml(plan, placed, this.defs, false, { styleId })}
        <p class="home-note home-list">${text ? `In this hall: ${escapeHtml(text)}` : 'There is no furniture here yet.'}</p>`;
    }
    const floor = plan ? heading + this.editor!.floorHtml() : `<p class="home-note">${furnish.laid ? FLOOR_GONE : NO_FLOOR}</p>`;
    return `${floor}
      <h3 class="home-heading">Guild furniture</h3>
      ${this.editor!.rowsHtml() || '<p class="home-note">Nothing left to place. Furniture in the guild bank shows up here.</p>'}`;
  }

  private plansHtml(): string {
    const { furnish, plan: laid } = this.hall ?? {};
    if (!furnish) return '';
    const plans = furnish.plans.filter(({ id }) => id !== laid?.id);
    if (plans.length > 0) {
      return `<h3 class="home-heading">Lay a floor here</h3>
        <p class="home-note">The guild bank pays. It holds ${furnish.bankGold.toLocaleString()} gold.</p>
        <ul class="home-plans">${plans.map(plan => planHtml(plan, layProblem(plan, furnish), 'Lay it')).join('')}</ul>`;
    }
    const isThere = this.gameClient.lastState?.guildHall?.guildId === this.guildId;
    return isThere ? '' : '<p class="home-note">Go to your guild hall to lay another floor.</p>';
  }
}
