import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMISSION_EXPIRY_MS, MAX_GOLD, MAX_STACK, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ClassName, HexTile, ItemDefinition, RecipeDefinition, ShopDefinition } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import { fakeWs, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

afterEach(() => vi.restoreAllMocks());

const ITEMS: Record<string, ItemDefinition> = {
  vest: { id: 'vest', name: 'Vest', rarity: 'common', equipSlot: 'chest', material: 'leather', damageReductionMin: 1, damageReductionMax: 5 },
  pelt: { id: 'pelt', name: 'Pelt', rarity: 'common' },
  ruby: { id: 'ruby', name: 'Ruby', rarity: 'common', socketable: true, bonusAttackMax: 1 },
  rune: { id: 'rune', name: 'Teleport Rune', rarity: 'common', rune: true },
  tonic: { id: 'tonic', name: 'Tonic', rarity: 'common', consumable: true, potion: { kind: 'heal', amount: 20 } },
  brew: {
    id: 'brew', name: 'Brew', rarity: 'common', consumable: true, classRestriction: ['Knight'],
    elixir: { durationMinutes: 30, bonuses: { flatHp: 10 } },
  },
};

/** What a deploy could turn the riveting recipe into while a job waits. */
const RUNE_RIVET: RecipeDefinition = { id: 'rivet', name: 'Rivet +1', durationSeconds: 10, ingredients: [{ itemId: 'pelt', quantity: 2 }], result: { itemId: 'rune', quantity: 1 } };

const RECIPES: Record<string, RecipeDefinition> = {
  rivet: {
    id: 'rivet', name: 'Rivet +1', classRestriction: ['Knight'], requiredCraftLevel: 1, durationSeconds: 10, xpReward: 10,
    ingredients: [{ itemId: 'pelt', quantity: 2 }], enhance: { action: 'upgrade', materials: ['leather'], toLevel: 1 },
  },
  drill: { id: 'drill', name: 'Drill', classRestriction: ['Knight'], durationSeconds: 10, ingredients: [], enhance: { action: 'open_socket' } },
};

const SHOPS: Record<string, ShopDefinition> = {
  smithy: { id: 'smithy', name: 'Smithy', inventory: [], services: [{ recipeId: 'rivet', price: 30 }, { recipeId: 'drill', price: 10 }] },
};

function content(): ContentStore {
  const base = itemRulesContent({ items: ITEMS, recipes: RECIPES, shops: SHOPS });
  const getItem = (id: string) => ITEMS[id] ?? resolveItemVariant(id, x => ITEMS[x]);
  return Object.assign(base, {
    getItem,
    itemTable: () => new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? getItem(key) : undefined) }),
    getTileById: (id: string) => ({ id, shopId: 'smithy' }),
  });
}

async function enter(pm: PlayerManager, username: string, className: ClassName, inventory: Record<string, number> = {}): Promise<PlayerSession> {
  const session = await pm.login(fakeWs(), username);
  session.setClass(className);
  for (const [itemId, count] of Object.entries(inventory)) session.addToInventory(itemId, count);
  return session;
}

async function friendsPair(): Promise<{ pm: PlayerManager; owner: PlayerSession; smith: PlayerSession }> {
  const pm = itemRulesManager(content(), ['ann', 'kit']);
  const owner = await enter(pm, 'ann', 'Bard', { vest: 1, pelt: 2 });
  const smith = await enter(pm, 'kit', 'Knight');
  owner.grantGold(100, 'gold_gifts');
  pm.friends.sendRequest('ann', 'kit');
  pm.friends.acceptRequest('kit', 'ann');
  return { pm, owner, smith };
}

describe('commissions', () => {
  it('lists friends who could do the work', async () => {
    const { pm } = await friendsPair();
    expect(pm.commissionCrafters('ann')).toEqual([{ username: 'kit', className: 'Knight', level: 1, craftLevel: 1 }]);
  });

  it('turns down work the crafter has not learned', async () => {
    const { pm, owner, smith } = await friendsPair();
    const before = { ...owner.getInventory() };
    vi.spyOn(pm['content'], 'getRecipe').mockImplementation((id: string) => RECIPES[id] && { ...RECIPES[id], mustLearn: true });
    expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25)).toBe("kit hasn't learned that work yet.");
    expect(owner.getInventory()).toEqual(before);
    (smith as unknown as { knownRecipes: Set<string> }).knownRecipes.add('rivet');
    expect(pm.commissionCrafters('ann')[0].knownRecipeIds).toEqual(['rivet']);
    expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25)).toBeNull();
  });

  it('holds the item, materials and tip until the crafter answers', async () => {
    const { pm, owner } = await friendsPair();
    expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25)).toBeNull();
    expect(owner.getInventory()).toEqual({});
    expect(owner.getGold()).toBe(75);
    const [view] = pm.getSocialState('kit').commissions ?? [];
    expect(view).toMatchObject({ owner: 'ann', crafter: 'kit', recipeName: 'Rivet +1', targetKey: 'vest', accepted: false, successChance: 0.1 });
  });

  it('refuses a crafter of the wrong class and a stranger', async () => {
    const { pm } = await friendsPair();
    await enter(pm, 'bo', 'Mage');
    expect(pm.requestCommission('ann', 'bo', 'rivet', { targetKey: 'vest' }, 0)).toMatch(/party members, friends and guildmates/);
    pm.friends.sendRequest('ann', 'bo');
    pm.friends.acceptRequest('bo', 'ann');
    expect(pm.requestCommission('ann', 'bo', 'rivet', { targetKey: 'vest' }, 0)).toBe("bo can't do that work.");
  });

  it('runs in the crafter\'s queue and sends the item back to the owner, tip to the crafter', async () => {
    const { pm, owner, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25, 0);
    const id = pm.commissions.all()[0].id;
    expect(pm.respondCommission('kit', id, true, 0)).toBeNull();
    expect(smith.craftQueueLength()).toBe(1);

    vi.spyOn(Math, 'random').mockReturnValue(0);
    smith.processCraftCompletions(10_000);

    expect(owner.getInventory()).toEqual({ 'vest~u1': 1 });
    expect(smith.getInventory()).toEqual({});
    expect(smith.getGold()).toBe(25);
    expect(pm.commissions.all()).toEqual([]);
  });

  it('mails the part of a tip that a full purse can\'t hold', async () => {
    const { pm, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25, 0);
    pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0);
    smith.grantGold(MAX_GOLD - 10, 'gold_gifts');
    smith.processCraftCompletions(10_000);
    expect(smith.getGold()).toBe(MAX_GOLD);
    const [entry] = pm.mailboxes.getMailbox('kit');
    expect(entry).toMatchObject({ gold: 15, commission: true, fromUsername: 'ann', goldReason: 'gold_tips_earned' });
    smith.deductGold(100);
    expect(pm.acceptGift('kit', entry.id)).toBeNull();
    expect(smith.getGold()).toBe(MAX_GOLD - 85);
  });

  it('returns the item unchanged on a failure, materials used up', async () => {
    const { pm, owner, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 0, 0);
    pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0);
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    smith.processCraftCompletions(10_000);
    expect(owner.getInventory()).toEqual({ vest: 1 });
  });

  it('gives everything back when a deploy turns the recipe into one for runes', async () => {
    const { pm, owner, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 25, 0);
    pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0);
    vi.spyOn(pm['content'], 'getAllRecipes').mockReturnValue({ ...RECIPES, rivet: RUNE_RIVET });
    smith.processCraftCompletions(10_000);
    expect(owner.getInventory()).toEqual({ vest: 1, pelt: 2 });
    expect(owner.getGold()).toBe(100);
    expect(smith.getInventory()).toEqual({});
    expect(smith.getGold()).toBe(0);
    expect(pm.commissions.all()).toEqual([]);
  });

  it('gives everything back when declined, withdrawn, cancelled or left unanswered', async () => {
    const { pm, owner, smith } = await friendsPair();
    const ask = () => {
      expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 5, 0)).toBeNull();
      return pm.commissions.all()[0].id;
    };
    const backHome = () => {
      expect(owner.getInventory()).toEqual({ vest: 1, pelt: 2 });
      expect(owner.getGold()).toBe(100);
      expect(pm.commissions.all()).toEqual([]);
    };

    expect(pm.respondCommission('kit', ask(), false)).toBeNull();
    backHome();
    expect(pm.withdrawCommission('ann', ask())).toBeNull();
    backHome();
    const id = ask();
    pm.respondCommission('kit', id, true, 0);
    expect(pm.withdrawCommission('ann', id)).toMatch(/already started/);
    expect(smith.handleCraftCancel(0, 1)).toBe(true);
    backHome();
    ask();
    pm.tickAllCrafting(COMMISSION_EXPIRY_MS + 1);
    backHome();
  });

  it('puts a returned item in the mailbox when the bags are full, and it can\'t be sent back', async () => {
    const { pm, owner, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'drill', { targetKey: 'vest' }, 0, 0);
    pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0);
    owner.addToInventory('vest~s_', 99);
    smith.processCraftCompletions(10_000);
    const [entry] = pm.mailboxes.getMailbox('ann');
    expect(entry).toMatchObject({ itemId: 'vest~s_', quantity: 1, commission: true });
    expect(pm.denyGift('ann', entry.id)).toMatch(/can't be sent back/);
  });

  it('hands back an accepted commission whose job was lost', async () => {
    const { pm, owner, smith } = await friendsPair();
    pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 5, 0);
    pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0);
    smith['craftQueue'] = { activeStartedAtMs: null, jobs: [] };
    expect(pm.reconcileCommissions()).toBe(1);
    expect(owner.getInventory()).toEqual({ vest: 1, pelt: 2 });
  });
});

async function atSmithy(pm: PlayerManager, inventory: Record<string, number>): Promise<PlayerSession> {
  const ann = await enter(pm, 'ann', 'Bard', inventory);
  ann.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
  ann.grantGold(50, 'gold_gifts');
  return ann;
}

describe('town artisans', () => {
  it('refund the gold when a deploy turns the recipe into one for runes', async () => {
    const pm = itemRulesManager(content(), ['ann']);
    const ann = await atSmithy(pm, { vest: 1, pelt: 2 });
    const [items, gold] = [{ ...ann.getInventory() }, ann.getGold()];
    expect(ann.handleArtisanOrder('rivet', { targetKey: 'vest' }, 0)).toBeNull();
    expect(ann.getGold()).toBeLessThan(gold);
    vi.spyOn(pm['content'], 'getAllRecipes').mockReturnValue({ ...RECIPES, rivet: RUNE_RIVET });
    ann.processCraftCompletions(10_000);
    expect(ann.getInventory()).toEqual(items);
    expect(ann.getGold()).toBe(gold);
  });

  it('works for gold in the player\'s own queue, with no class gate', async () => {
    const pm = itemRulesManager(content(), ['ann']);
    const ann = await atSmithy(pm, { vest: 1, pelt: 2 });
    expect(ann.handleArtisanOrder('rivet', { targetKey: 'vest' }, 0)).toBeNull();
    expect(ann.getGold()).toBe(20);
    vi.spyOn(Math, 'random').mockReturnValue(0.4);
    ann.processCraftCompletions(10_000);
    expect(ann.getInventory()).toEqual({ 'vest~u1': 1 });
  });

  it.each(['cancelled', 'called off by a deploy'])('mails what a full bag and purse can\'t take back when %s', async how => {
    const pm = itemRulesManager(content(), ['ann']);
    const ann = await atSmithy(pm, { vest: 1, pelt: 2 });
    expect(ann.handleArtisanOrder('rivet', { targetKey: 'vest' }, 0)).toBeNull();
    ann.addToInventory('pelt', MAX_STACK - 1);
    ann.grantGold(MAX_GOLD - ann.getGold() - 5, 'gold_gifts');
    if (how === 'cancelled') ann.handleCraftCancel(0, 1);
    else {
      vi.spyOn(pm['content'], 'getAllRecipes').mockReturnValue({ ...RECIPES, rivet: RUNE_RIVET });
      ann.processCraftCompletions(10_000);
    }
    expect(ann.getInventory()).toEqual({ vest: 1, pelt: MAX_STACK });
    expect(ann.getGold()).toBe(MAX_GOLD);
    expect(pm.mailboxes.getMailbox('ann')).toMatchObject([{ itemId: 'pelt', quantity: 1, returned: true }, { gold: 25, returned: true, goldReason: 'gold_refunds' }]);
    expect(JSON.stringify(ann.getState([]))).toContain("You couldn't carry all of it. In your mailbox: Pelt, 25 gold.");
  });

  it('opens only a first socket and refunds a cancelled order', async () => {
    const pm = itemRulesManager(content(), ['ann']);
    const ann = await atSmithy(pm, { 'vest~s_': 1 });
    expect(ann.handleArtisanOrder('drill', { targetKey: 'vest~s_' }, 0)).toMatch(/first socket/);
    ann.addToInventory('vest', 1);
    expect(ann.handleArtisanOrder('drill', { targetKey: 'vest' }, 0)).toBeNull();
    expect(ann.getGold()).toBe(40);
    ann.handleCraftCancel(0, 1);
    expect(ann.getGold()).toBe(50);
    expect(ann.getInventory()).toEqual({ 'vest~s_': 1, vest: 1 });
  });
});

describe('potion belt and elixirs', () => {
  it('belts only a potion the player holds and brings it into fights', async () => {
    const pm = itemRulesManager(content(), ['ann']);
    const ann = await enter(pm, 'ann', 'Knight', { tonic: 3, pelt: 1 });
    expect(ann.handleSetPotionBelt(0, 'pelt')).toMatch(/Only combat potions/);
    expect(ann.handleSetPotionBelt(0, 'tonic')).toBeNull();
    expect(ann.getCombatInfo()?.potions).toEqual([{ itemId: 'tonic', name: 'Tonic', effect: { kind: 'heal', amount: 20 }, uses: 2 }]);
    ann.consumePotions({ tonic: 2 });
    expect(ann.getInventoryCount('tonic')).toBe(1);
    expect(ann.toSaveData().potionBelt).toEqual(['tonic']);
  });

  it('drinks an elixir for its class and adds its bonuses until it runs out', async () => {
    const pm = itemRulesManager(content(), ['ann', 'bo']);
    const ann = await enter(pm, 'ann', 'Knight', { brew: 1 });
    const bo = await enter(pm, 'bo', 'Mage', { brew: 1 });
    expect(bo.handleDrinkElixir('brew')).toMatch(/Only Knight/);
    const before = ann.getCombatInfo()!.maxHp;
    expect(ann.handleDrinkElixir('brew')).toBeNull();
    expect(ann.getInventoryCount('brew')).toBe(0);
    expect(ann.getCombatInfo()!.maxHp).toBe(before + 10);
    expect(ann.toSaveData().activeElixir?.itemId).toBe('brew');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
    expect(ann.getCombatInfo()!.maxHp).toBe(before);
    expect(ann.toSaveData().activeElixir).toBeUndefined();
  });
});
