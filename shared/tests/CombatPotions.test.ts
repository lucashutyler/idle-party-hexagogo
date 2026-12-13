import { afterEach, describe, it, expect, vi } from 'vitest';
import { createPartyCombatState, cloneCombatState } from '../src/systems/CombatEngine';
import type { CombatPotion } from '../src/systems/ConsumableTypes';
import { POTION_COOLDOWN_SECONDS } from '../src/systems/ConsumableTypes';
import { makeMonster, makePlayer, ofKind, pinRandom, player, runTo } from './combatTestUtils';

afterEach(() => vi.restoreAllMocks());

const healPotion = (uses = 2): CombatPotion => ({ itemId: 'red', name: 'Red Potion', effect: { kind: 'heal', amount: 30 }, uses });
const revivePotion: CombatPotion = { itemId: 'phoenix', name: 'Phoenix Draught', effect: { kind: 'revive', hpPercent: 50 }, uses: 2 };

function withPotions(username: string, potions: CombatPotion[], hp = 100) {
  return { ...makePlayer(username, 4, { hp, className: 'Knight' }), potions };
}

describe('combat potions', () => {
  it('drinks a heal potion once below the threshold and heals that player only', () => {
    pinRandom();
    const state = createPartyCombatState([withPotions('Ann', [healPotion()])], [makeMonster(4, { damage: 0 })]);
    player(state, 'Ann').currentHp = 50;
    let r = runTo(state, 500);
    expect(ofKind(r.events, 'heal')).toEqual([]);
    player(state, 'Ann').currentHp = 30;
    r = runTo(state, 1000);
    const heals = ofKind(r.events, 'heal');
    expect(heals).toHaveLength(1);
    expect(heals[0].amount).toBe(30);
    expect(player(state, 'Ann').currentHp).toBe(60);
    expect(player(state, 'Ann').potionsUsed).toEqual({ red: 1 });
    expect(r.log).toContain('Ann drinks a Red Potion and recovers 30 HP.');
  });

  it('waits out the shared cooldown and stops at two potions per fight', () => {
    pinRandom();
    const state = createPartyCombatState([withPotions('Ann', [healPotion(5)])], [makeMonster(4, { damage: 0 })]);
    const ann = player(state, 'Ann');
    ann.currentHp = 10;
    runTo(state, 200);
    expect(ann.potionsUsed.red).toBe(1);
    ann.currentHp = 10;
    runTo(state, 20_000);
    expect(ann.potionsUsed.red).toBe(1);
    runTo(state, POTION_COOLDOWN_SECONDS * 1000 + 1000);
    expect(ann.potionsUsed.red).toBe(2);
    ann.currentHp = 10;
    runTo(state, POTION_COOLDOWN_SECONDS * 3000);
    expect(ann.potionsUsed.red).toBe(2);
  });

  it('cures poisons and debuffs, not a stun', () => {
    pinRandom();
    const cure: CombatPotion = { itemId: 'anti', name: 'Antidote', effect: { kind: 'cure' }, uses: 1 };
    const state = createPartyCombatState([withPotions('Ann', [cure])], [makeMonster(4, { damage: 0 })]);
    const ann = player(state, 'Ann');
    ann.debuffs = [{ type: 'weaken', value: 1, remainingMs: 60_000 }];
    const r = runTo(state, 200);
    expect(ann.debuffs).toEqual([]);
    expect(ofKind(r.events, 'cleanse')).toHaveLength(1);
  });

  it('revives its drinker once per party per fight', () => {
    pinRandom();
    const state = createPartyCombatState(
      [withPotions('Ann', [revivePotion], 10), { ...withPotions('Bo', [revivePotion], 10), gridPosition: 3 }],
      [makeMonster(4, { damage: 500, attackInterval: 1 })],
    );
    const r = runTo(state, 30_000);
    const revives = ofKind(r.events, 'revive');
    expect(revives).toHaveLength(1);
    expect(state.partyReviveUsed).toBe(true);
    expect(state.result).toBe('defeat');
  });

  it('keeps potion use separate between a forecast clone and the live fight', () => {
    const state = createPartyCombatState([withPotions('Ann', [healPotion()])], [makeMonster(4, { damage: 0 })]);
    const clone = cloneCombatState(state);
    player(clone, 'Ann').currentHp = 10;
    runTo(clone, 200);
    expect(player(clone, 'Ann').potionsUsed.red).toBe(1);
    expect(player(state, 'Ann').potionsUsed).toEqual({});
  });
});
