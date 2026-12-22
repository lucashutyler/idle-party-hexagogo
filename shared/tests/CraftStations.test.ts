import { describe, expect, it } from 'vitest';
import { MAX_STATION_TYPES, canQueueRecipe, emptyCraftQueue, enqueueRecipe, processCompletions, stationBlock, stationProblems } from '../src/systems/CraftingTypes';
import type { CrafterContext, RecipeDefinition } from '../src/systems/CraftingTypes';

const ANYWHERE: RecipeDefinition = { id: 'bar', name: 'Bar', durationSeconds: 10, ingredients: [{ itemId: 'ore', quantity: 2 }], result: { itemId: 'bar', quantity: 1 } };
const BAR: RecipeDefinition = { ...ANYWHERE, stationTypeIds: ['forge', 'kiln'] };
const check = (recipe: RecipeDefinition, crafter?: CrafterContext, ore = 2) => canQueueRecipe(recipe, { ore }, emptyCraftQueue(), 'Knight', 1, crafter);
const AWAY = { ok: false, reason: 'wrong_station' };

describe('recipes started in a kind of room', () => {
  it('start only in a room of a type they name', () => {
    expect(check(BAR, { roomTypeId: 'forge' })).toEqual({ ok: true });
    expect(check(BAR, { roomTypeId: 'kiln' })).toEqual({ ok: true });
    expect(check(BAR, { roomTypeId: 'plains' })).toEqual(AWAY);
    expect(check(BAR, {})).toEqual(AWAY);
    expect(check(BAR)).toEqual(AWAY);
  });

  it('leave every other recipe as it was', () => {
    for (const crafter of [undefined, {}, { roomTypeId: 'plains' }]) expect(check(ANYWHERE, crafter)).toEqual({ ok: true });
    expect(stationBlock(ANYWHERE, undefined)).toBeNull();
  });

  it('don\'t bind a town artisan or a request to someone else', () => {
    expect(check(BAR, { artisan: { shopId: 's', gold: 1 } })).toEqual({ ok: true });
    expect(check(BAR, { skipStation: true })).toEqual({ ok: true });
  });

  it('name missing materials first, so nobody walks there for nothing', () => {
    expect(check(BAR, {}, 1)).toEqual({ ok: false, reason: 'missing_ingredients' });
  });

  it('take nothing when refused, and run on with nobody there', () => {
    const bags: Record<string, number> = { ore: 2 };
    const queue = emptyCraftQueue();
    expect(enqueueRecipe(BAR, bags, queue, 'Knight', 1, 0, { roomTypeId: 'plains' })).toEqual(AWAY);
    expect([bags, queue.jobs]).toEqual([{ ore: 2 }, []]);
    expect(enqueueRecipe(BAR, bags, queue, 'Knight', 1, 0, { roomTypeId: 'forge' })).toMatchObject({ ok: true });
    processCompletions({ bar: BAR }, bags, queue, 10_000);
    expect(bags).toEqual({ bar: 1 });
  });
});

describe('stationProblems', () => {
  it('accepts a missing list and 1 to the most types', () => {
    expect(stationProblems(undefined)).toEqual([]);
    expect(stationProblems(['forge'])).toEqual([]);
    expect(stationProblems(Array.from({ length: MAX_STATION_TYPES }, (_, i) => `t${i}`))).toEqual([]);
  });

  it.each([[null], ['forge'], [[]], [[1]], [['']], [['forge', 'forge']], [Array.from({ length: MAX_STATION_TYPES + 1 }, (_, i) => `t${i}`)]])('refuses %j', raw => {
    expect(stationProblems(raw)).toHaveLength(1);
  });
});
