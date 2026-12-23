import type { NotificationNavigationTarget } from './NotificationTypes.js';
import { getNotificationEventDefinition, resolveNotificationNavigation } from './NotificationTypes.js';

/** The event key of a push that sums up several notifications. */
export const DIGEST_EVENT_KEY = 'digest';

/** Query parameters on the address a tapped push opens. `client/public/sw.js` writes them. */
export const PUSH_ID_PARAM = 'notif';
export const PUSH_EVENT_PARAM = 'event';

/** What a tapped push names. Never a destination: the game works that out itself. */
export interface PushTarget {
  id: string;
  eventKey: string;
}

const PUSH_ID = /^[\w-]{1,64}$/;

/** A push target from an address or the service worker, or null when it names nothing the game knows. */
export function parsePushTarget(raw: unknown): PushTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, eventKey } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !PUSH_ID.test(id) || typeof eventKey !== 'string') return null;
  if (eventKey !== DIGEST_EVENT_KEY && !getNotificationEventDefinition(eventKey)) return null;
  return { id, eventKey };
}

/** Where a push leads when its notification is no longer, or never was, in the inbox. */
export function pushNavigationWithoutEntry({ id, eventKey }: PushTarget): NotificationNavigationTarget {
  if (eventKey === 'dm_received') return { kind: 'chat' };
  if (eventKey === 'trade_proposed' || eventKey === 'trade_countered') return { kind: 'party' };
  if (eventKey === 'boss_rising') return { kind: 'boss', noticeId: id };
  const def = getNotificationEventDefinition(eventKey);
  return def ? resolveNotificationNavigation({ category: def.category, eventKey }) : { kind: 'none' };
}
