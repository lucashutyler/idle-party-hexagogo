import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { MAX_PARTY_SIZE, PARTY_INVITES_PER_MEMBER, cappedInvites, classIconHtml, isBlockedUser } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { WANTS_PARTY_TEXT, taggedNameHtml, guildTagOf, wantsPartyOf } from './guildTag';
import { lookBadgeHtml, rosterLookOf } from './look';
import { escapeHtml } from './ItemIcon';
import { hidePartySuggestions, partySuggestionsShown } from './partySuggestions';
import { deferWhilePressed, setHtml } from './render';

/** How long the party stays put before the banner offers anything, so walking through rooms never flashes it. */
export const SUGGESTION_SETTLE_MS = 3000;
const MAX_ROWS = 2;

export interface PartySuggestionPlayer {
  username: string;
  className?: string;
  invited: boolean;
}

/** Players in the room who are online and in no party, for a player who is alone too. Those who want a party come first. */
export function partySuggestionPlayers(state: ServerStateMessage): PartySuggestionPlayer[] {
  const { social, party: position, username: self } = state;
  const party = social?.party;
  if (!social || !party || !position || state.dungeon || (position.path?.length ?? 0) > 0) return [];
  if (party.members.length !== 1 || (party.henchmen?.length ?? 0) + 1 >= MAX_PARTY_SIZE) return [];
  if (social.pendingInvites?.some(i => i.accepted)) return [];

  const online = new Set(social.onlinePlayers ?? []);
  const others = state.otherPlayers ?? [];
  const sizes = new Map<string, number>();
  for (const { partyId } of others) if (partyId) sizes.set(partyId, (sizes.get(partyId) ?? 0) + 1);
  const invited = new Set((social.partyOutgoingInvites ?? []).map(i => i.targetUsername));
  return others
    .filter(p => p.username !== self && p.col === position.col && p.row === position.row
      && (!p.mapId || p.mapId === state.currentMapId)
      && !p.inDungeon && !!p.partyId && p.partyId !== party.id && sizes.get(p.partyId) === 1
      && online.has(p.username) && !isBlockedUser(p.username, social.blockedUsers ?? {}))
    .map(p => ({ username: p.username, className: p.className, invited: invited.has(p.username) }))
    .sort((a, b) => Number(b.invited) - Number(a.invited)
      || Number(wantsPartyOf(social, b.username)) - Number(wantsPartyOf(social, a.username))
      || a.username.localeCompare(b.username));
}

/** "Form a party?" over the map. See docs/architecture/client.md → Party suggestion. */
export class PartySuggestion {
  readonly root: HTMLElement;
  private room = '';
  private settledAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private gameClient: GameClient, private openPeople: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'party-suggestion';
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.gameClient.subscribe(() => this.update(), { replay: true });
  }

  private update(): void {
    deferWhilePressed(this.root, () => {
      const state = this.gameClient.lastState;
      if (state) this.render(state);
    });
  }

  private render(state: ServerStateMessage): void {
    const players = partySuggestionsShown() ? partySuggestionPlayers(state) : [];
    if (players.length === 0 || !this.isSettled(state)) {
      setHtml(this.root, '');
      return;
    }
    const social = state.social!;
    const inviteOut = cappedInvites(social.partyOutgoingInvites ?? []).length >= PARTY_INVITES_PER_MEMBER;
    const rows = players.slice(0, MAX_ROWS).map(({ username, className, invited }) => {
      const name = escapeHtml(username);
      const wants = wantsPartyOf(social, username) ? ` <span class="wants-party-tag">${WANTS_PARTY_TEXT}</span>` : '';
      return `
        <div class="party-suggestion-row">
          <span class="party-suggestion-icon">${classIconHtml(className)}</span>
          <span class="party-suggestion-name">${taggedNameHtml(username, guildTagOf(social, username))}${lookBadgeHtml(rosterLookOf(social, username))}${wants}</span>
          <button type="button" class="party-suggestion-btn" data-invite="${name}" aria-label="${invited ? `${name} is invited` : `Invite ${name}`}"${inviteOut ? ' disabled' : ''}>${invited ? 'Invited' : 'Invite'}</button>
        </div>`;
    }).join('');
    const more = players.length - MAX_ROWS;
    setHtml(this.root, `
      <div class="party-invite-card party-suggestion-card" role="group" aria-label="Form a party?">
        <div class="party-suggestion-head">
          <span class="party-invite-title"><strong>Form a party?</strong></span>
          <button type="button" class="party-suggestion-close" aria-label="Hide party suggestions for a day">×</button>
        </div>
        <span class="party-invite-where">${players.length === 1 ? 'Someone here isn\'t in a party.' : `${players.length} players here aren't in a party.`}</span>
        ${rows}
        ${more > 0 ? `<button type="button" class="party-suggestion-btn party-suggestion-more">${more} more here</button>` : ''}
      </div>`);
  }

  /** Comes back by itself once the wait is over: a quiet room may push nothing for a while. */
  private isSettled(state: ServerStateMessage): boolean {
    const now = Date.now();
    const room = `${state.currentMapId}:${state.party.col}:${state.party.row}`;
    if (room !== this.room) {
      this.room = room;
      this.settledAt = now + SUGGESTION_SETTLE_MS;
    }
    if (now >= this.settledAt) return true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.update(), this.settledAt - now);
    return false;
  }

  private onClick(e: Event): void {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!btn) return;
    const username = btn.dataset.invite;
    if (username) {
      this.gameClient.sendInviteParty(username);
      return;
    }
    if (btn.matches('.party-suggestion-more')) {
      this.openPeople();
      return;
    }
    hidePartySuggestions();
    setHtml(this.root, '');
  }
}
