import { describe, expect, it } from 'vitest';
import type { ClientCombatSnapshot, SetLook } from '@idle-party-rpg/shared';
import { gatherLooks, withLooks } from '../src/game/CombatLooks.js';

const FROST: SetLook = { effect: 'frost', color: '#8fd8ff' };
const unit = (side: 'player' | 'monster', pos: number) => ({ side, pos, hp: 1, maxHp: 1, actionMs: 0, actionTotalMs: 1 });
const snapshot = (full: boolean): ClientCombatSnapshot =>
  ({ battleId: 1, elapsedMs: 0, full, finished: false, result: null, units: [unit('player', 4), unit('player', 5), unit('monster', 4)] });
const looks = gatherLooks([{ username: 'ann', gridPosition: 4 }, { username: 'bob', gridPosition: 5 }], name => (name === 'ann' ? { setLook: FROST, pose: 'bow' } : {}));

describe('looks in a combat snapshot', () => {
  it('reach the player in that seat alone', () => {
    const before = snapshot(true);
    expect(withLooks(before, looks).units.map(u => u.setLook)).toEqual([FROST, undefined, undefined]);
    expect(withLooks(before, looks).units.map(u => u.pose)).toEqual(['bow', undefined, undefined]);
    expect(before.units.some(u => 'setLook' in u || 'pose' in u)).toBe(false);
  });

  it('are left out of short snapshots, and without looks nothing is copied', () => {
    const short = snapshot(false);
    expect(withLooks(short, looks)).toBe(short);
    const full = snapshot(true);
    expect(withLooks(full, undefined)).toBe(full);
    expect(withLooks(full, new Map())).toBe(full);
  });

  it('never come from a hire, whatever it is called', () => {
    expect(gatherLooks([{ username: 'ann', gridPosition: 0, isHenchman: true }], () => ({ setLook: FROST, pose: 'bow' })).size).toBe(0);
  });
});
