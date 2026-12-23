import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

// `isProd` inside EmailService.ts is captured once at module load, so each case needs a fresh
// module instance (vi.resetModules) after stubbing NODE_ENV, not just a re-assigned env var.
describe('isEmailConfigured', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is always true in dev — email delivery falls back to console logging', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.resetModules();
    const { isEmailConfigured } = await import('../src/auth/EmailService.js');
    expect(isEmailConfigured()).toBe(true);
  });

  it('is false in production when SES env vars are missing', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SES_FROM_EMAIL', '');
    vi.stubEnv('AWS_ACCESS_KEY_ID', '');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', '');
    vi.resetModules();
    const { isEmailConfigured } = await import('../src/auth/EmailService.js');
    expect(isEmailConfigured()).toBe(false);
  });

  it('is true in production once all three SES env vars are set', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SES_FROM_EMAIL', 'noreply@example.com');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'key');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret');
    vi.resetModules();
    const { isEmailConfigured } = await import('../src/auth/EmailService.js');
    expect(isEmailConfigured()).toBe(true);
  });
});

describe('buildNotificationEmail', () => {
  const APP_URL = 'https://game.example.test';

  it('escapes markup and quotes in the HTML part', async () => {
    const { buildNotificationEmail } = await import('../src/auth/EmailService.js');
    const email = buildNotificationEmail({
      title: 'Message from "eve"',
      lines: ['Hi <a href="https://bad.example.test">click</a> it\'s & more'],
      mailId: 'mail-1',
    }, APP_URL);

    expect(email.html).not.toContain('<a href="https://bad.example.test">');
    expect(email.html).toContain('&lt;a href=&quot;https://bad.example.test&quot;&gt;click&lt;/a&gt;');
    expect(email.html).toContain('it&#39;s &amp; more');
    expect(email.html).toContain('<h2>Message from &quot;eve&quot;</h2>');
    expect(email.html).toContain(`href="${APP_URL}"`);
  });

  it('leaves the subject and text part plain', async () => {
    const { buildNotificationEmail } = await import('../src/auth/EmailService.js');
    const body = 'Hi <a href="x">click</a> it\'s & more';
    const email = buildNotificationEmail({ title: 'Message from "eve"', lines: [body, 'Second'], mailId: 'mail-1' }, APP_URL);

    expect(email.subject).toBe('Idle Party RPG — Message from "eve"');
    expect(email.text).toContain(`Message from "eve"\n\n${body}\nSecond\n\n${APP_URL}\n`);
  });

  it('says why it came and links to stopping its category or everything, naming nobody in the links', async () => {
    const { buildNotificationEmail } = await import('../src/auth/EmailService.js');
    const { readUnsubscribe } = await import('../src/email/unsubscribe.js');
    const email = buildNotificationEmail({ title: 'Party invite', lines: ['x'], mailId: 'mail-1', category: 'party' }, APP_URL);
    const tokens = [...email.text.matchAll(/https:\/\/game\.example\.test\/api\/email\/unsubscribe\?t=(\S+)/g)].map(match => match[1]);
    expect(tokens.map(token => readUnsubscribe(token))).toEqual([{ mailId: 'mail-1', scope: 'party' }, { mailId: 'mail-1', scope: 'all' }]);
    for (const token of tokens) expect(email.html).toContain(token);
    expect(email.text).toContain('emails about your party');
  });
});

describe('the weekly summary email', () => {
  it('says what it is and links to stopping only it', async () => {
    const { buildNotificationEmail } = await import('../src/auth/EmailService.js');
    const email = buildNotificationEmail({ title: 'Your week', lines: ['14 to 20 December: you gained 5 XP.'], mailId: 'mail-1', category: 'weekly' }, 'https://game.example.test');
    expect(email.subject).toBe('Idle Party RPG — Your week');
    expect(email.text).toContain('emails about your week');
    expect(email.html).toContain('>Stop Weekly summary emails</a>');
    expect(email.html).toContain('>Stop all notification emails</a>');
  });
});

describe('buildMagicLinkEmail', () => {
  it('shows the code in the subject and body and links to the approve page', async () => {
    const { buildMagicLinkEmail } = await import('../src/auth/EmailService.js');
    const email = buildMagicLinkEmail('abc123', '042917', 'https://game.example.test');

    expect(email.subject).toContain('042917');
    expect(email.html).toContain('042917');
    expect(email.html).toContain('href="https://game.example.test/approve?token=abc123"');
    expect(email.html).toContain('Sign in on this browser');
    expect(email.html).toContain('Nobody can sign in with this email unless they also have the code');
    expect(email.text).toContain('042917');
    expect(email.text).toContain('https://game.example.test/approve?token=abc123');
  });
});

describe('sending through SES', () => {
  const MAIL = { title: 'Party invite', lines: ['bob invited you'], mailId: 'mail-1', category: 'party' as const };
  let sent: { client: number; name: string; input: Record<string, unknown> }[];
  let clients: { maxAttempts?: number }[];
  let refuseRaw: string | null;

  const load = async () => {
    vi.resetModules();
    return import('../src/auth/EmailService.js');
  };

  beforeEach(() => {
    sent = [];
    clients = [];
    refuseRaw = null;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SES_FROM_EMAIL', 'noreply@example.test');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'key');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret');
    vi.stubEnv('APP_URL', 'https://game.example.test');
    vi.doMock('@aws-sdk/client-ses', () => {
      class Command { constructor(readonly input: Record<string, unknown>) {} }
      class SendEmailCommand extends Command {}
      class SendRawEmailCommand extends Command {}
      class SESClient {
        private readonly index: number;
        constructor(config: { maxAttempts?: number }) { this.index = clients.push(config) - 1; }
        async send(command: Command) {
          const name = command instanceof SendRawEmailCommand ? 'raw' : 'plain';
          if (name === 'raw' && refuseRaw) throw Object.assign(new Error('no'), { name: refuseRaw });
          sent.push({ client: this.index, name, input: command.input });
        }
      }
      return { SESClient, SendEmailCommand, SendRawEmailCommand };
    });
  });

  afterEach(() => {
    vi.doUnmock('@aws-sdk/client-ses');
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('adds the one-click unsubscribe headers and the configuration set to notifications only', async () => {
    vi.stubEnv('SES_NOTIFICATION_CONFIG_SET', 'news');
    const { sendNotificationEmail, sendMagicLinkEmail } = await load();
    await sendNotificationEmail('bob@example.test', MAIL);
    await sendMagicLinkEmail('bob@example.test', 'token', '123456');

    const [news, code] = sent;
    const raw = String(news.input.RawMessage && Buffer.from((news.input.RawMessage as { Data: Buffer }).Data));
    expect(raw).toMatch(/\r\nList-Unsubscribe: <https:\/\/game\.example\.test\/api\/email\/unsubscribe\?t=mail-1\.all\.[\w-]{43}>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n/);
    expect(news.input.ConfigurationSetName).toBe('news');
    expect(code.name).toBe('plain');
    expect(code.input).not.toHaveProperty('ConfigurationSetName');
    expect(code.client).not.toBe(news.client);
    expect(clients[news.client].maxAttempts).toBe(1);
    expect(clients[code.client].maxAttempts).toBeUndefined();
  });

  it('sends without the headers when the AWS user may not send raw email, and stops asking', async () => {
    refuseRaw = 'AccessDenied';
    const { sendNotificationEmail } = await load();
    await sendNotificationEmail('bob@example.test', MAIL);
    refuseRaw = null;
    await sendNotificationEmail('bob@example.test', MAIL);
    expect(sent.map(mail => mail.name)).toEqual(['plain', 'plain']);
  });

  it('never sends a second copy after any other failure', async () => {
    refuseRaw = 'TimeoutError';
    const { sendNotificationEmail } = await load();
    await expect(sendNotificationEmail('bob@example.test', MAIL)).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it('spaces notifications out and never keeps a sign-in code waiting behind them', async () => {
    const { sendNotificationEmail, sendMagicLinkEmail } = await load();
    vi.useFakeTimers();
    const all = Promise.all(Array.from({ length: 4 }, () => sendNotificationEmail('bob@example.test', MAIL)));
    await sendMagicLinkEmail('bob@example.test', 'token', '123456');
    expect(sent.filter(mail => mail.name === 'plain')).toHaveLength(1);
    expect(sent.filter(mail => mail.name === 'raw').length).toBeLessThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(1000);
    await all;
    expect(sent).toHaveLength(5);
  });

  it.each([['', true], ['50', true], ['0', false], ['lots', true]])('daily limit "%s": notifications on is %s', async (limit, on) => {
    vi.stubEnv('NOTIFICATION_EMAILS_PER_DAY', limit);
    const { notificationEmailsOn, isEmailConfigured } = await load();
    expect(notificationEmailsOn()).toBe(on);
    expect(isEmailConfigured()).toBe(true);
  });
});

describe('buildMimeEmail', () => {
  it('keeps line breaks out of headers and long subjects within the line limit', async () => {
    const { buildMimeEmail } = await import('../src/email/mime.js');
    const subject = `Idle Party RPG — ${'é'.repeat(80)}\r\nBcc: evil@example.test`;
    const raw = buildMimeEmail({ from: 'a@example.test', to: 'b@example.test\r\nBcc: evil@example.test', subject, html: '<p>é</p>', text: 'é', headers: { 'X-A': 'b\nX-C: d' } }, 'edge');
    const [head, ...parts] = raw.split('\r\n\r\n');
    expect(head).not.toMatch(/^(Bcc|X-C):/m);
    const words = [...head.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    expect(words.map(([, word]) => Buffer.from(word, 'base64').toString()).join('')).toBe(subject.replace('\r\n', ' '));
    expect(words.every(([word]) => word.length <= 75)).toBe(true);
    expect(parts[1]).toContain(Buffer.from('é').toString('base64'));
    expect(raw.endsWith('--edge--\r\n')).toBe(true);
  });
});
