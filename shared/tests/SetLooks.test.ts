import { describe, expect, it } from 'vitest';
import {
  MAX_SET_LOOK_NAME, SET_EFFECTS, activeSetLook, getSetTierText, isFaintSetLook, setLookAt, setLookName, setLookProblems, setLooksProblems,
} from '../src/systems/SetLooks';
import type { SetLook } from '../src/systems/SetLooks';
import { computeActiveSetBonuses, migrateLegacySet, normalizeBreakpoints } from '../src/systems/SetTypes';
import type { SetBreakpoint, SetDefinition } from '../src/systems/SetTypes';

const EMBER: SetLook = { effect: 'embers', color: '#ff8a3d', color2: '#ffd27a', name: 'Ember Aura' };
const FROST: SetLook = { effect: 'frost', color: '#8fd8ff' };

const tier = (piecesRequired: number, look?: SetLook): SetBreakpoint => ({ piecesRequired, bonuses: { flatHp: piecesRequired }, ...(look && { look }) });
const set = (id: string, breakpoints: SetBreakpoint[], changes: Partial<SetDefinition> = {}): SetDefinition =>
  ({ id, name: id, itemIds: ['a', 'b', 'c'].map(piece => `${id}_${piece}`), breakpoints, ...changes });
const byId = (...sets: SetDefinition[]) => Object.fromEntries(sets.map(s => [s.id, s]));
const wearing = (...ids: string[]) => Object.fromEntries(ids.map((id, i) => [`slot${i}`, id]));

describe('what a set look may be', () => {
  it('takes every effect, with or without a second colour and a name', () => {
    for (const effect of SET_EFFECTS) expect(setLookProblems({ effect, color: '#ABCDEF' })).toEqual([]);
    expect(setLookProblems(EMBER)).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['nothing', null, 'must be an object'],
    ['a list', [], 'must be an object'],
    ['an effect that is not there', { ...FROST, effect: 'lasers' }, 'look.effect'],
    ['an effect named after an object\'s own parts', { ...FROST, effect: 'constructor' }, 'look.effect'],
    ['styles in a colour', { ...FROST, color: 'red;background:url(//x.test)' }, 'look.color '],
    ['no colour', { effect: 'frost' }, 'look.color '],
    ['a bad second colour', { ...FROST, color2: '#fff' }, 'look.color2'],
    ['tags in the name', { ...FROST, name: '<b>Rime</b>' }, 'look.name'],
    ['a long name', { ...FROST, name: 'x'.repeat(MAX_SET_LOOK_NAME + 1) }, 'look.name'],
    ['a field that does nothing', { ...FROST, damagePercent: 5 }, 'damagePercent'],
  ])('refuses %s', (_, look, problem) => {
    expect(setLookProblems(look).join(' ')).toContain(problem);
  });

  it('says which set and tier a problem is in', () => {
    expect(setLooksProblems(set('sun', [tier(1), tier(2, { ...FROST, color: 'blue' })]))).toEqual([expect.stringContaining("Set 'sun' tier for 2 worn: look.color")]);
    expect(setLooksProblems(set('sun', [tier(1), tier(2, FROST)]))).toEqual([]);
  });

  it('names the tier by its pieces, however the tiers were sent', () => {
    expect(setLooksProblems(set('sun', [tier(2, { ...FROST, color: 'blue' }), tier(1)]))).toEqual([expect.stringContaining('tier for 2 worn: look.color')]);
  });

  it('refuses a look on the set itself, which tidying would drop', () => {
    const misplaced = { ...set('sun', [tier(1)]), look: FROST };
    expect(setLooksProblems(misplaced)).toEqual([expect.stringContaining("Set 'sun' look belongs on a tier")]);
    expect(migrateLegacySet(misplaced)).not.toHaveProperty('look');
    expect(setLooksProblems({ id: 'old', look: FROST })).toHaveLength(1);
    expect(setLooksProblems({ id: 'old' })).toEqual([]);
  });

  it('calls a colour that hardly shows faint', () => {
    expect(isFaintSetLook({ effect: 'shadow', color: '#000000' })).toBe(true);
    expect(isFaintSetLook({ ...FROST, color2: '#101020' })).toBe(true);
    expect(isFaintSetLook(EMBER)).toBe(false);
  });
});

describe('the look gear gives', () => {
  const sun = set('sun', [tier(1), tier(2, FROST), tier(3)]);

  it('starts at its tier, and stays when a higher tier has none', () => {
    expect(activeSetLook(wearing('sun_a'), byId(sun))).toBeNull();
    expect(activeSetLook(wearing('sun_a', 'sun_b'), byId(sun))).toEqual(FROST);
    expect(activeSetLook(wearing('sun_a', 'sun_b', 'sun_c'), byId(sun))).toEqual(FROST);
    expect(activeSetLook({ slot0: null }, byId(sun))).toBeNull();
  });

  it('is known for any number of pieces of one set', () => {
    expect([0, 1, 2, 3].map(pieces => setLookAt(sun, pieces))).toEqual([undefined, undefined, FROST, FROST]);
    expect(setLookAt(set('sun', [tier(3, EMBER), tier(1, FROST)]), 3)).toEqual(EMBER);
  });

  it('is one: the tier with the most pieces, then the lower set id, in any order', () => {
    const moon = set('moon', [tier(2, EMBER)]);
    const big = set('zeal', [tier(3, EMBER)]);
    const worn = wearing('sun_a', 'sun_b', 'moon_a', 'moon_b');
    expect(activeSetLook(worn, byId(sun, moon))).toEqual(EMBER);
    expect(activeSetLook(worn, byId(moon, sun))).toEqual(EMBER);
    expect(activeSetLook(wearing('sun_a', 'sun_b', 'zeal_a', 'zeal_b', 'zeal_c'), byId(sun, big))).toEqual(EMBER);
  });

  it('counts enhanced pieces, each once', () => {
    expect(activeSetLook(wearing('sun_a~u2', 'sun_b~u1~sruby'), byId(sun))).toEqual(FROST);
    expect(activeSetLook(wearing('sun_a~u1', 'sun_a~u2'), byId(sun))).toBeNull();
  });

  it('follows the set\'s class, and skips a look it can\'t read', () => {
    const knights = set('sun', [tier(1, FROST)], { classRestriction: ['Knight'] });
    expect(activeSetLook(wearing('sun_a'), byId(knights), 'Knight')).toEqual(FROST);
    expect(activeSetLook(wearing('sun_a'), byId(knights), 'Mage')).toBeNull();
    const newer = set('sun', [tier(1, FROST), tier(2, { ...EMBER, effect: 'comet' as never })]);
    expect(activeSetLook(wearing('sun_a', 'sun_b'), byId(newer))).toEqual(FROST);
  });

  it('gives no bonus', () => {
    const worn = wearing('sun_a', 'sun_b', 'sun_c');
    expect(computeActiveSetBonuses(worn, byId(sun))).toEqual(computeActiveSetBonuses(worn, byId(set('sun', [tier(1), tier(2), tier(3)]))));
  });

  it('survives tidying and an old set has none', () => {
    expect(normalizeBreakpoints([tier(2, EMBER), tier(1)], 3)).toEqual([tier(1), tier(2, EMBER)]);
    expect(migrateLegacySet(sun).breakpoints[1].look).toEqual(FROST);
    const old = migrateLegacySet({ id: 'old', name: 'Old', itemIds: ['x'], bonuses: { flatHp: 3 } } as never);
    expect(old.breakpoints.some(bp => 'look' in bp)).toBe(false);
    expect(activeSetLook(wearing('x'), byId(old))).toBeNull();
  });
});

describe('a tier in words', () => {
  it('names the look beside the bonuses, or alone', () => {
    expect(getSetTierText(tier(3, EMBER))).toBe(`${getSetTierText(tier(3))}, Look: Ember Aura`);
    expect(getSetTierText({ bonuses: {}, look: FROST })).toBe('Look: Frost');
    expect(setLookName(FROST)).toBe('Frost');
  });
});
