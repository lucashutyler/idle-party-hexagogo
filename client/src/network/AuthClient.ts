import type { AwayInfo, FriendInviteLookup, VisitingInfo } from '@idle-party-rpg/shared';

const API_BASE = '/auth';

export interface SessionInfo {
  authenticated: boolean;
  email?: string;
  username?: string | null;
  deactivated?: boolean;
  /** A guest from another world, without an account here. */
  visiting?: VisitingInfo;
  /** The player's character is in another world. */
  away?: AwayInfo;
}

export interface LoginResult {
  mode: 'dev' | 'prod';
  token?: string;
  loginId?: string;
  sent?: boolean;
  error?: string;
  deactivated?: boolean;
  email?: string;
}

export interface LoginStatusResult {
  status: 'pending' | 'approved' | 'expired';
  email?: string;
  username?: string | null;
  error?: string;
  worldFull?: true;
  deactivated?: boolean;
}

export interface ApproveResult {
  success?: boolean;
  needsCode?: boolean;
  error?: string;
}

export interface UsernameResult {
  success?: boolean;
  username?: string;
  oldUsername?: string | null;
  error?: string;
  worldFull?: true;
}

async function jsonFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });
  return res.json() as Promise<T>;
}

export async function getSession(): Promise<SessionInfo> {
  return jsonFetch<SessionInfo>(`${API_BASE}/session`);
}

export async function loginWithEmail(email: string, inviteCode?: string): Promise<LoginResult> {
  return jsonFetch<LoginResult>(`${API_BASE}/login`, {
    method: 'POST',
    body: JSON.stringify({ email, inviteCode }),
  });
}

/** Who an invite link is from. Null when the server didn't say, so the link may still be good. */
export async function lookUpInvite(code: string): Promise<FriendInviteLookup | null> {
  try {
    const answer = await jsonFetch<Partial<FriendInviteLookup>>(`${API_BASE}/invite`, { method: 'POST', body: JSON.stringify({ code }) });
    return typeof answer.valid === 'boolean' ? answer as FriendInviteLookup : null;
  } catch {
    return null;
  }
}

export interface VerifyResult {
  success?: boolean;
  email?: string;
  username?: string | null;
  error?: string;
  worldFull?: true;
  deactivated?: boolean;
}

export async function verifyToken(token: string): Promise<VerifyResult> {
  return jsonFetch<VerifyResult>(`${API_BASE}/verify?token=${encodeURIComponent(token)}`, {
    method: 'GET',
  });
}

export async function setUsername(username: string, inviteCode?: string): Promise<UsernameResult> {
  return jsonFetch<UsernameResult>(`${API_BASE}/username`, {
    method: 'POST',
    body: JSON.stringify({ username, inviteCode }),
  });
}

export async function pollLoginStatus(loginId: string): Promise<LoginStatusResult> {
  return jsonFetch<LoginStatusResult>(
    `${API_BASE}/login-status?loginId=${encodeURIComponent(loginId)}`
  );
}

export async function submitLoginCode(loginId: string, code: string): Promise<LoginStatusResult> {
  return jsonFetch<LoginStatusResult>(`${API_BASE}/login-code`, {
    method: 'POST',
    body: JSON.stringify({ loginId, code }),
  });
}

export async function approveLogin(token: string): Promise<ApproveResult> {
  return jsonFetch<ApproveResult>(`${API_BASE}/approve`, {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export async function logout(): Promise<void> {
  await jsonFetch(`${API_BASE}/logout`, { method: 'POST' });
}

export interface AppealResult {
  success?: boolean;
  error?: string;
}

export async function submitAppeal(email: string, text: string): Promise<AppealResult> {
  return jsonFetch<AppealResult>(`${API_BASE}/appeal`, {
    method: 'POST',
    body: JSON.stringify({ email, text }),
  });
}
