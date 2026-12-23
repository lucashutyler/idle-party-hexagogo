import { describe, expect, it } from 'vitest';
import { HexGrid, HexTile, MAX_GOLD, MAX_LOADOUTS, MAX_LOADOUT_NAME_LENGTH, MAX_SELL_LINES, MAX_STACK, itemTableOf, offsetToCube, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ItemDefinition, QuestDefinition } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { BLOCKED_NAME_REFUSAL } from '../src/auth/nameFilter.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

const item = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: `Test ${id}`, rarity: 'common', value: 3, ...extra });

const ITEMS: Record<string, ItemDefinition> = Object.fromEntries([
  item('pebble'), item('fang', { value: 10 }), item('gem', { rarity: 'rare', value: 100 }), item('rope'), item('moon_key'),
  item('cap', { equipSlot: 'head' }), item('helm', { equipSlot: 'head' }), item('boots', { equipSlot: 'foot' }),
  item('sword', { equipSlot: 'mainhand' }), item('axe', { equipSlot: 'twohanded' }),
].map(def => [def.id, def]));

const KEY_QUEST: QuestDefinition = {
  id: 'q_key', name: 'Key', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'moon_key', count: 1 }], rewards: [{ kind: 'xp', amount: 1 }],
};

async function knight(inventory: Record<string, number>) {
  const content = itemRulesContent({ items: ITEMS, quests: { q_key: KEY_QUEST } });
  content.getItem = id => resolveItemVariant(id, key => ITEMS[key]);
  content.itemTable = () => itemTableOf(content.getItem);
  const session = await enterAsKnight(itemRulesManager(content, ['hero']), 'hero', inventory);
  return { session, content };
}

const bags = (session: PlayerSession) => ({ ...session.getInventory() });
const worn = (session: PlayerSession) => session.getPublicProfile()!.equipment;
const loadouts = (session: PlayerSession) => session.getState([]).character?.loadouts ?? [];
const save = (session: PlayerSession, name: string): string => {
  expect(session.handleSaveLoadout(name)).toBeNull();
  return loadouts(session).find(l => l.name === name)!.id;
};

function reload(session: PlayerSession, content: ReturnType<typeof itemRulesContent>, change: (data: Record<string, unknown>) => void = () => {}): PlayerSession {
  const data = JSON.parse(JSON.stringify(session.toSaveData()));
  change(data);
  const grid = new HexGrid();
  grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
  return PlayerSession.fromSaveData(data, wrapGrids(grid), content);
}

describe('bulk selling', () => {
  it('sells every line for one payment and one journal line', async () => {
    const { session } = await knight({ pebble: 5, fang: 2, gem: 1, rope: 1 });
    const linesBefore = session.getState([]).combatLog.length;
    expect(session.handleSellMany([
      { itemId: 'pebble', quantity: 4 }, { itemId: 'fang', quantity: 2 }, { itemId: 'gem', quantity: 1 }, { itemId: 'rope', quantity: 1 },
    ])).toBeNull();
    expect(bags(session)).toEqual({ pebble: 1 });
    expect(session.getGold()).toBe(12 + 20 + 100 + 3);
    const log = session.getState([]).combatLog.slice(linesBefore);
    expect(log.map(l => l.text)).toEqual(['Sold Test pebble x4, Test fang x2, Test gem and 1 more for 135 gold']);
  });

  it.each([
    ['too many of an item', { itemId: 'fang', quantity: 3 }, /no longer have 3 Test fang/],
    ['an item they do not have', { itemId: 'rope', quantity: 1 }, /no longer have/],
    ['an inherited key', { itemId: 'constructor', quantity: 1 }, /no longer have/],
    ['a repeated item', { itemId: 'pebble', quantity: 1 }, /listed twice/],
    ['a quest item', { itemId: 'moon_key', quantity: 1 }, /needed for a quest/],
    ['an item without a definition', { itemId: 'lost', quantity: 1 }, /Unknown item/],
    ['zero of an item', { itemId: 'fang', quantity: 0 }, /Invalid quantity/],
    ['part of an item', { itemId: 'fang', quantity: 0.5 }, /Invalid quantity/],
    ['a line that is no line', null, /Invalid quantity/],
  ])('sells nothing when one line is %s', async (_label, bad, message) => {
    const { session } = await knight({ pebble: 5, fang: 2, moon_key: 1, lost: 1 });
    const before = bags(session);
    expect(session.handleSellMany([{ itemId: 'pebble', quantity: 5 }, bad])?.message).toMatch(message);
    expect(bags(session)).toEqual(before);
    expect(session.getGold()).toBe(0);
  });

  it('never sells a worn item', async () => {
    const { session } = await knight({ cap: 1 });
    session.handleEquipItem('cap');
    expect(session.handleSellMany([{ itemId: 'cap', quantity: 1 }])).not.toBeNull();
    expect(worn(session).head).toBe('cap');
  });

  it('refuses anything but a short list', async () => {
    const { session } = await knight({ pebble: 1 });
    for (const bad of [undefined, {}, [], 'pebble']) expect(session.handleSellMany(bad)?.message).toBe('Nothing to sell');
    expect(session.handleSellMany(Array.from({ length: MAX_SELL_LINES + 1 }, () => ({ itemId: 'pebble', quantity: 1 })))?.message).toMatch(/at most/);
    expect(session.getInventoryCount('pebble')).toBe(1);
  });

  it('stops at the gold limit like a single sale', async () => {
    const { session } = await knight({ gem: 1 });
    session.grantGold(MAX_GOLD, 'gold_gifts');
    expect(session.handleSellMany([{ itemId: 'gem', quantity: 1 }])).toBeNull();
    expect(session.getGold()).toBe(MAX_GOLD);
  });
});

describe('loadouts', () => {
  it('saves what is worn and equipped, and switches back to it', async () => {
    const { session } = await knight({ cap: 1, helm: 1, sword: 1, axe: 1 });
    session.handleEquipItem('cap');
    session.handleEquipItem('sword');
    const skillsBefore = session.getSkillLoadout()!.equippedSkills;
    expect(skillsBefore.some(Boolean)).toBe(true);
    const id = save(session, 'Boss');

    session.handleEquipItem('helm');
    session.handleEquipItem('axe');
    session.handleUnequipSkill(skillsBefore.findIndex(Boolean));
    expect(session.handleApplyLoadout(id)).toEqual({ type: 'loadout_applied', name: 'Boss', skipped: [] });
    expect(worn(session)).toMatchObject({ head: 'cap', mainhand: 'sword', offhand: null });
    expect(bags(session)).toEqual({ helm: 1, axe: 1 });
    expect(session.getSkillLoadout()!.equippedSkills).toEqual(skillsBefore);
  });

  it('reports what it could not change, and loses nothing', async () => {
    const { session } = await knight({ cap: 1, helm: 1, boots: 1 });
    session.handleEquipItem('cap');
    session.handleEquipItem('boots');
    const id = save(session, 'Old');
    session.handleEquipItem('helm');
    session.handleUnequipItem('foot');
    session.handleSellItems('boots', 1);
    session.addToInventory('helm', MAX_STACK);
    const before = bags(session);
    expect(session.handleApplyLoadout(id)).toMatchObject({
      skipped: [{ name: 'Test helm', reason: 'bag_full' }, { name: 'Test boots', reason: 'missing' }],
    });
    expect(worn(session)).toMatchObject({ head: 'helm', foot: null });
    expect(bags(session)).toEqual(before);
  });

  it('keeps on what the room or the route needs', async () => {
    const { session } = await knight({ boots: 1 });
    const id = save(session, 'Barefoot');
    session.handleEquipItem('boots');
    session.getCurrentPath = () => [{ requiredItemId: 'boots' } as HexTile];
    expect(session.handleApplyLoadout(id)).toMatchObject({ skipped: [{ name: 'Test boots', reason: 'locked' }] });
    expect(worn(session).foot).toBe('boots');
  });

  it.each([['another helmet', 'cap', 'helm'], ['a two-handed weapon', 'sword', 'axe']])('refuses %s over what the route needs, and names it', async (_label, needed, other) => {
    const { session } = await knight({ [needed]: 1, [other]: 1, boots: 1, [`${needed}~u1`]: 1 });
    for (const id of ['boots', needed]) session.handleEquipItem(id);
    session.getCurrentPath = () => ['boots', needed].map(id => ({ requiredItemId: id }) as HexTile);
    const before = { worn: { ...worn(session) }, bags: bags(session) };
    const message = `Cannot unequip Test ${needed} — required for this route`;

    expect(session.equipLockRefusal(other)?.message).toBe(message);
    expect(session.handleEquipItem(other)).toBe(false);
    expect(session.handleEquipItemForceDestroy(other)?.message).toBe(message);
    expect({ worn: worn(session), bags: bags(session) }).toEqual(before);

    expect(session.handleEquipItem(`${needed}~u1`), 'a copy of the same item').toBe(true);
    session.getCurrentPath = () => [];
    expect(session.handleEquipItem(other)).toBe(true);
  });

  it('keeps on an enhanced copy of what the room needs, however it would come off', async () => {
    const { session } = await knight({ 'boots~u1': 1, boots: 1 });
    const barefoot = save(session, 'Barefoot');
    session.handleEquipItem('boots');
    const plain = save(session, 'Plain');
    session.handleEquipItem('boots~u1');
    session.getCurrentPath = () => [{ requiredItemId: 'boots' } as HexTile];
    expect(session.handleUnequipItem('foot')?.message).toBe('Cannot unequip Test boots — required for this route');
    expect(session.handleApplyLoadout(barefoot)).toMatchObject({ skipped: [{ name: 'Test boots +1', reason: 'locked' }] });
    expect(worn(session).foot).toBe('boots~u1');
    expect(session.handleApplyLoadout(plain)).toMatchObject({ skipped: [] });
    expect(worn(session).foot).toBe('boots');
  });

  it('replaces, renames and deletes', async () => {
    const { session } = await knight({ cap: 1 });
    const id = save(session, 'One');
    session.handleEquipItem('cap');
    expect(session.handleUpdateLoadout(id)).toBeNull();
    expect(loadouts(session)[0].equipment).toEqual({ head: 'cap' });
    expect(session.handleRenameLoadout(id, ' Two ')).toBeNull();
    expect(loadouts(session)[0]).toMatchObject({ id, name: 'Two', equipment: { head: 'cap' } });
    expect(session.handleDeleteLoadout(id)).toBeNull();
    expect(session.getState([]).character?.loadouts).toBeUndefined();
    for (const gone of [session.handleUpdateLoadout(id), session.handleRenameLoadout(id, 'x'), session.handleDeleteLoadout(id), session.handleApplyLoadout(id)]) {
      expect(gone).toMatchObject({ type: 'error', code: 'loadout_refused' });
    }
    expect(worn(session).head).toBe('cap');
  });

  it('refuses bad, taken and blocked names', async () => {
    const { session } = await knight({});
    const id = save(session, 'Boss');
    save(session, 'Farm');
    for (const bad of [undefined, '', '  ', '\u202E', 'x'.repeat(MAX_LOADOUT_NAME_LENGTH + 1), 'boss']) {
      expect(session.handleSaveLoadout(bad)).toMatchObject({ code: 'loadout_refused' });
    }
    expect(session.handleSaveLoadout('h1tler')?.message).toBe(BLOCKED_NAME_REFUSAL);
    expect(session.handleRenameLoadout(id, 'FARM')).not.toBeNull();
    expect(session.handleRenameLoadout(id, 'BOSS')).toBeNull();
    expect(loadouts(session).map(l => l.name)).toEqual(['BOSS', 'Farm']);
  });

  it('stops at the limit', async () => {
    const { session } = await knight({});
    for (let i = 0; i < MAX_LOADOUTS; i++) save(session, `L${i}`);
    expect(session.handleSaveLoadout('One more')).not.toBeNull();
    expect(loadouts(session)).toHaveLength(MAX_LOADOUTS);
  });

  it('survives a restart, and an old or damaged save loads with none', async () => {
    const { session, content } = await knight({ cap: 1 });
    session.handleEquipItem('cap');
    save(session, 'Boss');
    expect(loadouts(reload(session, content))).toEqual(loadouts(session));
    expect(loadouts(reload(session, content, data => { delete data.loadouts; }))).toEqual([]);
    expect(loadouts(reload(session, content, data => { data.loadouts = { nope: 1 }; }))).toEqual([]);
  });

  it('sends definitions for loadout items the player no longer has', async () => {
    const { session } = await knight({ cap: 1 });
    session.handleEquipItem('cap');
    save(session, 'Boss');
    session.handleUnequipItem('head');
    session.handleSellItems('cap', 1);
    expect(session.getState([]).itemDefinitions?.cap?.name).toBe('Test cap');
  });

  it('is cleared by a class change', async () => {
    const { session } = await knight({});
    save(session, 'Boss');
    session.forceSetClass('Mage');
    expect(loadouts(session)).toEqual([]);
  });
});
