export type GuildAchievementMeasure = 'kills' | 'bosses' | 'clears' | 'dungeons';

export interface GuildAchievementDefinition {
  id: string;
  name: string;
  description: string;
  measure: GuildAchievementMeasure;
  /** Null is every dungeon the game has now. */
  goal: number | null;
}

/** Ids are saved with each guild, so one never changes meaning. */
export const GUILD_ACHIEVEMENTS: readonly GuildAchievementDefinition[] = [
  { id: 'kills_1000', name: 'First Thousand', description: 'Defeat 1,000 monsters.', measure: 'kills', goal: 1_000 },
  { id: 'kills_10000', name: 'Monster Hunters', description: 'Defeat 10,000 monsters.', measure: 'kills', goal: 10_000 },
  { id: 'kills_100000', name: 'Scourge of Monsters', description: 'Defeat 100,000 monsters.', measure: 'kills', goal: 100_000 },
  { id: 'bosses_100', name: 'Giant Slayers', description: 'Defeat 100 bosses.', measure: 'bosses', goal: 100 },
  { id: 'bosses_1000', name: 'Bane of Bosses', description: 'Defeat 1,000 bosses.', measure: 'bosses', goal: 1_000 },
  { id: 'clears_1', name: 'Into the Dark', description: 'Clear a dungeon.', measure: 'clears', goal: 1 },
  { id: 'clears_50', name: 'Seasoned Delvers', description: 'Clear 50 dungeon runs.', measure: 'clears', goal: 50 },
  { id: 'clears_500', name: 'Masters of the Deep', description: 'Clear 500 dungeon runs.', measure: 'clears', goal: 500 },
  { id: 'dungeons_all', name: 'No Door Unopened', description: 'Clear every dungeon.', measure: 'dungeons', goal: null },
];

export interface GuildAchievementView {
  id: string;
  progress: number;
  goal: number;
  /** When it was earned. */
  earnedAt?: number;
}

export interface ClientRequestGuildAchievementsMessage {
  type: 'request_guild_achievements';
}

export interface ServerGuildAchievementsMessage {
  type: 'guild_achievements';
  guildId: string;
  achievements: GuildAchievementView[];
}
