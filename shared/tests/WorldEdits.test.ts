import { beforeEach, describe, expect, it } from 'vitest';
import { applyWorldEdit, diffRoomFields, groupRoomUpdates, invertWorldEdit, sameRoomValue, withRoomFields } from '../src/index.js';
import type { WorldData, WorldEdit, WorldTileDefinition } from '../src/index.js';

const room = (id: string, col: number, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: 'main', col, row: 0, type: 'plains', zone: 'meadow', name: `Room ${id}`, ...extra });

let world: WorldData;
let nextId: number;

beforeEach(() => {
  nextId = 1;
  world = {
    startTile: { col: 0, row: 0 },
    defaultMapId: 'main',
    maps: [
      { id: 'main', name: 'Main', startTile: { col: 0, row: 0 } },
      { id: 'cave', name: 'Cave', startTile: { col: 0, row: 0 } },
    ],
    tiles: [
      room('a', 0),
      room('b', 1, { shopId: 'smith', transitions: [{ mapId: 'cave', tileId: 'x' }] }),
      room('c', 2, { npcId: 'elder', encounterTable: [{ encounterId: 'wolves', weight: 2 }] }),
      room('x', 0, { mapId: 'cave', zone: 'deep' }),
    ],
  };
});

const apply = (edit: WorldEdit, force = false) => applyWorldEdit(world, edit, { newId: () => `new-${nextId++}`, force });

function applied(edit: WorldEdit, force = false): WorldEdit {
  const outcome = apply(edit, force);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
  return outcome.applied;
}

const byId = (id: string) => world.tiles.find(t => t.id === id);
const sorted = () => [...world.tiles].sort((p, q) => (p.id < q.id ? -1 : 1));

describe('applyWorldEdit', () => {
  it('changes only the fields named and keeps the rest of each room, unknown fields included', () => {
    (byId('b') as unknown as Record<string, unknown>).futureField = 7;
    applied({ updates: [{ ids: ['b', 'c'], before: { type: 'plains' }, after: { type: 'forest' } }] });

    expect(byId('b')).toEqual({ ...room('b', 1, { shopId: 'smith', transitions: [{ mapId: 'cave', tileId: 'x' }] }), type: 'forest', futureField: 7 });
    expect(byId('c')).toMatchObject({ type: 'forest', npcId: 'elder', encounterTable: [{ encounterId: 'wolves', weight: 2 }] });
  });

  it('undoes and redoes every kind of change exactly', () => {
    const edits: WorldEdit[] = [
      { updates: [{ ids: ['a', 'c'], before: { zone: 'meadow' }, after: { zone: 'woods' } }] },
      { updates: [{ ids: ['c'], before: { encounterTable: byId('c')!.encounterTable }, after: { encounterTable: null } }] },
      { creates: [room('', 5)] },
      { deletes: [byId('c')!] },
      { startRooms: [{ mapId: 'main', before: { col: 0, row: 0 }, after: { col: 1, row: 0 } }] },
    ];
    for (const edit of edits) {
      const before = structuredClone({ ...world, tiles: sorted() });
      const done = applied(edit);
      const after = structuredClone({ ...world, tiles: sorted() });
      expect(after).not.toEqual(before);
      const undone = applied(invertWorldEdit(done));
      expect({ ...world, tiles: sorted() }).toEqual(before);
      applied(invertWorldEdit(undone));
      expect({ ...world, tiles: sorted() }).toEqual(after);
      applied(invertWorldEdit(done));
    }
  });

  it('gives a new room an id, and a restored room its own', () => {
    expect(applied({ creates: [room('', 7)] }).creates![0].id).toBe('new-1');
    const done = applied({ deletes: [byId('c')!] });
    expect(byId('c')).toBeUndefined();
    applied(invertWorldEdit(done));
    expect(byId('c')).toMatchObject({ id: 'c', npcId: 'elder' });
  });

  it('refuses the whole edit when a room changed since, and leaves the world alone', () => {
    byId('c')!.type = 'swamp';
    const before = structuredClone(world);
    const outcome = apply({ updates: [{ ids: ['a', 'c'], before: { type: 'plains' }, after: { type: 'forest' } }] });

    expect(outcome).toEqual({ ok: false, conflicts: [{ name: 'Room c', mapId: 'main', col: 2, row: 0, reason: 'changed' }] });
    expect(world).toEqual(before);
  });

  it('does not call a change to another field, or one already made, a conflict', () => {
    byId('a')!.name = 'Renamed';
    byId('c')!.type = 'forest';
    const done = applied({ updates: [{ ids: ['a', 'c'], before: { type: 'plains' }, after: { type: 'forest' } }] });
    expect(done).toEqual({ updates: [{ ids: ['a'], before: { type: 'plains' }, after: { type: 'forest' } }] });
    expect(byId('a')!.name).toBe('Renamed');
  });

  it('with force, overwrites and reports what was really there so undo restores it', () => {
    byId('c')!.type = 'swamp';
    const done = applied({ updates: [{ ids: ['c'], before: { type: 'plains' }, after: { type: 'forest' } }] }, true);
    applied(invertWorldEdit(done));
    expect(byId('c')!.type).toBe('swamp');
  });

  it('reports deleted and occupied rooms, and skips them with force', () => {
    const edit: WorldEdit = {
      updates: [{ ids: ['gone', 'a'], before: { type: 'plains' }, after: { type: 'forest' } }],
      creates: [room('z', 2)],
    };
    const refused = apply(edit);
    expect('conflicts' in refused && refused.conflicts.map(c => c.reason)).toEqual(['missing', 'occupied']);
    expect(apply(edit, true)).toMatchObject({ ok: true, skipped: 2 });
    expect(byId('a')!.type).toBe('forest');
    expect(byId('c')).toBeDefined();
    expect(byId('z')).toBeUndefined();
  });

  it('refuses to delete a room edited since', () => {
    const seen = structuredClone(byId('c')!);
    byId('c')!.name = 'Renamed';
    expect(apply({ deletes: [seen] })).toMatchObject({ ok: false, conflicts: [{ reason: 'changed' }] });
  });

  it('refuses to delete the start room or a room something links to', () => {
    expect(apply({ deletes: [byId('a')!] })).toEqual({ ok: false, error: 'Cannot delete the start room.' });
    expect(apply({ deletes: [byId('x')!] })).toMatchObject({ ok: false, error: expect.stringContaining('links to this room') });
    expect(apply({ deletes: [byId('x')!, byId('b')!] }).ok).toBe(true);
  });

  it('refuses to spread a zone over two maps', () => {
    expect(apply({ updates: [{ ids: ['x'], before: { zone: 'deep' }, after: { zone: 'meadow' } }] }))
      .toMatchObject({ ok: false, error: expect.stringContaining('already belongs to map') });
  });

  it('refuses rooms without a name, type or zone, and rooms on a deleted map', () => {
    expect(apply({ updates: [{ ids: ['a'], before: { name: 'Room a' }, after: { name: '' } }] })).toEqual({ ok: false, error: 'A room needs a name.' });
    expect(apply({ creates: [room('', 9, { type: '' })] })).toMatchObject({ ok: false, error: expect.stringContaining('type and a zone') });
    expect(apply({ creates: [room('', 9, { mapId: 'lost' })] })).toMatchObject({ ok: false, error: expect.stringContaining('no longer exists') });
    expect(world.tiles).toHaveLength(4);
  });

  it('refuses a start where there is no room, and warns when it moved', () => {
    const move = (col: number) => ({ startRooms: [{ mapId: 'main', before: { col: 0, row: 0 }, after: { col, row: 0 } }] });
    expect(apply(move(9))).toMatchObject({ ok: false, error: expect.any(String) });
    applied(move(1));
    expect(world.startTile).toEqual({ col: 1, row: 0 });
    expect(world.maps[0].startTile).toEqual({ col: 1, row: 0 });
    expect(apply(move(2))).toMatchObject({ ok: false, conflicts: [{ reason: 'changed' }] });
  });

  it('keeps both rooms of a draft that holds one id twice', () => {
    world.tiles.push(room('c', 8));
    applied({ updates: [{ ids: ['a'], before: { type: 'plains' }, after: { type: 'forest' } }] });
    expect(world.tiles.filter(t => t.id === 'c')).toHaveLength(2);
  });
});

describe('room field helpers', () => {
  it('ignores key order and ways of writing nothing', () => {
    expect(sameRoomValue({ minLevel: 2, requiredItemId: 'key' }, { requiredItemId: 'key', minLevel: 2 })).toBe(true);
    expect(sameRoomValue([], undefined)).toBe(true);
    expect(sameRoomValue([{ encounterId: 'a', weight: 1 }], [{ encounterId: 'a', weight: 2 }])).toBe(false);
    expect(diffRoomFields(room('a', 0), room('a', 0, { shopId: '', encounterTable: [] }))).toBeNull();
  });

  it('clears a field set to null without touching the original', () => {
    const before = room('a', 0, { shopId: 'smith' });
    expect('shopId' in withRoomFields(before, { shopId: null })).toBe(false);
    expect(before.shopId).toBe('smith');
  });

  it('joins equal updates and keeps different ones apart', () => {
    const update = (id: string, from: string) => ({ ids: [id], before: { type: from }, after: { type: 'x' } });
    expect(groupRoomUpdates([update('a', 'p'), update('b', 'q'), update('c', 'p')]).map(u => u.ids)).toEqual([['a', 'c'], ['b']]);
  });
});
