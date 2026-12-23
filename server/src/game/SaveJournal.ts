import { rm } from 'fs/promises';
import path from 'path';
import type { GameStateStore, PlayerSaveData } from './GameStateStore.js';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from './JsonFiles.js';
import type { GuildWarStore, SavedGuildWar } from './GuildWarStore.js';
import type { GuildData, GuildStore } from './social/GuildStore.js';
import { mailboxesWithEntriesFrom } from './social/MailboxSystem.js';
import type { MailboxStore } from './social/MailboxStore.js';
import type { TradeStore } from './social/TradeStore.js';
import type { CommissionStore } from './social/CommissionStore.js';
import type { MarketStore, SavedMarket } from './social/MarketStore.js';
import type { Commission, MailboxEntry, TradeState } from '@idle-party-rpg/shared';

/** Files that must change together, written whole before any of them. See docs/architecture/persistence.md → Save journal. */
export interface SaveJournalEntry {
  guilds: GuildData[];
  players: PlayerSaveData[];
  mailboxes: { username: string; entries: MailboxEntry[] }[];
  /** Mailbox entries that went back to their sender: the file may still hold the old one. Absent in older journals. */
  sentBackIds?: string[];
  /** Absent in older journals, which leave the trades file alone. */
  trades?: TradeState[];
  /** Absent in older journals, which leave the commissions file alone. */
  commissions?: Commission[];
  /** Who holds the guild rooms and the day last paid. Absent when the file already has it. */
  guildWar?: SavedGuildWar;
  /** Lots for sale and the sales log. Absent when the file already has them, and in older journals. */
  market?: SavedMarket;
  /** Players renamed since the last pass, whose save under the old name goes once the new one is written. Absent when there are none. */
  renamed?: PlayerRename[];
}

export interface PlayerRename {
  from: string;
  to: string;
}

/** Left in place, a save under an old name would come back as a second player at the next start. `written` are the names just saved. */
export async function deleteRenamedSaves(store: GameStateStore, renames: readonly PlayerRename[], written: readonly string[]): Promise<void> {
  for (const { from } of renames) {
    const lookalikes = written.filter(name => name.toLowerCase() === from.toLowerCase());
    const isInUse = await Promise.all(lookalikes.map(async name => name === from || (await store.isSameSave?.(name, from) ?? false)));
    if (!isInUse.includes(true)) await store.delete(from);
  }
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
  stores: { guilds: Pick<GuildStore, 'save'>; players: GameStateStore; mailboxes: MailboxStore; trades?: Pick<TradeStore, 'save'>; commissions?: Pick<CommissionStore, 'save'>; guildWar?: Pick<GuildWarStore, 'save'>; market?: Pick<MarketStore, 'save'> },
): Promise<boolean> {
  const entry = await journal.load();
  if (!entry) return false;
  const journaled = new Map(entry.mailboxes.map(({ username, entries }) => [username, entries]));
  // The file may hold staff gifts delivered after the journal was written.
  await stores.mailboxes.save(mailboxesWithEntriesFrom(await stores.mailboxes.load(), journaled, new Set(entry.sentBackIds)));
  if (entry.trades) await stores.trades?.save(entry.trades);
  if (entry.commissions) await stores.commissions?.save(entry.commissions);
  if (entry.market) await stores.market?.save(entry.market);
  await stores.guilds.save(entry.guilds);
  if (entry.guildWar) await stores.guildWar?.save(entry.guildWar);
  await stores.players.saveAll(entry.players);
  if (entry.renamed) await deleteRenamedSaves(stores.players, entry.renamed, entry.players.map(player => player.username));
  await journal.clear();
  return true;
}
