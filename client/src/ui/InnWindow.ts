import type { InnAim, InnBoardRow, ServerStateMessage, WorldTileDefinition } from '@idle-party-rpg/shared';
import { INN_AIMS, INN_AIM_LABELS, MAX_INN_AIMS, innOf, townNameOf } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { leadsParty } from './dungeonFinderText';
import { guildTagHtml } from './guildTag';
import { noticeLeftText, ownNoticeText } from './innNoticeText';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { partyInviteProblem, requestJoinWithConfirm } from './partyInviteActions';
import { deferWhilePressed, setHtml } from './render';
import { guestOff } from './visiting';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'The board didn\'t answer. Try Refresh.';
const LEADERS_INVITE = 'Only your party\'s owner or leaders can invite.';

type Rooms = Pick<WorldCache, 'getTileOn'>;

/** The inn the party stands at, outside a dungeon. */
export function innHere(state: ServerStateMessage | null, rooms: Rooms): WorldTileDefinition | undefined {
  if (!state || state.dungeon) return undefined;
  const room = rooms.getTileOn(state.currentMapId, state.party.col, state.party.row);
  return innOf(room) ? room : undefined;
}

function inviteProblem(state: ServerStateMessage | null): string | null {
  if (!state?.social) return null;
  if (!leadsParty(state)) return LEADERS_INVITE;
  const problem = partyInviteProblem(state.social);
  return problem && `${problem}.`;
}

function actionHtml(row: InnBoardRow, state: ServerStateMessage | null, sending: ReadonlySet<string>): string {
  const social = state?.social;
  // aria-disabled and the same data in every state, so focus stays on the button through a repaint.
  const button = (label: string, look: string, attrs: string): string =>
    `<button type="button" class="social-action-btn${look} inn-row-action" data-inn="${row.party ? 'ask' : 'invite'}" data-username="${escapeHtml(row.username)}" aria-label="${escapeHtml(`${label}: ${row.username}`)}"${attrs}>${label}</button>`;
  const off = (label: string, reason = ''): string => button(label, '', ` aria-disabled="true"${reason}`);
  const on = (label: string): string => button(label, ' add-friend', sending.has(row.username) ? ' aria-disabled="true"' : '');
  if (social?.party?.members.some(m => m.username === row.username)) return off('In your party');
  if (row.party) {
    if (social?.outgoingJoinRequest?.targetUsername === row.username) return off('Asked');
    if (social?.pendingInvites?.some(i => i.inviterUsername === row.username)) return `<span class="inn-row-note">They invited you. Answer on the Party screen.</span>`;
    return on('Ask to join');
  }
  if (social?.partyOutgoingInvites?.some(i => i.targetUsername === row.username)) return off('Invited');
  return inviteProblem(state) ? off('Invite', ' aria-describedby="inn-invite-note"') : on('Invite');
}

function who({ className, level }: { className?: string; level: number }): string {
  return [className, `Lv ${level}`].filter(Boolean).join(' ');
}

export function innRowHtml(row: InnBoardRow, state: ServerStateMessage | null, sending: ReadonlySet<string>, now: number): string {
  const { party } = row;
  const name = escapeHtml(row.username);
  const facts = party
    ? [`Party of ${party.size}, ${party.seats} ${party.seats === 1 ? 'place' : 'places'} free`, party.members.map(who).join(', ')]
    : [who(row)];
  return `<li class="inn-row">
      <div class="inn-row-top">
        <button type="button" class="inn-row-name" data-player="${name}" aria-haspopup="dialog">${name}${guildTagHtml(row.guildTag)}</button>
        <span class="inn-row-left">${noticeLeftText(row.expiresAt - now)}</span>
      </div>
      ${facts.map(fact => `<span class="inn-row-fact">${escapeHtml(fact)}</span>`).join(' ')}
      <ul class="inn-aims" aria-label="Looking for">${row.aims.map(aim => `<li>${INN_AIM_LABELS[aim]}</li>`).join('')}</ul>
      ${row.atOnce ? `<span class="inn-row-once">${party ? 'Says yes at once' : 'Joins at once'}</span>` : ''}
      ${actionHtml(row, state, sending)}
    </li>`;
}

/** An inn's notice board, open while the party stands there. See docs/architecture/social.md → Notice board. */
export class InnWindow {
  private overlay: HTMLElement | null = null;
  private unsubscribes: (() => void)[] = [];
  private rows: InnBoardRow[] = [];
  private more = 0;
  private status: 'loading' | 'ready' | 'failed' = 'loading';
  private problem = '';
  private readonly sending = new Set<string>();
  private isWriting = false;
  private isPosting = false;
  private postedAt: number | undefined;
  /** The auto-accept rule to save once the notice is up, or undefined to leave it. */
  private everyoneToSave: boolean | undefined;
  private invited: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly gameClient: GameClient,
    private readonly rooms: Rooms,
    private readonly onPlayer: (username: string, anchor: HTMLElement) => void,
  ) {}

  open(): void {
    const inn = innHere(this.gameClient.lastState, this.rooms);
    if (this.overlay || !inn) return;
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal inn-modal" role="dialog" aria-label="${escapeHtml(townNameOf(inn))}">
        <div class="player-options-header">
          <span class="player-options-title">${escapeHtml(townNameOf(inn))}</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="inn-body">
          <div class="inn-own"></div>
          <form class="inn-form" hidden>
            <fieldset class="inn-choices">
              <legend>What are you looking for? Pick up to ${MAX_INN_AIMS}.</legend>
              ${INN_AIMS.map(aim => `<label class="inn-choice"><input type="checkbox" name="aim" value="${aim}" /><span>${INN_AIM_LABELS[aim]}</span></label>`).join('')}
            </fieldset>
            <label class="inn-choice inn-everyone"><input type="checkbox" name="everyone" /><span>Join the first party that invites me<small>Works while you are away. Other players see it.</small></span></label>
            <div class="inn-form-actions">
              <button type="button" class="social-action-btn" data-inn="cancel">Cancel</button>
              <button type="submit" class="social-action-btn add-friend">Put it up</button>
            </div>
          </form>
          <div class="inn-board-head"><h2 class="inn-board-title">Notices</h2><button type="button" class="social-action-btn" data-inn="refresh">Refresh</button></div>
          <p class="inn-status visually-hidden" role="status"></p>
          <div class="inn-board"></div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.rows = [];
    this.isWriting = false;
    this.everyoneToSave = undefined;
    this.invited = undefined;
    overlay.addEventListener('click', e => this.onClick(e));
    overlay.addEventListener('change', () => this.syncForm());
    overlay.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      this.post();
    });
    bringToFront(overlay, () => this.close(), { view: 'inn' });
    wireFocusOnInteract(overlay);
    this.unsubscribes = [
      this.gameClient.onInnBoard(({ notices, more }) => {
        this.rows = notices;
        this.more = more;
        this.settle('ready');
        this.say(notices.length === 0 ? this.emptyText() : `${notices.length} ${notices.length === 1 ? 'notice' : 'notices'}`);
      }),
      this.gameClient.onServerError((message, code) => {
        if (code !== 'party_refused' && code !== 'rate_limited' && code !== 'view_only') return;
        const isOther = this.sending.size > 0 || this.isPosting;
        this.sending.clear();
        this.isPosting = false;
        if (this.status === 'loading' && !isOther) this.settle('failed', message);
        else this.render();
      }),
      this.gameClient.subscribe(state => this.onState(state)),
    ];
    this.ask();
  }

  close(): void {
    clearTimeout(this.timer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
    this.sending.clear();
    this.isPosting = false;
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }

  private onState(state: ServerStateMessage): void {
    if (!innHere(state, this.rooms)) {
      this.close();
      return;
    }
    this.sending.clear();
    this.isPosting = false;
    const { invited } = this;
    const isIn = state.social?.party?.members.some(m => m.username === invited);
    if (invited && (isIn || state.social?.partyOutgoingInvites?.some(i => i.targetUsername === invited))) {
      this.say(isIn ? `${invited} is in your party` : `Invited ${invited}`);
      this.invited = undefined;
    }
    const postedAt = state.innNotice?.postedAt;
    const isNew = postedAt !== this.postedAt;
    this.postedAt = postedAt;
    if (isNew && postedAt !== undefined && this.isWriting) {
      this.saveEveryone();
      this.write(false);
      this.ask();
    } else {
      this.render();
    }
  }

  private ask(): void {
    clearTimeout(this.timer);
    if (!this.gameClient.sendRequestInnBoard()) {
      this.settle('failed', OFFLINE_NOTICE);
      return;
    }
    this.status = 'loading';
    this.say('Loading notices…');
    this.timer = setTimeout(() => this.settle('failed', NO_ANSWER), ANSWER_TIMEOUT_MS);
    this.render();
  }

  private settle(status: 'ready' | 'failed', problem = ''): void {
    clearTimeout(this.timer);
    this.status = status;
    this.problem = problem;
    if (problem) this.say(problem);
    this.render();
  }

  private onClick(e: Event): void {
    const target = e.target as HTMLElement;
    if (target === this.overlay || target.closest('.player-options-close')) {
      this.close();
      return;
    }
    const name = target.closest<HTMLElement>('[data-player]');
    if (name) {
      this.onPlayer(name.dataset.player!, name);
      return;
    }
    const button = target.closest<HTMLElement>('[data-inn]');
    if (button?.getAttribute('aria-disabled') === 'true') return;
    const username = button?.dataset.username ?? '';
    switch (button?.dataset.inn) {
      case 'write': this.write(true); break;
      case 'cancel': this.write(false); break;
      case 'refresh': this.ask(); break;
      case 'remove': this.sent(this.gameClient.sendRemoveInnNotice()); break;
      case 'ask': void requestJoinWithConfirm(this.gameClient, username, this.gameClient.lastState); break;
      case 'invite':
        if (this.sent(this.gameClient.sendInviteParty(username))) {
          this.sending.add(username);
          this.invited = username;
        }
        this.render();
        break;
    }
  }

  private takesEveryone(): boolean {
    return !!this.gameClient.lastState?.social?.partyAutoAccept?.invites.everyone;
  }

  private saveEveryone(): void {
    const everyone = this.everyoneToSave;
    if (everyone === undefined || everyone === this.takesEveryone()) return;
    const rules = this.gameClient.lastState?.social?.partyAutoAccept ?? { invites: {}, requests: {} };
    this.sent(this.gameClient.sendSetPartyAutoAccept({ ...rules, invites: { ...rules.invites, everyone } }));
  }

  private write(on: boolean): void {
    this.isWriting = on;
    this.everyoneToSave = undefined;
    if (on) {
      for (const box of this.aimBoxes()) box.checked = !!this.gameClient.lastState?.innNotice?.aims.includes(box.value as InnAim);
      this.everyoneBox().checked = this.takesEveryone();
    }
    this.render();
    if (on) this.aimBoxes()[0].focus();
    else this.overlay?.querySelector<HTMLElement>('[data-inn="write"]')?.focus();
  }

  private post(): void {
    const aims = this.aimBoxes().filter(box => box.checked).map(box => box.value as InnAim);
    if (aims.length === 0 || this.isPosting) return;
    this.isPosting = this.sent(this.gameClient.sendPostInnNotice(aims));
    this.everyoneToSave = this.isAlone() ? this.everyoneBox().checked : undefined;
    this.syncForm();
  }

  private sent(isSent: boolean): boolean {
    if (!isSent) showMapToast(document.body, OFFLINE_NOTICE);
    return isSent;
  }

  private aimBoxes(): HTMLInputElement[] {
    return [...this.overlay?.querySelectorAll<HTMLInputElement>('[name="aim"]') ?? []];
  }

  private everyoneBox(): HTMLInputElement {
    return this.overlay!.querySelector<HTMLInputElement>('[name="everyone"]')!;
  }

  private isAlone(): boolean {
    return (this.gameClient.lastState?.social?.party?.members.length ?? 1) <= 1;
  }

  private say(text: string): void {
    const status = this.overlay?.querySelector('.inn-status');
    if (status && status.textContent !== text) status.textContent = text;
  }

  /** Repaints one part. When the focused control goes with it, focus moves to a control near by instead of leaving the window. */
  private paint(part: HTMLElement, html: string): void {
    const hadFocus = part.contains(document.activeElement);
    setHtml(part, html);
    if (!hadFocus || this.isWriting || part.contains(document.activeElement)) return;
    this.overlay?.querySelector<HTMLElement>(part.classList.contains('inn-own') ? '[data-inn="write"], [data-inn="refresh"]' : '[data-inn="refresh"]')?.focus({ preventScroll: true });
  }

  private render(): void {
    const { overlay } = this;
    if (!overlay) return;
    const own = overlay.querySelector<HTMLElement>('.inn-own')!;
    deferWhilePressed(own, () => this.paint(own, this.ownHtml()));
    const board = overlay.querySelector<HTMLElement>('.inn-board')!;
    deferWhilePressed(board, () => this.paint(board, this.boardHtml()));
    const refresh = overlay.querySelector<HTMLElement>('[data-inn="refresh"]')!;
    refresh.textContent = this.status === 'loading' ? 'Refreshing…' : 'Refresh';
    refresh.setAttribute('aria-disabled', String(this.status === 'loading'));
    this.syncForm();
  }

  private syncForm(): void {
    const form = this.overlay?.querySelector('form');
    if (!form) return;
    form.hidden = !this.isWriting;
    form.querySelector<HTMLElement>('.inn-everyone')!.hidden = !this.isAlone();
    const boxes = this.aimBoxes();
    const count = boxes.filter(box => box.checked).length;
    for (const box of boxes) box.disabled = !box.checked && count >= MAX_INN_AIMS;
    form.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = count === 0 || this.isPosting;
  }

  private ownHtml(): string {
    const state = this.gameClient.lastState;
    if (this.isWriting) return '';
    const canPost = !state || leadsParty(state);
    const text = ownNoticeText(state, Date.now());
    if (text) {
      return `<div class="inn-own-notice"><span class="inn-own-title">${text.title}</span><span class="inn-row-fact">${text.sub}</span></div>
        <div class="inn-form-actions"><button type="button" class="social-action-btn" data-inn="remove">Take down</button>${canPost ? '<button type="button" class="social-action-btn" data-inn="write">Change</button>' : ''}</div>`;
    }
    if (!canPost) return '<p class="inn-note">Only your party\'s owner or leaders can put up its notice.</p>';
    return `<p class="inn-note">Looking for a party, or for more players? A notice stays up for 3 days, and players at every inn see it.</p>
      <button type="button" class="social-action-btn add-friend inn-write" data-inn="write"${guestOff('inn')}>Put up a notice</button>`;
  }

  private emptyText(): string {
    const state = this.gameClient.lastState;
    const own = ownNoticeText(state, Date.now());
    if (own) return own.isHidden ? 'No other notices yet.' : 'No other notices yet. Others will find yours here, even while you are away.';
    return state && !leadsParty(state) ? 'No notices yet.' : 'No notices yet. Put one up and others will find you here, even while you are away.';
  }

  private boardHtml(): string {
    const state = this.gameClient.lastState;
    const now = Date.now();
    const rows = this.rows.filter(row => row.expiresAt > now);
    const failed = this.status === 'failed' ? `<p class="inn-note">${escapeHtml(this.problem)}</p>` : '';
    if (rows.length === 0) {
      if (failed) return failed;
      return `<div class="ui-empty">${this.status === 'loading' ? 'Loading…' : this.emptyText()}</div>`;
    }
    const problem = rows.some(row => !row.party) ? inviteProblem(state) : null;
    return `${failed}${problem ? `<p class="inn-note" id="inn-invite-note">${escapeHtml(problem)}</p>` : ''}
      <ul class="inn-rows">${rows.map(row => innRowHtml(row, state, this.sending, now)).join('')}</ul>
      ${this.more > 0 ? `<p class="inn-note">${this.more} more ${this.more === 1 ? 'notice doesn\'t' : 'notices don\'t'} fit on the board.</p>` : ''}`;
  }
}
