import { FRIEND_INVITE_PARAM, FRIEND_INVITE_TTL_MS, VIEW_PARAM } from '@idle-party-rpg/shared';
import type { FriendInviteLookup } from '@idle-party-rpg/shared';

const STORAGE_KEY = 'friendInvite';
const MAX_CODE_LENGTH = 100;

type LookUp = (code: string) => Promise<FriendInviteLookup | null>;

/** A view of another player runs on the admin's own browser storage. */
function isViewing(): boolean {
  return new URLSearchParams(window.location.search).has(VIEW_PARAM);
}

/** Keeps the code of an invite link this page was opened with, and takes it out of the address. True while a code is kept. */
export function captureInviteCode(now = Date.now()): boolean {
  keepOpenedCode(now);
  return pendingInviteCode(now) !== undefined;
}

function keepOpenedCode(now: number): void {
  if (isViewing()) return;
  const url = new URL(window.location.href);
  const code = url.searchParams.get(FRIEND_INVITE_PARAM);
  if (code === null) return;
  url.searchParams.delete(FRIEND_INVITE_PARAM);
  history.replaceState(history.state, '', url);
  if (!code || code.length > MAX_CODE_LENGTH) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, openedAt: now }));
  } catch {
    console.warn('[Invite] The browser would not keep the invite link');
  }
}

export function pendingInviteCode(now = Date.now()): string | undefined {
  if (isViewing()) return undefined;
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { code?: unknown; openedAt?: unknown } | null;
    if (typeof kept?.code === 'string' && typeof kept.openedAt === 'number' && now < kept.openedAt + FRIEND_INVITE_TTL_MS) return kept.code;
  } catch {
    // Unreadable is as good as none.
  }
  forgetInviteCode();
  return undefined;
}

export function forgetInviteCode(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage is off, so nothing was kept.
  }
}

/** For the sign-in screen: who the opened link is from. A lookup that fails keeps the code for later. */
export async function openedInvite(lookUp: LookUp): Promise<FriendInviteLookup | null> {
  const code = pendingInviteCode();
  const invite = code ? await lookUp(code) : null;
  if (invite?.valid === false) forgetInviteCode();
  return invite;
}

/** For somebody who already plays, so can't use the link: where to find their friend. Null when there is nothing to say. */
export async function openedInviteAnswer(username: () => string | undefined, lookUp: LookUp): Promise<string | null> {
  const code = pendingInviteCode();
  if (!code) return null;
  const invite = await lookUp(code);
  if (!invite) return null;
  forgetInviteCode();
  if (!invite.valid) return 'That invite link has been used or has run out.';
  return invite.inviter === username()
    ? 'This is your own invite link. Send it to a friend who doesn\'t play yet.'
    : `You already play. Find ${invite.inviter} under Party › People.`;
}
