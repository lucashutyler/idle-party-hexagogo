import type { ServerRole } from '@idle-party-rpg/shared';

/** Anything but exactly `staging` is a live server, so a typo can't relax one. */
export function serverRole(): ServerRole {
  return process.env.SERVER_ROLE?.trim() === 'staging' ? 'staging' : 'live';
}

export function isStaging(): boolean {
  return serverRole() === 'staging';
}
