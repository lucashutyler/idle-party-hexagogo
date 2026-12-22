import { PARTY_GRID, facingRow } from '../GridShape.js';
import type { GridShape } from '../GridShape.js';
import type { CombatRef } from '../CombatEvents.js';
import type { CombatMonster, PartyCombatant, PartyCombatState } from '../CombatEngine.js';
import { HEAL_NEEDED_THRESHOLD, LOW_HP_THRESHOLD } from '../CombatTiming.js';

export function getRow(pos: number, cols: number = PARTY_GRID.cols): number {
  return Math.floor(pos / cols);
}

export function getCol(pos: number, cols: number = PARTY_GRID.cols): number {
  return pos % cols;
}

export function playerRef(player: PartyCombatant): CombatRef {
  return { side: player.duel?.side ?? 'player', pos: player.gridPosition };
}

export function monsterRef(monster: CombatMonster): CombatRef {
  return { side: monster.duel?.side ?? 'monster', pos: monster.gridPosition };
}

export function isAlive(unit: { currentHp: number }): boolean {
  return unit.currentHp > 0;
}

export function hpFraction(unit: { currentHp: number; maxHp: number }): number {
  return unit.maxHp > 0 ? unit.currentHp / unit.maxHp : 0;
}

/**
 * Find the best target based on grid position.
 *
 * Targeting rules:
 * 1. Same row first
 * 2. Within a row, prefer the "front" target (closest to attacker)
 *    - Players attacking monsters: prefer low column (col 0 is closest)
 *    - Monsters attacking players: prefer high column (col 2 is closest)
 * 3. If no targets in same row, scan UP first (lower row index), then DOWN
 * On grids of different heights, "same row" is the row facing the attacker's.
 */
export function findTarget<T extends { currentHp: number; gridPosition: number }>(
  attackerPos: number,
  targets: T[],
  preferHighCol: boolean,
  attackerGrid: GridShape = PARTY_GRID,
  targetGrid: GridShape = PARTY_GRID,
): T | null {
  const alive = targets.filter(t => t.currentHp > 0);
  if (alive.length === 0) return null;

  const attackerRow = facingRow(getRow(attackerPos, attackerGrid.cols), attackerGrid.rows, targetGrid.rows);
  const { cols } = targetGrid;

  const sameRow = alive.filter(t => getRow(t.gridPosition, cols) === attackerRow);
  if (sameRow.length > 0) {
    return pickByCol(sameRow, preferHighCol, cols);
  }

  for (let row = attackerRow - 1; row >= 0; row--) {
    const rowTargets = alive.filter(t => getRow(t.gridPosition, cols) === row);
    if (rowTargets.length > 0) {
      return pickByCol(rowTargets, preferHighCol, cols);
    }
  }

  for (let row = attackerRow + 1; row < targetGrid.rows; row++) {
    const rowTargets = alive.filter(t => getRow(t.gridPosition, cols) === row);
    if (rowTargets.length > 0) {
      return pickByCol(rowTargets, preferHighCol, cols);
    }
  }

  return null;
}

function pickByCol<T extends { gridPosition: number }>(
  targets: T[],
  preferHighCol: boolean,
  cols: number,
): T {
  return targets.reduce((best, t) => {
    const bestCol = getCol(best.gridPosition, cols);
    const tCol = getCol(t.gridPosition, cols);
    if (preferHighCol ? tCol > bestCol : tCol < bestCol) return t;
    return best;
  });
}

/** Lowest absolute current HP among the living (first wins ties). */
export function findLowestHp<T extends { currentHp: number }>(targets: T[]): T | null {
  const alive = targets.filter(isAlive);
  if (alive.length === 0) return null;
  return alive.reduce((lowest, t) => t.currentHp < lowest.currentHp ? t : lowest);
}

/** Lowest HP fraction among the given units (first wins ties); callers pre-filter for life. */
export function findLowestFraction<T extends { currentHp: number; maxHp: number }>(units: T[]): T | null {
  if (units.length === 0) return null;
  return units.reduce((lowest, u) => hpFraction(u) < hpFraction(lowest) ? u : lowest);
}

function preferredOrAll<T extends { currentHp: number }>(all: T[], preferred?: T): T[] {
  if (preferred && isAlive(preferred)) return [preferred];
  return all.filter(isAlive);
}

// --- Enemy targets (player → monster) ---

export function aliveOrUndefined<T extends { currentHp: number }>(unit: T | undefined): T | undefined {
  return unit && isAlive(unit) ? unit : undefined;
}

export function firstCastingMonster(monsters: CombatMonster[]): CombatMonster | null {
  return monsters.find(m => isAlive(m) && m.cast !== null) ?? null;
}

export function gridEnemyTarget(player: PartyCombatant, { monsters, monsterGrid, duel }: PartyCombatState, preferred?: CombatMonster): CombatMonster | null {
  return aliveOrUndefined(preferred) ?? findTarget(player.gridPosition, monsters, !!duel, PARTY_GRID, monsterGrid);
}

export function stunSingleTarget(player: PartyCombatant, state: PartyCombatState, preferred?: CombatMonster): CombatMonster | null {
  return aliveOrUndefined(preferred) ?? firstCastingMonster(state.monsters) ?? gridEnemyTarget(player, state);
}

export function lowestHpEnemyTarget(monsters: CombatMonster[], preferred?: CombatMonster): CombatMonster | null {
  return aliveOrUndefined(preferred) ?? findLowestHp(monsters);
}

export function findLiveMonsterAt(state: PartyCombatState, pos: number): CombatMonster | undefined {
  return state.monsters.find(m => m.gridPosition === pos && isAlive(m));
}

export function findLivePlayerAt(state: PartyCombatState, pos: number): PartyCombatant | undefined {
  return state.players.find(p => p.gridPosition === pos && isAlive(p));
}

// --- Ally targets (shared by the "needed" check and the executor) ---

export function needsHeal(player: PartyCombatant): boolean {
  return player.currentHp < player.maxHp && hpFraction(player) < HEAL_NEEDED_THRESHOLD;
}

export function healTarget(allies: PartyCombatant[], preferred?: PartyCombatant): PartyCombatant | null {
  return findLowestFraction(preferredOrAll(allies, preferred).filter(needsHeal));
}

export function isAfflicted(player: PartyCombatant): boolean {
  return player.stunRemainingMs > 0 || player.dots.length > 0 || player.debuffs.length > 0;
}

/** Stunned allies first, then lowest HP fraction. */
export function cureTarget(allies: PartyCombatant[], preferred?: PartyCombatant): PartyCombatant | null {
  const afflicted = preferredOrAll(allies, preferred).filter(isAfflicted);
  const stunned = afflicted.filter(p => p.stunRemainingMs > 0);
  return findLowestFraction(stunned.length > 0 ? stunned : afflicted);
}

export function shieldTarget(allies: PartyCombatant[], preferred?: PartyCombatant): PartyCombatant | null {
  const pool = preferredOrAll(allies, preferred);
  return findLowestFraction(pool.filter(p => p.className !== 'Knight' && p.damageShield <= 0));
}

export function lowHpAlly(allies: PartyCombatant[]): PartyCombatant | null {
  return findLowestFraction(allies.filter(p => isAlive(p) && hpFraction(p) < LOW_HP_THRESHOLD));
}

// --- Monster-side targets (monster → player / monster) ---

export function assassinateTarget(players: PartyCombatant[], preferred?: PartyCombatant): PartyCombatant | null {
  return aliveOrUndefined(preferred) ?? findLowestHp(players);
}

export function monsterGridTarget(monster: CombatMonster, { players, monsterGrid }: PartyCombatState, preferred?: PartyCombatant): PartyCombatant | null {
  return aliveOrUndefined(preferred) ?? findTarget(monster.gridPosition, players, true, monsterGrid);
}

/** Wounded, living, non-passive monsters (the caster included); lowest absolute HP first. */
export function monsterHealTarget(monsters: CombatMonster[]): CombatMonster | null {
  return findLowestHp(monsters.filter(m => !m.passive && isAlive(m) && m.currentHp < m.maxHp));
}
