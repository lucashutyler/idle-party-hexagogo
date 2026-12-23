import type { PartyCombatantInit, PartyCombatState, TickResult } from './CombatEngine.js';
import { combatRealElapsedMs, createPartyCombatState, processCombatStep } from './CombatEngine.js';
import type { CombatRef } from './CombatEvents.js';
import { COMBAT_PACE } from './CombatPace.js';
import { COMBAT_STEP_MS } from './CombatTiming.js';
import { createRng } from './combat/CombatRng.js';
import type { DamageTally } from './DamageTally.js';
import { emptyDamageTally, noteDamage, sumDamageTallies } from './DamageTally.js';
import { ELEMENT_RESIST_FIELDS, ELEMENT_RESIST_LABELS, MAX_ELEMENT_RESIST_PERCENT } from './Elements.js';
import type { EncounterDefinition } from './EncounterTypes.js';
import { createPack } from './EncounterTypes.js';
import type { SimResult } from './Forecast.js';
import { defaultHorizonMs, outcomeOf, quantile, seedFromKey, wilsonInterval } from './Forecast.js';
import { NO_CONDITIONS, fightModifiers } from './FightModifiers.js';
import type { RoomEffect } from './FightModifiers.js';
import { activeSoloHelp } from './GameRules.js';
import type { GameRules } from './GameRules.js';
import type { GridShape } from './GridShape.js';
import type { HenchmanDefinition, HiredHenchman } from './HenchmanTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import { itemTableOf, resolveItemVariant } from './ItemVariants.js';
import { effectiveMonsterLevel, effectiveMonsterTier } from './MonsterLevels.js';
import type { MonsterDefinition } from './MonsterTypes.js';
import type { PlayerCombatSource } from './PlayerCombatant.js';
import { rollTwist } from './RoguelikeTypes.js';
import type { RoguelikeBand } from './RoguelikeTypes.js';
import { buildPlayerCombatant, withHires } from './PlayerCombatant.js';
import type { SetDefinition } from './SetTypes.js';
import { computeGrantedSkillIds } from './SetTypes.js';
import type { SkillContent } from './SkillTypes.js';
import { reconcileSkillLoadout } from './SkillTypes.js';
import type { EncounterTableEntry, ZoneDefinition } from './ZoneTypes.js';

export const DEFAULT_SIM_RUNS = 100;
export const MAX_SIM_RUNS = 1000;

export interface SimContent {
  monsters: Record<string, MonsterDefinition>;
  items: Record<string, ItemDefinition>;
  sets: Record<string, SetDefinition>;
  zones: Record<string, ZoneDefinition>;
  encounters: Record<string, EncounterDefinition>;
  henchmen: Record<string, HenchmanDefinition>;
  skills: SkillContent;
  gameRules?: GameRules;
}

/** Where the fight happens: what a room or a dungeon floor hands `createPack`. */
export interface SimPlace {
  zoneId?: string;
  table?: EncounterTableEntry[];
  floorGrid?: GridShape;
  /** A room's effects at work. Their hours are not read here. */
  effects?: readonly RoomEffect[];
  /** A roguelike floor's band: each fight draws its own twist. */
  twists?: Pick<RoguelikeBand, 'twists' | 'twistChance'>;
  /** Henchmen wait outside a dungeon. */
  dungeon?: boolean;
}

export interface SimSetup {
  characters: readonly PlayerCombatSource[];
  hires: readonly Pick<HiredHenchman, 'henchmanId' | 'gridPosition'>[];
  place: SimPlace;
  changes?: readonly SimChange[];
}

export type SimTargetKind = 'monster' | 'item' | 'henchman' | 'character';

/** One number to try in place of the real one. `id` is the name for a character. */
export interface SimChange {
  target: SimTargetKind;
  id: string;
  field: string;
  value: number;
}

export const SIM_FIELDS = {
  monster: ['hp', 'damage', 'attackInterval', 'level'],
  item: ['bonusAttackMin', 'bonusAttackMax', 'damageReductionMin', 'damageReductionMax', 'magicReductionMin', 'magicReductionMax', ...ELEMENT_RESIST_FIELDS],
  henchman: ['maxHp', 'baseDamage', 'level'],
  character: ['level', 'maxHp', 'baseDamage'],
} as const satisfies Record<SimTargetKind, readonly string[]>;

export const SIM_FIELD_LABELS: Record<string, string> = {
  hp: 'HP', maxHp: 'Max HP', damage: 'Damage', baseDamage: 'Base damage', attackInterval: 'Seconds between actions', level: 'Level',
  bonusAttackMin: 'Attack (min)', bonusAttackMax: 'Attack (max)',
  damageReductionMin: 'Armor (min)', damageReductionMax: 'Armor (max)',
  magicReductionMin: 'Magic armor (min)', magicReductionMax: 'Magic armor (max)', ...ELEMENT_RESIST_LABELS,
};

/** A setup with its stats worked out, ready to fight any number of times. */
export interface SimFight {
  players: PartyCombatantInit[];
  place: SimPlace;
  content: SimContent;
  /** Hires that stay out of this fight, by henchman id. */
  leftOut: string[];
}

export interface SimFighterReport {
  name: string;
  /** Averages per fight, as the combat log shows damage. */
  dealt: number;
  taken: number;
  /** Share of fights this member ended at 0 HP, in percent. Party only. */
  downPct?: number;
}

export interface SimReport {
  runs: number;
  wins: number;
  losses: number;
  /** Fights that stalled or ran out of time. A stall in the game is a loss. */
  stalls: number;
  winPct: number;
  /** 95% interval of `winPct`. */
  ci: [number, number];
  /** Real time of the middle fight, won or lost. */
  medianMs: number;
  party: SimFighterReport[];
  /** By monster name. */
  monsters: SimFighterReport[];
  partyDealt: number;
  partyTaken: number;
}

interface FinishedFight {
  result: SimResult;
  ms: number;
  party: DamageTally;
  monsters: DamageTally;
  downs: string[];
}

export interface SimBatch {
  readonly runs: number;
  readonly total: number;
  readonly done: boolean;
  /** Fights on for up to `maxSteps` combat steps. */
  advance(maxSteps: number): void;
  /** Finished fights only: the first `runs` of them, or all. */
  report(runs?: number): SimReport;
}

function tableOf(target: Exclude<SimTargetKind, 'character'>, content: SimContent): Record<string, object> {
  return { monster: content.monsters, item: content.items, henchman: content.henchmen }[target];
}

/** Copies of what the changes touch, with the new numbers in. The content and characters passed in stay as they are. */
export function applySimChanges(characters: readonly PlayerCombatSource[], content: SimContent, changes: readonly SimChange[]): {
  characters: PlayerCombatSource[];
  content: SimContent;
} {
  const changed: SimContent = { ...content, monsters: { ...content.monsters }, items: { ...content.items }, henchmen: { ...content.henchmen } };
  for (const { target, id, field, value } of changes) {
    if (target === 'character') continue;
    const table = tableOf(target, changed);
    if (table[id]) table[id] = { ...table[id], [field]: value };
  }
  const levels = new Map(changes.filter(c => c.target === 'character' && c.field === 'level').map(c => [c.id, c.value]));
  return { content: changed, characters: characters.map(c => ({ ...c, level: levels.get(c.username) ?? c.level })) };
}

/** Why a change can't be tried, if it can't. */
export function simChangeProblem({ target, id, field, value }: SimChange, setup: SimSetup, content: SimContent): string | undefined {
  if (!(SIM_FIELDS[target] as readonly string[]).includes(field)) return `${id} has no ${field} to change.`;
  const exists = target === 'character' ? setup.characters.some(c => c.username === id) : tableOf(target, content)[id] !== undefined;
  if (!exists) return `There is no ${target} "${id}" here.`;
  const label = SIM_FIELD_LABELS[field];
  if (!Number.isFinite(value) || value < 0) return `${label} must be a number, 0 or more.`;
  const least = field === 'level' || field === 'hp' || field === 'maxHp' ? 1 : 0;
  if (value < least) return `${label} must be at least ${least}.`;
  if ((ELEMENT_RESIST_FIELDS as readonly string[]).includes(field) && !(Number.isInteger(value) && value <= MAX_ELEMENT_RESIST_PERCENT)) {
    return `${label} must be a whole number from 0 to ${MAX_ELEMENT_RESIST_PERCENT}.`;
  }
  if (field === 'level' && !Number.isInteger(value)) return 'Level must be a whole number.';
  return undefined;
}

/** The number a change would replace. */
export function simChangeValue({ target, id, field }: Omit<SimChange, 'value'>, setup: SimSetup, content: SimContent): number | undefined {
  if (target === 'character') {
    const character = setup.characters.find(c => c.username === id);
    return character && (combatantOf(character, content) as unknown as Record<string, number>)[field];
  }
  const def = tableOf(target, content)[id] as Record<string, number | undefined> | undefined;
  if (!def) return undefined;
  if (target === 'monster' && field === 'level') return effectiveMonsterLevel(def as unknown as MonsterDefinition).level;
  if (target === 'monster' && field === 'attackInterval') return def[field] ?? 1;
  return def[field] ?? 0;
}

function combatantOf(character: PlayerCombatSource, content: SimContent): PartyCombatantInit {
  const items = itemTableOf(id => resolveItemVariant(id, key => content.items[key]));
  const { className, level, equipment } = character;
  const { equippedSkills, actionOrder } = reconcileSkillLoadout(
    { unlockedSkills: [], equippedSkills: [...character.equippedSkills], actionOrder: character.actionOrder ? [...character.actionOrder] : undefined },
    className, level, computeGrantedSkillIds(equipment, items, content.sets, className), content.skills,
  );
  return buildPlayerCombatant({ ...character, equippedSkills, actionOrder }, {
    items,
    sets: content.sets,
    skills: content.skills.skills,
    tierOf: id => (content.monsters[id] ? effectiveMonsterTier(content.monsters[id]) : undefined),
  });
}

/** Works a setup out into fighters, or says why it can't be fought. */
export function prepareSim(setup: SimSetup, content: SimContent): SimFight | { problem: string } {
  const { hires, place, changes = [] } = setup;
  if (setup.characters.length === 0) return { problem: 'Add at least one character.' };
  const names = setup.characters.map(c => c.username);
  if (new Set(names).size < names.length) return { problem: 'Two characters have the same name.' };
  const cells = [...setup.characters, ...hires].map(member => member.gridPosition);
  if (new Set(cells).size < cells.length) return { problem: 'Two party members stand in the same place.' };
  for (const change of changes) {
    const problem = simChangeProblem(change, setup, content);
    if (problem) return { problem };
  }

  const changed = applySimChanges(setup.characters, content, changes);
  for (const { target, id } of changes) {
    if (target !== 'item') continue;
    const item = changed.content.items[id];
    for (const stat of ['bonusAttack', 'damageReduction', 'magicReduction'] as const) {
      if ((item[`${stat}Min`] ?? 0) > (item[`${stat}Max`] ?? 0)) return { problem: `${item.name}: ${SIM_FIELD_LABELS[`${stat}Min`]} is above its max.` };
    }
  }

  const characters = changed.characters.map(character => {
    const fighter = combatantOf(character, changed.content);
    for (const { target, id, field, value } of changes) {
      if (target !== 'character' || id !== character.username) continue;
      if (field === 'maxHp' || field === 'baseDamage') fighter[field] = value;
    }
    return fighter;
  });
  const players = place.dungeon ? characters : withHires(characters, hires, id => changed.content.henchmen[id], changed.content.skills.skills);
  const fighting = new Set(players.filter(p => p.isHenchman).map(p => p.gridPosition));
  return { players, place, content: changed.content, leftOut: hires.filter(h => !fighting.has(h.gridPosition)).map(h => h.henchmanId) };
}

/** Run `run` (from 0) of a seed: the same fight every time, down to each roll. */
export function openSimFight({ players, place, content }: SimFight, seed: number, run = 0): { state: PartyCombatState; rng: () => number } {
  const rng = createRng(seedFromKey(`${seed}:${run}`));
  const { monsters, monsterGrid } = createPack(place.zoneId, content.monsters, content.zones, content.encounters, place.table, rng, place.floorGrid);
  const effects = [...place.effects ?? [], ...(place.twists && rollTwist(place.twists, rng)?.effects) ?? []];
  const modifiers = fightModifiers(NO_CONDITIONS, effects.map(({ window: _window, ...effect }) => effect));
  const soloHelp = place.dungeon ? null : activeSoloHelp(content.gameRules);
  return { state: createPartyCombatState(players, monsters, { pace: COMBAT_PACE, monsterGrid, modifiers, soloHelp }), rng };
}

export function stepSimFight({ state, rng }: { state: PartyCombatState; rng: () => number }): TickResult {
  return processCombatStep(state, COMBAT_STEP_MS, rng);
}

export function simNameOf(state: PartyCombatState, { side, pos }: CombatRef): string | undefined {
  return side === 'player'
    ? state.players.find(p => p.gridPosition === pos)?.username
    : state.monsters.find(m => m.gridPosition === pos)?.name;
}

/** Fights `total` seeded fights a slice at a time. Two batches with one seed roll the same dice, so a change shows up against less noise. */
export function createSimBatch(fight: SimFight, total: number, seed: number): SimBatch {
  const finished: FinishedFight[] = [];
  let current: { state: PartyCombatState; rng: () => number; horizonMs: number; party: DamageTally; monsters: DamageTally } | null = null;

  return {
    total,
    get runs() { return finished.length; },
    get done() { return finished.length >= total; },
    advance(maxSteps) {
      for (let left = maxSteps; left > 0 && finished.length < total;) {
        if (!current) {
          const opened = openSimFight(fight, seed, finished.length);
          current = { ...opened, horizonMs: defaultHorizonMs(opened.state), party: emptyDamageTally(), monsters: emptyDamageTally() };
        }
        const { state, horizonMs, party, monsters } = current;
        const { events } = stepSimFight(current);
        left--;
        noteDamage(party, events, ref => (ref.side === 'player' ? simNameOf(state, ref) : undefined));
        noteDamage(monsters, events, ref => (ref.side === 'monster' ? simNameOf(state, ref) : undefined));
        if (!state.finished && state.elapsedMs < horizonMs) continue;
        for (const { name } of state.monsters) if (!monsters.taken.has(name)) monsters.taken.set(name, 0);
        finished.push({
          result: outcomeOf(state, null).result, ms: combatRealElapsedMs(state), party, monsters,
          downs: state.players.filter(p => p.currentHp <= 0).map(p => p.username),
        });
        current = null;
      }
    },
    report(first = finished.length) {
      const fights = finished.slice(0, first);
      const runs = fights.length;
      const results: Record<SimResult, number> = { victory: 0, defeat: 0, stalemate: 0, timeout: 0 };
      const downs = new Map<string, number>();
      for (const { result, downs: names } of fights) {
        results[result]++;
        for (const name of names) downs.set(name, (downs.get(name) ?? 0) + 1);
      }
      const party = sumDamageTallies(fights.map(f => f.party));
      const monsters = sumDamageTallies(fights.map(f => f.monsters));
      const each = (sum: number): number => (runs > 0 ? sum / runs : 0);
      const rows = (tally: DamageTally, names: Iterable<string>): SimFighterReport[] => [...names].map(name => ({
        name, dealt: each(tally.dealt.get(name) ?? 0), taken: each(tally.taken.get(name) ?? 0),
      }));
      const members = rows(party, fight.players.map(p => p.username)).map(row => ({ ...row, downPct: each(downs.get(row.name) ?? 0) * 100 }));
      const [lo, hi] = wilsonInterval(each(results.victory), runs);
      return {
        runs,
        wins: results.victory,
        losses: results.defeat,
        stalls: results.stalemate + results.timeout,
        winPct: each(results.victory) * 100,
        ci: [lo * 100, hi * 100],
        medianMs: runs > 0 ? quantile(fights.map(f => f.ms).sort((a, b) => a - b), 0.5) : 0,
        party: members,
        monsters: rows(monsters, monsters.taken.keys()).sort((a, b) => b.dealt - a.dealt),
        partyDealt: members.reduce((sum, m) => sum + m.dealt, 0),
        partyTaken: members.reduce((sum, m) => sum + m.taken, 0),
      };
    },
  };
}
