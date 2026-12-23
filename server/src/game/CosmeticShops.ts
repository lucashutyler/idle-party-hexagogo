import { isSoldCosmetic } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, ShopDefinition } from '@idle-party-rpg/shared';

function sellerOf(cosmeticId: string, shops: Iterable<ShopDefinition>): ShopDefinition | undefined {
  return [...shops].find(shop => Array.isArray(shop.cosmetics) && shop.cosmetics.some(line => line?.cosmeticId === cosmeticId));
}

/** Why a cosmetic can't be saved while a shop sells it, or null. */
export function soldCosmeticProblem(cosmetic: CosmeticDefinition, shops: Iterable<ShopDefinition>): string | null {
  const seller = isSoldCosmetic(cosmetic) ? undefined : sellerOf(cosmetic.id, shops);
  return seller ? `Cannot make this a ${cosmetic.kind}: shop "${seller.name}" sells it, and shops can sell only dyes and companions.` : null;
}

/** Why a cosmetic can't be deleted, or null. */
export function deletedCosmeticProblem(cosmeticId: string, shops: Iterable<ShopDefinition>): string | null {
  const seller = sellerOf(cosmeticId, shops);
  return seller ? `Cannot delete: cosmetic is sold by shop "${seller.name}".` : null;
}
