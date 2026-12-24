# Input checks and limits

What the server does with input before a handler reads it. Whether an action is *allowed* stays each handler's own check, with its own wording.

## WebSocket messages

`server/src/index.ts` hands every message to a `MessageIntake` (`server/src/ws/MessageIntake.ts`), and a handler only sees what passes. In order:

1. **Overall limit** for the player, before anything is parsed.
2. **JSON and shape.** `clientMessageProblem` (`server/src/ws/clientMessageSchemas.ts`) looks the type up and checks the fields with zod: right kinds, whole and finite numbers, capped lengths, no id that is a name every object has (`constructor`). Fields it doesn't know are allowed and passed on, so older and newer tabs keep working.
3. **Limit for that type.**

A guest from another world passes one more check after these: `GUEST_RULES` (see [worlds.md](worlds.md) → Guests).

A super admin's view of a player (`PlayerWatch`) goes through the same intake, and then only its reads are answered. See [admin-dashboard.md](admin-dashboard.md) → View as player.

Analytics counts an action only after these.

**Limits** are token buckets in `WsRateLimiter`, keyed by username, so tabs share them. They are meant to stop a runaway or hostile client, not a quick player.

| What | At once | Then per second |
|---|---|---|
| All messages together | 600 | 30 |
| Each type, unless below | 80 | 8 |
| `shop_buy` (the client sends one per item, so one tap can be 99) | 500 | 20 |
| `play_dice` | 10 | 1 |
| `request_state`, `request_codex`, `request_cutscene`, `request_lore`, `request_bestiary`, `sync_chat`, `view_player`, `submit_theme`, `withdraw_theme`, `request_theme_submissions`, `request_guild_war`, `request_guild_war_history`, `request_market` | 60 | 2 |
| `send_gift` (one per kind of item picked) | 300 | 5 |
| `request_worlds`, `visit_world`, `leave_visit` (each asks another server) | 12 | 0.5 |
| Trades offered, commissions, listing, buying and taking down on the Market, party invites, asking to join, the dungeon finder and offering an alliance | 40 | 1 |
| `combat_view`, `presence`, `set_chat_focus` | overall limit only | |

Handlers' own limits (chat, guild invites, friend requests, invite links, the guild list, the dungeon finder, arenas) still apply after these. A player can change arena teams 40 times in 10 minutes (`ARENA_LIMIT`; refused tries don't count), and `request_arenas` has the guild leaderboard's budget.

**Answers.** `{ type: 'error', code: 'rate_limited' | 'invalid_message', message }`, at most one a second per socket, and none for limits on requests the page makes on its own (`BACKGROUND_TYPES`). Neither code is an answer to one particular action: screens waiting on a reply use `isUnreadRefusal` to stop waiting. A socket refused 1,000 times within a minute is closed with 4008; the player's other tabs stay, and the client waits 15 seconds before it reconnects.

**Log.** `RefusalLog` counts refusals per player and writes one line a minute for each at most.

**Adding a message type:** decide whether a guest may send it (`guestRules.ts`), add its schema, or typecheck fails (`satisfies Record<ClientMessage['type'], …>`) or `MessageIntake.test.ts` does. If the client sends it, add the call to `client/tests/GameClientMessages.test.ts`, which runs the real `GameClient` against the schemas. Give it a budget only if 80 at once and 8 a second is wrong. Making a field stricter refuses tabs opened before the deploy.

A push subscription's endpoint must be an `https` address with a host name that isn't an IP address or an internal name (`localhost`, `.local`, `.internal`), because the server posts to it. A player keeps the newest 20.

## REST bodies

- `checkBody(schema, message?)` (`server/src/validation/checkBody.ts`) answers 400 `{ error }`. `/auth` routes use it with their own wording.
- The admin router checks bodies in one place, from the `ADMIN_BODIES` table (`server/src/validation/bodySchemas.ts`), after the caller is known to be an admin. The schemas are loose on purpose: unknown fields and `null` pass, and "name is required" stays with the handler. Every body is also refused for endless numbers, a `__proto__` key and nesting past 60 levels.
- Every admin route that changes something must be in `ADMIN_BODIES` or `ADMIN_ROUTES_WITHOUT_BODY`; `checkBody.test.ts` compares both with the router.
- `POST /api/gift-codes/redeem` takes 10 tries in 10 minutes from an account and 30 from an IP address, right or wrong (`server/src/staff/giftCodeRoutes.ts`).
- `/api/notifications/discord` takes no bodies. An account can start 10 links and send 5 tests an hour, and an IP address can fail 60 callbacks in 10 minutes (`server/src/discord/discordRoutes.ts`).
- `POST /auth/visit` takes 60 tries in 10 minutes from an IP address. An account can ask `/api/worlds/away` 600 times and use the other `/api/worlds` routes 30 times in 10 minutes (`server/src/worlds/visitRoutes.ts`).
- `/api/link` reads a body only once its signature is right, up to 528 KB, or 976 KB for a character on its way home, and refuses an IP address after 60 unsigned calls a minute (`server/src/worlds/linkRoutes.ts`).
- `/api/analytics` and `/mcp` have parsers of their own. `POST /api/admin/versions/import` takes a gzip file up to 16 MB; it and everything from the linked server go through `ContentBundle.ts` (see `content.md` → Moving versions between servers).
- `bodyParserErrors` answers bad JSON and oversized bodies in JSON. `catchRejections(router)` sends a rejected async handler to `unexpectedErrors` (500, detail in the log only); without it Express 4 leaves the rejection unhandled, which ends the process.
