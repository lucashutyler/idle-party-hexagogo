import { BASE_GUILD_LIMITS, guildBankDay, guildLevelAt, guildLimits, guildPerkNeeds, guildPointsLeft, hallStylePerks } from '@idle-party-rpg/shared';
import type { GuildHallStyle, GuildHallStyles, GuildLevelRules, GuildLimits, GuildPerkStanding, MonsterTier, ServerGuildProgressMessage } from '@idle-party-rpg/shared';
import type { GuildData } from './GuildStore.js';
import { GUILD_LEADER_ONLY, NOT_IN_A_GUILD } from './GuildSystem.js';
import type { GuildSystem } from './GuildSystem.js';

export const ANOTHER_GUILD = 'You\'re not in that guild any more.';
export const PERK_COST_CHANGED = 'The cost of that perk has changed. Look at it again before you buy.';
export const NO_GUILD_LEVELS = 'There are no guild levels in this world.';

/** What guilds earn, the level it makes and the perks it buys. Without rules nothing is counted or changed. See docs/architecture/social.md → Guild levels. */
export class GuildLevels {
  constructor(private readonly guilds: GuildSystem, private readonly rules: () => GuildLevelRules | null, private readonly now: () => number = () => Date.now()) {}

  /** The level a won fight took the guild to, or null. Every one of its members among `fighters` earns. */
  addKills(guild: GuildData, fighters: readonly string[], tiers: readonly MonsterTier[]): number | null {
    return this.earn(guild, fighters, ({ killXp }) => tiers.reduce((sum, tier) => sum + (killXp[tier] ?? 0), 0));
  }

  addClear(guild: GuildData, party: readonly string[]): number | null {
    return this.earn(guild, party, ({ clearXp }) => clearXp);
  }

  /** Undefined while there are no guild levels. */
  levelOf(guild: GuildData): number | undefined {
    const rules = this.rules();
    return rules ? guildLevelAt(rules, guild.level?.xp ?? 0) : undefined;
  }

  limitsOf(guild: GuildData): GuildLimits {
    if (!guild.perks) return BASE_GUILD_LIMITS;
    const rules = this.rules();
    return rules ? guildLimits(rules, guild.perks) : BASE_GUILD_LIMITS;
  }

  /** The look the guild's hall has. Undefined for the room's own, also while the content lacks the chosen one. */
  hallStyleOf(guild: GuildData): GuildHallStyle | undefined {
    return guild.hallStyle === undefined ? undefined : this.ownedHallStyles(guild).find(({ id }) => id === guild.hallStyle);
  }

  /** Undefined in a world without looks for the hall. */
  hallStylesOf(guild: GuildData): GuildHallStyles | undefined {
    if (hallStylePerks(this.rules()).length === 0) return undefined;
    const chosen = this.hallStyleOf(guild)?.id;
    return { owned: this.ownedHallStyles(guild), ...(chosen === undefined ? {} : { chosen }) };
  }

  /** Leader only. Null goes back to the room's own look. */
  setHallStyle(leader: string, guildId: string, perkId: string | null): GuildData | string {
    const guild = this.guilds.getPlayerGuild(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId) return ANOTHER_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const style = this.ownedHallStyles(guild).find(({ id }) => id === perkId);
    if (perkId !== null && !style) return 'Your guild doesn\'t have that look.';
    if (this.hallStyleOf(guild)?.id === style?.id) return guild;
    if (style) guild.hallStyle = style.id;
    else delete guild.hallStyle;
    this.guilds.record(guild, { kind: 'hall_style', actor: leader, ...(style ? { detail: style.name } : {}) });
    return guild;
  }

  /** Leader only, and for good. */
  buy(leader: string, guildId: string, perkId: string, agreedCost: number): GuildData | string {
    const guild = this.guilds.getPlayerGuild(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId) return ANOTHER_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const rules = this.rules();
    if (!rules) return NO_GUILD_LEVELS;
    const perk = rules.perks.find(p => p.id === perkId);
    if (!perk) return 'That perk is gone.';
    if (guild.perks?.includes(perkId)) return 'Your guild already has that perk.';
    if (perk.cost !== agreedCost) return PERK_COST_CHANGED;
    const needs = guildPerkNeeds(rules, this.standing(guild, rules), perk);
    if (needs.length > 0) return `You can't buy that perk yet. ${needs.join('. ')}.`;
    guild.perks = [...(guild.perks ?? []), perkId];
    this.guilds.record(guild, { kind: 'perk', actor: leader, detail: perk.name });
    return guild;
  }

  /** Points left while they can get the guild a perk, otherwise 0. */
  spendablePoints(guild: GuildData): number {
    const rules = this.rules();
    if (!rules) return 0;
    const standing = this.standing(guild, rules);
    const canBuy = rules.perks.some(perk => !standing.owned.includes(perk.id) && guildPerkNeeds(rules, standing, perk).length === 0);
    return canBuy ? guildPointsLeft(rules, standing) : 0;
  }

  /** Null while there are no guild levels. */
  view(guild: GuildData, reader: string): ServerGuildProgressMessage | null {
    const rules = this.rules();
    if (!rules) return null;
    const standing = this.standing(guild, rules);
    const { level, owned } = standing;
    return {
      type: 'guild_progress',
      guildId: guild.info.id,
      level,
      xp: guild.level?.xp ?? 0,
      from: rules.levels[level - 2]?.xp ?? 0,
      next: rules.levels[level - 1]?.xp ?? null,
      points: guildPointsLeft(rules, standing),
      perks: rules.perks.map((perk) => {
        if (owned.includes(perk.id)) return { ...perk, owned: true };
        const needs = guildPerkNeeds(rules, standing, perk);
        return needs.length > 0 ? { ...perk, needs } : perk;
      }),
      earnedToday: this.today(guild).members.find(m => m.username === reader)?.xp ?? 0,
      memberDailyCap: rules.memberDailyCap,
    };
  }

  private ownedHallStyles({ perks = [] }: GuildData): GuildHallStyle[] {
    return hallStylePerks(this.rules()).filter(({ id }) => perks.includes(id)).map(({ id, name }) => ({ id, name }));
  }

  private earn(guild: GuildData, usernames: readonly string[], amountOf: (rules: GuildLevelRules) => number): number | null {
    const rules = this.rules();
    const amount = rules ? amountOf(rules) : 0;
    if (!rules || amount <= 0) return null;
    const { day, members } = this.today(guild);
    const earned = new Map(members.map(m => [m.username, m.xp]));
    let total = 0;
    for (const { username } of guild.members) {
      if (!usernames.includes(username)) continue;
      const before = earned.get(username) ?? 0;
      const gain = Math.min(amount, rules.memberDailyCap - before);
      if (gain <= 0) continue;
      earned.set(username, before + gain);
      total += gain;
    }
    if (total === 0) return null;
    const xp = guild.level?.xp ?? 0;
    const after = Math.min(Number.MAX_SAFE_INTEGER, xp + total);
    guild.level = { xp: after, today: { day, members: [...earned].map(([username, xp]) => ({ username, xp })) } };
    const reached = guildLevelAt(rules, after);
    if (reached <= guildLevelAt(rules, xp)) return null;
    this.guilds.record(guild, { kind: 'level', actor: guild.info.name, detail: String(reached) });
    return reached;
  }

  private standing(guild: GuildData, rules: GuildLevelRules): GuildPerkStanding {
    return { level: guildLevelAt(rules, guild.level?.xp ?? 0), owned: guild.perks ?? [] };
  }

  private today({ level }: GuildData): { day: number; members: readonly { username: string; xp: number }[] } {
    const day = guildBankDay(this.now());
    return level?.today?.day === day ? level.today : { day, members: [] };
  }
}
