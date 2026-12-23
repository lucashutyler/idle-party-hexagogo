import type { ClientCombatSnapshot, ClientCombatUnit, SetLook } from '@idle-party-rpg/shared';

/** What a player's card shows besides the fight. */
export type CombatLook = Pick<ClientCombatUnit, 'setLook'>;

/** By seat on the party's grid, for the length of one fight. */
export type CombatLooks = ReadonlyMap<number, CombatLook>;

interface Fighter {
  username: string;
  gridPosition: number;
  isHenchman?: boolean;
}

/** Hires are left out: one can carry a player's name. */
export function gatherLooks(fighters: readonly Fighter[], setLookOf: (username: string) => SetLook | null | undefined): CombatLooks {
  return new Map(fighters.flatMap(({ username, gridPosition, isHenchman }) => {
    const setLook = isHenchman ? null : setLookOf(username);
    return setLook ? [[gridPosition, { setLook }] as const] : [];
  }));
}

/** The snapshot as players get it. Looks join it here and nowhere earlier, so no fight, simulation or forecast can read one. */
export function withLooks(snapshot: ClientCombatSnapshot, looks: CombatLooks | undefined): ClientCombatSnapshot {
  if (!snapshot.full || !looks?.size) return snapshot;
  return { ...snapshot, units: snapshot.units.map(unit => (unit.side === 'player' ? { ...unit, ...looks.get(unit.pos) } : unit)) };
}
