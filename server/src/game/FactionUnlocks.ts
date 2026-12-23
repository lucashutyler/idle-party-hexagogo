import { questTitle } from '@idle-party-rpg/shared';
import type { FactionUnlock, ReputationRequirement } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { questGiverRooms } from './QuestChains.js';

type UnlockContent = Pick<ContentStore,
  'contentEpoch' | 'getQuestRevision' | 'getAllNpcs' | 'getWorld' | 'getQuestCatalog' | 'getShop' | 'getItem' | 'getCosmetic' | 'getFaction'>;

export interface KnownToPlayer {
  factionIds: readonly string[];
  shopIds: readonly string[];
  completedQuestIds: ReadonlySet<string>;
  isRoomFound(roomId: string): boolean;
}

/** What each tier opens, and only what the player could have seen: visited shops, and quests whose giver is found and whose earlier quests are done. */
export function factionUnlocks(content: UnlockContent, player: KnownToPlayer): Record<string, FactionUnlock[]> | undefined {
  const unlocks = new Map<string, FactionUnlock[]>();
  for (const id of player.factionIds) {
    const titles = (content.getFaction(id)?.tiers ?? []).flatMap(({ cosmeticId }, tier): FactionUnlock[] => {
      const title = cosmeticId === undefined ? undefined : content.getCosmetic(cosmeticId);
      return title ? [{ tier, kind: 'title', name: title.name }] : [];
    });
    if (content.getFaction(id)) unlocks.set(id, titles);
  }
  const add = (required: ReputationRequirement | undefined, unlock: Omit<FactionUnlock, 'tier'>) => {
    if (required) unlocks.get(required.factionId)?.push({ tier: required.tier, ...unlock });
  };

  const givers = questGiverRooms(content);
  for (const quest of Object.values(content.getQuestCatalog())) {
    if (!quest.requiredReputation || !unlocks.has(quest.requiredReputation.factionId)) continue;
    const met = (givers.get(quest.id) ?? []).some(({ roomIds }) => roomIds.some(id => player.isRoomFound(id)));
    if (met && (quest.prerequisiteQuestIds ?? []).every(id => player.completedQuestIds.has(id))) {
      add(quest.requiredReputation, { kind: 'quest', name: questTitle(quest) });
    }
  }

  for (const shopId of player.shopIds) {
    const shop = content.getShop(shopId);
    if (!shop) continue;
    add(shop.requiredReputation, { kind: 'shop', name: shop.name });
    for (const { itemId, requiredReputation } of shop.inventory ?? []) {
      const item = content.getItem(itemId);
      if (item) add(requiredReputation, { kind: 'goods', name: item.name, shop: shop.name });
    }
    for (const { cosmeticId, requiredReputation } of shop.cosmetics ?? []) {
      const cosmetic = content.getCosmetic(cosmeticId);
      if (cosmetic) add(requiredReputation, { kind: 'goods', name: cosmetic.name, shop: shop.name });
    }
    add(shop.diceTable?.requiredReputation, { kind: 'dice', name: shop.name });
  }

  const found = [...unlocks].filter(([, list]) => list.length > 0);
  return found.length > 0 ? Object.fromEntries(found) : undefined;
}
