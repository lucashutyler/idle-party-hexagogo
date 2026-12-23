export type ServerRole = 'live' | 'staging';

/** Answer of `GET /api/server-info`, which needs no sign-in. */
export interface ServerInfo {
  role: ServerRole;
  /** What the operator calls this server; empty when unset. */
  name: string;
  gameVersion: string;
  /** New players need an invite. Left out on an invite-only server, where they always do. */
  worldFull?: true;
}
