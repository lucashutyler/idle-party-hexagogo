import { describe, expect, it } from 'vitest';
import type { OffsetCoord } from '@idle-party-rpg/shared';
import { nextRoom, spokenRoom, type CursorDirection, type SpokenRoom } from '../src/ui/mapCursor';

const DIRECTIONS: readonly CursorDirection[] = ['left', 'right', 'up', 'down'];

function reachable(rooms: readonly OffsetCoord[]): number {
  const seen = new Set([rooms[0]]);
  for (const room of seen) {
    for (const direction of DIRECTIONS) {
      const next = nextRoom(rooms, room, direction);
      if (next) seen.add(next);
    }
  }
  return seen.size;
}

describe('nextRoom', () => {
  const from = { col: 2, row: 2 };

  it('goes to the room next door, whichever way', () => {
    const rooms = [{ col: 1, row: 2 }, { col: 3, row: 2 }, { col: 2, row: 1 }, { col: 2, row: 3 }];
    expect(DIRECTIONS.map(direction => nextRoom(rooms, from, direction))).toEqual(rooms);
  });

  it('comes back to where it started', () => {
    const rooms = [from, { col: 3, row: 2 }];
    expect(nextRoom(rooms, nextRoom(rooms, from, 'right')!, 'left')).toEqual(from);
  });

  it('steps over a gap to the nearest room that way', () => {
    expect(nextRoom([{ col: 9, row: 2 }, { col: 5, row: 3 }], from, 'right')).toEqual({ col: 5, row: 3 });
  });

  it('stays put when nothing lies that way', () => {
    expect(nextRoom([from, { col: 1, row: 2 }], from, 'right')).toBeNull();
  });

  it('reaches every room of a map with holes and a far island', () => {
    const rooms: OffsetCoord[] = [];
    for (let col = 0; col < 14; col++) {
      for (let row = 0; row < 14; row++) if ((col * 7 + row * 5) % 3 !== 0) rooms.push({ col, row });
    }
    for (let col = 30; col < 34; col++) for (let row = 3; row < 6; row++) rooms.push({ col, row });
    expect(reachable(rooms)).toBe(rooms.length);
  });
});

describe('spokenRoom', () => {
  const unfound: SpokenRoom = { room: { col: 4, row: 1 }, found: null, isCurrent: false, locked: false, mainStory: [], party: { col: 2, row: 2 } };
  const found = { name: 'Town Square', zone: 'Hatchetmill', offers: [], others: 0, partyFog: false };

  it('says only that an unfound room is there, and where', () => {
    expect(spokenRoom(unfound)).toBe('Unexplored room. 2 right, 1 up from your party.');
    expect(spokenRoom({ ...unfound, locked: true })).toBe('Unexplored room. Locked. 2 right, 1 up from your party.');
  });

  it('says what a found room offers', () => {
    expect(spokenRoom({ ...unfound, room: { col: 1, row: 2 }, found: { ...found, offers: ['Test Shop'], others: 2, partyFog: true } }))
      .toBe('Town Square, Hatchetmill. Explored. 1 left from your party. Test Shop. Not explored by your whole party. 2 players here.');
  });

  it('says who holds a guild room, before what else is there', () => {
    expect(spokenRoom({ ...unfound, room: { col: 1, row: 2 }, found: { ...found, offers: ['Test Shop'], guildRoom: 'Held by Owls [OWL]. Under attack' } }))
      .toBe('Town Square, Hatchetmill. Explored. 1 left from your party. Guild room. Held by Owls [OWL]. Under attack. Test Shop.');
  });

  it('says when the party is there', () => {
    expect(spokenRoom({ ...unfound, room: { col: 2, row: 2 }, found, isCurrent: true })).toBe('Town Square, Hatchetmill. You are here.');
  });

  it('counts from the corner on a map the party is not on', () => {
    expect(spokenRoom({ ...unfound, party: null })).toBe('Unexplored room. Column 4, row 1.');
  });
});
