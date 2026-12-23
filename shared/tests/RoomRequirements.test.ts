import { describe, it, expect } from 'vitest';
import {
  isRoomGateEmpty,
  toRoomRequirements,
  mergeRoomRequirements,
  resolveTileRequirements,
  validateRoomEntry,
  validateRoomEntryAll,
} from '../src/systems/RoomRequirements';
import type { RoomEntryMemberInfo, RoomEntryLabels, RoomEntryRequirements } from '../src/systems/RoomRequirements';
import { guildHallRoomProblems, guildHallTypeProblems } from '../src/hex/GuildHall';
import { HexTile } from '../src/hex/HexTile';
import type { TileTypeDefinition } from '../src/hex/HexTile';
import { createCube } from '../src/hex/HexUtils';

describe('RoomRequirements', () => {
  const member = (over: Partial<RoomEntryMemberInfo> = {}): RoomEntryMemberInfo => ({
    username: 'Alice',
    level: 10,
    equippedItemIds: new Set<string>(),
    completedQuestIds: new Set<string>(),
    ...over,
  });

  describe('validateRoomEntry', () => {
    it('allows entry when there is no gate at all', () => {
      expect(validateRoomEntry(undefined, [member()])).toBeNull();
    });

    it('allows entry for an empty gate object', () => {
      expect(validateRoomEntry({}, [member()])).toBeNull();
    });

    describe('guild gate', () => {
      const ash = { id: 'ash', level: 3, allyId: 'birch' };
      const birch = { id: 'birch', level: 1, allyId: 'ash' };
      const elm = { id: 'elm', level: 9 };

      it('needs every member in the owner\'s guild or its ally', () => {
        const enter = (...guilds: RoomEntryMemberInfo['guild'][]) =>
          validateRoomEntry({ guildHall: true }, guilds.map((guild, i) => member({ username: `m${i}`, guild, ...(i === 0 ? { owner: true as const } : {}) })))?.kind;
        expect(enter(ash)).toBeUndefined();
        expect(enter(ash, ash, birch)).toBeUndefined();
        expect(enter(undefined)).toBe('guild');
        expect(enter(ash, elm)).toBe('guild');
        expect(enter(ash, undefined)).toBe('guild');
        expect(enter(elm, ash)).toBe('guild');
      });

      it('counts the owner\'s guild level, not the ally\'s', () => {
        const reqs = { minGuildLevel: 3 };
        expect(validateRoomEntry(reqs, [member({ owner: true, guild: ash }), member({ username: 'Bob', guild: birch })])).toBeNull();
        expect(validateRoomEntry(reqs, [member({ username: 'Bob', guild: ash }), member({ owner: true, guild: birch })])).toMatchObject({ kind: 'guild', minGuildLevel: 3 });
      });

      it('is checked after a gate the party can do something about', () => {
        expect(validateRoomEntry({ guildHall: true, minLevel: 50 }, [member()])?.kind).toBe('level');
      });

      it('merges by field, and a hall stays a hall under a room\'s own gate', () => {
        const hall: TileTypeDefinition = { id: 'h', name: 'H', icon: '', color: '#888888', traversable: true, guildHall: true, entryRequirements: { minGuildLevel: 2 } };
        expect(resolveTileRequirements({ entryRequirements: { minLevel: 5 } }, hall)).toEqual({ guildHall: true, minGuildLevel: 2, minLevel: 5 });
        expect(new HexTile(createCube(0, 0, 0), 'h', 'z', 'r', undefined, hall).isGuildHall).toBe(true);
      });
    });

    describe('what a hall may hold', () => {
      const world = { defaultMapId: 'm', startTile: { col: 0, row: 0 }, maps: [{ id: 'm', name: 'M', startTile: { col: 5, row: 5 } }] };
      const at = (col: number, extra: object = {}) => guildHallRoomProblems({ type: 'h', mapId: 'm', col, row: col, ...extra }, world);

      it('refuses start rooms and anything that would serve one guild in private', () => {
        expect(at(1)).toEqual([]);
        expect(at(0)).toHaveLength(1);
        expect(at(5)).toHaveLength(1);
        expect(at(1, { harvest: 'none' })).toEqual([]);
        expect(at(1, { shopId: 's', npcId: 'n', dungeonId: 'd' })).toHaveLength(3);
      });

      it('refuses types nobody could use as a hall', () => {
        const type: TileTypeDefinition = { id: 'h', name: 'H', icon: '', color: '#888888', traversable: true, guildHall: true };
        expect(guildHallTypeProblems(type)).toEqual([]);
        expect(guildHallTypeProblems({ ...type, traversable: false })).toHaveLength(1);
        expect(guildHallTypeProblems({ ...type, id: 'town' })).toHaveLength(1);
      });
    });

    describe('item gate', () => {
      const reqs = { requiredItemId: 'lantern' };

      it('passes when every member has the item equipped', () => {
        const members = [
          member({ equippedItemIds: new Set(['lantern']) }),
          member({ username: 'Bob', equippedItemIds: new Set(['lantern', 'boots']) }),
        ];
        expect(validateRoomEntry(reqs, members)).toBeNull();
      });

      it('fails naming the item and listing every member missing it', () => {
        const members = [
          member({ username: 'Alice', equippedItemIds: new Set(['lantern']) }),
          member({ username: 'Bob' }),
          member({ username: 'Carol', equippedItemIds: new Set(['boots']) }),
        ];
        const failure = validateRoomEntry(reqs, members, { itemName: () => 'Glowing Lantern' });
        expect(failure).not.toBeNull();
        expect(failure!.kind).toBe('item');
        expect(failure!.itemId).toBe('lantern');
        expect(failure!.itemName).toBe('Glowing Lantern');
        expect(failure!.missingPlayers).toEqual(['Bob', 'Carol']);
        expect(failure!.reason).toBe('Glowing Lantern is required to enter this room.');
      });
    });

    describe('level gate', () => {
      const reqs = { minLevel: 10 };

      it('fails naming the level and every under-level member', () => {
        const members = [
          member({ username: 'Alice', level: 12 }),
          member({ username: 'Bob', level: 9 }),
          member({ username: 'Carol', level: 1 }),
        ];
        const failure = validateRoomEntry(reqs, members);
        expect(failure).not.toBeNull();
        expect(failure!.kind).toBe('level');
        expect(failure!.minLevel).toBe(10);
        expect(failure!.missingPlayers).toEqual(['Bob', 'Carol']);
        expect(failure!.reason).toBe('Level 10 is required to enter this room.');
      });

      it('passes at exactly the minimum level', () => {
        expect(validateRoomEntry(reqs, [member({ level: 10 })])).toBeNull();
        expect(validateRoomEntry(reqs, [member({ level: 9 })])).not.toBeNull();
      });
    });

    describe('quest gate', () => {
      const reqs = { requiredQuestIds: ['q_intro', 'q_bridge'] };

      it('passes when every member has completed all of them', () => {
        const members = [
          member({ completedQuestIds: new Set(['q_intro', 'q_bridge']) }),
          member({ username: 'Bob', completedQuestIds: new Set(['q_bridge', 'q_intro', 'q_extra']) }),
        ];
        expect(validateRoomEntry(reqs, members)).toBeNull();
      });

      it('fails on the first unsatisfied quest in list order', () => {
        const members = [
          member({ username: 'Alice', completedQuestIds: new Set<string>() }),
          member({ username: 'Bob', completedQuestIds: new Set(['q_intro']) }),
        ];
        const failure = validateRoomEntry(reqs, members, { questName: id => `Quest ${id}` });
        expect(failure).not.toBeNull();
        expect(failure!.kind).toBe('quest');
        expect(failure!.questId).toBe('q_intro');
        expect(failure!.questName).toBe('Quest q_intro');
        expect(failure!.missingPlayers).toEqual(['Alice']);
        expect(failure!.reason).toBe('"Quest q_intro" must be completed to enter this room.');
      });

      it('reports the later quest once the earlier one is satisfied', () => {
        const members = [member({ completedQuestIds: new Set(['q_intro']) })];
        const failure = validateRoomEntry(reqs, members);
        expect(failure!.questId).toBe('q_bridge');
      });

      it('treats an empty requiredQuestIds array as a no-op', () => {
        expect(validateRoomEntry({ requiredQuestIds: [] }, [member()])).toBeNull();
      });
    });

    it('checks item, then level, then quest when several gates are unmet', () => {
      const reqs = { minLevel: 20, requiredItemId: 'lantern', requiredQuestIds: ['q_intro'] };
      const members = [member({ username: 'Alice', level: 1 })];

      expect(validateRoomEntry(reqs, members)!.kind).toBe('item');

      const withItem = [member({ username: 'Alice', level: 1, equippedItemIds: new Set(['lantern']) })];
      expect(validateRoomEntry(reqs, withItem)!.kind).toBe('level');

      const withItemAndLevel = [
        member({ username: 'Alice', level: 20, equippedItemIds: new Set(['lantern']) }),
      ];
      expect(validateRoomEntry(reqs, withItemAndLevel)!.kind).toBe('quest');

      const allSatisfied = [
        member({
          username: 'Alice',
          level: 20,
          equippedItemIds: new Set(['lantern']),
          completedQuestIds: new Set(['q_intro']),
        }),
      ];
      expect(validateRoomEntry(reqs, allSatisfied)).toBeNull();
    });

    describe('labels', () => {
      it('falls back to the raw id when no resolvers are supplied', () => {
        const item = validateRoomEntry({ requiredItemId: 'lantern' }, [member()]);
        expect(item!.itemName).toBe('lantern');
        expect(item!.reason).toBe('lantern is required to enter this room.');

        const quest = validateRoomEntry({ requiredQuestIds: ['q_intro'] }, [member()]);
        expect(quest!.questName).toBe('q_intro');
        expect(quest!.reason).toBe('"q_intro" must be completed to enter this room.');
      });

      it('falls back to the raw id when a resolver returns undefined', () => {
        const labels: RoomEntryLabels = { itemName: () => undefined, questName: () => undefined };
        expect(validateRoomEntry({ requiredItemId: 'lantern' }, [member()], labels)!.itemName).toBe('lantern');
        expect(validateRoomEntry({ requiredQuestIds: ['q_intro'] }, [member()], labels)!.questName).toBe('q_intro');
      });

      it('resolves each id through its own resolver', () => {
        const labels: RoomEntryLabels = {
          itemName: id => (id === 'lantern' ? 'Glowing Lantern' : undefined),
          questName: id => (id === 'q_intro' ? 'A Humble Start' : undefined),
        };
        expect(validateRoomEntry({ requiredItemId: 'lantern' }, [member()], labels)!.itemName).toBe('Glowing Lantern');
        expect(validateRoomEntry({ requiredQuestIds: ['q_intro'] }, [member()], labels)!.questName).toBe('A Humble Start');
      });
    });

    it('passes every gate vacuously for an empty member list', () => {
      const reqs = { minLevel: 99, requiredItemId: 'lantern', requiredQuestIds: ['q_intro'] };
      expect(validateRoomEntry(reqs, [])).toBeNull();
    });
  });

  describe('validateRoomEntryAll', () => {
    const reqs = { minLevel: 20, requiredItemId: 'lantern', requiredQuestIds: ['q_intro', 'q_bridge', 'q_extra'] };

    it('is empty when there is no gate or every requirement is met', () => {
      expect(validateRoomEntryAll(undefined, [member()])).toEqual([]);
      const ready = member({
        level: 20,
        equippedItemIds: new Set(['lantern']),
        completedQuestIds: new Set(['q_intro', 'q_bridge', 'q_extra']),
      });
      expect(validateRoomEntryAll(reqs, [ready])).toEqual([]);
    });

    it('lists every unmet requirement, item then level then each quest in list order', () => {
      const members = [
        member({ username: 'Alice', level: 25, completedQuestIds: new Set(['q_bridge']) }),
        member({ username: 'Bob', level: 3, equippedItemIds: new Set(['lantern']), completedQuestIds: new Set(['q_intro', 'q_bridge']) }),
      ];
      const failures = validateRoomEntryAll(reqs, members, { questName: id => `Quest ${id}` });
      expect(failures.map(f => [f.kind, f.questId ?? f.itemId ?? f.minLevel, f.missingPlayers])).toEqual([
        ['item', 'lantern', ['Alice']],
        ['level', 20, ['Bob']],
        ['quest', 'q_intro', ['Alice']],
        ['quest', 'q_extra', ['Alice', 'Bob']],
      ]);
      expect(failures[3].reason).toBe('"Quest q_extra" must be completed to enter this room.');
    });

    it('starts with exactly the failure validateRoomEntry reports', () => {
      const gates: RoomEntryRequirements[] = [
        reqs,
        { minLevel: 30, requiredQuestIds: ['q_bridge'] },
        { requiredQuestIds: ['q_bridge', 'q_intro'] },
        { requiredItemId: 'boots' },
      ];
      const members = [member({ level: 22, equippedItemIds: new Set(['lantern']), completedQuestIds: new Set(['q_intro']) })];
      for (const gate of gates) {
        expect(validateRoomEntryAll(gate, members)[0]).toEqual(validateRoomEntry(gate, members));
      }
    });
  });

  describe('resolveTileRequirements', () => {
    const type = (over: Partial<TileTypeDefinition> = {}): TileTypeDefinition => ({
      id: 'lava', name: 'Lava', icon: '', color: '#ff0000', traversable: true, ...over,
    });
    const hexTile = (
      tileTypeDef: TileTypeDefinition | undefined,
      requiredItemId?: string,
      entryRequirements?: RoomEntryRequirements,
    ) => new HexTile(createCube(0, 0), 'lava', 'zone', 'room-1', requiredItemId, tileTypeDef, entryRequirements);

    type GateCase = [string, TileTypeDefinition | undefined, string | undefined, RoomEntryRequirements | undefined, RoomEntryRequirements | undefined];
    const cases: GateCase[] = [
      ['ungated', type(), undefined, undefined, undefined],
      ['type-only', type({ entryRequirements: { minLevel: 10, requiredItemId: 'boots' } }), undefined, undefined, { minLevel: 10, requiredItemId: 'boots' }],
      ['room-only', type(), undefined, { requiredQuestIds: ['q_intro'] }, { requiredQuestIds: ['q_intro'] }],
      ['merged', type({ entryRequirements: { requiredItemId: 'boots', minLevel: 5 } }), undefined, { minLevel: 25 }, { minLevel: 25, requiredItemId: 'boots' }],
      ['legacy type item', type({ requiredItemId: 'boots' }), undefined, { minLevel: 3 }, { minLevel: 3, requiredItemId: 'boots' }],
      ['legacy room item', type({ entryRequirements: { minLevel: 4 } }), 'lantern', undefined, { minLevel: 4, requiredItemId: 'lantern' }],
      ['legacy item under an explicit one', type({ requiredItemId: 'boots' }), 'lantern', { requiredItemId: 'key' }, { requiredItemId: 'key' }],
      ['no tile type', undefined, 'lantern', { minLevel: 2 }, { minLevel: 2, requiredItemId: 'lantern' }],
    ];

    it.each(cases)('resolves the gate HexTile.entryRequirements reports: %s', (_name, typeDef, legacyItem, roomReqs, expected) => {
      const resolved = resolveTileRequirements({ entryRequirements: roomReqs, requiredItemId: legacyItem }, typeDef);
      expect(resolved).toEqual(expected);
      expect(hexTile(typeDef, legacyItem, roomReqs).entryRequirements).toEqual(expected);
    });

    it('merges a room over its type field by field', () => {
      const resolved = resolveTileRequirements(
        { entryRequirements: { minLevel: 25 } },
        { entryRequirements: { requiredItemId: 'boots', minLevel: 5 } },
      );
      expect(resolved).toEqual({ minLevel: 25, requiredItemId: 'boots' });
      expect(resolveTileRequirements(undefined, undefined)).toBeUndefined();
      expect(resolveTileRequirements({ requiredItemId: 'lantern' }, undefined)).toEqual({ requiredItemId: 'lantern' });
    });
  });

  describe('toRoomRequirements', () => {
    it('folds a legacy requiredItemId into a gate', () => {
      expect(toRoomRequirements(undefined, 'lantern')).toEqual({ requiredItemId: 'lantern' });
    });

    it("prefers the object's own requiredItemId over the legacy one", () => {
      expect(toRoomRequirements({ requiredItemId: 'key' }, 'lantern')).toEqual({ requiredItemId: 'key' });
    });

    it('returns undefined when nothing is gated', () => {
      expect(toRoomRequirements(undefined)).toBeUndefined();
      expect(toRoomRequirements({})).toBeUndefined();
      expect(toRoomRequirements(undefined, '')).toBeUndefined();
    });

    it('treats an empty requiredQuestIds array as unset', () => {
      expect(toRoomRequirements({ requiredQuestIds: [] })).toBeUndefined();
      expect(toRoomRequirements({ requiredQuestIds: [], minLevel: 5 })).toEqual({ minLevel: 5 });
    });

    it('produces a gate from minLevel alone', () => {
      expect(toRoomRequirements({ minLevel: 5 })).toEqual({ minLevel: 5 });
    });

    it('carries every set field through', () => {
      const out = toRoomRequirements({ minLevel: 5, requiredQuestIds: ['q_intro'] }, 'lantern');
      expect(out).toEqual({ minLevel: 5, requiredItemId: 'lantern', requiredQuestIds: ['q_intro'] });
    });
  });

  describe('mergeRoomRequirements', () => {
    it('returns undefined when both sides are undefined', () => {
      expect(mergeRoomRequirements(undefined, undefined)).toBeUndefined();
    });

    it('returns the base when there is no override', () => {
      expect(mergeRoomRequirements({ minLevel: 5 }, undefined)).toEqual({ minLevel: 5 });
    });

    it('returns the override when there is no base', () => {
      expect(mergeRoomRequirements(undefined, { minLevel: 5 })).toEqual({ minLevel: 5 });
    });

    it('overrides field by field', () => {
      const merged = mergeRoomRequirements(
        { minLevel: 5, requiredItemId: 'lantern', requiredQuestIds: ['q_intro'] },
        { minLevel: 12, requiredItemId: 'key', requiredQuestIds: ['q_bridge'] },
      );
      expect(merged).toEqual({ minLevel: 12, requiredItemId: 'key', requiredQuestIds: ['q_bridge'] });
    });

    it('keeps the base requiredItemId when the override only sets minLevel', () => {
      const merged = mergeRoomRequirements({ requiredItemId: 'lantern' }, { minLevel: 12 });
      expect(merged).toEqual({ minLevel: 12, requiredItemId: 'lantern' });
    });

    it('keeps base quests when the override only sets an item', () => {
      const merged = mergeRoomRequirements({ requiredQuestIds: ['q_intro'] }, { requiredItemId: 'key' });
      expect(merged).toEqual({ requiredItemId: 'key', requiredQuestIds: ['q_intro'] });
    });

    it('omits fields neither side sets', () => {
      expect(mergeRoomRequirements({ minLevel: 5 }, {})).toEqual({ minLevel: 5 });
      expect(Object.keys(mergeRoomRequirements({ minLevel: 5 }, {})!)).toEqual(['minLevel']);
    });
  });

  describe('isRoomGateEmpty', () => {
    it('is true for undefined, an empty object, and an empty quest list', () => {
      expect(isRoomGateEmpty(undefined)).toBe(true);
      expect(isRoomGateEmpty({})).toBe(true);
      expect(isRoomGateEmpty({ requiredQuestIds: [] })).toBe(true);
    });

    it('is false when any single field is set', () => {
      expect(isRoomGateEmpty({ minLevel: 1 })).toBe(false);
      expect(isRoomGateEmpty({ requiredItemId: 'lantern' })).toBe(false);
      expect(isRoomGateEmpty({ requiredQuestIds: ['q_intro'] })).toBe(false);
    });
  });
});
