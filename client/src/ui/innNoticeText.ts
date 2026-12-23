import { INN_AIM_LABELS, MAX_PARTY_SIZE } from '@idle-party-rpg/shared';
import type { InnNotice, ServerStateMessage } from '@idle-party-rpg/shared';
import { leadsParty, seatsHeld } from './dungeonFinderText';
import { partySeatsUsed } from './partyInviteActions';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export function noticeLeftText(ms: number): string {
  if (ms < HOUR_MS) return 'Under an hour left';
  const [count, unit] = ms > DAY_MS ? [Math.ceil(ms / DAY_MS), 'day'] : [Math.ceil(ms / HOUR_MS), 'hour'];
  return `${count} ${unit}${count === 1 ? '' : 's'} left`;
}

function endsText(expiresAt: number, now: number): string {
  const end = new Date(expiresAt);
  return end.toDateString() === new Date(now).toDateString() ? 'until later today' : `until ${end.toLocaleDateString('en-US', { weekday: 'long' })}`;
}

/** Why the board leaves the player's notice out for now, or null. The server's rule is in InnBoard.ts. */
function hiddenBecause(state: ServerStateMessage): string | null {
  const party = state.social?.party;
  if (!party) return null;
  if (party.members.length <= 1) {
    const finder = state.dungeonFinder;
    return finder && finder.step !== 'queued' ? 'It shows again when you have no dungeon group.' : null;
  }
  if (!leadsParty(state)) return 'It shows again when you play alone, or own or lead a party.';
  if (state.dungeon) return 'It shows again when your party leaves the dungeon.';
  return partySeatsUsed(party) + seatsHeld(state) >= MAX_PARTY_SIZE ? 'It shows again when your party has a free place.' : null;
}

export interface OwnNoticeText {
  title: string;
  sub: string;
  isHidden: boolean;
}

/** The player's notice in words, or null without one. */
export function ownNoticeText(state: ServerStateMessage | null, now: number): OwnNoticeText | null {
  const notice: InnNotice | undefined = state?.innNotice;
  if (!state || !notice || notice.expiresAt <= now) return null;
  const hidden = hiddenBecause(state);
  return {
    title: hidden ? 'Your notice is hidden for now' : `Your notice is on the inn board ${endsText(notice.expiresAt, now)}`,
    sub: [notice.aims.map(aim => INN_AIM_LABELS[aim]).join(', '), hidden].filter(Boolean).join('. '),
    isHidden: !!hidden,
  };
}
