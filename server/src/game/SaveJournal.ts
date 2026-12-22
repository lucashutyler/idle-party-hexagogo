import { rm } from 'fs/promises';
import path from 'path';
import type { GameStateStore, PlayerSaveData } from './GameStateStore.js';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from './JsonFiles.js';
import type { GuildData, GuildStore } from './social/GuildStore.js';
import { mailboxesWithEntriesFrom } from './social/MailboxSystem.js';
import type { MailboxStore } from './social/MailboxStore.js';
import type { MailboxEntry } from '@idle-party-rpg/shared';

/** Files that must change together, written whole before any of them. See docs/architecture/persistence.md → Save journal. */
export interface SaveJournalEntry {
  guilds: GuildData[];
  players: PlayerSaveData[];
  mailboxes: { username: string; entries: MailboxEntry[] }[];
}

export interface SaveJournalStore {
  /** Undefined unless a save pass was cut short. */
  load(): Promise<SaveJournalEntry | undefined>;
  save(entry: SaveJournalEntry): Promise<void>;
  clear(): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const JOURNAL_FILE = path.resolve('data', 'save-journal', 'journal.json');

export class JsonSaveJournalStore implements SaveJournalStore {
  constructor(private readonly file: string = JOURNAL_FILE) {}

  async load(): Promise<SaveJournalEntry | undefined> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return undefined;
      if (!isJsonObject(value) || !Array.isArray(value.guilds) || !Array.isArray(value.players) || !Array.isArray(value.mailboxes)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a save journal'));
      }
      return value as unknown as SaveJournalEntry;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[SaveJournal] Moved an unreadable file to ${aside}; the save files are used as they are:`, err.cause);
      return undefined;
    }
  }

  async save(entry: SaveJournalEntry): Promise<void> {
    await writeJsonFileAtomic(this.file, entry, { fsync: true });
  }

  async clear(): Promise<void> {
    await rm(this.file, { force: true });
  }
}

/** Finishes a save pass that was cut short. Run before anything is loaded; running it twice changes nothing. */
export async function replaySaveJournal(
  journal: SaveJournalStore,
  stores: { guilds: Pick<GuildStore, 'save'>; players: GameStateStore; mailboxes: MailboxStore },
): Promise<boolean> {
  const entry = await journal.load();
  if (!entry) return false;
  const journaled = new Map(entry.mailboxes.map(({ username, entries }) => [username, entries]));
  // The file may hold staff gifts delivered after the journal was written.
  await stores.mailboxes.save(mailboxesWithEntriesFrom(await stores.mailboxes.load(), journaled));
  await stores.guilds.save(entry.guilds);
  await stores.players.saveAll(entry.players);
  await journal.clear();
  return true;
}
