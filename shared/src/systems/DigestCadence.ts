import type { NotificationChannel } from './NotificationTypes.js';

/** `instant` sends each notification by itself. The others gather them into one summary. */
export type DigestCadence = 'instant' | 'hourly' | 'daily';

export const DIGEST_CADENCES: readonly DigestCadence[] = ['instant', 'hourly', 'daily'];

/** How long after the first waiting notification a summary goes out. */
export const DIGEST_PERIOD_MS: Readonly<Record<DigestCadence, number>> = {
  instant: 0,
  hourly: 60 * 60_000,
  daily: 24 * 60 * 60_000,
};

export type DigestCadences = Partial<Record<Exclude<NotificationChannel, 'in_app'>, DigestCadence>>;

/** Cadences from a message or a save, or undefined when none is usable. */
export function parseDigestCadences(raw: unknown): DigestCadences | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { browser_push, email, discord } = raw as Record<string, unknown>;
  const cadences: DigestCadences = {};
  if (isDigestCadence(browser_push)) cadences.browser_push = browser_push;
  if (isDigestCadence(email)) cadences.email = email;
  if (isDigestCadence(discord)) cadences.discord = discord;
  return Object.keys(cadences).length > 0 ? cadences : undefined;
}

function isDigestCadence(value: unknown): value is DigestCadence {
  return (DIGEST_CADENCES as readonly unknown[]).includes(value);
}
