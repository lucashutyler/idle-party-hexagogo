import type { AwayStatus, VisitingInfo } from '@idle-party-rpg/shared';

const STORAGE_KEY = 'visitedFrom';

/** Whose link it is, from `/auth/visit`. */
export interface GuestPass extends VisitingInfo {
  username: string;
}

export type PassAnswer = { guest: GuestPass } | { problem: 'gone' | 'failed'; message?: string };

async function call(url: string, body?: object): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, unknown> };
}

/** With `enter` the pass is used up and this browser is signed in as the guest. */
export async function showPass(pass: string, enter: boolean): Promise<PassAnswer> {
  try {
    const { status, body } = await call('/auth/visit', { pass, enter });
    if (status === 200) return { guest: body as unknown as GuestPass };
    if (status === 410 || status === 400 || status === 404) return { problem: 'gone' };
    return { problem: 'failed', ...(typeof body.error === 'string' ? { message: body.error } : {}) };
  } catch {
    return { problem: 'failed' };
  }
}

/** Null once the character is back. Rejects while this server doesn't answer. */
export async function lookAway(): Promise<AwayStatus | null> {
  const { status, body } = await call('/api/worlds/away');
  // 404: no world is linked any more and nobody is away. 401: signed out, which the start page sorts out.
  if (status === 404 || status === 401) return null;
  if (status !== 200) throw new Error(`The server answered ${status}`);
  return body.away as AwayStatus | null;
}

export type AwayAction = 'continue' | 'recall' | 'abandon';

export async function askAway(action: AwayAction, body: { force?: boolean } = {}): Promise<{ url?: string; refusal?: string }> {
  try {
    const answer = await call(`/api/worlds/${action}`, body);
    if (answer.status === 200) return typeof answer.body.url === 'string' ? { url: answer.body.url } : {};
    return { refusal: typeof answer.body.error === 'string' ? answer.body.error : NO_ANSWER };
  } catch {
    return { refusal: NO_ANSWER };
  }
}

const NO_ANSWER = 'Could not connect to server';

/** Not `URL.canParse`: Safari before 17 lacks it. */
function isWebAddress(url: string): boolean {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** False for anything that is no web address. */
export function openWorld(url: string | undefined): boolean {
  if (!url || !isWebAddress(url)) return false;
  window.location.assign(url);
  return true;
}

/** Takes the pass out of the address at once, so it stays in no history entry. */
export function takePass(): string {
  const pass = window.location.hash.slice(1);
  history.replaceState(null, '', '/visit');
  return pass;
}

/** Where this browser's last guest came from, for when they find themselves signed out here. */
export function rememberHome({ homeName, homeUrl, worldName }: VisitingInfo): void {
  try {
    if (homeUrl) localStorage.setItem(STORAGE_KEY, JSON.stringify({ homeName, homeUrl, worldName }));
  } catch { /* no storage: only the way back on the sign-in page is missing */ }
}

export function rememberedHome(): VisitingInfo | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<VisitingInfo> | null;
    if (kept && [kept.homeName, kept.homeUrl, kept.worldName].every(value => typeof value === 'string' && value)) return kept as VisitingInfo;
  } catch { /* unreadable is as good as none */ }
  return undefined;
}

export function forgetHome(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* nothing was kept */ }
}
