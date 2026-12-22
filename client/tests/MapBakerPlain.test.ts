import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapBaker } from '../src/ui/MapBaker';
import type { TerrainMaterial } from '../src/ui/mapTerrain';
import { FakeImage, WHOLE_MAP, bakeAll, linkRooms, patchAll, recordCanvases } from './bakeRecorder';
import type { RoomSpec } from './bakeRecorder';

/** Taken from the baker as it was before it knew of scenery. Change one only with a change to how plain maps look. */
const BEFORE_SCENERY = {
  withoutArt: '6dfdfa593bfd7f1b',
  withArt: 'de1ef6f4b1c08d8c',
  patched: '7b0086cc641f2beb',
};

const TYPES = ['plains', 'water', 'beach', 'town', 'dungeon', 'mountain', 'hedge', 'test_marsh', 'test_keep'];
const MATERIALS: TerrainMaterial[] = ['plain', 'water', 'foliage', 'rock', 'sand', 'ember'];

function everyKindOfRoom(): RoomSpec[] {
  return Array.from({ length: 108 }, (_, i) => {
    const type = TYPES[(i * 5 + Math.floor(i / 7)) % TYPES.length];
    const blocked = type === 'water' || type === 'hedge' || type === 'mountain';
    return {
      col: i % 12, row: Math.floor(i / 12), type, traversable: !blocked, variant: i % 3, zone: i % 12 < 6 ? 'west' : 'east',
      material: type === 'water' ? 'water' : MATERIALS[2 + i % 4], color: 0x336699 + i * 4099,
      icon: type === 'test_keep' ? '🏰' : '', guid: i % 9 === 0 ? `room_${i}` : '',
    };
  });
}

function digest(log: string[]): string {
  return createHash('sha256').update(log.join('\n')).digest('hex').slice(0, 16);
}

describe('a map without scenery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('makes exactly the canvas calls it made before scenery existed', async () => {
    const log = recordCanvases();
    const baker = new MapBaker(() => {});
    baker.setRooms(linkRooms(everyKindOfRoom()), new Set(['test_keep']), room => room.index % 2 === 0, true);
    baker.requestArt(WHOLE_MAP);
    bakeAll(baker);
    const withoutArt = digest(log);

    const roomArt = (image: FakeImage) => image.src.includes('/tile-artwork/');
    for (const image of FakeImage.all.filter(each => !roomArt(each))) await image.arrive();
    log.length = 0;
    bakeAll(baker);
    const withArt = digest(log);

    log.length = 0;
    for (const image of FakeImage.all.filter(roomArt)) await image.arrive();
    patchAll(baker);
    expect({ withoutArt, withArt, patched: digest(log) }).toEqual(BEFORE_SCENERY);
  });
});
