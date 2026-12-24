import { describe, expect, it } from 'vitest';
import { REPLY_SIGNATURE_HEADER, SIGNATURE_WINDOW_MS, checkCall, isBodyOf, isReplyTo, isWorldId, signCall, signReply } from '../src/worlds/linkSigning.js';

const NOW = 1_800_000_000_000;
const SECRET = 'a-secret-for-tests';
const CALL = { method: 'PUT', path: '/api/link/visits/1?full=1' };
const BODY = '{"gold":5}';
const secretOf = (id: string) => (id === 'east' ? SECRET : undefined);

const sign = (over: { sender?: string; target?: string; secret?: string; now?: number } = {}) => signCall(CALL, BODY, { sender: 'east', target: 'west', secret: SECRET, now: NOW, ...over });
const check = (headers: Record<string, string>, call = CALL, now = NOW) => checkCall(call, headers, { self: 'west', secretOf, now });

describe('signed calls between worlds', () => {
  it('accepts a call and its body', () => {
    const call = check(sign());
    expect(call?.sender).toBe('east');
    expect(isBodyOf(call!, Buffer.from(BODY))).toBe(true);
    expect(isBodyOf(call!, '{"gold":6}')).toBe(false);
  });

  it('refuses another method, path, query or target', () => {
    expect(check(sign(), { ...CALL, method: 'DELETE' })).toBeNull();
    expect(check(sign(), { ...CALL, path: '/api/link/visits/2?full=1' })).toBeNull();
    expect(check(sign(), { ...CALL, path: '/api/link/visits/1' })).toBeNull();
    expect(check(sign({ target: 'north' }))).toBeNull();
  });

  it('refuses a wrong secret and a world it has no link with', () => {
    expect(check(sign({ secret: 'other' }))).toBeNull();
    expect(check(sign({ sender: 'north' }))).toBeNull();
  });

  it('refuses any header changed, missing or malformed', () => {
    const headers = sign();
    for (const name of Object.keys(headers)) {
      const { [name]: value, ...rest } = headers;
      expect(check(rest), name).toBeNull();
      expect(check({ ...headers, [name]: `${value}0` }), name).toBeNull();
      expect(check({ ...headers, [name]: '' }), name).toBeNull();
    }
  });

  it('allows a minute of difference between the clocks, either way', () => {
    for (const side of [-1, 1]) {
      expect(check(sign(), CALL, NOW + side * SIGNATURE_WINDOW_MS)).not.toBeNull();
      expect(check(sign(), CALL, NOW + side * (SIGNATURE_WINDOW_MS + 1))).toBeNull();
    }
  });

  it('ties a reply to its call, status and body', () => {
    const headers = sign();
    const { signature } = check(headers)!;
    const reply = signReply(signature, 200, 'ok', SECRET)[REPLY_SIGNATURE_HEADER];
    expect(isReplyTo(headers, 200, 'ok', reply, SECRET)).toBe(true);
    expect(isReplyTo(headers, 409, 'ok', reply, SECRET)).toBe(false);
    expect(isReplyTo(headers, 200, 'no', reply, SECRET)).toBe(false);
    expect(isReplyTo(sign({ now: NOW + 1 }), 200, 'ok', reply, SECRET)).toBe(false);
    expect(isReplyTo(headers, 200, 'ok', reply, 'other')).toBe(false);
    expect(isReplyTo(headers, 502, 'Bad gateway', null, SECRET)).toBe(false);
  });

  it('knows a world id', () => {
    expect(['east', 'w2', 'abcdefgh'].every(isWorldId)).toBe(true);
    expect(['', 'East', 'a.b', 'abcdefghi', 'a b', 5, undefined].some(isWorldId)).toBe(false);
  });
});
