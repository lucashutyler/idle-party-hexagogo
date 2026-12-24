import { readCapped } from '../game/LinkedServer.js';
import type { LinkTransport } from './WorldLinks.js';
import { REPLY_SIGNATURE_HEADER, isReplyTo, signCall } from './linkSigning.js';

export const LINK_PATH = '/api/link';
const TIMEOUT_MS = 10_000;
/** Answers are small: a character only ever travels in a request. */
const MAX_ANSWER_BYTES = 512 * 1024;

/** Calls to linked worlds over HTTP. */
export function httpTransport(selfId: string, { timeoutMs = TIMEOUT_MS }: { timeoutMs?: number } = {}): LinkTransport {
  return async (link, { method, path, body }) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const fullPath = LINK_PATH + path;
    const headers = signCall({ method, path: fullPath }, text, { sender: selfId, target: link.id, secret: link.secret });
    const res = await fetch(link.url + fullPath, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { ...headers, ...(text ? { 'Content-Type': 'application/json' } : {}) },
      ...(text ? { body: text } : {}),
    });
    const answer = await readCapped(res, MAX_ANSWER_BYTES, link.name);
    if (!isReplyTo(headers, res.status, answer, res.headers.get(REPLY_SIGNATURE_HEADER), link.secret)) return null;
    return JSON.parse(answer.toString('utf-8')) as unknown;
  };
}
