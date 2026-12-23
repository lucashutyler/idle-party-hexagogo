import { hasHomes, homePlanKindProblems } from '../src/hex/GuildHall';
import { describe, expect, it } from 'vitest';
import {
  MAX_HOME_PLANS, firstFreeSpot, fitsInHome, furnishingProblems, homePlanCountProblem, homePlanProblems, roomHomePlansProblems, squaresOf,
} from '../src/systems/HomeTypes';

const plan = (changes: Record<string, unknown> = {}) => ({ id: 'loft', name: 'Loft', description: 'High up.', kind: 'player', cols: 5, rows: 4, price: 10, ...changes });

describe('homePlanProblems', () => {
  it('takes a sound plan, with and without what is optional', () => {
    expect(homePlanProblems(plan())).toEqual([]);
    expect(homePlanProblems(plan({ requiredLevel: 3, blocked: [{ col: 4, row: 3 }] }))).toEqual([]);
  });

  it.each([
    [{ kind: 'town' }, 'kind'], [{ cols: 9 }, 'cols'], [{ cols: 2 }, 'cols'], [{ rows: 7 }, 'rows'], [{ price: -1 }, 'price'], [{ price: 1.5 }, 'price'],
    [{ name: '' }, 'name'], [{ requiredLevel: 0 }, 'requiredLevel'], [{ blocked: [{ col: 5, row: 0 }] }, 'blocked'], [{ blocked: [{ col: 0, row: 0 }, { col: 0, row: 0 }] }, 'more than once'],
    [{ blocked: 'x' }, 'blocked'], [{ bonus: 1 }, 'bonus'],
  ])('refuses %j', (changes, word) => {
    expect(homePlanProblems(plan(changes)).join(' ')).toContain(word);
  });

  it('refuses what is no object, and too many plans', () => {
    expect(homePlanProblems(null)).toHaveLength(1);
    expect(homePlanCountProblem(MAX_HOME_PLANS)).toBeNull();
    expect(homePlanCountProblem(MAX_HOME_PLANS + 1)).toContain('at most');
  });
});

describe('furnishingProblems', () => {
  it('allows ordinary items and furniture', () => {
    expect(furnishingProblems({})).toEqual([]);
    expect(furnishingProblems({ furnishing: { width: 3, height: 1 } })).toEqual([]);
  });

  it.each([[{ width: 0, height: 1 }], [{ width: 4, height: 1 }], [{ width: 1 }], [{ width: 1, height: 1, comfort: 5 }], [3], [null]])('refuses the size %j', furnishing => {
    expect(furnishingProblems({ furnishing })).toHaveLength(1);
  });

  it('refuses furniture that is worn or used', () => {
    expect(furnishingProblems({ furnishing: { width: 1, height: 1 }, equipSlot: 'head', consumable: true }).join()).toMatch(/equipSlot.*consumable/);
  });
});

it('checks the list of a room', () => {
  expect(roomHomePlansProblems(undefined)).toEqual([]);
  expect(roomHomePlansProblems(['a', 'b'])).toEqual([]);
  for (const bad of [[], ['a', 'b', 'c', 'd', 'e'], ['a', 'a'], [''], 'a']) expect(roomHomePlansProblems(bad)).toHaveLength(1);
});

describe('fitting furniture', () => {
  const floor = { cols: 4, rows: 3, blocked: [{ col: 0, row: 0 }] };
  const table = { width: 2, height: 1 };

  it('covers squares to the right and down', () => {
    expect(squaresOf({ col: 1, row: 1, width: 2, height: 2 })).toEqual([{ col: 1, row: 1 }, { col: 2, row: 1 }, { col: 1, row: 2 }, { col: 2, row: 2 }]);
  });

  it.each([
    [{ col: 1, row: 0 }, true], [{ col: 2, row: 2 }, true], [{ col: 3, row: 0 }, false], [{ col: 0, row: 0 }, false], [{ col: -1, row: 1 }, false], [{ col: 0, row: 3 }, false], [{ col: 0.5, row: 1 }, false],
  ])('at %j: %s', (spot, fits) => {
    expect(fitsInHome(floor, [], { ...spot, ...table })).toBe(fits);
  });

  it('never overlaps, and finds the first free place', () => {
    const others = [{ col: 2, row: 0, ...table }];
    expect(fitsInHome(floor, others, { col: 1, row: 0, ...table })).toBe(false);
    expect(firstFreeSpot(floor, others, table)).toEqual({ col: 0, row: 1 });
    expect(firstFreeSpot(floor, others, { width: 4, height: 3 })).toBeUndefined();
  });
});

it('keeps homes out of guild halls and their floors out of other rooms', () => {
  const planOf = (id: string) => ({ loft: { kind: 'player' as const }, boards: { kind: 'guild' as const } })[id];
  const room = { homePlanIds: ['loft', 'boards', 'gone'] };
  expect(homePlanProblems(plan({ kind: 'guild' }) as never)).toEqual([]);
  expect(homePlanKindProblems(room, true, planOf)).toEqual([expect.stringContaining("'loft'")]);
  expect(homePlanKindProblems(room, false, planOf)).toEqual([expect.stringContaining("'boards'")]);
  expect([hasHomes(room, undefined), hasHomes(room, { guildHall: true }), hasHomes({}, undefined)]).toEqual([true, false, false]);
});
