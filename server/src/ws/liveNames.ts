import type { UsernameKeyed } from '../game/UsernameKeyed.js';
import type { MessageIntake } from './MessageIntake.js';

/** The name `ws` acts under now, or the last one it had once it is no longer connected. */
export function liveNameOf<S>(ws: S, firstName: string, players: { getUsernameForWs(ws: S): string | undefined }): () => string {
  let lastName = firstName;
  return () => (lastName = players.getUsernameForWs(ws) ?? lastName);
}

/** What a staff view counts its messages under, apart from the viewer's own play. */
export function viewerKey(username: string): string {
  return `view by ${username}`;
}

export function viewerCounts(intake: MessageIntake): UsernameKeyed {
  return { rename: (from, to) => intake.rename(viewerKey(from), viewerKey(to)) };
}
