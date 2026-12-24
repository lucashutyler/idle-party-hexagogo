import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root (npm workspaces set CWD to server/)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config(); // Also check server/.env (does not override existing vars)
import crypto from 'crypto';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { createServer } from 'http';
import type { IncomingMessage } from 'http';
import { WS_SERVER_OPTIONS } from './wsServerOptions.js';
import { clientAcceptsPartialState } from './game/StatePush.js';
import { profileDefinitions } from './game/ItemDefinitions.js';
import { GameLoop } from './game/GameLoop.js';
import { COMBAT_BACKPRESSURE_BYTES, GIFT_NOT_FOUND } from './game/PlayerManager.js';
import type { GoToPlayerResult } from './game/PlayerManager.js';
import { JsonFileStore } from './game/JsonFileStore.js';
import { AccountStore } from './auth/AccountStore.js';
import { isStoreFileName } from './auth/reservedUsernames.js';
import { TokenStore } from './auth/TokenStore.js';
import { InviteListStore } from './auth/InviteListStore.js';
import { WorldPlaces } from './auth/WorldPlaces.js';
import { JsonWorldSettingsStore } from './auth/WorldSettingsStore.js';
import { FriendInvites } from './game/social/FriendInvites.js';
import { JsonFriendInviteStore } from './game/social/FriendInviteStore.js';
import { ApiTokenStore } from './auth/ApiTokenStore.js';
import { McpOAuthStore } from './auth/McpOAuthStore.js';
import { createAuthRoutes } from './auth/authRoutes.js';
import { createAdminRoutes } from './admin/adminRoutes.js';
import { createMcpRouter } from './mcp/McpEndpoint.js';
import { createMcpOAuth, resolveMcpPublicUrl } from './mcp/oauth/mcpOAuth.js';
import { AssetStore } from './game/AssetStore.js';
import { createMapSceneryRoutes } from './game/mapSceneryRoutes.js';
import { ReportService, REPORT_UNKNOWN_PLAYER } from './moderation/ReportService.js';
import { JsonReportStore } from './moderation/ReportStore.js';
import { ThemeSubmissionService } from './themes/ThemeSubmissionService.js';
import { JsonThemeSubmissionStore } from './themes/ThemeSubmissionStore.js';
import { createThemeRoutes } from './themes/themeRoutes.js';
import { DeviceReviewService } from './moderation/DeviceReviewService.js';
import { JsonDeviceReviewStore } from './moderation/DeviceReviewStore.js';
import { StaffAudiences } from './staff/StaffAudience.js';
import { GiftService } from './staff/GiftService.js';
import { GiftCodeService } from './staff/GiftCodeService.js';
import { JsonlGiftCodeUseStore } from './staff/GiftCodeUseStore.js';
import { createGiftCodeRoutes } from './staff/giftCodeRoutes.js';
import { BroadcastService } from './staff/BroadcastService.js';
import { PlayerWatch, viewIdOf } from './staff/PlayerWatch.js';
import { BROADCAST_LOG_FILE, GIFT_CODE_FILE, GIFT_LOG_FILE, JsonStaffLogStore, VIEW_LOG_FILE } from './staff/StaffLogStore.js';
import { AnalyticsService } from './analytics/AnalyticsService.js';
import { JsonAnalyticsStore } from './analytics/AnalyticsStore.js';
import { createAnalyticsSources, createOutcomeSources } from './analytics/analyticsSources.js';
import { GameOutcomeRecorder } from './analytics/GameOutcomeRecorder.js';
import { JsonOutcomeStore } from './analytics/OutcomeStore.js';
import { createAnalyticsRoutes } from './analytics/analyticsRoutes.js';
import { mountAssetDirs } from './assetMounts.js';
import { logServerRole, mountServerInfo } from './serverInfo.js';
import { mountClient } from './clientPages.js';
import swaggerUi from 'swagger-ui-express';
import { adminSwaggerSpec, gameSwaggerSpec } from './admin/adminSwaggerSpec.js';
import { JsonSessionStore } from './auth/JsonSessionStore.js';
import { sessionSecrets } from './auth/sessionSecrets.js';
import { rotateSessions } from './auth/sessionRotation.js';
import { SessionWatch } from './auth/SessionWatch.js';
import { MessageIntake, WS_CLOSE_TOO_MANY_MESSAGES } from './ws/MessageIntake.js';
import { liveNameOf, viewerCounts, viewerKey } from './ws/liveNames.js';
import { bodyParserErrors } from './validation/checkBody.js';
import { isSpamRefusal } from './game/social/ChatSpamGuard.js';
import type { ServerWorldsMessage } from '@idle-party-rpg/shared';
import type { ClientDungeonFinderMessage, ClientGuildHallFloorMessage, ClientHomeMessage } from '@idle-party-rpg/shared';
import type { GuildHallFloors } from './game/social/GuildHallFloors.js';
import type { Homes } from './game/social/Homes.js';
import type { PlayerManager } from './game/PlayerManager.js';
import type { ClassName, RoomEntryFailure, RoomLockInfo, ServerErrorMessage, ServerMoveBlockedMessage, ServerRouteConfirmMessage } from '@idle-party-rpg/shared';
import { ENQUEUE_ERROR_TEXT, isReportReason, parseEnhanceChoice, parseNotificationPreferences } from '@idle-party-rpg/shared';
import { ALL_CLASS_NAMES, EQUIP_SLOTS, ROUTE_WARNING_KINDS, isQuestScreen, parseLockTarget, isAutoRetreatPct, toShopSummary } from '@idle-party-rpg/shared';
import { LEADERS_ONLY, moveRefusalText } from './game/MoveRefusals.js';
import { canMove } from './game/social/PartySystem.js';
import { parseForecastRequestTarget } from './game/ForecastService.js';
import { getVapidPublicKey } from './game/social/BrowserPushNotificationDriver.js';
import { notificationEmailsOn } from './auth/EmailService.js';
import { createEmailRoutes } from './email/emailRoutes.js';
import { createDiscordRoutes } from './discord/discordRoutes.js';
import { SlidingWindowLimiter } from './RateLimiter.js';
import { CHAT_SEND_LIMIT_REFUSAL, FRIEND_REQUEST_LIMIT, FRIEND_REQUEST_LIMIT_REFUSAL, NEW_CONTACT_LIMIT_REFUSAL, RequestLimiter } from './game/social/ChatRateLimiter.js';
import { isCommandRefusal } from './game/social/chatCommands.js';
import { FRIEND_REQUEST_NOTICE_WINDOW_MS } from './game/social/NotificationService.js';
import { WS_CLOSE_AWAY, isGuestName } from '@idle-party-rpg/shared';
import { PlayerBarredError } from './game/PlayerManager.js';
import { ContentHashes } from './worlds/contentHashes.js';
import { LINK_PATH, httpTransport } from './worlds/linkClient.js';
import { createLinkRoutes } from './worlds/linkRoutes.js';
import { guestRefusalFor } from './worlds/guestRules.js';
import { createAwayRoutes, createVisitSignIn, endStaleVisits } from './worlds/visitRoutes.js';
import { Visits } from './worlds/Visits.js';
import { UNDER_WAY } from './worlds/visitContext.js';
import { JsonVisitStore } from './worlds/VisitStore.js';
import { WorldLinks, readLinkSettings } from './worlds/WorldLinks.js';

/**
 * Render an unmet room entry requirement as the wire message. Item gates keep
 * carrying `itemId`/`itemName` so the payload stays shaped the way it was
 * before gates generalized beyond equipped items.
 */
function toMoveBlockedMessage(failure: RoomEntryFailure, lock: RoomLockInfo | null): ServerMoveBlockedMessage {
  return {
    type: 'move_blocked',
    requirement: failure.kind,
    reason: failure.reason,
    missingPlayers: failure.missingPlayers,
    ...(failure.itemId !== undefined ? { itemId: failure.itemId, itemName: failure.itemName } : {}),
    ...(failure.questId !== undefined ? { questId: failure.questId, questName: failure.questName } : {}),
    ...(failure.minLevel !== undefined ? { minLevel: failure.minLevel } : {}),
    ...(failure.minGuildLevel !== undefined ? { minGuildLevel: failure.minGuildLevel } : {}),
    ...(failure.roomId !== undefined ? { roomId: failure.roomId } : {}),
    ...(failure.onRoute ? { onRoute: true as const } : {}),
    ...(failure.door ? { door: true as const, doorTileId: failure.doorTileId } : {}),
    ...(lock ? { lock } : {}),
  };
}

function questRefusal(message: string, questId: string): ServerErrorMessage {
  return { type: 'error', message, code: 'quest_refused', questId };
}

function dungeonEntryRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'dungeon_entry_refused' };
}

function handleDungeonFinderMessage(playerManager: PlayerManager, username: string, msg: ClientDungeonFinderMessage): string | null {
  switch (msg.type) {
    case 'join_dungeon_finder': return playerManager.joinDungeonFinder(username, msg.dungeonIds, msg.minSize);
    case 'leave_dungeon_finder': return playerManager.leaveDungeonFinder(username);
    case 'answer_dungeon_offer': return playerManager.answerDungeonOffer(username, msg.groupId, msg.accept);
    case 'ready_dungeon_group': return playerManager.readyDungeonGroup(username, msg.groupId, msg.ready);
  }
}

function handleHomeMessage(homes: Homes, username: string, msg: Exclude<ClientHomeMessage, { type: 'request_homes' | 'leave_home' }>): string | null {
  switch (msg.type) {
    case 'claim_home': return homes.claim(username, msg.planId, msg.seenPrice);
    case 'edit_home': return homes.edit(username, msg);
    case 'set_home_visitors': return homes.setVisitors(username, msg.visitors);
    case 'visit_home': return homes.visit(username, msg.owner);
    case 'invite_to_home': return homes.invite(username, msg.username);
  }
}

function handleHallFloorMessage(floors: GuildHallFloors, username: string, msg: Exclude<ClientGuildHallFloorMessage, { type: 'leave_guild_hall_floor' }>): string | null {
  switch (msg.type) {
    case 'request_guild_hall_floor': return floors.open(username, msg.guildId);
    case 'lay_guild_hall_floor': return floors.lay(username, msg.guildId, msg.planId, msg.seenPrice);
    case 'edit_guild_hall': return floors.edit(username, msg.guildId, msg);
  }
}

function partyRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'party_refused' };
}

function travelRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'travel_refused' };
}

/** A refusal is a toast; a route with warnings asks first, and saying yes resends go_to_player. */
function goToPlayerReply(result: GoToPlayerResult, username: string, pickUp: boolean): ServerErrorMessage | ServerRouteConfirmMessage | null {
  if (result.ok) return null;
  if ('refusal' in result) return partyRefusal(result.refusal);
  return { type: 'route_confirm', tileId: result.tileId, warnings: result.confirm, toPlayer: { username, ...(pickUp ? { pickUp: true } : {}) } };
}

function chatRefusal(message: string): ServerErrorMessage {
  return message === CHAT_SEND_LIMIT_REFUSAL || message === NEW_CONTACT_LIMIT_REFUSAL || isSpamRefusal(message) || isCommandRefusal(message)
    ? { type: 'error', message, code: 'chat_refused', sendLimited: true }
    : { type: 'error', message, code: 'chat_refused' };
}

function arenaRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'arena_refused' };
}

function guildRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'guild_refused' };
}

function worldRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'world_refused' };
}

function friendRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'friend_refused' };
}

const friendRequestLimits = new RequestLimiter(FRIEND_REQUEST_LIMIT);

function giftRefusal(message: string): ServerErrorMessage {
  return message === GIFT_NOT_FOUND ? { type: 'error', message } : { type: 'error', message, code: 'gift_refused' };
}

const app = express();
const server = createServer(app);

// --- Stores ---
const store = new JsonFileStore();
const sessionStore = new JsonSessionStore('data/sessions');
const accountStore = new AccountStore();
const sessionWatch = new SessionWatch(sessionStore, username => accountStore.findByUsername(username)?.deactivated === true);
const messageIntake = new MessageIntake();
const tokenStore = new TokenStore();
const inviteListStore = new InviteListStore();
const friendInvites = new FriendInvites({
  store: new JsonFriendInviteStore(),
  accounts: accountStore,
  appUrl: process.env.APP_URL ?? 'http://localhost:3000',
});
const worldPlaces = new WorldPlaces({
  store: new JsonWorldSettingsStore(),
  accounts: accountStore,
  inviteList: inviteListStore,
  friendInvites,
  isOnline: username => (playerManager?.isOnline(username) || playerManager?.away.has(username)) ?? false,
});
const apiTokenStore = new ApiTokenStore();
const mcpOAuthStore = new McpOAuthStore();
const assetStore = new AssetStore();
const gameLoop = new GameLoop(store);
const EMAIL_RESUMES_PER_DAY = 3;
const REPORT_PRUNE_EVERY_MS = 24 * 60 * 60_000;
const reports = new ReportService(new JsonReportStore());
const themeSubmissions = new ThemeSubmissionService(new JsonThemeSubmissionStore(), username => accountStore.findByUsername(username)?.themeAuthor === true);
const deviceReviews = new DeviceReviewService(new JsonDeviceReviewStore(), accountStore);
const analytics = new AnalyticsService(new JsonAnalyticsStore(), createAnalyticsSources(accountStore, () => playerManager, () => gameLoop.contentStore, friendInvites));
const outcomes = new GameOutcomeRecorder(new JsonOutcomeStore(), createOutcomeSources(accountStore, () => playerManager, () => gameLoop.contentStore));
// playerManager is set during init(), use gameLoop.playerManager after init
let playerManager: typeof gameLoop.playerManager;

const staffDeps = { playerManager: () => playerManager, contentStore: () => gameLoop.contentStore };
const audiences = new StaffAudiences({ ...staffDeps, accountStore });
const gifts = new GiftService({ ...staffDeps, audiences, store: new JsonStaffLogStore(GIFT_LOG_FILE) });
const giftCodes = new GiftCodeService({ ...staffDeps, audiences, accountStore, store: new JsonStaffLogStore(GIFT_CODE_FILE), useStore: new JsonlGiftCodeUseStore() });
const broadcasts = new BroadcastService({ ...staffDeps, audiences, store: new JsonStaffLogStore(BROADCAST_LOG_FILE) });
const isSuspended = (username: string): boolean => accountStore.findByUsername(username)?.deactivated === true;
const linkSettings = readLinkSettings();
if (linkSettings.problem) console.error(`[Worlds] Links to other worlds are off: ${linkSettings.problem}`);
/** Set before anyone is restored. */
let visits: Visits | undefined;
gameLoop.beforeRestore = async (game) => {
  visits = new Visits({
    game,
    links: new WorldLinks(linkSettings, httpTransport(linkSettings.self.id)),
    store: new JsonVisitStore(),
    content: gameLoop.contentStore,
    hashes: new ContentHashes(gameLoop.contentStore),
    isSuspended,
  });
  await visits.load();
  game.setVisitors(visits);
};

const playerWatch = new PlayerWatch({ playerManager: staffDeps.playerManager, accountStore, store: new JsonStaffLogStore(VIEW_LOG_FILE), worldOf: username => visits?.worldOf(username) });

// Trust first proxy (nginx/Cloudflare) so secure cookies work behind reverse proxy
app.set('trust proxy', 1);

/** An invite-only server takes in nobody else anyway, so nothing is said there. */
const isWorldFull = (): boolean => process.env.INVITE_ONLY !== 'true' && worldPlaces.isFullLately();
mountServerInfo(app, { isFull: isWorldFull });

// --- Session middleware ---
const sessionMiddleware = session({
  store: sessionStore,
  secret: sessionSecrets(process.env),
  resave: false,
  rolling: true,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
});

// Before anything that reads bodies, sessions or cookies.
if (linkSettings.links.length > 0) {
  app.use(LINK_PATH, createLinkRoutes(() => visits!, { self: linkSettings.self.id, linkOf: id => linkSettings.links.find(link => link.id === id) }));
}

// --- Express middleware ---
app.use(cors({
  origin: process.env.APP_URL ?? 'http://localhost:3000',
  credentials: true,
}));
// MCP carries base64 PNG uploads, which blow past the 100 KB default. This must
// precede the global parser — body-parser marks the request as read, so the
// generic parser below then no-ops for /mcp instead of re-reading it.
app.use('/mcp', express.json({ limit: '2mb' }));
app.use('/api/admin/world/edits', express.json({ limit: '2mb' }));
app.use(express.json());
app.use(bodyParserErrors);

// Device token: persistent cookie that survives logout for duplicate detection
app.use((req, res, next) => {
  const cookieHeader = req.headers.cookie ?? '';
  const dtMatch = cookieHeader.match(/(?:^|;\s*)_dt=([^;]+)/);
  let dt = dtMatch ? dtMatch[1] : undefined;
  if (!dt) {
    res.locals.deviceTokenIsNew = true;
    dt = crypto.randomUUID();
    res.cookie('_dt', dt, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 10 * 365 * 24 * 60 * 60 * 1000, // 10 years
    });
  }
  res.locals.deviceToken = dt;
  next();
});

app.use(sessionMiddleware);
app.use(rotateSessions(sessionStore));
app.use(endStaleVisits(() => visits));

// --- Admin auth (session cookie or API token, both resolved to an admin role) ---
import { createAdminAuth } from './admin/adminMiddleware.js';
const adminAuth = createAdminAuth({ accountStore, apiTokenStore, oauthStore: mcpOAuthStore });

// --- Swagger ---
app.use('/api-docs/admin', adminAuth.requireAdmin, swaggerUi.serveFiles(adminSwaggerSpec), swaggerUi.setup(adminSwaggerSpec));
app.use('/api-docs/game', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!req.session?.username) { res.status(401).json({ error: 'Not authenticated' }); return; }
  next();
}, swaggerUi.serveFiles(gameSwaggerSpec), swaggerUi.setup(gameSwaggerSpec));

// --- Routes ---
function whenVisitsRun(_req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (visits?.isInUse) next();
  else res.status(404).json({ error: 'This server isn\'t linked to other worlds.' });
}

app.use('/auth', createAuthRoutes({
  accountStore,
  tokenStore,
  inviteListStore,
  friendInvites,
  worldPlaces,
  whereabouts: {
    visiting: (username) => {
      const home = visits?.homeOf(username);
      return home && visits ? { ...home, worldName: visits.worldName } : undefined;
    },
    away: (username) => {
      const worldName = visits?.worldOf(username);
      return worldName && visits ? { worldName, homeName: visits.worldName } : undefined;
    },
  },
}));
app.use('/auth/visit', whenVisitsRun);
app.use('/auth', createVisitSignIn(() => visits!));

// Auth middleware for game API endpoints
function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!req.session?.username) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  next();
}

function requireAccount(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!req.session?.email) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  requireAuth(req, res, next);
}

app.use('/api/worlds', whenVisitsRun, createAwayRoutes({ visits: () => visits!, accountStore }));

// Not named "analytics": ad blockers drop requests to paths that are.
app.use('/api/activity', createAnalyticsRoutes(analytics, accountStore));

// World data (all tiles, client handles fog of war via state.unlocked)
app.get('/api/world', requireAuth, (req, res) => {
  const session = playerManager.getSessionByUsername(req.session!.username!) ?? playerWatch.sessionViewedBy(req.session!.email);
  if (!session) {
    res.status(404).json({ error: 'No session' });
    return;
  }
  const worldData = session.getWorldData({ worldGates: linkSettings.links.length > 0 });
  const shops = Object.fromEntries(
    Object.values(gameLoop.contentStore.getAllShops()).map(shop => [shop.id, toShopSummary(shop)]),
  );
  res.json({ ...worldData, shops, ...([...gameLoop.contentStore.arenaList()].length > 0 ? { hasArenas: true } : {}) });
});

app.use('/api/themes', createThemeRoutes(() => gameLoop.contentStore));

app.use('/api/maps', createMapSceneryRoutes({
  requireAuth,
  sessionOf: req => playerWatch.sessionForPage(req.url, req.session!.username!, req.session!.email),
  contentStore: () => gameLoop.contentStore,
  assetStore,
}));

// NPC definitions (full catalog — small payload, sent once at login)
app.get('/api/npcs', requireAuth, (_req, res) => {
  res.json({ npcs: gameLoop.contentStore.getAllNpcs() });
});

// Skill definitions + per-class slot schedules (full catalog — sent once at login)
app.get('/api/skills', requireAuth, (_req, res) => {
  res.json({
    skills: gameLoop.contentStore.getAllSkills(),
    slotSchedules: gameLoop.contentStore.getAllSkillSlotSchedules(),
  });
});

// Emotes and victory poses (full catalog — sent once at login)
app.get('/api/emotes', requireAuth, (_req, res) => {
  res.json({ emotes: gameLoop.contentStore.getAllEmotes() });
});

// Faction definitions (full catalog: names aren't secret, but players only see the ones they have dealt with)
app.get('/api/factions', requireAuth, (_req, res) => {
  res.json({ factions: gameLoop.contentStore.getAllFactions() });
});

// Dungeon definitions (full catalog — used by the room popup + entry confirm UI)
app.get('/api/dungeons', requireAuth, (_req, res) => {
  res.json({ dungeons: gameLoop.contentStore.getAllDungeons() });
});

// One refusal for a log that is gone and one the reader may not see
app.get('/api/guild-war/battles/:id', requireAccount, (req, res, next) => {
  const viewId = viewIdOf(req.url);
  const reader = viewId ? playerWatch.usernameViewedIn(viewId, req.session!.email) : req.session!.username!;
  const reading = reader ? playerManager.readGuildWarBattle(reader, req.params.id) : Promise.resolve(undefined);
  reading.then((battle) => {
    if (battle) res.json(battle);
    else res.status(404).json({ error: 'That battle log isn\'t available.' });
  }).catch(next);
});

// Public VAPID key for browser push subscription — null if push isn't configured server-side
app.get('/api/notifications/vapid-public-key', requireAuth, (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

// Whether notification emails can be delivered at all, and why they stopped for this player if they did
app.get('/api/notifications/email-configured', requireAuth, (req, res) => {
  const account = accountStore.findByUsername(req.session!.username!);
  res.json({ configured: notificationEmailsOn(), problem: account?.emailProblem?.kind ?? null });
});

const emailResumes = new SlidingWindowLimiter(EMAIL_RESUMES_PER_DAY, 24 * 60 * 60_000);

app.post('/api/notifications/email-resume', requireAccount, (req, res, next) => {
  const account = accountStore.findByUsername(req.session!.username!);
  if (!account?.emailProblem) {
    res.json({ success: true });
    return;
  }
  if (!emailResumes.tryTake(account.email)) {
    res.status(429).json({ error: 'That was tried a few times today. Try again tomorrow.' });
    return;
  }
  accountStore.clearEmailProblem(account.email).then(() => res.json({ success: true }), next);
});

app.use('/api/notifications/discord', createDiscordRoutes({ discord: () => playerManager.discord, accountStore, requireAuth: requireAccount }));

app.use('/api/email', createEmailRoutes({
  accountStore,
  turnOffEmail: (username, scope) => playerManager.turnOffEmail(username, scope),
  topicArn: () => process.env.SES_SNS_TOPIC_ARN?.trim() || undefined,
}));

app.use('/api/gift-codes', createGiftCodeRoutes(giftCodes, accountStore));

app.use('/api/admin', createAdminRoutes({
  playerManager: () => playerManager,
  accountStore,
  inviteListStore,
  friendInvites,
  worldPlaces,
  apiTokenStore,
  mcpOAuthStore,
  adminAuth,
  contentStore: () => gameLoop.contentStore,
  versionStore: () => gameLoop.versionStore,
  assetStore,
  analytics,
  outcomes,
  reports,
  deviceReviews,
  themeSubmissions,
  staff: { audiences, gifts, giftCodes, broadcasts, watch: playerWatch },
  rebuildGrid: () => gameLoop.rebuildGridAndRelocate(),
  deployVersion: (versionId) => gameLoop.deployVersion(versionId),
  deploySchedule: gameLoop.deploySchedule,
  visits: () => visits,
}));

const mcpOAuth = createMcpOAuth({
  store: mcpOAuthStore,
  accountStore,
  publicUrl: resolveMcpPublicUrl(),
  appUrl: process.env.APP_URL ?? 'http://localhost:3000',
});
if (mcpOAuth) app.use(mcpOAuth.router);

app.use('/mcp', createMcpRouter({
  contentStore: () => gameLoop.contentStore,
  versionStore: () => gameLoop.versionStore,
  assetStore,
  deploy: (versionId, options) => gameLoop.deployVersion(versionId, options),
  scheduledDeploy: () => gameLoop.deploySchedule.pending(),
  adminAuth,
  outcomes,
  resourceMetadataUrl: mcpOAuth?.resourceMetadataUrl,
}));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    sessions: playerManager.sessionCount,
    connections: playerManager.connectionCount,
  });
});

// --- Static files (drop PNGs into the matching data/<dir>/ to serve real art) ---
mountAssetDirs(app);

if (process.env.NODE_ENV === 'production') {
  const clientDist = path.resolve(__dirname, '../../client/dist');
  mountClient(app, clientDist, process.env.APP_URL);
}

// --- WebSocket with session auth ---
const wss = new WebSocketServer(WS_SERVER_OPTIONS);

interface UpgradeSession {
  username: string;
  email?: string;
  visitId?: string;
  sessionId: string;
  expiresAt: number | null;
}

/** Parse the session from an HTTP upgrade request, or null when it has no username. */
function getUpgradeSession(req: IncomingMessage): Promise<UpgradeSession | null> {
  return new Promise((resolve) => {
    // Use express-session middleware to parse the cookie
    const res = { end() {} } as any;
    sessionMiddleware(req as any, res, () => {
      const { session: sess, sessionID } = req as any;
      const expires = sess?.cookie?.expires;
      resolve(sess?.username
        ? { username: sess.username, email: sess.email, visitId: sess.visitId, sessionId: sess.currentId ?? sessionID, expiresAt: expires ? new Date(expires).getTime() : null }
        : null);
    });
  });
}

function warnUpgradeSocketError(err: Error): void {
  console.warn(`WebSocket upgrade socket error: ${err.message}`);
}

server.on('upgrade', async (req, socket, head) => {
  // Node removes its own listener on upgrade, and ws adds one only in handleUpgrade.
  socket.on('error', warnUpgradeSocketError);

  const signedIn = await getUpgradeSession(req).catch(() => null);
  const username = signedIn?.username;

  if (!signedIn || !username || username === 'undefined' || isStoreFileName(username)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  // Block deactivated accounts from connecting
  const account = accountStore.findByUsername(username);
  if (account?.deactivated) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  if (isGuestName(username) && !visits?.isGuestOf(username, signedIn.visitId, { playing: false })) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  socket.removeListener('error', warnUpgradeSocketError);
  wss.handleUpgrade(req, socket, head, (ws) => {
    (ws as any)._username = username;
    sessionWatch.watch(ws, signedIn);
    const viewId = viewIdOf(req.url);
    if (viewId !== null) {
      connectView(ws, viewId, signedIn);
      return;
    }
    wss.emit('connection', ws, req);
  });
});

function connectView(ws: WebSocket, viewId: string, { username, email }: UpgradeSession): void {
  ws.on('close', () => sessionWatch.forget(ws));
  ws.on('error', err => console.warn(`WebSocket error in a view by "${username}": ${err.message}`));
  playerWatch.connect(ws, viewId, email, messageIntake.connect(() => viewerKey(sessionWatch.usernameOf(ws) ?? username)));
}

wss.on('connection', (ws, req) => {
  const connectedAs: string = (ws as any)._username;
  const currentName = liveNameOf(ws, connectedAs, playerManager);
  console.log(`WebSocket connected for "${connectedAs}"`);
  if (!clientAcceptsPartialState(req.url)) playerManager.requireWholeState(ws);

  // Register the connection and send initial state
  playerManager.login(ws, connectedAs).then(() => {
    playerManager.sendStateToPlayer(currentName());
    playerManager.sendCombatResync(ws);
    playerManager.showGuildMotd(currentName());
    if (isGuestName(connectedAs)) visits?.guests.noteConnected(connectedAs).catch(err => console.error('[Worlds] A visit could not be marked as played:', err));
  }).catch((err) => {
    if (err instanceof PlayerBarredError) {
      ws.close(WS_CLOSE_AWAY, 'You are in another world');
      return;
    }
    console.error(`[WS] Login failed for "${connectedAs}":`, err);
    ws.close(1011, 'Login failed');
  });

  const intake = messageIntake.connect(currentName);
  const tracked = analytics.connect(currentName, req.url);

  ws.on('message', (data) => {
    if (ws.readyState !== ws.OPEN) return;
    const received = intake.receive(data);
    if (!received.ok) {
      if (received.reply) ws.send(JSON.stringify(received.reply));
      if (received.close) ws.close(WS_CLOSE_TOO_MANY_MESSAGES, 'Too many messages');
      return;
    }
    const { msg } = received;
    const username = currentName();
    if (playerManager.isBarred(username)) {
      if (msg.type === 'visit_world') ws.send(JSON.stringify(worldRefusal(UNDER_WAY)));
      return;
    }
    try {
      tracked.action(msg.type);

      const homeName = visits?.visitingState(username)?.homeName;
      const guestRefusal = homeName === undefined ? undefined : guestRefusalFor(msg, homeName);
      if (guestRefusal !== undefined) {
        if (guestRefusal !== null) ws.send(JSON.stringify(worldRefusal(guestRefusal)));
        return;
      }

      if (msg.type === 'request_worlds') {
        const listed = homeName === undefined && visits ? visits.trips.worldsFor(username) : Promise.resolve([]);
        const hasDeals = playerManager.hasOpenDeals(username);
        listed.then(worlds => ws.send(JSON.stringify({ type: 'worlds', worlds, ...(hasDeals ? { hasDeals } : {}) } satisfies ServerWorldsMessage)))
          .catch(err => console.error('[Worlds] The worlds could not be listed:', err));
        return;
      }

      if (msg.type === 'visit_world' || msg.type === 'leave_visit') {
        const trip = msg.type === 'visit_world' ? visits?.trips.leave(username, msg.worldId) : isGuestName(username) ? visits?.guests.sendHome(username, { reason: 'player' }) : undefined;
        (trip ?? Promise.resolve('You aren\'t visiting another world.')).then((refusal) => {
          if (refusal !== null) ws.send(JSON.stringify(worldRefusal(refusal)));
        }).catch((err) => {
          console.error(`[Worlds] "${msg.type}" from "${username}" failed:`, err);
          ws.send(JSON.stringify(worldRefusal('That didn\'t work. Try again in a minute.')));
        });
        return;
      }

      if (msg.type === 'request_state') {
        playerManager.sendStateToPlayer(username);
        playerManager.sendCombatResync(ws);
        return;
      }

      if (msg.type === 'combat_view' && typeof msg.visible === 'boolean') {
        playerManager.setCombatView(ws, msg.visible);
        return;
      }

      if (msg.type === 'presence' && typeof msg.visible === 'boolean') {
        playerManager.setPresence(ws, msg.visible);
        return;
      }

      // set_class is handled below — it's the only game action that works without a character
      if (msg.type !== 'set_class') {
        const charSession = playerManager.getSessionByUsername(username);
        if (charSession && !charSession.hasCharacter()) {
          ws.send(JSON.stringify({ type: 'error', message: 'Select a class first' }));
          return;
        }
      }

      const byRoomId = typeof msg.tileId === 'string';
      if (msg.type === 'move' && (byRoomId || (typeof msg.col === 'number' && typeof msg.row === 'number'))) {
        const partyId = playerManager.getSessionByUsername(username)?.getPartyId();
        if (!partyId) {
          ws.send(JSON.stringify(travelRefusal(moveRefusalText('no_party'))));
          return;
        }

        // Only owners and leaders can move the party
        const party = playerManager.parties.getParty(partyId);
        if (party) {
          const member = party.members.find(m => m.username === username);
          if (!member || !canMove(member.role)) {
            ws.send(JSON.stringify(travelRefusal(LEADERS_ONLY.move)));
            return;
          }
        }

        const result = byRoomId
          ? playerManager.handleMoveToRoom(username, msg.tileId, Array.isArray(msg.accept) ? ROUTE_WARNING_KINDS.filter(kind => msg.accept.includes(kind)) : [])
          : playerManager.partyBattles.handleMove(partyId, msg.col, msg.row);
        if (result.success) {
          playerManager.noteOwnTravelOrder(username);
          return;
        }
        if ('confirm' in result) {
          const confirm: ServerRouteConfirmMessage = { type: 'route_confirm', tileId: msg.tileId, warnings: result.confirm };
          ws.send(JSON.stringify(confirm));
        } else if (result.blocked) {
          ws.send(JSON.stringify(toMoveBlockedMessage(result.blocked, playerManager.lockForRefusal(username, result.blocked))));
        } else {
          ws.send(JSON.stringify(travelRefusal(moveRefusalText(result.reason ?? 'no_route'))));
        }
        return;
      }

      if (msg.type === 'inspect_lock') {
        const target = parseLockTarget(msg.target);
        const reply = target ? playerManager.handleInspectLock(username, target) : null;
        if (reply) ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'stop_travel') {
        const partyId = playerManager.getSessionByUsername(username)?.getPartyId();
        if (!partyId) {
          ws.send(JSON.stringify(travelRefusal(moveRefusalText('no_party'))));
          return;
        }
        const member = playerManager.parties.getParty(partyId)?.members.find(m => m.username === username);
        if (!member || !canMove(member.role)) {
          ws.send(JSON.stringify(travelRefusal(LEADERS_ONLY.move)));
          return;
        }
        playerManager.noteOwnTravelOrder(username);
        playerManager.partyBattles.stopTravel(partyId);
        return;
      }

      if (msg.type === 'run') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;

        const partyId = session.getPartyId();
        if (!partyId) return;

        // Only owners and leaders can run
        const party = playerManager.parties.getParty(partyId);
        if (party) {
          const member = party.members.find(m => m.username === username);
          if (!member || !canMove(member.role)) {
            ws.send(JSON.stringify({ type: 'error', message: 'Only owners and leaders can run' }));
            return;
          }
        }

        if (playerManager.partyBattles.isInDungeonRun(partyId)) return;
        if (!playerManager.partyBattles.canEscape(partyId)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Run becomes available 5 seconds into a fight' }));
          return;
        }

        playerManager.partyBattles.escapeBattle(partyId);
        return;
      }

      if (msg.type === 'set_auto_run') {
        const partyId = playerManager.getSessionByUsername(username)?.getPartyId();
        if (!partyId) {
          ws.send(JSON.stringify(travelRefusal(moveRefusalText('no_party'))));
          return;
        }
        if (typeof msg.enabled !== 'boolean') {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid auto run setting' }));
          return;
        }

        const member = playerManager.parties.getParty(partyId)?.members.find(m => m.username === username);
        if (!member || !canMove(member.role)) {
          ws.send(JSON.stringify(travelRefusal(LEADERS_ONLY.autoRun)));
          return;
        }

        playerManager.handleSetAutoRun(username, msg.enabled);
        return;
      }

      if (msg.type === 'enter_dungeon' && typeof msg.col === 'number' && typeof msg.row === 'number' && typeof msg.dungeonId === 'string') {
        const error = playerManager.handleEnterDungeon(username, msg.col, msg.row, msg.dungeonId);
        if (error) ws.send(JSON.stringify(dungeonEntryRefusal(error)));
        return;
      }

      if (msg.type === 'enter_transition' && typeof msg.tileId === 'string') {
        const partyId = playerManager.getSessionByUsername(username)?.getPartyId();
        if (!partyId) {
          ws.send(JSON.stringify(travelRefusal(moveRefusalText('no_party'))));
          return;
        }

        // Only owners and leaders can take the party through a transition.
        const party = playerManager.parties.getParty(partyId);
        if (party) {
          const member = party.members.find(m => m.username === username);
          if (!member || !canMove(member.role)) {
            ws.send(JSON.stringify(travelRefusal(LEADERS_ONLY.travel)));
            return;
          }
        }

        const transitionResult = playerManager.handleEnterTransition(username, msg.tileId);
        if (transitionResult.success) playerManager.noteOwnTravelOrder(username);
        if (!transitionResult.success) {
          if (transitionResult.blocked) {
            const lock = playerManager.lockForRefusal(username, transitionResult.blocked);
            ws.send(JSON.stringify(toMoveBlockedMessage(transitionResult.blocked, lock)));
          } else {
            ws.send(JSON.stringify(travelRefusal(transitionResult.error)));
          }
        }
        return;
      }

      if (msg.type === 'leave_dungeon') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;

        const partyId = session.getPartyId();
        if (!partyId) return;

        // Only owners and leaders can pull the party out of a dungeon.
        const party = playerManager.parties.getParty(partyId);
        if (party) {
          const member = party.members.find(m => m.username === username);
          if (!member || !canMove(member.role)) {
            ws.send(JSON.stringify(travelRefusal(LEADERS_ONLY.leaveDungeon)));
            return;
          }
        }

        playerManager.handleLeaveDungeon(username);
        return;
      }

      if (msg.type === 'equip_skill' && typeof msg.skillId === 'string' && typeof msg.slotIndex === 'number') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        if (!session.handleEquipSkill(msg.skillId, msg.slotIndex)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot equip skill' }));
        }
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'unequip_skill' && typeof msg.slotIndex === 'number') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        session.handleUnequipSkill(msg.slotIndex);
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'set_action_order') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        if (!session.handleSetActionOrder(msg.actionOrder)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot set skill priority' }));
        }
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'set_class' && typeof msg.className === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        if (!ALL_CLASS_NAMES.includes(msg.className as ClassName)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid class' }));
          return;
        }
        const wasNewPlayer = session.isNewPlayer();
        if (!session.setClass(msg.className as ClassName)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot change class' }));
          return;
        }
        playerManager.applyClassChange(username);
        playerManager.sendStateToPlayer(username);
        // Only broadcast welcome for truly new players (not returning from ban/reset)
        if (wasNewPlayer) {
          playerManager.broadcastWelcome(username, msg.className as ClassName);
        }
        return;
      }

      if (msg.type === 'reset_xp_rate') {
        const session = playerManager.getSessionByUsername(username);
        if (session) {
          session.resetXpRate();
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'equip_item' && typeof msg.itemId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        const locked = session.equipLockRefusal(msg.itemId);
        if (locked) {
          ws.send(JSON.stringify(locked));
          return;
        }
        if (!session.handleEquipItem(msg.itemId)) {
          // Check if blocked by full inventory for the equipped item
          const blockInfo = session.getEquipBlockInfo(msg.itemId);
          if (blockInfo) {
            ws.send(JSON.stringify({
              type: 'equip_blocked',
              itemId: msg.itemId,
              blockedByItemId: blockInfo.blockedByItemId,
              blockedBySlot: blockInfo.blockedBySlot,
            }));
          } else {
            ws.send(JSON.stringify({ type: 'error', message: 'Cannot equip item' }));
          }
          return;
        }
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'equip_item_force_destroy' && typeof msg.itemId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        const refusal = session.handleEquipItemForceDestroy(msg.itemId);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'unequip_item' && typeof msg.slot === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        if (!EQUIP_SLOTS.includes(msg.slot)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid slot' }));
          return;
        }

        const refusal = session.handleUnequipItem(msg.slot);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToParty(username);
        return;
      }

      if (msg.type === 'destroy_items' && typeof msg.itemId === 'string' && typeof msg.count === 'number') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        const refusal = session.handleDestroyItems(msg.itemId, msg.count);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      // --- Shop messages ---

      if (msg.type === 'buy_cosmetic') {
        const refusal = playerManager.getSessionByUsername(username)?.buyCosmetic(msg.cosmeticId, msg.seenPrice);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'set_victory_pose') {
        const refusal = playerManager.setVictoryPose(username, msg.emoteId);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        return;
      }

      if (msg.type === 'play_dice') {
        const answer = playerManager.getSessionByUsername(username)?.playDice(msg.stake, msg.bet, msg.seenPays) ?? 'No session';
        ws.send(JSON.stringify(typeof answer === 'string' ? { type: 'error', message: answer } : answer));
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'set_cosmetics') {
        const refusal = playerManager.setCosmetics(username, msg);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        return;
      }

      if (msg.type === 'shop_buy' && typeof msg.itemId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        const refusal = session.handleShopBuy(msg.itemId, msg.seenPrice);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'shop_sell' && typeof msg.itemId === 'string' && typeof msg.quantity === 'number') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }

        const refusal = session.handleSellItems(msg.itemId, msg.quantity, msg.seenPercent);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'shop_sell_many') {
        const session = playerManager.getSessionByUsername(username);
        const refusal = session ? session.handleSellMany(msg.lines, msg.seenPercent) : { type: 'error', message: 'No session' };
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if ((msg.type === 'salvage_items' || msg.type === 'learn_recipe') && typeof msg.itemId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        const refusal = !session ? { type: 'error', message: 'No session' }
          : msg.type === 'salvage_items' ? session.handleSalvageItems(msg.itemId, msg.quantity)
            : session.handleLearnRecipe(msg.itemId);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'bind_town') {
        const refusal = playerManager.getSessionByUsername(username)?.handleBindTown();
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'challenge_boss') {
        const refusal = playerManager.handleChallengeBoss(username);
        if (refusal) ws.send(JSON.stringify(refusal));
        return;
      }

      if (msg.type === 'harvest') {
        const refusal = playerManager.getSessionByUsername(username)?.handleHarvest();
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'use_portal' && typeof msg.itemId === 'string') {
        const result = playerManager.handleUsePortal(username, msg.itemId);
        if (result.success) return;
        ws.send(JSON.stringify({ type: 'error', message: result.error, code: 'item_use_refused' }));
        return;
      }

      if (msg.type === 'use_waypoint' && typeof msg.roomId === 'string') {
        const result = playerManager.handleUseWaypoint(username, msg.roomId);
        if (!result.success) ws.send(JSON.stringify(travelRefusal(result.error)));
        return;
      }

      if (msg.type === 'recall') {
        const result = playerManager.handleRecall(username);
        if (!result.success) ws.send(JSON.stringify(travelRefusal(result.error)));
        return;
      }

      // --- Loadout messages ---

      if (msg.type === 'save_loadout' || msg.type === 'update_loadout' || msg.type === 'rename_loadout' || msg.type === 'delete_loadout') {
        const session = playerManager.getSessionByUsername(username);
        const refusal = !session ? { type: 'error', message: 'No session' }
          : msg.type === 'save_loadout' ? session.handleSaveLoadout(msg.name)
            : msg.type === 'update_loadout' ? session.handleUpdateLoadout(msg.id)
              : msg.type === 'rename_loadout' ? session.handleRenameLoadout(msg.id, msg.name)
                : session.handleDeleteLoadout(msg.id);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'apply_loadout') {
        const session = playerManager.getSessionByUsername(username);
        const result = session ? session.handleApplyLoadout(msg.id) : { type: 'error', message: 'No session' };
        if (result.type === 'loadout_applied') playerManager.sendStateToParty(username);
        ws.send(JSON.stringify(result));
        return;
      }

      // --- Crafting messages ---

      if (msg.type === 'craft_queue' && typeof msg.recipeId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        const result = session.handleCraftQueue(msg.recipeId, Date.now(), parseEnhanceChoice(msg.choice), msg.destinationTileId);
        if (!result.ok) {
          ws.send(JSON.stringify(result.reason === 'item_protected' ? result.refusal : { type: 'error', message: ENQUEUE_ERROR_TEXT[result.reason] ?? 'Cannot queue recipe' }));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'artisan_order' && typeof msg.recipeId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        const choice = parseEnhanceChoice(msg.choice);
        const refusal = !session ? 'No session' : !choice ? ENQUEUE_ERROR_TEXT.no_target : session.handleArtisanOrder(msg.recipeId, choice);
        if (refusal) {
          ws.send(JSON.stringify(typeof refusal === 'string' ? { type: 'error', message: refusal } : refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'set_potion_belt' && typeof msg.slot === 'number' && (typeof msg.itemId === 'string' || msg.itemId === null)) {
        const session = playerManager.getSessionByUsername(username);
        const refusal = session ? session.handleSetPotionBelt(msg.slot, msg.itemId) : 'No session';
        if (refusal) {
          ws.send(JSON.stringify({ type: 'error', message: refusal }));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'drink_elixir' && typeof msg.itemId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        const refusal = session ? session.handleDrinkElixir(msg.itemId) : 'No session';
        if (refusal) {
          ws.send(JSON.stringify({ type: 'error', message: refusal }));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'vote_boon') {
        playerManager.handleVoteBoon(username, msg);
        return;
      }

      if (msg.type === 'use_combat_scroll') {
        const refusal = playerManager.handleUseCombatScroll(username, msg);
        if (refusal) {
          ws.send(JSON.stringify(refusal));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'commission_request' && typeof msg.crafter === 'string' && typeof msg.recipeId === 'string') {
        const choice = parseEnhanceChoice(msg.choice);
        const tip = msg.tipGold === undefined ? 0 : msg.tipGold;
        const refusal = !choice
          ? ENQUEUE_ERROR_TEXT.no_target
          : typeof tip !== 'number' ? 'Invalid tip.' : playerManager.requestCommission(username, msg.crafter, msg.recipeId, choice, tip);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        return;
      }

      if (msg.type === 'commission_respond' && typeof msg.id === 'string' && typeof msg.accept === 'boolean') {
        const refusal = playerManager.respondCommission(username, msg.id, msg.accept);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        return;
      }

      if (msg.type === 'commission_withdraw' && typeof msg.id === 'string') {
        const refusal = playerManager.withdrawCommission(username, msg.id);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal }));
        return;
      }

      if (msg.type === 'request_market') {
        const reply = playerManager.market.page(username, msg.view === 'mine' ? 'mine' : 'browse', msg.query);
        if (reply) ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'market_list' && typeof msg.itemId === 'string') {
        ws.send(JSON.stringify(playerManager.market.list(username, msg.itemId, msg.quantity, msg.price, msg)));
        return;
      }

      if (msg.type === 'market_buy' && typeof msg.listingId === 'string') {
        ws.send(JSON.stringify(playerManager.market.buy(username, msg.listingId, msg.price)));
        return;
      }

      if (msg.type === 'market_cancel' && typeof msg.listingId === 'string') {
        ws.send(JSON.stringify(playerManager.market.cancel(username, msg.listingId)));
        return;
      }

      if (msg.type === 'craft_cancel' && typeof msg.index === 'number') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify({ type: 'error', message: 'No session' }));
          return;
        }
        if (!session.handleCraftCancel(msg.index)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Cannot cancel that job' }));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      // --- Quest messages ---

      if (msg.type === 'accept_quest' && typeof msg.questId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify(questRefusal('No session', msg.questId)));
          return;
        }
        const partySize = playerManager.getPartySize(username);
        const result = session.handleAcceptQuest(msg.questId, partySize);
        if (!result.success) {
          ws.send(JSON.stringify(questRefusal(result.error ?? 'Cannot accept quest', msg.questId)));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'abandon_quest' && typeof msg.questId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        const result = session ? session.handleAbandonQuest(msg.questId) : { success: false, error: 'No session' };
        if (!result.success) {
          ws.send(JSON.stringify(questRefusal(result.error ?? 'Cannot abandon quest', msg.questId)));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'quest_screen_opened' && isQuestScreen(msg.screen)) {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        session.quests.applyOpen(msg.screen, gameLoop.contentStore.getQuestCatalog());
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'turn_in_quest' && typeof msg.questId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) {
          ws.send(JSON.stringify(questRefusal('No session', msg.questId)));
          return;
        }
        const result = session.handleTurnInQuest(msg.questId);
        if (!result.success) {
          ws.send(JSON.stringify(questRefusal(result.error ?? 'Cannot turn in quest', msg.questId)));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      // --- View player profile ---
      if (msg.type === 'view_player' && typeof msg.username === 'string') {
        const targetSession = playerManager.characterOf(msg.username);
        if (!targetSession) {
          ws.send(JSON.stringify({ type: 'error', message: 'Player not found' }));
          return;
        }
        const profile = targetSession.getPublicProfile();
        if (!profile) {
          ws.send(JSON.stringify({ type: 'error', message: 'Player has no character yet' }));
          return;
        }
        const guild = playerManager.guilds.getPlayerGuild(msg.username);
        const partyId = targetSession.getPartyId();
        const party = partyId ? playerManager.parties.getParty(partyId) : null;

        // Build party member list
        const partyMembers = (party?.members ?? []).map(m => {
          const s = playerManager.getSessionByUsername(m.username);
          return { username: m.username, className: s?.getClassName() ?? undefined, level: s?.getLevel() };
        });

        ws.send(JSON.stringify({
          type: 'player_profile',
          username: msg.username,
          className: profile.className,
          level: profile.level,
          guildName: guild?.info.name ?? null,
          guildTag: guild?.info.tag,
          guildLevel: guild ? playerManager.guildLevels.levelOf(guild) : undefined,
          guildApply: playerManager.guildApplyView(username, guild),
          equipment: profile.equipment,
          skillLoadout: profile.skillLoadout,
          ...profileDefinitions(gameLoop.contentStore, profile.equipment, profile.className),
          partyMembers,
          goTo: playerManager.goToView(username, msg.username),
          place: playerManager.playerPlace(username, msg.username),
          home: playerManager.homes.profileOf(username, msg.username),
          look: targetSession.getLook(),
          wornNames: targetSession.getWornNames(),
          ...(targetSession.isMentor() ? { mentor: true } : {}),
          ...(playerManager.away.has(msg.username) ? { away: true } : {}),
          ...(isGuestName(msg.username) ? { visitingFrom: visits?.homeOf(msg.username)?.homeName } : {}),
        }));
        return;
      }

      if (msg.type === 'go_to_player' && typeof msg.username === 'string') {
        const pickUp = msg.pickUp === true;
        const accept = Array.isArray(msg.accept) ? msg.accept : [];
        const reply = goToPlayerReply(playerManager.goToPlayer(username, msg.username, { pickUp, accept }), msg.username, pickUp);
        if (reply) ws.send(JSON.stringify(reply));
        return;
      }

      // --- Social messages ---

      if (msg.type === 'send_friend_request' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const found = playerManager.friendRequestTarget(username, msg.username);
        if ('refusal' in found) {
          ws.send(JSON.stringify(friendRefusal(found.refusal)));
          return;
        }
        const { target } = found;
        if (!friendRequestLimits.allows(username)) {
          ws.send(JSON.stringify(friendRefusal(FRIEND_REQUEST_LIMIT_REFUSAL)));
          return;
        }
        const result = playerManager.friends.sendRequest(username, target);
        if (result !== 'created' && result !== 'auto_accepted') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        friendRequestLimits.take(username);
        playerManager.syncFriendState(username, target);
        if (result === 'created') {
          playerManager.notify.notify(target, 'friend_request_received', {
            title: 'Friend request',
            body: `${username} sent you a friend request.`,
            payload: { fromUsername: username },
          }, { dedupeKey: username, withinMs: FRIEND_REQUEST_NOTICE_WINDOW_MS });
        } else {
          // Mutual request — target's earlier outgoing request just got auto-accepted.
          playerManager.notify.notify(target, 'friend_request_accepted', {
            title: 'Friend request accepted',
            body: `You and ${username} are now friends!`,
            payload: { username },
          });
        }
        return;
      }

      if (msg.type === 'accept_friend_request' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const result = playerManager.friends.acceptRequest(username, msg.username);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        playerManager.syncFriendState(username, msg.username);
        playerManager.notify.notify(msg.username, 'friend_request_accepted', {
          title: 'Friend request accepted',
          body: `${username} accepted your friend request.`,
          payload: { username },
        });
        return;
      }

      if (msg.type === 'decline_friend_request' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const result = playerManager.friends.declineRequest(username, msg.username);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        playerManager.syncFriendState(username, msg.username);
        return;
      }

      if (msg.type === 'revoke_friend_request' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const result = playerManager.friends.revokeRequest(username, msg.username);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        playerManager.syncFriendState(username, msg.username);
        return;
      }

      if (msg.type === 'remove_friend' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        playerManager.removeFriend(username, msg.username);
        return;
      }

      if (msg.type === 'request_friend_invites' || msg.type === 'create_friend_invite' || msg.type === 'revoke_friend_invite') {
        const change = msg.type === 'create_friend_invite' ? playerManager.createFriendInvite(username)
          : msg.type === 'revoke_friend_invite' ? playerManager.revokeFriendInvite(username, msg.id)
            : Promise.resolve(null);
        change.catch(err => {
          console.error(`[WS] "${msg.type}" from "${username}" failed:`, err);
          return 'That didn\'t work. Try again in a moment.';
        }).then(refusal => {
          if (ws.readyState !== ws.OPEN) return;
          if (refusal) ws.send(JSON.stringify(friendRefusal(refusal)));
          const reply = playerManager.buildFriendInvites(currentName());
          if (reply) ws.send(JSON.stringify(isWorldFull() ? { ...reply, worldFull: true } : reply));
        }).catch(err => console.error(`[WS] Could not answer "${msg.type}" from "${username}":`, err));
        return;
      }

      if (msg.type === 'block_user' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const validLevels = ['dm', 'all'];
        if (!validLevels.includes(msg.level)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid block level' }));
          return;
        }
        playerManager.blockPlayer(username, msg.username, msg.level);
        return;
      }

      if (msg.type === 'set_privacy') {
        playerManager.setPrivacy(username, msg.privacy);
        return;
      }

      if (msg.type === 'answer_message_request') {
        playerManager.answerMessageRequest(username, msg.username, msg.accept);
        return;
      }

      if (msg.type === 'request_player_locations') {
        const reply = playerManager.playerLocations(username);
        if (reply) ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'submit_theme' || msg.type === 'withdraw_theme' || msg.type === 'request_theme_submissions') {
        themeSubmissions.handle(currentName, msg).then(reply => ws.send(JSON.stringify(reply)));
        return;
      }

      if (msg.type === 'report_player' && typeof msg.username === 'string' && isReportReason(msg.reason) && typeof msg.details === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const reply = (ok: boolean, message: string): void => ws.send(JSON.stringify({ type: 'report_result', ok, message }));
        if (!playerManager.getSessionByUsername(msg.username) && !playerManager.away.has(msg.username)) {
          reply(false, REPORT_UNKNOWN_PLAYER);
          return;
        }
        reports.submit({ reporter: username, target: msg.username, reason: msg.reason, details: msg.details, history: playerManager.reportableHistory(username), guild: playerManager.guilds.reportedText(msg.username, username) })
          .then(refusal => reply(!refusal, refusal ?? 'Report sent. Thank you.'))
          .catch(err => {
            console.error('[Reports] Could not store a report:', err);
            reply(false, 'Your report couldn\'t be sent. Please try again.');
          });
        return;
      }

      if (msg.type === 'unblock_user' && typeof msg.username === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const blocked = session.getBlockedUsers();
        delete blocked[msg.username];
        session.setBlockedUsers(blocked);
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'set_combat_prefs') {
        if (!isAutoRetreatPct(msg.autoRetreatBelowPct)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid auto-retreat setting' }));
          return;
        }
        playerManager.handleSetCombatPrefs(username, msg.autoRetreatBelowPct);
        return;
      }

      if (msg.type === 'request_forecast') {
        const target = parseForecastRequestTarget(msg.target);
        if (!target) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid forecast target' }));
          return;
        }
        playerManager.handleForecastRequest(username, target, (reply) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(reply));
        });
        return;
      }

      if (msg.type === 'ack_recap' && typeof msg.id === 'string') {
        playerManager.handleAckRecap(username, msg.id);
        return;
      }

      if (msg.type === 'ack_dungeon_result' && typeof msg.id === 'string') {
        playerManager.handleAckDungeonResult(username, msg.id);
        return;
      }

      if (msg.type === 'request_cutscene') {
        if (ws.bufferedAmount > COMBAT_BACKPRESSURE_BYTES) return;
        const scene = playerManager.buildCutscene(username, msg.cutsceneId);
        if (scene) ws.send(JSON.stringify(scene));
        return;
      }

      if (msg.type === 'request_lore') {
        if (ws.bufferedAmount > COMBAT_BACKPRESSURE_BYTES) return;
        const page = playerManager.buildLorePage(username, msg.loreId);
        if (page) ws.send(JSON.stringify(page));
        return;
      }

      if (msg.type === 'ack_cutscene') {
        if (msg.left) playerManager.handleLeaveCutscene(username, msg.cutsceneId, msg.at);
        else playerManager.handleAckCutscene(username, msg.cutsceneId, msg.at, ws);
        return;
      }

      if (msg.type === 'npc_talked') {
        playerManager.handleNpcTalked(username, msg.npcId);
        return;
      }

      if (msg.type === 'set_cutscene_autoplay') {
        playerManager.handleSetCutsceneAutoplay(username, msg.enabled);
        return;
      }

      if (msg.type === 'request_bestiary') {
        const bestiary = playerManager.buildBestiary(username);
        if (bestiary) ws.send(JSON.stringify(bestiary));
        return;
      }

      if (msg.type === 'request_codex') {
        if (ws.bufferedAmount > COMBAT_BACKPRESSURE_BYTES) return;
        const codex = playerManager.buildCodex(username);
        if (codex) ws.send(JSON.stringify(codex));
        return;
      }

      if (msg.type === 'set_chat_preferences' && typeof msg.sendChannel === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (session) {
          session.setChatSendChannel(msg.sendChannel);
          session.setChatDmTarget(msg.dmTarget ?? '');
        }
        return;
      }

      if (msg.type === 'set_chat_seen' && typeof msg.seenAt === 'number') {
        playerManager.markChatSeen(username, msg.seenAt, ws);
        return;
      }

      // --- Notification messages ---

      if (msg.type === 'set_chat_focus') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        if (typeof msg.channelType === 'string' && typeof msg.channelId === 'string') {
          session.setChatFocus({ channelType: msg.channelType, channelId: msg.channelId });
        } else {
          session.setChatFocus(null);
        }
        return;
      }

      if (msg.type === 'mark_notification_read' && typeof msg.id === 'string') {
        if (playerManager.notifications.markRead(username, msg.id)) {
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'mark_all_notifications_read') {
        playerManager.notifications.markAllRead(username);
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'dismiss_notification' && typeof msg.id === 'string') {
        if (playerManager.notifications.removeEntry(username, msg.id)) {
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'clear_all_notifications') {
        playerManager.notifications.clearAll(username);
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'set_notification_preferences' && msg.preferences && typeof msg.preferences === 'object') {
        const session = playerManager.getSessionByUsername(username);
        if (session) {
          session.setNotificationPreferences(parseNotificationPreferences(msg.preferences));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'register_push_subscription' && msg.subscription && typeof msg.subscription === 'object') {
        const session = playerManager.getSessionByUsername(username);
        if (session) {
          session.addPushSubscription(msg.subscription);
        }
        return;
      }

      if (msg.type === 'unregister_push_subscription' && typeof msg.endpoint === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (session) {
          session.removePushSubscription(msg.endpoint);
        }
        return;
      }

      // --- Guild messages ---

      if (msg.type === 'create_guild' && typeof msg.name === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const result = playerManager.guilds.createGuild(username, msg.name, session.getLevel(), typeof msg.tag === 'string' ? msg.tag : '');
        if (typeof result === 'string') {
          ws.send(JSON.stringify(guildRefusal(result)));
          return;
        }
        session.setGuildId(result.id);
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'leave_guild') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.leaveGuild(username);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'invite_guild' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.inviteToGuild(username, msg.username);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'accept_guild_invite' && typeof msg.guildId === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.acceptGuildInvite(username, msg.guildId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'decline_guild_invite' && typeof msg.guildId === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.declineGuildInvite(username, msg.guildId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'kick_guild_member' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.kickGuildMember(username, msg.username);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'set_guild_rank' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.setGuildRank(username, msg.username, msg.rank);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'transfer_guild_leadership' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.transferGuildLeadership(username, msg.username);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'set_guild_info') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.setGuildInfo(username, {
          ...(typeof msg.motd === 'string' ? { motd: msg.motd } : {}),
          ...(typeof msg.description === 'string' ? { description: msg.description } : {}),
        });
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'set_guild_tag' && typeof msg.tag === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.setGuildTag(username, msg.tag);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'set_guild_permissions') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.setGuildPermissions(username, msg.permissions, msg.joinRank);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'request_guild_log') {
        const log = playerManager.buildGuildLog(username);
        ws.send(JSON.stringify(typeof log === 'string' ? guildRefusal(log) : log));
        return;
      }

      if (msg.type === 'apply_guild' && typeof msg.guildId === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.applyToGuild(username, msg.guildId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'withdraw_guild_application' && typeof msg.guildId === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.withdrawGuildApplication(username, msg.guildId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'answer_guild_application' && typeof msg.username === 'string' && typeof msg.accept === 'boolean') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.answerGuildApplication(username, msg.username, msg.accept);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'set_guild_listing' && typeof msg.listed === 'boolean') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.setGuildListing(username, msg.listed, msg.focus ?? null);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'mute_guild_member' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.muteGuildMember(username, msg.username, msg.minutes);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'unmute_guild_member' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.unmuteGuildMember(username, msg.username);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'delete_guild_message' && typeof msg.messageId === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.deleteGuildMessage(username, msg.messageId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'request_guild_list') {
        const reply = playerManager.buildGuildList(username, msg.query);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'request_guild_leaderboard') {
        const reply = playerManager.buildGuildLeaderboard(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'request_season') {
        const reply = playerManager.buildSeason(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? { type: 'error', message: reply, code: 'season_refused' } : reply));
        return;
      }

      if (msg.type === 'request_arenas') {
        const reply = playerManager.buildArenas(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? arenaRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'arena_propose' || msg.type === 'arena_answer' || msg.type === 'arena_withdraw' || msg.type === 'arena_use_positions' || msg.type === 'arena_enter_tournament') {
        const refusal = playerManager.changeArenaTeam(username, msg);
        if (refusal) ws.send(JSON.stringify(arenaRefusal(refusal)));
        const reply = playerManager.buildArenas(username, { answering: !refusal });
        if (typeof reply !== 'string') ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'request_arena_match') {
        playerManager.readArenaMatch(username, msg.matchId)
          .then(reply => ws.send(JSON.stringify(typeof reply === 'string' ? arenaRefusal(reply) : reply)))
          .catch(err => console.error('[Arenas] Could not read a match:', err));
        return;
      }

      if (msg.type === 'request_dungeon_records') {
        const reply = playerManager.buildDungeonRecords(username, msg.dungeonId);
        ws.send(JSON.stringify(typeof reply === 'string' ? { type: 'error', message: reply, code: 'dungeon_records_refused' } : reply));
        return;
      }

      if (msg.type === 'request_guild_bank' && typeof msg.guildId === 'string') {
        const reply = playerManager.buildGuildBank(username, msg.guildId, { log: msg.log === true });
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if ((msg.type === 'guild_bank_deposit' || msg.type === 'guild_bank_withdraw') && typeof msg.guildId === 'string') {
        const itemId = typeof msg.itemId === 'string' ? msg.itemId : null;
        const refusal = playerManager.moveGuildBank(username, msg.type === 'guild_bank_deposit' ? 'deposit' : 'withdraw', msg.guildId, itemId, msg.amount);
        if (refusal) ws.send(JSON.stringify(typeof refusal === 'string' ? guildRefusal(refusal) : refusal));
        const reply = playerManager.buildGuildBank(username, msg.guildId, { answering: true });
        if (typeof reply !== 'string') ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'set_guild_bank_limits') {
        const refusal = playerManager.setGuildBankLimits(username, msg.limits);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'create_guild_event' && typeof msg.title === 'string' && typeof msg.startsAt === 'number') {
        const refusal = playerManager.createGuildEvent(username, msg.title, msg.startsAt, typeof msg.dungeonId === 'string' ? msg.dungeonId : undefined);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'cancel_guild_event' && typeof msg.id === 'string') {
        const refusal = playerManager.cancelGuildEvent(username, msg.id);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'answer_guild_event' && typeof msg.id === 'string') {
        const refusal = playerManager.answerGuildEvent(username, msg.id, msg.answer);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'request_guild_achievements') {
        const reply = playerManager.buildGuildAchievements(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'request_guild_progress') {
        const reply = playerManager.buildGuildProgress(username, msg.guildId);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'buy_guild_perk') {
        const { refusal, progress } = playerManager.buyGuildPerk(username, msg.guildId, msg.perkId, msg.cost);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        if (progress) ws.send(JSON.stringify(progress));
        return;
      }

      if (msg.type === 'set_guild_hall_style') {
        const refusal = playerManager.setGuildHallStyle(username, msg.guildId, msg.perkId);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'offer_guild_alliance' || msg.type === 'answer_guild_alliance' || msg.type === 'withdraw_guild_alliance' || msg.type === 'end_guild_alliance') {
        if (!playerManager.getSessionByUsername(username)) return;
        const refusal = playerManager.handleGuildAlliance(username, msg);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        return;
      }

      if (msg.type === 'request_guild_war') {
        const reply = playerManager.buildGuildWar(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'set_guild_war_ready' || msg.type === 'set_guild_war_team') {
        const refusal = msg.type === 'set_guild_war_ready'
          ? playerManager.setGuildWarReady(username, msg.ready)
          : playerManager.setGuildWarTeam(username, msg.roomId, msg.fighters);
        if (refusal) ws.send(JSON.stringify(guildRefusal(refusal)));
        const reply = playerManager.buildGuildWar(username, { answering: true });
        if (typeof reply !== 'string') ws.send(JSON.stringify(reply));
        return;
      }

      if (msg.type === 'request_guild_war_history') {
        const reply = playerManager.buildGuildWarHistory(username, msg.roomId, msg.before);
        ws.send(JSON.stringify(typeof reply === 'string' ? guildRefusal(reply) : reply));
        return;
      }

      // --- Chat messages ---

      if (msg.type === 'send_chat' && typeof msg.text === 'string') {
        const refusal = playerManager.sendPlayerChat(username, msg.channelType, msg.channelId, msg.text);
        if (refusal) ws.send(JSON.stringify(chatRefusal(refusal)));
        return;
      }

      if (msg.type === 'use_emote') {
        const refusal = playerManager.useEmote(username, msg.emoteId);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal, code: 'emote_refused' }));
        return;
      }

      if (msg.type === 'sync_chat') {
        const sinceId = typeof msg.sinceId === 'string' ? msg.sinceId : undefined;
        const result = playerManager.syncChatForPlayer(username, sinceId);
        ws.send(JSON.stringify({
          type: 'sync_chat',
          messages: result.messages,
          full: result.full,
          removed: result.removed,
          reactions: result.reactions,
        }));
        ws.send(JSON.stringify(playerManager.messageRequestsFor(username)));
        return;
      }

      if (msg.type === 'react_chat') {
        const refusal = playerManager.reactToChat(username, msg.messageId, msg.emoji, msg.on);
        if (refusal) ws.send(JSON.stringify({ type: 'error', message: refusal, code: 'reaction_refused' }));
        return;
      }

      // --- Party messages ---

      if (msg.type === 'create_party') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;
        const result = playerManager.parties.createParty(
          username,
          (u) => playerManager.getSessionByUsername(u)?.getPartyId() ?? null,
          (u, id) => playerManager.getSessionByUsername(u)?.setPartyId(id ?? null),
        );
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        playerManager.sendStateToPlayer(username);
        return;
      }

      if (msg.type === 'invite_party' && typeof msg.username === 'string') {
        if (!playerManager.getSessionByUsername(username)) return;
        const error = playerManager.inviteToParty(username, msg.username);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'accept_party_invite' && typeof msg.partyId === 'string') {
        const error = playerManager.acceptPartyInvite(username, msg.partyId);
        if (error) {
          ws.send(JSON.stringify(partyRefusal(error)));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'decline_party_invite' && typeof msg.partyId === 'string') {
        const error = playerManager.declinePartyInvite(username, msg.partyId);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'revoke_party_invite' && typeof msg.username === 'string') {
        const error = playerManager.revokePartyInvite(username, msg.username);
        if (error) {
          ws.send(JSON.stringify(partyRefusal(error)));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'stop_party_trip') {
        const error = playerManager.stopPartyTrip(username);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'join_dungeon_finder' || msg.type === 'leave_dungeon_finder' || msg.type === 'answer_dungeon_offer' || msg.type === 'ready_dungeon_group') {
        const error = handleDungeonFinderMessage(playerManager, username, msg);
        if (error) {
          ws.send(JSON.stringify(partyRefusal(error)));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'leave_guild_hall_floor') {
        playerManager.hallFloors.leave(username);
        return;
      }

      if (msg.type === 'request_guild_hall_floor' || msg.type === 'lay_guild_hall_floor' || msg.type === 'edit_guild_hall') {
        const error = handleHallFloorMessage(playerManager.hallFloors, username, msg);
        if (error) ws.send(JSON.stringify({ type: 'error', message: error, code: 'hall_refused' } satisfies ServerErrorMessage));
        return;
      }

      if (msg.type === 'request_homes') {
        ws.send(JSON.stringify(playerManager.homes.open(username)));
        return;
      }

      if (msg.type === 'leave_home') {
        playerManager.homes.leave(username);
        return;
      }

      if (msg.type === 'claim_home' || msg.type === 'edit_home' || msg.type === 'set_home_visitors' || msg.type === 'visit_home' || msg.type === 'invite_to_home') {
        const error = handleHomeMessage(playerManager.homes, username, msg);
        if (error) ws.send(JSON.stringify({ type: 'error', message: error, code: 'home_refused' } satisfies ServerErrorMessage));
        return;
      }

      if (msg.type === 'request_inn_board') {
        const reply = playerManager.buildInnBoard(username);
        ws.send(JSON.stringify(typeof reply === 'string' ? partyRefusal(reply) : reply));
        return;
      }

      if (msg.type === 'post_inn_notice') {
        const error = playerManager.postInnNotice(username, msg.aims);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'remove_inn_notice') {
        playerManager.removeInnNotice(username);
        return;
      }

      if (msg.type === 'request_party_join' && typeof msg.username === 'string') {
        const error = playerManager.requestPartyJoin(username, msg.username);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'withdraw_party_join_request') {
        const error = playerManager.withdrawJoinRequest(username);
        if (error) {
          ws.send(JSON.stringify(partyRefusal(error)));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'accept_party_join_request' && msg.pickUp === true && typeof msg.username === 'string') {
        const result = playerManager.acceptJoinRequestAndPickUp(username, msg.username);
        const reply = goToPlayerReply(result, msg.username, true);
        if (reply) ws.send(JSON.stringify(reply));
        if (reply?.type === 'error') playerManager.sendStateToPlayer(username);
        return;
      }

      if ((msg.type === 'accept_party_join_request' || msg.type === 'decline_party_join_request') && typeof msg.username === 'string') {
        const error = msg.type === 'accept_party_join_request'
          ? playerManager.acceptJoinRequest(username, msg.username)
          : playerManager.declineJoinRequest(username, msg.username);
        if (error) {
          ws.send(JSON.stringify(partyRefusal(error)));
          playerManager.sendStateToPlayer(username);
        }
        return;
      }

      if (msg.type === 'set_party_auto_accept') {
        playerManager.setPartyAutoAccept(username, msg.autoAccept);
        return;
      }

      if (msg.type === 'set_mentor') {
        const error = playerManager.setMentor(username, msg.enabled);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'leave_party') {
        const error = playerManager.leaveParty(username);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'kick_party_member' && typeof msg.username === 'string') {
        const error = playerManager.kickPartyMember(username, msg.username);
        if (error) ws.send(JSON.stringify(partyRefusal(error)));
        return;
      }

      if (msg.type === 'set_party_grid_position' && typeof msg.position === 'number') {
        const getPartyId = (u: string) => playerManager.getSessionByUsername(u)?.getPartyId() ?? null;
        const result = msg.henchmanInstanceId
          ? playerManager.parties.setHenchmanGridPosition(username, msg.henchmanInstanceId, msg.position, getPartyId)
          : playerManager.parties.setGridPosition(username, msg.position, getPartyId);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        const session = playerManager.getSessionByUsername(username);
        const partyId = session?.getPartyId();
        if (partyId) {
          const party = playerManager.parties.getParty(partyId);
          if (party) {
            for (const m of party.members) {
              playerManager.sendStateToPlayer(m.username);
            }
          }
        }
        return;
      }

      if (msg.type === 'hire_henchman' && typeof msg.henchmanId === 'string') {
        const session = playerManager.getSessionByUsername(username);
        if (!session) return;

        const shop = session.getCurrentShop();
        if (!shop?.henchmanIds?.includes(msg.henchmanId)) {
          ws.send(JSON.stringify({ type: 'error', message: 'That henchman is not for hire here.' }));
          return;
        }
        const def = gameLoop.contentStore.getHenchman(msg.henchmanId);
        if (!def) {
          ws.send(JSON.stringify({ type: 'error', message: 'That henchman is no longer available.' }));
          return;
        }

        const replaceInstanceId = typeof msg.replaceInstanceId === 'string' ? msg.replaceInstanceId : undefined;
        const partyIdForHire = session.getPartyId();
        const outgoing = partyIdForHire && replaceInstanceId
          ? playerManager.parties.getHenchmen(partyIdForHire).find(h => h.instanceId === replaceInstanceId)
          : undefined;
        const outgoingName = outgoing
          ? gameLoop.contentStore.getHenchman(outgoing.henchmanId)?.name
          : undefined;

        const result = playerManager.hireHenchman(username, msg.henchmanId, session.getMapId(), replaceInstanceId);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        session.noteCodexShop(shop.id);

        const partyId = session.getPartyId();
        if (partyId) {
          const party = playerManager.parties.getParty(partyId);
          for (const m of party?.members ?? []) {
            const s = playerManager.getSessionByUsername(m.username);
            if (outgoingName) s?.addLogEntry(`${outgoingName} leaves the party.`, 'notice');
            s?.addLogEntry(`${def.name} joins the party.`, 'notice');
          }
          playerManager.partyBattles.henchmenChanged(partyId, [result]);
          for (const m of party?.members ?? []) playerManager.sendStateToPlayer(m.username);
        }
        return;
      }

      if (msg.type === 'dismiss_henchman' && typeof msg.instanceId === 'string') {
        const result = playerManager.dismissHenchman(username, msg.instanceId);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }

        // No handlePartyLeave/notify here — both assume a real account.
        const name = gameLoop.contentStore.getHenchman(result.henchmanId)?.name ?? 'Your henchman';
        const session = playerManager.getSessionByUsername(username);
        const partyId = session?.getPartyId();
        if (partyId) {
          const party = playerManager.parties.getParty(partyId);
          for (const m of party?.members ?? []) {
            playerManager.getSessionByUsername(m.username)?.addLogEntry(`${name} leaves the party.`, 'notice');
          }
          playerManager.partyBattles.henchmenChanged(partyId);
          for (const m of party?.members ?? []) playerManager.sendStateToPlayer(m.username);
        }
        return;
      }

      if (msg.type === 'promote_party_leader' && typeof msg.username === 'string') {
        const result = playerManager.parties.promoteLeader(
          username,
          msg.username,
          (u) => playerManager.getSessionByUsername(u)?.getPartyId() ?? null,
        );
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        const session = playerManager.getSessionByUsername(username);
        const partyId = session?.getPartyId();
        if (partyId) {
          playerManager.broadcastPartyEvent(
            partyId,
            msg.username,
            'You were promoted to party leader.',
            `${msg.username} was promoted to party leader.`,
          );
          playerManager.notify.notify(msg.username, 'party_promoted', {
            title: 'Party',
            body: 'You were promoted to party leader.',
            payload: {},
          });
          const party = playerManager.parties.getParty(partyId);
          if (party) {
            for (const m of party.members) {
              playerManager.sendStateToPlayer(m.username);
            }
          }
        }
        return;
      }

      if (msg.type === 'demote_party_member' && typeof msg.username === 'string') {
        const result = playerManager.parties.demoteLeader(
          username,
          msg.username,
          (u) => playerManager.getSessionByUsername(u)?.getPartyId() ?? null,
        );
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        const session = playerManager.getSessionByUsername(username);
        const partyId = session?.getPartyId();
        if (partyId) {
          playerManager.broadcastPartyEvent(
            partyId,
            msg.username,
            'You were demoted from party leader.',
            `${msg.username} was demoted from party leader.`,
          );
          playerManager.notify.notify(msg.username, 'party_demoted', {
            title: 'Party',
            body: 'You were demoted from party leader.',
            payload: {},
          });
          const party = playerManager.parties.getParty(partyId);
          if (party) {
            for (const m of party.members) {
              playerManager.sendStateToPlayer(m.username);
            }
          }
        }
        return;
      }

      if (msg.type === 'transfer_party_ownership' && typeof msg.username === 'string') {
        const result = playerManager.transferPartyOwnership(username, msg.username);
        if (typeof result === 'string') {
          ws.send(JSON.stringify({ type: 'error', message: result }));
          return;
        }
        const session = playerManager.getSessionByUsername(username);
        const partyId = session?.getPartyId();
        if (partyId) {
          playerManager.broadcastPartyEvent(
            partyId,
            msg.username,
            'You became the new party owner.',
            `${msg.username} became the new party owner.`,
          );
          playerManager.notify.notify(msg.username, 'party_ownership_transferred', {
            title: 'Party ownership',
            body: 'You became the new party owner.',
            payload: {},
          });
          const party = playerManager.parties.getParty(partyId);
          if (party) {
            for (const m of party.members) {
              playerManager.sendStateToPlayer(m.username);
            }
          }
        }
        return;
      }

      // --- Trade messages (asynchronous) ---

      if (msg.type === 'propose_trade' && typeof msg.targetUsername === 'string') {
        const refusal = playerManager.proposeTrade(username, msg.targetUsername, msg.items, msg.gold);
        if (refusal) ws.send(JSON.stringify(refusal));
        return;
      }

      if (msg.type === 'counter_trade' && typeof msg.tradeId === 'string') {
        const refusal = playerManager.counterTrade(username, msg.tradeId, msg.items, msg.gold);
        if (refusal) ws.send(JSON.stringify(refusal));
        return;
      }

      if (msg.type === 'confirm_trade' && typeof msg.tradeId === 'string') {
        // A missing nonce is treated as a stale one.
        const refusal = playerManager.confirmTrade(username, msg.tradeId, typeof msg.nonce === 'string' ? msg.nonce : '', msg.gold);
        if (refusal) ws.send(JSON.stringify(refusal));
        return;
      }

      if (msg.type === 'cancel_trade' && typeof msg.tradeId === 'string') {
        playerManager.cancelTrade(username, msg.tradeId);
        return;
      }

      // --- Gift / Mailbox messages ---

      if (msg.type === 'send_gift' && typeof msg.targetUsername === 'string') {
        const itemId = typeof msg.itemId === 'string' ? msg.itemId : null;
        const refusal = playerManager.sendGift(username, msg.targetUsername, itemId, msg.quantity ?? 0, msg.gold ?? 0);
        if (refusal) ws.send(JSON.stringify(typeof refusal === 'string' ? giftRefusal(refusal) : refusal));
        return;
      }

      if (msg.type === 'accept_gift' && typeof msg.entryId === 'string') {
        const refusal = playerManager.acceptGift(username, msg.entryId);
        if (refusal) ws.send(JSON.stringify(giftRefusal(refusal)));
        return;
      }

      if (msg.type === 'deny_gift' && typeof msg.entryId === 'string') {
        const refusal = playerManager.denyGift(username, msg.entryId, msg.discard === true);
        if (refusal) ws.send(JSON.stringify(giftRefusal(refusal)));
        return;
      }

    } catch (err) {
      console.error(`[WS] "${msg.type}" from "${username}" failed:`, err);
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }));
    }
  });

  ws.on('close', () => {
    currentName(); // remembered, because removeConnection forgets whose socket this was
    sessionWatch.forget(ws);
    playerManager.removeConnection(ws);
    tracked.closed();
  });

  // ws expects a listener on every socket. `close` follows.
  ws.on('error', (err) => {
    console.warn(`WebSocket error for "${currentName()}": ${err.message}`);
  });
});

// --- Start ---
const PORT = process.env.PORT ?? 3001;

async function start() {
  const startupStart = performance.now();
  logServerRole();

  const t0 = performance.now();
  await accountStore.load();
  console.log(`[Startup] AccountStore loaded in ${(performance.now() - t0).toFixed(1)}ms`);

  await inviteListStore.load();
  await friendInvites.load();
  await worldPlaces.load();
  await apiTokenStore.load();
  await mcpOAuthStore.load();
  await analytics.load();
  await outcomes.load();
  await reports.load();
  await deviceReviews.load();
  await themeSubmissions.load();
  setInterval(() => {
    reports.prune().catch(err => console.error('[Reports] Could not delete old reports:', err));
    themeSubmissions.prune().catch(err => console.error('[Themes] Could not delete old submissions:', err));
  }, REPORT_PRUNE_EVERY_MS).unref();

  tokenStore.start();
  apiTokenStore.startFlush();
  mcpOAuthStore.startFlush();
  sessionStore.startReap();
  sessionWatch.start();

  const t1 = performance.now();
  await gameLoop.init(accountStore);
  console.log(`[Startup] GameLoop.init completed in ${(performance.now() - t1).toFixed(1)}ms`);

  playerManager = gameLoop.playerManager;
  playerManager.setOutcomeSink(outcomes);
  playerManager.setFriendInvites(friendInvites);
  playerManager.followRenames(friendRequestLimits, sessionWatch, messageIntake, analytics, outcomes, reports, gifts, giftCodes, broadcasts, playerWatch, themeSubmissions);
  playerManager.followRenames(viewerCounts(messageIntake));
  await gifts.load();
  await giftCodes.load();
  await broadcasts.load();
  playerManager.worldEvents.onRunning = events => broadcasts.announceWorldEvents(events);
  playerManager.bossNotices.worldEventNews = () => broadcasts.worldEventsToEveryoneToday();
  await playerWatch.load();
  analytics.start();
  outcomes.start();

  server.listen(PORT, () => {
    visits?.start();
    console.log(`[Startup] Server listening on port ${PORT} — total startup ${(performance.now() - startupStart).toFixed(1)}ms`);
  });
}

async function shutdown(signal: string) {
  console.log(`\n${signal} received — shutting down...`);
  tokenStore.stop();
  await visits?.stop();
  await apiTokenStore.stopFlush();
  await mcpOAuthStore.stopFlush();
  sessionStore.stopReap();
  sessionWatch.stop();
  await analytics.stop();
  await outcomes.stop();
  await gameLoop.shutdown();
  await friendInvites.flush();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
