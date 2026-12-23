import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CosmeticDefinition, HexTile, PlayerListEntry, ShopDefinition } from '@idle-party-rpg/shared';
import { JsonCosmeticGrantStore } from '../src/game/cosmetics/CosmeticGrantStore.js';
import type { WaitingCosmetics } from '../src/game/cosmetics/CosmeticGrantStore.js';
import { Wardrobe } from '../src/game/cosmetics/Wardrobe.js';
import type { GameStateStore } from '../src/game/GameStateStore.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { enterAsKnight, fakeWs, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const MOSS: CosmeticDefinition = { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] };
const FOX: CosmeticDefinition = { id: 'fox', kind: 'companion', name: 'Fox', emoji: '🦊' };
const EARLY: CosmeticDefinition = { id: 'early', kind: 'title', name: 'the Early' };
const MEDAL: CosmeticDefinition = { id: 'medal', kind: 'badge', name: 'Medal', emoji: '🏅' };
const SHOP: ShopDefinition = { id: 'stall', name: 'Stall', inventory: [], cosmetics: [{ cosmeticId: 'moss', price: 40 }, { cosmeticId: 'early', price: 1 }] };

let cosmetics: Record<string, CosmeticDefinition>;
let shop: ShopDefinition;
let pm: PlayerManager;
let session: PlayerSession;
let saves: GameStateStore;

function contentWithCosmetics() {
  return Object.assign(itemRulesContent(), {
    getTileById: () => ({ id: 'tile-start', shopId: 'stall' }), getShop: () => shop,
    getCosmetic: (id: string) => cosmetics[id], hasCosmetics: () => Object.keys(cosmetics).length > 0,
    cosmeticList: () => Object.values(cosmetics),
  });
}

beforeEach(async () => {
  cosmetics = { moss: MOSS, fox: FOX, early: EARLY, medal: MEDAL };
  shop = SHOP;
  pm = itemRulesManager(contentWithCosmetics() as never, ['hero', 'friend', 'away']);
  saves = pm['store'];
  session = await enterAsKnight(pm, 'hero');
  session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
  session.grantGold(100 - session.getGold());
});

const mine = () => session.getState([]).cosmetics;
const buy = (id: string, seenPrice: number) => session.buyCosmetic(id, seenPrice);
const listed = (name = 'hero'): PlayerListEntry => (pm['listedPlayers']().find(p => p.username === name)!);

describe('buying a cosmetic', () => {
  it('takes the gold once and keeps it, without putting it on', () => {
    expect(buy('moss', 40)).toBeNull();
    expect(session.getGold()).toBe(60);
    expect(mine()).toMatchObject({ owned: [MOSS], worn: {} });
    expect(buy('moss', 40)).toContain('already');
    expect(session.getGold()).toBe(60);
  });

  it.each([
    ['one the shop has no line for', 'fox', 40], ['one that is only earned', 'early', 40], ['one content lost', 'gone', 40],
    ['a price that went up', 'moss', 39],
  ])('refuses %s and moves nothing', (_what, id, seen) => {
    expect(buy(id, seen)).toEqual(expect.any(String));
    expect(session.getGold()).toBe(100);
    expect(mine()!.owned).toEqual([]);
  });

  it('refuses without enough gold or without a shop, and charges a price that went down', () => {
    shop = { ...SHOP, cosmetics: [{ cosmeticId: 'moss', price: 101 }] };
    expect(buy('moss', 101)).toBe('Not enough gold');
    session.getCurrentTile = () => undefined;
    expect(buy('moss', 101)).toBe('No shop here');
    session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
    shop = { ...SHOP, cosmetics: [{ cosmeticId: 'moss', price: 30 }] };
    expect(buy('moss', 40)).toBeNull();
    expect(session.getGold()).toBe(70);
  });

  it('needs the price that was seen', () => {
    expect(clientMessageProblem({ type: 'buy_cosmetic', cosmeticId: 'moss', seenPrice: 40 })).toBeNull();
    expect(clientMessageProblem({ type: 'buy_cosmetic', cosmeticId: 'moss' })).not.toBeNull();
    expect(clientMessageProblem({ type: 'set_cosmetics', dye: null, badge: 'medal' })).toBeNull();
    expect(clientMessageProblem({ type: 'set_cosmetics', dye: 5 })).not.toBeNull();
  });
});

describe('wearing cosmetics', () => {
  it('shows on the player list, changes and comes off', () => {
    expect(listed()).not.toHaveProperty('look.dye');
    for (const id of ['moss', 'fox', 'early', 'medal']) session.grantCosmetic(id);
    expect(pm.setCosmetics('hero', { dye: 'moss', title: 'early', badge: 'medal' })).toBeNull();
    expect(listed().look).toEqual({ dye: ['#446633'], title: 'the Early', badge: { id: 'medal', emoji: '🏅', name: 'Medal' } });
    expect(pm.setCosmetics('hero', { dye: null, companion: 'fox' })).toBeNull();
    expect(listed().look).toEqual({ companion: { id: 'fox', emoji: '🦊' }, title: 'the Early', badge: { id: 'medal', emoji: '🏅', name: 'Medal' } });
    expect(pm.setCosmetics('hero', { companion: null, title: null, badge: null })).toBeNull();
    expect(listed().look).toBeUndefined();
  });

  it('names the dye and companion worn, and not one content lost', () => {
    expect(session.getWornNames()).toBeUndefined();
    for (const id of ['moss', 'fox', 'early']) session.grantCosmetic(id);
    session.setCosmetics({ dye: 'moss', companion: 'fox', title: 'early' });
    expect(session.getWornNames()).toEqual({ dye: 'Moss', companion: 'Fox' });
    delete cosmetics.moss;
    expect(session.getWornNames()).toEqual({ companion: 'Fox' });
  });

  it('changes all it was asked to or nothing', () => {
    session.grantCosmetic('moss');
    expect(session.setCosmetics({ dye: 'moss', companion: 'fox' })).not.toBeNull();
    expect(session.setCosmetics({ companion: 'moss' })).not.toBeNull();
    expect(session.getLook()).toBeUndefined();
  });

  it('changes nothing in a fight', () => {
    for (const id of ['moss', 'fox', 'early', 'medal']) session.grantCosmetic(id);
    const fighter = () => JSON.stringify([session.getCombatInfo(), session.getState([]).character]);
    const before = fighter();
    session.setCosmetics({ dye: 'moss', companion: 'fox', title: 'early', badge: 'medal' });
    expect(fighter()).toBe(before);
  });
});

describe('what the player is told', () => {
  it('names only what they own or have found in a shop, and says only which kinds have more', () => {
    expect(mine()).toEqual({ owned: [], worn: {}, unfound: ['dye', 'companion', 'title', 'badge'] });
    session['noteCodexShop']('stall');
    expect(mine()).toEqual({ owned: [], worn: {}, sold: [{ cosmetic: MOSS, shop: 'Stall' }], unfound: ['companion', 'title', 'badge'] });
    session.grantCosmetic('moss');
    expect(mine()).toEqual({ owned: [MOSS], worn: {}, unfound: ['companion', 'title', 'badge'] });
  });

  it('is nothing at all without cosmetics in content', () => {
    cosmetics = {};
    expect(JSON.parse(JSON.stringify(session.getState([])))).not.toHaveProperty('cosmetics');
    expect(JSON.parse(JSON.stringify(session.toSaveData()))).not.toHaveProperty('cosmetics');
    expect(JSON.parse(JSON.stringify(listed()))).not.toHaveProperty('look');
  });
});

describe('the save', () => {
  it('keeps what is owned and worn, ids content no longer has included', () => {
    const saved = { owned: ['moss', 'gone'], dye: 'moss', title: 'gone' };
    expect(Wardrobe.fromSave(saved).toSave()).toEqual(saved);
    expect(Wardrobe.fromSave(saved).look(id => cosmetics[id])).toEqual({ dye: ['#446633'] });
  });

  it.each([[undefined], [null], [5], [[]], [{}], [{ owned: 'moss' }], [{ owned: [5] }], [{ owned: [], dye: 'moss' }]])('reads %j as nothing', (saved) => {
    expect(Wardrobe.fromSave(saved).toSave()).toBeUndefined();
  });

  it('comes back with the player', async () => {
    session.grantCosmetic('moss');
    session.setCosmetics({ dye: 'moss' });
    expect(session.toSaveData().cosmetics).toEqual({ owned: ['moss'], dye: 'moss' });
    await pm.saveAll(saves);
    const again = itemRulesManager(contentWithCosmetics() as never, ['hero']);
    again.restoreFromSaveData(await saves.loadAll());
    expect(again['sessions'].get('hero')!.getLook()).toEqual({ dye: ['#446633'] });
  });

  it('loses dyes and companions in a master reset, and keeps titles and badges', () => {
    for (const id of ['moss', 'fox', 'early', 'medal']) session.grantCosmetic(id);
    session.setCosmetics({ dye: 'moss', companion: 'fox', title: 'early' });
    pm.masterReset();
    expect(session.toSaveData().cosmetics).toEqual({ owned: ['early', 'medal'], title: 'early' });
  });
});

describe('giving a cosmetic', () => {
  it('reaches a player with a session at once, and only once', () => {
    expect(pm.grantCosmetic('hero', 'early')).toBe('granted');
    expect(pm.grantCosmetic('hero', 'early')).toBe('owned');
    expect(mine()!.owned).toEqual([EARLY]);
    expect(pm.grantCosmetic('hero', 'gone')).toBe('unknown');
    expect(pm.grantCosmetic('nobody', 'early')).toBe('unknown');
  });

  it('waits on file for a player without one until it is in their own save, under their new name too', async () => {
    let disk: WaitingCosmetics[] = [];
    await pm.cosmeticGrants.open({ load: async () => disk, save: async rows => { disk = structuredClone(rows); } });
    expect(pm.grantCosmetic('away', 'medal')).toBe('waiting');
    expect(pm.grantCosmetic('friend', 'early')).toBe('waiting');
    await pm.cosmeticGrants.flush();
    expect(disk).toEqual([{ username: 'away', ids: ['medal'] }, { username: 'friend', ids: ['early'] }]);

    pm.cosmeticGrants.rename('away', 'back');
    await pm.cosmeticGrants.flush();
    expect(disk.map(row => row.username).sort()).toEqual(['back', 'friend']);

    const friend = await pm.login(fakeWs(), 'friend');
    expect(friend.toSaveData().cosmetics).toEqual({ owned: ['early'] });
    expect(disk).toContainEqual({ username: 'friend', ids: ['early'] });
    await pm.saveAll(saves);
    expect(disk).toEqual([{ username: 'back', ids: ['medal'] }]);
  });

  it('reaches a player whose two connections log in at once', async () => {
    let disk: WaitingCosmetics[] = [];
    await pm.cosmeticGrants.open({ load: async () => disk, save: async rows => { disk = structuredClone(rows); } });
    pm.grantCosmetic('away', 'medal');
    const [first, second] = await Promise.all([pm.login(fakeWs(), 'away'), pm.login(fakeWs(), 'away')]);
    expect(second).toBe(first);
    await pm.saveAll(saves);
    expect((await saves.load('away'))?.cosmetics).toEqual({ owned: ['medal'] });
    expect(disk).toEqual([]);
  });

  it('is given again to a new session until a save holds it', () => {
    pm.cosmeticGrants.add('away', 'medal');
    const taken = () => pm.cosmeticGrants.take('away');
    expect([taken(), taken()]).toEqual([['medal'], ['medal']]);
    pm.cosmeticGrants.settle(pm.cosmeticGrants.takenNow());
    expect(taken()).toEqual([]);
  });

  it('is written again with the next save when the disk failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let disk: WaitingCosmetics[] = [];
    let isBroken = true;
    await pm.cosmeticGrants.open({ load: async () => [], save: async rows => { if (isBroken) throw new Error('full'); disk = rows; } });
    pm.grantCosmetic('away', 'medal');
    await expect(pm.cosmeticGrants.flush()).rejects.toThrow('full');
    await expect(pm.saveAll(saves), 'the players are saved all the same').resolves.toBeUndefined();
    isBroken = false;
    await pm.saveAll(saves);
    expect(disk).toEqual([{ username: 'away', ids: ['medal'] }]);
  });

  it('keeps its file, and moves a damaged one aside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = await mkdtemp(join(tmpdir(), 'cosmetic-grants-'));
    const file = join(dir, 'waiting.json');
    const store = new JsonCosmeticGrantStore(file);
    expect(await store.load()).toEqual([]);
    await store.save([{ username: 'away', ids: ['medal'] }]);
    expect(await store.load()).toEqual([{ username: 'away', ids: ['medal'] }]);
    await writeFile(file, '{"no":1}');
    expect(await store.load()).toEqual([]);
    await expect(readFile(file)).rejects.toThrow();
    await rm(dir, { recursive: true, force: true });
  });
});
