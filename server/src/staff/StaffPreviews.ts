import { randomUUID } from 'crypto';

export const PREVIEW_TTL_MS = 10 * 60_000;

/** Why a staff action was turned down, in words for the admin. */
export class StaffRefusal extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 429 = 400) {
    super(message);
    this.name = 'StaffRefusal';
  }
}

/** Previews waiting for their send. Each belongs to the admin who asked for it, and is lost on a restart. */
export class StaffPreviews<T> {
  private held = new Map<string, { owner: string; value: T; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  put(owner: string, value: T): { previewId: string; expiresAt: number } {
    const now = this.now();
    for (const [id, preview] of this.held) {
      if (preview.expiresAt <= now) this.held.delete(id);
    }
    const previewId = randomUUID();
    const expiresAt = now + PREVIEW_TTL_MS;
    this.held.set(previewId, { owner, value, expiresAt });
    return { previewId, expiresAt };
  }

  get(previewId: string, owner: string): T {
    const preview = this.held.get(previewId);
    if (!preview || preview.owner !== owner || preview.expiresAt <= this.now()) {
      throw new StaffRefusal('That preview is too old. Preview it again, then send.', 409);
    }
    return preview.value;
  }

  rewrite(edit: (value: T) => T): void {
    for (const preview of this.held.values()) preview.value = edit(preview.value);
  }

  drop(previewId: string): void {
    this.held.delete(previewId);
  }
}
