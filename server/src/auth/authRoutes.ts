import { Router } from 'express';
import type { Request, Response } from 'express';
import type { FriendInviteLookup } from '@idle-party-rpg/shared';
import type { Account, AccountStore } from './AccountStore.js';
import type { ProvedLogin, TokenStore } from './TokenStore.js';
import type { InviteListStore } from './InviteListStore.js';
import type { WorldPlaces } from './WorldPlaces.js';
import type { FriendInvites } from '../game/social/FriendInvites.js';
import { sendMagicLinkEmail } from './EmailService.js';
import { grantedAdminRole } from './AdminRoles.js';
import { isStaging } from '../serverRole.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { catchRejections, checkBody, unexpectedErrors } from '../validation/checkBody.js';
import { AUTH_BODIES } from '../validation/bodySchemas.js';

const isProd = process.env.NODE_ENV === 'production';
/** Localhost and test servers: an email address signs in at once and nothing is mailed. Asked per request: `.env` is read after this module loads. */
const signsInWithoutEmail = () => !isProd || isStaging();
const isInviteOnly = process.env.INVITE_ONLY === 'true';

const MINUTE_MS = 60 * 1000;
const SIGN_IN_EMAIL_LIMITS = {
  perEmailAndIp: { limit: 3, windowMs: 10 * MINUTE_MS },
  perEmail: { limit: 8, windowMs: 60 * MINUTE_MS },
  perIp: { limit: 100, windowMs: 10 * MINUTE_MS },
  perInviteCode: { limit: 10, windowMs: 60 * MINUTE_MS },
};
const INVITE_LOOKUP_LIMIT_PER_IP = { limit: 30, windowMs: 10 * MINUTE_MS };
const LOGIN_CODE_LIMIT_PER_IP = { limit: 100, windowMs: 10 * MINUTE_MS };

export const TOO_MANY_SIGN_IN_EMAILS = 'Too many sign-in emails. Use the last one we sent, or try again in a few minutes.';
export const WRONG_LOGIN_CODE = 'That code doesn\'t match the newest sign-in email.';
export const INVITE_LINK_GONE = 'That invite link has been used or has run out. Ask your friend for a new one.';
export const WORLD_FULL = 'This world is full, so new players need an invite link from a friend who plays here. Your email address was right, and you can try again later.';
const TOO_MANY_INVITE_LOOKUPS = 'Too many tries from here. Wait a few minutes, then open the link again.';
const MALFORMED_LOGIN_CODE = 'Enter the 6-digit code from the email.';
export const TOO_MANY_SIGN_INS = 'Too many sign-ins from here. Wait a few minutes, then try again.';
const TOO_MANY_CODE_TRIES = 'Too many tries from here. Wait a few minutes, then try again.';

interface AuthRouteOptions {
  accountStore: AccountStore;
  tokenStore: TokenStore;
  inviteListStore: InviteListStore;
  friendInvites: FriendInvites;
  worldPlaces: Pick<WorldPlaces, 'admits'>;
  /** Players between worlds. */
  whereabouts?: {
    visiting(username: string): { homeName: string; homeUrl: string } | undefined;
    away(username: string): string | undefined;
  };
}

function limiterFor({ limit, windowMs }: { limit: number; windowMs: number }): SlidingWindowLimiter {
  return new SlidingWindowLimiter(limit, windowMs);
}

function requestIp(req: Request): string {
  return req.ip ?? 'unknown';
}

export function createAuthRoutes({ accountStore, tokenStore, inviteListStore, friendInvites, worldPlaces, whereabouts }: AuthRouteOptions): Router {
  const router = catchRejections(Router());

  const emailIpLimiter = limiterFor(SIGN_IN_EMAIL_LIMITS.perEmailAndIp);
  const emailLimiter = limiterFor(SIGN_IN_EMAIL_LIMITS.perEmail);
  const ipLimiter = limiterFor(SIGN_IN_EMAIL_LIMITS.perIp);
  const codeIpLimiter = limiterFor(LOGIN_CODE_LIMIT_PER_IP);
  const inviteCodeLimiter = limiterFor(SIGN_IN_EMAIL_LIMITS.perInviteCode);
  const inviteLookupLimiter = limiterFor(INVITE_LOOKUP_LIMIT_PER_IP);
  for (const limiter of [emailIpLimiter, emailLimiter, ipLimiter, codeIpLimiter, inviteCodeLimiter, inviteLookupLimiter]) {
    tokenStore.pruneWithCleanup(limiter);
  }

  /** Counts one sign-in email against every limit, or none when any limit is reached. */
  function takeSignInEmail(email: string, ip: string, inviteCode: string | undefined): boolean {
    const checks: [SlidingWindowLimiter, string, string][] = [
      [emailIpLimiter, `${email}|${ip}`, 'email+ip'],
      [emailLimiter, email, 'email'],
      [ipLimiter, ip, 'ip'],
    ];
    if (inviteCode) checks.push([inviteCodeLimiter, inviteCode, 'invite link']);
    const blocked = checks.find(([limiter, key]) => !limiter.allows(key));
    if (blocked) {
      console.warn(`[Auth] Sign-in email refused (${blocked[2]} limit) for ${email} from ${ip}`);
      return false;
    }
    for (const [limiter, key] of checks) limiter.tryTake(key);
    return true;
  }

  /** Whether the invite-only gate lets this email in without an invite link. */
  function passesGate(email: string): boolean {
    return !isInviteOnly || grantedAdminRole(email, accountStore) !== null || inviteListStore.has(email);
  }

  /** Uses up the invite link, now that the address is proved. False when the link was all that let them in and it has gone. */
  async function redeemInvite({ email, inviteCode }: ProvedLogin, username: string | null): Promise<boolean> {
    if (!inviteCode) return true;
    const joinList = isInviteOnly ? () => inviteListStore.add(email) : undefined;
    return await friendInvites.redeem(inviteCode, { email, username }, joinList) || passesGate(email);
  }

  async function startSession(req: Request, res: Response, login: ProvedLogin, account: Account | null, flow: 'poll' | 'verify'): Promise<void> {
    const { email } = login;
    const refuse = (refusal: { error: string; worldFull?: true }): void => {
      if (flow === 'verify') res.status(403).json(refusal);
      else res.json({ status: 'expired', ...refusal });
    };
    if (!await redeemInvite(login, account?.username ?? null)) {
      refuse({ error: INVITE_LINK_GONE });
      return;
    }
    if (!worldPlaces.admits(email)) {
      refuse({ error: WORLD_FULL, worldFull: true });
      return;
    }

    req.session.regenerate((err) => {
      if (err) {
        console.error('[Auth] Session regenerate error:', err);
        res.status(500).json({ error: 'Session error' });
        return;
      }

      req.session.email = email;
      req.session.username = account?.username || undefined;

      req.session.save((err) => {
        if (err) {
          console.error('[Auth] Session save error:', err);
          res.status(500).json({ error: 'Session error' });
          return;
        }

        accountStore.addSessionRecord(email, {
          deviceToken: res.locals.deviceToken ?? 'unknown',
          ip: req.ip ?? (req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim()) ?? 'unknown',
          userAgent: req.headers['user-agent'] ?? 'unknown',
          timestamp: new Date().toISOString(),
        });

        res.json({
          ...(flow === 'verify' ? { success: true } : { status: 'approved' }),
          email,
          username: account?.username ?? null,
        });
      });
    });
  }

  /**
   * POST /auth/invite — { code }
   * Who an invite link is from, for the sign-in screen. Uses nothing up.
   */
  router.post('/invite', checkBody(AUTH_BODIES.invite, 'code is required'), (req, res) => {
    if (!inviteLookupLimiter.tryTake(requestIp(req))) {
      res.status(429).json({ error: TOO_MANY_INVITE_LOOKUPS });
      return;
    }
    const inviter = friendInvites.lookup(req.body.code)?.username;
    const answer: FriendInviteLookup = inviter ? { valid: true, inviter, inviteOnly: isInviteOnly } : { valid: false, inviteOnly: isInviteOnly };
    res.json(answer);
  });

  /**
   * POST /auth/login — { email, inviteCode? }
   * Dev and test servers: auto-verifies, returns token for client to call /auth/verify
   * Prod: emails a sign-in code and link; the asking browser polls /auth/login-status
   */
  router.post('/login', checkBody(AUTH_BODIES.login, 'Email is required'), async (req, res) => {
    const { email } = req.body;

    if (!email || typeof email !== 'string') {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    // A full world turns people away in startSession, not here: anyone could learn who plays by trying addresses.
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }

    const givenCode = typeof req.body.inviteCode === 'string' && req.body.inviteCode ? req.body.inviteCode : undefined;
    const invitee = { email: trimmed, username: accountStore.getOldUsername(trimmed) };
    const inviteCode = givenCode && friendInvites.admits(givenCode, invitee) ? givenCode : undefined;

    // Beta gate: only admins (env super admins or granted roles), invited emails and new players with an invite link may sign in.
    // Uses the granted role, not the effective one — a suspended admin should fall through to the
    // deactivated branch below and get the appeal flow, not a generic "invite-only" rejection.
    if (!inviteCode && !passesGate(trimmed)) {
      res.json({ error: givenCode ? INVITE_LINK_GONE : 'This server is invite-only right now. Ask an admin to add your email to the invite list.' });
      return;
    }

    if (isProd && signsInWithoutEmail() && !ipLimiter.tryTake(requestIp(req))) {
      res.json({ error: TOO_MANY_SIGN_INS });
      return;
    }
    if (!signsInWithoutEmail() && !takeSignInEmail(trimmed, requestIp(req), inviteCode)) {
      res.json({ error: TOO_MANY_SIGN_IN_EMAILS });
      return;
    }

    // Create account if it doesn't exist
    const loginAccount = await accountStore.createAccount(trimmed);

    // Block deactivated accounts from logging in
    if (loginAccount.deactivated) {
      res.json({ deactivated: true, email: trimmed });
      return;
    }

    if (signsInWithoutEmail()) {
      // Return token directly so client can auto-verify
      res.json({ mode: 'dev', token: tokenStore.create(trimmed, inviteCode) });
      return;
    }

    const { token, loginId, code } = tokenStore.createLogin(trimmed, res.locals.deviceToken ?? '', inviteCode);
    try {
      await sendMagicLinkEmail(trimmed, token, code);
      res.json({ mode: 'prod', loginId, sent: true });
    } catch (err) {
      console.error('[Auth] Failed to send magic link:', err);
      res.status(500).json({ error: 'Failed to send verification email' });
    }
  });

  /**
   * GET /auth/verify?token=...
   * Dev and test servers only: verifies the magic link token, creates a session, returns JSON.
   */
  router.get('/verify', async (req, res) => {
    if (!signsInWithoutEmail()) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    const { token } = req.query;

    if (!token || typeof token !== 'string') {
      res.status(400).json({ error: 'Token is required' });
      return;
    }

    const login = tokenStore.verify(token);
    if (!login) {
      res.status(401).json({ error: 'Invalid or expired sign-in link. Please request a new one.' });
      return;
    }

    const { email } = login;
    // Mark account as verified
    await accountStore.setVerified(email);
    const account = accountStore.findByEmail(email);

    // Block deactivated accounts
    if (account?.deactivated) {
      res.status(403).json({ error: 'Account suspended', deactivated: true, email });
      return;
    }

    await startSession(req, res, login, account, 'verify');
  });

  /**
   * POST /auth/approve — { token }
   * The emailed link. Approves the pending login only on the browser that asked for it, whose
   * next poll then gets the session; anywhere else it answers needsCode and approves nothing.
   */
  router.post('/approve', checkBody(AUTH_BODIES.approve, 'Token is required'), async (req, res) => {
    const { token } = req.body;

    if (!token || typeof token !== 'string') {
      res.status(400).json({ error: 'Token is required' });
      return;
    }

    const approval = tokenStore.approveFromLink(token, res.locals.deviceToken);
    if (approval.status === 'invalid') {
      res.status(401).json({ error: 'Invalid or expired sign-in link. Please request a new one.' });
      return;
    }
    if (approval.status === 'needs_code') {
      res.json({ needsCode: true });
      return;
    }

    await accountStore.setVerified(approval.email);
    res.json({ success: true });
  });

  /**
   * POST /auth/login-code — { loginId, code }
   * Signs the asking browser in with the 6-digit code from its sign-in email.
   */
  router.post('/login-code', checkBody(AUTH_BODIES.loginCode, 'loginId and code are required'), async (req, res) => {
    const { loginId, code } = req.body;

    if (!loginId || typeof loginId !== 'string' || typeof code !== 'string') {
      res.status(400).json({ error: 'loginId and code are required' });
      return;
    }

    const digits = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(digits)) {
      res.status(400).json({ status: 'pending', error: MALFORMED_LOGIN_CODE });
      return;
    }

    const ip = requestIp(req);
    if (!codeIpLimiter.tryTake(ip)) {
      console.warn(`[Auth] Sign-in code refused (ip limit) from ${ip}`);
      res.json({ status: 'pending', error: TOO_MANY_CODE_TRIES });
      return;
    }

    const result = tokenStore.submitCode(loginId, digits);
    if (result === 'wrong_code') {
      res.json({ status: 'pending', error: WRONG_LOGIN_CODE });
      return;
    }
    if (result === 'expired') {
      res.json({ status: 'expired' });
      return;
    }

    await accountStore.setVerified(result.email);
    const account = accountStore.findByEmail(result.email);
    if (account?.deactivated) {
      res.status(403).json({ error: 'Account suspended', deactivated: true, email: result.email });
      return;
    }

    await startSession(req, res, result, account, 'poll');
  });

  /**
   * GET /auth/login-status?loginId=...
   * Polls the status of a pending login. On approval, creates a session on the polling device.
   */
  router.get('/login-status', async (req, res) => {
    const { loginId } = req.query;

    if (!loginId || typeof loginId !== 'string') {
      res.status(400).json({ error: 'loginId is required' });
      return;
    }

    const status = tokenStore.checkLogin(loginId);

    if (status.status === 'expired') {
      res.json({ status: 'expired' });
      return;
    }

    if (status.status === 'pending') {
      res.json({ status: 'pending' });
      return;
    }

    // Approved: consume the login and create session on this device
    const login = tokenStore.consumeLogin(loginId);
    if (!login) {
      res.json({ status: 'expired' });
      return;
    }
    const { email } = login;

    const account = accountStore.findByEmail(email);

    // Block deactivated accounts
    if (account?.deactivated) {
      res.status(403).json({ error: 'Account suspended', deactivated: true, email });
      return;
    }

    await startSession(req, res, login, account, 'poll');
  });

  /**
   * GET /auth/session — check current session state
   */
  router.get('/session', (req, res) => {
    const visiting = req.session.visitId && req.session.username ? whereabouts?.visiting(req.session.username) : undefined;
    if (visiting) {
      res.json({ authenticated: true, username: req.session.username, visiting });
      return;
    }
    if (!req.session.email) {
      res.json({ authenticated: false });
      return;
    }

    const account = accountStore.findByEmail(req.session.email);

    // Block deactivated accounts — return email so client can submit appeals
    if (account?.deactivated) {
      res.json({ authenticated: false, deactivated: true, email: req.session.email });
      return;
    }

    const worldName = account?.username ? whereabouts?.away(account.username) : undefined;
    res.json({
      authenticated: true,
      email: req.session.email,
      username: account?.username ?? null,
      ...(worldName ? { away: { worldName } } : {}),
    });
  });

  /**
   * POST /auth/username — { username, inviteCode? }
   * Choose the authenticated account's username. A chosen name can't change; re-sending it succeeds.
   */
  router.post('/username', checkBody(AUTH_BODIES.username, 'Username is required'), async (req, res) => {
    if (!req.session.email) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }

    const { username } = req.body;
    if (!username || typeof username !== 'string') {
      res.status(400).json({ error: 'Username is required' });
      return;
    }

    const trimmed = username.trim();
    if (!trimmed || trimmed.length > 20) {
      res.status(400).json({ error: 'Username must be 1-20 characters' });
      return;
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
      res.status(400).json({ error: 'Letters, numbers, hyphens, underscores only' });
      return;
    }

    const { email } = req.session;
    const inviteCode = typeof req.body.inviteCode === 'string' ? req.body.inviteCode : undefined;
    // Used up before the name is taken, or two people could both come in by one link.
    if (inviteCode && !worldPlaces.admits(email)) await redeemInvite({ email, inviteCode }, null);

    // No await between these checks and setUsername: two requests could both pass them.
    const oldUsername = accountStore.getOldUsername(email);
    if (oldUsername && oldUsername !== trimmed) {
      res.status(409).json({ error: 'Your username can\'t be changed' });
      return;
    }

    if (!worldPlaces.admits(email)) {
      res.status(403).json({ error: WORLD_FULL, worldFull: true });
      return;
    }

    const result = await accountStore.setUsername(email, trimmed);

    if (!result.success) {
      res.status(409).json({ error: result.error });
      return;
    }

    if (inviteCode && oldUsername === null) {
      // The name is taken by now, so a link that can't be used mustn't fail the request.
      await redeemInvite({ email, inviteCode }, oldUsername)
        .catch(err => console.error('[Auth] Could not use an invite link:', err));
    }

    req.session.username = trimmed;
    req.session.save((err) => {
      if (err) {
        console.error('[Auth] Session save error:', err);
      }
    });

    res.json({ success: true, username: trimmed, oldUsername });
  });

  /**
   * POST /auth/appeal — { email, text }
   * Submit a reactivation appeal for a suspended account. No session required.
   */
  router.post('/appeal', checkBody(AUTH_BODIES.appeal, 'Email and appeal text are required'), async (req, res) => {
    const { email, text } = req.body;
    if (!email || typeof email !== 'string' || !text || typeof text !== 'string') {
      res.status(400).json({ error: 'Email and appeal text are required' });
      return;
    }

    const trimmedEmail = email.trim().toLowerCase();
    const account = accountStore.findByEmail(trimmedEmail);
    if (!account || !account.deactivated) {
      res.status(404).json({ error: 'No suspended account found' });
      return;
    }

    await accountStore.setReactivationRequest(trimmedEmail, text.trim().slice(0, 500));
    res.json({ success: true });
  });

  /**
   * POST /auth/logout — destroy session
   */
  router.post('/logout', (req, res) => {
    req.session.destroy((err) => {
      if (err) {
        console.error('[Auth] Logout error:', err);
        res.status(500).json({ error: 'Logout failed' });
        return;
      }
      res.clearCookie('connect.sid');
      res.json({ success: true });
    });
  });

  router.use(unexpectedErrors);

  return router;
}
