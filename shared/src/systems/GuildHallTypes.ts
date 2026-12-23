import type { ItemStack } from './CraftingTypes.js';
import type { FloorPlan, HomeEdit, HomePlanDefinition, PlacedPiece } from './HomeTypes.js';
import type { ItemDefinition } from './ItemTypes.js';

/** A look for the guild hall. The id is its perk's, and its `guild-hall` picture's. */
export interface GuildHallStyle {
  id: string;
  name: string;
}

/** Whose copy of a guild hall the player stands in, a visitor from an allied guild included. */
export interface ClientGuildHall {
  guildId: string;
  name: string;
  tag?: string;
  /** Absent in a world without guild levels. */
  level?: number;
  style?: GuildHallStyle;
  /** Ids of the latest achievements, newest first. */
  achievements: string[];
  /** There is furniture to look at, or a floor the player can lay. */
  floor?: true;
}

export const GUILD_HALL_ACHIEVEMENTS = 3;

/** The looks a guild can pick from, for its members. */
export interface GuildHallStyles {
  owned: GuildHallStyle[];
  /** Absent while the hall looks as the map has it. */
  chosen?: string;
}

/** Null goes back to the room's own look. */
export interface ClientSetGuildHallStyleMessage {
  type: 'set_guild_hall_style';
  guildId: string;
  perkId: string | null;
}

/** The furnished floor of a guild hall, for whoever looks around in it. */
export interface GuildHallFloor {
  guildId: string;
  guildName: string;
  /** Id of the look the guild chose. */
  styleId?: string;
  /** Absent until a floor is laid, and when it isn't in the game any more. */
  plan?: FloorPlan;
  placed: PlacedPiece[];
  /** Only for members who may furnish the hall. */
  furnish?: GuildHallFurnishing;
}

export interface GuildHallFurnishing {
  stored: ItemStack[];
  /** Furniture in the guild bank. */
  bank: ItemStack[];
  /** Floors the room the party stands in has. */
  plans: HomePlanDefinition[];
  /** A floor was laid, also when it isn't in the game any more. */
  laid?: true;
  bankGold: number;
  /** What the member can still take from the bank today; null is no limit. */
  goldLeft: number | null;
  guildLevel: number;
}

/** From the hall itself, or from anywhere for members who may furnish it. */
export interface ClientRequestGuildHallFloorMessage {
  type: 'request_guild_hall_floor';
  guildId: string;
}

export interface ClientLayGuildHallFloorMessage {
  type: 'lay_guild_hall_floor';
  guildId: string;
  planId: string;
  /** What the player was shown. */
  seenPrice: number;
}

export type ClientEditGuildHallMessage = { type: 'edit_guild_hall'; guildId: string } & HomeEdit;

export interface ClientLeaveGuildHallFloorMessage {
  type: 'leave_guild_hall_floor';
}

export type ClientGuildHallFloorMessage =
  | ClientRequestGuildHallFloorMessage | ClientLayGuildHallFloorMessage | ClientEditGuildHallMessage | ClientLeaveGuildHallFloorMessage;

/** Sent to everyone who has it open when something there changes. */
export interface ServerGuildHallFloorMessage {
  type: 'guild_hall_floor';
  /** Null when the player can't look around there any more. */
  hall: GuildHallFloor | null;
  itemDefinitions?: Record<string, ItemDefinition>;
}
