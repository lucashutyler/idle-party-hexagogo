import { randomBytes } from 'crypto';
import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import type { Account, AccountStore, DiscordLink, DiscordProblem } from '../auth/AccountStore.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { sendPage } from '../infoPage.js';
import { catchRejections } from '../validation/checkBody.js';
import { DISCORD_ISSUER } from './DiscordApi.js';
import type { DiscordService, GreetResult } from './DiscordService.js';

const TEN_MINUTES_MS = 10 * 60_000;
const HOUR_MS = 60 * 60_000;
export const LINKS_PER_HOUR = 10;
export const TESTS_PER_HOUR = 5;
export const FAILED_CALLBACKS_PER_IP = 60;
export const LINK_TTL_MS = TEN_MINUTES_MS;
/** Discord can ask for pauses of a minute, which is longer than anyone waits for a page. */
export const GREET_WAIT_MS = 20_000;
const MAX_LINKING = 1000;
const MAX_LINKING_PER_ACCOUNT = 5;

/** What the settings window shows. A link outlives Discord being switched off, so that it can still be removed. `untested`: no message has got through yet. */
export interface DiscordStatus {
  configured: boolean;
  inviteUrl?: string;
  link: { name: string; problem?: DiscordProblem['kind'] | 'untested' } | null;
}

export interface DiscordRouteOptions {
  discord: () => DiscordService;
  accountStore: Pick<AccountStore, 'findByEmail' | 'linkDiscord' | 'clearDiscord'>;
  requireAuth: RequestHandler;
}

const ASK_AGAIN = 'Open the game and press Link Discord again under Settings → Notifications.';

const CHOOSE = 'Choose what to send, in the game under Settings → Notifications.';

const TEST_REFUSALS: Readonly<Record<Exclude<GreetResult, 'sent'>, string>> = {
  limited: 'A lot of messages went out lately. Try again later.',
  failed: 'Discord didn\'t take the message. Try again in a few minutes.',
  refused: 'Discord still won\'t deliver messages to you.',
  no_shared_server: 'Discord still won\'t deliver messages to you.',
};

/** Under /api/notifications/discord. See docs/architecture/notifications.md → Discord. */
export function createDiscordRoutes({ discord, accountStore, requireAuth }: DiscordRouteOptions): Router {
  const router = catchRejections(Router());
  const linking = new PendingLinks();
  const starts = new SlidingWindowLimiter(LINKS_PER_HOUR, HOUR_MS);
  const tests = new SlidingWindowLimiter(TESTS_PER_HOUR, HOUR_MS);
  const failures = new SlidingWindowLimiter(FAILED_CALLBACKS_PER_IP, TEN_MINUTES_MS);
  setInterval(() => {
    for (const limiter of [starts, tests, failures]) limiter.prune();
  }, TEN_MINUTES_MS).unref();

  const accountOf = (req: Request): Account | null => accountStore.findByEmail(req.session.email ?? '');
  const whenOn: RequestHandler = (_req, res, next) => {
    if (discord().isOn) next();
    else res.status(404).json({ error: 'Discord isn\'t set up on this server.' });
  };

  router.get('/', requireAuth, (req, res) => {
    const { isOn, inviteUrl } = discord();
    const link = accountOf(req)?.discord;
    const problem = isOn && link && (link.problem?.kind ?? (link.channelId ? undefined : 'untested'));
    const status: DiscordStatus = {
      configured: isOn,
      ...(isOn && inviteUrl ? { inviteUrl } : {}),
      link: link ? { name: link.name, ...(problem ? { problem } : {}) } : null,
    };
    res.set('Cache-Control', 'no-store').json(status);
  });

  router.post('/start', whenOn, requireAuth, (req, res) => {
    const account = accountOf(req);
    if (!account || account.deactivated) {
      res.status(403).json({ error: 'This account can\'t link Discord.' });
      return;
    }
    if (!starts.tryTake(account.email)) {
      res.status(429).json({ error: 'That was tried a lot. Try again in an hour.' });
      return;
    }
    res.set('Cache-Control', 'no-store').json({ url: discord().authorizeUrl(linking.start(account.email)) });
  });

  router.post('/test', whenOn, requireAuth, async (req, res) => {
    const account = accountOf(req);
    if (!account?.discord || account.deactivated) {
      res.status(409).json({ error: 'Link your Discord account first.' });
      return;
    }
    if (!tests.tryTake(account.email)) {
      res.status(429).json({ error: 'That was tried a few times. Try again in an hour.' });
      return;
    }
    const result = await greet(account);
    if (result === 'sent') res.json({ success: true });
    else res.status(409).json({ error: TEST_REFUSALS[result] });
  });

  router.post('/unlink', requireAuth, async (req, res) => {
    await accountStore.clearDiscord(req.session.email ?? '');
    res.json({ success: true });
  });

  router.get('/callback', async (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!discord().isOn) {
      sendPage(res, 404, 'Not set up', '<p>Discord isn\'t set up on this server.</p>');
      return;
    }
    if (!failures.allows(ip)) {
      sendPage(res, 429, 'Too many tries', '<p>Wait a few minutes, then link your Discord account again.</p>');
      return;
    }
    if (!await finishLinking(req, res)) failures.tryTake(ip);
  });

  /** Answers the request itself. False when nothing was linked. */
  async function finishLinking(req: Request, res: Response): Promise<boolean> {
    const { state, code, iss, error } = req.query;
    const startedBy = linking.take(state);
    const account = accountOf(req);
    if (!account || (startedBy !== null && startedBy !== account.email)) {
      sendPage(res, 401, 'You aren\'t signed in here', '<p>Discord opened a different browser from the one you play in. Open the game in this browser, sign in and link Discord again here.</p>');
      return false;
    }
    if (startedBy === null) {
      sendPage(res, 400, 'This took too long', `<p>The link to Discord works once, for 10 minutes. ${ASK_AGAIN}</p>`);
      return false;
    }
    if (account.deactivated) {
      sendPage(res, 403, 'Not linked', '<p>This account is suspended, so it can\'t link Discord.</p>');
      return false;
    }
    if (error === 'access_denied') {
      sendPage(res, 200, 'Not linked', '<p>You chose not to link Discord. Nothing has changed.</p>');
      return true;
    }
    const person = typeof code === 'string' && (iss === undefined || iss === DISCORD_ISSUER) ? await identify(code) : null;
    if (!person) {
      sendPage(res, 400, 'That didn\'t work', `<p>Discord didn't confirm who you are. ${ASK_AGAIN}</p>`);
      return false;
    }
    const linked = await accountStore.linkDiscord(account.email, person);
    if (linked === 'suspended') {
      sendPage(res, 403, 'Not linked', '<p>This account is suspended, so it can\'t link Discord.</p>');
      return false;
    }
    if (linked === 'taken') {
      sendPage(res, 409, 'Already linked', '<p>That Discord account is already linked to another account here. Unlink it there first.</p>');
      return false;
    }
    const result = await greet(account);
    if (result === 'sent') {
      sendPage(res, 200, 'Discord is linked', `<p>We sent you a message there. ${CHOOSE}</p>`);
    } else if (discord().canReach(account)) {
      sendPage(res, 200, 'Discord is linked', `<p>${CHOOSE}</p>`);
    } else if (result === 'limited') {
      sendPage(res, 200, 'Linked, but not tried yet', '<p>Your Discord account is linked, but too many messages went out lately to send you one. Wait an hour, then press Try again in the game under Settings → Notifications.</p>');
    } else {
      sendPage(res, 200, 'Linked, but not working yet', '<p>Your Discord account is linked, but we couldn\'t send you a message there. The game says what to do, under Settings → Notifications.</p>');
    }
    return true;
  }

  /** `failed` when it takes too long. The hello may still arrive, and then the link works after all. */
  async function greet(account: Account): Promise<GreetResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<GreetResult>(resolve => { timer = setTimeout(() => resolve('failed'), GREET_WAIT_MS); });
    const result = await Promise.race([discord().greet(account), tooLong]);
    clearTimeout(timer);
    return result;
  }

  async function identify(code: string): Promise<Pick<DiscordLink, 'id' | 'name'> | null> {
    try {
      return await discord().identify(code);
    } catch (err) {
      console.warn(`[Discord] A link could not be finished: ${err instanceof Error ? err.message : 'unknown error'}`);
      return null;
    }
  }

  return router;
}

/** Links under way, by the random `state` Discord hands back. In memory only: a restart means pressing the button again. */
class PendingLinks {
  private readonly byState = new Map<string, { email: string; expires: number }>();

  start(email: string): string {
    for (const [state, { expires }] of this.byState) if (expires <= Date.now()) this.byState.delete(state);
    const own = [...this.byState].filter(([, link]) => link.email === email).map(([state]) => state);
    for (const state of own.slice(0, Math.max(0, own.length - MAX_LINKING_PER_ACCOUNT + 1))) this.byState.delete(state);
    if (this.byState.size >= MAX_LINKING) this.byState.delete(this.byState.keys().next().value!);
    const state = randomBytes(32).toString('base64url');
    this.byState.set(state, { email, expires: Date.now() + LINK_TTL_MS });
    return state;
  }

  /** Whose link this is, once. */
  take(state: unknown): string | null {
    if (typeof state !== 'string') return null;
    const link = this.byState.get(state);
    this.byState.delete(state);
    return link && link.expires > Date.now() ? link.email : null;
  }
}
