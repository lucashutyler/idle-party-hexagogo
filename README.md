# Idle Party RPG

**Play now at [play.idlepartyrpg.com](https://play.idlepartyrpg.com)**

An idle multiplayer RPG on a hexagonal world map. Characters fight, move, and progress whether you're online or not. Party up with other players — every class is stronger together.

## Contributing

Read [AGENTS.md](AGENTS.md) before making changes. It contains the shared project rules, including the patch notes and game version requirements. Claude imports this file through `CLAUDE.md`. For tools that do not load either file automatically, include `AGENTS.md` in the task context.

## Quick Start (Development)

**macOS / Linux:**
```bash
bash setup-dev.sh    # validates node 20+, npm, git — then installs + builds
npm run dev          # starts client (:3000) + server (:3001) with hot reload
```

**Windows (PowerShell):**
```powershell
.\setup-dev.ps1      # validates node 20+, npm, git — then installs + builds
npm run dev
```

**Manual alternative:**
```bash
npm install
npm run build        # build shared types first (required before first dev run)
npm run dev
```

In dev mode, email verification is instant — enter any email, choose "Email me a sign-in code", pick a username, and you're in.

## Production Setup

On an Ubuntu/Debian server with nginx and git already installed.

**Install Node.js 22 LTS** (system-wide via [NodeSource](https://github.com/nodesource/distributions) — do not use nvm on servers):

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

**Run the setup script:**

```bash
sudo bash setup-prod.sh
```

The script will:
1. Validate that node (22+), npm, nginx, and git are installed
2. Prompt for instance name, domain, session secret, AWS SES credentials, and other config
3. Clone the repo to `/opt/idle-party-rpg` and build
4. Install and start a systemd service (`idle-party-rpg`)
5. Configure nginx as a reverse proxy with WebSocket support
6. Optionally issue a Let's Encrypt certificate with certbot — skip it if TLS
   terminates upstream (e.g. behind the Cloudflare proxy). Use `--certbot` /
   `--no-certbot` to answer that up front.

### Running Multiple Instances

Several independent games can share one server, each on its own domain. Pass
`--instance NAME` to install a sibling alongside the primary:

```bash
sudo bash setup-prod.sh --instance game2
```

Every instance gets its own install directory, `.env`, `data/` folder, systemd
unit, and nginx site — so players, accounts, and CMS content are fully separate:

| | Primary | `--instance game2` |
|---|---|---|
| Install dir | `/opt/idle-party-rpg` | `/opt/idle-party-rpg-game2` |
| Service | `idle-party-rpg` | `idle-party-rpg-game2` |
| nginx site | `ipr-site.conf` | `ipr-site-game2.conf` |
| Game data | `/opt/idle-party-rpg/data/` | `/opt/idle-party-rpg-game2/data/` |

The install directory name is the source of truth — `deploy/sync-nginx.sh` and the
deploy workflow both derive the service and nginx site names from it, so nothing
else needs configuring.

Each instance needs its own `PORT` (the script scans sibling installs, suggests
the next free one, and refuses a collision) and its own `APP_URL`, which drives
both sign-in email links and the CORS origin. `SESSION_SECRET` should be distinct
per instance. The SES credentials can be shared. Note that sign-in emails are
branded "Idle Party RPG" regardless of instance — only the link URL differs.

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `PORT` | Server port (default: 3001) | No |
| `SESSION_SECRET` | Signs the sign-in cookie | Yes |
| `SESSION_SECRET_PREVIOUS` | The secret before this one, while you replace it, so nobody is signed out. Remove it after 30 days (see `docs/architecture/auth.md` → Session rotation) | No |
| `APP_URL` | Public URL (e.g. `https://play.hexagogo.com`) | Yes |
| `AWS_ACCESS_KEY_ID` | AWS credentials for SES | Yes |
| `AWS_SECRET_ACCESS_KEY` | AWS credentials for SES | Yes |
| `AWS_REGION` | AWS region (default: us-east-1) | No |
| `SES_FROM_EMAIL` | Email sender address | Yes |
| `NOTIFICATION_EMAILS_PER_DAY` | The most notification emails sent in 24 hours, to all players together (default: 1000). `0` turns them off. Sign-in codes are never counted or held back | No |
| `SES_NOTIFICATION_CONFIG_SET` | SES configuration set used for notification emails only | No |
| `SES_SNS_TOPIC_ARN` | SNS topic that SES reports bounces and spam complaints to | No |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Keys for push notifications (`npx web-push generate-vapid-keys`) and a `mailto:` address for push services to reach you. Without them push shows as not set up | No |
| `ADMIN_EMAILS` | Comma-separated emails that are automatically **super admins** — the bootstrap set for the World Manager. Super admins grant `admin`/`superadmin` to everyone else from the dashboard. | Yes |
| `CONTENT_LINK_NAME`, `CONTENT_LINK_URL`, `CONTENT_LINK_TOKEN` | Another server to bring content versions from (see [Move content between servers](#move-content-between-servers)) | No |
| `INVITE_ONLY` | `true` restricts sign-in to admins, the admin-managed invite list and new players with a player's invite link | No |

### Notification emails and push

All of this is optional. Push and email are off for every player until they turn them on, and if you skip a step here, only what that step adds is missing. Restart the service after changing `.env`.

**Unsubscribe button in mail apps.** Every notification email has unsubscribe links in its text, with nothing to set up. For mail apps to show their own unsubscribe button too, the AWS user needs `ses:SendRawEmail` as well as `ses:SendEmail`. Without it the log says so once and emails go out without the button.

**Bounces and spam complaints.** Set this up so the game stops mailing addresses that fail or complain. Without it the game keeps trying them, which can hurt the sender your sign-in codes share.

1. In Amazon SNS, in the same region as SES, create a **Standard** topic and copy its ARN.
2. In `.env`, set `SES_SNS_TOPIC_ARN` to that ARN and restart. The game only listens to that topic.
3. In SES, create a configuration set. Turn on its own suppression list settings and choose no reasons, so a complaint about a notification doesn't also put the address on your account's suppression list, where sign-in codes would stop too.
4. Add an event destination to it: hard bounces and complaints, to the SNS topic.
5. Set `SES_NOTIFICATION_CONFIG_SET` to its name and restart. If the name is wrong, notification emails fail and the log says why; sign-in codes don't use it.
6. In SNS, add an **HTTPS** subscription to the topic with the endpoint `https://<your domain>/api/email/ses-events`. Leave raw message delivery off. The game confirms it by itself, and the subscription then shows as Confirmed.

If Cloudflare or another proxy challenges visitors, let `/api/email/` through: Amazon and mail apps can't answer a challenge.

**Several instances** can share one topic. Give each its own subscription.

**Push on iPhone and iPad** works only for a game opened from the Home Screen, on iOS 16.4 or newer: in Safari tap Share, then Add to Home Screen, open the game from the new icon, sign in and turn push on under Settings → Notifications. The game tells players this in the same place.

### After Setup

```bash
sudo systemctl status idle-party-rpg   # check service
journalctl -u idle-party-rpg -f        # follow logs
```

For a named instance, append the instance name to the unit
(`systemctl status idle-party-rpg-game2`).

Every start copies the content files, the version manifest and the accounts file
into `data/boot-backups/<time>/` when they changed since the last copy (the newest
10 are kept). If a data file is damaged, the service refuses to start and the
log names the file; see
`docs/architecture/persistence.md` → Damaged data files for how to restore it.

If you skipped certbot, point the domain at the server and terminate TLS upstream.
With Cloudflare: an A record for the domain with the proxy enabled, SSL/TLS mode
**Full**, and **WebSockets** enabled under Network (the game runs over a WS
connection). nginx serves plain HTTP on `:80` behind the proxy.

## Auto-Deploy

Pushes to `main` automatically deploy via GitHub Actions. The workflow SSHs into the server, then for **every** instance it finds under `/opt/idle-party-rpg*` it pulls the latest code, builds, syncs nginx, and restarts that instance's service. A new instance is picked up automatically — no workflow change needed. If one instance fails, the rest still deploy and the job reports the failure at the end.

### Test server

`sudo ./setup-prod.sh --staging` installs a test server beside or instead of a live one, on the `staging` branch. Add `--no-nginx` when a tunnel connects straight to the game's port. It sets `SERVER_ROLE=staging`, which shows a "Test server" bar, tells search engines to stay away, turns notification emails off, and lets any email address sign in at once with no email sent, as on localhost. Never put real player data on it: the script refuses a folder that already holds a game that isn't a test server.

The super admin is the made-up `ADMIN_EMAILS` address in its `.env`. Treat it like a password: anyone who types it is an admin there.

Pushes to `staging` don't run the deploy workflow. Update the server from a timer that fetches the branch, runs `npm ci`, `deploy/client-release.sh build` and `activate`, and restarts the service.

### Move content between servers

In the World Manager, **Versions** can export a version to a file and import one as a draft. To bring versions straight from another server, such as a test server:

1. On the other server, open **API Tokens** and make a token that allows **Only reading published versions**.
2. In this server's `.env`, set `CONTENT_LINK_NAME`, `CONTENT_LINK_URL` (https) and `CONTENT_LINK_TOKEN`, then restart it.
3. **Bring from &lt;name&gt;** appears on the Versions page. The version arrives as a draft; publish and deploy it as usual.

Never put a full token, or any token of the live server, on a test server.

Behind nginx, files over 1 MB need `client_max_body_size 20m;` in the `server` block. New sites have it. Sites that certbot changed are not updated by the deploy, so add it there once by hand and reload nginx. Bringing a version from a linked server doesn't need it.

### Client releases and rollback

On servers, `client/dist` is a symlink into `client/releases/`. `deploy/client-release.sh build` makes a new release beside the live one, and `activate` switches the link in one step just before the restart, so a failed build leaves the running client untouched. A new release also carries the previous build's hashed files for pages that are already open. The newest five are kept.

To put an earlier client back without a rebuild:

```bash
cd /opt/idle-party-rpg
bash deploy/client-release.sh list
bash deploy/client-release.sh activate <release>
```

This changes the client only; the server keeps running the deployed commit. Don't run `npm run build` on a server: it would rebuild inside the live release.

**Required GitHub Secrets** (Settings → Secrets and variables → Actions):

| Secret | Value |
|--------|-------|
| `SSH_HOST` | Server IP or hostname |
| `SSH_USER` | `idlerpg` (created by setup script) |
| `SSH_KEY` | Private SSH key for `idlerpg` user |

## Commands

| Command | Description |
|---------|-------------|
| `npm run dev` | Start client (:3000) + server (:3001) concurrently with hot reload |
| `npm run dev:client` | Client dev server only |
| `npm run dev:server` | Game server only (tsx watch) |
| `npm run build` | Build all packages: shared → client → server |
| `npm start` | Run production server (must `npm run build` first) |
| `npm run test` | Run all tests (vitest) |
| `npm run test:e2e` | Browser and accessibility tests at phone, 320px and desktop sizes (run `npx playwright install chromium` once first) |
| `npm run typecheck` | Type-check all packages (`tsc --build`) |

> **Note:** `npm run build` must be run at least once before `npm run dev` on a fresh clone.
> The shared package compiles to `shared/dist/` which the server needs at startup.
> After the first build, `npm run dev` handles everything with hot reload.

## Architecture

```
shared/           Pure logic, types, seed data — compiled first, used by client + server
client/           Vanilla TS web client — three.js world map, DOM UI, mobile-friendly, admin dashboard
server/           Node.js game server — persistent 24/7 game state, auth, WebSocket, ContentStore
data/             Runtime JSON content files (monsters, items, zones, world map — auto-seeded)
```

TypeScript throughout. Vite for client bundling. Express + ws for the server.

## Content Versioning

Admin content changes (monsters, items, zones, world map tiles) go through a **draft → publish → deploy** pipeline managed from the Versions tab in the World Manager admin panel. Edits are made freely against a draft version — nothing affects the live game until the admin explicitly publishes and deploys.

Publishing a draft creates an **immutable snapshot** of all content at that point in time. Published versions cannot be edited; to make further changes the admin creates a new draft. This gives a clear history of every content release and makes rollbacks straightforward.

**Deploying** a published version swaps it into the live game. The server hot-reloads the new content so players see updated zones, monsters, and rooms without a restart. If a deployed version removes rooms that players are currently standing in, or locks them or seals them off, those players' parties are moved to the starting room. The Versions tab shows what a version changes, checks a draft for problems, and can deploy a published version at a set time.

## Roadmap

### World Map
- [x] Hex grid with cube coordinates
- [x] A* pathfinding
- [x] Room unlocking on victory (fog of war)
- [x] Camera zoom/pan
- [x] Data-driven content (ContentStore: monsters, items, zones, world in JSON files)
- [x] Server-driven map state (per-player fog of war, room names, room discovery)
- [x] Multiple regions/zones with border transitions
- [x] Multi-map / interior maps (rooms link to a room on another map via a transition; one HexGrid per map; admin authoring)
- [x] World view: zoom out past the map to see every map you have found, and pick one to look at
- [x] Map select (a Maps button lists every map with a found room; view one, tap its rooms and send the party there)
- [x] Routes through doors and across maps (Go plans through the doors the party has found, asks first when hires would stay behind or there is no known way back, re-checks each door on the way, and survives restarts)
- [x] Room entry requirements (gate a room or a map transition on an equipped item, a minimum level, and/or completed quests — every party member must qualify)
- [x] Room actions on explored rooms (map markers for NPCs, shops, dungeon entrances and travel points; hover tooltip lists them, the monsters you have met there and a player count; NPCs marked with a green `!` for a new quest or a gold `?` for one ready to hand in)
- [x] Room status panel for the current room (desktop card / mobile chips that talk, shop, enter or travel directly; a travel chip confirms first on phones)
- [x] Room sheet (tap a room for its name, actions, forecast and Go; tap it again to go)
- [x] Lock preview (padlocks on rooms and exits the party would be refused, in zones the player knows; the room sheet lists what is missing and withholds Go; rooms beyond a door say how many doors, or that no way is known yet)
- [x] Lock card (the server's account of a locked room, door or room on the way: each requirement with a tick or a cross per party member, the viewer's next quest step with Walk there, Show on map or Quest Log, and Remove for missing members; stays until the sheet closes; a locked door of the party's room opens it as a dialog)
- [x] Every travel refusal shown (coded refusals for moves, Stop, Autorun, doors and leaving a dungeon; Go keeps the sheet open until the party sets off or the server says why; a locked room names the members it waits on and whether they're online)
- [x] Rooms found per region on Hero > Stats
- [x] Terrain, fog and art layers (procedural terrain from room-type colours, separate fog, room art loaded near the view)
- [x] Follow camera, route line and route chip with Stop, zone labels, zoom-based detail levels
- [x] Stop here — tap your own room mid-route to stop (or walk back if you've already left it)

### Combat
Real-time auto-battle on a timeline: every combatant acts on its own timer (every few seconds, at a speed set by its class or monster), skills are cards with charge, recovery and cast times in seconds, and the server streams the fight to clients as events plus periodic snapshots. Party combat is shared — all members fight the same monsters together on a 3x3 grid with position-based targeting. Combat ends when all monsters die (victory) or all players reach 0 HP (defeat). Encounters are zone-aware — each zone defines its own encounter table.
- [x] Auto-battle state machine (server-authoritative, always fighting)
- [x] Victory/defeat outcomes with brief result/celebration pause
- [x] Server-side combat resolution (clients receive updates)
- [x] HP-based combat (party/monster health pools)
- [x] Real-time timeline combat (per-unit action timers, status pulses, stuns in seconds, stalemate guard)
- [x] Skill cards — Basic attack / Action / Instant / Passive, charge, recovery and cast times in seconds, a class Attack skill, a per-player priority list, triggers (Intercept, Shield Slam, Cure, Mending react instantly)
- [x] Telegraphed enemy spellcasts that can be interrupted (stuns, Dispel, Drumroll); seed casters (goblin shaman, bandit cutthroat)
- [x] Monster definitions (zone-aware encounter system)
- [x] Class-based combat (5 classes: Knight, Archer, Priest, Mage, Bard — weak solo, strong in party)
- [x] Difficulty scaling (zone-based encounters with per-zone difficulty)
- [x] Loot/rewards system (item drops, inventory, equipment with combat bonuses)
- [x] Level-relative scaling (armour/resist ratings against the attacker's level, level-gap multiplier, every hit ≥ 1, ramp caps) — only for monsters with an authored level
- [x] Monster levels and tiers (trash / elite / boss / raid), boss enrage, level-difference XP, stat templates (`suggestMonsterStats`)
- [x] Monster skill catalog: area hits in every damage type, telegraphed single-target hits, bleeds, venoms and plagues, class-targeted stuns, group heals and a stacking self-buff that Dispel strips
- [x] XP pay rule in one shared function: party share by bodies, level gap read on the member and the highest human, starter zones, dungeon floor XP and coin factors, and only the roster in a fight is paid
- [x] Party buffs that count different classes or the strongest copy, and same-class damage skills
- [x] Win forecasts (Monte Carlo sims on the server, time-sliced; rooms, dungeons and live boss fights, with reasons)
- [x] Overworld auto-retreat (skip or leave rooms the forecast says you'll lose; off / 25 / 40 / 60 %, default 25 %; back through a door with a way back, 20 s after arriving, when nowhere nearby is safe and the party has no hires)
- [x] Autorun (party-wide toggle: walks a room every second while traveling; owners and leaders switch it)
- [x] Kill mastery + bestiary (per-monster ranks, up to +10 % against that monster)
- [x] Codex (each player's record of the monsters, items, rooms and shops they've discovered, with drops seen, where monsters live, fights known per room, links between entries and travel to a room; opened from Settings and from item, monster, room and quest links)
- [x] Help (Settings: a short guide to how the game works, one topic open at a time)
- [x] "While you were away" recap (toast or story modal of what happened while the game was hidden, with quests ready to turn in, the next main-story step and how many items full bags left behind)
- [x] "Now open" journal lines, recap moments and banner when a quest turn-in or level-up opens a locked room or door the player has found
- [x] Room level labels (the room sheet and travel buttons show the monsters' authored level band, red with ⚠ when it is far above the party, and a door to such a room asks first)
- [x] Content lab (`tools/content-lab`): measures a content export on the old and new engines and reworks it to pacing targets
- [ ] Class-relative difficulty (level scaling does not equalise the classes — glass cannons fall off sooner above their level)

### Characters & Parties
- [x] Party entity with movement
- [x] Individual character creation (one per player, class selection on first login)
- [x] Character stats (HP + base damage scale linearly per class — no STR/INT/etc., no stat allocation on level-up)
- [x] XP and leveling system (`floor(18000 * L^1.2 * 1.06^L)` XP to next level)
- [x] Hero tab (Gear: equipped gear, inventory, mailbox and trades; Skills: skill loadout and priority list; Stats: stats, XP numbers, bestiary)
- [x] Loadouts (up to 5 saved sets of gear, skills and skill priority; switch from Hero > Gear or Skills)
- [x] Class system (5 classes: Knight, Archer, Priest, Mage, Bard — weak solo, strong together)
- [x] Damage types (physical/magical/holy; Knight Guard rates against physical, Priest Bless against magical and holy)
- [x] Elements (fire, cold, nature and dark as kinds of magical damage; skills and monsters can deal them, monsters can be weak to them, gear, gems, sets and elixirs can resist them; duels too)
- [x] Henchmen (hireable NPCs for solo players; they wait at a dungeon's entrance while the party runs it, and have a level limit against the party's highest human)
- [x] Party formation and management (always in a party, join, leave, kick, 3x3 grid, max 5 members)
- [x] Party roles (owner > leader > member, promote/demote, transfer ownership)
- [x] Party movement (owner/leader controls unified group movement)
- [x] Shared party combat (all members fight together, grid-based targeting)
- [x] Party combat rewards (XP, gold, loot per member on victory)

### Social
- [x] Party tab with segments (Party / People / Guild): a party hub with seats, location and everything waiting on you; chat is docked in the shell, not part of it
- [x] People: one directory with search and Here / Online / Friends / Guild / Recent / Wants a party / All, one-tap Invite or Ask to join
- [x] Leaderboard (Settings, or the trophy in People): all players with rank numbers, search, sort, filter
- [x] Friends system (request-based two-way: send/accept/decline/revoke, auto-accept cross-requests)
- [x] Invite links: a personal link that signs a new player up, also on an invite-only server, makes them the inviter's friend and brings them into the party after the tutorial; Invite a friend on the Party tab to make, share, copy and take back links
- [x] Guild system (create at level 5+, leave, invites the target accepts or declines and that last 7 days, leaders can remove members)
- [x] Guild ranks (Leader, Officer, Member, Recruit) with permissions the leader sets, and leadership handover
- [x] Guild message of the day and description
- [x] Guild tags beside player names
- [x] Guild log (joins, departures, removals, rank changes and edits) with filters
- [x] Guild finder (search and filters by size, activity and focus) and applications from it or from a player's profile
- [x] Guild chat moderation (mutes for a set time or until lifted, removing messages)
- [x] Repeated messages and links refused in public chat, with short waits; staff see the count
- [x] Guild bank (shared items and gold, daily limits per rank, history)
- [x] Guild events (planned dates members answer, with a reminder)
- [x] Guild achievements
- [x] Weekly guild leaderboard (XP and dungeons cleared, with last week's winners)
- [x] Chat system (unified timeline, 7 channels: Room/Zone/Party/Guild/Global/DM/Server, per-user persistent history, timestamps, clickable senders + channel tags, All/Party/Guild/DMs tabs, channel filters, DM threads)
- [x] Chat history kept per channel group (DMs, party and guild, public), so private messages stay however busy public chat is
- [x] Chat send limits per player (and a slower pace for global chat), friend request limits, and text direction controls removed from chat
- [x] Names that look like game staff are reserved
- [x] User blocking (hidden on the client)
- [x] Privacy settings: who can message you or send friend requests, and whether friends and guildmates see where you are; messages from strangers wait as quiet requests to accept, decline or block
- [x] Emoji reactions on chat messages
- [x] Where friends and guildmates are, naming only places you have found
- [x] Players you partied with lately, players who want a party, and a "Form a party?" offer for lone players in the same room
- [x] Unread message indicators
- [x] Chat strip keeps an unread line from another player over server notices, shows your own message after you send one, and marks mentions of your name in gold
- [x] Social badge notifications (nav dot + segment counts for friend requests, party invites and guild invites; unread count on the chat strip and rail)
- [x] Report a player, with an admin queue to dismiss, warn or suspend, or clear a guild's tag, message or description
- [x] User popup menu (click username → Chat, Guild Invite, Friend, Party Invite, Trade, Gift, Block; a bottom sheet on phones)
- [x] Party invites anywhere: an on-screen invite card with Join / Decline / Later, anyone invitable from any room, invites that survive moving and restarts and last 24 hours
- [x] Travel to join: accepting from another room sends your party to the inviting party, following it if it moves, and you join on arrival; one invite out per member; owners and leaders take invites back
- [x] Ask to join a party; auto-accept invites and requests to join, by player, friends, guild or everyone
- [x] Pick up: say yes to a request (or use an invite out they'll take) and take the party to the player, who joins on arrival; Go to a player from their profile, following them until the party reaches their room
- [x] Leader prompt: the owner and leaders are asked once per joiner whether they may move the party too
- [x] Class icons next to usernames everywhere
- [x] XP gauge on Hero › Stats: XP/hr in the current room from what its fights pay and the room forecast blended with fights seen, time to the next level, "this run so far" in a dungeon, plus the reset counter
- [x] Rooms whose fights pay no XP say so in the room sheet

### Notifications
- [x] Pluggable notification framework (category registry, per-user channel preferences, capped persisted inbox, save/restore)
- [x] Channel drivers: in-app (live toast + inbox), browser push (Web Push/VAPID), email (via SES)
- [x] Party notifications (invite received, kicked, promoted, demoted, ownership transferred, member joined/left)
- [x] DM notifications (suppressed while actively viewing that conversation)
- [x] Friend-request notifications (received + accepted)
- [x] Guild notifications (invite received, application received or answered, removed from guild, new leader, promoted, demoted, muted, achievement earned, event reminder)
- [x] Repeat friend requests and party or guild invites from the same sender notify once per window
- [x] Notification preferences UI (category × channel grid, per-channel kill switch, enable/disable all)
- [x] In-app notification bell (dropdown inbox, unread badge, live toasts, ended party invites marked as ended)
- [x] Quiet hours (push and email held back between two times in the player's time zone, everything still in the bell)
- [x] Hourly or daily summaries for push and email, kept through a restart and without what was already read
- [x] Unsubscribe links, email limits, and no more mail to addresses that bounce or complain
- [x] Tapping a push opens the screen it is about; Home Screen steps for push on iPhone and iPad
- [x] World event news as its own notification, a few times a day at most
- [x] A notice when a world event starts, once per start, within the same daily limit
- [ ] Notices for timed bosses (needs timed bosses)
- [ ] Weekly stats summary by email (monsters defeated, XP, items)
- [x] Tab title shows new messages and invites while the game is in a background tab
- [x] PWA scaffolding (installable manifest, service worker, offline app-shell caching)
- [x] Guild room notifications (picked for a team, rooms won, kept and lost, how your team did)
- [ ] SMS / Discord channel drivers

### Towns & Economy
- [ ] Town interactions (shops, inns, etc.)
- [ ] Currency system
- [x] Item/equipment system (4 items, 4 equip slots, inventory with stacking)
- [x] Trading between players (asynchronous trades of items and gold, the gold held by the trade until it is done or called off, no same-room requirement, persists across server restarts, per-trade confirm nonce)
- [x] Gifts of items and gold (mailbox-based, accept/deny, declined gifts return to sender, and so do gifts not opened in 30 days)

### Crafting
- [x] Crafting framework (per-player FIFO queue, materials reserved at queue time, offline progression, save/restore)
- [x] Recipe definitions in `data/recipes.json` (one starter recipe per class + one shared recipe + Mage potion)
- [x] Per-class crafting skill (Smithing/Fletching/Inscription/Alchemy/Tinkering) with XP per craft, no level cap
- [x] Admin Recipes tab (full CRUD without editing JSON)
- [x] Mage alchemy starter recipe + consumable item type
- [x] Boosters: elixirs that raise the drinker's XP and coins and the party's drops for a while, each with a limit
- [x] Consumables: a potion belt drunk automatically in combat (heal, cure, revive) and timed one-class elixirs
- [x] Recipes learned from dropped scrolls or quest rewards
- [x] Harvest nodes on tile types and rooms: gather materials by hand, with a wait per player
- [x] Craft success chance by craft level; a failure uses up materials, never equipment
- [x] Cross-class enhancements: upgrades (+1 to +3) by material, sockets and gems, enchants, all as enhanced item copies
- [x] Commissions (ask a party member, friend or guildmate to work on your item; escrow, tips, auto return) and town artisans in shops
- [ ] Class-specific multi-tier recipe trees

### Quests
- [x] Quest system framework (NPC-offered, accept/turn-in flow, server-tracked progress, save/restore)
- [x] Quest types (kill, collect, visit, hunt by monster list, tier or zone, dungeon clear)
- [x] Staged quests (ordered steps behind one accept and one turn-in), party rules on kills (minimum players, no hired fighters), abandon a quest
- [x] Open-a-screen quest steps (Help, the Codex, the Quest Log and the main screens; they count only when the player opens the screen)
- [x] Level limits (XP pauses at a level until a main-story quest is turned in; the Battle screen, Quest Log, Hero screen and away recap name the quest)
- [x] Quest rewards (XP, gold, item)
- [x] Quest scope (solo party only OR party-shared), prerequisites, weekly-repeatable
- [x] Quest log (utility strip or rail: who has new quests for you, active quests with ready-to-turn-in first and where to turn them in, rows that take you to the room, progress bars; completed quests behind a toggle)
- [x] Quest chains (finished steps and "More to come" on each quest's card, and what a turn-in opened; a quest or giver not found yet is never named)
- [x] Quest discovery (green `!` on NPCs with a quest you can take, quest destinations outlined on the map, objectives name rooms instead of coordinates)
- [x] Quest popup feedback (Accept / Turn In show progress and the reason for any refusal)
- [x] Main story guide (main-story quests pinned in gold in the Quest Log with the next step even before it can be taken, a goal line under the battle, a Quests dot when someone in your room has a quest; a visit counts when you accept a quest in its room)
- [x] Party fog on the map: rooms you've explored and someone in your party hasn't are crosshatched, said in the tooltip and room sheet, and flagged on the Autorun button when Autorun waits on one
- [x] Gold main-story markers on the map, through fog, with a gold star on the NPCs who give the next step and an arrow at the screen edge for the current goal
- [ ] Quest chains / storylines

### Dungeons
- [x] Dungeon data model + admin CRUD (floors, grid shape, encounter tables, entry requirements, rewards)
- [x] Dungeon instance runtime (one private instance per party, floor progression, exit/bail-out, eject-on-wipe, offline-persistent)
- [x] Entry requirements enforcement (level, required/consumable item, classes, party size, class mix such as all one class or one of each — clear rejection messages)
- [x] Entry preview (the Enter button is disabled with the reason shown when the party can't go in; refusals are always shown)
- [x] Dungeon-specific loot (per-floor bonus rewards + one-time first-clear rewards per player)
- [x] Non-3×3 monster grids, 1x1 to 5x5 (per dungeon floor for random packs, per encounter for placed ones; the party stays 3x3)
- [x] Runs are floors in order: a wipe on any floor or any party change ends the run, and every entry starts at floor 1 + a seed boss (Goblin Chieftain) and a dev raid (The Sunken Throne)
- [ ] Dungeon time limits, lockouts/cooldowns
- [x] Dungeon records (fastest clear, most damage, least damage taken, with levels; chosen per dungeon)
- [ ] Dungeon tokens + rotating vendor, roguelike variant

### Server
- [x] Node.js/TypeScript server
- [x] Per-player game state (independent battle timers, movement, unlocks)
- [x] Email sign-in (dev auto-verify; prod via AWS SES with a 6-digit code, or the email's link opened in the asking browser)
- [x] Session cookies (express-session, 30-day expiry, httpOnly)
- [x] Session ids renewed every week, and the session secret can be replaced without signing anyone out
- [x] Every message and request from a client is checked, and messages are limited per player
- [x] Account system (email + username)
- [x] WebSocket auth via session cookie (no WS login messages)
- [x] Multiple connections per username (same login in multiple tabs stays in sync)
- [x] World events, once or weekly, that change XP, coins, drops, monster HP and monster damage for everyone while they run
- [x] Map scenery as content — ground, patterns, rivers and pictures per map, checked, versioned, and sent only for rooms a player has found
- [x] Map scenery drawn on the world map as rooms are found, and the plain map wherever there is none
- [x] A map scenery editor in the World Manager, with a preview drawn like the game
- [x] Room effects by tile type or room: small changes to damage, damage taken, HP or speed, some only at certain hours
- [x] Server-side combat journal (last 1000 entries saved, last 100 in each state push) + live combat stream (batched events/snapshots, only to sockets showing the combat view)
- [x] Persistent game state across server restarts
- [ ] Instanced worlds (soft-cap 1000 players)
- [x] Real-time client sync
- [x] Low mobile data use: state pushes leave out what a socket already holds, player rosters go out as changes, and WebSocket messages are compressed

### UI
- [x] Login screen with email input (sign-in code field, resend) + username choice screen; class pick with a reply timeout
- [x] Map tab with hex rendering (three.js WebGL canvas + HTML overlay, loaded on first Map visit)
- [x] Other players visible on map (per-room flags within same zone, readable +N/×N counts that scale with zoom, party token)
- [x] Browser tab resume (instant state request, party snaps, camera re-centres while following)
- [x] Tab bar on phones: Map, Hero, a Battle disc inside the bar, Craft, Party; emoji icon fallbacks
- [x] Desktop rail with the same tabs plus Quests, Chat and Settings, and an icon rail on short landscape screens
- [x] Top HUD (class avatar + level for Settings, room and route status for Map, gold for Hero, notification bell)
- [x] Utility strip on phones (chat preview + Quests button)
- [x] Back steps through overlays, then chat, then Battle, before leaving the app; Escape closes the top overlay
- [x] Mobile-first responsive design
- [x] Names on every control of the main screens for screen readers, checked by tests
- [x] Rooms on the map can be reached, heard and opened from the keyboard, and the page can be pinched larger
- [x] Browser tests of every main screen and most windows for accessibility rules, focus and Escape
- [x] Colours setting for red-green and blue-yellow colour blindness, with a rarity bar on items so colour is never the only sign
- [x] Text table for other languages (navigation, settings list, sign-in, name and class pick so far; English only for players)
- [x] Modern mobile-game visual style (Lilita One + Nunito, glossy panels, chunky buttons, design tokens)
- [x] Real-time combat screen (action rings, cast bars with telegraphs, status pips, floating numbers, reaction cards, skill bar with charge sweeps, live log ticker, between-fights status chip, art that fills small boards; adapts to portrait/landscape; honours reduced motion)
- [x] One toast system for refusals, notifications, recaps and unlocks, with a notice when players walk into your room (can be turned off)
- [x] Combat display options (battle log filters for damage, healing, skills, loot, deaths and rooms; damage numbers on or off; motion follows the device, reduced or full; saved per device)
- [x] Image-everywhere convention (`<mount>/{id}.png` with placeholder fallback) across all 20 asset kinds — items, monsters, classes, rooms, room types, sets, shops, zones, NPCs, henchmen, map parchment, combat/room backdrops, cutscenes, lore pages, the splash logo, the class/slot/nav icon sets, and map sheets — all declared once in a shared registry
- [x] Nav battle status indicators (ring while fighting, flash on victory/defeat)
- [x] Server unavailable / offline screen with retry
- [x] Desktop font scaling (token font scale, larger on desktop via media query)
- [x] Map controls (recentre and +/- buttons, 2-finger pinch zoom, keyboard pan and zoom)
- [x] RoomView — current room (background art, one button per room action, Stop here while travelling), or another explored room behind the room sheet's Details (the room's actions, Go button)
- [x] Dungeon entry popup + in-combat dungeon header (floor / BOSS badge + Leave); entry popup shows the run forecast and per-floor strip
- [x] Dungeon runs as an event: Enter goes to Battle, entrance and floor title cards, a floor track under the header, a banner for party members elsewhere, and a result card (run loot, first-clear bonus, floors and time) after a clear or a wipe
- [x] Boss fight UI (pooled boss HP bar with enrage timer; banner queue with a screen-reader live region; level badges and tier frames on cards)
- [x] Forecast chips (rooms, dungeons, live elite/boss fights) with verdict, likely range and reasons
- [x] Docked chat (strip preview and in-flow sheet with a full layout on phones, collapsible column on desktop)
- [x] Persistent XP hairline under the HUD, visible on every screen
- [x] ModalStack click-order z-index, Back and Escape order and keyboard focus across all overlays; every modal docks at the bottom on phones
- [x] Performance budgets (lazy map and patch notes, idle screens run no frame loop, hidden screens keep their layout, Hero and Craft built during idle time)
- [x] Stable rendering — state pushes never swallow a click mid-press (`deferWhilePressed` / `setHtml`), and item art remembers what loaded so it never flickers
- [x] Shop usability (item names under squares, can't-use badge on gear your class can't equip, can't-afford prices, the inventory's equip comparison in the shop, sales confirmed by the server, gear your class can use listed first)
- [x] Hero and Craft usability (equip from an empty slot, item names under squares, Craftable filter, visible blocked reasons, sell from the item popup)
- [x] Bulk sell (pick several stacks in a shop and sell them together; the prompt lists every item and marks rare, enhanced and loadout items)
- [x] Salvage gear for materials (per-item material table with chances; quest items protected, set gems returned, refused when the bags might overflow)
- [x] Town portal scrolls (bind to a town, then take the whole party there; room gates and dungeon runs respected)
- [x] Return to town (the Maps sheet takes the whole party to your town for free, once every 30 minutes)
- [x] Drag items on the Hero screen to wear them, take them off or sell them (long press on touch; every tap still works)
- [x] Waypoints (optional per room; visit one, then the owner or a leader can take the party there from any other waypoint for a set price)
- [x] Map search (find any room you have found by its name, zone or what stands in it; the map zooms out to show it and your party)
- [x] Status resistance on gear, gems, elixirs and sets (shorter stuns and silences, weaker poisons and bleeds; capped at 40%)
- [x] Item rules (whole-number amounts everywhere; items a quest still needs can't be destroyed, sold, gifted or traded; gifts and trades name every item)
- [x] Confirm dialogs for lasting social actions (kick, transfer, leave, block, cancel trade)

### World Manager
- [x] Separate admin client (World Manager dashboard at /admin)
- [x] Fight simulator in the World Manager (watch one seeded fight, or test hundreds with what-if numbers)
- [x] Player analytics (new-player funnel, screens, actions, drop-off and return rates)
- [x] New-player path on Overview: how far players got in their first days, those who came by a friend's invite beside the others
- [x] Game totals (XP per hour by class, lost fights by place and party with a map layer, what becomes of each item; daily counters that name nobody)
- [x] Economy, skill and party reports (gold made and spent by reason, how gold is spread, which skills are equipped or ignored, how players group up)
- [x] When people play, by hour of the week, in your own time or UTC
- [x] Live overview (fights, party activity, busiest zones and rooms, server memory and delay)
- [x] Shared-device review (staff mark accounts on one browser as allowed or watched; nothing happens by itself)
- [x] Balance stats for AI clients (read-only totals over MCP, with minimum samples and a call limit)
- [x] Staff gifts (an item or gold to chosen players or everyone, with a preview, typed confirmation and a log)
- [x] Gift codes (one shared code or a batch of single-use ones, redeemed in Settings into the mailbox)
- [x] Broadcasts to Server chat and notifications (preview, hourly limit and a log)
- [x] Guild rooms and guild war settings (a daily reward per room, when battles are fought and under which rules)
- [x] Guild room battles on the server (teams, the daily battle, rewards, history and logs)
- [x] Guild rooms on the map, in the room sheet and in the guild panel
- [x] World events tab, and room effects in the tile type and room editors
- [x] Read-only player inspector with JSON export
- [x] View as player (super admins watch a player's game live, read only, without showing them online; every view is logged)
- [x] Content versioning (draft→publish→deploy pipeline with immutable snapshots)
- [x] Monster editor (with optional flavor description shown in combat popup; level, tier, enrage and a "Suggest stats" template button)
- [x] Area/zone editor
- [x] Map editor undo and redo, bulk painting (brush, rectangle, fill by zone) and map layers
- [x] Copy and paste groups of rooms in the map editor, within a map or to another
- [x] Compare any two content versions, see what a deploy changes, and open the entry behind each problem
- [x] Draft checks for forgotten content, and removal of broken links
- [x] Scheduled deploys
- [x] Move versions between servers: export, import, and pull from a linked server
- [x] Item preview with upgrades, sources and real drop odds
- [x] Cutscene editor (Cutscenes tab: moments, cast and steps, with a live preview at phone and computer sizes)
- [x] Interface themes as content: six checked colours and three choices, over REST and MCP, with a way for chosen players to send themes in
- [x] Pick, edit and send in themes in the game, and manage them in the World Manager
- [x] Quest editor (Quests tab; NPCs tab links quests to NPCs)
- [x] Recipe editor (Recipes tab — author/edit crafting recipes without touching JSON)
- [x] Skill tree editor (skills as versioned content — composable effect options, editable unlock levels, per-class slot schedules, item/set skill grants)
- [x] CRM artwork upload pipeline (18 of the 20 asset kinds share one upload API; items / monsters / zones / tile types / map parchment / cutscene pictures / lore pictures also have an in-modal uploader)
- [ ] Set and shop artwork management (deferred — set art has no render site, and shop art is fetched by zone id rather than shop id)
- [x] Asset coverage report (which content is still missing artwork, accounting for fallback chains, plus orphaned files)
- [x] Game designer access only

### AI-Assisted Content (MCP)
- [x] MCP server scaffold — read-only content tools over a bearer-token-authed endpoint (#297)
- [x] MCP write tools, draft-version-scoped only (#298)
- [x] Design notes — versioned markdown design context alongside AI-authored draft content
- [x] validate_draft — referential-integrity sweep before publish
- [x] merge_zones and replace_text — fold zones together without changing any fight, and rename a place everywhere players read it
- [x] Map scenery tools — whole entries, plus edits to one placed picture or one tile type's style
- [x] Imagery tools — list asset kinds, upload/delete PNGs, and a coverage report showing which content is still missing art (artwork is live and unversioned, so these write directly rather than into a draft)
- [x] simulate_battle — test fights over MCP: a made-up party against an encounter, zone, room or dungeon floor, live or draft, with the win rate, a fight log and what-if numbers (#299)
- [x] Cutscene authoring over MCP: whole scenes, single steps, pictures and checks
- [x] Cutscene triggers on the server: who reaches which scene and when, a short queue, saving and secrecy
- [x] Lore pages on the server: found by exploring, fighting, questing and clearing dungeons, saved and kept secret, with authoring over MCP
- [x] Lore in the Codex window, and a Lore tab in the World Manager
- [x] Cutscene playback: full-screen scenes that wait for a quiet moment, can always be skipped and can be watched again from the Codex
- [x] OAuth sign-in for MCP clients — connect with just the server URL and approve on a consent page while signed in as an admin

### Infrastructure
- [x] Monorepo structure (client/, server/)
- [x] Single `npm run dev` runs all subprojects
- [x] Test coverage
- [x] Shared types package between client/server
- [x] Auto-deploy via GitHub Actions (push to main → deploy)
- [x] systemd service with auto-restart
- [x] nginx reverse proxy with WebSocket support
- [x] Setup scripts (dev + prod)
