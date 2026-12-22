import { DEFAULT_DUEL_RULES } from './combat/Duel.js';
import type { DuelRules } from './combat/Duel.js';
import { MAX_GUILD_MEMBERS } from './GuildTypes.js';

/** How the daily battles for guild rooms run, for the whole world. See docs/architecture/content.md → Guild rooms. */
export interface GuildWarSettings extends DuelRules {
  battleTime: string;
  lockMinutes: number;
  maxRoomsPerGuild: number;
  minMemberHours: number;
  minFighterLevel: number;
  minGuildMembers: number;
}

export const GUILD_WAR_DEFAULTS: Readonly<GuildWarSettings> = {
  battleTime: '20:00',
  lockMinutes: 30,
  maxRoomsPerGuild: 3,
  minMemberHours: 24,
  minFighterLevel: 10,
  minGuildMembers: 3,
  ...DEFAULT_DUEL_RULES,
};

export type GuildWarSettingInfo = { label: string; description: string } & (
  | { kind: 'time' }
  | { kind: 'flag' }
  | { kind: 'number'; min: number; max: number; whole?: true }
);

/** Every setting with its bounds, for the checks, the World Manager form and the MCP schema. */
export const GUILD_WAR_SETTING_INFO: Readonly<Record<keyof GuildWarSettings, GuildWarSettingInfo>> = {
  battleTime: { kind: 'time', label: 'Battle time (UTC)', description: 'When every guild room is fought over, once a day. A new time counts from the battle after the one already planned.' },
  lockMinutes: { kind: 'number', min: 0, max: 720, whole: true, label: 'Teams lock (minutes before)', description: 'From then until the battle a team can only lose fighters, and line-ups show to anyone who has found the room.' },
  maxRoomsPerGuild: { kind: 'number', min: 0, max: 50, whole: true, label: 'Rooms per guild', description: 'Rooms a guild may hold and attack at once, added together. 0 means no limit.' },
  minMemberHours: { kind: 'number', min: 0, max: 720, whole: true, label: 'Hours in the guild', description: 'How long a member must have been in the guild before fighting for it.' },
  minFighterLevel: { kind: 'number', min: 1, max: 200, whole: true, label: 'Lowest fighter level', description: 'A lower-level member can\'t be put on a team.' },
  minGuildMembers: { kind: 'number', min: 1, max: MAX_GUILD_MEMBERS, whole: true, label: 'Smallest guild', description: 'Members a guild needs to attack or defend.' },
  healthScale: { kind: 'number', min: 1, max: 50, label: 'Health times', description: 'Multiplies every fighter\'s health, so fights last.' },
  damageScale: { kind: 'number', min: 0.1, max: 10, label: 'Damage times', description: 'Multiplies all damage.' },
  healingScale: { kind: 'number', min: 0, max: 1, label: 'Healing share', description: 'What heals, shields and revives are worth. 1 is in full, 0 is nothing.' },
  buffCopyShare: { kind: 'number', min: 0, max: 1, label: 'Repeated buff share', description: 'What each further copy of the same party-wide passive counts for, of the copy before it. 0 is the strongest only.' },
  levelGap: { kind: 'flag', label: 'Higher levels hit harder', description: 'Adds the level-gap damage used against monsters, on top of better stats.' },
  stunGuardSeconds: { kind: 'number', min: 0, max: 20, label: 'Stun guard (seconds)', description: 'How long after a stun a fighter can\'t be stunned again.' },
  suddenDeathSeconds: { kind: 'number', min: 10, max: 600, label: 'Sudden death (seconds)', description: 'From then on all damage keeps growing.' },
  timeLimitSeconds: { kind: 'number', min: 11, max: 900, label: 'Time limit (seconds)', description: 'Then the side with the larger share of its health left wins. Must be later than sudden death.' },
  headStartSeconds: { kind: 'number', min: 0, max: 10, label: 'Attacker\'s head start (seconds)', description: 'How long the holder\'s first action waits. Anything above 0 is at least one combat step.' },
};

export const GUILD_WAR_SETTING_KEYS = Object.keys(GUILD_WAR_SETTING_INFO) as (keyof GuildWarSettings)[];

const LIMIT_PROBLEM = 'timeLimitSeconds must be later than suddenDeathSeconds.';

function settingProblem(key: keyof GuildWarSettings, value: unknown): string | null {
  const info = GUILD_WAR_SETTING_INFO[key];
  if (info.kind === 'flag') return typeof value === 'boolean' ? null : `${key} must be true or false.`;
  if (info.kind === 'time') {
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? null : `${key} must be a time from 00:00 to 23:59, such as 20:00.`;
  }
  const fits = typeof value === 'number' && value >= info.min && value <= info.max && (!info.whole || Number.isInteger(value));
  return fits ? null : `${key} must be a ${info.whole ? 'whole ' : ''}number from ${info.min} to ${info.max}.`;
}

function isSettingKey(key: string): key is keyof GuildWarSettings {
  return Object.prototype.hasOwnProperty.call(GUILD_WAR_SETTING_INFO, key);
}

/** What is wrong with authored settings. A key left out is the default and never a problem. */
export function guildWarProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['Guild war settings must be an object.'];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    const problem = isSettingKey(key) ? settingProblem(key, value) : `'${key}' is not a guild war setting.`;
    if (problem) problems.push(problem);
  }
  if (problems.length > 0) return problems;
  const { timeLimitSeconds, suddenDeathSeconds } = { ...GUILD_WAR_DEFAULTS, ...raw };
  return timeLimitSeconds > suddenDeathSeconds ? [] : [LIMIT_PROBLEM];
}

/** The settings in force: what is authored, and the default for each key that is absent or unusable. */
export function resolveGuildWarSettings(raw: Partial<GuildWarSettings> | undefined): GuildWarSettings {
  const usable = Object.entries(raw ?? {}).filter(([key, value]) => isSettingKey(key) && settingProblem(key, value) === null);
  const settings: GuildWarSettings = { ...GUILD_WAR_DEFAULTS, ...Object.fromEntries(usable) };
  if (settings.timeLimitSeconds > settings.suddenDeathSeconds) return settings;
  const { suddenDeathSeconds, timeLimitSeconds } = GUILD_WAR_DEFAULTS;
  return { ...settings, suddenDeathSeconds, timeLimitSeconds };
}

/** `current` with some keys changed. null puts a key back to its default, and a key left out stays. */
export function changeGuildWarSettings(
  current: Partial<GuildWarSettings> | undefined,
  change: unknown,
): { settings: Partial<GuildWarSettings> | undefined } | { error: string } {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return { error: 'Guild war settings must be an object.' };
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  const problems = guildWarProblems(next);
  if (problems.length > 0) return { error: problems.join(' ') };
  return { settings: Object.keys(next).length > 0 ? next as Partial<GuildWarSettings> : undefined };
}
