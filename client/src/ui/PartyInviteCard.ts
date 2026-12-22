import type { PartyInvite, PartyJoinRequest, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { groupInvite } from './dungeonFinderText';
import { escapeHtml } from './ItemIcon';
import { PartyPrompts } from './PartyPrompts';
import { PartySuggestion } from './PartySuggestion';
import { acceptInviteWithConfirm, inviteWhereText } from './partyInviteActions';
import { deferWhilePressed, setHtml } from './render';
import { onCutsceneChange } from './stageGate';

const MAX_CARDS = 2;
const CARD_GAP_PX = 16;

type PartyCard =
  | { kind: 'trip'; key: string; at: number; invite: PartyInvite }
  | { kind: 'invite'; key: string; at: number; invite: PartyInvite }
  | { kind: 'request'; key: string; at: number; request: PartyJoinRequest };

/** Everything waiting on the player, newest first; the trip under way always leads. A dungeon group has its own line instead. */
export function partyCards(state: ServerStateMessage): PartyCard[] {
  const social = state.social;
  const toGroup = groupInvite(state);
  const invites = (social?.pendingInvites ?? []).filter(i => i !== toGroup);
  const trip = invites.find(i => i.accepted);
  const cards: PartyCard[] = [
    ...invites.filter(i => !i.accepted).map((invite): PartyCard => ({ kind: 'invite', key: `invite:${invite.partyId}`, at: invite.timestamp, invite })),
    ...(social?.joinRequests ?? []).map((request): PartyCard => ({ kind: 'request', key: `request:${request.requesterUsername}`, at: request.timestamp, request })),
  ].sort((a, b) => b.at - a.at);
  return trip ? [{ kind: 'trip', key: `trip:${trip.partyId}`, at: trip.timestamp, invite: trip }, ...cards] : cards;
}

/**
 * Party invites, requests to join and the trip under way as cards over every screen, with the party prompts under them.
 * See docs/architecture/client.md → Party invite cards.
 */
export class PartyInviteCard {
  readonly root: HTMLElement;
  private invitesEl: HTMLElement;
  /** Card keys the player put off with Later, for this page only. */
  private later = new Set<string>();
  private onScreen = new Set<string>();
  private shown: PartyCard[] = [];

  constructor(private gameClient: GameClient, private openParty: () => void, openPeopleHere: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'party-invite-overlay';
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Party notices');
    this.invitesEl = document.createElement('div');
    this.invitesEl.className = 'party-invite-list';
    this.invitesEl.setAttribute('aria-live', 'polite');
    this.invitesEl.setAttribute('aria-relevant', 'additions');
    onCutsceneChange(showing => this.invitesEl.setAttribute('aria-live', showing ? 'off' : 'polite'));
    this.root.append(this.invitesEl, new PartyPrompts(gameClient).root, new PartySuggestion(gameClient, openPeopleHere).root);
    this.invitesEl.addEventListener('click', (e) => this.onClick(e));
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.leaveRoom()).observe(this.root);
    this.gameClient.subscribe((state) => {
      deferWhilePressed(this.invitesEl, () => this.render(state));
    }, { replay: true });
  }

  /** The screens under the cards scroll this much further. */
  private leaveRoom(): void {
    const height = this.root.offsetHeight;
    document.documentElement.style.setProperty('--party-notices-height', height ? `${height + CARD_GAP_PX}px` : '0px');
  }

  private render(state: ServerStateMessage): void {
    if (!state.social) return;
    const all = partyCards(state);
    const live = new Set(all.map(c => c.key));
    for (const key of this.later) {
      if (!live.has(key)) this.later.delete(key);
    }
    const waiting = all.filter(c => !this.later.has(c.key));
    const cards = waiting.slice(0, MAX_CARDS);
    const more = waiting.length - MAX_CARDS;
    const rebuilt = setHtml(this.invitesEl, cards.map(card => this.cardHtml(card)).join('')
      + (more > 0 ? `<button type="button" class="party-invite-more">+${more} more</button>` : ''));
    this.invitesEl.querySelectorAll<HTMLElement>('.party-invite-card').forEach((el, i) => {
      const card = cards[i];
      const where = el.querySelector('.party-invite-where');
      if (where && card.kind !== 'request') where.textContent = inviteWhereText(card.invite);
      if (rebuilt && !this.onScreen.has(card.key)) el.classList.add('party-invite-card-enter');
    });
    this.onScreen = new Set(cards.map(c => c.key));
    this.shown = cards;
  }

  /** The location line is filled in after, so a party on the move updates its card in place. */
  private cardHtml(card: PartyCard): string {
    const key = escapeHtml(card.key);
    const later = `<button type="button" class="party-invite-later" data-card="${key}">Later</button>`;
    if (card.kind === 'request') {
      const { request } = card;
      const name = escapeHtml(request.requesterUsername);
      const place = inviteWhereText(request);
      const blocked = request.pickUpBlocked;
      const pickUp = request.canPickUp
        ? `<button type="button" class="party-invite-btn party-invite-pickup" data-card="${key}" title="Say yes and take your party to them"${blocked ? ' disabled' : ''}>Pick up</button>`
        : '';
      return `
        <div class="party-invite-card party-request-card" role="group" aria-label="${name} asked to join your party" data-card="${key}">
          <div class="party-invite-body">
            <span class="party-invite-title"><strong>${name}</strong> asked to join your party</span>
            ${place ? `<span class="party-invite-where">${escapeHtml(place)}</span>` : ''}
            ${blocked ? `<span class="party-invite-blocked"><span aria-hidden="true">🔒</span> ${escapeHtml(blocked)}</span>` : ''}
          </div>
          <div class="party-invite-actions">
            <button type="button" class="party-invite-btn party-invite-join" data-card="${key}" title="Say yes: they travel to you">Accept</button>
            ${pickUp}
            <button type="button" class="party-invite-btn party-invite-decline" data-card="${key}">Decline</button>
            ${later}
          </div>
        </div>
      `;
    }
    const inviter = escapeHtml(card.invite.inviterUsername);
    const where = inviteWhereText(card.invite) ? '<span class="party-invite-where"></span>' : '';
    if (card.kind === 'trip') {
      return `
        <div class="party-invite-card party-trip-card" role="group" aria-label="On your way to ${inviter}'s party" data-card="${key}">
          <div class="party-invite-body">
            <span class="party-invite-title"><span class="party-trip-icon" aria-hidden="true">🧭</span> On your way to <strong>${inviter}</strong>'s party</span>
            ${where}
          </div>
          <div class="party-invite-actions">
            <button type="button" class="party-invite-btn party-invite-decline party-trip-stop" data-card="${key}">Stop</button>
            ${later}
          </div>
        </div>
      `;
    }
    const title = card.invite.requested
      ? `<strong>${inviter}</strong> said yes: join their party`
      : `<strong>${inviter}</strong> invited you to their party`;
    const blocked = card.invite.tripBlocked;
    return `
      <div class="party-invite-card" role="group" aria-label="Party invite from ${inviter}" data-card="${key}">
        <div class="party-invite-body">
          <span class="party-invite-title">${title}</span>
          ${where}
          ${card.invite.comingForYou ? '<span class="party-invite-note">They\'re coming to pick you up.</span>' : ''}
          ${blocked ? `<span class="party-invite-blocked"><span aria-hidden="true">🔒</span> ${escapeHtml(blocked)}</span>` : ''}
        </div>
        <div class="party-invite-actions">
          <button type="button" class="party-invite-btn party-invite-join" data-card="${key}"${blocked ? ' disabled' : ''}>${card.invite.sameRoom ? 'Join' : 'Travel'}</button>
          <button type="button" class="party-invite-btn party-invite-decline" data-card="${key}">Decline</button>
          ${later}
        </div>
      </div>
    `;
  }

  private onClick(e: Event): void {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.matches('.party-invite-more')) {
      this.openParty();
      return;
    }
    const card = this.shown.find(c => c.key === btn.dataset.card);
    if (!card) return;
    if (btn.matches('.party-invite-later')) {
      this.later.add(card.key);
      const state = this.gameClient.lastState;
      if (state) this.render(state);
      return;
    }
    if (btn.matches('.party-invite-pickup') && card.kind === 'request') {
      this.gameClient.sendAnswerPartyJoinRequest(card.request.requesterUsername, true, true);
      return;
    }
    const accept = btn.matches('.party-invite-join');
    if (!accept && !btn.matches('.party-invite-decline')) return;
    if (card.kind === 'request') {
      this.gameClient.sendAnswerPartyJoinRequest(card.request.requesterUsername, accept);
    } else if (card.kind === 'trip') {
      this.gameClient.sendStopPartyTrip();
    } else if (accept) {
      void acceptInviteWithConfirm(this.gameClient, card.invite.partyId, this.gameClient.lastState);
    } else {
      this.gameClient.sendDeclinePartyInvite(card.invite.partyId);
    }
  }
}
