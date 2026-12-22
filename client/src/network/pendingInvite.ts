import { FRIEND_INVITE_PARAM, FRIEND_INVITE_TTL_MS } from '@idle-party-rpg/shared';

const STORAGE_KEY = 'friendInvite';
const MAX_CODE_LENGTH = 100;

/** Keeps the code of an invite link this page was opened with, and takes it out of the address. */
export function captureInviteCode(now = Date.now()): void {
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
