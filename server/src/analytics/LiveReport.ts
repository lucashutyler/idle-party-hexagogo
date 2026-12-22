import {
  ALL_CLASS_NAMES, CLASS_DEFINITIONS, GOLD_FLOWS, MAX_PARTY_SIZE, OUTCOME_ALL, OUTCOME_MIN_CHARACTERS,
} from '@idle-party-rpg/shared';
import type {
  AnalyticsCount, OutcomeGoldDay, OutcomeGroups, OutcomePurseRow, OutcomeSkillRow, OutcomeTogetherDay, SkillDefinition,
} from '@idle-party-rpg/shared';
import { LEVEL_BAND_LABELS, levelBand } from './levelBands.js';
import type { OutcomeDay } from './OutcomeReport.js';
import { PRESENCE_ANYONE, PRESENCE_PARTIED } from './OutcomeTables.js';
import type { OutcomeTables } from './OutcomeTables.js';

/** One character as it is now. Names nobody. */
export interface LiveCharacter {
  className: string;
  level: number;
  gold: number;
  partied: boolean;
  equippedSkills: readonly string[];
  /** Learned, or given by what they wear. */
  availableSkills: readonly string[];
}

export interface LiveParty {
  classes: readonly string[];
  /** The names of its hires. */
  hires: readonly string[];
}

/** Characters and parties active in the range, staff and dev bots left out. */
export interface LiveGame {
  characters: readonly LiveCharacter[];
  parties: readonly LiveParty[];
  skills: readonly SkillDefinition[];
}

export function goldDays(days: readonly OutcomeDay[]): OutcomeGoldDay[] {
  const flows = Object.entries(GOLD_FLOWS);
  return days.map(({ day, tables }) => {
    const total = (flow: string): number => flows.reduce((sum, [reason, f]) => (f === flow ? sum + (tables?.totals.get(reason)?.n ?? 0) : sum), 0);
    return { day, made: total('in'), spent: total('out'), refunded: total('back') };
  });
}

export function purseRows(characters: readonly LiveCharacter[]): OutcomePurseRow[] {
  return [OUTCOME_ALL, ...LEVEL_BAND_LABELS].flatMap(band => {
    const gold = characters.filter(c => band === OUTCOME_ALL || levelBand(c.level) === band).map(c => c.gold).sort((a, b) => a - b);
    if (gold.length === 0) return [];
    const total = sum(gold);
    const enough = gold.length >= OUTCOME_MIN_CHARACTERS;
    const at = (share: number): number => gold[Math.min(gold.length - 1, Math.floor(gold.length * share))];
    const richest = gold.slice(-Math.max(1, Math.round(gold.length / 10)));
    return [{
      band, players: gold.length, total,
      topShare: enough && total > 0 ? sum(richest) / total : null,
      percentiles: enough ? { p10: at(0.1), p25: at(0.25), median: middle(gold)!, p75: at(0.75), p90: at(0.9) } : null,
    }];
  });
}

/** Every skill a character can put in a slot. Attacks have none: everyone uses theirs. */
export function skillRows(game: LiveGame, current: OutcomeTables): OutcomeSkillRow[] {
  const available = new Map<string, number>();
  const wearers = new Map<string, number[]>();
  for (const character of game.characters) {
    for (const id of new Set([...character.availableSkills, ...character.equippedSkills])) available.set(id, (available.get(id) ?? 0) + 1);
    for (const id of new Set(character.equippedSkills)) {
      const levels = wearers.get(id);
      if (levels) levels.push(character.level);
      else wearers.set(id, [character.level]);
    }
  }
  return game.skills.filter(skill => skill.type !== 'attack').map(skill => {
    const levels = (wearers.get(skill.id) ?? []).sort((a, b) => a - b);
    const could = available.get(skill.id) ?? 0;
    const changes = current.skills.get(skill.id);
    return {
      id: skill.id, label: skill.name, className: skill.className, type: skill.type, unlockLevel: skill.unlockLevel,
      available: could, equipped: levels.length, medianLevel: middle(levels),
      equips: changes?.equips ?? 0, unequips: changes?.unequips ?? 0,
      ignored: could >= OUTCOME_MIN_CHARACTERS && levels.length === 0,
    };
  }).sort((a, b) => a.className.localeCompare(b.className) || (a.unlockLevel ?? Infinity) - (b.unlockLevel ?? Infinity) || a.label.localeCompare(b.label));
}

export function groupReport({ characters, parties }: LiveGame, days: readonly OutcomeDay[]): OutcomeGroups {
  const sizes = new Map<number, number>();
  const hires = new Map<string, number>();
  const combos = new Map<string, number>();
  for (const party of parties) {
    sizes.set(party.classes.length, (sizes.get(party.classes.length) ?? 0) + 1);
    for (const name of new Set(party.hires)) hires.set(name, (hires.get(name) ?? 0) + 1);
    if (party.classes.length < 2) continue;
    const combo = [...party.classes].sort().map(className => classLabel(className)).join(' + ');
    combos.set(combo, (combos.get(combo) ?? 0) + 1);
  }
  const players = sum(parties.map(party => party.classes.length));
  return {
    characters: characters.length,
    partied: characters.filter(c => c.partied).length,
    parties: parties.length,
    averageSize: parties.length > 0 ? players / parties.length : null,
    sizes: Array.from({ length: MAX_PARTY_SIZE }, (_, i) => ({ id: String(i + 1), label: i === 0 ? 'Alone' : `${i + 1} players`, count: sizes.get(i + 1) ?? 0 })),
    withHires: parties.filter(party => party.hires.length > 0).length,
    hires: ranked(hires),
    combos: ranked(combos),
    daily: days.map(togetherDay),
  };
}

function togetherDay({ day, tables }: OutcomeDay): OutcomeTogetherDay {
  const presence = tables?.presence;
  let minutes = 0;
  let partiedMinutes = 0;
  let sizeMinutes = 0;
  for (const [key, cell] of presence ?? []) {
    const size = Number(key);
    if (!Number.isInteger(size)) continue;
    const spent = cell.minutes ?? 0;
    minutes += spent;
    sizeMinutes += spent * size;
    if (size > 1) partiedMinutes += spent;
  }
  return {
    day, minutes, partiedMinutes,
    players: presence?.get(PRESENCE_ANYONE)?.players ?? 0,
    partied: presence?.get(PRESENCE_PARTIED)?.players ?? 0,
    averageSize: minutes > 0 ? sizeMinutes / minutes : null,
  };
}

function classLabel(id: string): string {
  const known = ALL_CLASS_NAMES.find(name => name === id);
  return known ? CLASS_DEFINITIONS[known].displayName : id;
}

function ranked(counts: ReadonlyMap<string, number>): AnalyticsCount[] {
  return [...counts].map(([label, count]) => ({ id: label, label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function middle(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2);
}
