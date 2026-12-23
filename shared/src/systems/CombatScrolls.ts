import { isBossTier } from './CombatScaling.js';
import type { ItemDefinition } from './ItemTypes.js';
import type { MonsterTier } from './MonsterTypes.js';

/** What a combat scroll does when a player uses it by hand in a fight. See docs/architecture/combat.md → Combat scrolls. */
export type CombatScrollEffect =
  | { kind: 'reset_skill' }
  | { kind: 'remove_dot' };

export type CombatScrollKind = CombatScrollEffect['kind'];

export const COMBAT_SCROLL_KINDS: readonly CombatScrollKind[] = ['reset_skill', 'remove_dot'];

export const COMBAT_SCROLL_LABELS: Record<CombatScrollKind, string> = {
  reset_skill: 'Makes one charging skill ready',
  remove_dot: 'Ends one poison or bleed',
};

export type CombatScrollRefusal =
  | 'over' | 'not_started' | 'easy_fight' | 'not_in_fight' | 'used' | 'fallen' | 'stunned'
  | 'target_gone' | 'pick_skill' | 'not_charging' | 'no_dot';

export const COMBAT_SCROLL_REFUSAL_TEXT: Record<CombatScrollRefusal, string> = {
  over: 'That fight is over.',
  not_started: 'The fight is only just starting. Try again.',
  easy_fight: 'Combat scrolls only work in dungeons and against bosses.',
  not_in_fight: "You aren't in this fight. You join the next one.",
  used: 'You can use only one combat scroll per fight.',
  fallen: "You can't use a scroll after falling in the fight.",
  stunned: "You can't use a scroll while stunned.",
  target_gone: 'That ally is no longer standing.',
  pick_skill: 'Pick a skill to make ready.',
  not_charging: 'No charging skill there to make ready.',
  no_dot: 'No poison or bleed there to end.',
};

const EXCLUSIVE_FIELDS = ['equipSlot', 'potion', 'elixir', 'teachesRecipeId', 'portal', 'rune', 'socketable', 'enchantment'] as const;

/** What is wrong with an item's `combatScroll` field, from untrusted input. */
export function combatScrollProblems(item: Partial<Record<keyof ItemDefinition, unknown>>): string[] {
  const scroll = item.combatScroll;
  if (scroll === undefined) return [];
  const kinds = COMBAT_SCROLL_KINDS.map(kind => `{kind:'${kind}'}`).join(' or ');
  const kind = typeof scroll === 'object' && scroll !== null && Object.keys(scroll).length === 1 ? (scroll as { kind?: unknown }).kind : undefined;
  if (!COMBAT_SCROLL_KINDS.some(known => known === kind)) return [`combatScroll must be ${kinds}, or left out.`];
  const others = EXCLUSIVE_FIELDS.filter(field => item[field]);
  return others.length > 0 ? [`can't be a combat scroll and have ${others.join(', ')} too.`] : [];
}

export function describeCombatScroll({ kind }: CombatScrollEffect): string {
  const what = kind === 'reset_skill'
    ? 'makes one charging skill ready at once, yours or an ally\'s'
    : 'ends the worst poison or bleed on you or an ally';
  return `In a dungeon or against a boss, ${what}. One scroll per fight`;
}

/** Whether scrolls work in a fight: any in a dungeon or against a timed boss, else one with a living boss or raid monster. */
export function combatScrollsWork(special: boolean, enemies: readonly { tier?: MonsterTier; hp: number; passive?: boolean }[]): boolean {
  return special || enemies.some(({ tier, hp, passive }) => hp > 0 && !passive && isBossTier(tier));
}
