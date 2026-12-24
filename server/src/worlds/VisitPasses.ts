import { randomBytes } from 'crypto';

/** Long enough for a locked phone, and it can only be used once. */
const PASS_MS = 10 * 60_000;

export interface VisitPass {
  visitId: string;
  username: string;
}

/** What lets a guest's browser in: held in memory, so a restart ends them and the away page makes a new one. */
export class VisitPasses {
  private readonly passes = new Map<string, VisitPass & { expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(pass: VisitPass): string {
    const now = this.now();
    for (const [code, { expiresAt }] of this.passes) if (expiresAt <= now) this.passes.delete(code);
    const code = randomBytes(32).toString('base64url');
    this.passes.set(code, { visitId: pass.visitId, username: pass.username, expiresAt: now + PASS_MS });
    return code;
  }

  /** Whose it is, using nothing up. */
  peek(code: string): VisitPass | null {
    const pass = this.passes.get(code);
    return pass && pass.expiresAt > this.now() ? pass : null;
  }

  take(code: string): VisitPass | null {
    const pass = this.peek(code);
    this.passes.delete(code);
    return pass;
  }
}
