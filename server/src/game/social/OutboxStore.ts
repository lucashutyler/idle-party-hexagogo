import path from 'path';
import type { NotificationEntry, OutboundChannel } from '@idle-party-rpg/shared';
import { OUTBOUND_CHANNELS } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

/** What one player's next summary on one channel will hold. */
export interface WaitingDigest {
  username: string;
  channel: OutboundChannel;
  /** When the first of these came in. */
  since: number;
  entries: NotificationEntry[];
  /** Older ones dropped to keep `entries` short. */
  missed: number;
}

/** Channels with a limit for each player and one for everyone together. */
export type MeteredChannel = 'email' | 'discord';

export interface SentMessage {
  username: string;
  at: number;
}

export interface OutboxState {
  waiting: WaitingDigest[];
  /** Notification emails sent in the last day, for the limits. */
  emails: SentMessage[];
  /** The same for Discord. Absent in files from before there was Discord. */
  discord?: SentMessage[];
}

export interface OutboxStore {
  load(): Promise<OutboxState>;
  save(state: OutboxState): Promise<void>;
}

const OUTBOX_FILE = path.resolve('data', 'notifications', 'outbox.json');

/** Waiting summaries in data/notifications/outbox.json. */
export class JsonOutboxStore implements OutboxStore {
  constructor(private readonly file: string = OUTBOX_FILE) {}

  /** A damaged file is moved aside and nothing waits, so the next save can't write over it. */
  async load(): Promise<OutboxState> {
    try {
      return readState(this.file, await readJsonFile<unknown>(this.file));
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[OutboxStore] Moved an unreadable file to ${aside}; starting with no waiting summaries:`, err.cause);
      return { waiting: [], emails: [] };
    }
  }

  async save(state: OutboxState): Promise<void> {
    await writeJsonFileAtomic(this.file, state, { fsync: true });
  }
}

function readState(file: string, value: unknown): OutboxState {
  if (value === undefined) return { waiting: [], emails: [] };
  if (!isJsonObject(value) || !Array.isArray(value.waiting) || !Array.isArray(value.emails)) {
    throw new UnreadableDataFileError(file, new Error('it holds something other than an outbox'));
  }
  return {
    waiting: value.waiting.filter(isWaitingDigest),
    emails: value.emails.filter(isSentMessage),
    ...(Array.isArray(value.discord) ? { discord: value.discord.filter(isSentMessage) } : {}),
  };
}

function isWaitingDigest(value: unknown): value is WaitingDigest {
  return isJsonObject(value)
    && typeof value.username === 'string'
    && (OUTBOUND_CHANNELS as readonly unknown[]).includes(value.channel)
    && typeof value.since === 'number'
    && typeof value.missed === 'number'
    && Array.isArray(value.entries)
    && value.entries.every(isEntry);
}

function isEntry(value: unknown): value is NotificationEntry {
  return isJsonObject(value) && [value.id, value.eventKey, value.title, value.body].every(part => typeof part === 'string');
}

function isSentMessage(value: unknown): value is SentMessage {
  return isJsonObject(value) && typeof value.username === 'string' && typeof value.at === 'number';
}
