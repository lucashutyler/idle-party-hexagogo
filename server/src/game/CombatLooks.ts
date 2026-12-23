import type { ClientCombatSnapshot, ClientCombatUnit } from '@idle-party-rpg/shared';

/** What a player's card shows besides the fight. */
export type CombatLook = Pick<ClientCombatUnit, 'setLook' | 'pose'>;

/** By seat on the party's grid, for the length of one fight. */
export type CombatLooks = ReadonlyMap<number, CombatLook>;

interface Fighter {
  username: string;
  gridPosition: number;
  isHenchman?: boolean;
}

/** Hires are left out: one can carry a player's name. */
export function gatherLooks(fighters: readonly Fighter[], lookOf: (username: string) => CombatLook | undefined): CombatLooks {
  return new Map(fighters.flatMap(({ username, gridPosition, isHenchman }) => {
    const look = isHenchman ? undefined : lookOf(username);
    return look && Object.keys(look).length > 0 ? [[gridPosition, look] as const] : [];
  }));
}

/** The snapshot as players get it. Looks join it here and nowhere earlier, so no fight, simulation or forecast can read one. */
export function withLooks(snapshot: ClientCombatSnapshot, looks: CombatLooks | undefined): ClientCombatSnapshot {
  if (!snapshot.full || !looks?.size) return snapshot;
  return { ...snapshot, units: snapshot.units.map(unit => (unit.side === 'player' ? { ...unit, ...looks.get(unit.pos) } : unit)) };
}
