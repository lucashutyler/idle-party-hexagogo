import { randomBytes, randomUUID } from 'crypto';
import { FRIEND_INVITE_PARAM, FRIEND_INVITE_SLOTS, FRIEND_INVITE_TTL_MS } from '@idle-party-rpg/shared';
import type { FriendInviteLink, ServerFriendInvitesMessage } from '@idle-party-rpg/shared';
import type { Account } from '../../auth/AccountStore.js';
import type { FriendInvite, FriendInviteStore } from './FriendInviteStore.js';

export const INVITE_LINKS_USED_UP = 'You have no invite links left.';
export const INVITE_LINK_NOT_FOUND = 'That invite link is no longer open.';

export type Invitee = Pick<Account, 'email' | 'username'>;

interface FriendInvitesDeps {
  store: FriendInviteStore;
  accounts: { findByEmail(email: string): Account | null };
  appUrl: string;
  now?: () => number;
}

type Progress = Partial<Pick<FriendInvite, 'befriended' | 'toldInviter' | 'sentAt' | 'askedPartyId' | 'friendStopped' | 'settledAt'>>;

/** Personal links that bring a new player in. See docs/architecture/social.md → Invite a friend. */
export class FriendInvites {
  private invites: FriendInvite[] = [];
  private writes: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly deps: FriendInvitesDeps) {
    this.now = deps.now ?? Date.now;
  }

  async load(): Promise<void> {
    this.invites = await this.deps.store.load();
  }

  /** Makes a link once it is on disk. Returns why it was refused, or null. */
  async create(inviterEmail: string): Promise<string | null> {
    this.prune();
    if (this.slotsLeft(inviterEmail) <= 0) return INVITE_LINKS_USED_UP;
    const createdAt = this.now();
    const invite: FriendInvite = {
      id: randomUUID(),
      code: randomBytes(16).toString('base64url'),
      inviterEmail: inviterEmail.toLowerCase(),
      createdAt,
      expiresAt: createdAt + FRIEND_INVITE_TTL_MS,
    };
    this.invites.push(invite);
    try {
      await this.save();
    } catch (err) {
      this.drop(invite);
      throw err;
    }
    return null;
  }

  /** Takes back the player's own unused link. Returns why it was refused, or null. */
  async revoke(inviterEmail: string, id: string): Promise<string | null> {
    const invite = this.invites.find(i => i.id === id && i.inviterEmail === inviterEmail.toLowerCase() && this.isOpen(i));
    if (!invite) return INVITE_LINK_NOT_FOUND;
    this.drop(invite);
    await this.save();
    return null;
  }

  /** The player behind an open link, or null for any other code. */
  lookup(code: string): Account | null {
    const invite = this.invites.find(i => i.code === code);
    return invite && this.isOpen(invite) ? this.inviterOf(invite) : null;
  }

  /** Whether this code lets this account in: a new player's, on an open link or on the one they already used. */
  admits(code: string, invitee: Invitee): boolean {
    return this.usable(code, invitee) !== null;
  }

  /** Uses the link up for this new player, with `beforeSave` run once nobody else can take it. False when it doesn't admit them. */
  async redeem(code: string, invitee: Invitee, beforeSave?: () => Promise<void>): Promise<boolean> {
    const invite = this.usable(code, invitee);
    if (!invite) return false;
    if (invite.usedAt === undefined) {
      // No await between the check and this mark: two people could both take the link.
      invite.usedAt = this.now();
      invite.inviteeEmail = invitee.email.toLowerCase();
      try {
        await beforeSave?.();
        await this.save();
      } catch (err) {
        delete invite.usedAt;
        delete invite.inviteeEmail;
        throw err;
      }
    } else {
      await beforeSave?.();
    }
    return true;
  }

  /** What the player sees of their links. Holds usable links, so it goes to that player only. */
  view(inviterEmail: string, blocked?: string): ServerFriendInvitesMessage {
    this.prune();
    const own = this.invites.filter(i => i.inviterEmail === inviterEmail.toLowerCase());
    return {
      type: 'friend_invites',
      links: own.filter(i => this.isOpen(i)).map(i => this.linkOf(i)),
      used: own.filter(i => i.usedAt !== undefined).map(i => {
        const username = this.deps.accounts.findByEmail(i.inviteeEmail!)?.username;
        return { ...(username ? { username } : {}), usedAt: i.usedAt! };
      }),
      left: this.slotsLeft(inviterEmail),
      ...(blocked ? { blocked } : {}),
    };
  }

  /** Links someone came by whose part in the game isn't over. */
  unsettled(): FriendInvite[] {
    return this.invites.filter(i => i.usedAt !== undefined && i.settledAt === undefined);
  }

  /** The link this account came by, whether or not it is settled. */
  usedBy(inviteeEmail: string): FriendInvite | undefined {
    return this.invites.find(i => i.inviteeEmail === inviteeEmail.toLowerCase());
  }

  /** The unsettled link that brought one of these two in by the other. */
  unsettledBetween(emailA: string, emailB: string): FriendInvite | undefined {
    const [a, b] = [emailA.toLowerCase(), emailB.toLowerCase()];
    return this.unsettled().find(i => (i.inviterEmail === a && i.inviteeEmail === b) || (i.inviterEmail === b && i.inviteeEmail === a));
  }

  /** Who each player who came by a link was invited by: invitee's email to inviter's. */
  inviterEmails(): Map<string, string> {
    return new Map(this.invites.flatMap(i => (i.inviteeEmail ? [[i.inviteeEmail, i.inviterEmail] as const] : [])));
  }

  note(invite: FriendInvite, progress: Progress): void {
    Object.assign(invite, progress);
    this.saveSoon();
  }

  settle(invite: FriendInvite): void {
    if (invite.settledAt === undefined) this.note(invite, { settledAt: this.now() });
  }

  prune(): void {
    const kept = this.invites.filter(i => i.usedAt !== undefined || i.expiresAt > this.now());
    if (kept.length === this.invites.length) return;
    this.invites = kept;
    this.saveSoon();
  }

  /** Resolves once every change so far has been written or has failed. */
  async flush(): Promise<void> {
    await this.writes;
  }

  private usable(code: string, { email, username }: Invitee): FriendInvite | null {
    const invite = this.invites.find(i => i.code === code);
    if (!invite || username || invite.expiresAt <= this.now() || !this.inviterOf(invite)) return null;
    const earlier = this.usedBy(email);
    return earlier === invite || (invite.usedAt === undefined && !earlier) ? invite : null;
  }

  private isOpen(invite: FriendInvite): boolean {
    return invite.usedAt === undefined && invite.expiresAt > this.now();
  }

  private inviterOf(invite: FriendInvite): Account | null {
    const account = this.deps.accounts.findByEmail(invite.inviterEmail);
    return account?.username && !account.deactivated ? account : null;
  }

  private slotsLeft(inviterEmail: string): number {
    const taken = this.invites.filter(i => i.inviterEmail === inviterEmail.toLowerCase() && (i.usedAt !== undefined || this.isOpen(i)));
    return Math.max(0, FRIEND_INVITE_SLOTS - taken.length);
  }

  private linkOf({ id, code, createdAt, expiresAt }: FriendInvite): FriendInviteLink {
    return { id, url: `${this.deps.appUrl.trim().replace(/\/+$/, '')}/?${FRIEND_INVITE_PARAM}=${code}`, createdAt, expiresAt };
  }

  private drop(invite: FriendInvite): void {
    this.invites = this.invites.filter(i => i !== invite);
  }

  private save(): Promise<void> {
    const write = this.writes.then(() => this.deps.store.save(this.invites));
    this.writes = write.catch(() => {});
    return write;
  }

  private saveSoon(): void {
    this.save().catch(err => console.error('[FriendInvites] Could not save invites:', err));
  }
}
