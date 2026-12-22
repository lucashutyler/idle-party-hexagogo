import { getSession } from './AuthClient';

const REFRESH_EVERY_MS = 12 * 60 * 60_000;

let timer: ReturnType<typeof setInterval> | undefined;

/** The sign-in cookie is only renewed by an ordinary request, and a game left open makes none of its own for weeks. */
export function startSessionRefresh(): void {
  timer ??= setInterval(() => {
    getSession().catch(() => { /* offline: the next one will do */ });
  }, REFRESH_EVERY_MS);
}

export function stopSessionRefresh(): void {
  clearInterval(timer);
  timer = undefined;
}
