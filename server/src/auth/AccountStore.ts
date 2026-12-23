import { writeFile, rename, mkdir } from 'fs/promises';
import { randomUUID } from 'crypto';
import path from 'path';
import type { AdminRole } from './AdminRoles.js';
import { BLOCKED_NAME_REFUSAL, hasBlockedTerm } from './nameFilter.js';
import { isReservedUsername, isStoreFileName, looksLikeStaffName } from './reservedUsernames.js';
import { UnreadableDataFileError, displayPath, readJsonFile } from '../game/JsonFiles.js';

export interface SessionRecord {
  deviceToken: string;
  ip: string;
  userAgent: string;
  timestamp: string;
}

export interface Account {
  email: string;
  username: string | null;
  verified: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  deactivated?: boolean;
  reactivationRequest?: string;
  sessionHistory?: SessionRecord[];
  /**
   * Admin role granted from the dashboard by a super admin. Absent = no admin access.
   * Emails in ADMIN_EMAILS are super admins regardless of this field — see AdminRoles.ts.
   */
  role?: AdminRole;
  /** May send in themes. Set by staff; absent = no. */
  themeAuthor?: true;
  /** Names the account in unsubscribe links, so they hold no email address or name. */
  mailId?: string;
  emailProblem?: EmailProblem;
  discord?: DiscordLink;
}

/** The Discord account notifications go to. No access token is ever kept. */
export interface DiscordLink {
  /** Discord's id for the person. Never shown to anyone. */
  id: string;
  name: string;
  linkedAt: string;
  /** The direct message with them, once a message has got through. */
  channelId?: string;
  problem?: DiscordProblem;
}

/** Why Discord doesn't deliver to someone. */
export interface DiscordProblem {
  kind: 'refused' | 'no_shared_server';
  at: string;
}

/** Why notification emails to an account stopped. Sign-in emails still go out. */
export interface EmailProblem {
  kind: 'bounce' | 'complaint';
  at: string;
}

interface AccountsData {
  [email: string]: Account;
}

const DATA_DIR = path.resolve('data');
export const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
export const RESERVED_NAME_REFUSAL = 'That name is reserved';

export class AccountStore {
  // Only setUsername may change a username: accounts are handed out live, and this index would go stale.
  private accountsByLowerUsername = new Map<string, Account>();
  // Without a prototype, so an address like "__proto__" or "constructor" finds no account.
  private accounts: AccountsData = Object.create(null);
  private writeQueue: Promise<void> = Promise.resolve();

  /** Starts empty only when there is no file; a damaged one throws, so new sign-ins can't claim existing names. */
  async load(): Promise<void> {
    let saved: AccountsData | null | undefined;
    try {
      saved = await readJsonFile<AccountsData | null>(ACCOUNTS_FILE);
    } catch (err) {
      if (err instanceof UnreadableDataFileError) {
        console.error(`[AccountStore] ${displayPath(err.file)} is unreadable. Refusing to start so accounts aren't replaced. Restore it from a backup, then restart.`, err.cause);
      }
      throw err;
    }
    this.accounts = Object.assign(Object.create(null), saved);
    if (saved !== undefined) console.log(`[AccountStore] Loaded ${Object.keys(this.accounts).length} accounts`);
    this.rebuildUsernameIndex();
    for (const account of Object.values(this.accounts)) {
      if (account?.username && isStoreFileName(account.username)) {
        console.error(`[AccountStore] "${account.email}" holds the reserved name "${account.username}" and can't connect until it is renamed`);
      }
    }
  }

  /** Writes run one at a time: they share a temp file, and an overlapping rename would fail. */
  save(): Promise<void> {
    this.writeQueue = this.writeQueue.then(() => this.writeNow(), () => this.writeNow());
    return this.writeQueue;
  }

  private async writeNow(): Promise<void> {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = ACCOUNTS_FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(this.accounts, null, 2), 'utf-8');
    await rename(tmp, ACCOUNTS_FILE);
  }

  findByEmail(email: string): Account | null {
    return this.accounts[email.toLowerCase()] ?? null;
  }

  getAllAccounts(): Account[] {
    return Object.values(this.accounts);
  }

  getAllUsernames(): string[] {
    return Object.values(this.accounts)
      .map(a => a.username)
      .filter((u): u is string => u !== null);
  }

  findByUsername(username: string): Account | null {
    return this.accountsByLowerUsername.get(username.toLowerCase()) ?? null;
  }

  async createAccount(email: string): Promise<Account> {
    const key = email.toLowerCase();
    if (this.accounts[key]) {
      return this.accounts[key];
    }
    const account: Account = {
      email: key,
      username: null,
      verified: false,
      createdAt: new Date().toISOString(),
      lastActiveAt: null,
    };
    this.accounts[key] = account;
    await this.save();
    console.log(`[AccountStore] Created account for "${key}"`);
    return account;
  }

  async setVerified(email: string): Promise<void> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return;
    account.verified = true;
    await this.save();
  }

  async setUsername(email: string, username: string): Promise<{ success: boolean; error?: string }> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return { success: false, error: 'Account not found' };

    if (isReservedUsername(username)) return { success: false, error: RESERVED_NAME_REFUSAL };
    if (looksLikeStaffName(username) && account.username !== username) return { success: false, error: RESERVED_NAME_REFUSAL };
    if (hasBlockedTerm(username) && account.username !== username) return { success: false, error: BLOCKED_NAME_REFUSAL };

    // Check uniqueness (case-insensitive)
    const existing = this.findByUsername(username);
    if (existing && existing.email !== email.toLowerCase()) {
      return { success: false, error: 'Username is already taken' };
    }

    if (!account.username) account.lastActiveAt ??= new Date().toISOString();
    account.username = username;
    this.rebuildUsernameIndex();
    await this.save();
    console.log(`[AccountStore] Set username "${username}" for "${email}"`);
    return { success: true };
  }

  getOldUsername(email: string): string | null {
    return this.accounts[email.toLowerCase()]?.username ?? null;
  }

  async updateLastActive(username: string): Promise<void> {
    const account = this.findByUsername(username);
    if (!account) return;
    account.lastActiveAt = new Date().toISOString();
    await this.save();
  }

  async addSessionRecord(email: string, record: SessionRecord): Promise<void> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return;
    if (!account.sessionHistory) account.sessionHistory = [];
    account.sessionHistory.push(record);
    if (account.sessionHistory.length > 10) {
      account.sessionHistory = account.sessionHistory.slice(-10);
    }
    await this.save();
  }

  async setDeactivated(email: string, deactivated: boolean): Promise<void> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return;
    account.deactivated = deactivated;
    if (!deactivated) {
      delete account.reactivationRequest;
    }
    await this.save();
  }

  /** Grant or clear an account's admin role. Passing null removes admin access entirely. */
  async setRole(email: string, role: AdminRole | null): Promise<void> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return;
    if (role) account.role = role;
    else delete account.role;
    await this.save();
    console.log(`[AccountStore] Set role "${role ?? 'none'}" for "${account.email}"`);
  }

  /** Returns whether the account exists. */
  async setThemeAuthor(email: string, allowed: boolean): Promise<boolean> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return false;
    if (allowed) account.themeAuthor = true;
    else delete account.themeAuthor;
    await this.save();
    return true;
  }

  async setReactivationRequest(email: string, text: string): Promise<void> {
    const account = this.accounts[email.toLowerCase()];
    if (!account) return;
    account.reactivationRequest = text;
    await this.save();
  }

  /** The account's `mailId`, made and saved the first time it is asked for. */
  async mailIdFor(account: Account): Promise<string> {
    if (!account.mailId) {
      account.mailId = randomUUID();
      await this.save();
    }
    return account.mailId;
  }

  findByMailId(mailId: string): Account | null {
    return Object.values(this.accounts).find(account => account?.mailId === mailId) ?? null;
  }

  /** Notes that mail to this address fails or was marked as spam. False when there is no such account. */
  async setEmailProblem(email: string, kind: EmailProblem['kind']): Promise<boolean> {
    const account = this.findByEmail(email);
    if (!account) return false;
    account.emailProblem = { kind, at: new Date().toISOString() };
    await this.save();
    return true;
  }

  async clearEmailProblem(email: string): Promise<void> {
    const account = this.findByEmail(email);
    if (!account?.emailProblem) return;
    delete account.emailProblem;
    await this.save();
  }

  /** One Discord account belongs to one account here. The checks and the change are one step, so two links at once can't both pass. */
  async linkDiscord(email: string, { id, name }: Pick<DiscordLink, 'id' | 'name'>): Promise<'linked' | 'taken' | 'suspended'> {
    const account = this.findByEmail(email);
    if (!account || account.deactivated) return 'suspended';
    if (Object.values(this.accounts).some(other => other !== account && other?.discord?.id === id)) return 'taken';
    const before = account.discord;
    const working = before?.id === id && !before.problem ? before.channelId : undefined;
    account.discord = { id, name, linkedAt: new Date().toISOString(), ...(working ? { channelId: working } : {}) };
    await this.save();
    return 'linked';
  }

  async clearDiscord(email: string): Promise<void> {
    const account = this.findByEmail(email);
    if (!account) return;
    delete account.discord;
    await this.save();
  }

  /** Does nothing when the account is no longer linked to `discordId`. */
  async updateDiscord(email: string, discordId: string, change: (link: DiscordLink) => DiscordLink): Promise<void> {
    const account = this.findByEmail(email);
    if (account?.discord?.id !== discordId) return;
    account.discord = change(account.discord);
    await this.save();
  }

  isDeactivated(email: string): boolean {
    return this.accounts[email.toLowerCase()]?.deactivated === true;
  }

  private rebuildUsernameIndex(): void {
    this.accountsByLowerUsername.clear();
    for (const account of Object.values(this.accounts)) {
      // A file that holds something other than accounts must still load.
      const username: unknown = account?.username;
      if (typeof username !== 'string') continue;
      const key = username.toLowerCase();
      // keep-first: a file that repeats a name must keep resolving it to the earliest account.
      if (!this.accountsByLowerUsername.has(key)) this.accountsByLowerUsername.set(key, account);
    }
  }
}
