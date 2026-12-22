import { GUILD_WAR_HISTORY_PAGE } from '@idle-party-rpg/shared';
import type {
  GuildWarBattleLog, GuildWarHistoryEntry, GuildWarRoomMark, GuildWarRoomView, GuildWarStanding, ItemDefinition, ServerGuildWarHistoryMessage, ServerGuildWarMessage, WarLineup,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { NOT_A_GUILD_ROOM, refOf } from './GuildWar.js';
import type { GuildWar } from './GuildWar.js';
import type { GuildWarStore, SavedWarResult } from './GuildWarStore.js';
import type { PlayerSession } from './PlayerSession.js';
import type { GuildData } from './social/GuildStore.js';
import type { GuildSystem } from './social/GuildSystem.js';

const STANDINGS_SHOWN = 50;

export interface GuildWarViewDeps {
  war: GuildWar;
  guilds: GuildSystem;
  content: Pick<ContentStore, 'getItem'>;
  session: (username: string) => PlayerSession | undefined;
  store?: Pick<GuildWarStore, 'loadBattle'>;
}

/** What each player may see of the guild rooms: only the ones they have found, and other guilds' teams only once teams lock. */
export class GuildWarViews {
  constructor(private readonly deps: GuildWarViewDeps) {}

  marksFor(username: string): GuildWarRoomMark[] | undefined {
    const { war } = this.deps;
    if (!war.enabled) return undefined;
    return this.foundRooms(username).map(({ id }) => {
      const owner = war.ownerOf(id)?.guild;
      return { roomId: id, ...(owner ? { owner } : {}), ...(war.isLocked() && this.attackersOf(id).length > 0 ? { contested: true as const } : {}) };
    });
  }

  roomsFor(username: string): ServerGuildWarMessage {
    const { war, guilds, content } = this.deps;
    const { maxRoomsPerGuild, minMemberHours, minFighterLevel, minGuildMembers } = war.settings;
    const guild = guilds.getPlayerGuild(username);
    const canAssign = !!guild && guilds.allows(guild, username, 'war');
    const rooms = this.foundRooms(username).map(room => this.roomView(room, guild, canAssign));
    const itemDefinitions: Record<string, ItemDefinition> = {};
    for (const { itemId } of rooms.flatMap(room => room.reward.items ?? [])) {
      const def = content.getItem(itemId);
      if (def) itemDefinitions[itemId] = def;
    }
    return {
      type: 'guild_war',
      nextAt: war.data.nextAt,
      lockAt: war.lockAt,
      locked: war.isLocked(),
      maxRoomsPerGuild,
      minMemberHours,
      minFighterLevel,
      minGuildMembers,
      rooms,
      itemDefinitions,
      ...(guild ? {
        guild: {
          guildId: guild.info.id,
          ready: guild.members.some(m => m.username === username && m.warReady),
          canAssign,
          roomsUsed: war.roomsUsed(guild).size,
          members: this.readyMembers(guild).flatMap((name) => {
            const session = this.deps.session(name);
            const className = session?.getClassName();
            return session && className ? [{ username: name, className, level: session.getLevel() }] : [];
          }),
        },
      } : {}),
    };
  }

  /** A room's changes of hands, for anyone who has found it; or everything the reader's guild took part in. */
  historyFor(username: string, roomId?: string, before?: number): ServerGuildWarHistoryMessage | string {
    const { war, guilds } = this.deps;
    if (roomId !== undefined && !war.hasFound(username, roomId)) return NOT_A_GUILD_ROOM;
    const guildId = guilds.getPlayerGuild(username)?.info.id;
    const matching = war.data.history.filter(result => (before === undefined || result.id < before)
      && (roomId === undefined
        ? guildId !== undefined && involves(result, guildId)
        : result.roomId === roomId && result.from?.guildId !== result.to?.guildId));
    return {
      type: 'guild_war_history',
      ...(roomId !== undefined ? { roomId } : {}),
      ...(before !== undefined ? { before } : {}),
      entries: matching.slice(-GUILD_WAR_HISTORY_PAGE).reverse().map(result => this.historyEntry(result, username, guildId)),
      more: matching.length > GUILD_WAR_HISTORY_PAGE,
      leaderboard: this.leaderboard(),
    };
  }

  /** Undefined unless the reader is in a guild that fought for that room that day. */
  async battleFor(username: string, battleId: string): Promise<GuildWarBattleLog | undefined> {
    const { war, guilds, store } = this.deps;
    const guildId = guilds.getPlayerGuild(username)?.info.id;
    const result = war.data.history.find(r => r.matches.some(m => m.battleId === battleId));
    return result && guildId && fought(result, guildId) ? store?.loadBattle(battleId) : undefined;
  }

  private foundRooms(username: string): WorldTileDefinition[] {
    const session = this.deps.session(username);
    return session ? [...this.deps.war.rooms.values()].filter(room => session.isTileIdUnlocked(room.id)) : [];
  }

  private roomView(room: WorldTileDefinition, guild: GuildData | null, canAssign: boolean): GuildWarRoomView {
    const { war, guilds } = this.deps;
    const owner = war.ownerOf(room.id);
    const team = guild?.warTeams?.[room.id];
    const holder = war.isLocked() && owner ? guilds.getGuild(owner.guild.guildId) : undefined;
    const defenders = holder ? war.lineup(holder, room.id) : [];
    return {
      roomId: room.id,
      mapId: room.mapId,
      name: war.roomName(room),
      reward: room.defendable!,
      ...(owner ? { owner: owner.guild, days: owner.days } : {}),
      ...(team ? { team } : {}),
      ...(guild && canAssign ? {
        cannotFight: this.readyMembers(guild).flatMap((username) => {
          const reason = war.fighterRefusal(guild, username, room.id);
          return reason ? [{ username, reason }] : [];
        }),
      } : {}),
      ...(holder && defenders.length > 0 ? { defenders: { guild: refOf(holder), fighters: defenders } } : {}),
      ...(war.isLocked() ? { attackers: this.attackersOf(room.id) } : {}),
    };
  }

  private attackersOf(roomId: string): WarLineup[] {
    const { war, guilds } = this.deps;
    const ownerId = war.ownerOf(roomId)?.guild.guildId;
    return guilds.getAll().flatMap((guild) => {
      if (guild.info.id === ownerId || !guild.warTeams?.[roomId]) return [];
      const fighters = war.lineup(guild, roomId);
      return fighters.length > 0 ? [{ guild: refOf(guild), fighters }] : [];
    });
  }

  private readyMembers(guild: GuildData): string[] {
    return guild.members.filter(m => m.warReady).map(m => m.username);
  }

  private historyEntry(result: SavedWarResult, username: string, guildId: string | undefined): GuildWarHistoryEntry {
    const { id, day, roomId, from, to, matches } = result;
    const name = this.deps.war.roomNameFor(username, roomId);
    return {
      id,
      day,
      ...(name ? { room: { roomId, name } } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(guildId && fought(result, guildId) ? { matches } : {}),
    };
  }

  /** The most days held and the most rooms at once, in one list. */
  private leaderboard(): GuildWarStanding[] {
    const { data } = this.deps.war;
    const rooms = new Map<string, number>();
    for (const { guild } of data.owners) rooms.set(guild.guildId, (rooms.get(guild.guildId) ?? 0) + 1);
    const all = data.standings.map(({ guild, daysHeld, mostRooms }) => ({ guild, daysHeld, mostRooms, rooms: rooms.get(guild.guildId) ?? 0 }));
    const top = (by: (s: GuildWarStanding) => number) => [...all].sort((a, b) => by(b) - by(a)).slice(0, STANDINGS_SHOWN);
    return [...new Set([...top(s => s.daysHeld), ...top(s => s.rooms), ...top(s => s.mostRooms)])];
  }
}

function fought({ matches }: SavedWarResult, guildId: string): boolean {
  return matches.some(({ a, b }) => a.guildId === guildId || b.guildId === guildId);
}

function involves(result: SavedWarResult, guildId: string): boolean {
  return result.from?.guildId === guildId || result.to?.guildId === guildId || fought(result, guildId);
}
