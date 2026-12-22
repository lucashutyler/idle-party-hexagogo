import { readdir, rm } from 'fs/promises';
import path from 'path';
import type { GuildWarBattleLog, GuildWarMatchSummary, WarGuildRef } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from './JsonFiles.js';

export interface SavedRoomOwner {
  roomId: string;
  guild: WarGuildRef;
  /** Battle days in a row. */
  days: number;
}

export interface SavedWarStanding {
  guild: WarGuildRef;
  daysHeld: number;
  mostRooms: number;
}

/** One room on a day it was fought over or changed hands. */
export interface SavedWarResult {
  id: number;
  day: string;
  roomId: string;
  from?: WarGuildRef;
  to?: WarGuildRef;
  matches: GuildWarMatchSummary[];
}

export interface SavedGuildWar {
  /** Null while the world has no guild room. */
  nextAt: number | null;
  /** The day last settled and paid. The only record of that: no day is ever settled twice. */
  lastDay: string | null;
  /** Decides the next battle. Never leaves the server: whoever has it can work out the result. */
  seed: string;
  /** The battle whose holders without a team have been told. */
  warnedFor?: number;
  owners: SavedRoomOwner[];
  standings: SavedWarStanding[];
  /** Oldest first. */
  history: SavedWarResult[];
  nextId: number;
}

export interface GuildWarStore {
  /** Undefined when nothing has been saved. */
  load(): Promise<SavedGuildWar | undefined>;
  save(state: SavedGuildWar): Promise<void>;
  saveBattle(battle: GuildWarBattleLog): Promise<void>;
  loadBattle(id: string): Promise<GuildWarBattleLog | undefined>;
  /** Deletes every battle log but these. */
  keepBattles(ids: ReadonlySet<string>): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const WAR_DIR = path.resolve('data', 'guild-war');
const BATTLE_ID = /^[a-z0-9-]{1,80}$/;

export function isWarBattleId(id: string): boolean {
  return BATTLE_ID.test(id);
}

function isGuildRef(value: unknown): value is WarGuildRef {
  return isJsonObject(value) && typeof value.guildId === 'string' && typeof value.name === 'string';
}

function isOwner(value: unknown): value is SavedRoomOwner {
  return isJsonObject(value) && typeof value.roomId === 'string' && isGuildRef(value.guild) && Number.isFinite(value.days);
}

function isStanding(value: unknown): value is SavedWarStanding {
  return isJsonObject(value) && isGuildRef(value.guild) && Number.isFinite(value.daysHeld) && Number.isFinite(value.mostRooms);
}

function isMatch(value: unknown): value is GuildWarMatchSummary {
  return isJsonObject(value) && isGuildRef(value.a) && isGuildRef(value.b) && typeof value.winnerId === 'string';
}

function isResult(value: unknown): value is SavedWarResult {
  return isJsonObject(value)
    && Number.isSafeInteger(value.id)
    && typeof value.day === 'string'
    && typeof value.roomId === 'string'
    && (value.from === undefined || isGuildRef(value.from))
    && (value.to === undefined || isGuildRef(value.to))
    && Array.isArray(value.matches) && value.matches.every(isMatch);
}

function readList<T>(value: unknown, isReadable: (entry: unknown) => entry is T): T[] {
  return Array.isArray(value) ? value.filter(isReadable) : [];
}

export class JsonGuildWarStore implements GuildWarStore {
  private readonly file: string;
  private readonly battleDir: string;

  constructor(dir: string = WAR_DIR) {
    this.file = path.join(dir, 'state.json');
    this.battleDir = path.join(dir, 'battles');
  }

  /** A damaged file is moved aside and nobody holds a room, so the next save can't write over it. A failed read throws. */
  async load(): Promise<SavedGuildWar | undefined> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return undefined;
      if (!isJsonObject(value) || typeof value.seed !== 'string' || !Array.isArray(value.owners)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than the guild rooms'));
      }
      const history = readList(value.history, isResult);
      const nextId = history.reduce((next, { id }) => Math.max(next, id + 1), 1);
      return {
        nextAt: Number.isFinite(value.nextAt) ? value.nextAt as number : null,
        lastDay: typeof value.lastDay === 'string' ? value.lastDay : null,
        seed: value.seed,
        ...(Number.isFinite(value.warnedFor) ? { warnedFor: value.warnedFor as number } : {}),
        owners: value.owners.filter(isOwner),
        standings: readList(value.standings, isStanding),
        history,
        nextId: Number.isSafeInteger(value.nextId) ? Math.max(value.nextId as number, nextId) : nextId,
      };
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[GuildWarStore] Moved an unreadable file to ${aside}; nobody holds a guild room:`, err.cause);
      return undefined;
    }
  }

  async save(state: SavedGuildWar): Promise<void> {
    await writeJsonFileAtomic(this.file, state, { fsync: true });
  }

  async saveBattle(battle: GuildWarBattleLog): Promise<void> {
    await writeJsonFileAtomic(this.battleFile(battle.id), battle);
  }

  async loadBattle(id: string): Promise<GuildWarBattleLog | undefined> {
    if (!isWarBattleId(id)) return undefined;
    try {
      return await readJsonFile<GuildWarBattleLog>(this.battleFile(id));
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      console.error(`[GuildWarStore] Battle log ${id} can't be read:`, err.cause);
      return undefined;
    }
  }

  async keepBattles(ids: ReadonlySet<string>): Promise<void> {
    const files = await readdir(this.battleDir).catch(() => [] as string[]);
    for (const file of files) {
      if (!ids.has(path.basename(file, '.json'))) await rm(path.join(this.battleDir, file), { force: true });
    }
  }

  private battleFile(id: string): string {
    return path.join(this.battleDir, `${id}.json`);
  }
}
