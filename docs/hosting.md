# Hosting

How to run your own server. To run the game on your own computer, see the [README](../README.md).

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
| `SESSION_SECRET_PREVIOUS` | The secret before this one, while you replace it, so nobody is signed out. Remove it after 30 days (see `architecture/auth.md` → Session rotation) | No |
| `APP_URL` | Public URL (e.g. `https://play.hexagogo.com`) | Yes |
| `AWS_ACCESS_KEY_ID` | AWS credentials for SES | Yes |
| `AWS_SECRET_ACCESS_KEY` | AWS credentials for SES | Yes |
| `AWS_REGION` | AWS region (default: us-east-1) | No |
| `SES_FROM_EMAIL` | Email sender address | Yes |
| `NOTIFICATION_EMAILS_PER_DAY` | The most notification emails sent in 24 hours, to all players together (default: 1000). `0` turns them off. Sign-in codes are never counted or held back. The weekly summary uses at most half of it | No |
| `SES_NOTIFICATION_CONFIG_SET` | SES configuration set used for notification emails only | No |
| `SES_SNS_TOPIC_ARN` | SNS topic that SES reports bounces and spam complaints to | No |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Keys for push notifications (`npx web-push generate-vapid-keys`) and a `mailto:` address for push services to reach you. Without them push shows as not set up | No |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` | A Discord application and its bot, for notifications as Discord messages. Without all three, players see nothing about Discord | No |
| `DISCORD_INVITE_URL` | A lasting invite to your Discord server (`https://discord.gg/...` or `https://discord.com/invite/...`), shown to players the bot can't message | No |
| `DISCORD_MESSAGES_PER_DAY` | The most Discord messages sent in 24 hours, to all players together (default: 1000). `0` turns Discord off. The weekly summary uses at most half of it | No |
| `ADMIN_EMAILS` | Comma-separated emails that are automatically **super admins** — the bootstrap set for the World Manager. Super admins grant `admin`/`superadmin` to everyone else from the dashboard. | Yes |
| `CONTENT_LINK_NAME`, `CONTENT_LINK_URL`, `CONTENT_LINK_TOKEN` | Another server to bring content versions from (see [Move content between servers](#move-content-between-servers)) | No |
| `WORLD_ID`, `SERVER_NAME`, `WORLD_LINKS`, `WORLD_GUEST_LIMIT` | Other worlds that players can visit (see [Link worlds](#link-worlds)) | No |
| `INVITE_ONLY` | `true` restricts sign-in to admins, the admin-managed invite list and new players with a player's invite link | No |

### Limit on players

A world takes in new players until 1000 characters are online or were played in the last 30 days. After that, new players need an invite link from a player, or their address on the invite list. Everyone who has a character can still sign in.

This applies from the first start. To change either number, or have no limit, sign in as a super admin and open **New players** in the World Manager; no restart is needed. If your world may already be near 1000 active players, look there right after updating.

### Link worlds

Players can visit another of your servers with their own character and come back with what they earned there.

**Only link worlds you run yourself.** A linked world is trusted with its guests' progress: whatever it sends back is what the player has.

1. Give each server a host name of its own, over https, and a clock that is set by itself (NTP): calls with a time that is off by minutes are refused.
2. In each `.env`, set `WORLD_ID` (1 to 8 lowercase letters or digits, never to be changed), `SERVER_NAME` and `WORLD_LINKS`, a JSON list with the other world's `id`, `name`, `url` and a `secret` of at least 32 characters that is the same on both sides. `WORLD_GUEST_LIMIT` is how many guests may be there at a time (default: 100). Restart both.
3. Put the same content version on both, with **World gate** ticked for at least one room in the Map Editor.
4. Look at **Worlds** in the World Manager. It says "Open", or what is in the way.

- **New content**: deploy the same version to both worlds, then look at the Worlds page. While they differ nobody can travel, and after a day guests are sent home.
- **Backups**: never delete or restore `data/world-visits` apart from the player files. Together they say in which world a character is, and a mix from two moments could lose one or make a second.
- **Deleting an account** also means deleting `Name.<id>.json` on the linked worlds, for example `Ann.east.json`.

### Notification emails, push and Discord

All of this is optional. Push, email and Discord are off for every player until they turn them on, and if you skip a step here, only what that step adds is missing. Restart the service after changing `.env`.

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

**Discord.** Players link their Discord account under Settings → Notifications and get messages from your bot.

1. In the Discord developer portal make an application and its bot. Copy the client id, the client secret and the bot token to `.env`.
2. Under OAuth2 add the redirect address `<APP_URL>/api/notifications/discord/callback`, exactly.
3. Make or pick a Discord server for the game and add the bot to it. It needs no permissions there and no privileged intents. Put a lasting invite to it in `DISCORD_INVITE_URL`: Discord normally lets a bot message only people who share a server with it.
4. Restart, link your own account and press **Send a test**. Try it with an account that isn't in your Discord server too: if that works, you can leave the invite out.

If the log says Discord turned down the token, correct it and restart. Give each instance its own redirect address; they can share the application.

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
`architecture/persistence.md` → Damaged data files for how to restore it.

If you skipped certbot, point the domain at the server and terminate TLS upstream.
With Cloudflare: an A record for the domain with the proxy enabled, SSL/TLS mode
**Full**, and **WebSockets** enabled under Network (the game runs over a WS
connection). nginx serves plain HTTP on `:80` behind the proxy.

## Auto-Deploy

Pushes to `main` automatically deploy via GitHub Actions. The workflow SSHs into the server, then for **every** instance it finds under `/opt/idle-party-rpg*` it pulls the latest code, builds, syncs nginx, and restarts that instance's service. A new instance is picked up automatically — no workflow change needed. If one instance fails, the rest still deploy and the job reports the failure at the end.

**Required GitHub Secrets** (Settings → Secrets and variables → Actions):

| Secret | Value |
|--------|-------|
| `SSH_HOST` | Server IP or hostname |
| `SSH_USER` | `idlerpg` (created by setup script) |
| `SSH_KEY` | Private SSH key for `idlerpg` user |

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
