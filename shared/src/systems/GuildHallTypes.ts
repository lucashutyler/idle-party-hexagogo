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
