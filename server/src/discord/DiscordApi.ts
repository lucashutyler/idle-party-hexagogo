import { stripTextDirectionControls } from '@idle-party-rpg/shared';
import type { DiscordLink } from '../auth/AccountStore.js';

const API = 'https://discord.com/api/v10';
const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
/** What Discord names itself in the `iss` of a redirect. */
export const DISCORD_ISSUER = 'https://discord.com';
export const DISCORD_CALLBACK_PATH = '/api/notifications/discord/callback';
const TIMEOUT_MS = 10_000;
const MAX_NAME = 64;
const DEFAULT_MESSAGES_PER_DAY = 1000;
const NO_LINK_PREVIEW = 4;

export interface DiscordSettings {
  clientId: string;
  clientSecret: string;
  botToken: string;
  /** The game's own address, without a slash at the end. */
  appUrl: string;
  /** An invite to the operator's Discord server. */
  inviteUrl?: string;
}

/** Messages to all players together in 24 hours. */
export function discordMessagesPerDay(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DISCORD_MESSAGES_PER_DAY?.trim();
  const limit = Number(raw);
  return raw && Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_MESSAGES_PER_DAY;
}

/** Null when this server has no Discord. */
export function discordSettings(env: NodeJS.ProcessEnv = process.env): DiscordSettings | null {
  const names = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN'] as const;
  const [clientId, clientSecret, botToken] = names.map(name => env[name]?.trim() ?? '');
  const missing = names.filter(name => !env[name]?.trim());
  if (missing.length > 0) {
    if (missing.length < names.length) console.warn(`[Discord] Off: ${missing.join(' and ')} not set`);
    return null;
  }
  if (discordMessagesPerDay(env) === 0) return null;
  const invite = env.DISCORD_INVITE_URL?.trim();
  const inviteUrl = invite ? readInvite(invite) : undefined;
  if (invite && !inviteUrl) console.warn('[Discord] Ignoring DISCORD_INVITE_URL: it must start with https://discord.gg/ or https://discord.com/invite/');
  const appUrl = (env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  return { clientId, clientSecret, botToken, appUrl, ...(inviteUrl ? { inviteUrl } : {}) };
}

function readInvite(raw: string): string | undefined {
  return /^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(raw) ? raw : undefined;
}

/** Holds Discord's status and numeric code, and never what was sent. */
export class DiscordError extends Error {
  constructor(
    /** 0 when there was no answer. */
    readonly status: number,
    readonly code?: number,
    readonly retryAfterMs?: number,
  ) {
    super(`Discord answered ${status || 'nothing'}${code === undefined ? '' : ` (code ${code})`}`);
  }
}

export type DiscordFetch = (url: string, init: RequestInit) => Promise<Response>;

interface DiscordRequest {
  method?: 'GET' | 'POST';
  authorization: string;
  form?: Record<string, string>;
  json?: unknown;
}

/** The few calls the game makes to Discord. See docs/architecture/notifications.md → Discord. */
export class DiscordApi {
  constructor(
    private readonly settings: DiscordSettings,
    private readonly fetch: DiscordFetch = (url, init) => globalThis.fetch(url, init),
  ) {}

  authorizeUrl(state: string): string {
    return `${AUTHORIZE_URL}?${new URLSearchParams({
      response_type: 'code',
      client_id: this.settings.clientId,
      scope: 'identify',
      redirect_uri: this.redirectUri,
      state,
      prompt: 'consent',
    })}`;
  }

  /** The player's access token, for `whoIs` and `revoke` alone. */
  async exchangeCode(code: string): Promise<string> {
    const { access_token: token } = await this.request('/oauth2/token', {
      authorization: this.clientAuth,
      form: { grant_type: 'authorization_code', code, redirect_uri: this.redirectUri },
    });
    if (typeof token !== 'string' || !token) throw new DiscordError(200);
    return token;
  }

  async whoIs(token: string): Promise<Pick<DiscordLink, 'id' | 'name'>> {
    const { id, username, global_name: shownName } = await this.request('/users/@me', { method: 'GET', authorization: `Bearer ${token}` });
    if (typeof id !== 'string' || !/^\d{1,25}$/.test(id)) throw new DiscordError(200);
    return { id, name: cleanName(shownName) || cleanName(username) || 'your Discord account' };
  }

  async revoke(token: string): Promise<void> {
    await this.request('/oauth2/token/revoke', { authorization: this.clientAuth, form: { token, token_type_hint: 'access_token' } });
  }

  /** The id of the direct message channel with this person, which Discord makes the first time. */
  async openDm(userId: string): Promise<string> {
    const { id } = await this.request('/users/@me/channels', { authorization: this.botAuth, json: { recipient_id: userId } });
    if (typeof id !== 'string') throw new DiscordError(200);
    return id;
  }

  /** The same `nonce` again returns the first message instead of sending a second. */
  async sendMessage(channelId: string, content: string, nonce: string): Promise<void> {
    await this.request(`/channels/${encodeURIComponent(channelId)}/messages`, {
      authorization: this.botAuth,
      json: { content, nonce, enforce_nonce: true, allowed_mentions: { parse: [] }, flags: NO_LINK_PREVIEW },
    });
  }

  private get redirectUri(): string {
    return this.settings.appUrl + DISCORD_CALLBACK_PATH;
  }

  private get botAuth(): string {
    return `Bot ${this.settings.botToken}`;
  }

  private get clientAuth(): string {
    return `Basic ${Buffer.from(`${this.settings.clientId}:${this.settings.clientSecret}`).toString('base64')}`;
  }

  private async request(path: string, { method = 'POST', authorization, form, json }: DiscordRequest): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetch(API + path, {
        method,
        headers: {
          Authorization: authorization,
          'User-Agent': `DiscordBot (${this.settings.appUrl}, 1.0)`,
          ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(form ? { body: new URLSearchParams(form) } : {}),
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new DiscordError(0);
    }
    const answer: unknown = await res.json().catch(() => null);
    const body = typeof answer === 'object' && answer !== null ? answer as Record<string, unknown> : {};
    if (res.ok) return body;
    const retryAfter = Number(body.retry_after ?? res.headers.get('retry-after') ?? NaN);
    throw new DiscordError(res.status, typeof body.code === 'number' ? body.code : undefined, Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined);
  }
}

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return [...stripTextDirectionControls(raw).replace(/\p{Cc}/gu, '').trim()].slice(0, MAX_NAME).join('');
}
