import { isFields, isWhole, unknownFields } from './FieldChecks.js';
import { MAX_MENTOR_XP_PERCENT } from './FightModifiers.js';
import type { MonsterInstance } from './MonsterTypes.js';

/** Extra XP while experienced players fight beside new ones. See docs/architecture/combat.md → Mentoring. */
export interface MentoringRules {
  mentorMinLevel: number;
  newcomerMaxLevel: number;
  xpPercent: number;
}

/** How far a mentor's level must be above a new player's. */
const MIN_MENTOR_LEAD = 5;
/** A fight counts while no monster is more levels than this above the highest new player in it. */
export const MENTOR_FIGHT_REACH = 5;
const MAX_NEWCOMER_LEVEL = 200;

export interface MentoringRuleInfo { label: string; description: string; min: number; max: number }

/** Every number with its bounds, for the checks, the World Manager form and the MCP schema. All are whole. */
export const MENTORING_RULE_INFO: Readonly<Record<keyof MentoringRules, MentoringRuleInfo>> = {
  mentorMinLevel: {
    label: 'Mentor from level', min: 1 + MIN_MENTOR_LEAD, max: MAX_NEWCOMER_LEVEL + MIN_MENTOR_LEAD,
    description: `The lowest level a player can offer to mentor at. At least ${MIN_MENTOR_LEAD} above newcomerMaxLevel.`,
  },
  newcomerMaxLevel: { label: 'New player up to level', min: 1, max: MAX_NEWCOMER_LEVEL, description: 'The highest level that counts as a new player.' },
  xpPercent: {
    label: 'Extra XP (percent)', min: 1, max: MAX_MENTOR_XP_PERCENT,
    description: 'What the mentors and new players in a fight each earn on top. It adds to world events and boosters, and more mentors don\'t add more.',
  },
};

export const MENTORING_RULE_KEYS = Object.keys(MENTORING_RULE_INFO) as (keyof MentoringRules)[];

export function mentoringProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  const problems = unknownFields(raw, MENTORING_RULE_KEYS, 'It');
  for (const key of MENTORING_RULE_KEYS) {
    const { min, max } = MENTORING_RULE_INFO[key];
    if (!isWhole(raw[key], min, max)) problems.push(`${key} must be a whole number from ${min} to ${max}.`);
  }
  if (problems.length > 0) return problems;
  const { mentorMinLevel, newcomerMaxLevel } = raw as unknown as MentoringRules;
  return mentorMinLevel >= newcomerMaxLevel + MIN_MENTOR_LEAD ? [] : [`mentorMinLevel must be at least ${MIN_MENTOR_LEAD} above newcomerMaxLevel.`];
}

/** What a player sees of the rules, and whether they offer to mentor. Absent while mentoring is off. */
export interface ClientMentoring {
  on: boolean;
  minLevel: number;
  newcomerMaxLevel: number;
  xpPercent: number;
}

export interface ClientSetMentorMessage {
  type: 'set_mentor';
  enabled: boolean;
}

interface MentoringFighter {
  level: number;
  mentor?: true;
  isHenchman?: boolean;
}

/** One member's extra XP percent for winning this fight: the same for its mentors and its new players, 0 for anyone else. */
export function mentorXpPercent({ rules, players, monsters, member }: {
  rules: MentoringRules;
  players: readonly MentoringFighter[];
  monsters: readonly Pick<MonsterInstance, 'level'>[];
  member: MentoringFighter;
}): number {
  const isMentor = (p: MentoringFighter) => p.mentor === true && p.level >= rules.mentorMinLevel;
  const isNew = (p: MentoringFighter) => p.level <= rules.newcomerMaxLevel;
  const humans = players.filter(p => !p.isHenchman);
  const newcomers = humans.filter(isNew);
  if (member.isHenchman || !(isMentor(member) || isNew(member)) || newcomers.length === 0 || !humans.some(isMentor)) return 0;
  const highest = Math.max(...newcomers.map(p => p.level)) + MENTOR_FIGHT_REACH;
  return monsters.every(m => (m.level ?? 1) <= highest) ? rules.xpPercent : 0;
}
