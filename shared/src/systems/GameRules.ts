import { economyProblems } from './Economy.js';
import type { EconomyRules } from './Economy.js';
import { hasKey, isFields } from './FieldChecks.js';
import { guildLevelsProblems } from './GuildLevels.js';
import type { GuildLevelRules } from './GuildLevels.js';
import { mentoringProblems } from './Mentoring.js';
import type { MentoringRules } from './Mentoring.js';
import { soloHelpProblems } from './SoloHelp.js';
import type { SoloHelpRules } from './SoloHelp.js';

/** World-wide numbers, one section per feature; null or absent is off. See docs/architecture/content.md → Game rules. */
export interface GameRules {
  mentoring?: MentoringRules | null;
  economy?: EconomyRules | null;
  guildLevels?: GuildLevelRules | null;
  soloHelp?: SoloHelpRules | null;
}

export type GameRulesSection = keyof GameRules;

/** Typed so a new section fails to compile until it is listed. */
export const GAME_RULES_SECTIONS: Readonly<Record<GameRulesSection, { label: string; problemsOf: (raw: unknown) => string[] }>> = {
  mentoring: { label: 'Mentoring', problemsOf: mentoringProblems },
  economy: { label: 'Economy', problemsOf: economyProblems },
  guildLevels: { label: 'Guild levels', problemsOf: guildLevelsProblems },
  soloHelp: { label: 'Solo help', problemsOf: soloHelpProblems },
};

export const GAME_RULES_KEYS = Object.keys(GAME_RULES_SECTIONS) as GameRulesSection[];

export interface GameRulesIssue { section: string; message: string }

/** What is wrong with authored rules, whatever they are. A section left out or null is never a problem, known or not. */
export function gameRulesIssues(raw: unknown): GameRulesIssue[] {
  if (raw === undefined) return [];
  if (!isFields(raw)) return [{ section: 'gameRules', message: 'Game rules must be an object.' }];
  return Object.entries(raw).flatMap(([section, value]) => {
    if (value === null || value === undefined) return [];
    if (!hasKey(GAME_RULES_SECTIONS, section)) return [notASection(section)];
    const { label, problemsOf } = GAME_RULES_SECTIONS[section as GameRulesSection];
    return problemsOf(value).map(problem => ({ section, message: `${label}: ${problem}` }));
  });
}

function notASection(section: string): GameRulesIssue {
  return { section, message: `'${section}' is not a section of the game rules.` };
}

/** Every known section and no other, null where unset, so that a saved version says so. */
export function everyGameRule(rules: GameRules = {}): GameRules {
  return Object.fromEntries(GAME_RULES_KEYS.map(key => [key, rules[key] ?? null]));
}

/**
 * The sections a patch changes, as they become. Null turns one off, a section or field left out stays as it is in
 * `current`, and turning one on needs all its fields but the optional ones, which null clears. A section this build doesn't know can only be cleared.
 */
export function changeGameRules(current: GameRules, patch: unknown): { changed: GameRules } | { error: string } {
  if (!isFields(patch)) return { error: 'Game rules must be an object.' };
  const changed: Record<string, unknown> = {};
  for (const [section, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const before = hasKey(GAME_RULES_SECTIONS, section) ? current[section as GameRulesSection] : undefined;
    changed[section] = isFields(value) ? Object.fromEntries(Object.entries({ ...before, ...value }).filter(([, field]) => field !== null)) : value;
  }
  const unheld = Object.keys(changed).filter(section => changed[section] === null && !hasKey(GAME_RULES_SECTIONS, section) && !hasKey(current, section));
  const issues = [...gameRulesIssues(changed), ...unheld.map(notASection)];
  return issues.length > 0 ? { error: issues.map(issue => issue.message).join(' ') } : { changed };
}

const usableGuildLevels = new WeakMap<GuildLevelRules, boolean>();

/** The guild level rules in force, or null while they are off or unusable. Checked once for each object, since every fight asks. */
export function activeGuildLevels(rules: GameRules | undefined): GuildLevelRules | null {
  const guildLevels = rules?.guildLevels;
  if (!guildLevels) return null;
  if (!usableGuildLevels.has(guildLevels)) usableGuildLevels.set(guildLevels, guildLevelsProblems(guildLevels).length === 0);
  return usableGuildLevels.get(guildLevels) ? guildLevels : null;
}

/** The mentoring rules in force, or null while they are off or unusable. */
export function activeMentoring(rules: GameRules | undefined): MentoringRules | null {
  const mentoring = rules?.mentoring;
  return mentoring && mentoringProblems(mentoring).length === 0 ? mentoring : null;
}

/** The solo help rules in force, or null while they are off or unusable. */
export function activeSoloHelp(rules: GameRules | undefined): SoloHelpRules | null {
  const soloHelp = rules?.soloHelp;
  return soloHelp && soloHelpProblems(soloHelp).length === 0 ? soloHelp : null;
}

/** The economy rules in force, or null while they are off or unusable. */
export function activeEconomy(rules: GameRules | undefined): EconomyRules | null {
  const economy = rules?.economy;
  return economy && economyProblems(economy).length === 0 ? economy : null;
}
