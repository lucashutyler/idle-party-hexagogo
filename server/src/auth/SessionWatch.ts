import { renameFields } from '../game/UsernameKeyed.js';
import type { JsonSessionStore } from './JsonSessionStore.js';
import { SESSION_DESTROYED, SESSION_ROTATED } from './JsonSessionStore.js';

/** Close code for a socket whose session was signed out. The client reloads, which shows the sign-in screen. */
export const WS_CLOSE_SIGNED_OUT = 4003;
const WS_CLOSE_SUSPENDED = 4001;

const CHECK_EVERY_MS = 5 * 60_000;
const MISSES_BEFORE_CLOSE = 2;

export interface WatchedSocket {
  close(code: number, reason: string): void;
}

interface Watched {
  username: string;
  sessionId: string;
  /** When the session was last known to end by itself. */
  expiresAt: number | null;
  misses: number;
}

/**
 * Closes open sockets whose session was signed out or whose account was suspended.
 * A session that merely ran out never closes a socket: someone may have left the game open for weeks.
 */
export class SessionWatch {
  private readonly sockets = new Map<WatchedSocket, Watched>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly store: JsonSessionStore,
    private readonly isSuspended: (username: string) => boolean,
    private readonly now: () => number = () => Date.now(),
  ) {
    store.on(SESSION_DESTROYED, (id: string) => this.closeSession(id));
    store.on(SESSION_ROTATED, (from: string, to: string) => {
      for (const watched of this.sockets.values()) {
        if (watched.sessionId === from) watched.sessionId = to;
      }
    });
  }

  watch(ws: WatchedSocket, { username, sessionId, expiresAt }: Omit<Watched, 'misses'>): void {
    this.sockets.set(ws, { username, sessionId, expiresAt, misses: 0 });
  }

  usernameOf(ws: WatchedSocket): string | undefined {
    return this.sockets.get(ws)?.username;
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const watched of this.sockets.values()) renameFields(watched, ['username'], oldUsername, newUsername);
  }

  forget(ws: WatchedSocket): void {
    this.sockets.delete(ws);
  }

  start(): void {
    this.timer ??= setInterval(() => {
      this.check().catch(err => console.error('[Auth] Could not check the open sessions:', err));
    }, CHECK_EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  async check(): Promise<void> {
    for (const [ws, watched] of [...this.sockets]) {
      if (this.isSuspended(watched.username)) {
        this.close(ws, WS_CLOSE_SUSPENDED, 'Account suspended');
        continue;
      }
      const askedFor = watched.sessionId;
      const status = await this.store.status(askedFor);
      if (watched.sessionId !== askedFor || !this.sockets.has(ws)) continue;
      if (status.state === 'alive') {
        watched.sessionId = status.id;
        watched.expiresAt = status.expiresAt;
        watched.misses = 0;
        continue;
      }
      const mayHaveRunOut = watched.expiresAt === null || watched.expiresAt <= this.now();
      if (status.state === 'unknown' || mayHaveRunOut) continue;
      watched.misses++;
      if (watched.misses >= MISSES_BEFORE_CLOSE) this.close(ws, WS_CLOSE_SIGNED_OUT, 'Signed out');
    }
  }

  private closeSession(sessionId: string): void {
    for (const [ws, watched] of [...this.sockets]) {
      if (watched.sessionId === sessionId) this.close(ws, WS_CLOSE_SIGNED_OUT, 'Signed out');
    }
  }

  private close(ws: WatchedSocket, code: number, reason: string): void {
    this.sockets.delete(ws);
    ws.close(code, reason);
  }
}
