import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { IncomingHttpHeaders } from 'http';

/** Clocks of linked worlds may differ by this much. */
export const SIGNATURE_WINDOW_MS = 60_000;

const VERSION = 'v1';
const HEADERS = {
  sender: 'x-world-from',
  target: 'x-world-to',
  time: 'x-world-time',
  bodyHash: 'x-world-body',
  signature: 'x-world-signature',
} as const;
const WORLD_ID = /^[a-z0-9]{1,8}$/;
const TIME = /^\d{1,15}$/;
const HEX_256 = /^[0-9a-f]{64}$/;

export function isWorldId(value: unknown): value is string {
  return typeof value === 'string' && WORLD_ID.test(value);
}

/** What both sides of a call agree on. `path` is `req.originalUrl`: with its query, as it was sent. */
export interface LinkCall {
  method: string;
  path: string;
}

export interface SignedCall {
  sender: string;
  signature: string;
  /** Compare it with the body through {@link isBodyOf} once that is read. */
  bodyHash: string;
}

export function signCall(call: LinkCall, body: string | Buffer, { sender, target, secret, now = Date.now() }: { sender: string; target: string; secret: string; now?: number }): Record<string, string> {
  const time = String(now);
  const bodyHash = hashOf(body);
  return {
    [HEADERS.sender]: sender,
    [HEADERS.target]: target,
    [HEADERS.time]: time,
    [HEADERS.bodyHash]: bodyHash,
    [HEADERS.signature]: callSignature(call, { sender, target, time, bodyHash, secret }),
  };
}

/** Who sent a call, from its headers alone, or null when the signature is not that world's. */
export function checkCall(call: LinkCall, headers: IncomingHttpHeaders, { self, secretOf, now = Date.now() }: { self: string; secretOf: (worldId: string) => string | undefined; now?: number }): SignedCall | null {
  const [sender, target, time, bodyHash, signature] = [HEADERS.sender, HEADERS.target, HEADERS.time, HEADERS.bodyHash, HEADERS.signature].map(name => headers[name]);
  if (!isWorldId(sender) || target !== self || !matches(time, TIME) || !matches(bodyHash, HEX_256) || !matches(signature, HEX_256)) return null;
  if (Math.abs(now - Number(time)) > SIGNATURE_WINDOW_MS) return null;
  const secret = secretOf(sender);
  if (!secret || !isSame(signature, callSignature(call, { sender, target, time, bodyHash, secret }))) return null;
  return { sender, signature, bodyHash };
}

export function isBodyOf(call: SignedCall, body: string | Buffer): boolean {
  return isSame(call.bodyHash, hashOf(body));
}

/** `callSignature` ties the reply to the one call it answers. */
export function signReply(callSignature: string, status: number, body: string | Buffer, secret: string): Record<string, string> {
  return { [HEADERS.signature]: replySignature(callSignature, status, hashOf(body), secret) };
}

/** False for anything a proxy or another server answered: that is no answer at all. */
export function isReplyTo(callHeaders: Readonly<Record<string, string>>, status: number, body: string | Buffer, signature: string | null, secret: string): boolean {
  return matches(signature, HEX_256) && isSame(signature, replySignature(callHeaders[HEADERS.signature], status, hashOf(body), secret));
}

export const REPLY_SIGNATURE_HEADER = HEADERS.signature;

function callSignature({ method, path }: LinkCall, { sender, target, time, bodyHash, secret }: { sender: string; target: string; time: string; bodyHash: string; secret: string }): string {
  return hmac(secret, [VERSION, 'call', method.toUpperCase(), path, sender, target, time, bodyHash]);
}

function replySignature(signature: string, status: number, bodyHash: string, secret: string): string {
  return hmac(secret, [VERSION, 'reply', signature, String(status), bodyHash]);
}

function hmac(secret: string, parts: readonly string[]): string {
  return createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
}

function hashOf(body: string | Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isSame(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}
