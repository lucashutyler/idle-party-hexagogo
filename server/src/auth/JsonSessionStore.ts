import session from 'express-session';
import { readFile, writeFile, rename, readdir, mkdir, unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';

const REAP_INTERVAL = 10 * 60 * 1000; // 10 minutes
const MAX_ROTATION_STEPS = 10;
const LATE_WRITE_WINDOW_MS = 10 * 60 * 1000;

export const SESSION_DESTROYED = 'session:destroyed';
export const SESSION_ROTATED = 'session:rotated';

export type SessionStatus =
  | { state: 'alive'; id: string; expiresAt: number | null }
  | { state: 'gone' }
  | { state: 'unknown' };

/**
 * File-backed express-session store.
 * One JSON file per session: <dir>/<sid>.json
 *
 * Uses atomic writes (write to .tmp, then rename) to prevent
 * corruption if the process is killed mid-write.
 *
 * Extends express-session's Store class — the standard swappable interface.
 * Can be replaced with a PostgresSessionStore without changing consumers.
 */
export class JsonSessionStore extends session.Store {
  private dir: string;
  private reapTimer?: ReturnType<typeof setInterval>;
  /**
   * Per-sid write queue. Concurrent set()/touch() calls for the same session were racing
   * on the shared `<sid>.json.tmp` path — first rename succeeded, second hit ENOENT.
   * Serialize writes per session so each rename sees its own tmp file.
   */
  private writeQueue = new Map<string, Promise<void>>();
  /** Ids replaced or signed out lately, by when. A request that read one before that must not write its old copy back. */
  private endedAt = new Map<string, number>();

  constructor(dir: string) {
    super();
    this.dir = dir;
  }

  // --- express-session Store interface ---

  get(sid: string, callback: (err?: any, session?: session.SessionData | null) => void): void {
    this.readSession(sid)
      .then((data) => callback(null, data))
      .catch((err) => callback(err));
  }

  set(sid: string, sessionData: session.SessionData, callback?: (err?: any) => void): void {
    this.writeSession(sid, sessionData)
      .then(() => callback?.())
      .catch((err) => callback?.(err));
  }

  destroy(sid: string, callback?: (err?: any) => void): void {
    this.noteEnded(sid);
    this.enqueue(sid, () => this.deleteSession(sid))
      .then(() => {
        this.emit(SESSION_DESTROYED, sid);
        callback?.();
      })
      .catch((err) => callback?.(err));
  }

  touch(sid: string, sessionData: session.SessionData, callback?: (err?: any) => void): void {
    // Update the session file with the new cookie expiry
    this.writeSession(sid, sessionData)
      .then(() => callback?.())
      .catch((err) => {
        console.error(`[JsonSessionStore] Failed to touch session "${sid}":`, err);
        callback?.(err);
      });
  }

  // --- Rotation (see docs/architecture/auth.md → Session rotation) ---

  /**
   * Stores `data` under `newId` and makes `oldId` lead to it. Returns the id that took over, which is another
   * one when a parallel request got there first, or null when `oldId` has been signed out meanwhile.
   */
  async rotate(oldId: string, newId: string, data: session.SessionData): Promise<string | null> {
    await this.writeSession(newId, data);
    const winner = await this.enqueue(oldId, async () => {
      const old = await this.readFile(oldId);
      if (!old) return null;
      if (old.rotatedTo) return existsSync(this.filePath(old.rotatedTo)) ? old.rotatedTo : null;
      await this.writeFile(oldId, { ...old, rotatedTo: newId });
      this.noteEnded(oldId);
      return newId;
    });
    if (winner !== newId) await this.deleteSession(newId);
    else this.emit(SESSION_ROTATED, oldId, newId);
    return winner;
  }

  /** Whether an id was replaced or signed out within the last minutes. */
  hasEnded(sid: string): boolean {
    return this.endedAt.has(sid);
  }

  /** Lets a replaced id end after `graceMs`. Never makes it last longer. */
  async retire(oldId: string, graceMs: number): Promise<void> {
    await this.enqueue(oldId, async () => {
      const old = await this.readFile(oldId);
      if (!old?.rotatedTo) return;
      const endsAt = Date.now() + graceMs;
      const expires = old.cookie?.expires ? new Date(old.cookie.expires).getTime() : Infinity;
      if (expires <= endsAt) return;
      await this.writeFile(oldId, { ...old, cookie: { ...old.cookie, expires: new Date(endsAt) } });
    });
  }

  /** Whether a session still exists. `gone` only when its file isn't there: anything else that goes wrong is `unknown`. */
  async status(sid: string): Promise<SessionStatus> {
    if (!existsSync(this.dir)) return { state: 'unknown' };
    try {
      let id = sid;
      for (let step = 0; step < MAX_ROTATION_STEPS; step++) {
        const data = await this.readFile(id);
        if (!data) return { state: 'gone' };
        if (!data.rotatedTo) {
          return { state: 'alive', id, expiresAt: data.cookie?.expires ? new Date(data.cookie.expires).getTime() : null };
        }
        id = data.rotatedTo;
      }
    } catch (err) {
      console.error('[JsonSessionStore] Could not check a session:', err);
    }
    return { state: 'unknown' };
  }

  // --- Reap (expired session cleanup) ---

  startReap(): void {
    if (this.reapTimer) return;
    this.reapTimer = setInterval(() => {
      this.reapExpired().catch((err) => {
        console.error('[JsonSessionStore] Reap error:', err);
      });
    }, REAP_INTERVAL);
    // Don't prevent Node from exiting
    this.reapTimer.unref();
  }

  stopReap(): void {
    if (this.reapTimer) {
      clearInterval(this.reapTimer);
      this.reapTimer = undefined;
    }
  }

  // --- Internal ---

  private filePath(sid: string): string {
    // Sanitize sid to prevent directory traversal
    const safe = sid.replace(/[^a-zA-Z0-9_-]/g, '_');
    return join(this.dir, `${safe}.json`);
  }

  private async ensureDir(): Promise<void> {
    if (!existsSync(this.dir)) {
      await mkdir(this.dir, { recursive: true });
    }
  }

  /** A replaced id reads as the session that took over, with `currentId` naming it. */
  private async readSession(sid: string): Promise<session.SessionData | null> {
    try {
      let id = sid;
      for (let step = 0; step < MAX_ROTATION_STEPS; step++) {
        const data = await this.readFile(id);
        if (!data) return null;
        if (data.cookie?.expires && new Date(data.cookie.expires).getTime() <= Date.now()) {
          await this.deleteSession(id);
          return null;
        }
        if (!data.rotatedTo) return id === sid ? data : { ...data, currentId: id };
        id = data.rotatedTo;
      }
      return null;
    } catch {
      console.error(`[JsonSessionStore] Failed to read session "${sid}"`);
      return null;
    }
  }

  /** Null when there is no such file, or an empty one. Throws when it can't be read. */
  private async readFile(sid: string): Promise<session.SessionData | null> {
    const path = this.filePath(sid);
    if (!existsSync(path)) return null;
    let raw: string;
    try {
      raw = await readFile(path, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    return raw.trim() ? JSON.parse(raw) as session.SessionData : null;
  }

  private async writeFile(sid: string, data: session.SessionData): Promise<void> {
    await this.ensureDir();
    const target = this.filePath(sid);
    const tmp = `${target}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8');
    await rename(tmp, target);
  }

  private writeSession(sid: string, data: session.SessionData): Promise<void> {
    return this.enqueue(sid, async () => {
      if (this.endedAt.has(sid)) return;
      await this.writeFile(sid, data);
    });
  }

  /** Runs `work` once every earlier write to the same session is done. */
  private async enqueue<T>(sid: string, work: () => Promise<T>): Promise<T> {
    const prev = this.writeQueue.get(sid) ?? Promise.resolve();
    const result = prev.then(work);
    const settled = result.then(() => undefined, () => undefined);
    this.writeQueue.set(sid, settled);
    try {
      return await result;
    } finally {
      // Only clear if no later write replaced ours (latest-wins housekeeping).
      if (this.writeQueue.get(sid) === settled) this.writeQueue.delete(sid);
    }
  }

  private noteEnded(sid: string): void {
    const now = Date.now();
    for (const [id, at] of this.endedAt) {
      if (now - at > LATE_WRITE_WINDOW_MS) this.endedAt.delete(id);
    }
    this.endedAt.set(sid, now);
  }

  private async deleteSession(sid: string): Promise<void> {
    const path = this.filePath(sid);
    if (existsSync(path)) {
      await unlink(path);
    }
  }

  private async reapExpired(): Promise<void> {
    await this.ensureDir();
    const files = await readdir(this.dir);
    const jsonFiles = files.filter(f => f.endsWith('.json') && !f.endsWith('.tmp'));
    let reaped = 0;

    for (const file of jsonFiles) {
      const path = join(this.dir, file);
      try {
        const raw = await readFile(path, 'utf-8');
        if (!raw.trim()) {
          await unlink(path);
          reaped++;
          continue;
        }
        const data = JSON.parse(raw) as session.SessionData;
        if (data.cookie?.expires) {
          const expires = new Date(data.cookie.expires);
          if (expires.getTime() <= Date.now()) {
            await unlink(path);
            reaped++;
          }
        }
      } catch {
        // Corrupt file — remove it
        try { await unlink(path); } catch { /* ignore */ }
        reaped++;
      }
    }

    if (reaped > 0) {
      console.log(`[JsonSessionStore] Reaped ${reaped} expired session(s)`);
    }
  }
}
