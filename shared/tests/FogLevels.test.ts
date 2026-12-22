import { describe, expect, it } from 'vitest';
import { computeFogLevels, type FogRoom } from '../src/index.js';

const line = (rooms: Partial<FogRoom>[]): FogRoom[] => rooms.map((room, i) => ({
  traversable: false, explored: false, zone: 'test_zone', neighbors: [i - 1, i + 1].filter(n => n >= 0 && n < rooms.length), ...room,
}));

describe('computeFogLevels', () => {
  it('thickens by a level per blocked room away from a found one', () => {
    const rooms = line([{ traversable: true, explored: true }, {}, {}, {}, {}]);
    expect([...computeFogLevels(rooms, 'test_zone', () => false)]).toEqual([0, 0, 1, 2, 3]);
  });

  it('tells found rooms of another zone, known zones and unknown ones apart', () => {
    const rooms = line([{ traversable: true, explored: true, zone: 'other' }, { traversable: true, zone: 'known' }, { traversable: true, zone: 'secret' }]);
    expect([...computeFogLevels(rooms, 'test_zone', zone => zone === 'known')]).toEqual([1, 2, 3]);
  });
});
