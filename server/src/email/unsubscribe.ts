import { createHmac, timingSafeEqual } from 'crypto';
import { NOTIFICATION_CATEGORY_META, getNotificationEventDefinition } from '@idle-party-rpg/shared';
import type { NotificationCategory, NotificationPreferences } from '@idle-party-rpg/shared';
import { sessionSecrets } from '../auth/sessionSecrets.js';

/** What a link turns off: one category's emails, or every notification email. */
export type UnsubscribeScope = NotificationCategory | 'all';

export interface UnsubscribeRequest {
  mailId: string;
  scope: UnsubscribeScope;
}

export const UNSUBSCRIBE_PATH = '/api/email/unsubscribe';
const TOKEN = /^([\w-]{1,64})\.([a-z_]{1,32})\.([\w-]{43})$/;

/** Signed with the session secrets, so replacing the secret keeps sent links working as long as cookies do. */
export function signUnsubscribe({ mailId, scope }: UnsubscribeRequest, secrets: readonly string[] = linkSecrets()): string {
  return `${mailId}.${scope}.${signature(secrets[0], mailId, scope)}`;
}

/** What a token asks for, or null when it wasn't signed here. */
export function readUnsubscribe(token: unknown, secrets: readonly string[] = linkSecrets()): UnsubscribeRequest | null {
  const match = typeof token === 'string' ? TOKEN.exec(token) : null;
  if (!match) return null;
  const [, mailId, scope, given] = match;
  if (!isScope(scope)) return null;
  const signed = secrets.some(secret => timingSafeEqual(Buffer.from(given), Buffer.from(signature(secret, mailId, scope))));
  return signed ? { mailId, scope } : null;
}

export function unsubscribeUrl(baseUrl: string, request: UnsubscribeRequest): string {
  return `${baseUrl.replace(/\/+$/, '')}${UNSUBSCRIBE_PATH}?t=${signUnsubscribe(request)}`;
}

/** Marks these signatures as unsubscribe links, so nothing else signed with the same secret can pass for one. */
function signature(secret: string, mailId: string, scope: string): string {
  return createHmac('sha256', secret).update(`email-unsubscribe:v1:${mailId}:${scope}`).digest('base64url');
}

function linkSecrets(): string[] {
  return [sessionSecrets(process.env)].flat();
}

function isScope(value: string): value is UnsubscribeScope {
  return value === 'all' || NOTIFICATION_CATEGORY_META.some(({ category }) => category === value);
}

/** Preferences with email off for `scope`, or the same object when it was off already. */
export function withoutEmail(prefs: NotificationPreferences, scope: UnsubscribeScope): NotificationPreferences {
  if (scope === 'all' && prefs.channelDisabled.email) return prefs;
  let changed = scope === 'all';
  const events = Object.fromEntries(Object.entries(prefs.events).map(([eventKey, channels]) => {
    const inScope = scope === 'all' || getNotificationEventDefinition(eventKey)?.category === scope;
    if (!inScope || !channels.includes('email')) return [eventKey, channels];
    changed = true;
    return [eventKey, channels.filter(channel => channel !== 'email')];
  }));
  if (!changed) return prefs;
  return { ...prefs, events, channelDisabled: scope === 'all' ? { ...prefs.channelDisabled, email: true } : prefs.channelDisabled };
}
