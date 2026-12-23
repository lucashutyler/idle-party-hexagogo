import type { GamePartyInfo, HiredHenchman, PartyGridPosition, PartyInvite, PartyJoinRequest, PartyRole } from '@idle-party-rpg/shared';
import { MAX_PARTY_SIZE, MAX_HENCHMEN_PER_PARTY, PARTY_INVITE_TTL_MS, PARTY_INVITES_PER_MEMBER, PARTY_JOIN_REQUEST_TTL_MS, cappedInvites, partyInviteExpiresAt } from '@idle-party-rpg/shared';
import { renameFields, renameMapKey } from '../UsernameKeyed.js';

export const INVITE_NO_LONGER_VALID = 'That invite is no longer valid';
export const INVITE_NOT_FOUND = 'Invite not found or expired';
export const JOIN_REQUEST_NOT_FOUND = 'That request is no longer open.';

export function inviteCapRefusal(cap: number): string {
  return cap === 1
    ? 'Your party can have one invite out at a time, one per member. Revoke it or wait for an answer.'
    : `Your party can have ${cap} invites out at a time, one per member. Revoke one or wait for an answer.`;
}

/** Why `inviter` may not invite `target` from wherever they are, or true. */
export type InvitePolicy = (inviter: string, target: string) => true | string;
/** Why `username` may not join `partyId` from where they stand, or true. */
export type JoinPolicy = (username: string, partyId: string) => true | string;

let partyIdCounter = 0;

function generatePartyId(): string {
  return `party_${Date.now()}_${++partyIdCounter}`;
}

/** Check if a role can kick members. Owners and leaders can kick. */
function canKick(role: PartyRole): boolean {
  return role === 'owner' || role === 'leader';
}

/** Check if a role can move the party. Owners and leaders can move. */
export function canMove(role: PartyRole): boolean {
  return role === 'owner' || role === 'leader';
}

/** Check if a role can invite. Owners and leaders can invite. */
function canInvite(role: PartyRole): boolean {
  return role === 'owner' || role === 'leader';
}

let henchmanInstanceCounter = 0;

function generateHenchmanInstanceId(): string {
  return `h${Date.now()}_${++henchmanInstanceCounter}`;
}

// Members and henchmen share the nine squares — a slot check must span both rosters.
function occupiedPositions(party: GamePartyInfo, ignore?: string): Set<PartyGridPosition> {
  const taken = new Set<PartyGridPosition>();
  for (const m of party.members) {
    if (m.username === ignore) continue;
    taken.add(m.gridPosition);
  }
  for (const h of party.henchmen ?? []) {
    if (h.instanceId === ignore) continue;
    taken.add(h.gridPosition);
  }
  return taken;
}

function isGridPosition(position: number): position is PartyGridPosition {
  return Number.isInteger(position) && position >= 0 && position <= 8;
}

function firstFreePosition(party: GamePartyInfo): PartyGridPosition | null {
  const taken = occupiedPositions(party);
  for (let i = 0; i < 9; i++) {
    if (!taken.has(i as PartyGridPosition)) return i as PartyGridPosition;
  }
  return null;
}

function partyBodyCount(party: GamePartyInfo): number {
  return party.members.length + (party.henchmen?.length ?? 0);
}

function inviteCap(party: GamePartyInfo): number {
  return party.members.length * PARTY_INVITES_PER_MEMBER;
}

/**
 * PartySystem manages game parties (groups of players): solo parties, owner > leader > member roles,
 * the 3x3 formation and pending invites. See docs/architecture/social.md → Party.
 */
export class PartySystem {
  private parties = new Map<string, GamePartyInfo>();

  /** Pending invites keyed by target username → list of invites. Expired ones linger until `pruneExpired`. */
  private pendingInvites = new Map<string, PartyInvite[]>();

  /** Open requests to join, keyed by requester: a player has at most one. */
  private joinRequests = new Map<string, PartyJoinRequest>();

  rename(oldUsername: string, newUsername: string): void {
    for (const { members } of this.parties.values()) {
      for (const member of members) renameFields(member, ['username'], oldUsername, newUsername);
    }
    for (const invite of [...this.pendingInvites.values()].flat()) renameFields(invite, ['inviterUsername', 'targetUsername'], oldUsername, newUsername);
    for (const request of this.joinRequests.values()) renameFields(request, ['requesterUsername', 'targetUsername'], oldUsername, newUsername);
    renameMapKey(this.pendingInvites, oldUsername, newUsername);
    renameMapKey(this.joinRequests, oldUsername, newUsername);
  }

  /** Create a party with the given player as owner. Returns party or error string. */
  createParty(
    username: string,
    getPlayerPartyId: (u: string) => string | null,
    setPlayerPartyId: (u: string, id: string | null) => void,
  ): GamePartyInfo | string {
    if (getPlayerPartyId(username)) {
      return 'You are already in a party';
    }

    const id = generatePartyId();
    const party: GamePartyInfo = {
      id,
      members: [{
        username,
        role: 'owner',
        gridPosition: 4 as PartyGridPosition, // Center of 3x3 grid
      }],
    };

    this.parties.set(id, party);
    setPlayerPartyId(username, id);
    return party;
  }

  /** Send an invite to a player. Creates a pending invite. Returns true or error string. */
  inviteToParty(
    inviterUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
    mayInvite: InvitePolicy,
    now: number = Date.now(),
    requested = false,
    byLink = false,
    finder = false,
  ): true | string {
    const partyId = getPlayerPartyId(inviterUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const inviter = party.members.find(m => m.username === inviterUsername);
    if (!inviter || !canInvite(inviter.role)) {
      return 'Only owners and leaders can invite';
    }

    if (party.members.some(m => m.username === targetUsername)) {
      return 'That player is already in your party';
    }

    const allowed = mayInvite(inviterUsername, targetUsername);
    if (allowed !== true) return allowed;

    if (partyBodyCount(party) >= MAX_PARTY_SIZE) {
      return `Party is full (max ${MAX_PARTY_SIZE})`;
    }

    const existing = this.getPendingInvites(targetUsername, now);
    const open = existing.find(inv => inv.partyId === partyId);
    if (open && finder) open.finder = true;
    if (open) return finder ? true : 'Already invited';

    const cap = inviteCap(party);
    if (!byLink && !finder && cappedInvites(this.getPartyInvites(partyId, now)).length >= cap) return inviteCapRefusal(cap);

    existing.push({
      partyId,
      inviterUsername,
      targetUsername,
      timestamp: now,
      expiresAt: now + PARTY_INVITE_TTL_MS,
      ...(requested ? { requested: true } : {}),
      ...(byLink ? { byLink: true } : {}),
      ...(finder ? { finder: true } : {}),
    });
    this.pendingInvites.set(targetUsername, existing);
    return true;
  }

  /** Accept a pending invite. Leaves current party and joins the invited one. A refusal leaves both untouched. */
  acceptInvite(
    username: string,
    partyId: string,
    getPlayerPartyId: (u: string) => string | null,
    setPlayerPartyId: (u: string, id: string | null) => void,
    mayJoin: JoinPolicy,
    now: number = Date.now(),
  ): { joined: GamePartyInfo; leftPartyId: string | null } | string {
    const invite = (this.pendingInvites.get(username) ?? [])
      .find(inv => inv.partyId === partyId && partyInviteExpiresAt(inv) > now);
    if (!invite) return INVITE_NOT_FOUND;

    const party = this.parties.get(partyId);
    if (!party) {
      this.removeInvite(username, partyId);
      return 'Party no longer exists';
    }

    if (!this.inviterStillInvites(invite)) {
      this.removeInvite(username, partyId);
      return INVITE_NO_LONGER_VALID;
    }

    if (partyBodyCount(party) >= MAX_PARTY_SIZE) return 'Party is full';

    const allowed = mayJoin(username, partyId);
    if (allowed !== true) return allowed;

    // Leave current party
    const oldPartyId = getPlayerPartyId(username);
    if (oldPartyId) {
      this.leaveParty(username, getPlayerPartyId, setPlayerPartyId);
    }

    const pos = firstFreePosition(party) ?? 0;

    party.members.push({
      username,
      role: 'member',
      gridPosition: pos,
    });
    setPlayerPartyId(username, partyId);

    this.pendingInvites.delete(username);
    if (this.joinRequests.get(username)?.partyId === partyId) this.joinRequests.delete(username);

    return { joined: party, leftPartyId: oldPartyId };
  }

  /**
   * Mark the live invite from `partyId` as the one `username` is travelling to answer, or put it back to pending.
   * Only one invite per player is accepted at a time, and accepting restarts its clock. Returns false when there is no such invite.
   */
  setInviteAccepted(username: string, partyId: string, accepted: boolean, now: number = Date.now()): boolean {
    const invites = this.pendingInvites.get(username) ?? [];
    const invite = invites.find(inv => inv.partyId === partyId && this.isLive(inv, now));
    if (!invite) return false;
    for (const other of invites) {
      if (other !== invite) delete other.accepted;
    }
    if (accepted) {
      invite.accepted = true;
      invite.expiresAt = now + PARTY_INVITE_TTL_MS;
    } else {
      delete invite.accepted;
    }
    return true;
  }

  /** The invite `username` is travelling to answer, while it is still live. */
  getAcceptedInvite(username: string, now: number = Date.now()): PartyInvite | undefined {
    return this.getPendingInvites(username, now).find(inv => inv.accepted);
  }

  /** Mark an existing invite as answering the target's own request. */
  markInviteRequested(username: string, partyId: string, now: number = Date.now()): PartyInvite | undefined {
    const invite = this.getPendingInvites(username, now).find(inv => inv.partyId === partyId);
    if (invite) invite.requested = true;
    return invite;
  }

  /** Every live invite out from a party, whoever sent it. */
  getPartyInvites(partyId: string, now: number = Date.now()): PartyInvite[] {
    const result: PartyInvite[] = [];
    for (const invites of this.pendingInvites.values()) {
      for (const inv of invites) {
        if (inv.partyId === partyId && this.isLive(inv, now)) result.push(inv);
      }
    }
    return result.sort((a, b) => a.timestamp - b.timestamp);
  }

  /** An owner or leader takes back their party's invite to `targetUsername`. Returns the invite or why not. */
  revokeInvite(
    revokerUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
    now: number = Date.now(),
  ): PartyInvite | string {
    const partyId = getPlayerPartyId(revokerUsername);
    const party = partyId ? this.parties.get(partyId) : undefined;
    if (!partyId || !party) return 'You are not in a party';
    const revoker = party.members.find(m => m.username === revokerUsername);
    if (!revoker || !canInvite(revoker.role)) return 'Only owners and leaders can take back an invite';
    const invite = this.getPendingInvites(targetUsername, now).find(inv => inv.partyId === partyId);
    if (!invite) return 'That invite has already ended.';
    this.removeInvite(targetUsername, partyId);
    return invite;
  }

  /** Ask `targetUsername`'s party for an invite, replacing any request `requesterUsername` had open. Returns the request or why not. */
  requestToJoin(
    requesterUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
    now: number = Date.now(),
  ): { request: PartyJoinRequest; replaced?: PartyJoinRequest } | string {
    const partyId = getPlayerPartyId(targetUsername);
    const party = partyId ? this.parties.get(partyId) : undefined;
    if (!partyId || !party) return 'That player has no party to join.';
    if (party.members.some(m => m.username === requesterUsername)) return 'You are already in that party.';
    if (this.getPendingInvites(requesterUsername, now).some(inv => inv.partyId === partyId)) {
      return 'They already invited you. Answer their invite instead.';
    }
    if (partyBodyCount(party) >= MAX_PARTY_SIZE) return 'Their party is full.';

    const previous = this.getJoinRequestBy(requesterUsername, now);
    if (previous?.partyId === partyId) return 'You already asked to join that party.';
    const request: PartyJoinRequest = {
      partyId,
      requesterUsername,
      targetUsername,
      timestamp: now,
      expiresAt: now + PARTY_JOIN_REQUEST_TTL_MS,
    };
    this.joinRequests.set(requesterUsername, request);
    return previous ? { request, replaced: previous } : { request };
  }

  /** The open request a player has made, while its party still exists and they are not in it. */
  getJoinRequestBy(requesterUsername: string, now: number = Date.now()): PartyJoinRequest | undefined {
    const request = this.joinRequests.get(requesterUsername);
    return request && this.isLiveRequest(request, now) ? request : undefined;
  }

  /** Open requests to join a party, oldest first. */
  getJoinRequests(partyId: string, now: number = Date.now()): PartyJoinRequest[] {
    return [...this.joinRequests.values()]
      .filter(r => r.partyId === partyId && this.isLiveRequest(r, now))
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  /** Close a player's request. Returns it, or undefined when there was none open. */
  removeJoinRequest(requesterUsername: string, now: number = Date.now()): PartyJoinRequest | undefined {
    const request = this.getJoinRequestBy(requesterUsername, now);
    this.joinRequests.delete(requesterUsername);
    return request;
  }

  /** Whether `username` may answer requests to join `partyId`. */
  canAnswerRequests(username: string, partyId: string): boolean {
    const member = this.parties.get(partyId)?.members.find(m => m.username === username);
    return !!member && canInvite(member.role);
  }

  /** Put back a saved request (server restart) onto `partyId`, the party its target is in now. */
  restoreJoinRequest(request: PartyJoinRequest, now: number = Date.now()): boolean {
    if (request.expiresAt <= now || !this.isLiveRequest(request, now)) return false;
    this.joinRequests.set(request.requesterUsername, { ...request });
    return true;
  }

  private isLiveRequest(request: PartyJoinRequest, now: number): boolean {
    const party = this.parties.get(request.partyId);
    return request.expiresAt > now && !!party && !party.members.some(m => m.username === request.requesterUsername);
  }

  /** Decline a pending invite. */
  declineInvite(username: string, partyId: string): true | string {
    const invites = this.pendingInvites.get(username) ?? [];
    const idx = invites.findIndex(inv => inv.partyId === partyId);
    if (idx === -1) return 'That invite has already ended.';

    invites.splice(idx, 1);
    if (invites.length === 0) {
      this.pendingInvites.delete(username);
    }
    return true;
  }

  /** Invites a player has received that can still be accepted. */
  getPendingInvites(username: string, now: number = Date.now()): PartyInvite[] {
    return (this.pendingInvites.get(username) ?? []).filter(inv => this.isLive(inv, now));
  }

  /** Get usernames this player has pending outgoing invites for. */
  getOutgoingInvites(inviterUsername: string, now: number = Date.now()): string[] {
    const result: string[] = [];
    for (const [targetUsername, invites] of this.pendingInvites) {
      if (invites.some(inv => inv.inviterUsername === inviterUsername && this.isLive(inv, now))) {
        result.push(targetUsername);
      }
    }
    return result;
  }

  /** Drop expired invites and requests. Returns the usernames whose lists changed. */
  pruneExpired(now: number = Date.now()): Set<string> {
    const affected = new Set<string>();
    for (const [requester, request] of Array.from(this.joinRequests.entries())) {
      if (this.isLiveRequest(request, now)) continue;
      this.joinRequests.delete(requester);
      affected.add(requester);
      for (const m of this.parties.get(request.partyId)?.members ?? []) affected.add(m.username);
    }
    for (const [targetUsername, invites] of Array.from(this.pendingInvites.entries())) {
      const kept = invites.filter(inv => partyInviteExpiresAt(inv) > now);
      if (kept.length === invites.length) continue;
      for (const inv of invites) {
        if (kept.includes(inv)) continue;
        affected.add(inv.inviterUsername);
        affected.add(inv.targetUsername);
      }
      if (kept.length === 0) this.pendingInvites.delete(targetUsername);
      else this.pendingInvites.set(targetUsername, kept);
    }
    return affected;
  }

  /** Put back a saved invite (server restart). Returns false, adding nothing, when it could not be sent today. */
  restoreInvite(invite: PartyInvite, now: number = Date.now()): boolean {
    if (partyInviteExpiresAt(invite) <= now) return false;
    const party = this.parties.get(invite.partyId);
    if (!party || !this.inviterStillInvites(invite)) return false;
    if (party.members.some(m => m.username === invite.targetUsername)) return false;
    if (partyBodyCount(party) >= MAX_PARTY_SIZE) return false;

    const existing = this.pendingInvites.get(invite.targetUsername) ?? [];
    if (existing.some(inv => inv.partyId === invite.partyId)) return false;
    existing.push({
      partyId: invite.partyId,
      inviterUsername: invite.inviterUsername,
      targetUsername: invite.targetUsername,
      timestamp: invite.timestamp,
      expiresAt: partyInviteExpiresAt(invite),
      ...(invite.requested ? { requested: true } : {}),
      ...(invite.byLink ? { byLink: true } : {}),
      ...(invite.finder ? { finder: true } : {}),
      ...(invite.accepted && !existing.some(inv => inv.accepted) ? { accepted: true } : {}),
    });
    this.pendingInvites.set(invite.targetUsername, existing);
    return true;
  }

  private isLive(invite: PartyInvite, now: number): boolean {
    return partyInviteExpiresAt(invite) > now && this.inviterStillInvites(invite);
  }

  /** The inviter is still in the party the invite is for, in a role that may invite. */
  private inviterStillInvites(invite: PartyInvite): boolean {
    const inviter = this.parties.get(invite.partyId)?.members.find(m => m.username === invite.inviterUsername);
    return !!inviter && canInvite(inviter.role);
  }

  /** Remove a specific invite. */
  private removeInvite(username: string, partyId: string): void {
    const invites = this.pendingInvites.get(username);
    if (!invites) return;
    const filtered = invites.filter(inv => inv.partyId !== partyId);
    if (filtered.length === 0) {
      this.pendingInvites.delete(username);
    } else {
      this.pendingInvites.set(username, filtered);
    }
  }

  /**
   * Cancel all pending invites involving the given players as either inviter or target.
   * Returns the set of usernames whose invite state changed (so callers can push updates).
   */
  cancelInvitesInvolving(usernames: ReadonlySet<string>): Set<string> {
    const affected = new Set<string>();
    for (const [targetUsername, invites] of Array.from(this.pendingInvites.entries())) {
      const toKeep: PartyInvite[] = [];
      for (const inv of invites) {
        if (usernames.has(inv.inviterUsername) || usernames.has(inv.targetUsername)) {
          affected.add(inv.inviterUsername);
          affected.add(inv.targetUsername);
        } else {
          toKeep.push(inv);
        }
      }
      if (toKeep.length === 0) {
        this.pendingInvites.delete(targetUsername);
      } else {
        this.pendingInvites.set(targetUsername, toKeep);
      }
    }
    return affected;
  }

  /** Cancel the invites a player sent. Invites to them stay: they can still answer from wherever they go. */
  cancelInvitesFrom(inviterUsername: string): Set<string> {
    const affected = new Set<string>();
    for (const [targetUsername, invites] of Array.from(this.pendingInvites.entries())) {
      const kept = invites.filter(inv => inv.inviterUsername !== inviterUsername);
      if (kept.length === invites.length) continue;
      affected.add(inviterUsername);
      affected.add(targetUsername);
      if (kept.length === 0) this.pendingInvites.delete(targetUsername);
      else this.pendingInvites.set(targetUsername, kept);
    }
    return affected;
  }

  /** Leave a party. If last member, party is deleted. */
  leaveParty(
    username: string,
    getPlayerPartyId: (u: string) => string | null,
    setPlayerPartyId: (u: string, id: string | null) => void,
  ): true | string {
    const partyId = getPlayerPartyId(username);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const leavingMember = party.members.find(m => m.username === username);
    const wasOwner = leavingMember?.role === 'owner';

    party.members = party.members.filter(m => m.username !== username);
    setPlayerPartyId(username, null);
    this.cancelInvitesFrom(username);

    if (party.members.length === 0) {
      this.parties.delete(partyId);
    } else if (wasOwner) {
      // Transfer ownership: first leader, then first member
      const firstLeader = party.members.find(m => m.role === 'leader');
      if (firstLeader) {
        firstLeader.role = 'owner';
      } else {
        party.members[0].role = 'owner';
      }
    }

    return true;
  }

  /** Kick a member from a party (owner or leader). Leaders can kick other leaders. */
  kickMember(
    kickerUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
    setPlayerPartyId: (u: string, id: string | null) => void,
  ): true | string {
    const partyId = getPlayerPartyId(kickerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const kicker = party.members.find(m => m.username === kickerUsername);
    if (!kicker || !canKick(kicker.role)) return 'Only owners and leaders can kick members';

    if (kickerUsername === targetUsername) return 'Cannot kick yourself';

    const target = party.members.find(m => m.username === targetUsername);
    if (!target) return 'Player is not in your party';

    // Leaders cannot kick the owner
    if (kicker.role === 'leader' && target.role === 'owner') {
      return 'Cannot kick the party owner';
    }

    party.members = party.members.filter(m => m.username !== targetUsername);
    setPlayerPartyId(targetUsername, null);
    this.cancelInvitesFrom(targetUsername);
    return true;
  }

  /** Set a member's grid position. */
  setGridPosition(
    username: string,
    position: PartyGridPosition,
    getPlayerPartyId: (u: string) => string | null,
  ): true | string {
    if (!isGridPosition(position)) return 'Invalid position';

    const partyId = getPlayerPartyId(username);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    if (occupiedPositions(party, username).has(position)) return 'Position is taken';

    const member = party.members.find(m => m.username === username);
    if (!member) return 'You are not in this party';

    member.gridPosition = position;
    return true;
  }

  /**
   * Hire a henchman into the caller's party, optionally swapping out the hire
   * `replaceInstanceId`. A party never holds two of the same henchman.
   * Returns the hire or error string; on error the roster is untouched.
   */
  hireHenchman(
    callerUsername: string,
    henchmanId: string,
    mapId: string,
    getPlayerPartyId: (u: string) => string | null,
    replaceInstanceId?: string,
  ): HiredHenchman | string {
    const partyId = getPlayerPartyId(callerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const caller = party.members.find(m => m.username === callerUsername);
    if (!caller || !canInvite(caller.role)) {
      return 'Only owners and leaders can hire henchmen';
    }

    const roster = party.henchmen ?? [];
    let remaining = roster;
    let vacatedPosition: PartyGridPosition | null = null;
    if (replaceInstanceId !== undefined) {
      const outgoing = roster.find(h => h.instanceId === replaceInstanceId);
      if (!outgoing) return 'That henchman is not in your party';
      remaining = roster.filter(h => h !== outgoing);
      vacatedPosition = outgoing.gridPosition;
    }

    if (remaining.some(h => h.henchmanId === henchmanId)) {
      return 'That henchman is already in your party';
    }
    if (remaining.length >= MAX_HENCHMEN_PER_PARTY) {
      return `Your party can only have ${MAX_HENCHMEN_PER_PARTY} henchmen at a time`;
    }
    if (party.members.length + remaining.length >= MAX_PARTY_SIZE) {
      return `Party is full (max ${MAX_PARTY_SIZE}) — dismiss someone first`;
    }

    const gridPosition = vacatedPosition ?? firstFreePosition(party);
    if (gridPosition === null) return 'No free position in the party formation';

    const hired: HiredHenchman = {
      instanceId: generateHenchmanInstanceId(),
      henchmanId,
      gridPosition,
      mapId,
    };
    party.henchmen = [...remaining, hired];
    return hired;
  }

  /** Dismiss a hired henchman. Returns the dismissed hire or error string. */
  dismissHenchman(
    callerUsername: string,
    instanceId: string,
    getPlayerPartyId: (u: string) => string | null,
  ): HiredHenchman | string {
    const partyId = getPlayerPartyId(callerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const caller = party.members.find(m => m.username === callerUsername);
    if (!caller || !canKick(caller.role)) {
      return 'Only owners and leaders can dismiss henchmen';
    }

    const idx = (party.henchmen ?? []).findIndex(h => h.instanceId === instanceId);
    if (idx < 0) return 'That henchman is not in your party';

    const [removed] = party.henchmen!.splice(idx, 1);
    return removed;
  }

  /** Move a henchman to a different square in the party formation. */
  setHenchmanGridPosition(
    callerUsername: string,
    instanceId: string,
    position: PartyGridPosition,
    getPlayerPartyId: (u: string) => string | null,
  ): true | string {
    if (!isGridPosition(position)) return 'Invalid position';

    const partyId = getPlayerPartyId(callerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const caller = party.members.find(m => m.username === callerUsername);
    if (!caller || !canInvite(caller.role)) {
      return 'Only owners and leaders can move henchmen';
    }

    const henchman = (party.henchmen ?? []).find(h => h.instanceId === instanceId);
    if (!henchman) return 'That henchman is not in your party';

    if (occupiedPositions(party, instanceId).has(position)) return 'Position is taken';

    henchman.gridPosition = position;
    return true;
  }

  /** Dismiss every henchman not hired on `mapId`, returning those removed. */
  dismissHenchmenOffMap(partyId: string, mapId: string): HiredHenchman[] {
    const party = this.parties.get(partyId);
    if (!party || !party.henchmen?.length) return [];

    const leaving = party.henchmen.filter(h => h.mapId !== mapId);
    if (leaving.length === 0) return [];

    party.henchmen = party.henchmen.filter(h => h.mapId === mapId);
    return leaving;
  }

  dismissAllHenchmen(partyId: string): HiredHenchman[] {
    const party = this.parties.get(partyId);
    const leaving = party?.henchmen ?? [];
    if (party) party.henchmen = [];
    return leaving;
  }

  /** Hired henchmen for a party. */
  getHenchmen(partyId: string): HiredHenchman[] {
    return this.parties.get(partyId)?.henchmen ?? [];
  }

  /** Restore a party's henchmen from saved data (server restart). */
  restoreHenchmen(partyId: string, henchmen: HiredHenchman[]): void {
    const party = this.parties.get(partyId);
    if (!party) return;
    // party.henchmen aliases `kept` mid-loop so each re-placement counts as taken.
    const kept: HiredHenchman[] = [];
    party.henchmen = kept;
    // Older saves may hold duplicates or more hires than the cap allows.
    const seen = new Set<string>();
    for (const h of henchmen) {
      if (kept.length >= MAX_HENCHMEN_PER_PARTY || partyBodyCount(party) >= MAX_PARTY_SIZE) break;
      if (seen.has(h.henchmanId)) continue;
      seen.add(h.henchmanId);
      if (!occupiedPositions(party).has(h.gridPosition)) {
        kept.push(h);
        continue;
      }
      const free = firstFreePosition(party);
      if (free === null) continue;
      kept.push({ ...h, gridPosition: free });
    }
  }

  setAutoRun(partyId: string, enabled: boolean): boolean {
    const party = this.parties.get(partyId);
    if (!party) return false;
    const changed = (party.autoRun === true) !== enabled;
    party.autoRun = enabled || undefined;
    return changed;
  }

  isAutoRun(partyId: string): boolean {
    return this.parties.get(partyId)?.autoRun === true;
  }

  /** Promote a member to leader (owner or leader). */
  promoteLeader(
    callerUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
  ): true | string {
    const partyId = getPlayerPartyId(callerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const caller = party.members.find(m => m.username === callerUsername);
    if (!caller || (caller.role !== 'owner' && caller.role !== 'leader')) return 'Only the owner or a leader can promote members';

    const target = party.members.find(m => m.username === targetUsername);
    if (!target) return 'Player is not in your party';

    if (target.role !== 'member') return 'Player is already a leader or owner';

    target.role = 'leader';
    return true;
  }

  /** Demote a leader to member (owner only). */
  demoteLeader(
    ownerUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
  ): true | string {
    const partyId = getPlayerPartyId(ownerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const owner = party.members.find(m => m.username === ownerUsername);
    if (!owner || owner.role !== 'owner') return 'Only the owner can demote leaders';

    const target = party.members.find(m => m.username === targetUsername);
    if (!target) return 'Player is not in your party';

    if (target.role !== 'leader') return 'Player is not a leader';

    target.role = 'member';
    return true;
  }

  /** Transfer ownership to another member (owner only). Old owner becomes leader. */
  transferOwnership(
    ownerUsername: string,
    targetUsername: string,
    getPlayerPartyId: (u: string) => string | null,
  ): true | string {
    const partyId = getPlayerPartyId(ownerUsername);
    if (!partyId) return 'You are not in a party';

    const party = this.parties.get(partyId);
    if (!party) return 'Party not found';

    const owner = party.members.find(m => m.username === ownerUsername);
    if (!owner || owner.role !== 'owner') return 'Only the owner can transfer ownership';

    const target = party.members.find(m => m.username === targetUsername);
    if (!target) return 'Player is not in your party';

    if (target.username === ownerUsername) return 'You are already the owner';

    owner.role = 'leader';
    target.role = 'owner';
    return true;
  }

  /** Restore a party from saved data. Used during server restart. */
  restoreParty(
    partyId: string,
    members: { username: string; role: PartyRole; gridPosition: PartyGridPosition }[],
    setPlayerPartyId: (u: string, id: string | null) => void,
  ): GamePartyInfo {
    const party: GamePartyInfo = {
      id: partyId,
      members: members.map(m => ({
        username: m.username,
        role: m.role,
        gridPosition: m.gridPosition,
      })),
    };
    this.parties.set(partyId, party);
    for (const m of members) {
      setPlayerPartyId(m.username, partyId);
    }
    return party;
  }

  /** Get party info by ID. */
  getParty(partyId: string): GamePartyInfo | undefined {
    return this.parties.get(partyId);
  }

  /** Get party info for a player. */
  getPlayerParty(
    username: string,
    getPlayerPartyId: (u: string) => string | null,
  ): GamePartyInfo | null {
    const partyId = getPlayerPartyId(username);
    if (!partyId) return null;
    return this.parties.get(partyId) ?? null;
  }

  /** Disband all parties and clear all pending invites. */
  disbandAll(): void {
    this.parties.clear();
    this.pendingInvites.clear();
    this.joinRequests.clear();
  }
}
