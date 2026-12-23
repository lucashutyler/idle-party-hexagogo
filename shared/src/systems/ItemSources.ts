import type { WorldTileDefinition } from '../hex/MapSchema.js';
import type { TileTypeDefinition } from '../hex/HexTile.js';
import type { DungeonDefinition } from './DungeonTypes.js';
import { harvestLoot } from './HarvestTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import type { MonsterDefinition } from './MonsterTypes.js';
import type { QuestDefinition } from './QuestTypes.js';
import type { RecipeDefinition } from './CraftingTypes.js';
import { floorSources } from './RoguelikeTypes.js';
import { pricedShop } from './ShopTypes.js';
import type { ShopDefinition } from './ShopTypes.js';

export type ItemSourceKind = 'monster' | 'dungeon' | 'shop' | 'recipe' | 'quest' | 'salvage' | 'harvest';

/** One way to get an item. `id` and `name` are the monster, dungeon, shop, recipe, quest, salvaged item, or the tile type or room to harvest in. */
export interface ItemSource {
  kind: ItemSourceKind;
  id: string;
  name: string;
  /** As authored, 0 to 1. A monster's is paced in play: see `effectiveDropChance`. */
  chance?: number;
  minQty?: number;
  maxQty?: number;
  /** shop: gold each. */
  price?: number;
  /** dungeon: the floor that pays it; absent for a first-clear reward. */
  floor?: number;
  /** dungeon: the last floor that pays it, when that is more than one. */
  toFloor?: number;
}

export interface ItemSourceContent {
  monsters: Iterable<MonsterDefinition>;
  dungeons: Iterable<DungeonDefinition>;
  shops: Iterable<ShopDefinition>;
  recipes: Iterable<RecipeDefinition>;
  quests: Iterable<QuestDefinition>;
  items: Iterable<ItemDefinition>;
  tileTypes: Iterable<TileTypeDefinition>;
  rooms: Iterable<WorldTileDefinition>;
}

/** Everything in content that gives each item, by item id. Items nothing gives are left out. */
export function indexItemSources(content: ItemSourceContent): Map<string, ItemSource[]> {
  const sources = new Map<string, ItemSource[]>();
  const add = (itemId: string, source: ItemSource): void => {
    const list = sources.get(itemId);
    if (list) list.push(source);
    else sources.set(itemId, [source]);
  };

  for (const { id, name, drops } of content.monsters) {
    for (const drop of drops ?? []) add(drop.itemId, { kind: 'monster', id, name, chance: drop.chance });
  }
  for (const dungeon of content.dungeons) {
    const { id, name, firstClearRewards } = dungeon;
    for (const floor of floorSources(dungeon)) {
      const at = 'floorNumber' in floor ? { floor: floor.floorNumber } : { floor: floor.fromFloor, ...(floor.toFloor > floor.fromFloor ? { toFloor: floor.toFloor } : {}) };
      for (const { itemId, chance, minQty = 1, maxQty = minQty } of floor.rewards ?? []) {
        add(itemId, { kind: 'dungeon', id, name, chance, minQty, maxQty, ...at });
      }
    }
    for (const { itemId, chance, minQty = 1, maxQty = minQty } of firstClearRewards ?? []) {
      add(itemId, { kind: 'dungeon', id, name, chance, minQty, maxQty });
    }
  }
  const items = new Map(Array.from(content.items, item => [item.id, item]));
  for (const shop of content.shops) {
    const { id, name, inventory } = pricedShop(shop, itemId => items.get(itemId));
    for (const { itemId, price } of inventory) add(itemId, { kind: 'shop', id, name, price });
  }
  for (const { id, name, result } of content.recipes) {
    if (result) add(result.itemId, { kind: 'recipe', id, name, minQty: result.quantity, maxQty: result.quantity });
  }
  for (const { id, name, rewards } of content.quests) {
    for (const reward of rewards ?? []) {
      if (reward.kind === 'item') add(reward.itemId, { kind: 'quest', id, name, minQty: reward.quantity, maxQty: reward.quantity });
    }
  }
  for (const { id, name, salvage } of items.values()) {
    for (const { itemId, quantity, chance = 1 } of salvage ?? []) {
      add(itemId, { kind: 'salvage', id, name, chance, minQty: quantity, maxQty: quantity });
    }
  }
  for (const places of [content.tileTypes, content.rooms]) {
    for (const place of places) {
      for (const { itemId, chance, minQty = 1, maxQty = minQty } of harvestLoot(place)) {
        add(itemId, { kind: 'harvest', id: place.id, name: place.name, chance, minQty, maxQty });
      }
    }
  }
  return sources;
}
