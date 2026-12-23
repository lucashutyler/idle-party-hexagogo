import { describe, it, expect } from 'vitest';
import {
  ASSET_KINDS,
  ASSET_KIND_INFO,
  MANAGED_ASSET_KINDS,
  isAssetKind,
  isManagedAssetKind,
  isValidAssetId,
  assetPublicPath,
  canonicalAssetId,
} from '../src/index.js';

describe('asset kind registry', () => {
  it('manages every kind', () => {
    expect(MANAGED_ASSET_KINDS).toEqual(ASSET_KINDS);
    for (const kind of ASSET_KINDS) expect(isManagedAssetKind(kind)).toBe(true);
  });

  it('serves shop and set pictures by their own id', () => {
    expect(assetPublicPath('shop', 'test_store')).toBe('/shop-artwork/test_store.png');
    expect(assetPublicPath('set', 'test set')).toBe('/set-artwork/test%20set.png');
  });

  it('gives every kind a distinct folder and mount', () => {
    const dirs = ASSET_KINDS.map(kind => ASSET_KIND_INFO[kind].dir);
    const mounts = ASSET_KINDS.map(kind => ASSET_KIND_INFO[kind].mount);
    expect(new Set(dirs).size).toBe(dirs.length);
    expect(new Set(mounts).size).toBe(mounts.length);
    for (const mount of mounts) expect(mount.startsWith('/')).toBe(true);
  });

  it('points every declared fallback at a kind that exists', () => {
    for (const kind of ASSET_KINDS) {
      for (const fallback of ASSET_KIND_INFO[kind].fallbacks ?? []) {
        expect(isAssetKind(fallback.kind)).toBe(true);
      }
    }
  });

  it('narrows kinds without being fooled by inherited object keys', () => {
    // The allow-list is scanned as an array precisely so these don't pass.
    expect(isAssetKind('constructor')).toBe(false);
    expect(isAssetKind('__proto__')).toBe(false);
    expect(isAssetKind('toString')).toBe(false);
    expect(isManagedAssetKind('constructor')).toBe(false);
  });

  it('rejects ids that could climb out of a kind folder', () => {
    expect(isValidAssetId('goblin_king')).toBe(true);
    expect(isValidAssetId('hatchetmill-3-7')).toBe(true);
    expect(isValidAssetId('../escape')).toBe(false);
    expect(isValidAssetId('a/b')).toBe(false);
    expect(isValidAssetId('a\\b')).toBe(false);
    expect(isValidAssetId('.hidden')).toBe(false);
    expect(isValidAssetId('nested..name')).toBe(false);
    expect(isValidAssetId('')).toBe(false);
  });

  it('folds class ids to one canonical spelling so all three render sites agree', () => {
    expect(canonicalAssetId('class', 'Knight')).toBe('knight');
    expect(assetPublicPath('class', 'Knight')).toBe('/class-artwork/knight.png');
    // class-icon deliberately keeps its casing — CLASS_ICONS requests Knight.png.
    expect(canonicalAssetId('class-icon', 'Knight')).toBe('Knight');
    expect(assetPublicPath('class-icon', 'Knight')).toBe('/class-icons/Knight.png');
  });
});
