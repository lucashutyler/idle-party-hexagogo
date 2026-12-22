import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeEquipmentBonuses, getItemEffectText, resolveItemVariant } from '../src/index';
import type { ItemDefinition, SetDefinition } from '../src/index';
import { createPartyCombatState } from '../src/systems/CombatEngine';
import { describeElixirBonuses } from '../src/systems/ConsumableTypes';
import { computeActiveSetBonuses, getSetBonusText, mergeSetBonusesIntoEquip } from '../src/systems/SetTypes';
import { MAX_STATUS_RESIST_PERCENT, statusResistFactor, statusResistPercent } from '../src/systems/StatusResist';
import type { StatusResistBonuses } from '../src/systems/StatusResist';
import { makeMonster, makePlayer, ofKind, pinRandom, runTo } from './combatTestUtils';

afterEach(() => { vi.restoreAllMocks(); });

const helm: ItemDefinition = { id: 'helm', name: 'Helm', rarity: 'common', equipSlot: 'head', stunResistPercent: 10, dotResistPercent: 5 };
const gem: ItemDefinition = { id: 'gem', name: 'Gem', rarity: 'common', socketable: true, dotResistPercent: 3 };
const ITEMS: Record<string, ItemDefinition> = { helm, gem };
const noBonuses = computeEquipmentBonuses({}, {});

describe('status resistance sums', () => {
  it('adds every source and stops at the cap, well short of immunity', () => {
    expect(statusResistPercent('stunResistPercent', { stunResistPercent: 10 }, undefined, { stunResistPercent: 15 })).toBe(25);
    expect(statusResistPercent('stunResistPercent', { stunResistPercent: 90 }, { stunResistPercent: 90 })).toBe(MAX_STATUS_RESIST_PERCENT);
    expect(MAX_STATUS_RESIST_PERCENT).toBeLessThanOrEqual(50);
    expect(statusResistFactor('dotResistPercent', { dotResistPercent: -20 })).toBe(1);
    expect(statusResistFactor('dotResistPercent', { dotResistPercent: Number.NaN })).toBe(1);
  });

  it('counts worn gear and set gems, and never an upgrade', () => {
    const upgraded = resolveItemVariant('helm~u3~sgem', id => ITEMS[id])!;
    expect(upgraded.stunResistPercent).toBe(10);
    expect(upgraded.dotResistPercent).toBe(8);
    const bonuses = computeEquipmentBonuses({ head: 'helm' }, ITEMS);
    expect(bonuses.stunResistPercent).toBe(10);
    expect(noBonuses.stunResistPercent).toBeUndefined();
  });

  it('reads out on items, sets and elixirs', () => {
    expect(getItemEffectText(helm)).toContain('+10% Stun resistance');
    expect(getSetBonusText({ dotResistPercent: 5 })).toContain('+5% Poison and bleed resistance');
    expect(describeElixirBonuses({ stunResistPercent: 5 }).toString()).toContain('Stun resistance');
  });

  it('keeps a set share apart from the gear share so combat counts each once', () => {
    const set: SetDefinition = { id: 's', name: 'S', itemIds: ['helm'], breakpoints: [{ piecesRequired: 1, bonuses: { stunResistPercent: 7 } }] };
    const { bonuses } = computeActiveSetBonuses({ head: 'helm' }, { s: set }, 'Knight');
    expect(bonuses.stunResistPercent).toBe(7);
    expect(mergeSetBonusesIntoEquip(computeEquipmentBonuses({ head: 'helm' }, ITEMS), bonuses).stunResistPercent).toBe(10);
  });
});

function stunMs(gear?: StatusResistBonuses, set?: StatusResistBonuses): number {
  pinRandom();
  const stunner = makeMonster(0, { skills: [{ skillId: 'fear', value: 0, cooldown: 1 }] } as never);
  const state = createPartyCombatState([makePlayer('A', 2, {
    equipBonuses: gear ? { ...noBonuses, ...gear } : undefined,
    setBonuses: set as never,
  })], [stunner]);
  return ofKind(runTo(state, 20_000).events, 'stun')[0].durationMs!;
}

function poison(gear?: StatusResistBonuses, set?: StatusResistBonuses): number {
  const state = createPartyCombatState([makePlayer('A', 2, {
    equipBonuses: gear ? { ...noBonuses, ...gear } : undefined,
    setBonuses: set as never,
  })], [makeMonster(0)]);
  state.players[0].dots.push({ sourceUsername: 'm', name: 'rot', damagePerTick: 100, ticksRemaining: 1, damageType: 'holy' });
  return ofKind(runTo(state, 1500).events, 'damage').find(e => e.overTime)!.amount!;
}

describe('status resistance in combat', () => {
  it('ends stuns sooner, up to the cap', () => {
    const full = stunMs();
    expect(full).toBeGreaterThan(0);
    expect(stunMs({ stunResistPercent: 10 }, { stunResistPercent: 15 })).toBe(Math.round(full * 0.75));
    expect(stunMs({ stunResistPercent: 100 })).toBe(Math.round(full * 0.6));
    expect(stunMs({ dotResistPercent: 40 })).toBe(full);
  });

  it('softens damage over time, up to the cap', () => {
    const full = poison();
    expect(poison({ dotResistPercent: 10 }, { dotResistPercent: 15 })).toBe(Math.round(full * 0.75));
    expect(poison({ dotResistPercent: 100 })).toBe(Math.round(full * 0.6));
    expect(poison({ stunResistPercent: 40 })).toBe(full);
  });
});
