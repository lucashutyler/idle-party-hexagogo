import { isJsonObject } from '../JsonFiles.js';
import { COSMETIC_KINDS, isSoldCosmetic, lookOf, wornNames } from '@idle-party-rpg/shared';
import type { ClientSetCosmeticsMessage, CosmeticDefinition, CosmeticKind, OwnCosmetics, PlayerCosmetics, PlayerLook, PricedShopCosmetic, WornNames } from '@idle-party-rpg/shared';

type CosmeticOf = (id: string) => CosmeticDefinition | undefined;
type Worn = Partial<Record<CosmeticKind, string>>;

/** The cosmetics one player owns and wears. See docs/architecture/content.md → Cosmetics. */
export class Wardrobe {
  private owned = new Set<string>();
  private worn: Worn = {};

  static fromSave(saved: unknown): Wardrobe {
    const wardrobe = new Wardrobe();
    if (!isJsonObject(saved)) return wardrobe;
    const isId = (id: unknown): id is string => typeof id === 'string';
    wardrobe.owned = new Set(Array.isArray(saved.owned) ? saved.owned.filter(isId) : []);
    for (const kind of COSMETIC_KINDS) {
      const id = saved[kind];
      if (isId(id) && wardrobe.owned.has(id)) wardrobe.worn[kind] = id;
    }
    return wardrobe;
  }

  /** Undefined while the player owns none, so older saves stay as they were. */
  toSave(): PlayerCosmetics | undefined {
    return this.owned.size > 0 ? { owned: [...this.owned], ...this.worn } : undefined;
  }

  has(id: string): boolean {
    return this.owned.has(id);
  }

  /** Whether it is new to this player. */
  add(id: string): boolean {
    if (this.owned.has(id)) return false;
    this.owned.add(id);
    return true;
  }

  /** Changes every kind named or, with a reason, none of them. */
  wear(change: Omit<ClientSetCosmeticsMessage, 'type'>, cosmeticOf: CosmeticOf): string | null {
    const next = { ...this.worn };
    for (const kind of COSMETIC_KINDS) {
      const id = change[kind];
      if (id === undefined) continue;
      if (id === null) {
        delete next[kind];
        continue;
      }
      if (!this.owned.has(id) || cosmeticOf(id)?.kind !== kind) return 'You don\'t have that.';
      next[kind] = id;
    }
    this.worn = next;
    return null;
  }

  look(cosmeticOf: CosmeticOf): PlayerLook | undefined {
    return lookOf(this.worn, cosmeticOf);
  }

  names(cosmeticOf: CosmeticOf): WornNames | undefined {
    return wornNames(this.worn, cosmeticOf);
  }

  /** Dyes and companions go with the gold that bought them. Titles and badges were earned, and stay. */
  masterReset(cosmeticOf: CosmeticOf): void {
    for (const id of [...this.owned]) {
      const cosmetic = cosmeticOf(id);
      if (cosmetic && isSoldCosmetic(cosmetic)) this.owned.delete(id);
    }
    for (const kind of COSMETIC_KINDS) {
      const id = this.worn[kind];
      if (id !== undefined && !this.owned.has(id)) delete this.worn[kind];
    }
  }

  /** What the player is told: `sold` holds the lines of the shops they have found. */
  view(all: Iterable<CosmeticDefinition>, cosmeticOf: CosmeticOf, sold: Iterable<{ line: PricedShopCosmetic; shop: string }>): OwnCosmetics {
    const known = new Set(this.owned);
    const forSale: NonNullable<OwnCosmetics['sold']> = [];
    for (const { line, shop } of sold) {
      if (known.has(line.cosmeticId)) continue;
      known.add(line.cosmeticId);
      forSale.push({ cosmetic: line.cosmetic, shop });
    }
    const hidden = new Set<CosmeticKind>();
    for (const { id, kind } of all) if (!known.has(id)) hidden.add(kind);
    const unfound = COSMETIC_KINDS.filter(kind => hidden.has(kind));
    const wornIds = COSMETIC_KINDS.filter(kind => cosmeticOf(this.worn[kind] ?? '')?.kind === kind);
    return {
      owned: [...this.owned].flatMap(id => cosmeticOf(id) ?? []),
      worn: Object.fromEntries(wornIds.map(kind => [kind, this.worn[kind]])),
      ...(forSale.length > 0 && { sold: forSale }),
      ...(unfound.length > 0 && { unfound }),
    };
  }
}
