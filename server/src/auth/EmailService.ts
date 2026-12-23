import { randomUUID } from 'crypto';
import { SESClient, SendEmailCommand, SendRawEmailCommand } from '@aws-sdk/client-ses';
import type { NotificationCategory } from '@idle-party-rpg/shared';
import { NOTIFICATION_CATEGORY_META } from '@idle-party-rpg/shared';
import { buildMimeEmail } from '../email/mime.js';
import { unsubscribeUrl } from '../email/unsubscribe.js';
import { isStaging } from '../serverRole.js';

const isProd = process.env.NODE_ENV === 'production';

type MailKind = 'sign-in' | 'notification';

/** One client each: a client's connections and retries are shared, and notifications must never use up those of sign-in codes. */
const sesClients = new Map<MailKind, SESClient>();

function getSesClient(kind: MailKind): SESClient {
  let sesClient = sesClients.get(kind);
  if (!sesClient) {
    sesClient = new SESClient({
      // Trying again after a timeout could send a second copy.
      ...(kind === 'notification' ? { maxAttempts: 1 } : {}),
      region: process.env.AWS_REGION ?? 'us-east-1',
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
      },
    });
    sesClients.set(kind, sesClient);
  }
  return sesClient;
}

/** Whether email can actually be delivered right now. Dev mode always "sends" (console log), so this only bites in production. */
export function isEmailConfigured(): boolean {
  if (!isProd) return true;
  return Boolean(process.env.SES_FROM_EMAIL && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

const DEFAULT_NOTIFICATION_EMAILS_PER_DAY = 1000;

/** Notification emails to all players together in 24 hours. Sign-in emails don't count and aren't limited by it. */
export function notificationEmailsPerDay(): number {
  const raw = process.env.NOTIFICATION_EMAILS_PER_DAY?.trim();
  const limit = Number(raw);
  return raw && Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_NOTIFICATION_EMAILS_PER_DAY;
}

export function notificationEmailsOn(): boolean {
  return !isStaging() && isEmailConfigured() && notificationEmailsPerDay() > 0;
}

function logInstead(label: string, to: string, text: string): void {
  console.log(`[EmailService] DEV MODE — ${label} for ${to}:`);
  console.log(`  ${text}`);
}

function senderAddress(): string {
  const fromEmail = process.env.SES_FROM_EMAIL;
  if (!fromEmail) {
    throw new Error('SES_FROM_EMAIL not configured');
  }
  return fromEmail;
}

async function sendSesEmail(kind: MailKind, to: string, { subject, html, text }: BuiltEmail, configurationSet?: string): Promise<void> {
  const fromEmail = senderAddress();
  await getSesClient(kind).send(new SendEmailCommand({
    Source: fromEmail,
    Destination: { ToAddresses: [to] },
    ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
    Message: {
      Subject: { Data: subject },
      Body: {
        Html: { Data: html },
        Text: { Data: text },
      },
    },
  }));
}

export interface BuiltEmail {
  subject: string;
  html: string;
  text: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);
}

function appUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:3000';
}

export function buildMagicLinkEmail(token: string, code: string, baseUrl: string): BuiltEmail {
  const approveUrl = `${baseUrl}/approve?token=${encodeURIComponent(token)}`;
  const safeCode = escapeHtml(code);

  return {
    subject: `${code} is your Idle Party RPG sign-in code`,
    html: `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
        <h2>Sign in to Idle Party RPG</h2>
        <p>Type this code on the screen where you asked to sign in:</p>
        <p style="margin: 16px 0; font-family: monospace; font-size: 36px; font-weight: bold; letter-spacing: 8px;">${safeCode}</p>
        <p>Reading this on the browser where you asked? Use the button instead. Both expire in 15 minutes.</p>
        <a href="${escapeHtml(approveUrl)}" style="display: inline-block; padding: 12px 24px; background: #d4a017; color: #1a0a2e; text-decoration: none; border-radius: 4px; font-weight: bold;">
          Sign in on this browser
        </a>
        <p style="margin-top: 24px; font-size: 12px; color: #888;">
          Nobody can sign in with this email unless they also have the code, so never share it.
          If you didn't ask to sign in, you can safely ignore this email.
        </p>
      </div>
    `,
    text: [
      'Sign in to Idle Party RPG',
      '',
      `Your sign-in code: ${code}`,
      '',
      'Type it on the screen where you asked to sign in. Reading this on the browser where you asked? Open this link instead:',
      approveUrl,
      '',
      'Both expire in 15 minutes. Nobody can sign in with this email unless they also have the code, so never share it. If you didn\'t ask to sign in, you can safely ignore this email.',
    ].join('\n'),
  };
}

export async function sendMagicLinkEmail(email: string, token: string, code: string): Promise<void> {
  const built = buildMagicLinkEmail(token, code, appUrl());
  if (isProd) await sendSesEmail('sign-in', email, built);
  else logInstead('magic link', email, built.text);
  console.log(`[EmailService] Magic link sent to ${email}`);
}

export interface NotificationMail {
  title: string;
  lines: readonly string[];
  /** Names the account in the unsubscribe links. */
  mailId: string;
  /** Absent on a summary, which can hold several. */
  category?: NotificationCategory;
}

/** What each category's email calls its news, and what its button says. */
const CATEGORY_COPY: Readonly<Partial<Record<NotificationCategory, { news: string; button: string }>>> = {
  party: { news: 'your party', button: 'See your party' },
  guild: { news: 'your guild', button: 'See your guild' },
  guild_combat: { news: 'guild fights', button: 'See your guild' },
  dm: { news: 'chat', button: 'Read it in the game' },
  friend: { news: 'friends', button: 'See your friends' },
  trade: { news: 'trades and crafting requests', button: 'Answer in the game' },
  world_event: { news: 'the world', button: 'Go and see' },
  quest: { news: 'your quests', button: 'See your quests' },
  weekly: { news: 'your week', button: 'Open Idle Party RPG' },
  system: { news: 'the game', button: 'Open Idle Party RPG' },
};
const SUMMARY_COPY = { news: 'the game', button: 'Open Idle Party RPG' };

/** Title and lines are escaped in the HTML part only; the subject and text part stay plain. */
export function buildNotificationEmail({ title, lines, mailId, category }: NotificationMail, baseUrl: string): BuiltEmail {
  const { news, button } = (category && CATEGORY_COPY[category]) ?? SUMMARY_COPY;
  const reason = `You get this because you turned on emails about ${news}. Change it in Settings → Notifications.`;
  const label = NOTIFICATION_CATEGORY_META.find(meta => meta.category === category)?.label;
  const links: { text: string; url: string }[] = [
    ...(category && label ? [{ text: `Stop ${label} emails`, url: unsubscribeUrl(baseUrl, { mailId, scope: category }) }] : []),
    { text: 'Stop all notification emails', url: unsubscribeUrl(baseUrl, { mailId, scope: 'all' }) },
  ];

  return {
    subject: `Idle Party RPG — ${title}`,
    html: `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
        <h2>${escapeHtml(title)}</h2>
        ${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('\n        ')}
        <a href="${escapeHtml(baseUrl)}" style="display: inline-block; margin-top: 16px; padding: 12px 24px; background: #d4a017; color: #1a0a2e; text-decoration: none; border-radius: 4px; font-weight: bold;">
          ${button}
        </a>
        <p style="margin-top: 24px; font-size: 12px; color: #666;">
          ${reason}<br>
          ${links.map(link => `<a href="${escapeHtml(link.url)}" style="color: #666;">${link.text}</a>`).join(' &middot; ')}
        </p>
      </div>
    `,
    text: [title, '', ...lines, '', baseUrl, '', '--', reason, ...links.map(link => `${link.text}: ${link.url}`)].join('\n'),
  };
}

const NOTIFICATION_GAP_MS = 200;
let nextNotificationAt = 0;

/** Spaces notification emails out, so a burst leaves most of the provider's sending rate to sign-in codes. */
async function waitForNotificationTurn(): Promise<void> {
  const now = Date.now();
  const turn = Math.max(now, nextNotificationAt);
  nextNotificationAt = turn + NOTIFICATION_GAP_MS;
  if (turn > now) await new Promise(resolve => setTimeout(resolve, turn - now));
}

let rawSendingRefused = false;

/** Sends with one-click unsubscribe headers when the AWS user may, and without them when it may not. */
async function sendWithUnsubscribe(to: string, built: BuiltEmail, unsubscribe: string): Promise<void> {
  const configurationSet = process.env.SES_NOTIFICATION_CONFIG_SET?.trim() || undefined;
  if (!rawSendingRefused) {
    const headers = { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
    const from = senderAddress();
    const message = buildMimeEmail({ from, to, ...built, headers }, `ipr-${randomUUID()}`);
    try {
      await getSesClient('notification').send(new SendRawEmailCommand({
        Source: from,
        Destinations: [to],
        RawMessage: { Data: Buffer.from(message, 'utf-8') },
        ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
      }));
      return;
    } catch (err) {
      if (!/^AccessDenied/.test((err as Error).name)) throw err;
      rawSendingRefused = true;
      console.warn('[EmailService] The AWS user may not call ses:SendRawEmail, so notification emails go out without a one-click unsubscribe header. See docs/hosting.md → Notification emails.');
    }
  }
  await sendSesEmail('notification', to, built, configurationSet);
}

/** Used by the notification framework's email channel driver. */
export async function sendNotificationEmail(email: string, mail: NotificationMail): Promise<void> {
  const built = buildNotificationEmail(mail, appUrl());
  if (!isProd) {
    logInstead('notification email', email, built.text);
    return;
  }
  await waitForNotificationTurn();
  await sendWithUnsubscribe(email, built, unsubscribeUrl(appUrl(), { mailId: mail.mailId, scope: 'all' }));
}
