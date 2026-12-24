# Player analytics

First-party: everything is recorded by our own server into `data/analytics/` and read in the World Manager's **Analytics** tab. No outside service is involved. Two recorders feed it: visits, kept per person, and [game totals](#game-totals), which name nobody.

## What is recorded

- **Views.** Each screen, sub-view and named window (`ANALYTICS_VIEWS` in `shared/src/systems/AnalyticsTypes.ts`): opens, time on screen, and which one was showing when the visit ended.
- **Actions.** WebSocket message types listed in `ANALYTICS_ACTIONS`, counted as they arrive, so a refused request counts too.
- **Steps.** The first time each person reaches a funnel step (`ANALYTICS_FUNNEL`) or a milestone (`ANALYTICS_MILESTONES`). Joining a guild is dated from the guild's own member list. Someone already past a level when its step was added counts for it, but has no date.
- **Class**, the current one. Tracked people who left before class and guild were recorded are filled in from their characters at boot.
- **Arrival.** Device kind, and where a new browser came from: `friend-invite` when it holds the code of an opened invite link, else `utm_source`, else the linking page's host. So people who open a link and never sign in are counted under it too. The code itself is never sent here. It is about first arrival: a player who already had an account keeps the source they had, none included, whatever a later browser says.
- **Invited or not** isn't stored. `analyticsSources.accounts()` reads it from the used invite links each time the report is built, and the report matches it to people by username, so it covers players who joined before the split existed.

No email address, IP address or chat text is stored. A browser is identified by a hash of its `_dt` cookie; an account by its username. A browser that sends Global Privacy Control or Do Not Track records nothing here; game totals still count it, without a name.

The signal is read in the browser (`trackingSignal.ts`): the tracker doesn't start, and `GameClient` adds `NO_TRACKING_PARAM` to its WebSocket address, because the browser may not send the signal's headers there. `AnalyticsService.connect` then ignores that connection's requests and marks the account's person, if there is one, as `untracked`. While marked, its steps, level, class and guild aren't read, by the minute check or at boot either. The mark goes with the next signed-in batch, which only a browser that allows tracking sends; that batch reads how far the player has got by then. Anything the player does in the browser that asks sets the mark again. Someone who uses both kinds of browser at once is recorded through the one that allows it.

## Client (`client/src/network/ActivityTracker.ts`)

`App` starts the tracker after ruling out the `/approve` and `/verify` landing pages, which often open in another browser and would look like a visitor who left.

- `ScreenManager.switchTo` reports the screen, with `Screen.getSubTab()`. A screen that changes sub-view while showing calls `noteSubView`.
- The pages of a trip between worlds are `visit` and `away`, and the gate's window is `world_gate`. A guest's own play isn't recorded. A player who is in another world still counts at home, with the level, class and quests they left with.
- `ModalStack` reports windows: pass `{ view }` to `bringToFront`. The top named window is the current view; closing it returns to the screen as a `back` event, which isn't a new open.
- Time counts only while the page is visible, in stretches of at most 90 seconds. A desktop left open on Battle does count.
- Events go to `POST /api/activity` three seconds after the first, every minute while visible, and by `sendBeacon` when the page is hidden. The path avoids the word "analytics" because ad blockers drop it.
- 30 minutes hidden, or without events, ends a visit.
- `login:full` and `username:full` count people a full world turned away, not those who only saw the notice.

**Adding a screen or window**: add its id to `ANALYTICS_VIEWS`, then report it as above. The server drops ids it doesn't know.

## Server (`server/src/analytics/`)

- `analyticsRoutes.ts` accepts batches from signed-out visitors too. It limits batches and new browsers per IP address, and ignores crawlers and browsers without the `_dt` cookie.
- `AnalyticsService` keeps people and open visits in memory. When a browser first signs in, what it recorded before joins the account; later signed-out visits on it count for that account. A second account on the same browser stays separate. The index calls `connect` for each game socket, and tells what it returns of each message and of the close. Level, first kill, finished quests and party size are read from the live session on each batch and every minute, only for people with a recorded visit, so bots never appear.
- `AnalyticsStore` is the swappable interface; `JsonAnalyticsStore` writes `state.json` (people, browser-to-account links, open visits) and one `visits-YYYY-MM-DD.jsonl` per day. Saved every minute and on shutdown. A damaged `state.json` is moved aside and recording starts fresh; any other load failure turns recording off until restart. Neither stops the boot.
- Finished visits, and browsers that never signed in, are deleted after 180 days. An account's steps and visit days (up to 400 days) stay.
- `AnalyticsReport.ts` is a pure function from that data to `AnalyticsReport`.

## Renames

Accounts are recorded as `u:<username>`. `AnalyticsService.rename` moves the person, their browsers and visits still in memory. Visits already on disk keep the old id, so the rename is noted in `state.renames` and applied when they are read: to visits that ended before it, because whoever takes the name later starts afresh. A note is dropped once the last visit it could apply to has been deleted. Renames are turned off for now; see `social.md` → Renames.

## Reading the report

`GET /api/admin/analytics?days=7|30|90[&staff=1]` (session or API token). Days are UTC. Admin accounts are left out unless `staff=1`.

- **New** means first seen inside the range and since recording began. An account created before that is never new, so existing players don't distort the funnel.
- **Funnel**: reaching a step implies every earlier one, which covers steps the recording missed.
- **New people who left**: new in the range and not seen for 3 days.
- **Typical time to reach** is the median from first being seen, over the people whose step has a date (“Timed”).
- **Finished the tutorial** is turning in the live quest marked `endsTutorial`, unless staff chose another in the tab (`PUT /analytics/tutorial-quest`, saved in `state.json`). With neither, the step is left out. `tutorialStepQuestId` is the quest the recorded dates belong to: when a deploy or a new choice makes it another one, the next minute check or report dates the step again from each tracked person's quest log. A shutdown during boot doesn't, since no quest log is loaded yet. Invites always follow the marked quest, so the tab says when the choice differs.
- **New players, by a friend's invite or not** (`firstSessions`, also on Overview) takes the new people in the range who signed in, and shows each step for everyone, for those who joined through a friend's invite and for the rest. Someone with no username yet is only under everyone, since an invite can't be matched to them. The first day is day 1, so “day 2” is one day later and “day 7” six, or any day after; both count only players whose day has passed, so in the 7-day range day 7 always reads “Too soon”, and a note says to pick 30 days. Columns under 20 players get a note. It shows a link, not a cause.
- **Coming back**: returned on day N *or later*, among new players whose day N has passed. Not limited to the range.
- **Who comes back** splits the same players by invite, class, device, source, partying, guild and level reached. It shows a link, not a cause.
- **Player filter** (`class`, `device`, `source`, `levels`, `partied`, `guild`, `invited`; `playerFilter.ts`) narrows the return rates, splits, cohorts and breaks, and nothing else in the report.
- **Breaks** covers every tracked player, new or not. A break is whole days without a visit; today is never one yet. “Came back since” counts breaks at least that long, including ones still running.
- **Left, by whether they joined others** splits the new players who left by partying and guild. It shows a link, not a cause.
- **When people play** counts the different people with the game open in each hour of the week, and divides by how often that hour came round since recording began. The server counts in UTC; the tab shifts the grid to the reader's own current offset, rounded to whole hours. Players' time zones are neither asked for nor stored.
- **New accounts, classes and levels** come from the accounts and live characters, so they cover the time before recording began.

## Game totals

`GameOutcomeRecorder` adds up what the game does, connected or not: fights, XP, items, gold, Market sales and other events. It keeps counters per UTC day and no usernames, so a report can't be traced to a player.

- **Hooks.** The game talks to `GameOutcomeSink` (`server/src/game/GameOutcomes.ts`), set by `PlayerManager.setOutcomeSink`. `PartyBattleManager` reports each finished fight and the XP each member kept; `PlayerSession` reports items and gold after the game accepted the action. Hooks only read: nothing they do can change a reward.
- **Cost.** A fight is a handful of map lookups in memory. Any error is caught and logged at most once a minute. Files are written once a minute, only when something changed.
- **Bounds.** Each table holds at most `MAX_TABLE_KEYS` keys a day; later ones are added to "Everything else". Days are deleted after `OUTCOME_RETENTION_DAYS` (180), twice the longest range, so each range has a period before it to compare with.
- **Storage.** `OutcomeStore` is the swappable interface; `JsonOutcomeStore` writes one `outcomes-YYYY-MM-DD.json` per day. A damaged file is moved aside and the day starts again. If today's file can't be read for another reason, nothing is counted until restart.
- **Left out**: staff, dev bots and names with no account. A fight with one of them in the party counts for no place or party, since they change its result, but still counts as time and XP for the others. What a group did together (`event`) counts unless everyone in it is left out. Guests from other worlds have no account, so they are left out.
- **Timed bosses** count as an encounter, but not toward the room and the zone they stood in, whose share of lost fights is about the usual monsters.

**Adding a counter**: add an id to `GAME_EVENTS` or `ITEM_OUTCOMES` in `shared/src/systems/OutcomeTypes.ts` and call the sink where the game accepts the action. Old files need no change.

`GET /api/admin/analytics/outcomes?days=7|30|90` returns the report (`OutcomeReport.ts`, a pure function):

- **Fight results**: won, wiped, stalled (a defeat with someone still standing), auto-retreated, ran. **Lost** is wiped plus stalled. A fight that is dropped or restarted without a result, such as one Autorun walks away from, isn't counted.
- **XP per hour** is fight XP divided by time in fights, so pauses and walking are left out. Quest and dungeon XP are listed apart. A rate needs `OUTCOME_MIN_PLAYERS` players; "players" is the most on any one day, because nobody is named across days.
- **Loss rates** need `OUTCOME_MIN_FIGHTS` fights, for places, parties and the Map tab's **Lost fights** layer alike.
- **Items** are counted by base item. Materials count as used when the job ends, so a cancelled job counts nothing. An enhanced item is the same item, neither used nor made. Gifts, trades and mail move an item and aren't counted, nor are the materials salvaging gives. **Ignored** gear was gained often and almost never put on (`IGNORED_ITEM`).
- **Market** (table `market`): units `listed` and `unsold` (taken down or run out), `sales`, and the `units` and `gold` of those, before the fee. It is keyed by the full item key, since an enhanced item has its own price, and its name in the report lists its gems and enchant; a teleport rune's leaves out its room. A sale with someone left out on either side isn't counted. **Average price** is gold divided by units, and needs `OUTCOME_MIN_SALES` sales in the period; each day's average is then shown however few sales it had, and is null on a day without any. Lowest, highest and middle prices aren't kept, because they can't be added up over a restart. Items past `MAX_TABLE_KEYS` are counted together and get no price. **Share that sold** is units sold out of units sold or come back, so lots still for sale don't count.
- **In bags** and **worn** are read live.
- **Gold** (`gold_*` in `GAME_EVENTS`, sorted by `GOLD_FLOWS`) is counted in one place: `PlayerSession.grantGold` and `deductGold` take a reason, and count what really moved, so gold lost to a full purse isn't counted. The reason is only a label. Tips, guild bank moves and Market sales pass between players and are left out of made, spent and net, but the Market's fee (`gold_market_fees`) is spent. Gold a guild room pays into a guild bank never passes a purse, so `GuildWar` counts it itself (`gold_guild_room_banks`), unless the whole guild is left out. The share costs took is spent less given back, out of made (`goldTakenOut`). An artisan is counted when paid, and a cancelled order as given back. Dice count the whole stake as spent and a win as given back. Before the reasons were split, "Gold spent in shops" also held artisans' fees. Gold in the mail counts when it is taken, as what it was (`MailboxEntry.goldReason`), and returned gold that is thrown away counts as spent (`gold_discarded`), except an artisan's refund, which was never counted as given back, and a dungeon pot's gold, which was never counted as made. Gold handed back at boot, before the recorder is attached, and master resets aren't counted.
- **Where all the gold is** (`goldHeld` in `analyticsSources.ts`) adds up purses, guild banks with what waits outside a full one, mailboxes, trades and commission tips, for every player however long ago they played. A guild bank counts unless the whole guild is left out. The purse of a suspended player isn't loaded, so it is missing. Only the total now is known; the net of each day shows which way it goes.
- **Purses, skills and parties now** (`LiveReport.ts`) are read live from characters who are online or connected in the range. Shares and percentiles need `OUTCOME_MIN_CHARACTERS`. A party with staff in it is left out.
- **Skills** count as put in or taken out only when the player does it, not when gear that gave the skill comes off. A skill is **ignored** when enough characters could equip it and none do. Attacks are left out.
- **Parties day by day** come from the `presence` table: once a minute, everyone connected adds a minute under their party's size. "Players online" counts each person once a day; as with fights, a restart starts that count again and the higher one is kept.

Moving a player to a new username by hand starts a new person here. A master reset doesn't clear analytics.
