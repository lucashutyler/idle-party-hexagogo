import { buildClientCombatSnapshot, cloneCombatState, createPartyCombatState, processCombatStep } from '../src/systems/CombatEngine';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { createRng } from '../src/systems/combat/CombatRng';
import { COMBAT_PACE } from '../src/systems/CombatPace';
import { createEncounter, SEED_ENCOUNTERS } from '../src/systems/EncounterTypes';
import type { EncounterDefinition } from '../src/systems/EncounterTypes';
import { runForecast } from '../src/systems/Forecast';
import type { DungeonDefinition } from '../src/systems/DungeonTypes';
import { SEED_MONSTERS } from '../src/systems/MonsterTypes';
import type { MonsterInstance } from '../src/systems/MonsterTypes';
import { SEED_SKILLS } from '../src/systems/SkillTypes';
import type { SkillDefinition } from '../src/systems/SkillTypes';
import type { ClassName } from '../src/systems/CharacterStats';
import type { PartyGridPosition } from '../src/systems/SocialTypes';
import type { EncounterTableEntry } from '../src/systems/ZoneTypes';
import { makePlayer } from './combatTestUtils';

const s = SEED_SKILLS;
const MEMBERS: { className: ClassName; hp: number; damage: number; skills: SkillDefinition[] }[] = [
  { className: 'Knight', hp: 260, damage: 9, skills: [s.knight_guard, s.knight_bash, s.knight_shield_bash, s.knight_intercept] },
  { className: 'Archer', hp: 150, damage: 11, skills: [s.archer_pierce, s.archer_triple_shot, s.archer_bleed, s.archer_crippling_shot] },
  { className: 'Priest', hp: 140, damage: 4, skills: [s.priest_bless, s.priest_minor_heal, s.priest_cure, s.priest_mending] },
  { className: 'Mage', hp: 130, damage: 10, skills: [s.mage_ignite, s.mage_overflow, s.mage_magic_missile, s.mage_blizzard] },
  { className: 'Bard', hp: 145, damage: 6, skills: [s.bard_nimble, s.bard_drumroll, s.bard_war_song, s.bard_chaos] },
];

/** Crowded and scattered packs, so a fight reaches every cell of the grid. */
export const GRID_ENCOUNTERS: Record<string, EncounterDefinition> = {
  ...SEED_ENCOUNTERS,
  crowd: {
    id: 'crowd', name: 'Crowd', type: 'random', roomMax: 9,
    monsterPool: [{ monsterId: 'goblin', min: 2, max: 4 }, { monsterId: 'goblin_shaman', min: 1, max: 2 }, { monsterId: 'wolf', min: 1, max: 4 }],
  },
  corners: {
    id: 'corners', name: 'Corners', type: 'explicit',
    placements: [0, 2, 4, 6, 8].map(pos => ({ monsterId: pos === 4 ? 'goblin_chieftain' : 'bandit', gridPosition: pos as PartyGridPosition })),
  },
};

export type RollPack = (table: EncounterTableEntry[], rng: () => number) => { monsters: MonsterInstance[]; setup?: object };

export const rollOnRoom: RollPack = (table, rng) => ({ monsters: createEncounter(undefined, SEED_MONSTERS, {}, GRID_ENCOUNTERS, table, rng) });

export function gridParty(seed: number): PartyCombatantInit[] {
  const rng = createRng(seed * 7919);
  const seats: PartyGridPosition[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  for (let i = seats.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  return MEMBERS.slice(0, 1 + (seed % 5)).map((m, i) => makePlayer(m.className, seats[i], {
    className: m.className, level: 6, hp: m.hp, baseDamage: m.damage, skills: m.skills,
  }));
}

function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function play(encounterId: string, seed: number, roll: RollPack): string {
  const rng = createRng(seed);
  const { monsters, setup } = roll(encounterId ? [{ encounterId, weight: 1 }] : [], rng);
  let state = createPartyCombatState(gridParty(seed), monsters, { pace: COMBAT_PACE, ...setup });
  const parts: string[] = [JSON.stringify(state)];
  while (!state.finished && state.elapsedMs < 200000) {
    const { events, logEntries } = processCombatStep(state, 100, rng);
    parts.push(JSON.stringify(events), JSON.stringify(logEntries));
    if (state.tickCount % 20 === 0) {
      parts.push(JSON.stringify(buildClientCombatSnapshot(state, 1, state.tickCount % 40 === 0)));
      state = cloneCombatState(state);
    }
  }
  parts.push(JSON.stringify(state));
  return `${state.result}@${state.elapsedMs}:${digest(parts.join('\n'))}`;
}

/** Everything a client and the server see of 30 fights per encounter, folded into one digest each. */
export function gridFightDigests(roll: RollPack = rollOnRoom): Record<string, string> {
  const digests: Record<string, string> = {};
  for (const id of ['', ...Object.keys(GRID_ENCOUNTERS)]) {
    const fights = Array.from({ length: 30 }, (_, i) => play(id, i + 1, roll));
    const wins = fights.filter(f => f.startsWith('victory')).length;
    digests[id || 'fallback'] = `${wins}:${digest(fights.join('\n'))}`;
  }
  return digests;
}

export function gridForecastDigest(dungeon: DungeonDefinition): string {
  const base = { players: gridParty(4), monsters: SEED_MONSTERS, encounters: GRID_ENCOUNTERS, pace: COMBAT_PACE };
  const table = Object.keys(GRID_ENCOUNTERS).map(encounterId => ({ encounterId, weight: 1 }));
  return digest(JSON.stringify([
    runForecast({ kind: 'room', table, ...base }, { key: 'grid-room', maxSims: 60 }),
    runForecast({ kind: 'dungeon', dungeon, ...base }, { key: 'grid-dungeon', maxSims: 30 }),
  ]));
}
