import express, { Router } from 'express';
import type { Response } from 'express';
import { NOTIFICATION_CATEGORY_META } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { catchRejections } from '../validation/checkBody.js';
import { readDeliveryProblems } from './deliveryProblems.js';
import { SnsVerifier, fetchSnsText, parseSnsMessage, snsUrl } from './snsMessages.js';
import type { FetchText } from './snsMessages.js';
import { readUnsubscribe, signUnsubscribe } from './unsubscribe.js';
import type { UnsubscribeScope } from './unsubscribe.js';

const TEN_MINUTES_MS = 10 * 60_000;
export const BAD_LINKS_PER_IP = 60;
export const REQUESTS_PER_LINK = 30;
export const EVENTS_PER_IP = 600;

export interface EmailRouteOptions {
  accountStore: Pick<AccountStore, 'findByMailId' | 'setEmailProblem'>;
  /** Turns email off for the player, on disk too, before it resolves. */
  turnOffEmail: (username: string, scope: UnsubscribeScope) => Promise<void>;
  /** The SNS topic SES reports to. Without one the webhook answers 404. */
  topicArn: () => string | undefined;
  fetchText?: FetchText;
}

/** Public, under /api/email: unsubscribe links and the bounce webhook. See docs/architecture/notifications.md → Email. */
export function createEmailRoutes({ accountStore, turnOffEmail, topicArn, fetchText = fetchSnsText }: EmailRouteOptions): Router {
  const router = catchRejections(Router());
  const badLinks = new SlidingWindowLimiter(BAD_LINKS_PER_IP, TEN_MINUTES_MS);
  const linkUses = new SlidingWindowLimiter(REQUESTS_PER_LINK, TEN_MINUTES_MS);
  const events = new SlidingWindowLimiter(EVENTS_PER_IP, TEN_MINUTES_MS);
  const verifier = new SnsVerifier(fetchText);
  setInterval(() => {
    for (const limiter of [badLinks, linkUses, events]) limiter.prune();
  }, TEN_MINUTES_MS).unref();

  /** The account and scope a signed link names. Answers the request itself, and returns null, when there is none. */
  function openLink(token: unknown, ip: string, res: Response) {
    const request = readUnsubscribe(token);
    const account = request && accountStore.findByMailId(request.mailId);
    // A real link has its own limit, so nobody can use up the sender's address with made-up ones.
    const [limiter, key] = account ? [linkUses, account.email] as const : [badLinks, ip] as const;
    if (!limiter.tryTake(key)) {
      sendPage(res, 429, 'Too many tries', '<p>Wait a few minutes, then open the link again.</p>');
      return null;
    }
    if (!request || !account) {
      sendPage(res, 400, 'This link doesn\'t work', '<p>It may have been cut short. Open it from the email again, or turn emails off in the game under Settings → Notifications.</p>');
      return null;
    }
    return { request, account };
  }

  // Changes nothing: mail scanners open every link.
  router.get('/unsubscribe', (req, res) => {
    const link = openLink(req.query.t, req.ip ?? 'unknown', res);
    if (!link) return;
    const { mailId, scope } = link.request;
    const buttons = [
      ...(scope === 'all' ? [] : [turnOffForm(req.query.t as string, `Stop ${categoryLabel(scope)} emails`)]),
      turnOffForm(signUnsubscribe({ mailId, scope: 'all' }), 'Stop all notification emails'),
    ];
    sendPage(res, 200, 'Stop these emails?', `<p>You can turn them on again in the game under Settings → Notifications. Sign-in codes still reach you.</p>${buttons.join('')}`);
  });

  // The page's button and the one-click button in mail apps (RFC 8058).
  router.post('/unsubscribe', async (req, res) => {
    const link = openLink(req.query.t, req.ip ?? 'unknown', res);
    if (!link) return;
    const { request: { scope }, account } = link;
    if (account.username) await turnOffEmail(account.username, scope);
    const what = scope === 'all' ? 'notification emails' : `${categoryLabel(scope)} emails`;
    sendPage(res, 200, 'Done', `<p>You won't get any more ${what}. One that was already on its way may still arrive.</p>`);
  });

  router.post('/ses-events', (req, res, next) => {
    if (!topicArn()) {
      res.status(404).end();
      return;
    }
    if (!events.tryTake(req.ip ?? 'unknown')) {
      res.status(429).end();
      return;
    }
    next();
  }, express.text({ type: () => true, limit: '256kb' }), async (req, res) => {
    const message = parseSnsMessage(req.body);
    if (!message || message.TopicArn !== topicArn() || !await verifier.isGenuine(message)) {
      res.status(403).end();
      return;
    }
    if (message.Type === 'SubscriptionConfirmation') {
      const url = snsUrl(message.SubscribeURL);
      if (!url) {
        res.status(403).end();
        return;
      }
      await fetchText(url);
      console.log(`[Email] Listening for bounces and complaints on ${message.TopicArn}`);
    } else if (message.Type === 'Notification') {
      for (const { email, problem } of readDeliveryProblems(message.Message)) {
        if (await accountStore.setEmailProblem(email, problem)) console.log(`[Email] Notification emails to an account stopped: ${problem}`);
      }
    }
    res.status(204).end();
  });

  return router;
}

function categoryLabel(scope: UnsubscribeScope): string {
  return NOTIFICATION_CATEGORY_META.find(({ category }) => category === scope)?.label ?? 'notification';
}

function turnOffForm(token: string, label: string): string {
  return `<form method="post" action="?t=${encodeURIComponent(token)}"><button>${label}</button></form>`;
}

function sendPage(res: Response, status: number, title: string, body: string): void {
  res.status(status).set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
  }).type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title} — Idle Party RPG</title>
  <link rel="stylesheet" href="/legal.css" />
</head>
<body>
  <nav><a href="/">‹ Go to the game</a></nav>
  <main>
    <h1>${title}</h1>
    ${body}
  </main>
</body>
</html>`);
}
