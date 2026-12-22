import { GUILD_ACHIEVEMENTS } from '@idle-party-rpg/shared';
import type { GuildAchievementDefinition, GuildAchievementView, MonsterTier } from '@idle-party-rpg/shared';
import type { GuildData, GuildProgress } from './GuildStore.js';
import type { GuildSystem } from './GuildSystem.js';

/** Counts what guilds do together. Nothing here is worth anything in play. See docs/architecture/social.md → Guild achievements. */
export class GuildAchievements {
  constructor(
    private readonly guilds: GuildSystem,
    private readonly dungeonIds: () => readonly string[],
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Each returns the achievements it earned. */
  addKills(guild: GuildData, tiers: readonly MonsterTier[]): GuildAchievementDefinition[] {
    const progress = this.progressOf(guild);
    progress.kills += tiers.length;
    progress.bosses += tiers.filter(tier => tier === 'boss' || tier === 'raid').length;
    return this.award(guild);
  }

  addClear(guild: GuildData, dungeonId: string): GuildAchievementDefinition[] {
    const progress = this.progressOf(guild);
    progress.clears++;
    if (!progress.dungeons.includes(dungeonId)) progress.dungeons.push(dungeonId);
    return this.award(guild);
  }

  /** Marks what the guild has reached. What it earned before stays earned, whatever the goal is now. */
  award(guild: GuildData): GuildAchievementDefinition[] {
    if (!guild.progress) return [];
    const earned = GUILD_ACHIEVEMENTS.filter((def) => {
      if (guild.achievements?.some(a => a.id === def.id)) return false;
      const { progress, goal } = this.standing(guild, def);
      return goal > 0 && progress >= goal;
    });
    if (earned.length === 0) return [];
    guild.achievements = [...(guild.achievements ?? []), ...earned.map(({ id }) => ({ id, at: this.now() }))];
    for (const { id } of earned) this.guilds.record(guild, { kind: 'achievement', actor: guild.info.name, detail: id });
    return earned;
  }

  view(guild: GuildData): GuildAchievementView[] {
    return GUILD_ACHIEVEMENTS.map((def) => {
      const earnedAt = guild.achievements?.find(a => a.id === def.id)?.at;
      return { id: def.id, ...this.standing(guild, def), ...(earnedAt === undefined ? {} : { earnedAt }) };
    });
  }

  private standing({ progress }: GuildData, { measure, goal }: GuildAchievementDefinition): { progress: number; goal: number } {
    if (measure !== 'dungeons') return { progress: progress?.[measure] ?? 0, goal: goal ?? 0 };
    const current = this.dungeonIds();
    return { progress: current.filter(id => progress?.dungeons.includes(id)).length, goal: goal ?? current.length };
  }

  private progressOf(guild: GuildData): GuildProgress {
    guild.progress ??= { kills: 0, bosses: 0, clears: 0, dungeons: [] };
    return guild.progress;
  }
}
