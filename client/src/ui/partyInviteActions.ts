import { MAX_PARTY_SIZE, PARTY_INVITES_PER_MEMBER, cappedInvites } from '@idle-party-rpg/shared';
import type { ClientSocialState, GamePartyInfo, PartyInvite, PartyJoinRequest, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { isEmptyPot, potText } from '../combat/RoguelikeRun';
import { confirmDialog } from './ConfirmDialog';
import type { ConfirmDialogOptions } from './ConfirmDialog';

export const PARTY_RUN_ENDS_WARNING = 'Your party\'s dungeon run will end for everyone in it.';
export const OWN_RUN_ENDS_WARNING = 'Your dungeon run will end.';
const HIRES_LEAVE = 'Your hired fighters will leave.';

/** "In <room>, <zone>", "In your room", "On another map", or null when the invite doesn't say. */
export function inviteWhereText(invite: Pick<PartyInvite, 'sameMap' | 'sameRoom' | 'roomName' | 'zoneName'>): string | null {
  if (invite.sameMap === false) return 'On another map';
  if (invite.sameRoom) return 'In your room';
  const place = [invite.roomName, invite.zoneName].filter(Boolean).join(', ');
  return place ? `In ${place}` : null;
}

/** Hired fighters take a place too. */
export function partySeatsUsed(party: Pick<GamePartyInfo, 'members' | 'henchmen'>): number {
  return party.members.length + (party.henchmen?.length ?? 0);
}

/** Why the player's party can't send anyone an invite now, or null. */
export function partyInviteProblem(social: Pick<ClientSocialState, 'party' | 'partyOutgoingInvites'>): string | null {
  const party = social.party;
  if (!party) return 'You have no party';
  const seats = partySeatsUsed(party);
  if (seats >= MAX_PARTY_SIZE) return `Your party is full (${seats}/${MAX_PARTY_SIZE}). Henchmen take a seat too`;
  const cap = party.members.length * PARTY_INVITES_PER_MEMBER;
  if (cappedInvites(social.partyOutgoingInvites ?? []).length < cap) return null;
  return cap === 1
    ? 'Your party can have one invite out at a time. Take it back or wait for an answer'
    : `Your party can have ${cap} invites out at a time, one per member`;
}

/** What a party change costs while the party is in a dungeon: the run, and the pots of a roguelike one. Null outside. */
export function runEndsWarning(state: ServerStateMessage | null): string | null {
  if (!state?.dungeon) return null;
  const pot = state.dungeon.roguelike?.pot;
  if ((state.social?.party?.members.length ?? 0) > 1) {
    return pot ? `${PARTY_RUN_ENDS_WARNING} Everyone in it loses their pot. Yours holds ${potText(pot)}.` : PARTY_RUN_ENDS_WARNING;
  }
  return pot && !isEmptyPot(pot) ? `${OWN_RUN_ENDS_WARNING} You lose your pot: ${potText(pot)}.` : OWN_RUN_ENDS_WARNING;
}

/** What to ask before removing a member from the party. */
export function kickConfirmOptions(username: string, state: ServerStateMessage | null): ConfirmDialogOptions {
  const warning = runEndsWarning(state);
  const body = 'They will be removed from this party and carry on alone.';
  return {
    title: `Kick ${username}?`,
    body: warning ? `${body} ${warning}` : body,
    confirmLabel: 'Kick',
    danger: true,
  };
}

/** What leaving for another party costs: the old party, hires, a dungeon run. Empty when nothing. */
function departureLines(state: ServerStateMessage | null): string[] {
  const party = state?.social?.party;
  const self = state?.username ?? '';
  const others = (party?.members ?? []).filter(m => m.username !== self);
  const hasHires = others.length === 0 && (party?.henchmen?.length ?? 0) > 0;
  const owner = party?.members.find(m => m.role === 'owner')?.username;
  const runEnds = runEndsWarning(state);
  const lines: string[] = [];
  if (others.length > 0) lines.push(owner && owner !== self ? `You will leave ${owner}'s party.` : 'You will leave your party, and another member becomes its owner.');
  else if (hasHires || runEnds) lines.push('You will leave your current party.');
  if (hasHires) lines.push(HIRES_LEAVE);
  if (runEnds) lines.push(runEnds);
  return lines;
}

/**
 * What to ask before answering `partyId`'s invite, or null when joining costs nothing. Anywhere but the
 * party's own room, answering means travelling there, so that always asks.
 */
export function joinConfirmOptions(partyId: string, state: ServerStateMessage | null): ConfirmDialogOptions | null {
  const invite = state?.social?.pendingInvites?.find(i => i.partyId === partyId);
  const inviter = invite?.inviterUsername;
  const costs = departureLines(state);
  const travel = !invite?.sameRoom;
  if (!travel && costs.length === 0) return null;
  if (!travel) {
    return {
      title: inviter ? `Join ${inviter}'s party?` : 'Join this party?',
      body: costs.join(' '),
      confirmLabel: 'Join Party',
      danger: true,
    };
  }
  const where = invite ? inviteWhereText(invite) : null;
  const place = where === 'On another map' ? 'on another map' : where ? where.replace(/^In /, 'in ') : 'somewhere else';
  return {
    title: inviter ? `Travel to ${inviter}'s party?` : 'Travel to this party?',
    body: [
      `${inviter ? `${inviter}'s party` : 'The party'} is ${place}. Your party sets off now, and you join them when you reach their room. A new order of your own calls the trip off.`,
      ...costs,
    ].join(' '),
    confirmLabel: 'Set off',
    danger: costs.length > 0,
  };
}

/** Accept an invite, asking first when it means travelling or costs something. Resolves whether the accept was sent. */
export async function acceptInviteWithConfirm(gameClient: GameClient, partyId: string, state: ServerStateMessage | null): Promise<boolean> {
  if (state?.social?.pendingInvites?.find(i => i.partyId === partyId)?.tripBlocked) return false;
  const confirm = joinConfirmOptions(partyId, state);
  if (confirm && !await confirmDialog(confirm)) return false;
  gameClient.sendAcceptPartyInvite(partyId);
  return true;
}

/** Ask to join `username`'s party, saying what happens after a yes. Resolves whether the request was sent. */
export async function requestJoinWithConfirm(gameClient: GameClient, username: string, state: ServerStateMessage | null): Promise<boolean> {
  const previous: PartyJoinRequest | null | undefined = state?.social?.outgoingJoinRequest;
  const lines = [
    `Their owner or a leader decides. On a yes you set off to their room${departureLines(state).length > 0 ? ' once you answer their invite' : ''}.`,
    previous ? `This replaces your request to join ${previous.targetUsername}'s party.` : null,
  ].filter(Boolean);
  if (!await confirmDialog({ title: `Ask to join ${username}'s party?`, body: lines.join(' '), confirmLabel: 'Ask to Join' })) return false;
  gameClient.sendRequestPartyJoin(username);
  return true;
}
