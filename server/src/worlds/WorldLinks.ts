import { GAME_VERSION } from '@idle-party-rpg/shared';
import { z } from 'zod';
import { serverAddress } from '../game/LinkedServer.js';
import { isStaging } from '../serverRole.js';
import { isWorldId } from './linkSigning.js';

const DEFAULT_GUEST_LIMIT = 100;

const LINKS = z.array(z.object({ id: z.string(), name: z.string().trim().min(1).max(40), url: z.string(), secret: z.string().min(32) }));

export interface WorldLink {
  id: string;
  name: string;
  /** Without a path. */
  url: string;
  secret: string;
}

export interface LinkSettings {
  /** This world's own id and name. Empty without links. */
  self: { id: string; name: string };
  links: WorldLink[];
  guestLimit: number;
  /** Why no link of this server is used, for staff. */
  problem?: string;
}

/** The linked worlds in `.env`. One mistake switches all of them off: a half-right setup could mix up guests. See docs/architecture/worlds.md → Settings. */
export function readLinkSettings(env: NodeJS.ProcessEnv = process.env): LinkSettings {
  const [id, name, raw, limit, appUrl] = [env.WORLD_ID, env.SERVER_NAME, env.WORLD_LINKS, env.WORLD_GUEST_LIMIT, env.APP_URL].map(value => value?.trim() ?? '');
  const off = (problem?: string): LinkSettings => ({ self: { id: isWorldId(id) ? id : '', name }, links: [], guestLimit: DEFAULT_GUEST_LIMIT, ...(problem ? { problem } : {}) });
  if (!raw) return off();
  if (isStaging()) return off('A staging server can\'t be linked to other worlds.');
  if (!isWorldId(id)) return off('WORLD_ID must be 1 to 8 lowercase letters or digits.');
  if (!name) return off('SERVER_NAME must be set: players of linked worlds see it.');
  const guestLimit = limit ? Number(limit) : DEFAULT_GUEST_LIMIT;
  if (!Number.isSafeInteger(guestLimit) || guestLimit < 0) return off('WORLD_GUEST_LIMIT must be a whole number.');

  const parsed = LINKS.safeParse(parseJson(raw));
  if (!parsed.success) return off('WORLD_LINKS must be a JSON list of {"id", "name", "url", "secret"}, each secret at least 32 characters long.');
  const own = URL.canParse(appUrl) ? new URL(appUrl).hostname : undefined;
  const seen = new Set([id]);
  const links: WorldLink[] = [];
  for (const link of parsed.data) {
    if (!isWorldId(link.id)) return off(`WORLD_LINKS: the id "${link.id}" must be 1 to 8 lowercase letters or digits.`);
    if (seen.has(link.id)) return off(`WORLD_LINKS: the id "${link.id}" is used twice, or is this world's own.`);
    seen.add(link.id);
    const url = serverAddress(link.url);
    if (!url) return off(`WORLD_LINKS: the url of "${link.id}" must be an https address.`);
    if (url.hostname === own) return off(`WORLD_LINKS: "${link.id}" has the same host name as this server. Browsers would mix up the two sign-ins.`);
    links.push({ ...link, url: url.origin });
  }
  return { self: { id, name }, links, guestLimit };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const WORLD_STATUS = z.object({
  name: z.string(),
  gameVersion: z.string(),
  schemaVersion: z.string(),
  /** Saved fields that world knows. See {@link KNOWN_FIELDS}. */
  fields: z.array(z.string()),
  /** SHA-256 by content section, or null while it works them out. */
  hashes: z.record(z.string(), z.string()).nullable(),
  playersOnline: z.number(),
  full: z.boolean(),
});

export type WorldStatus = z.infer<typeof WORLD_STATUS>;

export type LinkMethod = 'GET' | 'PUT' | 'POST' | 'DELETE';

export interface LinkRequest {
  method: LinkMethod;
  /** Below `/api/link`. */
  path: string;
  body?: unknown;
}

/** Sends one signed call. Null unless the other world itself answered it: anything else is no answer at all. */
export type LinkTransport = (link: WorldLink, request: LinkRequest) => Promise<unknown>;

/** The worlds this one is linked with, and what is known about each. */
export class WorldLinks {
  readonly self: LinkSettings['self'];
  readonly guestLimit: number;
  readonly problem?: string;
  private readonly links: Map<string, WorldLink>;
  private readonly statuses = new Map<string, { status: WorldStatus; at: number }>();
  /** Since when a world hasn't answered. In memory, so a restart starts the wait over. */
  private readonly silent = new Map<string, number>();
  private readonly startedAt: number;

  constructor(settings: LinkSettings, private readonly send: LinkTransport, private readonly now: () => number = Date.now) {
    this.self = settings.self;
    this.guestLimit = settings.guestLimit;
    this.problem = settings.problem;
    this.links = new Map(settings.links.map(link => [link.id, link]));
    this.startedAt = now();
  }

  get all(): WorldLink[] {
    return [...this.links.values()];
  }

  get(worldId: string): WorldLink | undefined {
    return this.links.get(worldId);
  }

  /** What players call that world, even once its link is gone. */
  nameOf(worldId: string): string {
    return this.links.get(worldId)?.name ?? worldId;
  }

  /** The parsed answer, or null for no answer, one in an unknown shape included. */
  async call<T>(worldId: string, request: LinkRequest, answer: z.ZodType<T>): Promise<T | null> {
    const link = this.links.get(worldId);
    if (!link) return null;
    const raw = await this.send(link, request).catch((err: unknown) => {
      console.warn(`[Worlds] ${request.method} ${request.path} to ${worldId} failed:`, err);
      return null;
    });
    const parsed = raw === null ? null : answer.safeParse(raw);
    if (!parsed?.success) {
      if (!this.silent.has(worldId)) this.silent.set(worldId, this.now());
      return null;
    }
    this.silent.delete(worldId);
    return parsed.data;
  }

  async askStatus(worldId: string): Promise<WorldStatus | null> {
    const status = await this.call(worldId, { method: 'GET', path: '/status' }, WORLD_STATUS);
    if (status) this.statuses.set(worldId, { status, at: this.now() });
    return status;
  }

  /** The last status it gave, unless it has fallen silent since. */
  lastStatus(worldId: string): { status: WorldStatus; at: number } | undefined {
    return this.silent.has(worldId) ? undefined : this.statuses.get(worldId);
  }

  /** Since when that world hasn't answered, or undefined. A world without a link never will. */
  silentSince(worldId: string): number | undefined {
    return this.links.has(worldId) ? this.silent.get(worldId) : this.startedAt;
  }
}

/** Whether the other server runs the same game, so the two contents can be compared at all. */
export function runsSameGame(status: WorldStatus, own: Pick<WorldStatus, 'schemaVersion' | 'fields'>): boolean {
  return status.gameVersion === GAME_VERSION && status.schemaVersion === own.schemaVersion && sameList(status.fields, own.fields);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  const known = new Set(a);
  return a.length === b.length && b.every(entry => known.has(entry));
}
