import { describe, expect, it } from 'vitest';
import { cubeDistance, offsetToCube } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { copyRooms, pasteBannerHtml, pasteCells, planPaste } from '../src/admin/map/mapClipboard';
import type { ContentData } from '../src/admin/types';

const room = (id: string, col: number, row: number, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: 'main', col, row, type: 'plains', zone: 'meadow', name: `Room ${id}`, ...extra });

const content = (tiles: WorldTileDefinition[], extra: Partial<ContentData> = {}): ContentData => ({
  world: { startTile: { col: 0, row: 0 }, maps: [], tiles },
  zones: { meadow: { id: 'meadow', displayName: 'Meadow <b>' }, woods: { id: 'woods', displayName: 'Woods' }, cave: { id: 'cave', displayName: 'Cave' } },
  tileTypes: { plains: { id: 'plains' } }, encounters: { wolves: {} }, items: { key: {} }, monsters: { rat: {} }, quests: { errand: {} },
  ...extra,
} as unknown as ContentData);

describe('copying rooms', () => {
  it('keeps the shape when pasted on a column of the other parity', () => {
    const rooms = [room('a', 0, 0), room('b', 1, 0), room('c', 1, 1), room('d', 2, 1), room('e', 3, 0)];
    const cells = pasteCells(copyRooms(rooms)!, { col: 8, row: 5 });
    for (let i = 0; i < rooms.length; i++) {
      for (let j = 0; j < rooms.length; j++) {
        expect(cubeDistance(offsetToCube(cells[i]), offsetToCube(cells[j]))).toBe(cubeDistance(offsetToCube(rooms[i]), offsetToCube(rooms[j])));
      }
    }
  });

  it('copies what a room is like, not what belongs to it alone', () => {
    const source = room('a', 0, 0, {
      encounterTable: [{ encounterId: 'wolves', weight: 1 }], requiredItemId: 'key', shopId: 'smith', npcId: 'bob', dungeonId: 'pit',
      transitions: [{ mapId: 'other', tileId: 'x' }],
    });
    const plan = planPaste(copyRooms([source])!, { col: 5, row: 5 }, 'main', null, content([source]));
    expect(plan).toEqual({
      problem: null, taken: 0,
      creates: [{
        id: '', mapId: 'main', col: 5, row: 5, name: 'Room a', type: 'plains', zone: 'meadow',
        encounterTable: [{ encounterId: 'wolves', weight: 1 }], entryRequirements: { requiredItemId: 'key' },
      }],
    });
  });

  it('copies a guild room with its reward, and refuses where the item is missing', () => {
    const source = room('a', 0, 0, { defendable: { items: [{ itemId: 'key', quantity: 2 }], to: 'bank' } });
    const copied = copyRooms([source])!;
    expect(planPaste(copied, { col: 5, row: 5 }, 'main', null, content([source])).creates[0].defendable).toEqual(source.defendable);
    expect(planPaste(copied, { col: 5, row: 5 }, 'main', null, content([source], { items: {} })).problem).toContain('the item "key"');
  });

  it('copies nothing from nothing', () => expect(copyRooms([])).toBeNull());
});

describe('planning a paste', () => {
  const copied = copyRooms([room('a', 0, 0), room('b', 1, 0)])!;

  it('leaves rooms already there alone, and says so when there is no spot left', () => {
    const tiles = [room('a', 0, 0), room('b', 1, 0)];
    const partly = planPaste(copied, { col: 1, row: 0 }, 'main', null, content(tiles));
    expect(partly.taken).toBe(1);
    expect(partly.creates).toHaveLength(1);
    expect(tiles.some(t => t.col === partly.creates[0].col && t.row === partly.creates[0].row)).toBe(false);
    expect(planPaste(copied, { col: 0, row: 0 }, 'main', null, content(tiles)).problem).toContain('already has a room');
  });

  it('asks for a zone on another map, and offers only zones that map may use', () => {
    const tiles = [room('a', 0, 0), room('w', 0, 0, { mapId: 'other', zone: 'woods' })];
    const data = content(tiles);
    expect(planPaste(copied, { col: 9, row: 9 }, 'other', null, data).problem).toBe('Choose a zone for the pasted rooms.');
    const plan = planPaste(copied, { col: 9, row: 9 }, 'other', 'cave', data);
    expect(plan.problem).toBeNull();
    expect(plan.creates.map(r => [r.mapId, r.zone])).toEqual([['other', 'cave'], ['other', 'cave']]);
    const html = pasteBannerHtml(copied, null, data, 'other');
    expect(html).not.toContain('Meadow');
    expect(html).toContain('Woods');
    expect(pasteBannerHtml(copied, null, data, 'main')).toContain('Meadow &lt;b&gt;');
  });

  it.each([
    ['type', { type: 'lava' }, 'room type "lava"'],
    ['encounter', { encounterTable: [{ encounterId: 'gone', weight: 1 }] }, 'encounter "gone"'],
    ['item', { entryRequirements: { requiredItemId: 'gone' } }, 'item "gone"'],
    ['quest', { entryRequirements: { requiredQuestIds: ['errand', 'gone'] } }, 'quest "gone"'],
    ['effect monster', { effects: [{ target: { kind: 'monster_ids', monsterIds: ['rat', 'gone'] }, hpPercent: 5 }] }, 'monster "gone"'],
    ['harvest item', { harvest: { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'gone', chance: 1 }] } }, 'item "gone"'],
  ])('refuses rooms whose %s this version lacks', (_what, extra, message) => {
    const plan = planPaste(copyRooms([room('a', 0, 0, extra)])!, { col: 9, row: 9 }, 'main', null, content([]));
    expect(plan.problem).toContain(message);
  });

  it('refuses more than 500 rooms at once', () => {
    const many = Array.from({ length: 501 }, (_, i) => room(`r${i}`, i, 0));
    expect(planPaste(copyRooms(many)!, { col: 0, row: 500 }, 'main', null, content([])).problem).toContain('500');
    expect(planPaste(copyRooms(many.slice(1))!, { col: 0, row: 500 }, 'main', null, content([])).problem).toBeNull();
  });
});

it('copies a room\'s own harvest node, and that it has none', () => {
  for (const harvest of ['none' as const, { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }] }]) {
    expect(copyRooms([room('a', 0, 0, { harvest })])!.rooms[0].fields.harvest).toEqual(harvest);
  }
});

it('copies a harvest node and a guild reward together', () => {
  const fields = { harvest: { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }] }, defendable: { gold: 5, to: 'bank' as const } };
  expect(copyRooms([room('a', 0, 0, fields)])!.rooms[0].fields).toMatchObject(fields);
});

it('leaves a world gate behind', () => {
  expect(copyRooms([room('a', 0, 0, { worldGate: true })])!.rooms[0].fields).not.toHaveProperty('worldGate');
});

it('leaves an inn behind, as it does a shop', () => {
  expect(copyRooms([room('a', 0, 0, { inn: { open: true } })])!.rooms[0].fields).not.toHaveProperty('inn');
  expect(copyRooms([room('a', 0, 0, { homePlanIds: ['loft'] })])!.rooms[0].fields).not.toHaveProperty('homePlanIds');
});

it('copies a room\'s own fight effects, and that it has none', () => {
  for (const effects of ['none' as const, [{ target: { kind: 'party' as const }, damagePercent: 5 }]]) {
    expect(copyRooms([room('a', 0, 0, { effects })])!.rooms[0].fields.effects).toEqual(effects);
  }
});
