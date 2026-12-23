import { describe, it, expect } from 'vitest';
import {
  SEED_DUNGEONS,
  distinctClassProblems,
  distinctClassRuleText,
  getDungeon,
  validateDungeonEntry,
  rollDungeonRewards,
  rewardAppliesToClass,
} from '../src/systems/DungeonTypes';
import type { DungeonDefinition, DungeonEntryMemberInfo } from '../src/systems/DungeonTypes';
import { SEED_ENCOUNTERS } from '../src/systems/EncounterTypes';
import type { ClassName } from '../src/systems/CharacterStats';

describe('DungeonTypes', () => {
  describe('SEED_DUNGEONS', () => {
    it('has the crystal_caves_trial seed dungeon', () => {
      expect(SEED_DUNGEONS.crystal_caves_trial).toBeDefined();
    });

    it('every floor references a valid encounter', () => {
      for (const dungeon of Object.values(SEED_DUNGEONS)) {
        for (const floor of dungeon.floors) {
          for (const entry of floor.encounterTable) {
            expect(SEED_ENCOUNTERS[entry.encounterId]).toBeDefined();
          }
        }
      }
    });

    it('every floor has a valid grid shape', () => {
      for (const dungeon of Object.values(SEED_DUNGEONS)) {
        for (const floor of dungeon.floors) {
          expect(floor.gridShape.cols).toBeGreaterThan(0);
          expect(floor.gridShape.rows).toBeGreaterThan(0);
        }
      }
    });

    it('floor numbers are sequential starting at 1', () => {
      for (const dungeon of Object.values(SEED_DUNGEONS)) {
        const sorted = [...dungeon.floors].sort((a, b) => a.floorNumber - b.floorNumber);
        sorted.forEach((floor, i) => {
          expect(floor.floorNumber).toBe(i + 1);
        });
      }
    });

    it('encounter table weights are positive', () => {
      for (const dungeon of Object.values(SEED_DUNGEONS)) {
        for (const floor of dungeon.floors) {
          for (const entry of floor.encounterTable) {
            expect(entry.weight).toBeGreaterThan(0);
          }
        }
      }
    });

    it('reward chances stay within [0, 1]', () => {
      for (const dungeon of Object.values(SEED_DUNGEONS)) {
        for (const floor of dungeon.floors) {
          for (const reward of floor.rewards ?? []) {
            expect(reward.chance).toBeGreaterThanOrEqual(0);
            expect(reward.chance).toBeLessThanOrEqual(1);
          }
        }
        for (const reward of dungeon.firstClearRewards ?? []) {
          expect(reward.chance).toBeGreaterThanOrEqual(0);
          expect(reward.chance).toBeLessThanOrEqual(1);
        }
      }
    });
  });

  describe('getDungeon', () => {
    it('returns dungeon for valid ID', () => {
      const dungeon = getDungeon('crystal_caves_trial', SEED_DUNGEONS);
      expect(dungeon).toBeDefined();
      expect(dungeon!.name).toBe('Crystal Caves Trial');
    });

    it('returns undefined for unknown ID', () => {
      expect(getDungeon('nonexistent', SEED_DUNGEONS)).toBeUndefined();
    });
  });

  describe('validateDungeonEntry', () => {
    const member = (over: Partial<DungeonEntryMemberInfo> = {}): DungeonEntryMemberInfo => ({
      username: 'Alice',
      level: 10,
      className: 'knight' as ClassName,
      hasRequiredItem: true,
      ...over,
    });

    const dungeon = (over: Partial<DungeonDefinition> = {}): DungeonDefinition => ({
      id: 'd',
      name: 'Test Dungeon',
      floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'e', weight: 1 }] }],
      ...over,
    });

    it('allows entry when no requirements are set', () => {
      expect(validateDungeonEntry(dungeon(), [member()])).toBeNull();
    });

    it('rejects a dungeon with no floors', () => {
      expect(validateDungeonEntry(dungeon({ floors: [] }), [member()])).toMatch(/not ready/i);
    });

    it('rejects an empty party', () => {
      expect(validateDungeonEntry(dungeon(), [])).toMatch(/party/i);
    });

    it('enforces minimum party size', () => {
      const d = dungeon({ entryRequirements: { minPartySize: 2 } });
      expect(validateDungeonEntry(d, [member()])).toMatch(/at least 2/i);
      expect(validateDungeonEntry(d, [member(), member({ username: 'Bob' })])).toBeNull();
    });

    it('enforces maximum party size', () => {
      const d = dungeon({ entryRequirements: { maxPartySize: 1 } });
      expect(validateDungeonEntry(d, [member(), member({ username: 'Bob' })])).toMatch(/at most 1/i);
    });

    it('enforces min and max level, naming the offending member', () => {
      const lo = dungeon({ entryRequirements: { minLevel: 5 } });
      expect(validateDungeonEntry(lo, [member({ username: 'Lowbie', level: 3 })])).toMatch(/Lowbie.*level 5/i);
      const hi = dungeon({ entryRequirements: { maxLevel: 8 } });
      expect(validateDungeonEntry(hi, [member({ username: 'Maxed', level: 12 })])).toMatch(/Maxed.*cap/i);
    });

    it('enforces class restrictions', () => {
      const d = dungeon({ entryRequirements: { requiredClasses: ['mage' as ClassName] } });
      expect(validateDungeonEntry(d, [member({ className: 'knight' as ClassName })])).toMatch(/class cannot enter/i);
      expect(validateDungeonEntry(d, [member({ className: 'mage' as ClassName })])).toBeNull();
    });

    it('enforces a required item and uses its display name', () => {
      const d = dungeon({ entryRequirements: { requiredItemId: 'sigil' } });
      const msg = validateDungeonEntry(d, [member({ username: 'Carol', hasRequiredItem: false })], { name: 'Cave Sigil' });
      expect(msg).toMatch(/Carol needs Cave Sigil/i);
      expect(validateDungeonEntry(d, [member({ hasRequiredItem: true })], { name: 'Cave Sigil' })).toBeNull();
    });

    it('says a consumed item must be a plain copy only when it could be worn', () => {
      const d = dungeon({ entryRequirements: { requiredItemId: 'boots', consumeRequiredItem: true } });
      const members = [member({ username: 'Carol', hasRequiredItem: false })];
      expect(validateDungeonEntry(d, members, { name: 'Lava Boots', equipSlot: 'foot' }))
        .toBe("Carol needs a plain Lava Boots in their bags to enter. A worn or enhanced one doesn't count.");
      expect(validateDungeonEntry(d, members, { name: 'Cave Sigil' })).toBe('Carol needs Cave Sigil to enter.');
    });

    const party = (...classes: ClassName[]) => classes.map((className, i) => member({ username: `P${i}`, className }));

    it('maxDistinctClasses 1 means everyone the same class', () => {
      const d = dungeon({ entryRequirements: { maxDistinctClasses: 1 } });
      expect(validateDungeonEntry(d, party('Knight', 'Knight', 'Knight'))).toBeNull();
      expect(validateDungeonEntry(d, party('Knight', 'Mage'))).toBe('Everyone in the party must be the same class to enter.');
    });

    it('maxDistinctClasses above 1 caps the class mix', () => {
      const d = dungeon({ entryRequirements: { maxDistinctClasses: 2 } });
      expect(validateDungeonEntry(d, party('Knight', 'Mage', 'Knight'))).toBeNull();
      expect(validateDungeonEntry(d, party('Knight', 'Mage', 'Bard'))).toMatch(/at most 2/i);
    });

    it('minDistinctClasses 5 means one of each class', () => {
      const d = dungeon({ entryRequirements: { minDistinctClasses: 5 } });
      expect(validateDungeonEntry(d, party('Knight', 'Archer', 'Priest', 'Mage', 'Bard'))).toBeNull();
      expect(validateDungeonEntry(d, party('Knight', 'Archer', 'Priest', 'Mage', 'Mage'))).toBe('The party needs one of each class to enter.');
    });

    it('minDistinctClasses below 5 counts different classes, not members', () => {
      const d = dungeon({ entryRequirements: { minDistinctClasses: 3 } });
      expect(validateDungeonEntry(d, party('Knight', 'Knight', 'Mage', 'Mage'))).toMatch(/at least 3 different classes/i);
      expect(validateDungeonEntry(d, party('Knight', 'Priest', 'Mage'))).toBeNull();
    });
  });

  describe('distinct-class rules', () => {
    it('accepts whole numbers 1-5 with min <= max', () => {
      expect(distinctClassProblems({ minDistinctClasses: 2, maxDistinctClasses: 4 })).toEqual([]);
      expect(distinctClassProblems({ minDistinctClasses: 5 })).toEqual([]);
      expect(distinctClassProblems(undefined)).toEqual([]);
    });

    it('rejects out-of-range, fractional and inverted values', () => {
      expect(distinctClassProblems({ minDistinctClasses: 0 })).toHaveLength(1);
      expect(distinctClassProblems({ maxDistinctClasses: 6 })).toHaveLength(1);
      expect(distinctClassProblems({ maxDistinctClasses: 2.5 })).toHaveLength(1);
      expect(distinctClassProblems({ minDistinctClasses: 4, maxDistinctClasses: 2 })).toEqual([
        'entryRequirements.minDistinctClasses (4) must not be above maxDistinctClasses (2).',
      ]);
    });

    it('rejects a rule no party could meet', () => {
      expect(distinctClassProblems({ minDistinctClasses: 4, maxPartySize: 3 })).toEqual([
        'entryRequirements.minDistinctClasses (4) must not be above maxPartySize (3): no party could enter.',
      ]);
      expect(distinctClassProblems({ minDistinctClasses: 3, requiredClasses: ['Knight', 'Priest'] })).toEqual([
        'entryRequirements.minDistinctClasses (3) must not be above the 2 allowed in requiredClasses: no party could enter.',
      ]);
      expect(distinctClassProblems({ minDistinctClasses: 2, maxPartySize: 2, requiredClasses: ['Knight', 'Priest'] })).toEqual([]);
      expect(distinctClassProblems({ maxDistinctClasses: 1, requiredClasses: ['Bard'] })).toEqual([]);
    });

    it('describes the rule for players', () => {
      expect(distinctClassRuleText({})).toBeNull();
      expect(distinctClassRuleText({ maxDistinctClasses: 1 })).toBe('Everyone the same class');
      expect(distinctClassRuleText({ minDistinctClasses: 5 })).toBe('One of each class');
      expect(distinctClassRuleText({ minDistinctClasses: 2, maxDistinctClasses: 3 })).toBe('2–3 different classes');
      expect(distinctClassRuleText({ minDistinctClasses: 1, maxDistinctClasses: 3 })).toBe('At most 3 different classes');
      expect(distinctClassRuleText({ minDistinctClasses: 3 })).toBe('At least 3 different classes');
      expect(distinctClassRuleText({ minDistinctClasses: 1, maxDistinctClasses: 5 })).toBeNull();
    });
  });

  describe('rollDungeonRewards', () => {
    it('returns nothing for an empty or missing table', () => {
      expect(rollDungeonRewards(undefined)).toEqual([]);
      expect(rollDungeonRewards([])).toEqual([]);
    });

    it('drops a reward when the roll is under the chance', () => {
      const out = rollDungeonRewards([{ itemId: 'gem', chance: 0.5 }], () => 0);
      expect(out).toEqual([{ itemId: 'gem', quantity: 1 }]);
    });

    it('skips a reward when the roll is at/above the chance', () => {
      const out = rollDungeonRewards([{ itemId: 'gem', chance: 0.5 }], () => 0.9);
      expect(out).toEqual([]);
    });

    it('rolls quantity within [minQty, maxQty]', () => {
      // rng() returns 0 → chance passes, qty = min + floor(0 * range) = min
      const min = rollDungeonRewards([{ itemId: 'gem', chance: 1, minQty: 2, maxQty: 5 }], () => 0);
      expect(min).toEqual([{ itemId: 'gem', quantity: 2 }]);
      // rng() returns 0.999 → qty = min + floor(0.999 * 4) = 2 + 3 = 5
      const max = rollDungeonRewards([{ itemId: 'gem', chance: 1, minQty: 2, maxQty: 5 }], () => 0.999);
      expect(max).toEqual([{ itemId: 'gem', quantity: 5 }]);
    });
  });

  describe('rewardAppliesToClass', () => {
    const knightOnly = { itemId: 'blade', chance: 1, classRestriction: ['Knight'] as ClassName[] };
    const anyClass = { itemId: 'gem', chance: 1 };

    it('unrestricted rewards apply to any class (and to characterless)', () => {
      expect(rewardAppliesToClass(anyClass, 'Mage' as ClassName)).toBe(true);
      expect(rewardAppliesToClass({ itemId: 'x', chance: 1, classRestriction: [] }, 'Mage' as ClassName)).toBe(true);
      expect(rewardAppliesToClass(anyClass, null)).toBe(true);
    });

    it('restricted rewards apply only to listed classes', () => {
      expect(rewardAppliesToClass(knightOnly, 'Knight' as ClassName)).toBe(true);
      expect(rewardAppliesToClass(knightOnly, 'Bard' as ClassName)).toBe(false);
      expect(rewardAppliesToClass(knightOnly, null)).toBe(false);
    });

    it('filters a reward table down to a class before rolling', () => {
      const table = [knightOnly, { itemId: 'lute', chance: 1, classRestriction: ['Bard'] as ClassName[] }, anyClass];
      const forKnight = table.filter(r => rewardAppliesToClass(r, 'Knight' as ClassName));
      expect(rollDungeonRewards(forKnight, () => 0).map(d => d.itemId)).toEqual(['blade', 'gem']);
    });
  });
});
