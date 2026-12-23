import { describe, expect, it } from 'vitest';
import {
  MAX_LOADOUTS, MAX_LOADOUT_NAME_LENGTH, MAX_STACK, cleanLoadoutName, isLoadoutInUse, planLoadoutEquipment, planLoadoutSkills,
  resolveItemVariant, sanitizeLoadouts, snapshotLoadout,
} from '../src/index.js';
import type { EquipSlot, ItemDefinition, SkillContent, SkillDefinition, SkillLoadout } from '../src/index.js';

function item(id: string, equipSlot: EquipSlot, extra: Partial<ItemDefinition> = {}): ItemDefinition {
  return { id, name: id.toUpperCase(), rarity: 'common', equipSlot, ...extra };
}

const ITEMS: Record<string, ItemDefinition> = Object.fromEntries([
  item('sword', 'mainhand'), item('mace', 'mainhand'), item('shield', 'offhand'), item('tome', 'offhand'),
  item('axe', 'twohanded'), item('maul', 'twohanded'), item('cap', 'head'), item('helm', 'head'),
  item('boots', 'foot'), item('sandals', 'foot'), item('mage_hat', 'head', { classRestriction: ['Mage'] }),
].map(def => [def.id, def]));

const getItem = (id: string) => resolveItemVariant(id, key => ITEMS[key]);

type Worn = Record<string, string | null>;

function plan(saved: Record<string, string>, equipment: Worn, inventory: Record<string, number>, lockedItemIds: string[] = []) {
  return planLoadoutEquipment({ saved, equipment, inventory, getItem, className: 'Knight', lockedItemIds });
}

/** Copies of every item in bags and gear; a two-hander in both hands is one copy. */
function copies(inventory: Record<string, number>, equipment: Worn): Record<string, number> {
  const total: Record<string, number> = { ...inventory };
  const add = (id: string | null | undefined) => { if (id) total[id] = (total[id] ?? 0) + 1; };
  for (const [slot, id] of Object.entries(equipment)) {
    if (slot !== 'offhand' || id !== equipment.mainhand) add(id);
  }
  return Object.fromEntries(Object.entries(total).sort(([a], [b]) => a.localeCompare(b)));
}

describe('planLoadoutEquipment', () => {
  it('swaps gear, empties slots saved empty and leaves its inputs alone', () => {
    const equipment = { head: 'cap', foot: 'boots', mainhand: null, offhand: null };
    const inventory = { helm: 1, sword: 2 };
    const result = plan({ head: 'helm', mainhand: 'sword' }, equipment, inventory);
    expect(result.equipment).toMatchObject({ head: 'helm', foot: null, mainhand: 'sword', offhand: null });
    expect(result.inventory).toEqual({ sword: 1, cap: 1, boots: 1 });
    expect(result.skipped).toEqual([]);
    expect(equipment.head).toBe('cap');
    expect(inventory).toEqual({ helm: 1, sword: 2 });
  });

  it('keeps what is worn where the saved piece is gone or unusable, and does the rest', () => {
    const result = plan({ head: 'mage_hat', foot: 'sandals', mainhand: 'sword' }, { head: 'cap', foot: 'boots' }, { mage_hat: 1, sword: 1 });
    expect(result.equipment).toMatchObject({ head: 'cap', foot: 'boots', mainhand: 'sword' });
    expect(result.skipped).toEqual([{ name: 'MAGE_HAT', reason: 'cant_use' }, { name: 'SANDALS', reason: 'missing' }]);
  });

  it('goes from one-handers to a two-hander and back', () => {
    const oneHand = { mainhand: 'sword', offhand: 'shield' };
    const twoHand = { mainhand: 'axe', offhand: 'axe' };
    const there = plan(twoHand, oneHand, { axe: 1 });
    expect(there.equipment).toMatchObject(twoHand);
    expect(there.inventory).toEqual({ sword: 1, shield: 1 });
    const back = plan(oneHand, there.equipment, there.inventory);
    expect(back.equipment).toMatchObject(oneHand);
    expect(back.inventory).toEqual({ axe: 1 });
  });

  it('keeps a two-hander on when the saved main hand is gone', () => {
    const result = plan({ mainhand: 'sword', offhand: 'shield' }, { mainhand: 'axe', offhand: 'axe' }, { shield: 1 });
    expect(result.equipment).toMatchObject({ mainhand: 'axe', offhand: 'axe' });
    expect(result.inventory).toEqual({ shield: 1 });
    expect(result.skipped).toEqual([{ name: 'SWORD', reason: 'missing' }, { name: 'SHIELD', reason: 'needs_main_hand' }]);
  });

  it('keeps both one-handers on when the saved two-hander is gone or unusable', () => {
    const worn = { mainhand: 'sword', offhand: 'shield' };
    const result = plan({ mainhand: 'axe', offhand: 'axe' }, worn, {});
    expect(result.equipment).toMatchObject(worn);
    expect(result.inventory).toEqual({});
    expect(result.skipped).toEqual([{ name: 'AXE', reason: 'missing' }]);
    expect(plan({ mainhand: 'axe', offhand: 'axe' }, { mainhand: null, offhand: 'shield' }, {}).equipment.offhand).toBe('shield');
  });

  it('leaves a slot alone when what comes off would overflow its stack', () => {
    const result = plan({ head: 'helm', foot: 'sandals' }, { head: 'cap', foot: 'boots' }, { cap: MAX_STACK, helm: 1, sandals: 1 });
    expect(result.equipment).toMatchObject({ head: 'cap', foot: 'sandals' });
    expect(result.inventory).toEqual({ cap: MAX_STACK, helm: 1, boots: 1 });
    expect(result.skipped).toEqual([{ name: 'CAP', reason: 'bag_full' }]);
  });

  it('moves neither hand when only one of two one-handers fits in the bags', () => {
    const result = plan({ mainhand: 'axe', offhand: 'axe' }, { mainhand: 'sword', offhand: 'shield' }, { axe: 1, shield: MAX_STACK });
    expect(result.equipment).toMatchObject({ mainhand: 'sword', offhand: 'shield' });
    expect(result.inventory).toEqual({ axe: 1, shield: MAX_STACK });
    expect(result.skipped).toEqual([{ name: 'SHIELD', reason: 'bag_full' }]);
  });

  it('keeps on what the room needs', () => {
    const result = plan({ foot: 'sandals', mainhand: 'axe', offhand: 'axe' }, { foot: 'boots', mainhand: 'sword', offhand: 'shield' }, { sandals: 1, axe: 1 }, ['boots', 'shield']);
    expect(result.equipment).toMatchObject({ foot: 'boots', mainhand: 'sword', offhand: 'shield' });
    expect(result.skipped.map(s => s.reason)).toEqual(['locked', 'locked']);
  });

  it('keeps on an enhanced copy of what the room needs, but swaps it for another copy', () => {
    const kept = plan({ foot: 'sandals' }, { foot: 'boots~u1' }, { sandals: 1 }, ['boots']);
    expect(kept.equipment.foot).toBe('boots~u1');
    expect(kept.skipped).toEqual([{ name: 'BOOTS +1', reason: 'locked' }]);
    for (const [from, to] of [['boots~u1', 'boots'], ['boots', 'boots~u1']]) {
      const swapped = plan({ foot: to }, { foot: from }, { [to]: 1 }, ['boots']);
      expect(swapped).toEqual({ equipment: expect.objectContaining({ foot: to }), inventory: { [from]: 1 }, skipped: [] });
    }
  });

  it('wears the improved copy once the saved one was upgraded', () => {
    const result = plan({ mainhand: 'sword' }, { mainhand: 'mace', offhand: null }, { 'sword~u1': 1, 'sword~u2': 1 });
    expect(result.equipment.mainhand).toBe('sword~u2');
    expect(result.inventory).toEqual({ 'sword~u1': 1, mace: 1 });
    expect(plan({ mainhand: 'sword' }, { mainhand: 'sword~u1', offhand: null }, { 'sword~u2': 1 }).equipment.mainhand).toBe('sword~u1');
  });

  it('never loses, makes or overfills an item, whatever the loadout and the bags', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
    const bySlot = (slot: string) => Object.keys(ITEMS).filter(id => ITEMS[id].equipSlot === slot);
    const outfit = (): Worn => {
      const worn: Worn = { head: pick([null, ...bySlot('head')]), foot: pick([null, ...bySlot('foot')]), mainhand: null, offhand: null };
      if (random() < 0.4) worn.mainhand = worn.offhand = pick(bySlot('twohanded'));
      else Object.assign(worn, { mainhand: pick([null, ...bySlot('mainhand')]), offhand: pick([null, ...bySlot('offhand')]) });
      return worn;
    };
    for (let i = 0; i < 3000; i++) {
      const equipment = outfit();
      const inventory: Record<string, number> = {};
      for (const id of Object.keys(ITEMS)) {
        const count = pick([0, 1, 2, MAX_STACK - 1, MAX_STACK]);
        if (count > 0) inventory[id] = count;
      }
      const saved = Object.fromEntries(Object.entries(outfit()).filter((e): e is [string, string] => !!e[1]));
      const result = plan(saved, equipment, inventory, random() < 0.3 ? [pick(Object.keys(ITEMS))] : []);
      expect(copies(result.inventory, result.equipment)).toEqual(copies(inventory, equipment));
      expect(Object.values(result.inventory).every(n => n >= 1 && n <= MAX_STACK)).toBe(true);
      const { mainhand, offhand } = result.equipment;
      const twoHanded = [mainhand, offhand].some(id => id && ITEMS[id].equipSlot === 'twohanded');
      if (twoHanded) expect(mainhand).toBe(offhand);
    }
  });
});

function skill(id: string, type: 'active' | 'passive', extra: Partial<SkillDefinition> = {}): SkillDefinition {
  return { id, name: id.toUpperCase(), description: '', className: 'Knight', type, unlockLevel: 1, sortOrder: 0, ...extra };
}

const CONTENT: SkillContent = {
  skills: Object.fromEntries([
    skill('guard', 'passive'), skill('bash', 'active'), skill('slam', 'active'), skill('late', 'active', { unlockLevel: 50 }),
    skill('zap', 'active', { className: 'Mage', unlockLevel: null }),
  ].map(s => [s.id, s])),
  slotSchedules: { Knight: [{ type: 'passive', unlocksAtLevel: 1 }, { type: 'active', unlocksAtLevel: 1 }, { type: 'active', unlocksAtLevel: 5 }] },
};

function skills(saved: (string | null)[], equipped: (string | null)[], grantedSkillIds: string[] = [], actionOrder?: string[]) {
  const current: SkillLoadout = { unlockedSkills: ['guard', 'bash', 'slam'], equippedSkills: equipped, actionOrder: ['slam'] };
  return planLoadoutSkills({ saved: { equippedSkills: saved, actionOrder }, current, className: 'Knight', level: 10, grantedSkillIds, content: CONTENT });
}

describe('planLoadoutSkills', () => {
  it('sets every slot and the priority list', () => {
    const { skillLoadout, skipped } = skills([null, 'slam', 'bash'], ['guard', 'bash', 'slam'], [], ['bash', 'gone', 'slam']);
    expect(skillLoadout.equippedSkills).toEqual([null, 'slam', 'bash']);
    expect(skillLoadout.actionOrder).toEqual(['bash', 'slam']);
    expect(skipped).toEqual([]);
    expect(skills([null, 'slam', 'bash'], []).skillLoadout.actionOrder).toBeUndefined();
  });

  it('keeps the skill in a slot whose saved one is unavailable, never twice', () => {
    const { skillLoadout, skipped } = skills(['guard', 'late', 'bash'], ['guard', 'slam', null]);
    expect(skillLoadout.equippedSkills).toEqual(['guard', 'slam', 'bash']);
    expect(skipped).toEqual([{ name: 'LATE', reason: 'skill_unavailable' }]);
    expect(skills(['guard', 'late', 'bash'], ['guard', 'bash', null]).skillLoadout.equippedSkills).toEqual(['guard', null, 'bash']);
  });

  it('takes a granted skill only while the gear grants it', () => {
    expect(skills(['guard', 'zap', null], [null, null, null], ['zap']).skillLoadout.equippedSkills).toEqual(['guard', 'zap', null]);
    expect(skills(['guard', 'zap', null], [null, null, null]).skipped).toHaveLength(1);
  });

  it('leaves a slot that did not exist when it was saved', () => {
    expect(skills(['guard', 'bash'], [null, null, 'slam']).skillLoadout.equippedSkills).toEqual(['guard', 'bash', 'slam']);
  });
});

describe('loadout records', () => {
  it('knows whether it is in use', () => {
    const worn: Worn = { head: 'cap', mainhand: 'sword', offhand: null };
    const current: SkillLoadout = { unlockedSkills: [], equippedSkills: ['guard', null] };
    const loadout = snapshotLoadout('a', 'A', worn, current);
    expect(loadout.equipment).toEqual({ head: 'cap', mainhand: 'sword' });
    expect(isLoadoutInUse(loadout, worn, current)).toBe(true);
    expect(isLoadoutInUse(loadout, { ...worn, foot: 'boots' }, current)).toBe(false);
    expect(isLoadoutInUse(loadout, worn, { ...current, equippedSkills: ['guard', 'bash'] })).toBe(false);
    expect(isLoadoutInUse(loadout, worn, { ...current, actionOrder: ['bash'] })).toBe(false);
  });

  it('cleans names', () => {
    expect(cleanLoadoutName('  Boss\u0007  \u202Efights ')).toBe('Boss fights');
    expect(cleanLoadoutName('\u200B \u200B')).toBe('');
    expect(cleanLoadoutName(5)).toBe('');
  });

  it('rebuilds saved loadouts and drops what it cannot read', () => {
    const good = { id: 'a', name: 'A', equipment: { head: 'cap' }, equippedSkills: ['guard', null], actionOrder: ['bash'] };
    expect(sanitizeLoadouts([good])).toEqual([good]);
    expect(sanitizeLoadouts(undefined)).toEqual([]);
    expect(sanitizeLoadouts([null, 3, { id: 'x' }, { ...good, id: '' }, good, good])).toEqual([good]);
    expect(sanitizeLoadouts([{ id: 'b', name: 'x'.repeat(50), equipment: { head: 4, nose: 'ring' }, equippedSkills: 'no' }]))
      .toEqual([{ id: 'b', name: 'x'.repeat(MAX_LOADOUT_NAME_LENGTH), equipment: {}, equippedSkills: [] }]);
    expect(sanitizeLoadouts(Array.from({ length: 9 }, (_, i) => ({ ...good, id: `l${i}` })))).toHaveLength(MAX_LOADOUTS);
  });
});
