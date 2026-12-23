import { randomBytes } from 'crypto';
import type { Account, AccountStore, DiscordLink, DiscordProblem } from '../auth/AccountStore.js';
import { DiscordApi, DiscordError, discordSettings } from './DiscordApi.js';
import type { DiscordFetch, DiscordSettings } from './DiscordApi.js';
import { DiscordQueue } from './DiscordQueue.js';
import { discordMessage } from './discordText.js';

/** Discord's own codes for a message it will not deliver to this person. */
const PROBLEMS: Readonly<Record<number, DiscordProblem['kind']>> = { 50007: 'refused', 50278: 'no_shared_server' };

/** `limited`: too many messages lately. `failed`: Discord didn't answer, or for a reason that has nothing to do with the player. */
export type GreetResult = 'sent' | 'limited' | 'failed' | DiscordProblem['kind'];

export interface DiscordServiceDeps {
  accounts: Pick<AccountStore, 'findByEmail' | 'updateDiscord'>;
  /** Counts one message to a player, or returns false when a limit is reached. */
  takeSend: (username: string) => boolean;
  settings?: DiscordSettings | null;
  fetch?: DiscordFetch;
}

/** Direct messages from the game's bot to players who linked their Discord account. See docs/architecture/notifications.md → Discord. */
export class DiscordService {
  private readonly settings: DiscordSettings | null;
  private readonly api?: DiscordApi;
  private readonly queue = new DiscordQueue(() => {
    this.isRefused = true;
    console.error('[Discord] Discord turned down DISCORD_BOT_TOKEN. Discord notifications are off until it is corrected and the server restarted.');
  });
  private isRefused = false;

  constructor(private readonly deps: DiscordServiceDeps) {
    this.settings = deps.settings === undefined ? discordSettings() : deps.settings;
    if (this.settings) this.api = new DiscordApi(this.settings, deps.fetch);
  }

  get isOn(): boolean {
    return this.api !== undefined && !this.isRefused;
  }

  get inviteUrl(): string | undefined {
    return this.settings?.inviteUrl;
  }

  authorizeUrl(state: string): string {
    return this.requireApi().authorizeUrl(state);
  }

  /** Who allowed the link, by the code Discord sent back. The access token is given up at once. */
  async identify(code: string): Promise<Pick<DiscordLink, 'id' | 'name'>> {
    const api = this.requireApi();
    const token = await api.exchangeCode(code);
    try {
      return await api.whoIs(token);
    } finally {
      await api.revoke(token).catch(err => console.warn(`[Discord] An access token could not be given up: ${describe(err)}`));
    }
  }

  canReach(account: Account | null): boolean {
    return account !== null && this.openLink(account.email) !== null;
  }

  /** Opens the direct message and says hello, which is also the only way to learn whether Discord delivers to this player. */
  async greet(account: Account): Promise<GreetResult> {
    const { email, username, discord: link } = account;
    if (!link || !username) return 'failed';
    if (!this.deps.takeSend(username)) return 'limited';
    const text = this.format('Notifications will come here', [
      `This is for ${username}. Choose what to send, or turn this off, in the game under Settings → Notifications.`,
    ]);
    try {
      const nonce = newNonce();
      const callFirst = <T>(call: () => Promise<T>): Promise<T> => this.queue.add(() => {
        if (!this.isLinked(email, link.id)) throw new Error('the account was unlinked or suspended meanwhile');
        return call();
      }, { first: true });
      const channelId = await callFirst(() => this.requireApi().openDm(link.id));
      await callFirst(() => this.requireApi().sendMessage(channelId, text, nonce));
      await this.deps.accounts.updateDiscord(email, link.id, ({ problem: _solved, ...kept }) => ({ ...kept, channelId }));
      return 'sent';
    } catch (err) {
      const problem = problemOf(err);
      if (problem) await this.noteProblem(email, link.id, problem);
      else console.warn(`[Discord] A hello could not be sent: ${describe(err)}`);
      return problem ?? 'failed';
    }
  }

  /** Resolves once it was sent or given up on. */
  async post(account: Account, title: string, lines: readonly string[], expiresAt = Infinity): Promise<void> {
    const { email } = account;
    const id = this.openLink(email)?.id;
    if (!id) return;
    const text = this.format(title, lines);
    const nonce = newNonce();
    const send = (): Promise<void> => this.queue.add(async () => {
      const link = this.openLink(email);
      if (link?.id === id && Date.now() < expiresAt) await this.requireApi().sendMessage(link.channelId, text, nonce);
    });
    try {
      await send().catch(async err => {
        if (!isGone(err)) throw err;
        const channelId = await this.openDm(id);
        await this.deps.accounts.updateDiscord(email, id, link => ({ ...link, channelId }));
        await send();
      });
    } catch (err) {
      const problem = problemOf(err) ?? (isGone(err) ? 'refused' : undefined);
      if (problem) await this.noteProblem(email, id, problem);
      else if (this.isOn) console.warn(`[Discord] A message could not be sent: ${describe(err)}`);
    }
  }

  private format(title: string, lines: readonly string[]): string {
    return discordMessage(title, lines, this.settings!.appUrl);
  }

  private openDm(id: string): Promise<string> {
    return this.queue.add(() => this.requireApi().openDm(id), { first: true });
  }

  private isLinked(email: string, discordId: string): boolean {
    const account = this.deps.accounts.findByEmail(email);
    return account?.discord?.id === discordId && !account.deactivated;
  }

  /** The player's link, if a message can go to it now. */
  private openLink(email: string): DiscordLink & { channelId: string } | null {
    const account = this.isOn ? this.deps.accounts.findByEmail(email) : null;
    const link = account?.deactivated ? undefined : account?.discord;
    return link?.channelId && !link.problem ? { ...link, channelId: link.channelId } : null;
  }

  private async noteProblem(email: string, id: string, kind: DiscordProblem['kind']): Promise<void> {
    await this.deps.accounts.updateDiscord(email, id, link => ({ ...link, problem: { kind, at: new Date().toISOString() } }));
  }

  private requireApi(): DiscordApi {
    if (!this.api) throw new Error('Discord is not set up');
    return this.api;
  }
}

function newNonce(): string {
  return randomBytes(12).toString('hex');
}

function problemOf(err: unknown): DiscordProblem['kind'] | undefined {
  return err instanceof DiscordError && err.code !== undefined ? PROBLEMS[err.code] : undefined;
}

function isGone(err: unknown): boolean {
  return err instanceof DiscordError && err.status === 404;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error';
}
