import { describe, expect, it, vi } from 'vitest';
import {
  COMBAT_SCROLL_KINDS, buildClientCombatSnapshot, cloneCombatState, combatScrollProblems, combatScrollsWork, createDuel, createPartyCombatState,
  getItemEffectText, marketKindOf, useCombatScroll,
} from '../src/index';
import type { CombatScrollUse, CombatScrollKind, DotEffect, ItemDefinition, PartyCombatState } from '../src/index';
import { activeSkill, makeMonster, makePlayer, passiveSkill, player, runTo } from './combatTestUtils';

const BIG = activeSkill({ id: 'big', name: 'Big Hit', cooldown: 60 });
const SMALL = activeSkill({ id: 'small', name: 'Small Hit', cooldown: 30 });
const AURA = passiveSkill({ id: 'aura' });

function fight(): PartyCombatState {
  const state = createPartyCombatState([
    makePlayer('Ann', 4, { skills: [BIG, SMALL, AURA] }),
    makePlayer('Bo', 1, { skills: [SMALL] }),
    makePlayer('Ann', 7, { skills: [SMALL, BIG], isHenchman: true }),
  ], [makeMonster(4, { tier: 'boss' })]);
  runTo(state, 500);
  for (const p of state.players) for (const skill of p.equippedSkills) if (skill?.type === 'active') p.skillCooldowns[skill.id] = skill.id === 'big' ? 40_000 : 20_000;
  return state;
}

const use = (kind: CombatScrollKind, changes: Partial<CombatScrollUse> = {}): CombatScrollUse =>
  ({ username: 'Ann', scrollName: 'Old Scroll', effect: { kind }, targetPos: 4, ...changes });
const dot = (name: string, damagePerTick: number, ticksRemaining: number): DotEffect =>
  ({ sourceUsername: 'x', name: name.toLowerCase(), label: name, damagePerTick, ticksRemaining, damageType: 'nature' });

function refused(state: PartyCombatState, what: CombatScrollUse, reason: string): void {
  const before = structuredClone(state);
  expect(useCombatScroll(state, what)).toEqual({ ok: false, reason });
  expect(state).toEqual(before);
}

describe('a scroll that makes a skill ready', () => {
  it('ends that skill\'s charge on an ally and touches nothing else', () => {
    const state = fight();
    const bo = player(state, 'Bo');
    Object.assign(bo, { recoveryRemainingMs: 700, recoveryTotalMs: 900, actionRemainingMs: 700 });
    const random = vi.spyOn(Math, 'random');
    const before = structuredClone(state);
    const outcome = useCombatScroll(state, use('reset_skill', { targetPos: 1, skillId: 'small' }));
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
    expect(outcome).toMatchObject({ ok: true, tick: { finished: false, logEntries: ["Ann reads an Old Scroll: Bo's Small Hit is ready!"], logKinds: ['skill'] } });
    expect(outcome.ok && outcome.tick.events).toEqual([
      expect.objectContaining({ id: before.nextEventId, kind: 'skill_ready', src: { side: 'player', pos: 4 }, dst: { side: 'player', pos: 1 }, skill: 'Small Hit', skillId: 'small' }),
    ]);
    before.nextEventId++;
    before.players.find(p => p.username === 'Bo')!.skillCooldowns.small = 0;
    before.players.find(p => p.gridPosition === 4)!.scrollUsed = true;
    expect(state).toEqual(before);
  });

  it('lets the skill be used at the next action', () => {
    const state = fight();
    useCombatScroll(state, use('reset_skill', { skillId: 'big' }));
    const { events } = runTo(state, 3000);
    expect(events.find(e => e.kind === 'attack' && e.src?.pos === 4 && e.skillId)).toMatchObject({ skillId: 'big' });
  });

  it('needs a charging active skill, and picks a hire\'s longest charge itself', () => {
    const state = fight();
    const ann = state.players.find(p => p.gridPosition === 4)!;
    refused(state, use('reset_skill'), 'pick_skill');
    for (const skillId of ['aura', 'attack', 'nothing']) refused(state, use('reset_skill', { skillId }), 'not_charging');
    ann.skillCooldowns.small = 0;
    refused(state, use('reset_skill', { skillId: 'small' }), 'not_charging');
    expect(useCombatScroll(state, use('reset_skill', { targetPos: 7 }))).toMatchObject({ ok: true, tick: { events: [{ skillId: 'big' }] } });
    expect(state.players.find(p => p.isHenchman)!.skillCooldowns).toEqual({ big: 0, small: 20_000 });
  });
});

describe('a scroll that ends damage over time', () => {
  it('ends every stack of the one with the most damage left, and no stun or curse', () => {
    const state = fight();
    const bo = player(state, 'Bo');
    bo.dots = [dot('Sting', 9, 1), dot('Venom', 3, 4), dot('Venom', 3, 5), dot('Rot', 5, 4)];
    bo.debuffs = [{ type: 'weaken', value: 1, remainingMs: 5000 }];
    bo.stunRemainingMs = 1000;
    const outcome = useCombatScroll(state, use('remove_dot', { targetPos: 1 }));
    expect(outcome).toMatchObject({ ok: true, tick: { events: [{ kind: 'cleanse', skill: 'Old Scroll', name: 'Venom', dst: { pos: 1 } }], logEntries: ['Ann reads an Old Scroll: Bo is free of Venom.'] } });
    expect(bo.dots.map(d => d.name)).toEqual(['sting', 'rot']);
    expect(bo.debuffs).toHaveLength(1);
    expect(bo.stunRemainingMs).toBe(1000);
  });

  it('is refused when there is none', () => refused(fight(), use('remove_dot'), 'no_dot'));
});

describe('who may use one', () => {
  it('is one per player per fight, whatever the scroll', () => {
    const state = fight();
    const [ann, bo] = [4, 1].map(pos => state.players.find(p => p.gridPosition === pos)!);
    ann.dots = [dot('Venom', 1, 2)];
    expect(useCombatScroll(state, use('reset_skill', { skillId: 'big' })).ok).toBe(true);
    refused(state, use('remove_dot'), 'used');
    refused(cloneCombatState(state), use('remove_dot'), 'used');
    expect(useCombatScroll(state, use('remove_dot', { username: 'Bo' })).ok).toBe(true);
    expect(bo.scrollUsed).toBe(true);
  });

  it('refuses the fallen, the stunned, strangers, hires and fallen targets', () => {
    const state = fight();
    const ann = state.players.find(p => p.gridPosition === 4)!;
    ann.dots = [dot('Venom', 1, 2)];
    refused(state, use('remove_dot', { username: 'Cy' }), 'not_in_fight');
    refused(state, use('remove_dot', { targetPos: 0 }), 'target_gone');
    player(state, 'Bo').currentHp = 0;
    refused(state, use('remove_dot', { targetPos: 1 }), 'target_gone');
    refused(state, use('remove_dot', { username: 'Bo' }), 'fallen');
    ann.stunRemainingMs = 1;
    refused(state, use('remove_dot'), 'stunned');
    refused({ ...state, players: state.players.filter(p => p.isHenchman) }, use('remove_dot', { targetPos: 7 }), 'not_in_fight');
  });

  it('refuses a fight that has not begun, is over, or is a duel', () => {
    refused(createPartyCombatState([makePlayer('Ann', 4)], [makeMonster(4)]), use('remove_dot'), 'not_started');
    const over = fight();
    over.finished = true;
    refused(over, use('remove_dot'), 'over');
    const { a: side } = createDuel([makePlayer('Ann', 4)], [makePlayer('Bo', 4)]);
    refused(side, use('remove_dot'), 'easy_fight');
  });

  it('works in special fights and against living bosses only', () => {
    expect(combatScrollsWork(true, [])).toBe(true);
    expect(combatScrollsWork(false, [{ hp: 5 }, { tier: 'elite', hp: 5 }, { tier: 'boss', hp: 0 }, { tier: 'boss', hp: 5, passive: true }])).toBe(false);
    for (const tier of ['boss', 'raid'] as const) expect(combatScrollsWork(false, [{ tier, hp: 1 }])).toBe(true);
  });
});

it('shows in snapshots only once used', () => {
  const state = fight();
  expect(JSON.stringify([state, buildClientCombatSnapshot(state, 1, true)])).not.toContain('scrollUsed');
  useCombatScroll(state, use('reset_skill', { skillId: 'big' }));
  for (const full of [true, false]) {
    expect(buildClientCombatSnapshot(state, 1, full).units.filter(u => u.scrollUsed).map(u => u.pos)).toEqual([4]);
  }
});

describe('the item field', () => {
  const scroll: ItemDefinition = { id: 's', name: 'S', rarity: 'common', combatScroll: { kind: 'reset_skill' } };

  it('takes each kind, alone', () => {
    expect(combatScrollProblems({})).toEqual([]);
    for (const kind of COMBAT_SCROLL_KINDS) expect(combatScrollProblems({ combatScroll: { kind } })).toEqual([]);
    for (const combatScroll of [null, true, 'reset_skill', [], {}, { kind: 'heal' }, { kind: 'toString' }, { kind: 'remove_dot', all: true }]) {
      expect(combatScrollProblems({ combatScroll }), JSON.stringify(combatScroll)).toHaveLength(1);
    }
    expect(combatScrollProblems({ ...scroll, portal: true, rune: true })[0]).toContain('portal, rune');
  });

  it('is described to players and sorted on the Market', () => {
    expect(getItemEffectText({ ...scroll, classRestriction: ['Bard'] })).toBe(
      'In a dungeon or against a boss, makes one charging skill ready at once, yours or an ally\'s. One scroll per fight [Bard]');
    expect(getItemEffectText({ ...scroll, combatScroll: { kind: 'remove_dot' } })).toContain('poison or bleed');
    expect(marketKindOf(scroll)).toBe('other');
  });
});
