import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { AccountStore } from '../auth/AccountStore.js';
import type { ReportService } from '../moderation/ReportService.js';
import type { DeviceReviewService } from '../moderation/DeviceReviewService.js';
import { emailsByDevice } from '../auth/sharedDevices.js';
import { DelayMonitor, summarizeParties } from './liveOverview.js';
import type { FriendInvites } from '../game/social/FriendInvites.js';
import type { InviteListStore } from '../auth/InviteListStore.js';
import type { WorldPlaces } from '../auth/WorldPlaces.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { VersionStore } from '../game/VersionStore.js';
import {
  isGuestName, ALL_CLASS_NAMES, furnishingProblems, homePlanCountProblem, homePlanProblems, bossCountProblem, combatScrollProblems, runeProblems, stationProblems, cutsceneCountProblem, cutsceneProblems, withCutsceneStepIds, worldEventProblems, mapSceneryProblems, withFeatureIds, ANALYTICS_RANGES,
  MAX_DEVICE_NOTE, MAX_REPORT_NOTE, STAFF_CLEARABLE_GUILD_FIELDS, SEED_TILE_TYPES, tileLookProblems, guildHallRoomProblems, guildHallTypeProblems, homePlanKindProblems, setLooksProblems, SEED_SKILLS, attackSkillsReplacedBySeed, SEED_SKILL_SLOT_SCHEDULES, migrateLegacySet,
  migrateLegacySkill, validateSkillDefinition, DEFAULT_MAP_ID, isManagedAssetKind, loreCountProblem, loreProblems, themeCountProblem, themeProblems, cosmeticCountProblem, cosmeticProblems, seasonCountProblem, arenaCountProblem, shopCosmeticProblems, shopGateProblems, shopPriceProblems,
} from '@idle-party-rpg/shared';
import type {
  TileTypeDefinition, TileTypeLook, CutsceneDefinition, BossSchedule, WorldEventDefinition, MapSceneryDefinition, ChatRefusalCount, ClassName, CurrentGuildText, LiveOverview, SkillDefinition, SkillSlot,
  SkillSlotType, GuildWarAdminStatus, WorldPlacesReport, LoreDefinition, ThemeDefinition, CosmeticDefinition, SeasonDefinition, ArenaDefinition, FactionDefinition, HomePlanDefinition, EmoteDefinition,
} from '@idle-party-rpg/shared';
import type { AdminAuth } from './adminMiddleware.js';
import type { ApiTokenScope, ApiTokenStore, ApiTokenRecord } from '../auth/ApiTokenStore.js';
import { API_TOKEN_SCOPES, isApiTokenExpired } from '../auth/ApiTokenStore.js';
import type { McpOAuthStore, McpOAuthGrant } from '../auth/McpOAuthStore.js';
import { grantedAdminRole, isAdminRole, isEnvSuperAdmin } from '../auth/AdminRoles.js';
import { DraftEditor, toRecord } from '../game/DraftEditor.js';
import { publishChecked } from '../game/PublishVersion.js';
import { hallBossProblems, hallTypeRoomProblems, isGuildHall } from '../game/GuildHalls.js';
import { changedHomePlanKindProblems } from '../game/HomeContent.js';
import { bossProblemsIn, bossWorldOf } from '../game/BossContent.js';
import { seasonProblemsIn } from '../game/SeasonContent.js';
import { arenaProblemsIn } from '../game/ArenaContent.js';
import { factionProblemsIn, lockedByStandingProblem, monsterFactionProblems, questFactionProblems } from '../game/FactionContent.js';
import { cutscenesOf, liveContentOf, loreOf } from '../game/LiveContent.js';
import { AssetValidationError, MAX_ASSET_BYTES } from '../game/AssetStore.js';
import type { AssetStore } from '../game/AssetStore.js';
import type { AnalyticsService } from '../analytics/AnalyticsService.js';
import type { GameOutcomeRecorder } from '../analytics/GameOutcomeRecorder.js';
import { parsePlayerFilter } from '../analytics/playerFilter.js';
import { registerStaffRoutes } from './staffRoutes.js';
import { registerWorldRoutes } from './worldRoutes.js';
import type { Visits } from '../worlds/Visits.js';
import { catchRejections, createBodyChecks, unexpectedErrors } from '../validation/checkBody.js';
import { ADMIN_BODIES } from '../validation/bodySchemas.js';
import type { StaffTools } from './staffRoutes.js';
import { registerThemeSubmissionRoutes } from './themeSubmissionRoutes.js';
import type { ThemeSubmissionService } from '../themes/ThemeSubmissionService.js';
import { registerVersionToolRoutes } from './versionToolRoutes.js';
import { assertSheetNotLive } from '../game/MapSheets.js';
import { canSeeVersion, registerTransferRoutes } from './transferRoutes.js';
import { serverInfo } from '../serverInfo.js';
import type { DeployResult, DeployScheduler } from '../game/DeployScheduler.js';
import { registerAssetRoutes, assetUploadErrorHandler } from './assetRoutes.js';
import { dungeonEntryProblems, dungeonFactorProblems, dungeonGridProblems, dungeonRecordProblems, dungeonRoguelikeProblems, encounterGridProblems, henchmanDamageTypeProblems, itemElementResistProblems, monsterDamageTypeProblems, monsterScalingProblems, setElementResistProblems, zoneProblems } from './contentChecks.js';
import { WAYPOINT_SHAPE_ERROR, normalizeRoomRequirements, normalizeTransitions, normalizeWaypoint, parseDefendable, parseHarvest, parseHomePlanIds, parseInn, parseWorldGate, parseRoomEffects, parseWorldEdit } from './worldEditInput.js';

const artworkUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ASSET_BYTES } });

interface AdminRouteOptions {
  playerManager: () => PlayerManager;
  accountStore: AccountStore;
  inviteListStore: InviteListStore;
  friendInvites?: FriendInvites;
  worldPlaces?: WorldPlaces;
  apiTokenStore: ApiTokenStore;
  mcpOAuthStore: McpOAuthStore;
  adminAuth: AdminAuth;
  contentStore: () => ContentStore;
  versionStore: () => VersionStore;
  assetStore: AssetStore;
  analytics?: AnalyticsService;
  outcomes?: GameOutcomeRecorder;
  reports?: ReportService;
  deviceReviews?: DeviceReviewService;
  themeSubmissions?: ThemeSubmissionService;
  staff?: StaffTools;
  rebuildGrid: () => number;
  deployVersion: (versionId: string) => Promise<DeployResult>;
  deploySchedule?: DeployScheduler;
  visits?: () => Visits | undefined;
}

/** An API token as the dashboard sees it — everything except the secret, which only exists once. */
function toPublicToken(record: ApiTokenRecord) {
  return {
    id: record.id,
    label: record.label,
    prefix: record.prefix,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    lastUsedAt: record.lastUsedAt,
    expired: isApiTokenExpired(record),
    ...(record.scope !== undefined ? { scope: record.scope } : {}),
  };
}

function toPublicOAuthGrant(grant: McpOAuthGrant) {
  return {
    id: grant.id,
    clientName: grant.clientName,
    createdAt: grant.createdAt,
    lastUsedAt: grant.lastUsedAt,
    expiresAt: grant.refreshExpiresAt,
  };
}

/**
 * Normalizes an expiry from the dashboard's date picker (`YYYY-MM-DD`, taken to mean "through the
 * end of that day") or a full ISO timestamp. Returns an error message for anything unusable.
 */
function parseExpiry(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'Expiry must be a date string' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const parsed = Date.parse(dateOnly ? `${trimmed}T23:59:59.999Z` : trimmed);
  if (Number.isNaN(parsed)) return { ok: false, error: 'Invalid expiry date' };
  if (parsed <= Date.now()) return { ok: false, error: 'Expiry must be in the future' };
  return { ok: true, value: new Date(parsed).toISOString() };
}

export function createAdminRoutes({ playerManager: getPlayerManager, accountStore, inviteListStore, friendInvites, worldPlaces, apiTokenStore, mcpOAuthStore, adminAuth, contentStore: getContentStore, versionStore: getVersionStore, assetStore, analytics, outcomes, reports, deviceReviews, themeSubmissions, staff, rebuildGrid, deployVersion, deploySchedule, visits = () => undefined }: AdminRouteOptions): Router {
  const router = catchRejections(Router());
  router.use(adminAuth.requireAdmin);
  router.use(createBodyChecks(ADMIN_BODIES));
  const draftEditor = new DraftEditor(getVersionStore(), getContentStore);

  /** Shared body of the deprecated artwork upload aliases — validation lives in the store. */
  async function writeAssetFromRequest(req: Request, res: Response, kind: string, id: string): Promise<void> {
    if (!isManagedAssetKind(kind)) {
      res.status(400).json({ error: `Unknown artwork kind: ${kind}` });
      return;
    }
    if (!req.file) { res.status(400).json({ error: 'No file uploaded.' }); return; }
    try {
      await assertSheetNotLive(getContentStore, assetStore, kind, id);
      await assetStore.write(kind, id, req.file.buffer);
      res.json({ success: true });
    } catch (err) {
      res.status(err instanceof AssetValidationError ? 400 : 500)
        .json({ error: err instanceof Error ? err.message : 'Failed to save artwork.' });
    }
  }

  /** Who the dashboard is talking to, and what it's allowed to show them. */
  router.get('/me', (req, res) => {
    const principal = req.adminPrincipal!;
    res.json({
      email: principal.email,
      username: accountStore.findByEmail(principal.email)?.username ?? null,
      role: principal.role,
      isSuperAdmin: principal.role === 'superadmin',
      via: principal.via,
    });
  });

  /**
   * Grant or clear an account's admin role. Super admins only, and only from a browser session —
   * an API token must never be able to escalate its own owner's privileges.
   */
  router.put('/accounts/:email/role', adminAuth.requireSuperAdmin, adminAuth.requireSession, async (req, res) => {
    // req.params is already percent-decoded by Express — decoding again throws URIError on an
    // email containing a literal '%', which an async handler turns into a process-killing rejection.
    const email = req.params.email.trim().toLowerCase();
    const { role } = req.body ?? {};
    if (role !== null && !isAdminRole(role)) {
      res.status(400).json({ error: 'Role must be "admin", "superadmin", or null' });
      return;
    }
    const account = accountStore.findByEmail(email);
    if (!account) {
      res.status(404).json({ error: `Account for "${email}" not found` });
      return;
    }
    if (isEnvSuperAdmin(email)) {
      res.status(400).json({ error: 'This account is a super admin via ADMIN_EMAILS and can only be changed in the server environment.' });
      return;
    }
    if (email === req.adminPrincipal!.email) {
      res.status(400).json({ error: "You can't change your own role." });
      return;
    }
    await accountStore.setRole(email, role);
    console.log(`[Admin] ${req.adminPrincipal!.label} set role "${role ?? 'none'}" for "${email}"`);
    res.json({ success: true, email, role });
  });

  /**
   * API tokens — bearer credentials for the MCP server and the REST admin API. Always scoped to
   * the caller: an admin can only ever see, create, or revoke their own. Session-only for the same
   * reason as role changes — a leaked token can't mint itself a longer-lived replacement.
   */
  router.get('/api-tokens', adminAuth.requireSession, (req, res) => {
    res.json({ tokens: apiTokenStore.listForEmail(req.adminPrincipal!.email).map(toPublicToken) });
  });

  router.post('/api-tokens', adminAuth.requireSession, async (req, res) => {
    const email = req.adminPrincipal!.email;
    const { label } = req.body ?? {};
    if (!label || typeof label !== 'string' || !label.trim()) {
      res.status(400).json({ error: 'A label is required' });
      return;
    }
    const trimmedLabel = label.trim().slice(0, 60);
    const expiry = parseExpiry(req.body?.expiresAt);
    if (!expiry.ok) {
      res.status(400).json({ error: expiry.error });
      return;
    }
    const scope: unknown = req.body?.scope ?? undefined;
    if (scope !== undefined && !(API_TOKEN_SCOPES as readonly unknown[]).includes(scope)) {
      res.status(400).json({ error: 'Unknown kind of token' });
      return;
    }
    const { record, token } = await apiTokenStore.create(email, trimmedLabel, expiry.value, scope as ApiTokenScope | undefined);
    // The plaintext secret is returned exactly once — it is not recoverable afterwards.
    res.json({ success: true, token, created: toPublicToken(record), tokens: apiTokenStore.listForEmail(email).map(toPublicToken) });
  });

  router.delete('/api-tokens/:id', adminAuth.requireSession, async (req, res) => {
    const email = req.adminPrincipal!.email;
    const revoked = await apiTokenStore.revoke(req.params.id, email);
    if (!revoked) {
      res.status(404).json({ error: 'Token not found' });
      return;
    }
    res.json({ success: true, tokens: apiTokenStore.listForEmail(email).map(toPublicToken) });
  });

  router.get('/oauth-grants', adminAuth.requireSession, (req, res) => {
    res.json({ grants: mcpOAuthStore.listForEmail(req.adminPrincipal!.email).map(toPublicOAuthGrant) });
  });

  router.delete('/oauth-grants/:id', adminAuth.requireSession, async (req, res) => {
    const email = req.adminPrincipal!.email;
    const revoked = await mcpOAuthStore.revoke(req.params.id, email);
    if (!revoked) {
      res.status(404).json({ error: 'Connection not found' });
      return;
    }
    res.json({ success: true, grants: mcpOAuthStore.listForEmail(email).map(toPublicOAuthGrant) });
  });

  const delay = new DelayMonitor();

  router.get('/overview', (_req, res) => {
    const pm = getPlayerManager();
    const onlinePlayers = pm.getOnlinePlayers();
    res.json({
      onlinePlayers: onlinePlayers.length,
      totalSessions: pm.sessionCount,
      totalConnections: pm.connectionCount,
      totalAccounts: accountStore.getAllAccounts().length,
      uptime: Math.floor(process.uptime()),
      openReports: reports?.openCount ?? 0,
      sharedDevicesToReview: deviceReviews?.unreviewedCount ?? 0,
      themesWaiting: themeSubmissions?.waitingCount ?? 0,
      ...(worldPlaces ? { places: worldPlaces.count() } : {}),
    });
  });

  /** What the game is doing this moment, all from memory. */
  router.get('/live', (_req, res) => {
    const pm = getPlayerManager();
    const content = getContentStore();
    const zone = (id: string): string => content.getZone(id)?.displayName ?? id;
    const live: LiveOverview = {
      ...summarizeParties(pm.partyBattles.partySnapshots(), new Set(pm.getOnlinePlayers()), {
        zone,
        room: id => {
          const room = content.getTileById(id);
          return room ? `${room.name} (${zone(room.zone)})` : id;
        },
      }),
      memoryMb: Math.round(process.memoryUsage.rss() / 1024 / 1024),
      worstDelayMs: delay.read(),
    };
    res.json(live);
  });

  /** Who plays, what they open and where new people stop. `?days=7|30|90`, `?staff=1` counts admins too; the rest narrow the return rates. */
  router.get('/analytics', async (req, res) => {
    const days = ANALYTICS_RANGES.find(range => String(range) === (req.query.days ?? '30'));
    if (!days) { res.status(400).json({ error: `days must be one of ${ANALYTICS_RANGES.join(', ')}` }); return; }
    if (!analytics) { res.status(503).json({ error: 'Analytics is not running.' }); return; }
    const filter = parsePlayerFilter(req.query);
    if (!filter) { res.status(400).json({ error: 'That player filter is not one the report knows.' }); return; }
    try {
      res.json(await analytics.report(days, req.query.staff === '1', filter));
    } catch (err) {
      console.error('[Analytics] Report failed:', err);
      res.status(500).json({ error: 'The report could not be built.' });
    }
  });

  /** Fights, XP, items and other game totals. `?days=7|30|90`. */
  router.get('/analytics/outcomes', async (req, res) => {
    const days = ANALYTICS_RANGES.find(range => String(range) === (req.query.days ?? '30'));
    if (!days) { res.status(400).json({ error: `days must be one of ${ANALYTICS_RANGES.join(', ')}` }); return; }
    if (!outcomes) { res.status(503).json({ error: 'Game totals are not being recorded.' }); return; }
    try {
      res.json(await outcomes.report(days));
    } catch (err) {
      console.error('[Outcomes] Report failed:', err);
      res.status(500).json({ error: 'The report could not be built.' });
    }
  });

  /** The quest that finishes the tutorial, for the new-player steps. Body `{ questId: string | null }`. */
  router.put('/analytics/tutorial-quest', (req, res) => {
    const { questId } = (req.body ?? {}) as { questId?: unknown };
    if (questId !== null && typeof questId !== 'string') { res.status(400).json({ error: 'questId must be a quest id or null.' }); return; }
    if (questId !== null && !getContentStore().getQuest(questId)) { res.status(404).json({ error: 'The live game has no such quest.' }); return; }
    if (!analytics?.setTutorialQuest(questId)) { res.status(503).json({ error: 'Analytics is not running.' }); return; }
    res.json({ questId });
  });

  router.get('/accounts', (_req, res) => {
    const pm = getPlayerManager();
    const onlineSet = new Set(pm.getOnlinePlayers());
    const inviters = friendInvites?.inviterEmails() ?? new Map<string, string>();
    const accounts = accountStore.getAllAccounts().map(a => {
      const session = a.username ? pm.getSessionByUsername(a.username) : undefined;
      const away = a.username ? pm.away.get(a.username) : undefined;
      return {
        email: a.email,
        username: a.username,
        verified: a.verified,
        createdAt: a.createdAt,
        lastActiveAt: a.lastActiveAt ?? null,
        isOnline: a.username ? onlineSet.has(a.username) : false,
        className: session?.getClassName() ?? away?.character?.className ?? null,
        level: session?.getLevel() ?? away?.character?.level ?? null,
        away: away !== undefined,
        deactivated: a.deactivated ?? false,
        hasReactivationRequest: !!a.reactivationRequest,
        reactivationRequest: a.reactivationRequest ?? null,
        sessionHistory: a.sessionHistory ?? [],
        // The granted role, not the effective one — a suspended admin still shows as an admin
        // here, since reactivating them restores it. Authorization uses resolveAdminRole().
        role: grantedAdminRole(a.email, accountStore),
        roleLocked: isEnvSuperAdmin(a.email),
        themeAuthor: a.themeAuthor ?? false,
        chatRefusals: (a.username && pm.chatRefusalsOf(a.username)) || null,
        invitedBy: accountStore.findByEmail(inviters.get(a.email) ?? '')?.username ?? null,
      };
    });
    res.json({ accounts });
  });

  /** Scan session histories for shared device tokens across accounts. */
  router.get('/duplicate-tokens', (_req, res) => {
    res.json({ duplicates: Object.fromEntries(emailsByDevice(accountStore.getAllAccounts())) });
  });

  /** Accounts linked by shared devices, with what staff decided about each group. */
  router.get('/shared-devices', (_req, res) => {
    res.json({ groups: deviceReviews?.groups() ?? [] });
  });

  /** File one group, for staff to read only: `{ emails, status: 'watching' | 'allowed' | null, note }`. Null forgets it. */
  router.put('/shared-devices', async (req, res) => {
    const { emails, status, note } = req.body ?? {};
    if (!deviceReviews) { res.status(503).json({ error: 'Shared devices are not being tracked.' }); return; }
    if (!Array.isArray(emails) || !emails.every((email): email is string => typeof email === 'string')) {
      res.status(400).json({ error: 'emails must list every account in the group' });
      return;
    }
    if (status !== null && status !== 'watching' && status !== 'allowed') {
      res.status(400).json({ error: 'status must be watching, allowed or null' });
      return;
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > MAX_DEVICE_NOTE)) {
      res.status(400).json({ error: `note must be text of at most ${MAX_DEVICE_NOTE} characters` });
      return;
    }
    if (!await deviceReviews.review(emails, status, note ?? '', req.adminPrincipal!.label)) {
      res.status(409).json({ error: 'The accounts sharing this device have changed. Look at the group again first.' });
      return;
    }
    res.json({ groups: deviceReviews.groups() });
  });

  const placesReport = (places: WorldPlaces): WorldPlacesReport => ({ ...places.count(), settings: { ...places.settings }, inviteOnly: process.env.INVITE_ONLY === 'true' });

  /** How full the world is, and its limit. */
  router.get('/world-places', (_req, res) => {
    if (!worldPlaces) { res.status(503).json({ error: 'Places are not being counted.' }); return; }
    res.json(placesReport(worldPlaces));
  });

  /** A field left out keeps its value; a null playerCap is no limit. */
  router.put('/world-places', adminAuth.requireSuperAdmin, async (req, res) => {
    if (!worldPlaces) { res.status(503).json({ error: 'Places are not being counted.' }); return; }
    const { playerCap, activeDays } = req.body as Partial<WorldPlacesReport['settings']>;
    const problem = await worldPlaces.change({ ...(playerCap !== undefined ? { playerCap } : {}), ...(activeDays !== undefined ? { activeDays } : {}) });
    if (problem) { res.status(400).json({ error: problem }); return; }
    const { settings } = worldPlaces;
    console.log(`[Admin] ${req.adminPrincipal!.label} set the player cap to ${settings.playerCap ?? 'no limit'}, counting players of the last ${settings.activeDays} days`);
    res.json(placesReport(worldPlaces));
  });

  /** Invite-only beta gate: INVITE_ONLY env var + admin-managed allow list (admins are always allowed). */
  router.get('/invite-list', (_req, res) => {
    res.json({
      inviteOnly: process.env.INVITE_ONLY === 'true',
      emails: inviteListStore.getAll(),
    });
  });

  router.post('/invite-list', async (req, res) => {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      res.status(400).json({ error: 'Email is required' });
      return;
    }
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }
    await inviteListStore.add(trimmed);
    res.json({ success: true, emails: inviteListStore.getAll() });
  });

  router.delete('/invite-list/:email', async (req, res) => {
    const email = req.params.email.trim().toLowerCase();
    await inviteListStore.remove(email);
    res.json({ success: true, emails: inviteListStore.getAll() });
  });

  const suspend = async (email: string, username: string): Promise<void> => {
    await accountStore.setDeactivated(email, true);
    await getPlayerManager().banPlayer(username);
    // The frozen character stays out; the one in the other world is sent for until it is back.
    const trips = visits()?.trips;
    if (trips && getPlayerManager().away.has(username)) {
      await trips.callBack(username).catch(err => console.error(`[Admin] "${username}" is sent for with the next tick:`, err));
    }
    console.log(`[Admin] Deactivated "${username}"`);
  };

  /** Deactivate a player account. Fully removes them from the game world. */
  router.post('/players/:username/deactivate', async (req, res) => {
    const { username } = req.params;
    const account = accountStore.findByUsername(username);
    if (!account) {
      res.status(404).json({ error: `Account for "${username}" not found` });
      return;
    }
    await suspend(account.email, username);
    res.json({ success: true });
  });

  router.get('/reports', (_req, res) => {
    const all = reports?.list() ?? [];
    const guildsNow: Record<string, CurrentGuildText> = {};
    const chatRefusals: Record<string, ChatRefusalCount> = {};
    for (const report of all) {
      const guild = report.guild && getPlayerManager().guilds.guildOfReport(report.guild);
      if (guild) {
        const events = getPlayerManager().guildEvents.removable(guild, report.guild?.events);
        guildsNow[report.id] = { ...getPlayerManager().guilds.currentText(guild), ...(events.length > 0 ? { events } : {}) };
      }
      const refused = report.resolution ? null : getPlayerManager().chatRefusalsOf(report.target);
      if (refused) chatRefusals[report.id] = refused;
    }
    res.json({ reports: all, guildsNow, chatRefusals });
  });

  /** Clear the reported guild's `field` while it still reads `text`: `{ field: 'tag' | 'motd' | 'description', text }`. */
  router.post('/reports/:id/clear-guild-text', (req, res) => {
    const { field, text } = req.body ?? {};
    if (!(STAFF_CLEARABLE_GUILD_FIELDS as readonly unknown[]).includes(field) || typeof text !== 'string') {
      res.status(400).json({ error: 'field must be tag, motd or description, with the text to clear' });
      return;
    }
    const report = reports?.list().find(r => r.id === req.params.id);
    const guild = report?.guild && getPlayerManager().guilds.guildOfReport(report.guild);
    if (!guild) { res.status(404).json({ error: 'That report\'s guild no longer exists.' }); return; }
    if (!getPlayerManager().clearGuildText(guild, field, text)) {
      res.status(409).json({ error: 'The guild has changed that text since. Look at the new one first.' });
      return;
    }
    console.log(`[Admin] ${req.adminPrincipal!.label} cleared the ${field} of guild "${guild.info.name}"`);
    res.json({ success: true });
  });

  /** Remove an event of the reported guild, and its name from the guild's log: `{ eventId }`. */
  router.post('/reports/:id/remove-guild-event', (req, res) => {
    const { eventId } = req.body ?? {};
    if (typeof eventId !== 'string' || !eventId) { res.status(400).json({ error: 'eventId is required' }); return; }
    const report = reports?.list().find(r => r.id === req.params.id);
    const guild = report?.guild && getPlayerManager().guilds.guildOfReport(report.guild);
    if (!guild) { res.status(404).json({ error: 'That report\'s guild no longer exists.' }); return; }
    if (!getPlayerManager().removeGuildEvent(guild, eventId, report.guild?.events)) {
      res.status(404).json({ error: 'That event is already gone.' });
      return;
    }
    console.log(`[Admin] ${req.adminPrincipal!.label} removed an event of guild "${guild.info.name}"`);
    res.json({ success: true });
  });

  /** Decide an open report: `{ outcome: 'dismissed' | 'warned' | 'suspended', note }`. A warning sends `note` to the player. */
  router.post('/reports/:id/resolve', async (req, res) => {
    const { outcome, note } = req.body ?? {};
    if (!reports) { res.status(503).json({ error: 'Reports are not running.' }); return; }
    if (outcome !== 'dismissed' && outcome !== 'warned' && outcome !== 'suspended') {
      res.status(400).json({ error: 'outcome must be dismissed, warned or suspended' });
      return;
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > MAX_REPORT_NOTE)) {
      res.status(400).json({ error: `note must be text of at most ${MAX_REPORT_NOTE} characters` });
      return;
    }
    const text = (note ?? '').trim();
    const report = reports.getOpen(req.params.id);
    if (!report) { res.status(404).json({ error: 'That report is already decided or doesn\'t exist.' }); return; }
    if (outcome === 'warned') {
      if (!text) { res.status(400).json({ error: 'A warning needs a message.' }); return; }
      const pm = getPlayerManager();
      const isAway = pm.away.has(report.target) && accountStore.findByUsername(report.target)?.deactivated !== true;
      if (!pm.getSessionByUsername(report.target) && !isAway) {
        res.status(409).json({ error: isGuestName(report.target) ? `${report.target} can't be warned: they aren't visiting any more.` : `${report.target} can't be warned: the account is suspended or gone.` });
        return;
      }
    }
    if (outcome === 'suspended' && isGuestName(report.target)) {
      res.status(409).json({ error: `${report.target} has no account here, so there is nothing to suspend. Send them home and refuse them instead.` });
      return;
    }
    const account = outcome === 'suspended' ? accountStore.findByUsername(report.target) : null;
    if (outcome === 'suspended' && !account) {
      res.status(404).json({ error: `Account for "${report.target}" not found` });
      return;
    }
    try {
      if (account && !account.deactivated) await suspend(account.email, report.target);
      if (!await reports.resolve(report.id, outcome, text, req.adminPrincipal!.label)) {
        res.status(404).json({ error: 'That report is already decided or doesn\'t exist.' });
        return;
      }
      if (outcome === 'warned') getPlayerManager().sendStaffWarning(report.target, text);
      res.json({ success: true });
    } catch (err) {
      console.error('[Reports] Could not decide a report:', err);
      res.status(500).json({ error: 'That could not be saved, so the report is still open. Please try again.' });
    }
  });

  /** Reactivate a player account. */
  router.post('/players/:username/reactivate', async (req, res) => {
    const { username } = req.params;
    const account = accountStore.findByUsername(username);
    if (!account) {
      res.status(404).json({ error: `Account for "${username}" not found` });
      return;
    }
    await accountStore.setDeactivated(account.email, false);
    console.log(`[Admin] Reactivated "${username}"`);
    res.json({ success: true });
  });

  registerWorldRoutes(router, { visits, playerManager: getPlayerManager });
  if (staff) registerStaffRoutes(router, { adminAuth, accountStore, playerManager: getPlayerManager, contentStore: getContentStore, staff, worldOf: username => visits()?.worldOf(username) });

  /** Full unfiltered game content — admin only. */
  router.get('/content', (_req, res) => {
    const content = getContentStore();
    res.json({
      monsters: content.getAllMonsters(),
      items: content.getAllItems(),
      zones: content.getAllZones(),
      encounters: content.getAllEncounters(),
      sets: content.getAllSets(),
      shops: content.getAllShops(),
      henchmen: content.getAllHenchmen(),
      tileTypes: content.getAllTileTypes(),
      recipes: content.getAllRecipes(),
      npcs: content.getAllNpcs(),
      quests: content.getAllQuests(),
      dungeons: content.getAllDungeons(),
      skills: content.getAllSkills(),
      skillSlotSchedules: content.getAllSkillSlotSchedules(),
      designNotes: content.getAllDesignNotes(),
      worldEvents: content.getAllWorldEvents(),
      bossSchedules: content.getAllBossSchedules(),
      mapScenery: content.getAllMapScenery(),
      cutscenes: content.getAllCutscenes(),
      lore: content.getAllLore(),
      themes: content.getAllThemes(),
      cosmetics: content.getAllCosmetics(),
      seasons: content.getAllSeasons(),
      arenas: content.getAllArenas(),
      factions: content.getAllFactions(),
      homePlans: content.getAllHomePlans(),
      emotes: content.getAllEmotes(),
      gameRules: content.getGameRules(),
      world: content.getWorld(),
    });
  });

  /** Add or update a world tile. Supports ?versionId= for draft editing. */
  router.put('/world/tile', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const { col, row, type, zone, name, encounterTable, shopId, npcId, dungeonId, requiredItemId, entryRequirements, transitions } = req.body;
    if (col == null || row == null || !type || !zone || !name) {
      res.status(400).json({ error: 'Missing required fields: col, row, type, zone, name' });
      return;
    }

    // Validate optional encounter table entries
    if (encounterTable != null && Array.isArray(encounterTable)) {
      for (const entry of encounterTable) {
        if (!entry.encounterId || entry.weight == null) {
          res.status(400).json({ error: 'Each encounter entry requires: encounterId, weight' });
          return;
        }
      }
    }

    const waypoint = normalizeWaypoint(req.body.waypoint);
    if (waypoint === null) {
      res.status(400).json({ error: WAYPOINT_SHAPE_ERROR });
      return;
    }
    const roomInn = parseInn(req.body.inn);
    if ('error' in roomInn) {
      res.status(400).json({ error: roomInn.error });
      return;
    }
    const gate = parseWorldGate(req.body.worldGate);
    if ('error' in gate) {
      res.status(400).json({ error: gate.error });
      return;
    }
    const roomHomes = parseHomePlanIds(req.body.homePlanIds);
    if ('error' in roomHomes) {
      res.status(400).json({ error: roomHomes.error });
      return;
    }
    const roomEffects = parseRoomEffects(req.body.effects);
    if ('error' in roomEffects) {
      res.status(400).json({ error: roomEffects.error });
      return;
    }
    const roomHarvest = parseHarvest(req.body.harvest);
    if ('error' in roomHarvest) {
      res.status(400).json({ error: roomHarvest.error });
      return;
    }

    const guildBattle = parseDefendable(req.body.defendable);
    if ('error' in guildBattle) {
      res.status(400).json({ error: guildBattle.error });
      return;
    }

    // Only include encounterTable if it has entries
    const tileEncounterTable = Array.isArray(encounterTable) && encounterTable.length > 0 ? encounterTable : undefined;
    // Which map this tile belongs to. Clients that predate multi-map omit it → default map.
    const tileMapId = (req.body.mapId as string) || DEFAULT_MAP_ID;
    const tileInput = { mapId: tileMapId, col, row, type, zone, name, encounterTable: tileEncounterTable, shopId: shopId || undefined, npcId: npcId || undefined, dungeonId: dungeonId || undefined, requiredItemId: requiredItemId || undefined, entryRequirements: normalizeRoomRequirements(entryRequirements), transitions: normalizeTransitions(transitions), waypoint, inn: roomInn.inn, worldGate: gate.worldGate, homePlanIds: roomHomes.homePlanIds, effects: roomEffects.effects, harvest: roomHarvest.harvest, defendable: guildBattle.defendable };

    if (versionId) {
      const result = await draftEditor.upsertTile(versionId, tileInput);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const locked = lockedByStandingProblem({ rooms: [tileInput] }, Object.values(content.getAllQuests()));
      if (locked) { res.status(400).json({ error: locked }); return; }
      const hall = isGuildHall(content, tileInput) ? [
        ...guildHallRoomProblems(tileInput, content.getWorld()),
        ...hallBossProblems(content, content.getWorld().tiles.find(tile => tile.mapId === tileMapId && tile.col === col && tile.row === row)?.id),
      ] : [];
      if (hall.length > 0) { res.status(400).json({ error: `${name} ${hall.join(' ')}` }); return; }
      const noPlan = roomHomes.homePlanIds?.find(id => !content.getHomePlan(id));
      if (noPlan) { res.status(400).json({ error: `There is no home plan '${noPlan}'.` }); return; }
      const wrongKind = homePlanKindProblems(tileInput, isGuildHall(content, tileInput), id => content.getHomePlan(id));
      if (wrongKind.length > 0) { res.status(400).json({ error: `${name} ${wrongKind.join(' ')}` }); return; }
      const result = await content.addOrUpdateTile({ id: '', ...tileInput });
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      const relocated = rebuildGrid();
      res.json({ success: true, world: content.getWorld(), relocated });
    }
  });

  /** Delete a world tile. Supports ?versionId= for draft editing. */
  router.delete('/world/tile', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const { col, row } = req.body;
    const tileMapId = (req.body.mapId as string) || DEFAULT_MAP_ID;
    if (col == null || row == null) {
      res.status(400).json({ error: 'Missing required fields: col, row' });
      return;
    }

    if (versionId) {
      const result = await draftEditor.deleteTile(versionId, tileMapId, col, row);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const result = await content.deleteTile(tileMapId, col, row);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      const relocated = rebuildGrid();
      res.json({ success: true, world: content.getWorld(), relocated });
    }
  });

  /** Apply one undoable batch of room changes to a draft. Drafts only; see docs/architecture/admin-dashboard.md. */
  router.post('/world/edits', async (req, res) => {
    const versionId = req.query.versionId;
    if (typeof versionId !== 'string' || !versionId) {
      res.status(400).json({ error: 'Room edits need a draft: pass ?versionId=.' });
      return;
    }
    const parsed = parseWorldEdit(req.body?.edit);
    if ('error' in parsed) { res.status(400).json({ error: parsed.error }); return; }
    const result = await draftEditor.applyWorldEdit(versionId, parsed.edit, req.body.force === true);
    if (result.success) {
      res.json({ success: true, world: result.world, applied: result.applied, skipped: result.skipped });
    } else if (result.status === 409) {
      res.status(409).json({ error: result.error, conflicts: result.conflicts, world: result.world });
    } else {
      res.status(result.status).json({ error: result.error });
    }
  });

  /**
   * Set a map's start tile. Defaults to the default map (the global spawn) when
   * `mapId` is omitted. Supports ?versionId= for draft editing.
   */
  router.put('/world/start-tile', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const { col, row } = req.body;
    if (col == null || row == null) {
      res.status(400).json({ error: 'Missing required fields: col, row' });
      return;
    }

    if (versionId) {
      const result = await draftEditor.setStartTile(versionId, req.body.mapId as string | undefined, col, row);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const mapId = (req.body.mapId as string) || content.getWorld().defaultMapId;
      const result = await content.setMapStartTile(mapId, col, row);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, world: content.getWorld() });
    }
  });

  /** Who holds each guild room on this server, and what the last battles changed. */
  router.get('/world/guild-war', (_req, res) => {
    const { guildWar } = getPlayerManager();
    const { nextAt, lastDay, owners, history } = guildWar.data;
    const status: GuildWarAdminStatus = {
      nextAt,
      lastDay,
      owners: owners.flatMap(({ roomId }) => guildWar.ownerOf(roomId) ?? []),
      results: history.filter(({ day }) => day === lastDay).map(({ roomId, from, to, matches }) => ({ roomId, from, to, fights: matches.length })),
    };
    res.json(status);
  });

  /** Change the guild war settings: null puts one back to its default. Supports ?versionId= for draft editing. */
  router.put('/world/guild-war', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.setGuildWarSettings(versionId, req.body);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const result = await content.setGuildWarSettings(req.body);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, world: content.getWorld() });
    }
  });

  /** Create, rename or place a map. Supports ?versionId= for draft editing. */
  router.post('/world/map', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const { id, name, startTile, worldPosition, parentMapId } = req.body;
    if (!id || !name) {
      res.status(400).json({ error: 'Missing required fields: id, name' });
      return;
    }
    const meta = { id: id as string, name: name as string, startTile: startTile ?? { col: 0, row: 0 }, worldPosition, parentMapId };

    if (versionId) {
      const result = await draftEditor.upsertMap(versionId, meta);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const result = await content.addOrUpdateMap(meta);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      const relocated = rebuildGrid();
      res.json({ success: true, world: content.getWorld(), relocated });
    }
  });

  /** Delete a map (must have no rooms and no inbound transitions). Supports ?versionId=. */
  router.delete('/world/map', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const { id } = req.body;
    if (!id) { res.status(400).json({ error: 'Missing required field: id' }); return; }

    if (versionId) {
      const result = await draftEditor.deleteMap(versionId, id as string);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, world: result.world });
    } else {
      const content = getContentStore();
      const result = await content.deleteMap(id as string);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      const relocated = rebuildGrid();
      res.json({ success: true, world: content.getWorld(), relocated });
    }
  });

  // ── Monster endpoints ────────────────────────────────────

  /** List all monsters. */
  router.get('/monsters', (_req, res) => {
    const content = getContentStore();
    res.json({ monsters: content.getAllMonsters() });
  });

  /** Add or update a monster. Supports ?versionId= for draft editing. */
  router.put('/monsters/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const monster = req.body;
    if (!monster.id || !monster.name || monster.hp == null ||
        monster.damage == null || !monster.damageType || monster.xp == null ||
        monster.goldMin == null || monster.goldMax == null) {
      res.status(400).json({ error: 'Missing required fields: id, name, hp, damage, damageType, xp, goldMin, goldMax' });
      return;
    }
    const problems = [...monsterScalingProblems(monster), ...monsterDamageTypeProblems(monster)];
    if (problems.length > 0) {
      res.status(400).json({ error: problems.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertMonster(versionId, monster);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, monsters: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const unknown = monsterFactionProblems(monster, id => content.getFaction(id));
      if (unknown.length > 0) { res.status(400).json({ error: unknown.join(' ') }); return; }
      await content.addOrUpdateMonster(monster);
      res.json({ success: true, monsters: content.getAllMonsters() });
    }
  });

  /** Delete a monster. Supports ?versionId= for draft editing. */
  router.delete('/monsters/:id', async (req, res) => {
    const monsterId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteMonster(versionId, monsterId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, monsters: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteMonster(monsterId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, monsters: content.getAllMonsters() });
    }
  });

  /** Bulk import monsters. Adds or updates each monster. Supports ?versionId= for draft editing. */
  router.post('/monsters/bulk', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const monsters = req.body;
    if (!Array.isArray(monsters) || monsters.length === 0) {
      res.status(400).json({ error: 'Body must be a non-empty array of monsters' });
      return;
    }
    const errors: string[] = [];
    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (!m.id || !m.name || m.hp == null ||
          m.damage == null || !m.damageType || m.xp == null ||
          m.goldMin == null || m.goldMax == null) {
        errors.push(`Monster at index ${i}: missing required fields (id, name, hp, damage, damageType, xp, goldMin, goldMax)`);
        continue;
      }
      for (const problem of [...monsterScalingProblems(m), ...monsterDamageTypeProblems(m)]) errors.push(`Monster at index ${i}: ${problem}`);
    }
    if (errors.length > 0) {
      res.status(400).json({ error: 'Validation failed', errors });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertContentBulk('monsters', versionId, monsters);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, imported: monsters.length, monsters: toRecord(result.entries as typeof monsters) });
    } else {
      const content = getContentStore();
      for (const m of monsters) {
        await content.addOrUpdateMonster(m);
      }
      res.json({ success: true, imported: monsters.length, monsters: content.getAllMonsters() });
    }
  });

  // ── Item endpoints ──────────────────────────────────────

  /** List all items. */
  router.get('/items', (_req, res) => {
    const content = getContentStore();
    res.json({ items: content.getAllItems() });
  });

  /** Bulk import items. Adds or updates each item. Supports ?versionId= for draft editing. */
  router.post('/items/bulk', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const items = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Body must be a non-empty array of items' });
      return;
    }
    const errors: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.id || !item.name || !item.rarity) {
        errors.push(`Item at index ${i}: missing required fields (id, name, rarity)`);
        continue;
      }
      errors.push(...[...runeProblems(item), ...combatScrollProblems(item), ...furnishingProblems(item)].map(problem => `Item at index ${i}: ${problem}`));
      for (const problem of itemElementResistProblems(item)) errors.push(`Item at index ${i}: ${problem}`);
    }
    if (errors.length > 0) {
      res.status(400).json({ error: 'Validation failed', errors });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertContentBulk('items', versionId, items);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, imported: items.length, items: toRecord(result.entries as typeof items) });
    } else {
      const content = getContentStore();
      for (const item of items) {
        await content.addOrUpdateItem(item);
      }
      res.json({ success: true, imported: items.length, items: content.getAllItems() });
    }
  });

  /** Add or update an item. Supports ?versionId= for draft editing. */
  router.put('/items/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const item = req.body;
    if (!item.id || !item.name || !item.rarity) {
      res.status(400).json({ error: 'Missing required fields: id, name, rarity' });
      return;
    }
    const wrongUse = [...runeProblems(item), ...combatScrollProblems(item), ...furnishingProblems(item)];
    if (wrongUse.length > 0) {
      res.status(400).json({ error: `Item '${item.id}' ${wrongUse.join(' ')}` });
      return;
    }
    const resistProblems = itemElementResistProblems(item);
    if (resistProblems.length > 0) {
      res.status(400).json({ error: resistProblems.join(' ') });
      return;
    }
    const grantedSkillIds: string[] = Array.isArray(item.grantedSkillIds) ? item.grantedSkillIds : [];

    if (versionId) {
      const result = await draftEditor.upsertItem(versionId, item);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, items: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const unknownGrants = grantedSkillIds.filter(sid => !content.getSkill(sid));
      if (unknownGrants.length > 0) {
        res.status(400).json({ error: `Unknown skill id(s) in grantedSkillIds: ${unknownGrants.join(', ')}` });
        return;
      }
      await content.addOrUpdateItem(item);
      res.json({ success: true, items: content.getAllItems() });
    }
  });

  /** Delete an item. Supports ?versionId= for draft editing. */
  router.delete('/items/:id', async (req, res) => {
    const itemId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteItem(versionId, itemId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, items: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteItem(itemId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, items: content.getAllItems() });
    }
  });

  /** Deprecated item-specific artwork upload. Superseded by `/assets/item/:id`. */
  router.post('/items/:id/artwork', artworkUpload.single('artwork'), async (req, res) => {
    await writeAssetFromRequest(req, res, 'item', req.params.id);
  });

  /** Deprecated item-specific artwork delete. Superseded by `/assets/item/:id`. */
  router.delete('/items/:id/artwork', async (req, res) => {
    try {
      await assetStore.remove('item', req.params.id);
      res.json({ success: true });
    } catch {
      res.json({ success: true }); // A malformed id can't name a real file either.
    }
  });

  // ── Assets (imagery) ───────────────────────────────────────
  // Every kind of artwork the game serves lives under `/api/admin/assets`,
  // described by the shared ASSET_KIND_INFO registry. See assetRoutes.ts.
  registerAssetRoutes(router, { contentStore: getContentStore, versionStore: getVersionStore, assetStore });

  /**
   * Deprecated aliases for the pre-registry artwork endpoints. The admin UI
   * has moved to `/api/admin/assets/:kind/:id`; these stay so an older client
   * build (or a bookmarked script) doesn't break mid-deploy.
   */
  router.post('/artwork/:kind/:id', artworkUpload.single('artwork'), async (req, res) => {
    await writeAssetFromRequest(req, res, req.params.kind, req.params.id);
  });

  router.delete('/artwork/:kind/:id', async (req, res) => {
    if (!isManagedAssetKind(req.params.kind)) {
      res.status(400).json({ error: `Unknown artwork kind: ${req.params.kind}` });
      return;
    }
    try {
      await assertSheetNotLive(getContentStore, assetStore, req.params.kind, req.params.id);
      await assetStore.remove(req.params.kind, req.params.id);
      res.json({ success: true });
    } catch (err) {
      // A bad id is the only failure mode here, and it means the file can't exist.
      res.status(err instanceof AssetValidationError ? 400 : 500)
        .json({ error: err instanceof Error ? err.message : 'Failed to remove artwork.' });
    }
  });

  // ── Set endpoints ──────────────────────────────────────

  /** List all sets. */
  router.get('/sets', (_req, res) => {
    const content = getContentStore();
    res.json({ sets: content.getAllSets() });
  });

  /** Add or update a set. Supports ?versionId= for draft editing. */
  router.put('/sets/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const raw = req.body;
    if (!raw || !raw.id || !raw.name || !Array.isArray(raw.itemIds)) {
      res.status(400).json({ error: 'Missing required fields: id, name, itemIds' });
      return;
    }
    if (!Array.isArray(raw.breakpoints) && !raw.bonuses) {
      res.status(400).json({ error: 'Set must include either breakpoints[] or legacy bonuses object' });
      return;
    }
    const set = migrateLegacySet(raw);
    const setProblems = [...setElementResistProblems(set), ...setLooksProblems(raw)];
    if (setProblems.length > 0) {
      res.status(400).json({ error: setProblems.join(' ') });
      return;
    }
    // Collect every skill this set's breakpoints grant (validated against the target store below)
    const setGrantIds: string[] = [];
    for (const bp of set.breakpoints ?? []) {
      for (const sid of bp.bonuses.grantedSkillIds ?? []) {
        if (!setGrantIds.includes(sid)) setGrantIds.push(sid);
      }
    }

    if (versionId) {
      const result = await draftEditor.upsertSet(versionId, set);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, sets: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const unknownGrants = setGrantIds.filter(sid => !content.getSkill(sid));
      if (unknownGrants.length > 0) {
        res.status(400).json({ error: `Unknown skill id(s) in grantedSkillIds: ${unknownGrants.join(', ')}` });
        return;
      }
      const result = await content.addOrUpdateSet(set);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, sets: content.getAllSets() });
    }
  });

  /** Delete a set. Supports ?versionId= for draft editing. */
  router.delete('/sets/:id', async (req, res) => {
    const setId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteSet(versionId, setId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, sets: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteSet(setId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, sets: content.getAllSets() });
    }
  });

  // ── Shop endpoints ──────────────────────────────────────

  /** List all shops. */
  router.get('/shops', (_req, res) => {
    const content = getContentStore();
    res.json({ shops: content.getAllShops() });
  });

  /** Add or update a shop. Supports ?versionId= for draft editing. */
  router.put('/shops/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const shop = req.body;
    if (!shop.id || !shop.name || !shop.inventory) {
      res.status(400).json({ error: 'Missing required fields: id, name, inventory' });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertShop(versionId, shop);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, shops: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const priceProblems = shopPriceProblems(shop);
      const problems = priceProblems.length > 0 ? priceProblems
        : [...shopCosmeticProblems(shop, id => content.getCosmetic(id)), ...shopGateProblems(shop, id => content.getFaction(id))];
      if (problems.length > 0) { res.status(400).json({ error: `Shop '${shop.id}' ${problems.join(' ')}` }); return; }
      await content.addOrUpdateShop(shop);
      res.json({ success: true, shops: content.getAllShops() });
    }
  });

  /** Delete a shop. Supports ?versionId= for draft editing. */
  router.delete('/shops/:id', async (req, res) => {
    const shopId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteShop(versionId, shopId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, shops: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteShop(shopId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, shops: content.getAllShops() });
    }
  });

  // ── Henchman endpoints ──────────────────────────────────

  /** List all henchmen. */
  router.get('/henchmen', (_req, res) => {
    const content = getContentStore();
    res.json({ henchmen: content.getAllHenchmen() });
  });

  /** Add or update a henchman. Supports ?versionId= for draft editing. */
  router.put('/henchmen/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const henchman = req.body;
    if (!henchman.id || !henchman.name || !henchman.className || !henchman.emoji
        || typeof henchman.level !== 'number' || typeof henchman.maxHp !== 'number'
        || typeof henchman.baseDamage !== 'number') {
      res.status(400).json({ error: 'Missing required fields: id, name, className, level, maxHp, baseDamage, emoji' });
      return;
    }
    if (!ALL_CLASS_NAMES.includes(henchman.className as ClassName)) {
      res.status(400).json({ error: `Invalid class. Valid classes: ${ALL_CLASS_NAMES.join(', ')}` });
      return;
    }
    const typeProblems = henchmanDamageTypeProblems(henchman);
    if (typeProblems.length > 0) {
      res.status(400).json({ error: typeProblems.join(' ') });
      return;
    }
    if (!Array.isArray(henchman.skillIds)) henchman.skillIds = [];

    if (versionId) {
      const result = await draftEditor.upsertHenchman(versionId, henchman);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, henchmen: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateHenchman(henchman);
      res.json({ success: true, henchmen: content.getAllHenchmen() });
    }
  });

  /** Delete a henchman. Supports ?versionId= for draft editing. */
  router.delete('/henchmen/:id', async (req, res) => {
    const henchmanId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteHenchman(versionId, henchmanId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, henchmen: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteHenchman(henchmanId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, henchmen: content.getAllHenchmen() });
    }
  });

  // ── Recipe endpoints ──────────────────────────────────────

  /** List all recipes. */
  router.get('/recipes', (_req, res) => {
    const content = getContentStore();
    res.json({ recipes: content.getAllRecipes() });
  });

  /** Add or update a recipe. Supports ?versionId= for draft editing. */
  router.put('/recipes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const recipe = req.body;
    if (!recipe.id || !recipe.name || typeof recipe.durationSeconds !== 'number'
        || !Array.isArray(recipe.ingredients) || (!recipe.result && !recipe.enhance)) {
      res.status(400).json({ error: 'Missing required fields: id, name, durationSeconds, ingredients[], and a result or an enhancement' });
      return;
    }
    if (recipe.result && recipe.enhance) {
      res.status(400).json({ error: 'A recipe makes an item or enhances one, not both' });
      return;
    }
    if (recipe.durationSeconds <= 0) {
      res.status(400).json({ error: 'durationSeconds must be > 0' });
      return;
    }
    if (recipe.ingredients.length === 0 && !recipe.enhance) {
      res.status(400).json({ error: 'At least one ingredient is required' });
      return;
    }
    for (const ing of recipe.ingredients) {
      if (!ing.itemId || typeof ing.quantity !== 'number' || ing.quantity <= 0) {
        res.status(400).json({ error: 'Each ingredient requires: itemId, quantity > 0' });
        return;
      }
    }
    if (recipe.result && (!recipe.result.itemId || typeof recipe.result.quantity !== 'number' || recipe.result.quantity <= 0)) {
      res.status(400).json({ error: 'result requires: itemId, quantity > 0' });
      return;
    }
    const wrongStations = stationProblems(recipe.stationTypeIds);
    if (wrongStations.length > 0) {
      res.status(400).json({ error: wrongStations.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertRecipe(versionId, recipe);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, recipes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateRecipe(recipe);
      res.json({ success: true, recipes: content.getAllRecipes() });
    }
  });

  /** Delete a recipe. Supports ?versionId= for draft editing. */
  router.delete('/recipes/:id', async (req, res) => {
    const recipeId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteRecipe(versionId, recipeId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, recipes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteRecipe(recipeId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, recipes: content.getAllRecipes() });
    }
  });

  // ── NPC endpoints ───────────────────────────────────────

  /** List all NPCs. */
  router.get('/npcs', (_req, res) => {
    const content = getContentStore();
    res.json({ npcs: content.getAllNpcs() });
  });

  /** Add or update an NPC. Supports ?versionId= for draft editing. */
  router.put('/npcs/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const npc = req.body;
    if (!npc.id || !npc.name || !npc.emoji || !npc.greeting) {
      res.status(400).json({ error: 'Missing required fields: id, name, emoji, greeting' });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertNpc(versionId, npc);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, npcs: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateNpc(npc);
      res.json({ success: true, npcs: content.getAllNpcs() });
    }
  });

  /** Delete an NPC. Supports ?versionId= for draft editing. */
  router.delete('/npcs/:id', async (req, res) => {
    const npcId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteNpc(versionId, npcId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, npcs: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteNpc(npcId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, npcs: content.getAllNpcs() });
    }
  });

  // ── World event endpoints ────────────────────────────────

  router.get('/world-events', (_req, res) => {
    res.json({ worldEvents: getContentStore().getAllWorldEvents() });
  });

  /** Add or update a world event. Supports ?versionId= for draft editing. */
  router.put('/world-events/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const event: WorldEventDefinition = { ...req.body, id: req.params.id };
    const problems = worldEventProblems(event);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' ') }); return; }

    if (versionId) {
      const result = await draftEditor.upsertWorldEvent(versionId, event);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, worldEvents: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateWorldEvent(event);
      res.json({ success: true, worldEvents: content.getAllWorldEvents() });
    }
  });

  /** Delete a world event. Supports ?versionId= for draft editing. */
  router.delete('/world-events/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteWorldEvent(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, worldEvents: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteWorldEvent(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, worldEvents: content.getAllWorldEvents() });
    }
  });

  // ── Timed boss endpoints ─────────────────────────────────

  router.get('/boss-schedules', (_req, res) => {
    res.json({ bossSchedules: getContentStore().getAllBossSchedules() });
  });

  /** Add or update a timed boss. Supports ?versionId= for draft editing. */
  router.put('/boss-schedules/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const boss: BossSchedule = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertBossSchedule(versionId, boss);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, bossSchedules: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const others = Object.values(content.getAllBossSchedules()).filter(other => other.id !== boss.id);
    const problems = bossProblemsIn(boss, bossWorldOf(content), others);
    const tooMany = bossCountProblem(others.length + 1);
    if (tooMany) problems.push(tooMany);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }
    await content.addOrUpdateBossSchedule(boss);
    res.json({ success: true, bossSchedules: content.getAllBossSchedules() });
  });

  /** Delete a timed boss. Supports ?versionId= for draft editing. */
  router.delete('/boss-schedules/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteBossSchedule(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, bossSchedules: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteBossSchedule(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, bossSchedules: content.getAllBossSchedules() });
  });

  // ── Map scenery endpoints ────────────────────────────────

  router.get('/map-scenery', (_req, res) => {
    res.json({ mapScenery: getContentStore().getAllMapScenery() });
  });

  /** Set a map's scenery. The id is the map's. Supports ?versionId= for draft editing. */
  router.put('/map-scenery/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const scenery: MapSceneryDefinition = withFeatureIds({ ...req.body, id: req.params.id });
    if (versionId) {
      const result = await draftEditor.upsertMapScenery(versionId, scenery);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, mapScenery: toRecord(result.entries) });
      return;
    }
    const problems = mapSceneryProblems(scenery);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' ') }); return; }
    const content = getContentStore();
    const result = await content.addOrUpdateMapScenery(scenery);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, mapScenery: content.getAllMapScenery() });
  });

  /** Remove a map's scenery. Supports ?versionId= for draft editing. */
  router.delete('/map-scenery/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteMapScenery(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, mapScenery: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteMapScenery(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, mapScenery: content.getAllMapScenery() });
  });

  // ── Cutscene endpoints ───────────────────────────────────

  router.get('/cutscenes', (_req, res) => {
    res.json({ cutscenes: getContentStore().getAllCutscenes() });
  });

  /** Add or update a cutscene. Supports ?versionId= for draft editing. */
  router.put('/cutscenes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const scene: CutsceneDefinition = withCutsceneStepIds({ ...req.body, id: req.params.id });
    const problems = cutsceneProblems(scene);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }

    if (versionId) {
      const result = await draftEditor.upsertCutscene(versionId, scene);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, cutscenes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const tooMany = content.getCutscene(scene.id) ? null : cutsceneCountProblem(Object.keys(content.getAllCutscenes()).length + 1);
      if (tooMany) { res.status(400).json({ error: tooMany }); return; }
      await content.addOrUpdateCutscene(scene);
      res.json({ success: true, cutscenes: content.getAllCutscenes() });
    }
  });

  /** Delete a cutscene. Supports ?versionId= for draft editing. */
  router.delete('/cutscenes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteCutscene(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, cutscenes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteCutscene(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, cutscenes: content.getAllCutscenes() });
    }
  });

  // ── Lore endpoints ───────────────────────────────────────

  router.get('/lore', (_req, res) => {
    res.json({ lore: getContentStore().getAllLore() });
  });

  /** Add or update a lore page. Supports ?versionId= for draft editing. */
  router.put('/lore/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const page: LoreDefinition = { ...req.body, id: req.params.id };
    const problems = loreProblems(page);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }

    if (versionId) {
      const result = await draftEditor.upsertLore(versionId, page);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, lore: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const tooMany = content.getLore(page.id) ? null : loreCountProblem(Object.keys(content.getAllLore()).length + 1);
      if (tooMany) { res.status(400).json({ error: tooMany }); return; }
      await content.addOrUpdateLore(page);
      res.json({ success: true, lore: content.getAllLore() });
    }
  });

  /** Delete a lore page. Supports ?versionId= for draft editing. */
  router.delete('/lore/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteLore(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, lore: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteLore(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, lore: content.getAllLore() });
    }
  });

  // ── Game rules ──────────────────────────────────────────

  router.get('/game-rules', (_req, res) => {
    res.json({ gameRules: getContentStore().getGameRules() });
  });

  /** Change the sections given: null turns one off. Supports ?versionId= for draft editing. */
  router.put('/game-rules', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.setGameRules(versionId, req.body);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, gameRules: result.gameRules });
    } else {
      const content = getContentStore();
      const result = await content.setGameRules(req.body);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, gameRules: content.getGameRules() });
    }
  });

  // ── Theme endpoints ──────────────────────────────────────

  router.get('/themes', (_req, res) => {
    res.json({ themes: getContentStore().getAllThemes() });
  });

  /** Add or update a theme. Supports ?versionId= for draft editing. */
  router.put('/themes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const theme: ThemeDefinition = { ...req.body, id: req.params.id };
    const problems = themeProblems(theme);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }

    if (versionId) {
      const result = await draftEditor.upsertTheme(versionId, theme);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, themes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const live = content.getAllThemes();
      const tooMany = theme.id in live ? null : themeCountProblem(Object.keys(live).length + 1);
      if (tooMany) { res.status(400).json({ error: tooMany }); return; }
      await content.addOrUpdateTheme(theme);
      res.json({ success: true, themes: content.getAllThemes() });
    }
  });

  /** Delete a theme. Supports ?versionId= for draft editing. */
  router.delete('/themes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteTheme(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, themes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteTheme(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, themes: content.getAllThemes() });
    }
  });

  // ── Cosmetic endpoints ───────────────────────────────────

  router.get('/cosmetics', (_req, res) => {
    res.json({ cosmetics: getContentStore().getAllCosmetics() });
  });

  /** Add or update a cosmetic. Supports ?versionId= for draft editing. */
  router.put('/cosmetics/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const cosmetic: CosmeticDefinition = { ...req.body, id: req.params.id };
    const problems = cosmeticProblems(cosmetic);
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }

    if (versionId) {
      const result = await draftEditor.upsertCosmetic(versionId, cosmetic);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, cosmetics: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const tooMany = content.getCosmetic(cosmetic.id) ? null : cosmeticCountProblem(Object.keys(content.getAllCosmetics()).length + 1);
      if (tooMany) { res.status(400).json({ error: tooMany }); return; }
      const result = await content.addOrUpdateCosmetic(cosmetic);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, cosmetics: content.getAllCosmetics() });
    }
  });

  /** Delete a cosmetic. Supports ?versionId= for draft editing. */
  router.delete('/cosmetics/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteCosmetic(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, cosmetics: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteCosmetic(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, cosmetics: content.getAllCosmetics() });
    }
  });

  // ── Season endpoints ─────────────────────────────────────

  router.get('/seasons', (_req, res) => {
    res.json({ seasons: getContentStore().getAllSeasons() });
  });

  /** Add or update a season. Supports ?versionId= for draft editing. */
  router.put('/seasons/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const season: SeasonDefinition = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertSeason(versionId, season);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, seasons: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const others = Object.values(content.getAllSeasons()).filter(other => other.id !== season.id);
    const tooMany = seasonCountProblem(others.length + 1);
    const problems = [...seasonProblemsIn(season, id => content.getCosmetic(id), new Set(Object.keys(content.getAllArenas())), others), ...(tooMany ? [tooMany] : [])];
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }
    await content.addOrUpdateSeason(season);
    res.json({ success: true, seasons: content.getAllSeasons() });
  });

  /** Delete a season. Supports ?versionId= for draft editing. */
  router.delete('/seasons/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteSeason(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, seasons: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteSeason(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, seasons: content.getAllSeasons() });
  });

  /** The season under way on this server, the next one and the last few, with their standings. */
  router.get('/season-status', (_req, res) => {
    res.json(getPlayerManager().seasons.status());
  });

  // ── Arena endpoints ─────────────────────────────────────

  router.get('/arenas', (_req, res) => {
    res.json({ arenas: getContentStore().getAllArenas() });
  });

  /** Add or update an arena. Supports ?versionId= for draft editing. */
  router.put('/arenas/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const arena: ArenaDefinition = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertArena(versionId, arena);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, arenas: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const others = Object.values(content.getAllArenas()).filter(other => other.id !== arena.id);
    const tooMany = arenaCountProblem(others.length + 1);
    const problems = [...arenaProblemsIn(arena, id => content.getCosmetic(id)), ...(tooMany ? [tooMany] : [])];
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }
    await content.addOrUpdateArena(arena);
    res.json({ success: true, arenas: content.getAllArenas() });
  });

  /** Delete an arena. Supports ?versionId= for draft editing. */
  router.delete('/arenas/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteArena(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, arenas: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteArena(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, arenas: content.getAllArenas() });
  });

  /** The teams, rounds and tournaments of every arena on this server, in numbers. */
  router.get('/arena-status', (_req, res) => {
    res.json(getPlayerManager().arenas.status());
  });

  // ── Faction endpoints ────────────────────────────────────

  router.get('/factions', (_req, res) => {
    res.json({ factions: getContentStore().getAllFactions() });
  });

  /** Add or update a faction. Supports ?versionId= for draft editing. */
  router.put('/factions/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const faction: FactionDefinition = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertFaction(versionId, faction);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, factions: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const { factions = [], quests, shops } = content.toSnapshot();
    const problems = factionProblemsIn(faction, id => content.getCosmetic(id), { factions, quests, shops });
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }
    await content.addOrUpdateFaction(faction);
    res.json({ success: true, factions: content.getAllFactions() });
  });

  /** Delete a faction. Supports ?versionId= for draft editing. */
  router.delete('/factions/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteFaction(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, factions: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteFaction(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, factions: content.getAllFactions() });
  });

  // ── Home plan endpoints ──────────────────────────────────

  router.get('/home-plans', (_req, res) => {
    res.json({ homePlans: getContentStore().getAllHomePlans() });
  });

  /** Add or update a home plan. Supports ?versionId= for draft editing. */
  router.put('/home-plans/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const plan: HomePlanDefinition = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertHomePlan(versionId, plan);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, homePlans: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const plans = content.getAllHomePlans();
    const tooMany = content.getHomePlan(plan.id) ? null : homePlanCountProblem(Object.keys(plans).length + 1);
    const problems = [...homePlanProblems(plan), ...(tooMany ? [tooMany] : [])];
    if (problems.length === 0) problems.push(...changedHomePlanKindProblems(content, plan));
    if (problems.length > 0) { res.status(400).json({ error: problems.join(' '), problems }); return; }
    await content.addOrUpdateHomePlan(plan);
    res.json({ success: true, homePlans: content.getAllHomePlans() });
  });

  /** Delete a home plan. Supports ?versionId= for draft editing. */
  router.delete('/home-plans/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteHomePlan(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, homePlans: toRecord(result.entries) });
      return;
    }
    const content = getContentStore();
    const result = await content.deleteHomePlan(req.params.id);
    if (!result.success) { res.status(400).json({ error: result.error }); return; }
    res.json({ success: true, homePlans: content.getAllHomePlans() });
  });

  // ── Emote endpoints ──────────────────────────────────────

  router.get('/emotes', (_req, res) => {
    res.json({ emotes: getContentStore().getAllEmotes() });
  });

  /** Add or update an emote or victory pose. Supports ?versionId= for draft editing. */
  router.put('/emotes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const emote: EmoteDefinition = { ...req.body, id: req.params.id };
    if (versionId) {
      const result = await draftEditor.upsertEmote(versionId, emote);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, emotes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.addOrUpdateEmote(emote);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, emotes: content.getAllEmotes() });
    }
  });

  /** Delete an emote. Supports ?versionId= for draft editing. */
  router.delete('/emotes/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    if (versionId) {
      const result = await draftEditor.deleteEmote(versionId, req.params.id);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, emotes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteEmote(req.params.id);
      if (!result.success) { res.status(400).json({ error: result.error }); return; }
      res.json({ success: true, emotes: content.getAllEmotes() });
    }
  });

  // ── Quest endpoints ─────────────────────────────────────

  /** List all quests. */
  router.get('/quests', (_req, res) => {
    const content = getContentStore();
    res.json({ quests: content.getAllQuests() });
  });

  /** Add or update a quest. Supports ?versionId= for draft editing. */
  router.put('/quests/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const quest = req.body;
    if (!quest.id || !quest.name || !quest.scope || !Array.isArray(quest.objectives) || !Array.isArray(quest.rewards)) {
      res.status(400).json({ error: 'Missing required fields: id, name, scope, objectives, rewards' });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertQuest(versionId, quest);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, quests: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const places = { rooms: content.getWorld().tiles, tileTypes: Object.values(content.getAllTileTypes()) };
      const problems = questFactionProblems(quest, Object.values(content.getAllQuests()), id => content.getFaction(id), places);
      if (problems.length > 0) { res.status(400).json({ error: problems.join(' ') }); return; }
      await content.addOrUpdateQuest(quest);
      res.json({ success: true, quests: content.getAllQuests() });
    }
  });

  /** Delete a quest. Supports ?versionId= for draft editing. */
  router.delete('/quests/:id', async (req, res) => {
    const questId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteQuest(versionId, questId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, quests: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteQuest(questId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, quests: content.getAllQuests() });
    }
  });

  // ── Dungeon endpoints ───────────────────────────────────

  /** List all dungeons. */
  router.get('/dungeons', (_req, res) => {
    const content = getContentStore();
    res.json({ dungeons: content.getAllDungeons() });
  });

  /** Add or update a dungeon. Supports ?versionId= for draft editing. */
  router.put('/dungeons/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const dungeon = req.body;
    if (dungeon.roguelike && dungeon.floors === undefined) dungeon.floors = [];
    if (!dungeon.id || !dungeon.name || !Array.isArray(dungeon.floors)) {
      res.status(400).json({ error: 'Missing required fields: id, name, floors' });
      return;
    }
    for (const floor of dungeon.floors) {
      if (typeof floor.floorNumber !== 'number'
        || !floor.gridShape
        || typeof floor.gridShape.cols !== 'number'
        || typeof floor.gridShape.rows !== 'number'
        || floor.gridShape.cols < 1
        || floor.gridShape.rows < 1
        || !Array.isArray(floor.encounterTable)) {
        res.status(400).json({ error: 'Each floor needs floorNumber, gridShape (cols/rows >= 1), and encounterTable.' });
        return;
      }
    }
    const factorProblems = [...dungeonFactorProblems(dungeon), ...dungeonEntryProblems(dungeon), ...dungeonGridProblems(dungeon), ...dungeonRecordProblems(dungeon), ...dungeonRoguelikeProblems(dungeon)];
    if (factorProblems.length > 0) {
      res.status(400).json({ error: factorProblems.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertDungeon(versionId, dungeon);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, dungeons: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateDungeon(dungeon);
      getPlayerManager().partyBattles.endOrphanedRuns();
      res.json({ success: true, dungeons: content.getAllDungeons() });
    }
  });

  /** Delete a dungeon. Supports ?versionId= for draft editing. */
  router.delete('/dungeons/:id', async (req, res) => {
    const dungeonId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteDungeon(versionId, dungeonId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, dungeons: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteDungeon(dungeonId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      getPlayerManager().partyBattles.endOrphanedRuns();
      res.json({ success: true, dungeons: content.getAllDungeons() });
    }
  });

  // ── Zone endpoints ──────────────────────────────────────

  /** List all zones. */
  router.get('/zones', (_req, res) => {
    const content = getContentStore();
    res.json({ zones: content.getAllZones() });
  });

  /** Add or update a zone. Supports ?versionId= for draft editing. */
  router.put('/zones/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const zone = req.body;
    if (!zone.id || !zone.displayName || !zone.levelRange || !zone.encounterTable) {
      res.status(400).json({ error: 'Missing required fields: id, displayName, levelRange, encounterTable' });
      return;
    }
    const problems = zoneProblems(zone);
    if (problems.length > 0) {
      res.status(400).json({ error: problems.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertZone(versionId, zone);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, zones: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateZone(zone);
      res.json({ success: true, zones: content.getAllZones() });
    }
  });

  /** Delete a zone. Supports ?versionId= for draft editing. */
  router.delete('/zones/:id', async (req, res) => {
    const zoneId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteZone(versionId, zoneId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, zones: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteZone(zoneId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, zones: content.getAllZones() });
    }
  });

  // ── Encounter endpoints ────────────────────────────────────

  /** List all encounters. */
  router.get('/encounters', (_req, res) => {
    const content = getContentStore();
    res.json({ encounters: content.getAllEncounters() });
  });

  /** Add or update an encounter. Supports ?versionId= for draft editing. */
  router.put('/encounters/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const encounter = req.body;
    if (!encounter.id || !encounter.name || !encounter.type) {
      res.status(400).json({ error: 'Missing required fields: id, name, type' });
      return;
    }
    const gridProblems = encounterGridProblems(encounter);
    if (gridProblems.length > 0) {
      res.status(400).json({ error: gridProblems.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertEncounter(versionId, encounter);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, encounters: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateEncounter(encounter);
      res.json({ success: true, encounters: content.getAllEncounters() });
    }
  });

  /** Delete an encounter. Supports ?versionId= for draft editing. */
  router.delete('/encounters/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const encounterId = req.params.id;

    if (versionId) {
      const result = await draftEditor.deleteEncounter(versionId, encounterId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, encounters: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteEncounter(encounterId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, encounters: content.getAllEncounters() });
    }
  });

  // ── Tile Type endpoints ──────────────────────────────────────

  router.get('/tile-types', (_req, res) => {
    const content = getContentStore();
    res.json(content.getAllTileTypes());
  });

  router.put('/tile-types/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const tileTypeId = req.params.id;
    const { name, icon, color, traversable, requiredItemId, entryRequirements, look } = req.body as {
      name?: string; icon?: string; color?: string; traversable?: boolean; requiredItemId?: string; entryRequirements?: unknown; look?: TileTypeLook | null;
    };

    if (!name || typeof name !== 'string') {
      res.status(400).json({ error: 'name is required.' });
      return;
    }
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) {
      res.status(400).json({ error: 'color must be a hex string like #ff0000.' });
      return;
    }
    if (typeof traversable !== 'boolean') {
      res.status(400).json({ error: 'traversable is required (boolean).' });
      return;
    }

    const typeEffects = parseRoomEffects(req.body.effects);
    if ('error' in typeEffects || typeEffects.effects === 'none') {
      res.status(400).json({ error: 'error' in typeEffects ? typeEffects.error : 'A tile type without effects leaves them out.' });
      return;
    }
    const typeHarvest = parseHarvest(req.body.harvest);
    if ('error' in typeHarvest || typeHarvest.harvest === 'none') {
      res.status(400).json({ error: 'error' in typeHarvest ? typeHarvest.error : 'A tile type without a harvest node leaves it out.' });
      return;
    }

    const lookProblems = look ? tileLookProblems(tileTypeId, look) : [];
    if (lookProblems.length > 0) {
      res.status(400).json({ error: lookProblems.join(' ') });
      return;
    }

    // keep-when-absent: no `look` keeps the stored one, null clears it
    const keepsLook = look === undefined;
    const def: TileTypeDefinition = {
      id: tileTypeId,
      name,
      icon: icon ?? '',
      color,
      traversable,
      requiredItemId: requiredItemId || undefined,
      entryRequirements: normalizeRoomRequirements(entryRequirements),
      effects: typeEffects.effects,
      look: look ?? undefined,
      harvest: typeHarvest.harvest,
      guildHall: req.body.guildHall === true ? true : undefined,
    };
    const hallProblems = guildHallTypeProblems(def);
    if (hallProblems.length > 0) {
      res.status(400).json({ error: `Tile type '${tileTypeId}' ${hallProblems.join(' ')}` });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertTileType(versionId, def, keepsLook);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, tileTypes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const locked = lockedByStandingProblem({ tileTypes: [def] }, Object.values(content.getAllQuests()));
      if (locked) { res.status(400).json({ error: locked }); return; }
      const roomProblems = hallTypeRoomProblems(content, tileTypeId, def.guildHall === true);
      if (roomProblems.length > 0) { res.status(400).json({ error: roomProblems.join(' ') }); return; }
      const wasHall = isGuildHall(content, { type: tileTypeId });
      await content.addOrUpdateTileType(keepsLook ? { ...def, look: content.getTileType(tileTypeId)?.look } : def);
      if (wasHall !== isGuildHall(content, { type: tileTypeId })) rebuildGrid();
      res.json({ success: true, tileTypes: content.getAllTileTypes() });
    }
  });

  router.delete('/tile-types/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const tileTypeId = req.params.id;

    if (versionId) {
      const result = await draftEditor.deleteTileType(versionId, tileTypeId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, tileTypes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteTileType(tileTypeId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ success: true, tileTypes: content.getAllTileTypes() });
    }
  });

  /** Restore seed tile types (adds any missing defaults). */
  router.post('/tile-types/seed', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.seedTileTypes(versionId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, tileTypes: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      for (const seed of SEED_TILE_TYPES) {
        if (!content.getTileType(seed.id)) {
          await content.addOrUpdateTileType(seed);
        }
      }
      res.json({ success: true, tileTypes: content.getAllTileTypes() });
    }
  });

  // ── Skill endpoints ─────────────────────────────────────

  /** List all skills. */
  router.get('/skills', (_req, res) => {
    const content = getContentStore();
    res.json({ skills: content.getAllSkills() });
  });

  /** Add or update a skill. Accepts legacy-shaped bodies. Supports ?versionId= for draft editing. */
  router.put('/skills/:id', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const raw = req.body;
    if (!raw || typeof raw !== 'object' || !raw.id) {
      res.status(400).json({ error: 'Missing required field: id' });
      return;
    }
    const skill = migrateLegacySkill(raw);
    const liveSkills = versionId ? undefined : { skills: getContentStore().getAllSkills(), slotSchedules: {} };
    const errors = validateSkillDefinition(skill, liveSkills);
    if (errors.length > 0) {
      res.status(400).json({ error: errors.join(' ') });
      return;
    }

    if (versionId) {
      const result = await draftEditor.upsertSkill(versionId, skill);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, skills: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      await content.addOrUpdateSkill(skill);
      for (const session of getPlayerManager().getAllSessions()) session.autoUnlockSkills();
      res.json({ success: true, skills: content.getAllSkills() });
    }
  });

  /** Delete a skill. Blocked while any item or set breakpoint grants it. Supports ?versionId=. */
  router.delete('/skills/:id', async (req, res) => {
    const skillId = req.params.id;
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.deleteSkill(versionId, skillId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      res.json({ success: true, skills: toRecord(result.entries) });
    } else {
      const content = getContentStore();
      const result = await content.deleteSkill(skillId);
      if (!result.success) {
        res.status(400).json({ error: result.error });
        return;
      }
      for (const session of getPlayerManager().getAllSessions()) session.autoUnlockSkills();
      res.json({ success: true, skills: content.getAllSkills() });
    }
  });

  /** Restore seed skills + slot schedules (overwrites seed ids, keeps custom skills except an attack the seed's replaces). Supports ?versionId=. */
  router.post('/skills/seed', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;

    if (versionId) {
      const result = await draftEditor.seedSkills(versionId);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      const schedulesRecord: Record<string, SkillSlot[]> = {};
      for (const entry of result.skillSlotSchedules) schedulesRecord[entry.className] = entry.slots;
      res.json({ success: true, skills: toRecord(result.skills), skillSlotSchedules: schedulesRecord });
    } else {
      const content = getContentStore();
      for (const seed of Object.values(SEED_SKILLS)) {
        await content.addOrUpdateSkill(seed);
      }
      for (const [className, slots] of Object.entries(SEED_SKILL_SLOT_SCHEDULES)) {
        await content.setSkillSlotSchedule(className, slots);
      }
      const refusals: string[] = [];
      for (const id of attackSkillsReplacedBySeed(Object.values(content.getAllSkills()), SEED_SKILLS)) {
        const removed = await content.deleteSkill(id);
        if (!removed.success) refusals.push(`${id}: ${removed.error}`);
      }
      for (const session of getPlayerManager().getAllSessions()) session.autoUnlockSkills();
      if (refusals.length > 0) {
        res.status(400).json({ error: `Skills were reset, but these attack skills could not be removed. ${refusals.join(' ')}` });
        return;
      }
      res.json({ success: true, skills: content.getAllSkills(), skillSlotSchedules: content.getAllSkillSlotSchedules() });
    }
  });

  /** Replace a class's skill slot schedule. Supports ?versionId= for draft editing. */
  router.put('/skill-slots/:className', async (req, res) => {
    const versionId = req.query.versionId as string | undefined;
    const className = req.params.className;
    if (!ALL_CLASS_NAMES.includes(className as ClassName)) {
      res.status(400).json({ error: `Invalid class. Valid classes: ${ALL_CLASS_NAMES.join(', ')}` });
      return;
    }
    const { slots } = req.body as { slots?: { type?: unknown; unlocksAtLevel?: unknown }[] };
    if (!Array.isArray(slots) || slots.length === 0) {
      res.status(400).json({ error: 'slots must be a non-empty array.' });
      return;
    }
    for (const slot of slots) {
      if (!slot || (slot.type !== 'passive' && slot.type !== 'active')) {
        res.status(400).json({ error: "Each slot requires type 'passive' or 'active'." });
        return;
      }
      if (typeof slot.unlocksAtLevel !== 'number' || !Number.isInteger(slot.unlocksAtLevel) || slot.unlocksAtLevel < 1 || slot.unlocksAtLevel > 100) {
        res.status(400).json({ error: 'Each slot requires an integer unlocksAtLevel between 1 and 100.' });
        return;
      }
    }
    const schedule: SkillSlot[] = slots.map(s => ({ type: s.type as SkillSlotType, unlocksAtLevel: s.unlocksAtLevel as number }));

    if (versionId) {
      const result = await draftEditor.setSkillSlotSchedule(versionId, className, schedule);
      if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
      const schedulesRecord: Record<string, SkillSlot[]> = {};
      for (const entry of result.skillSlotSchedules) schedulesRecord[entry.className] = entry.slots;
      res.json({ success: true, skillSlotSchedules: schedulesRecord });
    } else {
      const content = getContentStore();
      await content.setSkillSlotSchedule(className, schedule);
      for (const session of getPlayerManager().getAllSessions()) session.autoUnlockSkills();
      res.json({ success: true, skillSlotSchedules: content.getAllSkillSlotSchedules() });
    }
  });

  // ── Version endpoints ──────────────────────────────────────

  registerThemeSubmissionRoutes(router, { accountStore, playerManager: getPlayerManager, draftEditor, submissions: themeSubmissions });

  registerVersionToolRoutes(router, { adminAuth, versionStore: getVersionStore, contentStore: getContentStore, draftEditor, assetStore, deploySchedule });
  registerTransferRoutes(router, { versionStore: getVersionStore, contentStore: getContentStore, assetStore });

  /** List all versions; a read-only token sees the published ones. */
  router.get('/versions', (req, res) => {
    const versions = getVersionStore();
    const { name, gameVersion } = serverInfo();
    res.json({
      versions: versions.getAll().filter(version => canSeeVersion(req, version)),
      activeVersionId: versions.getActiveVersionId(),
      serverName: name,
      gameVersion,
    });
  });

  /** Create a new draft version. */
  router.post('/versions', async (req, res) => {
    const { name, fromVersionId } = req.body;
    if (!name) {
      res.status(400).json({ error: 'Missing required field: name' });
      return;
    }

    const versions = getVersionStore();
    let snapshot;
    if (fromVersionId) {
      const fromVersion = versions.get(fromVersionId);
      if (!fromVersion) {
        res.status(404).json({ error: 'Source version not found.' });
        return;
      }
      snapshot = await versions.loadSnapshot(fromVersionId);
    } else {
      // Snapshot from current live content
      snapshot = getContentStore().toSnapshot();
    }

    const version = await versions.createDraft(name, fromVersionId ?? null, snapshot);
    res.json({ success: true, version });
  });

  /** Get a version's full content snapshot. */
  router.get('/versions/:id/content', async (req, res) => {
    const versions = getVersionStore();
    const version = versions.get(req.params.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    const snapshot = await versions.loadSnapshot(req.params.id);
    // Convert arrays to records keyed by ID (client expects Record<string, T>)
    const monstersRecord = toRecord(snapshot.monsters);
    const itemsRecord = toRecord(snapshot.items);
    const zonesRecord = toRecord(snapshot.zones);
    const encountersRecord = toRecord(snapshot.encounters ?? []);
    const setsRecord = toRecord(snapshot.sets ?? []);
    const shopsRecord = toRecord(snapshot.shops ?? []);
    // Old snapshots predate tile types/recipes/skills/design notes/henchmen — seed from live content so
    // admin shows what's actually in-game. A present-but-empty array means the draft genuinely has none.
    const tileTypesRecord = snapshot.tileTypes && snapshot.tileTypes.length > 0
      ? toRecord(snapshot.tileTypes)
      : getContentStore().getAllTileTypes();
    const recipesRecord = snapshot.recipes && snapshot.recipes.length > 0
      ? toRecord(snapshot.recipes)
      : getContentStore().getAllRecipes();
    const npcsRecord = toRecord(snapshot.npcs ?? []);
    const questsRecord = toRecord(snapshot.quests ?? []);
    const dungeonsRecord = toRecord(snapshot.dungeons ?? []);
    const skillsRecord: Record<string, SkillDefinition> = snapshot.skills !== undefined
      ? toRecord(snapshot.skills)
      : getContentStore().getAllSkills();
    const designNotesRecord = snapshot.designNotes !== undefined
      ? toRecord(snapshot.designNotes)
      : getContentStore().getAllDesignNotes();
    const worldEventsRecord = snapshot.worldEvents !== undefined
      ? toRecord(snapshot.worldEvents)
      : getContentStore().getAllWorldEvents();
    const live = liveContentOf(getContentStore());
    const mapSceneryRecord = toRecord(draftEditor.getContentArray('mapScenery', snapshot) as MapSceneryDefinition[]);
    const cutscenesRecord = toRecord(cutscenesOf(snapshot, live) ?? []);
    const loreRecord = toRecord(loreOf(snapshot, live) ?? []);
    const bossSchedulesRecord = toRecord(draftEditor.getContentArray('bossSchedules', snapshot) as BossSchedule[]);
    const themesRecord = toRecord(draftEditor.getContentArray('themes', snapshot) as ThemeDefinition[]);
    const cosmeticsRecord = toRecord(draftEditor.getContentArray('cosmetics', snapshot) as CosmeticDefinition[]);
    const seasonsRecord = toRecord(draftEditor.getContentArray('seasons', snapshot) as SeasonDefinition[]);
    const arenasRecord = toRecord(draftEditor.getContentArray('arenas', snapshot) as ArenaDefinition[]);
    const factionsRecord = toRecord(draftEditor.getContentArray('factions', snapshot) as FactionDefinition[]);
    const homePlansRecord = toRecord(draftEditor.getContentArray('homePlans', snapshot) as HomePlanDefinition[]);
    const emotesRecord = toRecord(draftEditor.getContentArray('emotes', snapshot) as EmoteDefinition[]);
    const henchmenRecord = snapshot.henchmen !== undefined
      ? toRecord(snapshot.henchmen)
      : getContentStore().getAllHenchmen();
    const skillSlotSchedulesRecord: Record<string, SkillSlot[]> = {};
    if (snapshot.skillSlotSchedules !== undefined) {
      for (const entry of snapshot.skillSlotSchedules) skillSlotSchedulesRecord[entry.className] = entry.slots;
    } else {
      // Old snapshots predate slot schedules (key absent) — seed from live content.
      const liveSchedules = getContentStore().getAllSkillSlotSchedules();
      for (const [cn, sl] of Object.entries(liveSchedules)) skillSlotSchedulesRecord[cn] = sl;
    }
    res.json({ monsters: monstersRecord, items: itemsRecord, zones: zonesRecord, encounters: encountersRecord, sets: setsRecord, shops: shopsRecord, henchmen: henchmenRecord, tileTypes: tileTypesRecord, recipes: recipesRecord, npcs: npcsRecord, quests: questsRecord, dungeons: dungeonsRecord, skills: skillsRecord, skillSlotSchedules: skillSlotSchedulesRecord, designNotes: designNotesRecord, worldEvents: worldEventsRecord, bossSchedules: bossSchedulesRecord, mapScenery: mapSceneryRecord, cutscenes: cutscenesRecord, lore: loreRecord, themes: themesRecord, cosmetics: cosmeticsRecord, seasons: seasonsRecord, arenas: arenasRecord, factions: factionsRecord, homePlans: homePlansRecord, emotes: emotesRecord, gameRules: draftEditor.gameRulesOf(snapshot), world: snapshot.world });
  });

  /** Rename a draft version. */
  router.put('/versions/:id', async (req, res) => {
    const versions = getVersionStore();
    const version = versions.get(req.params.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    if (version.status !== 'draft') {
      res.status(400).json({ error: 'Only drafts can be renamed.' });
      return;
    }
    if (req.body.name) {
      version.name = req.body.name;
      await versions.save();
    }
    res.json({ success: true, version });
  });

  /** Delete a version. */
  router.delete('/versions/:id', async (req, res) => {
    const versions = getVersionStore();
    if (deploySchedule?.pending()?.versionId === req.params.id) {
      res.status(400).json({ error: 'This version is scheduled to deploy. Cancel that first.' });
      return;
    }
    const result = await versions.deleteVersion(req.params.id);
    if (!result.success) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  });

  /** Publish a draft version (freeze it). */
  router.post('/versions/:id/publish', async (req, res) => {
    const result = await publishChecked(getVersionStore(), req.params.id, getContentStore());
    if (!result.success) {
      res.status(result.status).json({ error: result.error, problems: result.problems });
      return;
    }
    res.json({ success: true, version: result.version });
  });

  /** Master reset: reset all players to level 1, 0 XP, start tile (keep class). */
  router.post('/master-reset', async (req, res) => {
    const { confirmation } = req.body as { confirmation?: string };
    if (confirmation !== 'IT ALL MUST END') {
      res.status(400).json({ error: 'Invalid confirmation' });
      return;
    }

    const pm = getPlayerManager();
    const all = visits();
    const count = all ? await all.resetWith(() => pm.masterReset()) : pm.masterReset();
    console.log(`[Admin] Master reset executed: ${count} players reset`);
    res.json({ success: true, playersReset: count });
  });

  /** Change a player's class (admin). Resets character to level 1 with the new class. */
  router.post('/players/:username/class', (req, res) => {
    const { username } = req.params;
    const { className } = req.body as { className?: string };

    if (!className || !ALL_CLASS_NAMES.includes(className as ClassName)) {
      res.status(400).json({ error: `Invalid class. Valid classes: ${ALL_CLASS_NAMES.join(', ')}` });
      return;
    }

    const pm = getPlayerManager();
    const session = pm.getSessionByUsername(username);
    if (isGuestName(username) || pm.away.has(username)) {
      res.status(409).json({ error: isGuestName(username) ? `${username} is a guest here. Their class is set in their own world.` : `${username} is visiting ${visits()?.worldOf(username) ?? 'another world'}.` });
      return;
    }
    if (!session) {
      res.status(404).json({ error: `Player "${username}" not found` });
      return;
    }

    session.forceSetClass(className as ClassName);
    // Ensure the player has a party (needed if admin assigns class to characterless player)
    if (!session.getPartyId()) {
      pm.ensureParty(username);
    }
    console.log(`[Admin] Changed "${username}" class to ${className}`);
    res.json({ success: true, className, level: session.getLevel() });
  });

  /** Deploy a published version to the live game. */
  router.post('/versions/:id/deploy', async (req, res) => {
    const result = await deployVersion(req.params.id);
    if (!result.success) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ success: true, relocated: result.relocated, warnings: result.warnings, backup: result.backup });
  });

  // Last, so it sees errors thrown by every upload route above — including the
  // deprecated artwork aliases, which would otherwise return an HTML error page
  // for an oversized PNG instead of the `{ error }` envelope.
  router.use(['/assets', '/artwork', '/items'], assetUploadErrorHandler);
  router.use(unexpectedErrors);

  return router;
}
