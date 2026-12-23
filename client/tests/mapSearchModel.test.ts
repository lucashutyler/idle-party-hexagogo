import { describe, expect, it } from 'vitest';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { MAX_SEARCH_RESULTS, searchFoundRooms } from '../src/ui/mapSearchModel';
import type { MapSearchLookups } from '../src/ui/mapSearchModel';

const tile = (id: string, name: string, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: 'vale', col: 9, row: 9, type: 'plains', zone: 'z', zoneName: 'Green Vale', name, ...extra });

const ROOMS = [
  tile('mill', 'Old Mill', { col: 0, row: 0, npcId: 'mira' }),
  tile('cafe', 'Café Corner', { shopId: 'store' }),
  tile('deep', 'Millstone Cave', { mapId: 'grotto', zoneName: 'Grotto', dungeonId: 'crypt' }),
  tile('door', 'Gate', { transitions: [{ mapId: 'grotto', tileId: 'secret' }], waypoint: { cost: 0 } }),
  tile('secret', 'Hidden Vault', { mapId: 'grotto', npcId: 'mira' }),
  tile('mine', 'Dark Hole', { zoneName: 'Hills', type: 'quarry' }),
  tile('pond', 'Still Water', { zoneName: 'Hills', type: 'quarry', harvest: { name: 'Reed bed', waitMinutes: 60, loot: [] } }),
  tile('bare', 'Empty Pit', { zoneName: 'Hills', type: 'quarry', harvest: 'none' }),
  tile('rock', 'Mill Rock', { type: 'cliff' }),
];

const lookups = (rooms = ROOMS): MapSearchLookups => ({
  getTileByGuid: id => rooms.find(r => r.id === id),
  getMaps: () => [{ id: 'vale', name: 'Vale' }, { id: 'grotto', name: 'The Grotto' }] as never,
  getNpc: id => (id === 'mira' ? { name: 'Mira the Miller' } as never : undefined),
  getShop: id => (id === 'store' ? { name: 'General Store' } as never : undefined),
  getDungeon: id => (id === 'crypt' ? { name: 'Sunken Crypt' } as never : undefined),
  getTileTypeDef: id => (id === 'quarry' ? { name: 'Smelting Hall', harvest: { name: 'Copper seam', waitMinutes: 60, loot: [] } } : undefined),
  isWalkableRoom: room => room.type !== 'cliff',
});

const FOUND = ['mill', 'cafe', 'deep', 'door', 'mine', 'pond', 'bare', 'rock', 'gone'];
const state = (unlocked = FOUND) => ({ unlocked, currentMapId: 'vale', party: { col: 0, row: 0 } }) as never;
const search = (query: string, locked: string[] = []) => searchFoundRooms(query, state(), lookups(), room => locked.includes(room.id));
const ids = (query: string, locked?: string[]) => search(query, locked).shown.map(r => r.roomId);

describe('searchFoundRooms', () => {
  it('finds rooms by name, best match first, and skips ones nobody can enter', () => {
    expect(ids('mill')).toEqual(['deep', 'mill']);
    expect(ids('CAFE')).toEqual(['cafe']);
  });

  it('finds rooms by zone and by what stands in them', () => {
    expect(ids('store')).toEqual(['cafe']);
    expect(search('crypt').shown[0]).toMatchObject({ roomId: 'deep', contents: ['Sunken Crypt'], place: 'Grotto · The Grotto' });
    expect(ids('waypoint')).toEqual(['door']);
    const rooms = [...ROOMS, tile('quay', 'Quay', { inn: { open: true, name: 'The Lantern' } })];
    const inns = (query: string) => searchFoundRooms(query, state(['quay']), lookups(rooms), () => false).shown;
    expect(inns('inn')).toMatchObject([{ roomId: 'quay', contents: ['Inn'] }]);
    expect(inns('lantern')).toMatchObject([{ roomId: 'quay', contents: ['The Lantern'] }]);
    expect(ids('green vale')).toHaveLength(3);
    expect(ids('mira green')).toEqual(['mill']);
  });

  it('finds harvest nodes, a room\'s own or its type\'s, unless the room is locked', () => {
    expect(search('copper').shown).toMatchObject([{ roomId: 'mine', contents: ['Copper seam'] }]);
    expect(ids('reed')).toEqual(['pond']);
    expect(ids('copper', ['mine'])).toEqual([]);
  });

  it('finds a kind of room by its type name once a recipe the player sees starts there', () => {
    const { shown } = searchFoundRooms('smelting', { ...(state() as object), craftingCatalog: { recipes: [{ stationTypeIds: ['quarry'] }] } } as never, lookups(), () => false);
    expect(shown.map(r => r.name)).toEqual(['Dark Hole', 'Empty Pit', 'Still Water']);
    expect(shown.every(r => r.contents.includes('Smelting Hall'))).toBe(true);
    expect(ids('smelting')).toEqual([]);
  });

  it('says which rooms are locked', () => {
    expect(search('mill', ['deep']).shown.map(r => [r.roomId, r.locked])).toEqual([['deep', true], ['mill', false]]);
  });

  it('never finds, or names, a room the player has not found', () => {
    expect(ids('hidden')).toEqual([]);
    expect(ids('vault')).toEqual([]);
    expect(ids('mira')).toEqual(['mill']);
    expect(searchFoundRooms('mill', state([]), lookups(), () => false).total).toBe(0);
  });

  it('keeps what a locked room holds behind its padlock', () => {
    expect(ids('crypt', ['deep'])).toEqual([]);
    expect(search('millstone', ['deep']).shown[0].contents).toEqual([]);
  });

  it('marks the party\'s room and answers nothing to an empty search', () => {
    expect(search('old').shown[0].partyHere).toBe(true);
    expect(search('  ')).toEqual({ shown: [], total: 0 });
    expect(searchFoundRooms('mill', null, lookups(), () => false).total).toBe(0);
  });

  it('caps what it lists and says how many there are', () => {
    const many = Array.from({ length: 50 }, (_, i) => tile(`r${i}`, `Meadow ${i}`));
    const found = searchFoundRooms('meadow', state(many.map(r => r.id)), lookups(many), () => false);
    expect(found.shown).toHaveLength(MAX_SEARCH_RESULTS);
    expect(found.total).toBe(50);
  });
});
