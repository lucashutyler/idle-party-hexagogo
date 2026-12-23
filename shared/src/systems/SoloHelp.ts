import type { ClassName } from './CharacterStats.js';
import { wholeRuleProblems } from './FieldChecks.js';
import type { WholeRuleInfo } from './FieldChecks.js';

/** The percent of the level gap a lone fighter of each class is spared. See docs/architecture/combat.md → Solo help. */
export interface SoloHelpRules {
  knightPercent?: number;
  archerPercent?: number;
  priestPercent?: number;
  magePercent?: number;
  bardPercent?: number;
}

/** Below 100, so that a monster above the fighter always keeps some of its advantage. */
export const MAX_SOLO_HELP_PERCENT = 75;
/** Help is whole against monsters up to this many levels above. */
export const SOLO_HELP_FULL_LEVELS = 5;
/** And gone from this many. */
export const SOLO_HELP_LAST_LEVEL = 10;

const RULE_OF_CLASS: Readonly<Record<ClassName, keyof SoloHelpRules>> = {
  Knight: 'knightPercent', Archer: 'archerPercent', Priest: 'priestPercent', Mage: 'magePercent', Bard: 'bardPercent',
};

function infoFor(className: ClassName): WholeRuleInfo {
  return { label: `${className} (percent)`, min: 0, max: MAX_SOLO_HELP_PERCENT, whenAbsent: 0, description: `How much of the level gap a lone ${className} is spared.` };
}

/** Every number with its bounds, for the checks, the World Manager form and the MCP schema. All are whole. */
export const SOLO_HELP_RULE_INFO: Readonly<Record<keyof SoloHelpRules, WholeRuleInfo>> = {
  knightPercent: infoFor('Knight'), archerPercent: infoFor('Archer'), priestPercent: infoFor('Priest'), magePercent: infoFor('Mage'), bardPercent: infoFor('Bard'),
};

export const SOLO_HELP_RULE_KEYS = Object.keys(SOLO_HELP_RULE_INFO) as (keyof SoloHelpRules)[];

export function soloHelpProblems(raw: unknown): string[] {
  const problems = wholeRuleProblems(raw, SOLO_HELP_RULE_INFO);
  if (problems.length > 0) return problems;
  return SOLO_HELP_RULE_KEYS.some(key => ((raw as SoloHelpRules)[key] ?? 0) > 0) ? [] : ['set at least one class above 0.'];
}

export function soloHelpPercent(rules: SoloHelpRules | null | undefined, className: ClassName | undefined): number {
  return (rules && className && rules[RULE_OF_CLASS[className]]) || 0;
}

/** A level gap multiplier, for damage dealt or taken, with help taken off its distance from 1. */
export function helpedGap(gap: number, percent: number, levelsAbove: number): number {
  if (levelsAbove <= 0) return gap;
  const fade = Math.min(1, Math.max(0, (SOLO_HELP_LAST_LEVEL - levelsAbove) / (SOLO_HELP_LAST_LEVEL - SOLO_HELP_FULL_LEVELS)));
  return 1 + (gap - 1) * (1 - percent / 100 * fade);
}
