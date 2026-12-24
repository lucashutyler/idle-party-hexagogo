import { randomUUID } from 'crypto';
import type { ClientSocialState, PlayerView, ServerErrorMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { WATCH_PARAM, WS_CLOSE_VIEW_ENDED } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import { resolveAdminRole } from '../auth/AdminRoles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { PlayerSession } from '../game/PlayerSession.js';
import type { SentStateFields } from '../game/StatePush.js';
import { encodeStatePush, prepareStatePush } from '../game/StatePush.js';
import type { IntakeConnection } from '../ws/MessageIntake.js';
import { WS_CLOSE_TOO_MANY_MESSAGES, isBackgroundMessage } from '../ws/MessageIntake.js';
import type { StaffActor } from './GiftService.js';
import type { StaffLogStore } from './StaffLogStore.js';
import { StaffLog } from './StaffLogStore.js';
import { StaffRefusal } from './StaffPreviews.js';

export const VIEW_LASTS_MS = 60 * 60_000;
export const VIEW_PUSH_EVERY_MS = 2_000;
export const VIEW_ONLY_REFUSAL = 'You\'re only looking. Nothing here changes this player\'s game.';

const VIEW_BACKPRESSURE_BYTES = 1_000_000;
const REFUSAL_EVERY_MS = 1_000;

/** One look at a player's game, as logged. */
export interface PlayerViewRecord extends Omit<PlayerView, 'open'> {
  byEmail: string;
}

/** A new state field stays out of views until someone adds it here. */
const VISIBLE_STATE = [
  'party', 'battle', 'unlocked', 'mapSize', 'currentMapId', 'otherPlayers', 'combatLog', 'battleCount', 'character', 'zone', 'zoneName',
  'itemDefinitions', 'setDefinitions', 'shopDefinition', 'cosmetics', 'victoryPose', 'factionUnlocks', 'diceStakedToday', 'soloHelp', 'sellPercent', 'bagSellPercent', 'shopServiceRecipes', 'henchmanOffers', 'crafting', 'craftingCatalog',
  'activeQuests', 'completedQuests', 'weeklyCompletions', 'questDefinitions', 'offeredQuestIds', 'questGiverNpcId', 'availableQuestIds',
  'questGuide', 'questResolutions', 'dungeon', 'partyFog', 'waypoints', 'harvest', 'bosses', 'worldEvents', 'xpGauge', 'guildWarRooms',
  'dungeonFinder', 'dungeonFinderNote', 'innNotice', 'home', 'guildHall',
] as const satisfies readonly (keyof ServerStateMessage)[];

const VISIBLE_SOCIAL = [
  'friends', 'incomingFriendRequests', 'outgoingFriendRequests', 'guild', 'guildMembers', 'guildInvites', 'guildWarRev', 'outgoingGuildInvites',
  'guildApplications', 'ownGuildApplications', 'guildBankRev', 'guildLevel', 'guildHallStyles', 'guildEvents', 'guildAlliance', 'guildAllianceOffers', 'ownGuildAllianceOffers', 'party', 'pendingInvites', 'outgoingPartyInvites',
  'partyOutgoingInvites', 'joinRequests', 'outgoingJoinRequest', 'partyHeadingTo', 'partyAutoAccept', 'mentoring', 'recentPartyMembers',
  'onlinePlayers', 'allPlayers', 'proposedTrades', 'mailbox', 'commissions', 'commissionCrafters',
] as const satisfies readonly (keyof ClientSocialState)[];

export interface ViewSocket {
  readonly readyState: number;
  readonly OPEN: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code: number, reason: string): void;
  on(event: 'message', listener: (data: { toString(): string }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

export interface PlayerWatchDeps {
  playerManager: () => PlayerManager;
  accountStore: AccountStore;
  store: StaffLogStore<PlayerViewRecord>;
  /** The world a player of this one is in. */
  worldOf?: (username: string) => string | undefined;
  now?: () => number;
}

interface OpenView {
  ws: ViewSocket;
  timer: ReturnType<typeof setInterval>;
  sent: SentStateFields;
  refusedAt: number;
}

/** The view an upgrade request asks for, or null when it is a player's own connection. */
export function viewIdOf(requestUrl: string | undefined): string | null {
  return new URLSearchParams(requestUrl?.split('?')[1] ?? '').get(WATCH_PARAM);
}

/**
 * Super admins looking at a player's game. A view reads the live session and is never one of the player's connections,
 * so it can't show them online, clear their recap or act for them. See docs/architecture/admin-dashboard.md → View as player.
 */
export class PlayerWatch {
  private readonly log: StaffLog<PlayerViewRecord>;
  private readonly open = new Map<string, OpenView>();
  private readonly now: () => number;

  constructor(private readonly deps: PlayerWatchDeps) {
    this.log = new StaffLog(deps.store);
    this.now = deps.now ?? (() => Date.now());
  }

  load(): Promise<void> {
    return this.log.load();
  }

  list(): PlayerView[] {
    return this.log.all().map(({ byEmail: _byEmail, ...view }) => (this.open.has(view.id) ? { ...view, open: true as const } : view)).reverse();
  }

  /** Logged before anything can be seen: a look that can't be written down doesn't happen. */
  async start(actor: StaffActor, name: unknown): Promise<PlayerView> {
    if (typeof name !== 'string' || !name) throw new StaffRefusal('Name a player.');
    if (!this.deps.accountStore.findByEmail(actor.email)?.username) throw new StaffRefusal('Pick a player name for your own account first.');
    const username = this.deps.accountStore.findByUsername(name)?.username;
    if (!username) throw new StaffRefusal('No player has that name.', 404);
    if (this.deps.playerManager().away.has(username)) throw new StaffRefusal(`${username} is visiting ${this.deps.worldOf?.(username) ?? 'another world'}.`, 409);
    if (!this.sessionOf(username)) throw new StaffRefusal('That player has no game to look at: they are suspended or have no character yet.', 409);
    const record: PlayerViewRecord = { id: randomUUID(), by: actor.label, byEmail: actor.email.toLowerCase(), username, startedAt: this.now() };
    await this.log.add(record);
    console.log(`[Staff] ${record.by} is viewing "${username}" (view ${record.id})`);
    const { byEmail: _byEmail, ...view } = record;
    return view;
  }

  /** Takes over a socket that asked for a view. `email` is the one its session cookie signed in with. */
  connect(ws: ViewSocket, viewId: string, email: string | undefined, intake: IntakeConnection): void {
    const refusal = this.endReason(viewId, email);
    if (refusal) {
      ws.close(WS_CLOSE_VIEW_ENDED, refusal);
      return;
    }
    this.open.get(viewId)?.ws.close(WS_CLOSE_VIEW_ENDED, 'This view was opened somewhere else.');
    this.stop(viewId);

    const timer = setInterval(() => this.push(viewId, email), VIEW_PUSH_EVERY_MS);
    timer.unref?.();
    const view: OpenView = { ws, timer, sent: new Map(), refusedAt: -Infinity };
    this.open.set(viewId, view);
    ws.on('message', data => {
      if (ws.readyState !== ws.OPEN) return;
      try {
        this.receive(viewId, email, view, intake.receive(data));
      } catch (err) {
        console.error('[Staff] A message in a view failed:', err);
      }
    });
    ws.on('close', () => {
      if (this.open.get(viewId) !== view) return;
      this.stop(viewId);
      this.noteEnd(viewId);
    });
    this.push(viewId, email);
  }

  /** The session behind the view this admin has open, for the world data an admin without a session of their own needs. */
  sessionViewedBy(email: string | undefined): PlayerSession | undefined {
    for (const id of this.open.keys()) {
      const record = this.log.find(id);
      if (record && !this.endReason(id, email)) return this.sessionOf(record.username);
    }
    return undefined;
  }

  /** Whom this admin is looking at through an open view, for what the page loads besides the socket. */
  usernameViewedIn(viewId: string, email: string | undefined): string | undefined {
    return this.open.has(viewId) && !this.endReason(viewId, email) ? this.log.find(viewId)?.username : undefined;
  }

  /** Whose game a page load is about: the view it names and no other, else the admin's own, else a view they have open. */
  sessionForPage(requestUrl: string, username: string, email: string | undefined): PlayerSession | undefined {
    const viewId = viewIdOf(requestUrl);
    if (!viewId) return this.deps.playerManager().getSessionByUsername(username) ?? this.sessionViewedBy(email);
    const viewed = this.usernameViewedIn(viewId, email);
    return viewed === undefined ? undefined : this.sessionOf(viewed);
  }

  /** A view that may still be open follows the player; a finished one keeps the name it was logged under. */
  rename(oldUsername: string, newUsername: string): void {
    const now = this.now();
    this.log.rewrite(view => (view.username === oldUsername && view.endedAt === undefined && now - view.startedAt < VIEW_LASTS_MS ? { ...view, username: newUsername } : view));
  }

  private receive(viewId: string, email: string | undefined, view: OpenView, received: ReturnType<IntakeConnection['receive']>): void {
    const { ws } = view;
    if (!received.ok) {
      if (received.reply) ws.send(JSON.stringify(received.reply));
      if (received.close) ws.close(WS_CLOSE_TOO_MANY_MESSAGES, 'Too many messages');
      return;
    }
    const { msg } = received;
    const type: string = msg.type;
    const username = this.log.find(viewId)?.username;
    if (type === 'request_state') return this.push(viewId, email);
    if (username && !this.endReason(viewId, email)) {
      if (type === 'request_bestiary') return this.reply(ws, this.deps.playerManager().buildBestiary(username));
      if (type === 'request_codex') return this.reply(ws, this.sessionOf(username)?.buildCodex());
      if (type === 'request_lore') return this.reply(ws, this.deps.playerManager().buildLorePage(username, msg.loreId));
      if (type === 'request_market') return this.reply(ws, this.deps.playerManager().market.page(username, msg.view === 'mine' ? 'mine' : 'browse', msg.query));
      if (type === 'request_inn_board') return this.replyOrSay(ws, this.deps.playerManager().buildInnBoard(username), 'party_refused');
      if (type === 'request_homes') return this.reply(ws, this.deps.playerManager().homes.look(username));
      if (type === 'request_guild_hall_floor') return this.replyOrSay(ws, this.deps.playerManager().hallFloors.look(username, msg.guildId), 'hall_refused');
      if (type === 'request_season') return this.replyOrSay(ws, this.deps.playerManager().buildSeason(username, { watching: true }), 'season_refused');
      if (type === 'request_arenas') return this.replyOrSay(ws, this.deps.playerManager().buildArenas(username, { watching: true }), 'arena_refused');
      if (type === 'request_arena_match') {
        this.deps.playerManager().readArenaMatch(username, msg.matchId, { watching: true })
          .then(reply => this.replyOrSay(ws, reply, 'arena_refused'))
          .catch(err => console.error('[Staff] Could not read an arena match for a view:', err));
        return;
      }
      if (type === 'request_guild_war') return this.replyOrSay(ws, this.deps.playerManager().buildGuildWar(username, { watching: true }));
      if (type === 'request_guild_war_history') return this.replyOrSay(ws, this.deps.playerManager().buildGuildWarHistory(username, msg.roomId, msg.before, { watching: true }));
    }
    this.refuse(view, type);
  }

  private refuse(view: OpenView, type: string): void {
    if (isBackgroundMessage(type) || this.now() - view.refusedAt < REFUSAL_EVERY_MS) return;
    view.refusedAt = this.now();
    this.reply(view.ws, { type: 'error', message: VIEW_ONLY_REFUSAL, code: 'view_only' } satisfies ServerErrorMessage);
  }

  private replyOrSay(ws: ViewSocket, answer: object | string, code: 'guild_refused' | 'season_refused' | 'arena_refused' | 'party_refused' | 'hall_refused' = 'guild_refused'): void {
    this.reply(ws, typeof answer === 'string' ? { type: 'error', message: answer, code } satisfies ServerErrorMessage : answer);
  }

  private reply(ws: ViewSocket, message: object | null | undefined): void {
    if (message) ws.send(JSON.stringify(message));
  }

  private push(viewId: string, email: string | undefined): void {
    const view = this.open.get(viewId);
    if (!view) return;
    const ended = this.endReason(viewId, email);
    if (ended) {
      this.stop(viewId);
      this.noteEnd(viewId);
      view.ws.close(WS_CLOSE_VIEW_ENDED, ended);
      return;
    }
    const { ws } = view;
    if (ws.readyState !== ws.OPEN || ws.bufferedAmount > VIEW_BACKPRESSURE_BYTES) return;
    try {
      const pm = this.deps.playerManager();
      const { username } = this.log.find(viewId)!;
      ws.send(encodeStatePush(prepareStatePush(visibleState(pm.buildWholeState(username)!)), view.sent));
      const partyId = this.sessionOf(username)?.getPartyId();
      this.reply(ws, partyId ? pm.partyBattles.buildCombatResync(partyId, { flush: false }) : null);
    } catch (err) {
      console.error('[Staff] Could not refresh a view:', err);
    }
  }

  /** Why this admin may not see this view now, or null. */
  private endReason(viewId: string, email: string | undefined): string | null {
    const record = this.log.find(viewId);
    if (!record || !email || record.byEmail !== email.toLowerCase()) return 'This view isn\'t yours to open.';
    if (resolveAdminRole(email, this.deps.accountStore) !== 'superadmin') return 'Only super admins can view a player.';
    if (this.now() - record.startedAt >= VIEW_LASTS_MS) return 'This view has run out. Open a new one.';
    if (!this.sessionOf(record.username)) return 'That player isn\'t in the game any more.';
    return null;
  }

  private sessionOf(username: string): PlayerSession | undefined {
    const session = this.deps.playerManager().getSessionByUsername(username);
    return session?.hasCharacter() ? session : undefined;
  }

  private stop(viewId: string): void {
    clearInterval(this.open.get(viewId)?.timer);
    this.open.delete(viewId);
  }

  private noteEnd(viewId: string): void {
    const record = this.log.find(viewId);
    if (!record) return;
    this.log.replace({ ...record, endedAt: this.now() }).catch(err => console.error('[Staff] Could not log the end of a view:', err));
  }
}

function pick<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
  const picked = {} as Pick<T, K>;
  for (const key of keys) {
    if (from[key] !== undefined) picked[key] = from[key];
  }
  return picked;
}

function visibleSocial(social: ClientSocialState): ClientSocialState {
  const mailbox = social.mailbox?.map(({ message: _message, ...entry }) => entry);
  return { ...pick(social, VISIBLE_SOCIAL), ...(mailbox ? { mailbox } : {}), blockedUsers: {} };
}

function visibleState(state: ServerStateMessage): ServerStateMessage {
  return {
    type: 'state',
    username: state.username,
    serverVersion: state.serverVersion,
    ...pick(state, VISIBLE_STATE),
    ...(state.social ? { social: visibleSocial(state.social) } : {}),
  };
}
