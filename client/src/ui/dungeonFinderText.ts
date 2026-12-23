import type { DungeonFinderGroup, DungeonFinderState, PartyInvite, ServerStateMessage } from '@idle-party-rpg/shared';

/** May this player act for the whole party? */
export function leadsParty(state: ServerStateMessage): boolean {
  const me = state.social?.party?.members.find(m => m.username === state.username);
  return !me || me.role === 'owner' || me.role === 'leader';
}

export function isGroupStep(finder: DungeonFinderState | undefined): finder is DungeonFinderGroup {
  return finder?.step === 'gathering' || finder?.step === 'ready';
}

/** The invite that leads to the dungeon group, for a member who isn't in its party yet. */
export function groupInvite(state: ServerStateMessage): PartyInvite | undefined {
  if (!isGroupStep(state.dungeonFinder)) return undefined;
  return state.social?.pendingInvites?.find(invite => invite.finder);
}

/** Places in the player's party kept for members of its dungeon group who are still on their way. */
export function seatsHeld(state: ServerStateMessage): number {
  const { dungeonFinder: group } = state;
  if (!isGroupStep(group) || groupInvite(state)) return 0;
  const party = new Set(state.social?.party?.members.map(m => m.username));
  return group.members.filter(m => !party.has(m.username)).length;
}

/** Names what the finder is asking the player right now, or null when it isn't waiting on them. */
export function finderPromptKey(state: ServerStateMessage | null): string | null {
  const finder = state?.dungeonFinder;
  if (finder?.step === 'offer') return finder.answered ? null : `finder:offer:${finder.groupId}`;
  if (finder?.step !== 'ready') return null;
  return finder.members.some(m => m.username === state?.username && m.ready) ? null : `finder:ready:${finder.groupId}:${finder.expiresAt}`;
}

export type GroupErrand = 'travelling' | 'waiting' | 'set_off' | 'blocked' | 'go' | 'ask' | 'leader';

/** What a member of a gathering group can do about it now. */
export function groupErrand(state: ServerStateMessage, group: DungeonFinderGroup): GroupErrand {
  const invite = groupInvite(state);
  const isHere = group.members.some(m => m.username === state.username && m.here);
  if (invite) {
    if (invite.accepted) return isHere ? 'waiting' : 'travelling';
    return invite.tripBlocked ? 'blocked' : 'set_off';
  }
  if (!isHere) {
    if ((state.party.path?.length ?? 0) > 0 || state.party.route) return 'travelling';
    return leadsParty(state) ? 'go' : 'leader';
  }
  const party = new Set(state.social?.party?.members.map(m => m.username));
  if (!group.members.every(m => m.here && party.has(m.username))) return 'waiting';
  return leadsParty(state) ? 'ask' : 'waiting';
}

export function secondsText(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return seconds === 1 ? '1 second' : `${seconds} seconds`;
}

/** "24 min", or "under a minute". */
export function minutesText(ms: number): string {
  return ms < 60_000 ? 'under a minute' : `${Math.floor(ms / 60_000)} min`;
}

export interface FinderLine {
  title: string;
  sub: string;
  /** The group is stuck until the player does something. */
  isUrgent: boolean;
}

export function finderLine(state: ServerStateMessage, finder: DungeonFinderState, nameOf: (dungeonId: string) => string): FinderLine {
  if (finder.step === 'queued') return { title: 'Looking for a group', sub: finder.dungeonIds.map(nameOf).join(', '), isUrgent: false };
  const dungeon = nameOf(finder.dungeonId);
  if (finder.step === 'offer') {
    return finder.answered
      ? { title: 'Waiting for the others', sub: `${finder.accepted} of ${finder.seats.length} said yes · ${dungeon}`, isUrgent: false }
      : { title: 'Group found! Tap to answer', sub: dungeon, isUrgent: true };
  }
  if (finder.step === 'ready') {
    const ready = finder.members.filter(m => m.ready).length;
    const isAsking = finderPromptKey(state) !== null;
    return { title: isAsking ? 'Are you ready? Tap to answer' : 'Waiting for the others', sub: `${ready} of ${finder.members.length} ready · ${dungeon}`, isUrgent: isAsking };
  }
  const errand = groupErrand(state, finder);
  const here = finder.members.filter(m => m.here).length;
  const isUrgent = errand === 'set_off' || errand === 'blocked' || errand === 'go' || errand === 'ask';
  const title = finder.problem ? 'The dungeon won\'t let you in' : errand === 'ask' ? 'Everyone is here' : isUrgent ? 'You stopped on the way' : 'Your group is gathering';
  return { title, sub: `${here} of ${finder.members.length} at the entrance · ${dungeon}`, isUrgent };
}

/** What to say when the finder lets go of a player who isn't going into the dungeon: its own reason (`note`) if it gave one. */
export function finderEndedText(before: DungeonFinderState | undefined, after: DungeonFinderState | undefined, note?: string): string | null {
  const text = endedText(before, after);
  return text && (note ?? text);
}

function endedText(before: DungeonFinderState | undefined, after: DungeonFinderState | undefined): string | null {
  if (before?.step === 'offer' && after?.step === 'queued') return 'That group didn\'t form. You keep your place in line.';
  if (!before || after) return null;
  if (before.step === 'ready') return 'The run didn\'t start.';
  if (before.step === 'gathering') return 'Your dungeon group is over.';
  return 'You\'re no longer looking for a dungeon group.';
}
