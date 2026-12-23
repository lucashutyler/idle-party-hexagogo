import { firstFreeSpot } from '@idle-party-rpg/shared';
import type { ClientHomeMessage, HomeSpot, HomeView, HomeVisitors, ServerHomeViewMessage, ServerHomesMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import {
  clampSpot, fitsHeld, floorHtml, heldToolsHtml, homeHereHtml, pieceRowHtml, piecesText, piecesToPlace, planHtml, sizedPieces, visitorOptionsHtml,
} from './homeView';
import type { Held, ItemDefs } from './homeView';
import { ItemDrag } from './ItemDrag';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = "The homes didn't answer. Close this and try again.";
const PLAN_GONE = "This home isn't there any more. Your furniture is safe: put it in your bags, or move into another home and place it there.";

const STEPS: Readonly<Record<string, HomeSpot>> = { left: { col: -1, row: 0 }, right: { col: 1, row: 0 }, up: { col: 0, row: -1 }, down: { col: 0, row: 1 } };

function spotOf(value: string | undefined): HomeSpot {
  const [col, row] = (value ?? '').split(',').map(Number);
  return { col, row };
}

const partyRoom = (state: ServerStateMessage | null): string => (state ? [state.currentMapId, state.party.col, state.party.row, !!state.dungeon].join('|') : '');

export interface HomeWindowOptions {
  /** Whose home to go into at once. */
  visit?: string;
  showRoom?: (roomId: string) => void;
}

/** Homes in the party's room, the player's own, or a visit. See docs/architecture/social.md → Homes. */
export class HomeWindow {
  private overlay: HTMLElement | null = null;
  private unsubscribes: (() => void)[] = [];
  private page: ServerHomesMessage | null = null;
  private view: HomeView | null = null;
  private defs: Record<string, ServerHomesMessage['itemDefinitions'][string]> = {};
  private held: Held | undefined;
  private problem = '';
  private room = '';
  private showRoom?: (roomId: string) => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private drag?: ItemDrag<HomeSpot>;

  constructor(private readonly gameClient: GameClient) {}

  open({ visit, showRoom }: HomeWindowOptions = {}): void {
    this.close();
    this.showRoom = showRoom;
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal home-modal" role="dialog" aria-label="Homes">
        <div class="player-options-header">
          <h2 class="player-options-title">Homes</h2>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="home-body" tabindex="-1">
          <p class="home-status visually-hidden" role="status"></p>
          <div class="home-main"></div>
          <div class="home-settings"></div>
          <div class="home-places"></div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    overlay.addEventListener('click', e => this.onClick(e));
    overlay.addEventListener('change', ({ target }) => {
      const select = target as HTMLSelectElement;
      if (select.dataset.home === 'visitors') this.send({ type: 'set_home_visitors', visitors: select.value as HomeVisitors });
    });
    this.wireDrag(overlay);
    bringToFront(overlay, () => this.close(), { view: 'home' });
    wireFocusOnInteract(overlay);
    this.room = partyRoom(this.gameClient.lastState);
    this.unsubscribes = [
      this.gameClient.onHome(message => {
        if (message.type === 'homes') this.onPage(message);
        else if (message.type === 'home_view') this.onView(message);
        else this.tell(`Invited ${message.username}`);
      }),
      this.gameClient.onServerError((message, code) => {
        if (code !== 'home_refused') return;
        this.tell(message);
        if (!this.page) this.ask();
      }),
      this.gameClient.onConnection((connected) => {
        if (!connected) return;
        this.view = null;
        this.ask();
      }),
      this.gameClient.subscribe(state => this.onState(state)),
    ];
    this.ask();
    if (visit) this.send({ type: 'visit_home', owner: visit });
    this.render();
  }

  close(): void {
    clearTimeout(this.timer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
    this.page = null;
    this.view = null;
    this.held = undefined;
    this.problem = '';
    this.drag?.cancel();
    if (!this.overlay) return;
    this.gameClient.sendHome({ type: 'leave_home' });
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }

  private ask(): void {
    clearTimeout(this.timer);
    if (!this.send({ type: 'request_homes' })) return;
    this.timer = setTimeout(() => {
      this.problem = this.page ? '' : NO_ANSWER;
      this.render();
    }, ANSWER_TIMEOUT_MS);
  }

  private onPage(message: ServerHomesMessage): void {
    clearTimeout(this.timer);
    this.problem = '';
    this.page = message;
    Object.assign(this.defs, message.itemDefinitions);
    this.checkHeld();
    this.render();
  }

  private onView({ view, itemDefinitions }: ServerHomeViewMessage): void {
    const before = this.view;
    if (!view && !before) return;
    this.view = view;
    this.held = undefined;
    Object.assign(this.defs, itemDefinitions);
    if (!view) {
      this.tell('Your visit is over.');
      this.ask();
    } else if (before?.owner !== view.owner) {
      this.say(`You are in ${view.owner}'s home`);
    }
    this.render();
    if (!!view !== !!before) this.overlay?.querySelector<HTMLElement>('.home-body')?.focus({ preventScroll: true });
  }

  private onState(state: ServerStateMessage): void {
    const room = partyRoom(state);
    if (room !== this.room) {
      this.room = room;
      this.ask();
    }
    this.checkHeld();
    this.render();
  }

  /** Lets go of a piece that is no longer there to place or move. */
  private checkHeld(): void {
    const { held } = this;
    const mine = this.page?.mine;
    if (!held || !mine) return;
    const isThere = held.from
      ? mine.placed.some(({ itemId, col, row }) => itemId === held.itemId && col === held.from!.col && row === held.from!.row)
      : this.toPlace().some(({ itemId }) => itemId === held.itemId);
    if (!isThere) this.held = undefined;
  }

  private toPlace(): ReturnType<typeof piecesToPlace> {
    const mine = this.page?.mine;
    return mine ? piecesToPlace(mine, this.gameClient.lastState?.character?.inventory ?? {}, this.allDefs()) : [];
  }

  private allDefs(): ItemDefs {
    return { ...this.gameClient.lastState?.itemDefinitions, ...this.defs };
  }

  private onClick(e: Event): void {
    const target = e.target as HTMLElement;
    if (target === this.overlay || target.closest('.player-options-close')) {
      this.close();
      return;
    }
    const square = target.closest<HTMLElement>('[data-square]');
    if (square) {
      this.putAt(spotOf(square.dataset.square));
      return;
    }
    const piece = target.closest<HTMLElement>('[data-piece]');
    if (piece) {
      this.pickUp(spotOf(piece.dataset.piece));
      return;
    }
    const button = target.closest<HTMLElement>('[data-home]');
    if (button?.getAttribute('aria-disabled') === 'true') return;
    const { item = '', owner = '', plan = '', way = '' } = button?.dataset ?? {};
    switch (button?.dataset.home) {
      case 'pick': this.pick(item); break;
      case 'unstore': this.send({ type: 'edit_home', op: 'unstore', itemId: item }); break;
      case 'nudge': this.nudge(STEPS[way]); break;
      case 'put': if (this.held) this.putAt(this.held.at); break;
      case 'take': if (this.held?.from) this.send({ type: 'edit_home', op: 'take', ...this.held.from }); break;
      case 'cancel': this.hold(undefined); break;
      case 'visit': this.send({ type: 'visit_home', owner }); break;
      case 'back': this.back(); break;
      case 'claim': void this.claim(plan); break;
      case 'invite': this.invite(); break;
      case 'room': {
        const roomId = this.page?.mine?.roomId;
        const { showRoom } = this;
        this.close();
        if (roomId) showRoom?.(roomId);
        break;
      }
    }
  }

  private pick(itemId: string): void {
    const mine = this.page?.mine;
    const isHeld = this.held?.itemId === itemId && !this.held.from;
    if (!mine?.plan || isHeld) return this.hold(undefined);
    const defs = this.allDefs();
    const size = defs[itemId]?.furnishing;
    if (!size) return;
    const at = firstFreeSpot(mine.plan, sizedPieces(mine.placed, defs), size);
    this.hold({ itemId, at: at ?? { col: 0, row: 0 } });
    if (!at) this.tell('There is no free place it fits in.');
    this.overlay?.querySelector('.home-main')?.scrollIntoView?.({ block: 'start' });
  }

  private pickUp(spot: HomeSpot): void {
    const piece = this.page?.mine?.placed.find(({ col, row }) => col === spot.col && row === spot.row);
    const isHeld = this.held?.from?.col === spot.col && this.held.from.row === spot.row;
    this.hold(piece && !isHeld ? { itemId: piece.itemId, from: spot, at: spot } : undefined);
  }

  private hold(held: Held | undefined): void {
    this.held = held;
    this.render();
  }

  private nudge({ col, row }: HomeSpot): void {
    const plan = this.page?.mine?.plan;
    if (!this.held || !plan) return;
    const { at, itemId } = this.held;
    this.hold({ ...this.held, at: clampSpot(plan, itemId, { col: at.col + col, row: at.row + row }, this.allDefs()) });
  }

  /** Sends it when it fits there, and otherwise shows that it doesn't. */
  private putAt(spot: HomeSpot): void {
    const mine = this.page?.mine;
    if (!this.held || !mine?.plan) return;
    const defs = this.allDefs();
    const at = clampSpot(mine.plan, this.held.itemId, spot, defs);
    const held = { ...this.held, at };
    if (!fitsHeld(mine.plan, mine.placed, held, defs)) {
      this.hold(held);
      this.say("It doesn't fit there.");
      return;
    }
    const { itemId, from } = held;
    const isSent = this.send(from
      ? { type: 'edit_home', op: 'move', ...from, toCol: at.col, toRow: at.row }
      : { type: 'edit_home', op: 'place', itemId, ...at });
    if (isSent) this.hold(undefined);
  }

  private back(): void {
    this.view = null;
    this.gameClient.sendHome({ type: 'leave_home' });
    this.ask();
    this.render();
    this.overlay?.querySelector<HTMLElement>('.home-body')?.focus({ preventScroll: true });
  }

  private async claim(planId: string): Promise<void> {
    const plan = this.page?.plans.find(({ id }) => id === planId);
    if (!plan) return;
    const { mine } = this.page!;
    const price = plan.price > 0 ? `${plan.price.toLocaleString()} gold` : 'Free';
    const ok = await confirmDialog({
      title: `Move into ${plan.name}?`,
      body: mine ? `${price}. You leave your home of now, and get nothing back for it. Your furniture comes along: what doesn't fit is stored.` : `${price}. You can have one home at a time.`,
      confirmLabel: 'Move in',
    });
    if (ok && this.overlay) this.send({ type: 'claim_home', planId, seenPrice: plan.price });
  }

  private invite(): void {
    const username = this.overlay?.querySelector<HTMLSelectElement>('.home-invite-name')?.value;
    if (username) this.send({ type: 'invite_to_home', username });
  }

  private send(message: ClientHomeMessage): boolean {
    const isSent = this.gameClient.sendHome(message);
    if (!isSent) this.tell(OFFLINE_NOTICE);
    return isSent;
  }

  /** On screen, and to a screen reader. */
  private tell(text: string): void {
    showMapToast(document.body, text);
  }

  private say(text: string): void {
    const status = this.overlay?.querySelector('.home-status');
    if (status) status.textContent = text;
  }

  private wireDrag(overlay: HTMLElement): void {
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

  private render(): void {
    const { overlay } = this;
    if (!overlay) return;
    const title = this.view ? `${this.view.owner}'s home` : 'Homes';
    overlay.querySelector('.player-options-title')!.textContent = title;
    overlay.querySelector('.home-modal')!.setAttribute('aria-label', title);
    const part = (selector: string, html: () => string): void => {
      const el = overlay.querySelector<HTMLElement>(selector)!;
      deferWhilePressed(el, () => { setHtml(el, html()); });
    };
    part('.home-main', () => (this.view ? this.visitHtml(this.view) : this.ownHtml()));
    this.renderSettings();
    part('.home-places', () => (this.view ? '' : this.placesHtml()));
  }

  /** Not redrawn while one of its lists has the focus: that would close it. */
  private renderSettings(): void {
    const el = this.overlay!.querySelector<HTMLElement>('.home-settings')!;
    if (el.contains(document.activeElement) && document.activeElement instanceof HTMLSelectElement && !this.view) return;
    const picked = el.querySelector<HTMLSelectElement>('.home-invite-name')?.value;
    deferWhilePressed(el, () => {
      setHtml(el, this.view ? '' : this.settingsHtml());
      const names = el.querySelector<HTMLSelectElement>('.home-invite-name');
      if (names && picked && [...names.options].some(({ value }) => value === picked)) names.value = picked;
    });
  }

  private visitHtml(view: HomeView): string {
    const defs = this.allDefs();
    const text = piecesText(view.placed, defs);
    return `<p class="home-note">${escapeHtml(view.plan.name)}</p>
      ${floorHtml(view.plan, view.placed, defs, false)}
      <p class="home-note home-list">${text ? `In this home: ${escapeHtml(text)}` : 'There is no furniture here yet.'}</p>
      ${insideHtml(view.inside)}
      <button type="button" class="social-action-btn" data-home="back">Leave this home</button>`;
  }

  private ownHtml(): string {
    const { page, held } = this;
    if (!page) return `<div class="ui-empty">${escapeHtml(this.problem || 'Loading…')}</div>`;
    const { mine } = page;
    if (!mine) return '<p class="home-note">You have no home yet. Move into one and put your furniture in it. Friends can come and look.</p>';
    const defs = this.allDefs();
    const rows = this.toPlace();
    const where = mine.here ? '' : mine.roomId
      ? '<div class="home-tool-row"><button type="button" class="social-action-btn" data-home="room">Show it on the map</button></div>'
      : '';
    const floor = mine.plan
      ? `<h3 class="home-heading">${escapeHtml(mine.plan.name)}</h3>
        ${floorHtml(mine.plan, mine.placed, defs, true, held)}
        ${held ? heldToolsHtml(mine.plan, mine.placed, held, defs) : `<p class="home-note">${mine.placed.length > 0 ? 'Tap a piece to move it or put it back in your bags.' : 'Pick a piece below to place it.'}</p>`}
        ${insideHtml(mine.inside)}`
      : `<p class="home-note">${PLAN_GONE}</p>`;
    return `${floor}${where}
      <h3 class="home-heading">Your furniture</h3>
      ${rows.length > 0
    ? `<ul class="home-rows">${rows.map(row => pieceRowHtml(row, defs, !!mine.plan, !held?.from && held?.itemId === row.itemId)).join('')}</ul>`
    : '<p class="home-note">Nothing left to place. Furniture you find, craft or buy shows up here.</p>'}`;
  }

  private settingsHtml(): string {
    const mine = this.page?.mine;
    if (!mine?.plan) return '';
    const social = this.gameClient.lastState?.social;
    const own = this.gameClient.lastState?.username;
    const guild = mine.visitors === 'known' || mine.visitors === 'everyone' ? (social?.guildMembers ?? []).map(({ username }) => username) : [];
    const names = mine.visitors === 'nobody' ? [] : [...new Set([...social?.friends ?? [], ...guild])].filter(name => name !== own).sort((a, b) => a.localeCompare(b));
    const invite = names.length > 0
      ? `<div class="home-field"><label for="home-invite">Invite someone to come and look</label>
          <div class="home-tool-row"><select id="home-invite" class="home-invite-name">${names.map(name => `<option>${escapeHtml(name)}</option>`).join('')}</select>
          <button type="button" class="social-action-btn" data-home="invite">Invite</button></div></div>`
      : '';
    return `<h3 class="home-heading">Visitors</h3>
      <div class="home-field"><label for="home-visitors">Who may come in</label><select id="home-visitors" data-home="visitors">${visitorOptionsHtml(mine.visitors)}</select></div>
      ${invite}`;
  }

  private placesHtml(): string {
    const { page } = this;
    if (!page) return '';
    const { character } = this.gameClient.lastState ?? {};
    const plans = page.plans.filter(({ id }) => id !== page.mine?.plan?.id);
    const homes = page.homes.length > 0 ? `<h3 class="home-heading">Homes to visit here</h3><ul class="home-rows">${page.homes.map(homeHereHtml).join('')}</ul>` : '';
    const offers = plans.length > 0 ? `<h3 class="home-heading">Move in here</h3><ul class="home-plans">${plans.map(plan => planHtml(plan, character?.level ?? 1, character?.gold ?? 0)).join('')}</ul>` : '';
    return homes + offers;
  }
}

function insideHtml(names: readonly string[]): string {
  return names.length > 0 ? `<p class="home-note">Here now: ${escapeHtml(names.join(', '))}</p>` : '';
}
