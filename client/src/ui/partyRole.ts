import type { ServerStateMessage } from '@idle-party-rpg/shared';

/** The player is their party's owner or a leader, or has no party to ask. */
export function leadsParty(state: Pick<ServerStateMessage, 'social' | 'username'> | null): boolean {
  const me = state?.social?.party?.members.find(member => member.username === state.username);
  return !me || me.role === 'owner' || me.role === 'leader';
}
