import type { MapSceneryDefinition, TileTypeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

export const TEST_MAP = 'test_map';
export const ROAD_ROW = 2;
export const COLUMNS = 20;
const ROWS = 5;

export const TEST_TYPES: TileTypeDefinition[] = [
  { id: 'test_road', name: 'Road', icon: '.', color: '#aa9966', traversable: true },
  { id: 'test_marsh', name: 'Marsh', icon: '~', color: '#446655', traversable: false },
  { id: 'test_shrine', name: 'Shrine', icon: '+', color: '#eeeeee', traversable: true },
];

export const roomId = (col: number, row: number) => `room_${col}_${row}`;

/** One road from left to right, with two rows of marsh on either side. */
export function testRooms(): WorldTileDefinition[] {
  return Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const [col, row] = [i % COLUMNS, Math.floor(i / COLUMNS)];
    return { id: roomId(col, row), mapId: TEST_MAP, col, row, type: row === ROAD_ROW ? 'test_road' : 'test_marsh', zone: 'test_zone', name: `Room ${col}, ${row}` };
  });
}

export function testScenery(changes: Partial<MapSceneryDefinition> = {}): MapSceneryDefinition {
  return {
    id: TEST_MAP,
    sheet: { art: 'test_sheet', columns: 2, rows: 2, sprites: [{ name: 'tower' }, { name: 'boat' }, { name: 'reeds' }] },
    styles: [
      { where: { types: ['test_road'] }, ground: { type: 'test_marsh', wash: '#fff4' }, paint: [{ kind: 'path', look: 'trail', bands: [[20, '#a08060']] }] },
      { where: { types: ['test_marsh'] }, over: [{ kind: 'sprite', names: ['reeds'], x: 0, y: 0, size: 30 }] },
    ],
    features: [
      { id: 'tower_1', sprite: 'tower', at: [2, 2], size: 90 },
      { id: 'boat_1', sprite: 'boat', at: [15, 2], size: 60 },
    ],
    ...changes,
  };
}

/** The snapshot with the test map added to it. */
export function withTestMap<T extends Pick<ContentSnapshot, 'world' | 'tileTypes' | 'zones'>>(snapshot: T): T {
  const { world, tileTypes = [], zones } = snapshot;
  return {
    ...snapshot,
    tileTypes: [...tileTypes, ...TEST_TYPES],
    zones: [...zones, { id: 'test_zone', displayName: 'Test Zone', levelRange: [1, 2], encounterTable: zones[0].encounterTable }],
    world: { ...world, maps: [...world.maps, { id: TEST_MAP, name: 'Test Map', startTile: { col: 0, row: ROAD_ROW } }], tiles: [...world.tiles, ...testRooms()] },
  };
}
