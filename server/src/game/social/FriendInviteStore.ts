import path from 'path';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

/** One invite link and, once someone new came by it, how far they are into the inviter's party. */
export interface FriendInvite {
  id: string;
  code: string;
  inviterEmail: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
  inviteeEmail?: string;
  befriended?: true;
  /** What the inviter was last told is in the way. */
  toldInviter?: 'full' | 'blocked';
  /** When the party invite went out. */
  sentAt?: number;
  /** The party the friend last asked to join for this link. */
  askedPartyId?: string;
  /** The friend called off the way to the inviter's party, so they are only invited from then on. */
  friendStopped?: true;
  /** Nothing is left to do for this one. */
  settledAt?: number;
}

export interface FriendInviteStore {
  load(): Promise<FriendInvite[]>;
  save(invites: readonly FriendInvite[]): Promise<void>;
}

/** Its own folder, so a player can still be called `invites`. */
const INVITES_FILE = path.resolve('data', 'friend-invites', 'invites.json');

export class JsonFriendInviteStore implements FriendInviteStore {
  constructor(private readonly file: string = INVITES_FILE) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<FriendInvite[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isFriendInvite)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a list of invites'));
      }
      return value;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[FriendInviteStore] Moved an unreadable file to ${aside}; starting with no invites:`, err.cause);
      return [];
    }
  }

  async save(invites: readonly FriendInvite[]): Promise<void> {
    await writeJsonFileAtomic(this.file, invites, { space: 2, fsync: true });
  }
}

function isFriendInvite(value: unknown): value is FriendInvite {
  return isJsonObject(value) && typeof value.id === 'string' && typeof value.code === 'string' && typeof value.inviterEmail === 'string'
    && typeof value.createdAt === 'number' && typeof value.expiresAt === 'number'
    && (value.usedAt === undefined || (typeof value.usedAt === 'number' && typeof value.inviteeEmail === 'string'));
}
