import { describe, expect, it } from 'vitest';
import {
  COSMETIC_KINDS, COSMETIC_KIND_INFO, MAX_COSMETICS, MAX_COSMETIC_DESCRIPTION, MAX_COSMETIC_NAME, cosmeticCountProblem, cosmeticProblems, isSoldCosmetic, lookOf,
} from '../src/systems/CosmeticTypes';
import type { CosmeticDefinition } from '../src/systems/CosmeticTypes';
import { pricedShop, shopCosmeticProblems, shopPriceProblems } from '../src/systems/ShopTypes';
import type { ShopDefinition } from '../src/systems/ShopTypes';
import { MAX_GOLD } from '../src/index';

const DYE: CosmeticDefinition = { id: 'moss', kind: 'dye', name: 'Moss', description: 'Damp.', colors: ['#446633', '#AABBCC'] };
const FOX: CosmeticDefinition = { id: 'fox', kind: 'companion', name: 'Fox', emoji: '🦊' };
const TITLE: CosmeticDefinition = { id: 'early', kind: 'title', name: 'the Early' };
const BADGE: CosmeticDefinition = { id: 'medal', kind: 'badge', name: 'Medal', emoji: '🏅' };
const ALL = [DYE, FOX, TITLE, BADGE];
const cosmeticOf = (id: string) => ALL.find(c => c.id === id);
const shop = (cosmetics: unknown): ShopDefinition => ({ id: 's', name: 'Stall', inventory: [], cosmetics }) as ShopDefinition;

describe('cosmeticProblems', () => {
  it('accepts one of each kind, and shops may sell the first two', () => {
    expect(ALL.map(c => c.kind)).toEqual([...COSMETIC_KINDS]);
    expect(ALL.flatMap(cosmeticProblems)).toEqual([]);
    expect(ALL.map(isSoldCosmetic)).toEqual([true, true, false, false]);
    expect(Object.keys(COSMETIC_KIND_INFO)).toEqual([...COSMETIC_KINDS]);
  });

  it.each([
    ['nothing', null, 'object'], ['an unknown field', { ...DYE, sparkle: 1 }, 'sparkle'], ['an unknown kind', { ...DYE, kind: 'hat' }, 'kind must be one of'],
    ['a kind every object has', { ...TITLE, kind: 'constructor' }, 'kind must be one of'], ['a stat', { ...DYE, bonusAttackMin: 5 }, 'bonusAttackMin'],
    ['no name', { ...DYE, name: ' ' }, 'name'], ['a long name', { ...DYE, name: 'x'.repeat(MAX_COSMETIC_NAME + 1) }, 'name'], ['HTML in a name', { ...TITLE, name: '<b>x</b>' }, 'name'],
    ['a long description', { ...DYE, description: 'x'.repeat(MAX_COSMETIC_DESCRIPTION + 1) }, 'description'],
    ['a bad id', { ...DYE, id: '../x' }, 'id'], ['a reserved id', { ...DYE, id: 'constructor' }, 'id'],
    ['no colours', { ...DYE, colors: [] }, 'colors'], ['three colours', { ...DYE, colors: ['#111111', '#222222', '#333333'] }, 'colors'], ['CSS for a colour', { ...DYE, colors: ['url(x)'] }, 'colors'],
    ['a word for an emoji', { ...FOX, emoji: 'fox' }, 'emoji'], ['no emoji', { ...BADGE, emoji: undefined }, 'emoji'],
    ['colours on a companion', { ...FOX, colors: ['#111111'] }, 'colors does nothing'], ['an emoji on a title', { ...TITLE, emoji: '🦊' }, 'emoji does nothing'],
  ])('refuses %s', (_what, cosmetic, message) => {
    expect(cosmeticProblems(cosmetic).join(' ')).toContain(message);
  });

  it('caps how many there are', () => {
    expect(cosmeticCountProblem(MAX_COSMETICS)).toBeNull();
    expect(cosmeticCountProblem(MAX_COSMETICS + 1)).toContain(String(MAX_COSMETICS));
  });
});

describe('lookOf', () => {
  it('shows one of each kind, and nothing content no longer has or that changed kind', () => {
    expect(lookOf({ dye: 'moss', companion: 'fox', title: 'early', badge: 'medal' }, cosmeticOf)).toEqual({
      dye: DYE.colors, companion: { id: 'fox', emoji: '🦊' }, title: 'the Early', badge: { id: 'medal', emoji: '🏅', name: 'Medal' },
    });
    expect(lookOf({}, cosmeticOf)).toBeUndefined();
    expect(lookOf({ dye: 'gone', companion: 'moss' }, cosmeticOf)).toBeUndefined();
  });
});

describe('cosmetics in a shop', () => {
  it('are priced for the player, leaving out what no longer exists or may not be sold', () => {
    const lines = [{ cosmeticId: 'moss', price: 5 }, { cosmeticId: 'gone', price: 5 }, { cosmeticId: 'early', price: 5 }];
    expect(pricedShop(shop(lines), () => undefined, cosmeticOf).cosmetics).toEqual([{ cosmeticId: 'moss', price: 5, cosmetic: DYE }]);
    expect(pricedShop(shop(undefined), () => undefined, cosmeticOf)).not.toHaveProperty('cosmetics');
  });

  it.each([[0], [-1], [1.5], [NaN], [MAX_GOLD + 1], ['5'], [undefined]])('refuses a price of %s', (price) => {
    expect(shopPriceProblems(shop([{ cosmeticId: 'moss', price }])).length).toBeGreaterThan(0);
    expect(shopPriceProblems(shop([{ cosmeticId: 'moss', price: MAX_GOLD }]))).toEqual([]);
  });

  it('refuses unknown cosmetics, titles and badges', () => {
    const problems = (id: string) => shopCosmeticProblems(shop([{ cosmeticId: id, price: 5 }]), cosmeticOf).join();
    expect(problems('fox')).toBe('');
    expect(problems('gone')).toContain('gone');
    expect(problems('early')).toContain('early');
    expect(problems('medal')).toContain('medal');
  });
});
