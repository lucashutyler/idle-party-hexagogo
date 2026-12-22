import { X509Certificate, createVerify } from 'crypto';
import type { KeyObject } from 'crypto';
import { SlidingWindowLimiter } from '../RateLimiter.js';

/** The parts of an Amazon SNS delivery that are signed, plus the signature itself. */
export interface SnsMessage {
  Type: 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
}

const SNS_TYPES: readonly unknown[] = ['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'];
const REQUIRED = ['MessageId', 'TopicArn', 'Message', 'Timestamp', 'SignatureVersion', 'Signature', 'SigningCertURL'] as const;
const OPTIONAL = ['Subject', 'Token', 'SubscribeURL'] as const;
const NOTIFICATION_FIELDS = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'] as const;
const CONFIRMATION_FIELDS = ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'] as const;
const SIGNING_ALGORITHMS: Readonly<Record<string, string>> = { 1: 'RSA-SHA1', 2: 'RSA-SHA256' };

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const CERTIFICATE_PATH = /^\/SimpleNotificationService-[0-9a-f]+\.pem$/;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_CERTIFICATES = 10;
const CERTIFICATE_FETCHES = { limit: 20, windowMs: 10 * 60_000 };

export function parseSnsMessage(body: unknown): SnsMessage | null {
  if (typeof body !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const message = raw as Record<string, unknown>;
  const complete = SNS_TYPES.includes(message.Type)
    && REQUIRED.every(field => typeof message[field] === 'string')
    && OPTIONAL.every(field => message[field] === undefined || message[field] === null || typeof message[field] === 'string');
  return complete ? raw as SnsMessage : null;
}

/** Only ever an HTTPS address on Amazon's own SNS hosts: the message names it, and the message isn't trusted yet. */
export function snsUrl(value: string | undefined, path?: RegExp): URL | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  const trusted = url.protocol === 'https:' && SNS_HOST.test(url.hostname) && !url.port && !url.username && !url.password;
  return trusted && (path?.test(url.pathname) ?? true) ? url : null;
}

export type FetchText = (url: URL) => Promise<string>;

export async function fetchSnsText(url: URL): Promise<string> {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url.hostname} answered ${res.status}`);
  return res.text();
}

/** Checks a message against the certificate Amazon signed it with. */
export class SnsVerifier {
  private readonly keys = new Map<string, KeyObject>();
  private readonly fetches = new SlidingWindowLimiter(CERTIFICATE_FETCHES.limit, CERTIFICATE_FETCHES.windowMs);

  constructor(private readonly fetchText: FetchText = fetchSnsText) {}

  /** Throws when the certificate can't be fetched, so the sender tries again later. */
  async isGenuine(message: SnsMessage): Promise<boolean> {
    const algorithm = SIGNING_ALGORITHMS[message.SignatureVersion];
    const url = snsUrl(message.SigningCertURL, CERTIFICATE_PATH);
    if (!algorithm || !url) return false;
    const key = await this.keyAt(url);
    return createVerify(algorithm).update(signedText(message)).verify(key, message.Signature, 'base64');
  }

  private async keyAt(url: URL): Promise<KeyObject> {
    const address = `${url.origin}${url.pathname}`;
    const known = this.keys.get(address);
    if (known) return known;
    if (!this.fetches.tryTake('certificate')) throw new Error('Too many signing certificates asked for');
    const { publicKey } = new X509Certificate(await this.fetchText(new URL(address)));
    if (this.keys.size >= MAX_CERTIFICATES) this.keys.clear();
    this.keys.set(address, publicKey);
    return publicKey;
  }
}

function signedText(message: SnsMessage): string {
  const fields = message.Type === 'Notification' ? NOTIFICATION_FIELDS : CONFIRMATION_FIELDS;
  return fields.flatMap(field => (message[field] ? [field, message[field]] : [])).map(line => `${line}\n`).join('');
}
