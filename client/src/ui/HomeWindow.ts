import type { ClientHomeMessage, HomeView, HomeVisitors, ServerHomeViewMessage, ServerHomesMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { FloorEditor } from './FloorEditor';
import { YOUR_BAGS, claimProblem, floorHtml, homeHereHtml, piecesText, piecesToPlace, planHtml, visitorOptionsHtml } from './homeView';
import type { ItemDefs } from './homeView';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { guestRefusal } from './visiting';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = "The homes didn't answer. Close this and try again.";
const PLAN_GONE = "This home isn't there any more. Your furniture is safe: put it in your bags, or move into another home and place it there.";
const ROOM_NOT_FOUND = "This home has moved to a room you haven't found yet. You can still arrange it from here.";
const NO_ROOM_HAS_IT = 'No room has this home right now, so nobody can visit. You can still arrange it, or move into another home.';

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
  private problem = '';
  private room = '';
  private showRoom?: (roomId: string) => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private editor?: FloorEditor;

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
          <div class="home-settings"><div class="home-visitors"></div><div class="home-invite"></div></div>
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
    // After the focus has moved: a repaint now would take away what it moves to.
    overlay.querySelector('.home-settings')!.addEventListener('focusout', () => setTimeout(() => this.render()));
    this.editor = new FloorEditor(overlay, {
      source: YOUR_BAGS,
      floor: () => {
        const mine = this.view ? undefined : this.page?.mine;
        return mine && { plan: mine.plan, placed: mine.placed, rows: piecesToPlace(mine, this.gameClient.lastState?.character?.inventory ?? {}, this.allDefs()) };
      },
      defs: () => this.allDefs(),
      send: edit => this.send({ type: 'edit_home', ...edit }),
      render: () => this.render(),
    });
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
        this.editor?.refused();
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
    this.problem = '';
    this.editor?.close();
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
    this.editor?.update();
    this.render();
  }

  private onView({ view, itemDefinitions }: ServerHomeViewMessage): void {
    const before = this.view;
    if (!view && !before) return;
    this.view = view;
    this.editor?.letGo();
    Object.assign(this.defs, itemDefinitions);
    if (!view) {
      this.tell('Your visit is over.');
      this.ask();
    } else if (before?.owner !== view.owner) {
      this.editor?.say(`You are in ${view.owner}'s home`);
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
    this.editor?.update();
    this.render();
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
    const button = target.closest<HTMLElement>('[data-home]');
    if (button?.getAttribute('aria-disabled') === 'true') return;
    if (this.editor?.onClick(target)) return;
    const { owner = '', plan = '' } = button?.dataset ?? {};
    switch (button?.dataset.home) {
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
      body: mine ? `${price}. You leave your current home and get no gold back. Your furniture comes along. Anything that doesn't fit is stored.` : `${price}. You can have one home at a time.`,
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

  private render(): void {
    const { overlay } = this;
    if (!overlay) return;
    const title = this.view ? `${this.view.owner}'s home` : 'Homes';
    overlay.querySelector('.player-options-title')!.textContent = title;
    overlay.querySelector('.home-modal')!.setAttribute('aria-label', title);
    const part = (selector: string, html: () => string): void => {
      const el = overlay.querySelector<HTMLElement>(selector)!;
      deferWhilePressed(el, () => { this.editor?.paint(el, html()); });
    };
    part('.home-main', () => (this.view ? this.visitHtml(this.view) : this.ownHtml()));
    this.renderSettings();
    part('.home-places', () => (this.view ? '' : this.placesHtml()));
  }

  /** A list that has the focus isn't redrawn, since that would close it. It is once the focus leaves. */
  private renderSettings(): void {
    const part = (selector: string, html: () => string, valueFor: (select: HTMLSelectElement) => string | undefined): void => {
      const el = this.overlay!.querySelector<HTMLElement>(selector)!;
      deferWhilePressed(el, () => {
        const select = el.querySelector('select');
        if (select && select === document.activeElement && !this.view) return;
        const value = select && valueFor(select);
        setHtml(el, this.view ? '' : html());
        const next = el.querySelector('select');
        if (next && value && [...next.options].some(option => option.value === value)) next.value = value;
      });
    };
    part('.home-visitors', () => this.visitorsHtml(), () => this.page?.mine?.visitors);
    part('.home-invite', () => this.inviteHtml(), ({ value }) => value);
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
    const { page } = this;
    if (!page) return `<div class="ui-empty">${escapeHtml(this.problem || 'Loading…')}</div>`;
    const { mine } = page;
    const guest = guestRefusal('house');
    if (!mine && guest !== null) return `<p class="home-note">${escapeHtml(guest)} You can visit the homes here.</p>`;
    if (!mine) return '<p class="home-note">You have no home yet. Move into one and put your furniture in it. Friends can come and look.</p>';
    const where = mine.here ? '' : mine.roomId
      ? '<div class="home-tool-row"><button type="button" class="social-action-btn" data-home="room">Show it on the map</button></div>'
      : mine.plan ? `<p class="home-note">${mine.nowhere ? NO_ROOM_HAS_IT : ROOM_NOT_FOUND}</p>` : '';
    const floor = mine.plan
      ? `<h3 class="home-heading">${escapeHtml(mine.plan.name)}</h3>
        ${this.editor!.floorHtml()}
        ${insideHtml(mine.inside)}`
      : `<p class="home-note">${PLAN_GONE}</p>`;
    return `${floor}${where}
      <h3 class="home-heading">Your furniture</h3>
      ${this.editor!.rowsHtml() || '<p class="home-note">Nothing left to place. Furniture you find, craft or buy shows up here.</p>'}`;
  }

  private visitorsHtml(): string {
    const mine = this.page?.mine;
    if (!mine?.plan) return '';
    return `<h3 class="home-heading">Visitors</h3>
      <div class="home-field"><label for="home-visitors">Who may come in</label><select id="home-visitors" data-home="visitors">${visitorOptionsHtml(mine.visitors)}</select></div>`;
  }

  private inviteHtml(): string {
    const mine = this.page?.mine;
    if (!mine?.plan || mine.nowhere) return '';
    const social = this.gameClient.lastState?.social;
    const own = this.gameClient.lastState?.username;
    const away = new Set((social?.allPlayers ?? []).flatMap(player => (player.away ? [player.username] : [])));
    const guild = mine.visitors === 'known' || mine.visitors === 'everyone' ? (social?.guildMembers ?? []).map(({ username }) => username) : [];
    const names = mine.visitors === 'nobody' ? [] : [...new Set([...social?.friends ?? [], ...guild])].filter(name => name !== own && !away.has(name)).sort((a, b) => a.localeCompare(b));
    return names.length > 0
      ? `<div class="home-field"><label for="home-invite">Invite someone to come and look</label>
          <div class="home-tool-row"><select id="home-invite" class="home-invite-name">${names.map(name => `<option>${escapeHtml(name)}</option>`).join('')}</select>
          <button type="button" class="social-action-btn" data-home="invite">Invite</button></div></div>`
      : '';
  }

  private placesHtml(): string {
    const { page } = this;
    if (!page) return '';
    const { character } = this.gameClient.lastState ?? {};
    const plans = page.plans.filter(({ id }) => id !== page.mine?.plan?.id);
    const homes = page.homes.length > 0 ? `<h3 class="home-heading">Homes to visit here</h3><ul class="home-rows">${page.homes.map(homeHereHtml).join('')}</ul>` : '';
    const offers = plans.length > 0 && guestRefusal('house') === null ? `<h3 class="home-heading">Move in here</h3><ul class="home-plans">${plans.map(plan => planHtml(plan, claimProblem(plan, character?.level ?? 1, character?.gold ?? 0), 'Move in')).join('')}</ul>` : '';
    return homes + offers;
  }
}

function insideHtml(names: readonly string[]): string {
  return names.length > 0 ? `<p class="home-note">Here now: ${escapeHtml(names.join(', '))}</p>` : '';
}
