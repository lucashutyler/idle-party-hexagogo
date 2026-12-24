# Travel between worlds

Two servers run by the same people can be linked. A player then visits the other world with their own character and comes back with what they earned there. Everything is in `server/src/worlds/`. Without `WORLD_LINKS` no call from outside is answered and nothing ticks, and without a world gate in the content nobody can leave.

**Home** is the world the player's account is in. The **host** is the world they visit. There they are a guest named `Ann.east`: their name, a dot and home's id. Usernames can't hold a dot, so a dotted name is always a guest (`isGuestName`). A guest has no account and no email address at the host.

The gate is a room with `worldGate: true` (see World gates in [content.md](content.md)). `node tools/dev-worlds.mjs` runs two linked worlds on this computer to try a trip out.

## What must always hold

1. One lock per player name on each server (`NameLock`), held by every step that changes a visit. `PUT` and `DELETE` also hold one for the visit's id, always taken first: a `DELETE` for an unknown id has no name to go by. It isn't re-entrant. Home holds it during a call to the host only for the one `PUT`; everything else goes out without it, or the two servers could wait for each other.
2. Disk first, live copy second. Nobody is brought into the game before the record that allows it is written. `VisitRecords` shows a change only once it is on disk, and never opens a visit again that is `home` or `ended`.
3. Only a signed answer is an answer. Everything else, a proxy's 502 included, means "no answer".
4. At most one open visit per name. One that home gave up stays `closing` until the host has confirmed that it dropped its copy, and until then home refuses a new visit to that world.
5. A guest's bag, queue, hires and mail belong to one visit. They are emptied when it ends and again at the next arrival.
6. Taking a player out of the game (`PlayerManager.takeOut`) is one synchronous step: check again, settle the fight, cancel deals, take the snapshot, remove.
7. From `landing` a trip only goes forward, except when the stored character is damaged.
8. One code path per step. Boot only decides who is restored; the tick finishes what was cut short with the functions a live trip uses.

## Settings

| `.env` | Meaning |
|---|---|
| `WORLD_ID` | 1 to 8 lowercase letters or digits. Part of every guest's name, so it must never change |
| `SERVER_NAME` | What players of the other world read. Required with links |
| `WORLD_LINKS` | JSON list of `{"id", "name", "url", "secret"}`. The secret has at least 32 characters and is the same on both sides |
| `WORLD_GUEST_LIMIT` | Guests at one time, 100 by default |

`readLinkSettings` switches every link off, logs why and tells staff when a value is malformed, an id is used twice, an address isn't https (http only on this machine), the server is a staging server, or a link has this server's own host name. Cookies ignore ports, so two worlds on one host would sign each other out.

A world whose link was removed counts as silent from the start of the server, so its visitors can still come back. The tick runs without links as long as a visit is open.

## Records

`data/world-visits/visits.json` (see [persistence.md](persistence.md)):

- **At home:** `leaving` → `away` → `landing` → `home`, or straight to `home` when there is nothing to lay over the frozen save. `ending` says why it ended.
- **At the host:** `here` → `returning` → `ended`. An arrival is only held in memory: if the host stops before `here`, home got no answer and has written the visit off.

Finished records are kept 90 days and a character that was sent home 7 days. A guest's save is deleted with their last record.

## Calls

`linkRoutes.ts` serves `/api/link`, mounted before anything that reads bodies, sessions or cookies. The signature is checked before the body is read, then the body against its signed hash. Every call is safe to repeat, so there is no list of used ones. An address may send 60 unsigned calls a minute. An answer is always 200 and signed; "no answer" is an unsigned 503.

| Call | From | Meaning |
|---|---|---|
| `GET /status` | either | Name, game version, schema version, known saved fields, content hashes (`contentHashes.ts`: of the content as an export would carry it, so leftover fields of an older game don't count), players online, `full` |
| `PUT /visits/:id` | home | Here is the player. `here` and a pass, or `refused` |
| `GET /visits/:id` | either | How the other side sees the visit |
| `POST /visits/:id/pass` | home | A new pass for the player's browser |
| `POST /visits/:id/recall` | home | Send them back. Answers at once and works after |
| `DELETE /visits/:id` | home | Home has written the visit off. An unknown id is remembered, so a late `PUT` is refused |
| `POST /visits/:id/check-in` | host | The latest copy, every 10 minutes. `ok`, or `over` |
| `POST /visits/:id/return` | host | The player comes home. `landed`, `over`, or `unreadable` |

Up to 512 KB go out and 960 KB come back, because a character may grow abroad and some proxies stop at 1 MB.

## A trip

**Leaving** (`AwayTrips.leave`). Checks, `takeOut`, the save proved to be on disk, `leaving`, `PUT`, `away`. Then every tab gets `world_travel` with the address and is closed with 4011. After any other answer, or none in 10 seconds, the visit ends as `home` and `closing`, and the player is back as they were.

**Arriving** (`GuestStays.arrive`). A signed `PUT` proves that home has the player, so an older visit of that name is over. The character is laid over the guest's save by the field rules in persistence.md. The guest starts in the room at the gate's address, or in the starting room, and plays on before their browser arrives. Blocks come along and are never carried back. `blocksBrought` lists the ones that came from home, so a block lifted at home is gone at the next arrival, while one made at the host stays there.

**Coming home** (`GuestStays.sendHome`). Asks home for its status first, so a guest isn't frozen for a home that is down or older. Then the character with its untaken mail is written, then `returning`, then `POST return`, repeated every tick. A missing answer never brings the guest back into the game: home may already have them. `landed` is answered as soon as the character is on home's disk.

**Coming home without the host.** Once a world hasn't answered for 10 minutes the player may give up on it (`abandon`). They land from the last check-in, or as they left. The same happens by itself when the host no longer knows the visit (`lost`), and for a suspended player. A host that has neither the sent character nor a save left ends the visit, which home then takes for lost.

**By itself** a guest goes home after 7 days without playing, and when the contents of the two worlds have differed for 24 hours. Both wait for a dungeon to end. A refused guest is sent home with every tick until home takes them, dungeon or not.

**Tick**, every 30 seconds and first once the server listens: finishes open trips, repeats `DELETE`s and call backs, asks for statuses once a minute, asks about players not heard of for 15 minutes, sends check-ins.

## The doors

`Visits.isBarred(name)` is true for a player of this world who is leaving, away or landing, and for a guest without a visit in `here`. Asked by:

- `PlayerManager.login`, before it registers the connection and again after its wait (`PlayerBarredError`, closed with 4011);
- the restore at boot, which keeps an away player's save in `AwayPlayers` instead;
- the WebSocket upgrade: a guest's session must hold the id of the open visit, else 401. On the way home it still does, and `login` then closes with 4011;
- every message;
- `endStaleVisits`, which ends the session of a guest whose visit is over.

`bringIn` throws when the player is already in the game.

## Home while a player is away

`AwayPlayers` holds the frozen saves. Before each save pass and before landing, inbox, friends and friend requests are copied into them. Notification choices, push addresses, blocks and privacy are read from there.

- Gifts and rewards wait in the mailbox. A guild war fighter who is away gets their share by mail, and prizes wait as for anyone offline.
- Trades, friend requests, commissions, home and party invites, and direct messages are refused: "Ann is away. Try again when they're back." A blocked player reads the same words, because everyone may see who is away and other words would tell them of the block. Guild chat isn't kept for them, but a line that is taken down goes from their chat too.
- Their home stays open to those they let in. `Homes` shows a copy of the home in the frozen save, which stays as it is.
- Only friends and guildmates who may see where the player is read the world's name. Everyone else reads "Away".
- An away player holds their place in a full world, and counts in the guild finder, for staff and in analytics with the class and level they left with.
- A rename of someone else is written into the frozen save. An away player and a guest can't be renamed. What visits still lack is under Renames in [social.md](social.md).

## Guests

`GUEST_RULES` (`guestRules.ts`) has a rule for every message, checked in `index.ts` right after the intake. A new message doesn't compile until it has one. `silent` is for what the page sends by itself. The words are in `GUEST_REFUSALS` (shared), and the error code is `world_refused`.

Players of the host are refused in the other direction, by the systems themselves: no trades, gifts, commissions, friend requests or guild invites for a guest, and no arena team with one. `findPlayer` finds a guest for direct messages, the player list and reports.

A guest's XP counts for no guild or season, and nothing of theirs is in analytics. A dungeon clear with guests goes on the record boards for the others who were there: the guests aren't named, but the damage they took counts. Staff can tell guests things but not give them any (`StaffAudiences.canBeTold` and `canReceive`).

## Screens

All words are under `worlds.` in `client/src/i18n/en.ts`. Say "world gate", never "portal", and name the world instead of "home".

- **World gate** (`GateWindow.ts`): opens from the 🌐 chip of the party's room. It asks for `worlds` on opening and every 15 seconds. A row has a button only while the world is open; the server writes why it is closed. The confirm window says what comes along, and mentions trades and Market items only when `hasDeals` is set. A guest gets a way home here instead. `/api/world` leaves `worldGate` out on a server without links, so there the chip, the map icon, the Help topic and the notification setting are gone too.
- **Leaving**: `GameClient` keeps the address of `world_travel` and reports close code 4011 through `onAway`. Only the page that asked goes there, because the pass works once; the player's other pages show the away page. A guest's pages all go to their own world.
- **Arriving** (`VisitScreen.ts`, `/visit#<pass>`): takes the pass out of the address at once, asks whose it is and signs in only on a tap, because that ends another sign-in on the device. A used pass goes straight in when this browser already is a guest.
- **Away page** (`AwayScreen.ts`): asks `GET /api/worlds/away` every 5 seconds, every 2 while the player is on the way, and starts the game once the answer is null. `awayView` picks the words and buttons from `AwayStatus`.
- **Bar** (`visiting.ts`): on every screen of a visit, in the place of the test server's bar, which has no links. Hidden while staff view the player.
- **What guests can't do**: `guestOff(kind)` marks the control and `installGuestGuard` answers a tap on it with the words from `GUEST_REFUSALS`. New controls for a message that `GUEST_RULES` refuses need it too, and a page that would send such a message by itself asks `guestRefusal(kind)` first. The guild tab shows only the words.
- The browser remembers the last world a guest came from (`visitedFrom` in local storage), for the way back on the sign-in and offline pages. Signing in with an account of that world forgets it.
- **Refusals** show in the gate's window while it is open, and as a toast otherwise (`showTripRefusals`), because a world can refuse long after the window was closed.
- **A visit that ends while its page is offline** leaves a sign-in the server refuses without a reason. `watchVisit` asks for the session after each lost or failed connection and goes home once it is no guest's any more.
- **Names**: `playerNameHtml` splits off a guest's world. Names wrap, and where only one line fits the part before the world is cut. A profile says "Visiting from Eastmarch" for a guest, and "Visiting Westmarch" or "Away" for a player who is away.

## Staff, reset, shutdown

- `GET /api/admin/worlds`, on the World Manager's **Worlds** page, shows links and what is wrong with them, guests, players away and damaged files. Staff can send a guest home, also for good (then the answer's `note` says what still keeps them here), call a player back, and end a visit to a world that has been silent for 10 minutes.
- Suspending a player who is away sends for them until they are back, dungeon or not. The tick goes by the suspension itself, so a call back that was never written loses nothing. A warning reaches them as a notice. A guest has no account to suspend. They land in their save and stay out of the game.
- A master reset first ends every visit in both directions, and stops with nothing reset when a record can't be written. Guests go first, with everything, whether home answers or not. Then the players away come back with the last check-in, so a reset that fails costs them minutes at most.
- On shutdown nothing new starts, calls get no answer, and steps under way, a master reset included, have 10 seconds to finish before the last save.

## Tests

`Visits.test.ts` runs two worlds with files that outlive their process and stops one of them before and after every write and every call, once and twice in a row. `worldRoutes.test.ts` drives the routes for staff and away players. `WorldServers.test.ts` runs two real server processes and kills both during a visit. `e2e/tests/worlds.spec.ts` makes the trip there and back in a browser between two worlds of its own.
