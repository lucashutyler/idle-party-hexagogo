import { describe, expect, it } from 'vitest';
import { combatRealElapsedMs } from '../src/systems/CombatEngine';
import { SEED_ENCOUNTERS } from '../src/systems/EncounterTypes';
import type { SimChange, SimContent, SimFight, SimSetup } from '../src/systems/FightSim';
import type { RoomEffect } from '../src/systems/FightModifiers';
import { SIM_FIELDS, SIM_FIELD_LABELS, applySimChanges, createSimBatch, openSimFight, prepareSim, simChangeProblem, simChangeValue, stepSimFight } from '../src/systems/FightSim';
import { SEED_ITEMS } from '../src/systems/ItemTypes';
import { SEED_MONSTERS } from '../src/systems/MonsterTypes';
import type { PlayerCombatSource } from '../src/systems/PlayerCombatant';
import { SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES } from '../src/systems/SkillTypes';
import { SEED_ZONES } from '../src/systems/ZoneTypes';

const HIRE = { id: 'guard', name: 'Guard', className: 'Knight' as const, level: 3, maxHp: 80, baseDamage: 6, skillIds: [], emoji: '' };
const CONTENT: SimContent = {
  monsters: SEED_MONSTERS,
  items: { ...SEED_ITEMS, blade: { id: 'blade', name: 'Blade', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 3, bonusAttackMax: 5 } },
  sets: {}, zones: SEED_ZONES, henchmen: { guard: HIRE, titan: { ...HIRE, id: 'titan', name: 'Titan', level: 90 } },
  encounters: {
    ...SEED_ENCOUNTERS,
    duel: { id: 'duel', name: 'Duel', type: 'random', monsterPool: [{ monsterId: 'bandit', min: 1, max: 3 }] },
  },
  skills: { skills: SEED_SKILLS, slotSchedules: SEED_SKILL_SLOT_SCHEDULES },
};

function character(username: string, gridPosition: PlayerCombatSource['gridPosition'], extra: Partial<PlayerCombatSource> = {}): PlayerCombatSource {
  return { username, className: 'Knight', level: 4, equipment: { mainhand: 'blade' }, equippedSkills: [], gridPosition, ...extra };
}

function setup(extra: Partial<SimSetup> = {}): SimSetup {
  return { characters: [character('Ann', 5), character('Bo', 4, { className: 'Archer' })], hires: [], place: { table: [{ encounterId: 'duel', weight: 1 }] }, ...extra };
}

function ready(extra: Partial<SimSetup> = {}): SimFight {
  const fight = prepareSim(setup(extra), CONTENT);
  if ('problem' in fight) throw new Error(fight.problem);
  return fight;
}

function finished(fight: SimFight, runs: number, seed = 1, slice = 1000) {
  const batch = createSimBatch(fight, runs, seed);
  while (!batch.done) batch.advance(slice);
  return batch.report();
}

describe('createSimBatch', () => {
  it('reports finished fights only, or the first few of them', () => {
    const batch = createSimBatch(ready(), 6, 1);
    while (batch.runs < 4) batch.advance(1);
    batch.advance(3);
    expect(batch.runs).toBe(4);
    expect(batch.report()).toEqual(finished(ready(), 4));
    expect(batch.report(2)).toEqual(finished(ready(), 2));
  });
});

describe('elements', () => {
  const change = (value: number): SimChange => ({ target: 'item', id: 'blade', field: 'fireResistPercent', value });

  it('tries a resistance, and refuses one the game would not take', () => {
    expect(ready({ changes: [change(25)] }).players[0].equipBonuses?.fireResistPercent).toBe(25);
    for (const value of [41, 2.5]) expect(prepareSim(setup({ changes: [change(value)] }), CONTENT)).toEqual({ problem: 'Fire resistance must be a whole number from 0 to 40.' });
  });

  it('counts in the fights it runs', () => {
    const monsters = { ...SEED_MONSTERS, bandit: { ...SEED_MONSTERS.bandit, damageType: 'fire' as const } };
    const taken = (value: number) => {
      const fight = prepareSim(setup({ characters: [character('Ann', 5)], changes: [change(value)] }), { ...CONTENT, monsters });
      if ('problem' in fight) throw new Error(fight.problem);
      return finished(fight, 20).party[0].taken;
    };
    expect(taken(40)).toBeLessThan(taken(0));
  });
});

describe('prepareSim', () => {
  it('says why a party cannot fight', () => {
    const problem = (extra: Partial<SimSetup>) => prepareSim(setup(extra), CONTENT);
    expect(problem({ characters: [] })).toHaveProperty('problem');
    expect(problem({ characters: [character('Ann', 1), character('Ann', 2)] })).toHaveProperty('problem');
    expect(problem({ hires: [{ henchmanId: 'guard', gridPosition: 5 }] })).toHaveProperty('problem');
    expect(problem({ changes: [{ target: 'monster', id: 'nobody', field: 'hp', value: 3 }] })).toHaveProperty('problem');
  });

  it('brings hires as the game does: not into a dungeon, and not above the level limit', () => {
    const hires = [{ henchmanId: 'guard', gridPosition: 0 as const }, { henchmanId: 'titan', gridPosition: 1 as const }];
    expect(ready({ hires }).players.map(p => p.username)).toEqual(['Ann', 'Bo', 'Guard']);
    expect(ready({ hires }).leftOut).toEqual(['titan']);
    expect(ready({ hires, place: { dungeon: true } }).leftOut).toEqual(['guard', 'titan']);
  });

  it('drops skills the character could not have equipped', () => {
    const { players } = ready({ characters: [character('Ann', 5, { equippedSkills: ['mage_ignite', 'knight_guard'] })] });
    expect(players[0].equippedSkills.filter(Boolean)).toEqual([]);
  });

  it('puts the monsters on the floor\'s grid', () => {
    const { state } = openSimFight(ready({ place: { table: [{ encounterId: 'duel', weight: 1 }], floorGrid: { cols: 1, rows: 5 } } }), 1);
    expect(state.monsterGrid).toEqual({ cols: 1, rows: 5 });
  });
});

describe('a room with effects', () => {
  it('fights under them, as the game does', () => {
    const table = [{ encounterId: 'duel', weight: 1 }];
    const hp = (effects?: RoomEffect[]) => openSimFight(ready({ place: { table, effects } }), 1).state.monsters[0].maxHp;
    expect(hp([{ target: { kind: 'monsters' }, hpPercent: 10, window: { fromHour: 1, toHour: 2 } }])).toBe(Math.round(hp() * 1.1));
  });
});

describe('changes', () => {
  const change = (target: SimChange['target'], id: string, field: string, value: number): SimChange => ({ target, id, field, value });

  it('reach the fight and leave the content and characters alone', () => {
    const untouched = JSON.stringify([CONTENT.monsters, CONTENT.items, CONTENT.henchmen]);
    const party = setup();
    const before = JSON.stringify(party);
    const fight = prepareSim({ ...party, hires: [{ henchmanId: 'guard', gridPosition: 0 }], changes: [
      change('monster', 'bandit', 'hp', 777), change('item', 'blade', 'bonusAttackMax', 50), change('henchman', 'guard', 'maxHp', 999),
      change('character', 'Ann', 'level', 9), change('character', 'Bo', 'maxHp', 1234),
    ] }, CONTENT) as SimFight;
    const [ann, bo, guard] = fight.players;
    expect(openSimFight(fight, 1).state.monsters.every(m => m.maxHp === 777)).toBe(true);
    expect(ann).toMatchObject({ level: 9, equipBonuses: { bonusAttackMax: 50 } });
    expect(ann.maxHp).toBeGreaterThan(ready().players[0].maxHp);
    expect(bo.maxHp).toBe(1234);
    expect(guard.maxHp).toBe(999);
    expect(JSON.stringify([CONTENT.monsters, CONTENT.items, CONTENT.henchmen])).toBe(untouched);
    expect(JSON.stringify(party)).toBe(before);
  });

  it('of an item reach an upgraded copy of it', () => {
    const worn = { characters: [character('Ann', 5, { equipment: { mainhand: 'blade~u1' } })] };
    const plain = ready(worn).players[0].equipBonuses!.bonusAttackMax;
    expect(ready({ ...worn, changes: [change('item', 'blade', 'bonusAttackMax', 50)] }).players[0].equipBonuses!.bonusAttackMax).toBeGreaterThan(plain + 40);
  });

  it('are refused when the number makes no sense', () => {
    const problem = (c: SimChange) => simChangeProblem(c, setup(), CONTENT);
    for (const bad of [
      change('monster', 'bandit', 'hp', 0), change('monster', 'bandit', 'hp', NaN), change('monster', 'bandit', 'damage', -1), change('monster', 'bandit', 'name', 1),
      change('character', 'Ann', 'level', 1.5), change('character', 'Zed', 'level', 2),
    ]) expect(problem(bad)).toBeTypeOf('string');
    expect(problem(change('monster', 'bandit', 'damage', 0))).toBeUndefined();
    expect(prepareSim(setup({ changes: [change('item', 'blade', 'bonusAttackMin', 60)] }), CONTENT)).toEqual({ problem: 'Blade: Attack (min) is above its max.' });
  });

  it('start from the number in use', () => {
    const value = (target: SimChange['target'], id: string, field: string) => simChangeValue({ target, id, field }, setup(), CONTENT);
    expect(value('monster', 'bandit', 'hp')).toBe(SEED_MONSTERS.bandit.hp);
    expect(value('monster', 'bandit', 'attackInterval')).toBe(SEED_MONSTERS.bandit.attackInterval ?? 1);
    expect(value('item', 'blade', 'magicReductionMin')).toBe(0);
    expect(value('character', 'Ann', 'maxHp')).toBe(ready().players[0].maxHp);
    expect(value('monster', 'nobody', 'hp')).toBeUndefined();
  });

  it('have a label for every field', () => {
    for (const field of Object.values(SIM_FIELDS).flat()) expect(SIM_FIELD_LABELS[field]).toBeDefined();
    expect(applySimChanges([], CONTENT, []).content).toEqual(CONTENT);
  });
});

describe('createSimBatch', () => {
  it('reports the same whatever the slices, and run n is the fight opened as n', () => {
    const fight = ready();
    const report = finished(fight, 6);
    expect(finished(fight, 6, 1, 7)).toEqual(report);
    expect(finished(fight, 6, 2)).not.toEqual(report);

    const times: number[] = [];
    let wins = 0;
    let dealt = 0;
    for (let run = 0; run < 6; run++) {
      const open = openSimFight(fight, 1, run);
      while (!open.state.finished) {
        for (const e of stepSimFight(open).events) if (e.kind === 'damage' && e.src?.side === 'player') dealt += e.amount ?? 0;
      }
      times.push(combatRealElapsedMs(open.state));
      if (open.state.result === 'victory') wins++;
    }
    expect(report.wins).toBe(wins);
    expect(report.medianMs).toBe(times.sort((a, b) => a - b)[2]);
    expect(report.partyDealt).toBeCloseTo(dealt / 6);
  });

  it('shows what a change does', () => {
    const report = finished(ready(), 20);
    expect(report).toMatchObject({ runs: 20, winPct: 100, losses: 0, stalls: 0 });
    expect(report.party.map(m => m.name)).toEqual(['Ann', 'Bo']);
    expect(report.party.every(m => m.dealt > 0 && m.downPct === 0)).toBe(true);
    expect(report.monsters).toEqual([expect.objectContaining({ name: SEED_MONSTERS.bandit.name, taken: expect.any(Number) })]);
    expect(report.partyTaken).toBeCloseTo(report.monsters[0].dealt);

    const deadly = finished(ready({ changes: [{ target: 'monster', id: 'bandit', field: 'damage', value: 5000 }] }), 20);
    expect(deadly.losses).toBeGreaterThan(0);
    expect(deadly.wins + deadly.losses + deadly.stalls).toBe(20);
    expect(deadly.party.every(m => m.downPct! >= deadly.losses * 5)).toBe(true);
    expect(deadly.ci[1]).toBeLessThan(report.ci[0]);
  });

  it('has an empty report before its first fight ends', () => {
    expect(createSimBatch(ready(), 5, 1).report()).toMatchObject({ runs: 0, winPct: 0, medianMs: 0 });
  });
});
