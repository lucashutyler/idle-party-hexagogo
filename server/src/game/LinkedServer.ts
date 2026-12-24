import { GAME_VERSION, assetPublicPath } from '@idle-party-rpg/shared';
import type { LinkedServerStatus, LinkedVersion } from '@idle-party-rpg/shared';
import { z } from 'zod';
import { BundleError, MAX_BUNDLE_BYTES } from './ContentBundle.js';
import type { BundledArtwork } from './ContentBundle.js';
import { plainText } from './BundleShapes.js';
import { isVersionText } from './ContentNeeds.js';

const MAX_LIST_BYTES = 1024 * 1024;
const LIST_TIMEOUT_MS = 15_000;
const BUNDLE_TIMEOUT_MS = 120_000;
const PICTURE_TIMEOUT_MS = 30_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const VERSION_LIST = z.object({
  gameVersion: z.string().refine(isVersionText),
  versions: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    name: plainText(500),
    status: z.string(),
    isActive: z.boolean(),
    publishedAt: z.iso.datetime().nullable(),
  })).max(10_000),
});

/**
 * The one other server versions can be brought from, set only in `.env` so that no signed-in admin
 * can point this server at an address. Its answers are untrusted and its error texts are never shown.
 */
export class LinkedServer {
  private constructor(readonly name: string, private readonly origin: string, private readonly token: string) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): { server?: LinkedServer; problem?: string } {
    const [name, address, token] = [env.CONTENT_LINK_NAME, env.CONTENT_LINK_URL, env.CONTENT_LINK_TOKEN].map(value => value?.trim() ?? '');
    if (!address && !token) return {};
    if (!address || !token) return { problem: 'CONTENT_LINK_URL and CONTENT_LINK_TOKEN must both be set in this server\'s .env.' };
    const url = serverAddress(address);
    if (!url) {
      return { problem: 'CONTENT_LINK_URL in this server\'s .env must be an https address.' };
    }
    return { server: new LinkedServer(name || 'the linked server', url.origin, token) };
  }

  static async status(): Promise<LinkedServerStatus> {
    const { server, problem } = LinkedServer.fromEnv();
    if (!server) return { configured: false, name: '', ...(problem ? { problem } : {}) };
    try {
      const { gameVersion } = await server.list();
      return { configured: true, name: server.name, reachable: true, gameVersion };
    } catch (err) {
      return { configured: true, name: server.name, reachable: false, problem: err instanceof BundleError ? err.message : 'It can\'t be reached.' };
    }
  }

  /** Published versions, newest first. */
  async versions(): Promise<LinkedVersion[]> {
    const { versions } = await this.list();
    return versions
      .filter(version => version.status === 'published')
      .map(({ id, name, isActive, publishedAt }) => ({ id, name, isActive, publishedAt }))
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  }

  bundle(versionId: string): Promise<Buffer> {
    return this.get(`/api/admin/versions/${encodeURIComponent(versionId)}/bundle`, MAX_BUNDLE_BYTES, BUNDLE_TIMEOUT_MS, true);
  }

  picture({ kind, id, bytes }: Pick<BundledArtwork, 'kind' | 'id' | 'bytes'>): Promise<Buffer> {
    return this.get(assetPublicPath(kind, id), bytes, PICTURE_TIMEOUT_MS, false);
  }

  private async list(): Promise<z.infer<typeof VERSION_LIST>> {
    const raw = await this.get('/api/admin/versions', MAX_LIST_BYTES, LIST_TIMEOUT_MS, true);
    let value: unknown;
    try {
      value = JSON.parse(raw.toString('utf-8'));
    } catch {
      throw this.oddAnswer();
    }
    const parsed = VERSION_LIST.safeParse(value);
    if (!parsed.success) throw this.oddAnswer();
    return parsed.data;
  }

  private oddAnswer(): BundleError {
    return new BundleError(`${this.name} gave an answer this server can't read. It may run an older game update than ${GAME_VERSION}.`);
  }

  private async get(path: string, maxBytes: number, timeoutMs: number, signedIn: boolean): Promise<Buffer> {
    try {
      const res = await fetch(this.origin + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: signedIn ? { Authorization: `Bearer ${this.token}` } : {},
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new BundleError(this.refusal(res.status));
      }
      return await readCapped(res, maxBytes, this.name);
    } catch (err) {
      if (err instanceof BundleError) throw err;
      throw new BundleError(`${this.name} can't be reached, or answered too slowly.`);
    }
  }

  private refusal(status: number): string {
    if (status === 401 || status === 403) return `${this.name} refused this server's token. It may have expired: make a new one there.`;
    if (status === 404) return `${this.name} doesn't have that.`;
    if (status === 409) return `${this.name} can't export that version. Use Export there to see what to fix.`;
    if (status === 429) return `${this.name} was asked too often. Try again in a few minutes.`;
    return `${this.name} answered with an error (${status}).`;
  }
}

/** An https address, or an http one of this machine. Null for anything else. */
export function serverAddress(address: string): URL | null {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url && (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) ? url : null;
}

/** Rejects with a {@link BundleError} naming the server once more than `maxBytes` have come in. */
export async function readCapped(res: Response, maxBytes: number, name: string): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > maxBytes) throw new BundleError(`${name} sent more than it should.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
