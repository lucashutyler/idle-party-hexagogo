import type { GuildLevelRules, GuildPerkDefinition } from '@idle-party-rpg/shared';

export function perk(id: string, parts: Partial<GuildPerkDefinition> = {}): GuildPerkDefinition {
  return { id, name: `Perk ${id}`, description: 'More room.', level: 2, cost: 1, effect: { kind: 'bank_slots', amount: 10 }, ...parts };
}

/** Level 2 at 100, 3 at 300 and 4 at 1,000; 4 points in all. */
export const GUILD_LEVELS: GuildLevelRules = {
  killXp: { trash: 1, boss: 20 },
  clearXp: 50,
  memberDailyCap: 200,
  levels: [{ xp: 100 }, { xp: 300 }, { xp: 1_000, points: 2 }],
  perks: [perk('bank'), perk('dates', { level: 3, requires: ['bank'], effect: { kind: 'event_slots', amount: 2 } }), perk('vault', { level: 4, cost: 3 })],
};
