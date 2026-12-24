# Authentication & sessions

## Email sign-in (code or link)

Auth is handled over REST (`/auth/*`), not WebSocket. Sessions use `express-session` with httpOnly cookies (30-day expiry), persisted to disk via `JsonSessionStore` (survives server restarts/deploys). Account data (email, username, verified status) is stored in `data/accounts.json` via `AccountStore`. Pending sign-ins (link token, `loginId`, code) are in-memory with a 15-minute expiry (`TokenStore`), so a restart ends them. A username can't change once chosen: `POST /auth/username` refuses a different name on an account that has one, and re-sending the current name succeeds. `AccountStore.setUsername` refuses reserved names (`server/src/auth/reservedUsernames.ts`), and names that look like game staff (`looksLikeStaffName`): the name is split into words at `_`, `-`, digits and every lower-to-upper case change, lower-cased, and refused when a word, two neighbouring words run together, or the whole name without separators and digits is one of `STAFF_WORDS` (admin, administrator, moderator, mod, gm, gamemaster, staff, system, official, support, server). So `Admin_Bob` and `GameMaster` are refused and `Badminton`, `Modern`, `Systemic` and `Gemma` are not. Both refusals answer 409 "That name is reserved". An account that already holds a staff-like name keeps it and can send it again. An account that already holds a store file's name can't connect until it is renamed by hand with the server stopped, and `AccountStore.load` logs each one at startup. `AccountStore.save` runs one write at a time.

**Dev flow**: Enter email → token returned directly → `GET /auth/verify` → session created on same browser → game. `/auth/verify` answers 404 in production.

**Prod flow (code or same-browser link)**:

1. `POST /auth/login { email }` checks the sign-in email limits (below), creates the account if needed, then `TokenStore.createLogin(email, deviceToken)` makes a pending login holding the email, a 6-digit `code` (`crypto.randomInt`, zero-padded), the asking browser's `_dt` device token (`requesterDevice`), the link `token` and a `codeAttempts` counter. Asking again from the same browser while that login is open (not approved, not expired) reuses it with a fresh 15-minute expiry, so a resend carries the same code and link. The response is `{ mode: 'prod', loginId, sent: true }`; the code only travels in the email.
2. The email (`sendMagicLinkEmail(email, token, code)`) shows the code large, puts it in the subject so phone notifications show it, and has a "Sign in on this browser" button to `/approve?token=...`.
3. The asking browser polls `GET /auth/login-status?loginId=...` every 2s and shows a code field. Either of two things signs it in:
   - **The code.** `POST /auth/login-code { loginId, code }` strips spaces, needs exactly 6 digits, and calls `TokenStore.submitCode`, which compares with `crypto.timingSafeEqual`. A match consumes the login, marks the account verified, checks deactivation and starts the session on that response (`{ status: 'approved', email, username }`). A miss answers `{ status: 'pending', error }`. The fifth miss deletes the login and its link token, and that answer, like any later one, is `{ status: 'expired' }`.
   - **The link, in the same browser.** `ApproveScreen` posts `POST /auth/approve { token }` on load. `TokenStore.approveFromLink(token, deviceToken)` approves the login only when the device token matches `requesterDevice`; the route then marks the account verified and answers `{ success: true }`, and the asking tab's next poll gets the session. From any other browser it approves nothing, answers `{ needsCode: true }` (the page asks for the code on the screen that asked), and the link stays usable until it expires. An unknown or expired token is a 401.

`startSession(req, res, login, account, flow)` in `authRoutes.ts` (use up the invite link, check for a place, regenerate, save, `addSessionRecord`, respond) is shared by `/auth/login-status`, `/auth/login-code` and `/auth/verify`.

**Sign-in limits.** `SlidingWindowLimiter` (`server/src/RateLimiter.ts`, `tryTake(key)`, `allows(key)`, `prune()`) counts takes per key in a rolling window; refused takes don't count. In production `POST /auth/login` needs room under three limits before `AccountStore.createAccount` runs: 3 per 10 minutes per email + `req.ip`, 8 per hour per email, and 100 per 10 minutes per `req.ip`. A sign-in email counts against all three or, when any one is full, none. A refusal is logged and answers `200 { error: 'Too many sign-in emails. ...' }`, which `LoginScreen` shows. `POST /auth/login-code` has its own limit of 100 tries per 10 minutes per `req.ip`. The limiters are pruned on `TokenStore`'s 5-minute cleanup tick (`TokenStore.pruneWithCleanup`). `req.ip` is the address the nearest proxy saw (`trust proxy` is 1 and the nginx template appends `$remote_addr` to `X-Forwarded-For`), so behind a further proxy or CDN it is that edge's address, which many players can share; the per-IP limits are set high for that reason.

**Sign-in emails and notification emails** share a sender but nothing else. Sign-in emails have their own SES client, no queue, no daily limit and no configuration set, and `Account.emailProblem` never stops them (see `notifications.md` → Email).

**Linking Discord** is not a way to sign in: it needs a signed-in session, and only says where notifications go (see `notifications.md` → Discord).

**Login screen.** `LoginScreen` is a real form with a labelled email field and an "Email me a sign-in code" button; errors are `role=alert`. After sending it shows "Check your email" with the address, a labelled code field (`inputmode=numeric`, `autocomplete=one-time-code`), a Sign in button, a resend button and "Use a different email". The form's submit goes to the code while the code field is up. `EmailSignIn` (`client/src/network/EmailSignIn.ts`) holds the current `loginId`, runs the poll and posts the code with it, and treats a code result like a poll result: approved enters the game (`App.enterAfterSignIn`), expired returns to the form, suspended opens the suspension screen, and a refused code shows in the alert line (`showCodeError`). Answers for a `loginId` it has left are dropped. While a code is being checked, a poll answering `expired` is ignored: a right code ends the login on the server before the code's own answer (which waits on the account and session writes) arrives. Resend posts `/auth/login` again for the same address and restarts the poll; "Use a different email" stops polling and returns to the form. An expired sign-in returns to the form with a message.

### Test servers

With `SERVER_ROLE=staging` (`server/src/serverRole.ts`; anything else is a live server) sign-in works as on localhost: `POST /auth/login` answers with a token, the client redeems it at `/auth/verify`, and no email is sent. A new address makes a new account, which then picks a username. Up to 100 sign-ins per IP in 10 minutes. `INVITE_ONLY` still applies when set. Nobody proves they own an address, so whoever types an `ADMIN_EMAILS` address is a super admin: use one nobody can guess, never a real one, and keep no real player data there. Notification emails are always off.

`GET /api/server-info` (public) gives the role, `SERVER_NAME`, game version and whether the world is full. The game shows the "Test server" bar from it, and the World Manager a TEST label.

## WebSocket auth via session cookie

WebSocket upgrade requests are authenticated by parsing the session cookie server-side. If no valid session/username, the upgrade is rejected with 401. No login messages are sent over WS — identity comes from the cookie. Deactivated accounts are also rejected at WS upgrade. A socket opened with `watch=<id>` is a super admin's view of a player and never signs that player in (see [admin-dashboard.md](admin-dashboard.md) → View as player).

`SessionWatch` (`server/src/auth/SessionWatch.ts`) remembers which session each open socket belongs to. Signing out closes that session's sockets with code 4003, and the client reloads, which leads to the sign-in screen. Every 5 minutes it also closes sockets of suspended accounts (4001), and sockets whose session file has gone although it wasn't due to run out, on the second look in a row. A session that ran out by itself, can't be read, or whose folder is missing never closes a socket.

**Guests from linked worlds** (see [worlds.md](worlds.md)) have a session with `username` and `visitId` but no `email`. Their browser gets it from `POST /auth/visit { pass, enter }`: with `enter: false` it only says whose the pass is. A pass is 32 random bytes, lasts 10 minutes, works once, is held in memory and travels in the address's fragment. The session ends with the visit (`endStaleVisits`). `GET /auth/session` answers `visiting: { homeName, homeUrl }` for a guest and `away: { worldName }` for an account whose character is in another world; that account's sockets are closed with 4011. `GET /api/worlds/away` and `POST /api/worlds/continue`, `/recall` and `/abandon` are for such an account. Routes that need an email address answer a guest with 401.

## Session rotation

**New id every week.** `rotateSessions` (`server/src/auth/sessionRotation.ts`, right after the session middleware) gives a signed-in session a new id once `sidIssuedAt` is 7 days old, on the next `/auth` or `/api` request. The old id isn't deleted: its file gets `rotatedTo`, and reading it gives the new session and sends the new cookie again. So tabs that ask at once agree on one new id, and an answer lost on the way does no harm. The first request that arrives with the new cookie lets the old id end 7 days later (`JsonSessionStore.retire`). A session from before rotation keeps its id and starts its week on its next request. A slow request that began under the old id sends no cookie once that id is replaced, so it can't undo the change. Signing out ends both ids. If the new id can't be stored, the old one stays.

An open socket keeps running through a rotation, and a WebSocket upgrade with the old cookie still works, but an upgrade never rotates because it can't set a cookie. The client asks `GET /auth/session` every 12 hours while the game is open (`client/src/network/sessionRefresh.ts`), which renews the cookie of a tab nobody reloads.

**Changing the secret.** Nothing has to be done: `SESSION_SECRET` is read as it always was. To replace it without signing anyone out:

1. Set `SESSION_SECRET_PREVIOUS` to the current `SESSION_SECRET` and `SESSION_SECRET` to a new value, then restart. If `SESSION_SECRET` was never set, the previous value is `dev-secret`.
2. New cookies are signed with the new secret, and old ones are signed again on the player's next visit.
3. Remove `SESSION_SECRET_PREVIOUS` after 30 days, the life of a cookie.

Unsubscribe links in notification emails are signed with the same secrets, so they stop working when the old secret is removed. Several old secrets can be listed with commas. If a secret has leaked, leave `SESSION_SECRET_PREVIOUS` unset: everyone signs in again.

## Duplicate detection & device fingerprinting

A persistent `_dt` cookie (UUID, 10-year expiry, httpOnly) is set on every request via middleware. It survives logout (only the session cookie is cleared). On every session creation (verify, login-status, login-code), a `SessionRecord` is captured: `{ deviceToken, ip, userAgent, timestamp }`. The last 10 records per account are stored in `accounts.json` via `AccountStore.addSessionRecord()`. The admin dashboard can view session history per account and detect shared device tokens across accounts via `GET /api/admin/duplicate-tokens`.

### Shared devices

`server/src/auth/sharedDevices.ts` links accounts whose session history holds the same `_dt` token, directly or through another account. Staff file each group as **watching** or **allowed** with a note (`GET`/`PUT /api/admin/shared-devices`, `DeviceReviewService`). It is a label for staff: nothing limits, warns or suspends an account because of it, since families and friends share browsers.

- A review belongs to a set of accounts. It still covers the group when an account leaves it; when one joins, the group needs review again and the old decision is shown as outdated.
- Saving names the exact accounts the staff member saw, and gets a 409 if the group has changed.
- The session history is short, so a shared sign-in drops out of it in time. A reviewed group stays until staff clear it, so its note never becomes unreachable.
- Reviews are dropped at boot for accounts that no longer exist. Overview shows how many groups nobody has reviewed.

## Invite-only beta gate

Setting `INVITE_ONLY=true` restricts `POST /auth/login` to an allow list: anyone with an admin role (see below) is always allowed, plus any email added to the admin-managed invite list. The check runs before `AccountStore.createAccount()`, so a rejected email never gets an account record created. Rejection returns `200 { error: '...' }` (no `inviteOnly` flag — mirrors the existing generic-error path in `LoginScreen`/`App.handleEmailLogin`, no dedicated screen needed since the rejection only ever happens pre-session). When `INVITE_ONLY` is unset or `false` (the default), login is unrestricted as before.

The invite list itself is persisted via `InviteListStore` (`server/src/auth/InviteListStore.ts`, `data/invite-list.json`) and managed from the admin dashboard's **New players** tab (see `docs/architecture/admin-dashboard.md`) via `GET/POST /api/admin/invite-list` and `DELETE /api/admin/invite-list/:email`. The gate calls `grantedAdminRole()`, so promoting someone in the dashboard also lets them sign in. It deliberately uses the *granted* role rather than the effective one, so a suspended admin falls through to the deactivated branch below and gets the appeal flow instead of a generic "invite-only" rejection.

### When the world is full

A world takes in new players until `playerCap` places are taken (1000 by default). `WorldPlaces` (`server/src/auth/WorldPlaces.ts`) counts them and decides who may come in.

**What holds a place**: an account with a username, not suspended, that is online or was in the game within `activeDays` (30 by default). `lastActiveAt` is only written on connecting and leaving, so the count also asks who is online, and choosing the first name sets it. An account that never connected goes by `createdAt`. Accounts without a name don't count, since anybody can type any address. The count is made from `accounts.json` each time, so a restart or a suspension needs nothing.

**Who gets in when it is full** (`admits(email)`): everyone who has a character, however long they were away; anyone with an admin role; anyone on the invite list; anyone who came by a friend's invite link, also when they left before choosing a name. Invited players go past the cap, with no second limit.

**Where it is checked:**

- `startSession`, after the invite link is used up. So code, link and the sign-in without email on localhost and test servers follow one rule. The answer is `{ status: 'expired', error, worldFull: true }`, or 403 from `/auth/verify`, and no session starts.
- `POST /auth/username`, for somebody who was signed in without a name: 403 `{ error, worldFull: true }`. The check and `setUsername` run without an `await` between them, so two people can't both take the last place. An invite link they need is used up first, so two people can't share one.
- **Not** `POST /auth/login`: refusing there would tell anyone which addresses play here. The sign-in screen says that the world is full before an address is typed, from `worldFull` in `GET /api/server-info` (at most 10 seconds old).

An invite-only server needs an invite anyway, so `worldFull` is left out there. Lowering the cap removes nobody.

**On screen.** `LoginScreen` has one card for the invite and the full world, so a small phone gets one block. The name screen has "Use a different email", which signs out. The invite window says that links still work.

The settings are in the World Manager → New players, not in `.env`, so raising the cap needs no restart. They aren't content: no draft, deploy or bundle carries them. `WorldSettingsStore` keeps them (see `persistence.md`).

### Invite links

`mountClient` (`server/src/clientPages.ts`) puts `APP_URL` in front of `og:image` when it serves `index.html`, because link previews need a full address.

A player's personal link (`social.md` → Invite a friend) lets one new player past the gate, and works on open servers too.

- `POST /auth/invite { code }` answers `{ valid: true, inviter, inviteOnly }` or `{ valid: false, inviteOnly }`, the same for unknown, used, expired and withdrawn codes and for a suspended inviter. It uses nothing up. 30 per 10 minutes per `req.ip`, then 429.
- `POST /auth/login` takes an `inviteCode`. A code that admits this email passes the gate and is kept with the pending sign-in; a resend without one keeps it. A code that doesn't is refused with its own message when nothing else lets the email in, and ignored otherwise. One link can send 10 sign-in emails an hour, on top of the limits above.
- **The link is used up in `startSession`**, once the address is proved, so a mistyped address costs nothing. On an invite-only server the email then joins the invite list, before the invite is saved: a crash between the two leaves the friend listed and the link open. If somebody else used the link in the meantime and nothing else lets the email in, no session starts: `{ status: 'expired', error }`, or 403 from `/auth/verify`.
- Only an account without a username can use a link, and only one. The same email may use the same link again until it has a name or the link runs out, so closing the page halfway is harmless and staff taking a player off the list can't be undone with an old link.
- `POST /auth/username` also takes an `inviteCode`, for a player who opened the link while signed in without a name. A link that doesn't work never stops the name.
- **In the browser** (`client/src/network/pendingInvite.ts`): `captureInviteCode` moves the code from the address to `localStorage` (`friendInvite`), so it outlives a trip to the mail app. It goes with `/login` and `/username`, and is dropped once a name is chosen, the server says the link is no longer open, or 14 days pass. A lookup that fails (offline, 429) keeps it. Someone who already plays gets a toast naming the friend to look for, and the link stays unused. A view of another player's game neither reads nor keeps a code.

## Admin roles

Two levels, defined in `server/src/auth/AdminRoles.ts`:

| Role | Can do |
|------|--------|
| `admin` | Every admin action — the whole World Manager, `/api/admin/*`, and the MCP content tools |
| `superadmin` | All of the above, **plus** granting and clearing other accounts' roles |

Where a role comes from:

- **`ADMIN_EMAILS`** (comma-separated env var) — every listed email is automatically a **super admin**, whether or not an account record exists yet. This is the bootstrap set: it can't be edited from the dashboard, so there is always a way back in. Parsed per request by the shared `parseEmailListEnv()` helper (`server/src/auth/EmailListParser.ts`), so editing the env var takes effect without a code change.
- **Granted in the dashboard** — a super admin sets any other account to Admin or Super Admin from the Accounts tab's detail modal (`PUT /api/admin/accounts/:email/role`). The grant is persisted as `Account.role` in `data/accounts.json`.

Two resolvers, and the distinction matters:

- `resolveAdminRole(email, accountStore)` — the role you may **act with right now**. Used by every *authorization* gate (`createAdminAuth`, and through it the MCP endpoint). A suspended account resolves to `null`, so deactivating an admin immediately strips their privileges (an `ADMIN_EMAILS` super admin is exempt).
- `grantedAdminRole(email, accountStore)` — the role **on record**, ignoring suspension. Used where suspension is handled separately or shouldn't apply: rendering the dashboard's role editor (so a suspended admin still displays as an admin, and reactivating restores it) and the invite-only login gate above.

Guards on `PUT /api/admin/accounts/:email/role`: super admin only, browser session only (never an API token), and it rejects both `ADMIN_EMAILS` accounts (`400` — change the env var instead) and changing your own role (`400`, so you can't accidentally lock yourself out).

## API tokens

Bearer credentials an admin generates for themselves, used by the MCP content-authoring server (`docs/architecture/mcp.md`) and by `/api/admin/*` for scripting. They replaced the old `MCP_TOKENS` env var entirely.

`ApiTokenStore` (`server/src/auth/ApiTokenStore.ts`, `data/api-tokens.json`) holds one record per token: `{ id, email, label, tokenHash, prefix, createdAt, expiresAt, lastUsedAt }`.

- The secret is `ipr_` + 32 random bytes as hex. It is **returned exactly once**, in the creation response, and stored only as a sha256 hash — `prefix` keeps the first 8 characters in the clear purely so a row is identifiable in the UI.
- **Scoped to the owner.** `GET`/`POST /api/admin/api-tokens` and `DELETE /api/admin/api-tokens/:id` always operate on the caller's own tokens; revoke is filtered by owner email, so another admin's token id resolves as `404` rather than deleting anything.
- **Session-only management.** All three routes sit behind `requireSession`, so a leaked token can't mint itself a longer-lived replacement or promote its owner.
- **Tokens carry no permissions of their own.** Authorization is re-derived from the owner's role on every single request, so a token belonging to someone who was demoted or suspended is inert — there is deliberately no cleanup pass on role removal, and nothing to forget to run.
- Optional expiry (`YYYY-MM-DD` from the dashboard's date picker means "through the end of that day"; a full ISO timestamp also works). An unparseable `expiresAt` counts as expired, so a corrupt record fails closed.
- **Limited tokens.** `scope: 'content-read'` lets a token list published versions and download them (20 downloads in 10 minutes), and nothing else: `SCOPE_ROUTES` in `adminMiddleware.ts` names the allowed routes, so a new route is closed to it, and `/mcp` is too. It is meant to be stored on another server. Its hash is saved as `content-read:<sha256>`, so an older game version that knows no scopes rejects it instead of treating it as a full token.
- `lastUsedAt` is stamped in memory on each authenticated request and flushed to disk on a 60-second timer rather than writing the file per request. `startFlush()`/`stopFlush()` are wired in `server/src/index.ts` next to `TokenStore`; `stopFlush()` is awaited on shutdown and persists whatever the last tick missed.

MCP clients can also get a bearer credential through OAuth instead of a pasted token — see `docs/architecture/mcp.md` → OAuth. Those access tokens (`ipoa_…`) resolve through the same principal path below and follow the same rules: role re-checked on every request, `via: 'token'`, so they can't manage tokens or roles either.

## Unified admin auth

`createAdminAuth({ accountStore, apiTokenStore, oauthStore? })` (`server/src/admin/adminMiddleware.ts`) resolves either credential into one `AdminPrincipal` — `{ email, role, via: 'session' | 'token', label, tokenId?, scope? }` — attached to `req.adminPrincipal`. A bearer token, when present, always wins over a session cookie. It exports four things:

- `requireAdmin` — applied router-wide to `/api/admin/*` and to the `/api-docs/admin` Swagger UI. 401 unauthenticated / invalid or expired token, 403 authenticated-but-not-an-admin.
- `requireSuperAdmin` — the extra check on role granting, staff gifts and gift codes.
- `requireSession` — rejects API-token callers on token and role management, staff gifts, gift codes, broadcasts, the player inspector, and setting or cancelling a scheduled deploy.
- `resolvePrincipal` — the raw resolver, reused by the MCP endpoint so it can apply its own bearer-token-only rule first.

## Account deactivation

Admins can suspend accounts via `POST /api/admin/players/:username/deactivate`. Deactivation sets `account.deactivated = true`, kicks the player (closes all WS connections with code 4001), and blocks future logins. Deactivation is checked at: `POST /auth/login`, `GET /auth/verify`, `GET /auth/login-status`, `POST /auth/login-code`, `GET /auth/session`, and WS upgrade. Suspended users see a `SuspensionScreen` with a textarea to submit a reactivation appeal (`POST /auth/appeal`, no session required). Appeals are stored as `account.reactivationRequest`. Admins see appeal indicators and can reactivate via `POST /api/admin/players/:username/reactivate`.

## Name filter

`hasBlockedTerm` (`server/src/auth/nameFilter.ts`) refuses slurs in new usernames, guild names and loadout names with "That name isn't available". It reads common swaps (`4` as a, `1` as i or l, `$` as s), accents, separators and stretched letters. Terms that also turn up inside ordinary words are refused only as a whole word, so "Spicy" and "Therapist" pass. An existing name keeps working. Guild tags, messages of the day and descriptions are checked too (`hasBlockedTermInText` reads the longer ones word by word), and `looksLikeStaffTag` refuses tags such as GM or DEV. Chat is not filtered.
