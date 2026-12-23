import webpush from 'web-push';
import { randomUUID } from 'crypto';
import type { NotificationEntry, WebPushSubscription } from '@idle-party-rpg/shared';
import { DIGEST_EVENT_KEY } from '@idle-party-rpg/shared';
import type { NotificationChannelDriver, NotificationDeliveryContext } from './NotificationService.js';
import type { DigestText } from './OutsideText.js';

const MAX_DIGEST_LINES = 6;
const MAX_DIGEST_BODY = 600;

/** What `client/public/sw.js` shows, and the id and event key it hands to the game on a tap. */
interface PushMessage {
  title: string;
  body: string;
  id: string;
  eventKey: string;
  tag?: string;
}

let configured = false;
let warnedMissingConfig = false;

function ensureConfigured(): boolean {
  if (configured) return true;

  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT ?? 'mailto:support@idlepartyrpg.example';

  if (!publicKey || !privateKey) {
    if (!warnedMissingConfig) {
      console.warn('[BrowserPushNotificationDriver] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY not set — browser push disabled');
      warnedMissingConfig = true;
    }
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

/** Returns the public VAPID key clients need to call pushManager.subscribe(), or null if push isn't configured. */
export function getVapidPublicKey(): string | null {
  if (!ensureConfigured()) return null;
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

/** A newer push about the same player and event replaces the older one on the device. */
export function pushTag({ eventKey, payload }: NotificationEntry): string | undefined {
  return typeof payload?.fromUsername === 'string' ? `${eventKey}:${payload.fromUsername}` : undefined;
}

/** Sends via the Web Push protocol (VAPID). Prunes expired/invalid subscriptions on 404/410. */
export class BrowserPushNotificationDriver implements NotificationChannelDriver {
  readonly channel = 'browser_push' as const;

  constructor(
    private getSubscriptions: (username: string) => WebPushSubscription[],
    private removeSubscription: (username: string, endpoint: string) => void,
  ) {}

  isSetUp(): boolean {
    return ensureConfigured();
  }

  canReach(username: string): boolean {
    return this.getSubscriptions(username).length > 0 && ensureConfigured();
  }

  deliver({ username, entry, expiresAt }: NotificationDeliveryContext): Promise<void> {
    const { title, body, id, eventKey } = entry;
    return this.send(username, { title, body, id, eventKey, tag: pushTag(entry) }, expiresAt);
  }

  deliverDigest(username: string, { title, lines }: DigestText): Promise<void> {
    const body = lines.slice(0, MAX_DIGEST_LINES).join('\n').slice(0, MAX_DIGEST_BODY);
    return this.send(username, { title, body, id: randomUUID(), eventKey: DIGEST_EVENT_KEY, tag: DIGEST_EVENT_KEY });
  }

  private async send(username: string, message: PushMessage, expiresAt?: number): Promise<void> {
    if (!ensureConfigured()) return;

    const subscriptions = this.getSubscriptions(username);
    const payload = JSON.stringify(message);
    const options = expiresAt === undefined ? undefined : { TTL: Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)) };

    await Promise.all(subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(sub as unknown as webpush.PushSubscription, payload, options);
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          this.removeSubscription(username, sub.endpoint);
        } else {
          console.error(`[BrowserPushNotificationDriver] send failed for ${username}:`, err);
        }
      }
    }));
  }
}
