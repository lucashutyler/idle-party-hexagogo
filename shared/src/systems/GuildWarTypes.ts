import type { DefendableRoom } from '../hex/DefendableRoom.js';
import type { ClassName } from './CharacterStats.js';
import type { WarLogLine } from './GuildWarBracket.js';
import type { ItemDefinition } from './ItemTypes.js';
import type { PartyGridPosition } from './SocialTypes.js';

export const MAX_WAR_FIGHTERS = 5;
/** How long a match's full log can be read. */
export const GUILD_WAR_LOG_KEEP_DAYS = 14;
export const GUILD_WAR_HISTORY_PAGE = 50;
/** The sender of a room's reward, in mail and the bank's history; the space keeps it from being anyone's username. */
export const GUILD_WAR_SENDER = 'Guild rooms';

export interface WarFighterSlot {
  username: string;
  position: PartyGridPosition;
}

export interface WarFighter extends WarFighterSlot {
  className: ClassName;
  level: number;
}

/** What is saved keeps the name and tag of the time; players are shown today's. The guild can be gone by now. */
export interface WarGuildRef {
  guildId: string;
  name: string;
  tag?: string;
}

export interface WarLineup {
  guild: WarGuildRef;
  fighters: WarFighter[];
}

/** A guild room the player has found, for the map. Without `owner`, nobody holds it. */
export interface GuildWarRoomMark {
  roomId: string;
  owner?: WarGuildRef;
  /** Someone is attacking. Only known once teams lock. */
  contested?: true;
}

export interface GuildWarRoomView {
  roomId: string;
  mapId: string;
  name: string;
  reward: DefendableRoom;
  owner?: WarGuildRef;
  /** Battle days the owner has held it without a break. */
  days?: number;
  /** The reader's guild's team. Absent when it has none here. */
  team?: WarFighterSlot[];
  /** Only for a reader who can pick teams: ready members who can't fight here, and why. */
  cannotFight?: { username: string; reason: string }[];
  /** Once teams lock: who defends and who attacks. */
  defenders?: WarLineup;
  attackers?: WarLineup[];
}

export interface GuildWarMemberView {
  username: string;
  className: ClassName;
  level: number;
}

export interface ServerGuildWarMessage {
  type: 'guild_war';
  /** Null while the world has no guild room. */
  nextAt: number | null;
  lockAt: number | null;
  locked: boolean;
  /** 0 means no limit. */
  maxRoomsPerGuild: number;
  minMemberHours: number;
  minFighterLevel: number;
  minGuildMembers: number;
  /** Only the ones the reader has found. */
  rooms: GuildWarRoomView[];
  /** The items the rooms pay. */
  itemDefinitions: Record<string, ItemDefinition>;
  /** Absent without a guild. */
  guild?: {
    guildId: string;
    ready: boolean;
    canAssign: boolean;
    /** Rooms held and attacked, added together. */
    roomsUsed: number;
    /** Members who are ready to fight. */
    members: GuildWarMemberView[];
  };
}

export interface GuildWarMatchSummary {
  /** Reads the log while it is kept. */
  battleId?: string;
  /** Null for the match against the holder. */
  round: number | null;
  a: WarGuildRef;
  b: WarGuildRef;
  winnerId: string;
}

/** One room on one day. */
export interface GuildWarHistoryEntry {
  id: number;
  /** The battle's UTC day, `YYYY-MM-DD`. */
  day: string;
  /** Absent for a room the reader hasn't found. */
  room?: { roomId: string; name: string };
  /** Who held it before and after. */
  from?: WarGuildRef;
  to?: WarGuildRef;
  /** Only for the guilds that fought. */
  matches?: GuildWarMatchSummary[];
}

/** For the World Manager: who holds what on this server, and the last day's results. */
export interface GuildWarAdminStatus {
  nextAt: number | null;
  lastDay: string | null;
  owners: { roomId: string; guild: WarGuildRef; days: number }[];
  results: { roomId: string; from?: WarGuildRef; to?: WarGuildRef; fights: number }[];
}

export interface GuildWarStanding {
  guild: WarGuildRef;
  /** Held now. */
  rooms: number;
  mostRooms: number;
  /** One for each room on each battle day. */
  daysHeld: number;
}

export interface ServerGuildWarHistoryMessage {
  type: 'guild_war_history';
  /** The room asked for; without it, the reader's own guild. */
  roomId?: string;
  before?: number;
  /** Newest first. */
  entries: GuildWarHistoryEntry[];
  more: boolean;
  leaderboard: GuildWarStanding[];
}

/** `GET /api/guild-war/battles/:id` */
export interface GuildWarBattleLog {
  id: string;
  day: string;
  round: number | null;
  a: WarLineup;
  b: WarLineup;
  winnerId: string;
  reason: 'wipe' | 'time' | 'draw';
  /** The fight itself had no winner: both fell together, or time ran out with equal health. */
  undecided?: true;
  durationMs: number;
  log: WarLogLine[];
}

export interface ClientRequestGuildWarMessage {
  type: 'request_guild_war';
}

export interface ClientSetGuildWarReadyMessage {
  type: 'set_guild_war_ready';
  ready: boolean;
}

/** The whole team for a room. Nobody clears it. */
export interface ClientSetGuildWarTeamMessage {
  type: 'set_guild_war_team';
  roomId: string;
  fighters: WarFighterSlot[];
}

export interface ClientRequestGuildWarHistoryMessage {
  type: 'request_guild_war_history';
  roomId?: string;
  /** Entries older than this id. */
  before?: number;
}

export type ClientGuildWarMessage =
  | ClientRequestGuildWarMessage
  | ClientSetGuildWarReadyMessage
  | ClientSetGuildWarTeamMessage
  | ClientRequestGuildWarHistoryMessage;
