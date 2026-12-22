# Player analytics

First-party: everything is recorded by our own server into `data/analytics/` and read in the World Manager's **Analytics** tab. No outside service is involved.

## What is recorded

- **Views.** Each screen, sub-view and named window (`ANALYTICS_VIEWS` in `shared/src/systems/AnalyticsTypes.ts`): opens, time on screen, and which one was showing when the visit ended.
- **Actions.** WebSocket message types listed in `ANALYTICS_ACTIONS`, counted as they arrive, so a refused request counts too.
- **Steps.** The first time each person reaches a funnel step (`ANALYTICS_FUNNEL`) or a milestone (`ANALYTICS_MILESTONES`).
- **Arrival.** Device kind, and `utm_source` or the linking page's host.

No email address, IP address or chat text is stored. A browser is identified by a hash of its `_dt` cookie; an account by its username. A browser that sends Global Privacy Control or Do Not Track records nothing.

## Client (`client/src/network/ActivityTracker.ts`)

`App` starts the tracker after ruling out the `/approve` and `/verify` landing pages, which often open in another browser and would look like a visitor who left.

- `ScreenManager.switchTo` reports the screen, with `Screen.getSubTab()`. A screen that changes sub-view while showing calls `noteSubView`.
- `ModalStack` reports windows: pass `{ view }` to `bringToFront`. The top named window is the current view; closing it returns to the screen as a `back` event, which isn't a new open.
- Time counts only while the page is visible, in stretches of at most 90 seconds. A desktop left open on Battle does count.
- Events go to `POST /api/activity` three seconds after the first, every minute while visible, and by `sendBeacon` when the page is hidden. The path avoids the word "analytics" because ad blockers drop it.
- 30 minutes hidden, or without events, ends a visit.

**Adding a screen or window**: add its id to `ANALYTICS_VIEWS`, then report it as above. The server drops ids it doesn't know.

## Server (`server/src/analytics/`)

- `analyticsRoutes.ts` accepts batches from signed-out visitors too. It limits batches and new browsers per IP address, and ignores crawlers and browsers without the `_dt` cookie.
- `AnalyticsService` keeps people and open visits in memory. When a browser first signs in, what it recorded before joins the account; later signed-out visits on it count for that account. A second account on the same browser stays separate. The index calls `noteAction` for each WebSocket message and `samplePlayer` when a socket closes. Level, first kill, finished quests and party size are read from the live session on each batch and every minute, only for people with a recorded visit, so bots never appear.
- `AnalyticsStore` is the swappable interface; `JsonAnalyticsStore` writes `state.json` (people, browser-to-account links, open visits) and one `visits-YYYY-MM-DD.jsonl` per day. Saved every minute and on shutdown. A damaged `state.json` is moved aside and recording starts fresh; any other load failure turns recording off until restart. Neither stops the boot.
- Finished visits, and browsers that never signed in, are deleted after 180 days. An account's steps and visit days (up to 400 days) stay.
- `AnalyticsReport.ts` is a pure function from that data to `AnalyticsReport`.

## Reading the report

`GET /api/admin/analytics?days=7|30|90[&staff=1]` (session or API token). Days are UTC. Admin accounts are left out unless `staff=1`.

- **New** means first seen inside the range and since recording began. An account created before that is never new, so existing players don't distort the funnel.
- **Funnel**: reaching a step implies every earlier one, which covers steps the recording missed.
- **New people who left**: new in the range and not seen for 3 days.
- **Coming back**: returned on day N *or later*, among new players whose day N has passed. Not limited to the range.
- **New accounts, classes and levels** come from the accounts and live characters, so they cover the time before recording began.

Moving a player to a new username by hand starts a new person here. A master reset doesn't clear analytics.
