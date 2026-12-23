import { readFileSync } from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationPreferences } from '@idle-party-rpg/shared';
import type { Account } from '../src/auth/AccountStore.js';
import { BAD_LINKS_PER_IP, REQUESTS_PER_LINK, createEmailRoutes } from '../src/email/emailRoutes.js';
import { SnsVerifier, snsUrl } from '../src/email/snsMessages.js';
import type { SnsMessage } from '../src/email/snsMessages.js';
import { readUnsubscribe, signUnsubscribe, withoutEmail } from '../src/email/unsubscribe.js';
import type { UnsubscribeScope } from '../src/email/unsubscribe.js';

type Signed = Record<'permanentBounce' | 'olderSignature' | 'passingBounce' | 'complaint' | 'notSpam' | 'otherTopic' | 'subscription' | 'subscriptionElsewhere', SnsMessage>;
const { certificate, messages } = JSON.parse(readFileSync(new URL('./fixtures/snsMessages.json', import.meta.url), 'utf-8')) as { certificate: string; messages: Signed };
const TOPIC = messages.permanentBounce.TopicArn;

describe('public email routes', () => {
  const accounts: Partial<Account>[] = [{ email: 'bob@example.test', username: 'bob', mailId: 'mail-bob' }];
  let server: Server;
  let base: string;
  let topic: string | undefined;
  const turnOffEmail = vi.fn<(username: string, scope: UnsubscribeScope) => Promise<void>>();
  const setEmailProblem = vi.fn(async (_email: string, _kind: string) => true);
  const fetchText = vi.fn(async (_url: URL) => certificate);

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const mock of [turnOffEmail, setEmailProblem, fetchText]) mock.mockClear();
    turnOffEmail.mockResolvedValue(undefined);
    topic = TOPIC;
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api/email', createEmailRoutes({
      accountStore: { findByMailId: (id: string) => accounts.find(account => account.mailId === id) as Account ?? null, setEmailProblem },
      turnOffEmail,
      topicArn: () => topic,
      fetchText,
    }));
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/email`;
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    vi.restoreAllMocks();
  });

  const link = (token: string, method = 'GET', ip = '203.0.113.1') =>
    fetch(`${base}/unsubscribe?t=${token}`, { method, headers: { 'X-Forwarded-For': ip, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(method === 'POST' ? { body: 'List-Unsubscribe=One-Click' } : {}) });
  const party = signUnsubscribe({ mailId: 'mail-bob', scope: 'party' });

  it('only shows a page when the link is opened', async () => {
    const res = await link(party);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('Stop Party emails');
    expect(html).toContain(signUnsubscribe({ mailId: 'mail-bob', scope: 'all' }));
    expect(html).not.toContain('bob@');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(turnOffEmail).not.toHaveBeenCalled();
    expect((await fetch(`${base}/unsubscribe?t=${party}`, { method: 'HEAD' })).status).toBe(200);
    expect(turnOffEmail).not.toHaveBeenCalled();
  });

  it('turns email off on the button or a mail app\'s one click, without signing in', async () => {
    expect((await link(party, 'POST')).status).toBe(200);
    expect(turnOffEmail).toHaveBeenLastCalledWith('bob', 'party');
    await link(signUnsubscribe({ mailId: 'mail-bob', scope: 'all' }), 'POST');
    expect(turnOffEmail).toHaveBeenLastCalledWith('bob', 'all');
  });

  it('doesn\'t say it is done when it couldn\'t be saved', async () => {
    turnOffEmail.mockRejectedValue(new Error('disk full'));
    expect((await link(party, 'POST')).status).toBe(500);
  });

  it.each([
    ['nothing', ''],
    ['another scope', party.replace('.party.', '.all.')],
    ['another account', party.replace('mail-bob', 'mail-eve')],
    ['a signature of the wrong length', `${party}A`],
    ['a made-up scope', signUnsubscribe({ mailId: 'mail-bob', scope: 'everything' as UnsubscribeScope })],
    ['an account that is gone', signUnsubscribe({ mailId: 'mail-gone', scope: 'all' })],
    ['another secret', signUnsubscribe({ mailId: 'mail-bob', scope: 'party' }, ['guess'])],
  ])('refuses a link with %s', async (_what, token) => {
    expect((await link(token)).status).toBe(400);
    expect((await link(token, 'POST')).status).toBe(400);
    expect(turnOffEmail).not.toHaveBeenCalled();
  });

  it('limits made-up links by address without blocking a real one, and a real link by itself', async () => {
    for (let i = 0; i < BAD_LINKS_PER_IP; i++) await link('x');
    expect((await link('x')).status).toBe(429);
    expect((await link(party, 'POST')).status).toBe(200);
    for (let i = 1; i < REQUESTS_PER_LINK; i++) await link(party);
    expect((await link(party)).status).toBe(429);
  });

  it('keeps links working while the old secret is still accepted', () => {
    const old = signUnsubscribe({ mailId: 'm', scope: 'all' }, ['old']);
    expect(readUnsubscribe(old, ['new', 'old'])).toEqual({ mailId: 'm', scope: 'all' });
    expect(readUnsubscribe(old, ['new'])).toBeNull();
  });

  const report = (message: unknown, type = 'text/plain; charset=UTF-8') =>
    fetch(`${base}/ses-events`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(message) });

  it('does nothing until a topic is set', async () => {
    topic = undefined;
    expect((await report(messages.permanentBounce)).status).toBe(404);
    expect(fetchText).not.toHaveBeenCalled();
    expect(setEmailProblem).not.toHaveBeenCalled();
  });

  it.each<[keyof Signed, string]>([
    ['permanentBounce', 'bounce'], ['olderSignature', 'bounce'], ['complaint', 'complaint'],
  ])('notes the address from a %s', async (name, kind) => {
    expect((await report(messages[name])).status).toBe(204);
    expect(setEmailProblem.mock.calls).toEqual([['bob@example.test', kind]]);
  });

  it.each<keyof Signed>(['passingBounce', 'notSpam'])('accepts a %s and changes nothing', async name => {
    expect((await report(messages[name])).status).toBe(204);
    expect(setEmailProblem).not.toHaveBeenCalled();
  });

  it.each<[string, () => unknown]>([
    ['a changed message', () => ({ ...messages.permanentBounce, Message: messages.permanentBounce.Message.replace('Bob@', 'Eve@') })],
    ['a signature from elsewhere', () => ({ ...messages.permanentBounce, SigningCertURL: 'https://sns.us-east-1.amazonaws.com.evil.test/SimpleNotificationService-0123456789abcdef.pem' })],
    ['an unknown signature version', () => ({ ...messages.permanentBounce, SignatureVersion: '3' })],
    ['a genuine message for another topic', () => messages.otherTopic],
    ['no signature', () => ({ ...messages.permanentBounce, Signature: undefined })],
    ['a list', () => []],
  ])('refuses %s', async (_what, message) => {
    expect((await report(message())).status).toBe(403);
    expect(setEmailProblem).not.toHaveBeenCalled();
  });

  it('refuses a message the JSON parser took', async () => {
    expect((await report(messages.permanentBounce, 'application/json')).status).toBe(403);
  });

  it('confirms its subscription only at Amazon', async () => {
    expect((await report(messages.subscription)).status).toBe(204);
    expect(fetchText.mock.lastCall![0].href).toBe(messages.subscription.SubscribeURL);
    fetchText.mockClear();
    expect((await report(messages.subscriptionElsewhere)).status).toBe(403);
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('asks for the message again when the certificate can\'t be fetched', async () => {
    fetchText.mockRejectedValueOnce(new Error('offline'));
    expect((await report(messages.permanentBounce)).status).toBe(500);
  });

  it('fetches a certificate once', async () => {
    const verifier = new SnsVerifier(fetchText);
    expect(await verifier.isGenuine(messages.complaint)).toBe(true);
    expect(await verifier.isGenuine(messages.permanentBounce)).toBe(true);
    expect(fetchText).toHaveBeenCalledTimes(1);
  });
});

describe('snsUrl', () => {
  it.each([
    'http://sns.us-east-1.amazonaws.com/x', 'https://sns.us-east-1.amazonaws.com:8443/x', 'https://a@sns.us-east-1.amazonaws.com/x',
    'https://s3.amazonaws.com/x', 'https://sns.us-east-1.amazonaws.com.evil.test/x', 'file:///etc/passwd', '',
  ])('refuses %s', url => { expect(snsUrl(url)).toBeNull(); });

  it('takes Amazon\'s own', () => { expect(snsUrl('https://sns.eu-west-1.amazonaws.com/x')).not.toBeNull(); });
});

describe('withoutEmail', () => {
  const prefs: NotificationPreferences = {
    events: { party_invite_received: ['in_app', 'email'], dm_received: ['email', 'browser_push'], quest_ready: [] },
    channelDisabled: {},
    cadence: { email: 'daily' },
  };

  it('takes email off one category and leaves the rest', () => {
    expect(withoutEmail(prefs, 'party')).toEqual({ ...prefs, events: { ...prefs.events, party_invite_received: ['in_app'] } });
    expect(withoutEmail(prefs, 'quest')).toBe(prefs);
  });

  it('has a link of its own for the weekly summary', () => {
    expect(readUnsubscribe(signUnsubscribe({ mailId: 'mail-bob', scope: 'weekly' }))).toEqual({ mailId: 'mail-bob', scope: 'weekly' });
    const withWeekly = { ...prefs, events: { ...prefs.events, weekly_stats: ['in_app', 'email'] } } as NotificationPreferences;
    expect(withoutEmail(withWeekly, 'weekly')).toEqual({ ...prefs, events: { ...prefs.events, weekly_stats: ['in_app'] } });
    expect(withoutEmail(withWeekly, 'system')).toBe(withWeekly);
  });

  it('clears choices kept behind a channel that was already off, so opening the settings can\'t revive them', () => {
    const off = withoutEmail({ ...prefs, channelDisabled: { email: true } }, 'all');
    expect(Object.values(off.events).flat()).not.toContain('email');
  });

  it('takes email off everything, once', () => {
    const off = withoutEmail(prefs, 'all');
    expect(off).toEqual({ ...prefs, events: { party_invite_received: ['in_app'], dm_received: ['browser_push'], quest_ready: [] }, channelDisabled: { email: true } });
    expect(withoutEmail(off, 'all')).toBe(off);
  });
});
