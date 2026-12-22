import { describe, expect, it } from 'vitest';
import {
  buildItemKey, emptyCraftQueue, enqueueRecipe, getItemEffectText, makesRune, parseItemKey, plainVariant, processCompletions, resolveItemVariant, runeKey, runeProblems,
} from '../src/index';
import type { ItemDefinition, RecipeDefinition } from '../src/index';

const ROOM = '3f0c1a52-9d1b-4a77-8c1e-0a1b2c3d4e5f';
const ITEMS: Record<string, ItemDefinition> = {
  rune: { id: 'rune', name: 'Teleport Rune', rarity: 'uncommon', value: 25, rune: true },
  dust: { id: 'dust', name: 'Dust', rarity: 'common' },
  sword: { id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand' },
};
const lookup = (id: string) => ITEMS[id];
const CARVE: RecipeDefinition = { id: 'carve', name: 'Carve a Rune', durationSeconds: 10, ingredients: [{ itemId: 'dust', quantity: 1 }], result: { itemId: 'rune', quantity: 2 } };

function carve(destinationTileId?: string, recipe = CARVE) {
  const inventory: Record<string, number> = { dust: 3 };
  const queue = emptyCraftQueue();
  const result = enqueueRecipe(recipe, inventory, queue, 'Mage', 1, 0, { lookup, destinationTileId });
  return { inventory, queue, result };
}

describe('teleport rune keys', () => {
  it('hold the room, and survive building and parsing', () => {
    const key = runeKey('rune', ROOM)!;
    expect(key).toBe(`rune~t${ROOM}`);
    expect(parseItemKey(key)).toEqual({ ...plainVariant('rune'), destinationTileId: ROOM });
    expect(buildItemKey(parseItemKey(key)!)).toBe(key);
  });

  it('resolve to the plain item, for one room', () => {
    expect(resolveItemVariant(`rune~t${ROOM}`, lookup)).toEqual({ ...ITEMS.rune, id: `rune~t${ROOM}`, variant: { ...plainVariant('rune'), destinationTileId: ROOM } });
    expect(resolveItemVariant('rune', lookup)).toBe(ITEMS.rune);
  });

  it.each(['rune~t', 'rune~ta b', 'rune~t<b>', `rune~t${'x'.repeat(65)}`, `rune~u1~t${ROOM}`, `rune~t${ROOM}~t${ROOM}`, `rune~edust~t${ROOM}`, 'rune~u1', `sword~t${ROOM}`, `dust~t${ROOM}`, `sword~u1~t${ROOM}`])('refuse %s', key => {
    expect(resolveItemVariant(key, lookup)).toBeUndefined();
  });

  it('can\'t be made for an id a key can\'t hold', () => {
    for (const roomId of ['', 'a~b', 'a,b', 'a b']) expect(runeKey('rune', roomId)).toBeNull();
  });
});

describe('crafting a teleport rune', () => {
  it('makes every copy for the picked room', () => {
    const { inventory, queue, result } = carve(ROOM);
    expect(result).toEqual({ ok: true, job: { recipeId: 'carve', destinationTileId: ROOM } });
    processCompletions({ carve: CARVE }, inventory, queue, 10_000, 1, Math.random, lookup);
    expect(inventory).toEqual({ dust: 2, [`rune~t${ROOM}`]: 2 });
  });

  it('is refused without a room, taking nothing', () => {
    for (const roomId of [undefined, 'a~b']) {
      const { inventory, queue, result } = carve(roomId);
      expect(result).toEqual({ ok: false, reason: 'no_destination' });
      expect(inventory).toEqual({ dust: 3 });
      expect(queue.jobs).toEqual([]);
    }
  });

  it('names what is missing before asking for a room', () => {
    expect(enqueueRecipe(CARVE, {}, emptyCraftQueue(), 'Mage', 1, 0, { lookup })).toEqual({ ok: false, reason: 'missing_ingredients' });
  });

  it('ignores a room sent for anything else', () => {
    const plain = { ...CARVE, result: { itemId: 'sword', quantity: 1 } };
    expect(makesRune(plain, lookup)).toBe(false);
    expect(carve(ROOM, plain).result).toEqual({ ok: true, job: { recipeId: 'carve' } });
  });

  it('hands the materials back when the recipe came to make runes after the job was queued', () => {
    const inventory: Record<string, number> = { dust: 3 };
    const queue = emptyCraftQueue();
    enqueueRecipe({ ...CARVE, result: { itemId: 'sword', quantity: 1 } }, inventory, queue, 'Mage', 1, 0, { lookup });
    expect(inventory).toEqual({ dust: 2 });
    const [ended] = processCompletions({ carve: CARVE }, inventory, queue, 10_000, 1, Math.random, lookup);
    expect(ended).toMatchObject({ success: false, handedBack: true, outputs: [{ itemId: 'dust', quantity: 1 }] });
    expect(inventory).toEqual({ dust: 3 });
    expect(queue.jobs).toEqual([]);
  });

  it('hands over the plain item when the recipe stopped making runes meanwhile', () => {
    const { inventory, queue } = carve(ROOM);
    processCompletions({ carve: { ...CARVE, result: { itemId: 'sword', quantity: 1 } } }, inventory, queue, 10_000, 1, Math.random, lookup);
    expect(inventory).toEqual({ dust: 2, sword: 1 });
  });
});

describe('a rune item', () => {
  it('has rune: true and no other use', () => {
    expect(runeProblems({})).toEqual([]);
    expect(runeProblems({ rune: true })).toEqual([]);
    for (const rune of [false, 'yes', 1, null]) expect(runeProblems({ rune })).toHaveLength(1);
    for (const other of [{ equipSlot: 'head' }, { potion: { kind: 'cure' } }, { elixir: {} }, { teachesRecipeId: 'x' }, { portal: true }, { socketable: true }, { enchantment: true }]) {
      expect(runeProblems({ rune: true, ...other })).toEqual([expect.stringContaining(Object.keys(other)[0])]);
    }
  });

  it('says what it does', () => {
    expect(getItemEffectText(ITEMS.rune)).toMatch(/room it was made for/);
  });
});
