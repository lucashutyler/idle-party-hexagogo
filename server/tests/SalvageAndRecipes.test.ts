import { describe, expect, it, vi } from 'vitest';
import { HexGrid, HexTile, MAX_STACK, offsetToCube, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ItemDefinition, QuestDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

const item = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: `Test ${id}`, rarity: 'common', value: 3, ...extra });

const ITEMS: Record<string, ItemDefinition> = Object.fromEntries([
  item('scrap'), item('dust'), item('gem', { socketable: true }), item('rope'),
  item('sword', { equipSlot: 'mainhand', salvage: [{ itemId: 'scrap', quantity: 2 }, { itemId: 'dust', quantity: 1, chance: 0.5 }] }),
  item('relic', { salvage: [{ itemId: 'scrap', quantity: 1 }] }),
  item('scroll', { teachesRecipeId: 'secret' }), item('mage_scroll', { teachesRecipeId: 'mage_only' }), item('lost_scroll', { teachesRecipeId: 'gone' }),
].map(def => [def.id, def]));

const recipe = (id: string, extra: Partial<RecipeDefinition> = {}): RecipeDefinition => ({
  id, name: `Recipe ${id}`, durationSeconds: 60, ingredients: [], result: { itemId: 'rope', quantity: 1 }, mustLearn: true, ...extra,
} as RecipeDefinition);
const RECIPES = { secret: recipe('secret'), mage_only: recipe('mage_only', { classRestriction: ['Mage'] }), from_quest: recipe('from_quest') };

const QUESTS: Record<string, QuestDefinition> = {
  q_relic: { id: 'q_relic', name: 'Relic', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'relic', count: 1 }], rewards: [{ kind: 'xp', amount: 1 }] },
  q_learn: { id: 'q_learn', name: 'Learn', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'rope', count: 1 }], rewards: [{ kind: 'recipe', recipeId: 'from_quest' }] },
};

function world(): ContentStore {
  const getItem = (id: string) => ITEMS[id] ?? resolveItemVariant(id, x => ITEMS[x]);
  return Object.assign(itemRulesContent({ items: ITEMS, recipes: RECIPES, quests: QUESTS }), {
    getItem,
    getAllTileTypes: () => ({}),
    itemTable: () => new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? getItem(key) : undefined) }),
  });
}

async function knight(inventory: Record<string, number>): Promise<PlayerSession> {
  return enterAsKnight(itemRulesManager(world(), ['hero']), 'hero', inventory);
}

const bags = (session: PlayerSession) => ({ ...session.getInventory() });

function reload(session: PlayerSession, extra: Record<string, unknown> = {}): PlayerSession {
  const grid = new HexGrid();
  grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
  return PlayerSession.fromSaveData({ ...JSON.parse(JSON.stringify(session.toSaveData())), ...extra }, wrapGrids(grid), world());
}

describe('salvaging', () => {
  it('swaps the copies for their materials and says so', async () => {
    const session = await knight({ sword: 3 });
    const rolls = [0.1, 0.9];
    expect(session.handleSalvageItems('sword', 2, () => rolls.shift()!)).toBeNull();
    expect(bags(session)).toEqual({ sword: 1, scrap: 4, dust: 1 });
    expect(session.getState([]).combatLog.at(-1)?.text).toBe('Salvaged Test sword x2: 4 Test scrap, 1 Test dust.');
  });

  it('gives back a set gem', async () => {
    const session = await knight({ 'sword~sgem': 1 });
    expect(session.handleSalvageItems('sword~sgem', 1, () => 0.9)).toBeNull();
    expect(bags(session)).toEqual({ scrap: 2, gem: 1 });
  });

  it.each([
    ['a full stack of a certain material', { sword: 1, scrap: MAX_STACK - 1 }],
    ['a full stack of a material that only might come', { sword: 1, dust: MAX_STACK }],
  ])('changes nothing beside %s', async (_label, inventory) => {
    const session = await knight(inventory);
    expect(session.handleSalvageItems('sword', 1, () => 0.9)).toMatchObject({ code: 'item_use_refused', message: expect.stringMatching(/room/) });
    expect(bags(session)).toEqual(inventory);
  });

  it.each([
    ['an item without a table', 'rope', 1, /can't be salvaged/],
    ['more than is held', 'sword', 3, /no longer have/],
    ['an item they do not have', 'gem', 1, /no longer have/],
    ['an inherited key', 'constructor', 1, /no longer have/],
    ['none', 'sword', 0, /Invalid/],
    ['part of one', 'sword', 0.5, /Invalid/],
    ['a quest item', 'relic', 1, /quest/],
  ])('refuses %s', async (_label, itemId, quantity, message) => {
    const session = await knight({ sword: 2, rope: 1, relic: 1 });
    const before = bags(session);
    expect(session.handleSalvageItems(itemId, quantity)?.message).toMatch(message);
    expect(bags(session)).toEqual(before);
  });

  it('never takes a worn item', async () => {
    const session = await knight({ sword: 1 });
    session.handleEquipItem('sword');
    expect(session.handleSalvageItems('sword', 1)).not.toBeNull();
    expect(session.getPublicProfile()!.equipment.mainhand).toBe('sword');
  });

  it('sends the player what the materials are', async () => {
    const session = await knight({ sword: 1 });
    expect(session.getState([]).itemDefinitions.dust?.name).toBe('Test dust');
  });
});

describe('learning recipes', () => {
  it('uses up a scroll once and unlocks the recipe', async () => {
    const session = await knight({ scroll: 2 });
    expect(session.handleCraftQueue('secret')).toEqual({ ok: false, reason: 'not_learned' });
    expect(session.getState([]).character?.knownRecipeIds).toBeUndefined();
    expect(session.handleLearnRecipe('scroll')).toBeNull();
    expect(bags(session)).toEqual({ scroll: 1 });
    expect(session.getKnownRecipeIds()).toEqual(['secret']);
    expect(session.handleCraftQueue('secret')).toEqual({ ok: true });
    expect(session.handleLearnRecipe('scroll')?.message).toMatch(/already know/);
    expect(bags(session)).toEqual({ scroll: 1 });
  });

  it.each([
    ['mage_scroll', /Only Mage/],
    ['lost_scroll', /teaches nothing/],
    ['rope', /teaches nothing/],
    ['scroll', /don't have/],
  ])('keeps %s when it teaches nothing new', async (itemId, message) => {
    const inventory = { mage_scroll: 1, lost_scroll: 1, rope: 1 };
    const session = await knight(inventory);
    expect(session.handleLearnRecipe(itemId)?.message).toMatch(message);
    expect(bags(session)).toEqual(inventory);
    expect(session.getKnownRecipeIds()).toEqual([]);
  });

  it('gives a quest its recipe reward', async () => {
    const session = await knight({ rope: 1 });
    expect(session.quests.accept(QUESTS.q_learn, { playerLevel: 1, partySize: 1, currentTileId: 'tile-start' })).toBeNull();
    session.addToInventory('rope', 1);
    vi.spyOn(session as unknown as { getCurrentNpc: () => unknown }, 'getCurrentNpc').mockReturnValue({ id: 'n', name: 'N', questIds: ['q_learn'] });
    expect(session.handleTurnInQuest('q_learn')).toEqual({ success: true });
    expect(session.getKnownRecipeIds()).toEqual(['from_quest']);
  });

  it('survives a save, ignores a damaged one, and ends with a full reset', async () => {
    const session = await knight({ scroll: 1 });
    session.handleLearnRecipe('scroll');
    expect(reload(session).getKnownRecipeIds()).toEqual(['secret']);
    expect(reload(session, { knownRecipeIds: 'secret', boundRoomId: 7 }).getKnownRecipeIds()).toEqual([]);
    expect(reload(session, { knownRecipeIds: undefined }).getKnownRecipeIds()).toEqual([]);
    session.resetForMasterReset(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
    expect(session.getKnownRecipeIds()).toEqual([]);
  });
});
