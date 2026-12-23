import { MAX_INN_BOARD_ROWS, MAX_PARTY_SIZE } from '@idle-party-rpg/shared';
import type { InnBoardRow, InnNotice } from '@idle-party-rpg/shared';

export interface InnParty {
  id: string;
  members: readonly string[];
  /** Places hired fighters take, or that are kept for someone on their way. */
  seatsTaken: number;
  inDungeon: boolean;
  /** Someone in it has a dungeon group to answer or to meet. */
  isCommitted: boolean;
}

/** What the board asks of the game. */
export interface InnWorld {
  notices(): Iterable<readonly [username: string, notice: InnNotice]>;
  partyOf(username: string): InnParty | null;
  /** Whether they own or lead their party. */
  canInvite(username: string): boolean;
  player(username: string): { className?: string; level: number; guildTag?: string };
  isBlocked(a: string, b: string): boolean;
  /** Any invite would bring them along now. */
  takesAnyInvite(username: string): boolean;
  /** Someone in the party would say yes to `asker` at once, as to anyone. */
  letsJoinAtOnce(partyId: string, asker: string): boolean;
}

interface Found {
  username: string;
  notice: InnNotice;
  party: InnParty | null;
}

/** The notices `viewer` can read and those left out for room. See docs/architecture/social.md → Notice board. */
export function innBoard(world: InnWorld, viewer: string): { notices: InnBoardRow[]; more: number } {
  const ownPartyId = world.partyOf(viewer)?.id;
  const byParty = new Map<string, Found>();
  for (const [username, notice] of world.notices()) {
    const party = world.partyOf(username);
    if (username === viewer || (party && party.id === ownPartyId) || !isLooking(world, username, party) || world.isBlocked(viewer, username)) continue;
    const key = party?.id ?? `alone:${username}`;
    const other = byParty.get(key);
    if (!other || other.notice.postedAt < notice.postedAt) byParty.set(key, { username, notice, party });
  }

  const ownLevel = world.player(viewer).level;
  const rows = [...byParty.values()]
    .map(found => ({ row: rowOf(world, found, viewer), postedAt: found.notice.postedAt }))
    .sort((a, b) => Number(!!b.row.atOnce) - Number(!!a.row.atOnce)
      || Math.abs(a.row.level - ownLevel) - Math.abs(b.row.level - ownLevel)
      || b.postedAt - a.postedAt)
    .map(({ row }) => row);
  return { notices: rows.slice(0, MAX_INN_BOARD_ROWS), more: Math.max(0, rows.length - MAX_INN_BOARD_ROWS) };
}

function isAlone(party: InnParty | null): boolean {
  return !party || party.members.length <= 1;
}

function freeSeats(party: InnParty): number {
  return Math.max(0, MAX_PARTY_SIZE - party.members.length - party.seatsTaken);
}

/** A notice that isn't shown is kept: it shows again once this holds. */
function isLooking(world: InnWorld, username: string, party: InnParty | null): boolean {
  if (!party) return true;
  if (isAlone(party)) return !party.isCommitted;
  return world.canInvite(username) && !party.inDungeon && freeSeats(party) > 0;
}

function rowOf(world: InnWorld, { username, notice, party }: Found, viewer: string): InnBoardRow {
  const group = party && !isAlone(party) ? party : null;
  const atOnce = group ? world.letsJoinAtOnce(group.id, viewer) : world.takesAnyInvite(username);
  return {
    username,
    ...world.player(username),
    aims: [...notice.aims],
    expiresAt: notice.expiresAt,
    ...(group ? {
      party: {
        size: group.members.length,
        seats: freeSeats(group),
        members: group.members.map(name => {
          const { className, level } = world.player(name);
          return { ...(className ? { className } : {}), level };
        }),
      },
    } : {}),
    ...(atOnce ? { atOnce: true as const } : {}),
  };
}
