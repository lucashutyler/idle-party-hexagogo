import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldCache } from '../src/network/WorldCache';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const room = (id: string, mapId: string, type: string, col: number) => ({ id, mapId, col, row: 0, type, zone: 'z', name: id });

async function loadCache(): Promise<WorldCache> {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url !== '/api/world') return json({});
    return json({
      startTile: { col: 0, row: 0 },
      maps: [
        { id: 'isle', name: 'Gull Isle', startTile: { col: 0, row: 0 } },
        { id: 'cave', name: 'Damp Cave', startTile: { col: 0, row: 0 } },
        { id: 'sea', name: 'Test Sea', startTile: { col: 0, row: 0 } },
      ],
      tiles: [
        room('i1', 'isle', 'plains', 0),
        room('i2', 'isle', 'plains', 1),
        room('i3', 'isle', 'gate', 2),
        room('i4', 'isle', 'water', 3),
        room('i5', 'isle', 'void', 4),
        room('i6', 'isle', 'forest', 5),
        room('c1', 'cave', 'plains', 0),
        room('c2', 'cave', 'plains', 1),
        room('s1', 'sea', 'water', 0),
      ],
      tileTypes: {
        plains: { id: 'plains', name: 'Plains', icon: '', color: '#00ff00', traversable: true },
        gate: { id: 'gate', name: 'Gate', icon: '', color: '#888888', traversable: true, entryRequirements: { minLevel: 50 } },
        water: { id: 'water', name: 'Water', icon: '', color: '#0000ff', traversable: false },
      },
    });
  }));
  const cache = new WorldCache();
  await cache.loadWorld();
  return cache;
}

describe('WorldCache.roomsFoundByMap', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('counts walkable rooms per map in world order, a locked room the fog lifted from included', async () => {
    const cache = await loadCache();
    const found = cache.roomsFoundByMap(['i1', 'i3', 'i4', 'i5']);
    expect([...found.entries()]).toEqual([
      ['isle', { name: 'Gull Isle', found: 2, total: 4 }],
      ['cave', { name: 'Damp Cave', found: 0, total: 2 }],
    ]);
  });

  it('has arenas only when the server says so', async () => {
    const cache = await loadCache();
    expect(cache.hasArenas()).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? { startTile: { col: 0, row: 0 }, tiles: [], hasArenas: true } : {})));
    await cache.loadWorld();
    expect(cache.hasArenas()).toBe(true);
  });

  it('ignores ids it does not know and counts a repeated id once', async () => {
    const cache = await loadCache();
    const found = cache.roomsFoundByMap(['c1', 'c1', 'gone', 's1']);
    expect(found.get('cave')).toEqual({ name: 'Damp Cave', found: 1, total: 2 });
    expect(found.get('isle')!.found).toBe(0);
    expect(found.has('sea')).toBe(false);
  });

  it('falls back to the built-in walkability for a type with no definition', async () => {
    const cache = await loadCache();
    expect(cache.roomsFoundByMap(['i6']).get('isle')).toEqual({ name: 'Gull Isle', found: 1, total: 4 });
  });

  it('names the maps with a found walkable room as viewable', async () => {
    const cache = await loadCache();
    expect([...cache.viewableMapIds(['i1', 'c2'])]).toEqual(['isle', 'cave']);
    expect([...cache.viewableMapIds(['i4', 's1'])]).toEqual([]);
  });

  it('splits route areas by the same walkability rule, once per world load', async () => {
    const cache = await loadCache();
    const index = cache.routeIndex();
    expect(index.areaOf('i1')).toBe(index.areaOf('i3'));
    expect(index.areaOf('i4')).toBeUndefined();
    expect(index.areaOf('i6')).not.toBe(index.areaOf('i1'));
    expect(index.areaOf('c1')).not.toBe(index.areaOf('i1'));
    expect(cache.routeIndex()).toBe(index);

    await cache.loadWorld();
    expect(cache.routeIndex()).not.toBe(index);
  });

  it('is empty before the world loads', () => {
    expect(new WorldCache().roomsFoundByMap(['i1']).size).toBe(0);
  });
});

describe('WorldCache.foundDungeons', () => {
  it('names only dungeons with an entrance the player has found', async () => {
    const answers: Record<string, unknown> = {
      '/api/world': {
        startTile: { col: 0, row: 0 },
        maps: [{ id: 'isle', name: 'Gull Isle', startTile: { col: 0, row: 0 } }],
        tiles: [
          { ...room('i1', 'isle', 'plains', 0), dungeonId: 'keep' },
          { ...room('i2', 'isle', 'plains', 1), dungeonId: 'crypt' },
          { ...room('i3', 'isle', 'plains', 2), dungeonId: 'secret' },
          { ...room('i4', 'isle', 'plains', 3), dungeonId: 'crypt' },
        ],
        tileTypes: {},
      },
      '/api/dungeons': { dungeons: Object.fromEntries([['keep', 'Old Keep'], ['crypt', 'Crypt'], ['secret', 'Hidden Vault']].map(([id, name]) => [id, { id, name, floors: [] }])) },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(answers[url] ?? {})));
    const cache = new WorldCache();
    await cache.loadWorld();
    expect(cache.foundDungeons(['i1', 'i2', 'i4', 'gone']).map(d => d.name)).toEqual(['Crypt', 'Old Keep']);
    expect(cache.foundDungeons([])).toEqual([]);
  });
});

describe('WorldCache guild halls', () => {
  it('finds one among the rooms the player has found, their own map first', async () => {
    const answers: Record<string, unknown> = {
      '/api/world': {
        startTile: { col: 0, row: 0 }, maps: [],
        tiles: [room('a1', 'far', 'hall', 0), room('b1', 'isle', 'hall', 1), room('b2', 'isle', 'plains', 2)],
        tileTypes: { hall: { id: 'hall', name: 'Hall', icon: '', color: '#888888', traversable: true, guildHall: true } },
      },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(answers[url] ?? {})));
    const cache = new WorldCache();
    expect(cache.hasGuildHall()).toBe(false);
    expect(['guild_hall_left', 'home_invite', 'visit_ended', 'dm_received'].map(event => cache.isEventAbsent(event))).toEqual([true, true, true, false]);
    await cache.loadWorld();
    expect(cache.hasGuildHall()).toBe(true);
    expect(cache.isEventAbsent('guild_hall_left')).toBe(false);
    expect(cache.foundGuildHall(['b2'], 'isle')).toBeUndefined();
    expect(cache.foundGuildHall(['a1', 'b1'], 'isle')!.id).toBe('b1');
    expect(cache.foundGuildHall(['a1'], 'isle')!.id).toBe('a1');
  });
});

describe('WorldCache.hasDice', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([[true, { hasDice: true }], [false, {}]])('is %s when the only shop is %o', async (expected, extra) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world'
      ? { startTile: { col: 0, row: 0 }, maps: [], tiles: [], shops: { den: { id: 'den', name: 'Den', sellsItems: false, hiresHenchmen: false, ...extra } } }
      : {})));
    const cache = new WorldCache();
    await cache.loadWorld();
    expect(cache.hasDice()).toBe(expected);
  });
});

describe('WorldCache.hasFoundInn', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is true only once a found room is an inn', async () => {
    const tiles = [room('i1', 'isle', 'plains', 0), { ...room('i2', 'isle', 'plains', 1), inn: { open: true } }];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? { startTile: { col: 0, row: 0 }, maps: [], tiles } : {})));
    const cache = new WorldCache();
    await cache.loadWorld();
    cache.updateUnlocked(['i1']);
    expect(cache.hasFoundInn()).toBe(false);
    cache.updateUnlocked(['i1', 'i2']);
    expect(cache.hasFoundInn()).toBe(true);
  });

  it('tells the same of homes', async () => {
    const tiles = [room('i1', 'isle', 'plains', 0), { ...room('i2', 'isle', 'plains', 1), homePlanIds: ['loft'] }];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? { startTile: { col: 0, row: 0 }, maps: [], tiles } : {})));
    const cache = new WorldCache();
    await cache.loadWorld();
    cache.updateUnlocked(['i1']);
    expect(cache.hasFoundHomes()).toBe(false);
    cache.updateUnlocked(['i1', 'i2']);
    expect(cache.hasFoundHomes()).toBe(true);
  });
});
