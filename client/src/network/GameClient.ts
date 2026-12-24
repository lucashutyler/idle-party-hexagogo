import type { ClientGuildHallFloorMessage, ClientHomeMessage, ServerGuildHallFloorMessage, ServerHomeInvitedMessage, ServerHomeViewMessage, ServerHomesMessage, InnAim, PartyAutoAccept, ServerInnBoardMessage, ServerWorldsMessage, QuestScreen, ServerStateMessage, ServerEquipBlockedMessage, ServerCombatMessage,
  ServerMoveBlockedMessage, PlayerProfileMessage, BlockLevel, ChatMessage, ChatChannelType, TradeOfferItem, NotificationEntry, NotificationPreferences, WebPushSubscription, ServerErrorCode,
  ServerForecastMessage, ServerBestiaryMessage, ForecastTarget, ForecastRequestTarget, AutoRetreatPct, AwayLedger, ItemDefinition,
  RouteWarningKind, ServerRouteConfirmMessage, LockTarget, ServerLockInfoMessage, ServerCodexMessage, EnhanceChoice, ReportReason,
  SellLine, ServerLoadoutAppliedMessage, ClientSetCosmeticsMessage, DiceBet, ServerDiceResultMessage } from '@idle-party-rpg/shared';
import type {
  AssignableGuildRank, GuildFocus, GuildJoinRank, GuildListQuery, GuildMuteMinutes, GuildPermissions, RemovedChatLine, ServerDungeonRecordsMessage, ServerFriendInvitesMessage, ServerGuildLeaderboardMessage, ServerGuildListMessage, ServerSeasonMessage, ServerArenaMatchMessage, ServerArenasMessage, ServerThemeSubmissionsMessage, ThemeDesign,
  ServerGuildLogMessage, GuildBankLimits, GuildEventAnswer, ServerGuildAchievementsMessage, ServerGuildProgressMessage, ServerGuildWarHistoryMessage, ServerGuildWarMessage, WarFighterSlot, ServerGuildBankMessage, MarketQuery, MarketRules, MarketView, ServerMarketPageMessage, ServerMarketResultMessage,
} from '@idle-party-rpg/shared';
import type {
  ChatLineReactions, ChatReactionChange, ChatReactionEmoji, CutsceneShowing, MessageRequest, PlayerPlace, PrivacySettings, ServerCutsceneMessage, ServerLorePageMessage, ServerPlayerLocationsMessage,
} from '@idle-party-rpg/shared';
import { NO_TRACKING_PARAM, PARTIAL_STATE_PARAM, WATCH_PARAM, WS_CLOSE_AWAY, WS_CLOSE_VIEW_ENDED, restoreElidedState } from '@idle-party-rpg/shared';
import { CombatLogBuffer } from '../combat/CombatLogBuffer';
import { CutsceneAcks } from './CutsceneAcks';
import { asksNotToBeTracked } from './trackingSignal';
import type { ItemNamer } from '../ui/runes';

const RECONNECT_DELAY = 2000;
const RECONNECT_DELAY_AFTER_TOO_MANY = 15_000;
const CLOSE_SUSPENDED = 4001;
const CLOSE_SIGNED_OUT = 4003;
const CLOSE_TOO_MANY_MESSAGES = 4008;
export const FORECAST_TTL_MS = 60_000;
const FORECAST_RETRY_MS = 15_000;
const FORECAST_UNAVAILABLE_TTL_MS = 10_000;
const BESTIARY_RETRY_MS = 15_000;
export const CODEX_RETRY_MS = 15_000;
const FORECAST_CACHE_MAX = 200;

type StateListener = (state: ServerStateMessage) => void;
type ChatListener = (message: ChatMessage) => void;
type SyncChatListener = (messages: ChatMessage[], full: boolean) => void;
type ChatRemovedListener = (lines: RemovedChatLine[]) => void;
type ChatReactionListener = (change: ChatReactionChange) => void;
type SyncReactionsListener = (lines: ChatLineReactions[]) => void;
type MessageRequestsListener = (requests: MessageRequest[], full: boolean) => void;
type PlayerLocationsListener = (places: ReadonlyMap<string, PlayerPlace>) => void;
type GuildListListener = (message: ServerGuildListMessage) => void;
type GuildLeaderboardListener = (message: ServerGuildLeaderboardMessage) => void;
type DungeonRecordsListener = (message: ServerDungeonRecordsMessage) => void;
type WorldsListener = (message: ServerWorldsMessage) => void;
/** `url`: where the character is now. `asked`: this page asked for the trip. */
type AwayListener = (trip: { url?: string; asked: boolean }) => void;
type InnBoardListener = (message: ServerInnBoardMessage) => void;
type GuildHallFloorListener = (message: ServerGuildHallFloorMessage) => void;
type HomeListener = (message: ServerHomesMessage | ServerHomeViewMessage | ServerHomeInvitedMessage) => void;
type SeasonListener = (message: ServerSeasonMessage) => void;
type ArenasListener = (message: ServerArenasMessage) => void;
type ArenaMatchListener = (message: ServerArenaMatchMessage) => void;
type ThemeSubmissionsListener = (message: ServerThemeSubmissionsMessage) => void;
type FriendInvitesListener = (message: ServerFriendInvitesMessage) => void;
type ChatSeenListener = (seenAt: number) => void;
type ConnectionListener = (connected: boolean) => void;
type WorldUpdateListener = () => void;
type EquipBlockedListener = (msg: ServerEquipBlockedMessage) => void;
type SuspensionListener = () => void;
type ResumeListener = () => void;
type MoveBlockedListener = (msg: ServerMoveBlockedMessage) => void;
type RouteConfirmListener = (msg: ServerRouteConfirmMessage) => void;
type LockInfoListener = (msg: ServerLockInfoMessage) => void;
type PlayerProfileListener = (profile: PlayerProfileMessage) => void;
type NotificationListener = (notification: NotificationEntry) => void;
export const OFFLINE_NOTICE = "You're offline — reconnecting. Try again in a moment.";

/** The server turned the message away before reading it, so no other answer to it is coming. */
export function isUnreadRefusal(code: ServerErrorCode | undefined): boolean {
  return code === 'rate_limited' || code === 'invalid_message' || code === 'view_only';
}

export interface ServerErrorDetail {
  questId?: string;
  sendLimited?: boolean;
}
type ServerErrorListener = (message: string, code?: ServerErrorCode, detail?: ServerErrorDetail) => void;
type LoadoutAppliedListener = (message: ServerLoadoutAppliedMessage) => void;
type CombatListener = (message: ServerCombatMessage, receivedAt: number) => void;
type ForecastListener = (message: ServerForecastMessage) => void;
type BestiaryListener = (message: ServerBestiaryMessage) => void;
type CodexListener = (message: ServerCodexMessage) => void;
type LorePageListener = (message: ServerLorePageMessage) => void;
type CutsceneListener = (message: ServerCutsceneMessage) => void;
type CutsceneWatchedListener = (showing: CutsceneShowing) => void;
type GuildBankListener = (message: ServerGuildBankMessage) => void;
type MarketPageListener = (message: ServerMarketPageMessage) => void;
type MarketResultListener = (message: ServerMarketResultMessage) => void;
type DiceResultListener = (message: ServerDiceResultMessage) => void;
type GuildWarListener = (message: ServerGuildWarMessage) => void;
type GuildWarHistoryListener = (message: ServerGuildWarHistoryMessage) => void;
type GuildAchievementsListener = (message: ServerGuildAchievementsMessage) => void;
type GuildProgressListener = (message: ServerGuildProgressMessage) => void;
type GuildLogListener = (message: ServerGuildLogMessage) => void;
type RecapListener = (recap: AwayLedger | null) => void;

interface CachedForecast {
  message: ServerForecastMessage;
  at: number;
}

function setBounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > FORECAST_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

/** Stable cache key for a forecast target (property order independent). */
export function forecastTargetKey(target: ForecastTarget): string {
  switch (target.kind) {
    case 'room': return JSON.stringify({ kind: 'room', tileId: target.tileId });
    case 'dungeon': return JSON.stringify({ kind: 'dungeon', dungeonId: target.dungeonId });
    case 'battle': return JSON.stringify({ kind: 'battle', battleId: target.battleId });
  }
}

export class GameClient {
  private ws: WebSocket | null = null;
  private url: string;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private connected = false;

  private stateListeners = new Set<StateListener>();
  private itemNamer: ItemNamer | null = null;
  private connectionListeners = new Set<ConnectionListener>();
  private chatListeners = new Set<ChatListener>();
  private syncChatListeners = new Set<SyncChatListener>();
  private chatRemovedListeners = new Set<ChatRemovedListener>();
  private chatReactionListeners = new Set<ChatReactionListener>();
  private syncReactionsListeners = new Set<SyncReactionsListener>();
  private messageRequestsListeners = new Set<MessageRequestsListener>();
  private playerLocationsListeners = new Set<PlayerLocationsListener>();
  private guildListListeners = new Set<GuildListListener>();
  private guildLeaderboardListeners = new Set<GuildLeaderboardListener>();
  private dungeonRecordsListeners = new Set<DungeonRecordsListener>();
  private innBoardListeners = new Set<InnBoardListener>();
  private worldsListeners = new Set<WorldsListener>();
  private awayListeners = new Set<AwayListener>();
  private askedToTravel = false;
  private travelUrl: string | undefined;
  private homeListeners = new Set<HomeListener>();
  private guildHallFloorListeners = new Set<GuildHallFloorListener>();
  private seasonListeners = new Set<SeasonListener>();
  private arenasListeners = new Set<ArenasListener>();
  private arenaMatchListeners = new Set<ArenaMatchListener>();
  private themeSubmissionsListeners = new Set<ThemeSubmissionsListener>();
  private friendInvitesListeners = new Set<FriendInvitesListener>();
  private chatSeenListeners = new Set<ChatSeenListener>();
  private worldUpdateListeners = new Set<WorldUpdateListener>();
  private equipBlockedListeners = new Set<EquipBlockedListener>();
  private moveBlockedListeners = new Set<MoveBlockedListener>();
  private routeConfirmListeners = new Set<RouteConfirmListener>();
  private lockInfoListeners = new Set<LockInfoListener>();
  private suspensionListeners = new Set<SuspensionListener>();
  private viewEndedListeners = new Set<(reason: string) => void>();
  private resumeListeners = new Set<ResumeListener>();
  private playerProfileListeners = new Set<PlayerProfileListener>();
  private notificationListeners = new Set<NotificationListener>();
  private reportResultListener: ((message: string) => void) | null = null;
  private serverErrorListeners = new Set<ServerErrorListener>();
  private loadoutAppliedListeners = new Set<LoadoutAppliedListener>();
  private combatListeners = new Set<CombatListener>();
  private forecastListeners = new Set<ForecastListener>();
  private bestiaryListeners = new Set<BestiaryListener>();
  private codexListeners = new Set<CodexListener>();
  private lorePageListeners = new Set<LorePageListener>();
  private cutsceneListeners = new Set<CutsceneListener>();
  private cutsceneWatchedListeners = new Set<CutsceneWatchedListener>();
  private cutsceneAcks = new CutsceneAcks();
  private guildBankListeners = new Set<GuildBankListener>();
  private marketPageListeners = new Set<MarketPageListener>();
  private marketResultListeners = new Set<MarketResultListener>();
  private diceResultListeners = new Set<DiceResultListener>();
  private guildWarListeners = new Set<GuildWarListener>();
  private guildWarHistoryListeners = new Set<GuildWarHistoryListener>();
  private guildAchievementsListeners = new Set<GuildAchievementsListener>();
  private guildProgressListeners = new Set<GuildProgressListener>();
  private guildLogListeners = new Set<GuildLogListener>();
  private recapListeners = new Set<RecapListener>();
  private combatViewRequested = false;
  private combatViewSent: boolean | null = null;

  /** Keyed by `forecastTargetKey(target)|partyKey`. */
  private forecastCache = new Map<string, CachedForecast>();
  /** Latest message per target regardless of party key, for late mounts. */
  private latestForecast = new Map<string, ServerForecastMessage>();
  /** `inFlight`: requests sent for this target and not yet answered. */
  private forecastPending = new Map<string, { target: ForecastRequestTarget; sentAt: number; inFlight: number }>();
  /** The server keeps one explicit forecast per player: a request for another target drops this one. */
  private lastForecastSent: string | null = null;
  /** `targetKey|forecastKey` pairs already re-requested after a stale reply. */
  private staleRetried = new Set<string>();
  private bestiaryRequestedAt: number | null = null;
  private codexRequestedAt: number | null = null;
  private notifiedRecapId: string | null = null;
  private ackedRecapIds = new Set<string>();

  /** Pending connect resolve — set during connect() call. */
  private connectResolve?: (result: { success: boolean; error?: string }) => void;

  /** True on connect, false after first state message — used to snap vs tween. */
  isInitialState = true;

  /** Most recent state from the server (null until first message). */
  lastState: ServerStateMessage | null = null;

  /** When `lastState` arrived (`Date.now()`); 0 before the first. */
  lastStateAt = 0;

  /** Most recent `combat` message (null until one arrives). */
  lastCombat: ServerCombatMessage | null = null;

  /** Most recent bestiary (null until one arrives). */
  lastBestiary: ServerBestiaryMessage | null = null;

  /** Most recent Codex (null until one arrives, and again after a world update). */
  lastCodex: ServerCodexMessage | null = null;

  /** Unacknowledged "while you were away" recap from the latest state (null when none). */
  lastRecap: AwayLedger | null = null;

  /** Definitions for the recap's notable items. */
  lastRecapItemDefinitions: Record<string, ItemDefinition> = {};

  /** Journal + live combat lines, kept whether or not the combat screen is showing. */
  readonly combatLog = new CombatLogBuffer();

  /** Server version from first state message — reload if it changes. */
  private knownServerVersion: string | null = null;

  /** This page only watches another player's game, and the server refuses anything it asks for. */
  readonly viewing: boolean;

  /** `viewId` watches another player's game instead of connecting to this account's own. */
  constructor(viewId?: string) {
    this.viewing = viewId !== undefined;
    const host = window.location.hostname || 'localhost';
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Dev: Vite on :3000, server on :3001 — WS connects to :3001
    // Prod: single server serves both client and WS on the same origin
    const port = window.location.port === '3000' ? '3001' : window.location.port;
    const query = `${PARTIAL_STATE_PARAM}=1${viewId ? `&${WATCH_PARAM}=${encodeURIComponent(viewId)}` : ''}`;
    this.url = port
      ? `${protocol}//${host}:${port}/?${query}`
      : `${protocol}//${host}/?${query}`;

    // Snap party position when returning from a background browser tab
    document.addEventListener('visibilitychange', () => {
      this.sendPresence();
      this.syncCombatView();
      if (document.visibilityState === 'visible') {
        this.isInitialState = true;
        for (const listener of this.resumeListeners) {
          listener();
        }
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.sendRaw({ type: 'request_state' });
        } else if (this.connected && !this.destroyed && this.ws?.readyState !== WebSocket.CONNECTING) {
          this.clearReconnectTimer();
          this.doConnect();
        }
      }
    });
  }

  /**
   * Connect to the WebSocket server. Auth is handled via session cookie —
   * the browser sends the cookie automatically on upgrade.
   * Resolves when the first state message is received (proving auth worked).
   */
  connect(): Promise<{ success: boolean; error?: string }> {
    this.connected = false;

    return new Promise((resolve) => {
      this.connectResolve = resolve;
      this.doConnect();
    });
  }

  /**
   * Subscribe to state updates. Returns an unsubscribe function. `replay` also delivers
   * the cached last state immediately — state pushes are rare mid-fight, so late mounts need it.
   */
  subscribe(listener: StateListener, opts?: { replay?: boolean }): () => void {
    this.stateListeners.add(listener);
    if (opts?.replay && this.lastState) listener(this.lastState);
    return () => { this.stateListeners.delete(listener); };
  }

  /** Subscribe to live combat messages. Returns an unsubscribe function. */
  onCombat(listener: CombatListener): () => void {
    this.combatListeners.add(listener);
    return () => { this.combatListeners.delete(listener); };
  }

  /** Subscribe to connection status changes. Returns an unsubscribe function. */
  onConnection(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => { this.connectionListeners.delete(listener); };
  }

  /** Subscribe to the end of a view of another player. It never reconnects. */
  onViewEnded(listener: (reason: string) => void): () => void {
    this.viewEndedListeners.add(listener);
    return () => { this.viewEndedListeners.delete(listener); };
  }

  /** The character went to another world, or back to its own, so this page's game is over. */
  onAway(listener: AwayListener): () => void {
    this.awayListeners.add(listener);
    return () => { this.awayListeners.delete(listener); };
  }

  /** Subscribe to account suspension events (WS close code 4001). */
  onSuspension(listener: SuspensionListener): () => void {
    this.suspensionListeners.add(listener);
    return () => { this.suspensionListeners.delete(listener); };
  }

  /** Subscribe to tab resume (visibilitychange → visible). Returns an unsubscribe function. */
  onResume(listener: ResumeListener): () => void {
    this.resumeListeners.add(listener);
    return () => { this.resumeListeners.delete(listener); };
  }

  private doConnect(): void {
    if (this.destroyed) return;

    this.retireSocket();
    this.ws = new WebSocket(asksNotToBeTracked() ? `${this.url}&${NO_TRACKING_PARAM}=1` : this.url);

    this.ws.onopen = () => {
      console.log('[GameClient] connected');
      this.connected = true;
      this.isInitialState = true;
      this.syncCombatView(true);
      this.sendPresence();
      this.resendPending();
      for (const listener of this.connectionListeners) {
        listener(true);
      }
    };

    this.ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data as string);
      } catch {
        console.error('[GameClient] failed to parse message');
        return;
      }

      if (msg.type === 'state') {
        if (msg.serverVersion) {
          if (this.knownServerVersion === null) {
            this.knownServerVersion = msg.serverVersion;
          } else if (msg.serverVersion !== this.knownServerVersion) {
            console.log('[GameClient] Server version changed, reloading...');
            location.reload();
            return;
          }
        }
        restoreElidedState(msg, this.lastState);
        this.nameItems(msg as ServerStateMessage);
        this.lastState = msg;
        this.lastStateAt = Date.now();
        this.combatLog.ingestJournal(msg.combatLog ?? []);
        this.updateRecap(msg as ServerStateMessage);
        this.resendCutsceneAck(msg as ServerStateMessage);

        // Resolve pending connect on first state message
        if (this.connectResolve) {
          this.connectResolve({ success: true });
          this.connectResolve = undefined;
        }

        for (const listener of this.stateListeners) {
          try {
            listener(msg);
          } catch (err) {
            console.error('[GameClient] error in state listener:', err);
          }
        }
        this.isInitialState = false;
      } else if (msg.type === 'combat') {
        this.handleCombat(msg as ServerCombatMessage);
      } else if (msg.type === 'forecast') {
        this.handleForecast(msg as ServerForecastMessage);
      } else if (msg.type === 'bestiary') {
        this.handleBestiary(msg as ServerBestiaryMessage);
      } else if (msg.type === 'codex') {
        this.handleCodex(msg as ServerCodexMessage);
      } else if (msg.type === 'lore_page') {
        this.announce('lore page', this.lorePageListeners, listener => listener(msg));
      } else if (msg.type === 'cutscene') {
        this.announce('cutscene', this.cutsceneListeners, listener => listener(msg));
      } else if (msg.type === 'cutscene_watched') {
        const showing: CutsceneShowing = { id: msg.cutsceneId, at: msg.at };
        this.cutsceneAcks.confirm(showing);
        this.announce('cutscene watched', this.cutsceneWatchedListeners, listener => listener(showing));
      } else if (msg.type === 'chat_message') {
        for (const listener of this.chatListeners) {
          try {
            listener(msg.message);
          } catch (err) {
            console.error('[GameClient] error in chat listener:', err);
          }
        }
      } else if (msg.type === 'sync_chat') {
        for (const listener of this.syncChatListeners) {
          try {
            listener(msg.messages, msg.full);
          } catch (err) {
            console.error('[GameClient] error in sync_chat listener:', err);
          }
        }
        if (msg.removed) this.announceRemovedLines(msg.removed);
        if (msg.reactions) this.announce('sync reactions', this.syncReactionsListeners, listener => listener(msg.reactions));
      } else if (msg.type === 'chat_reaction') {
        this.announce('chat reaction', this.chatReactionListeners, listener => listener(msg.change));
      } else if (msg.type === 'message_requests') {
        this.announce('message requests', this.messageRequestsListeners, listener => listener(msg.requests, msg.full));
      } else if (msg.type === 'player_locations') {
        const places = new Map((msg as ServerPlayerLocationsMessage).places.map(({ username, ...place }) => [username, place]));
        this.announce('player locations', this.playerLocationsListeners, listener => listener(places));
      } else if (msg.type === 'chat_removed') {
        this.announceRemovedLines(msg.lines);
      } else if (msg.type === 'chat_seen' && typeof msg.seenAt === 'number') {
        for (const listener of this.chatSeenListeners) {
          try {
            listener(msg.seenAt);
          } catch (err) {
            console.error('[GameClient] error in chat_seen listener:', err);
          }
        }
      } else if (msg.type === 'world_update') {
        this.lastCodex = null;
        for (const listener of this.worldUpdateListeners) {
          try {
            listener();
          } catch (err) {
            console.error('[GameClient] error in world_update listener:', err);
          }
        }
      } else if (msg.type === 'equip_blocked') {
        for (const listener of this.equipBlockedListeners) {
          try {
            listener(msg);
          } catch (err) {
            console.error('[GameClient] error in equip_blocked listener:', err);
          }
        }
      } else if (msg.type === 'move_blocked') {
        for (const listener of this.moveBlockedListeners) {
          try {
            listener(msg);
          } catch (err) {
            console.error('[GameClient] error in move_blocked listener:', err);
          }
        }
      } else if (msg.type === 'route_confirm') {
        for (const listener of this.routeConfirmListeners) {
          try {
            listener(msg as ServerRouteConfirmMessage);
          } catch (err) {
            console.error('[GameClient] error in route_confirm listener:', err);
          }
        }
      } else if (msg.type === 'lock_info') {
        for (const listener of this.lockInfoListeners) {
          try {
            listener(msg as ServerLockInfoMessage);
          } catch (err) {
            console.error('[GameClient] error in lock_info listener:', err);
          }
        }
      } else if (msg.type === 'player_profile') {
        for (const listener of this.playerProfileListeners) {
          try {
            listener(msg);
          } catch (err) {
            console.error('[GameClient] error in player_profile listener:', err);
          }
        }
      } else if (msg.type === 'notification') {
        for (const listener of this.notificationListeners) {
          try {
            listener(msg.notification);
          } catch (err) {
            console.error('[GameClient] error in notification listener:', err);
          }
        }
      } else if (msg.type === 'guild_log') {
        for (const listener of this.guildLogListeners) {
          try {
            listener(msg as ServerGuildLogMessage);
          } catch (err) {
            console.error('[GameClient] error in guild log listener:', err);
          }
        }
      } else if (msg.type === 'guild_bank') {
        if (this.itemNamer) msg.itemDefinitions = this.itemNamer(msg.itemDefinitions, this.lastState?.unlocked ?? []);
        for (const listener of this.guildBankListeners) {
          try {
            listener(msg as ServerGuildBankMessage);
          } catch (err) {
            console.error('[GameClient] error in guild bank listener:', err);
          }
        }
      } else if (msg.type === 'market_page') {
        if (this.itemNamer) msg.itemDefinitions = this.itemNamer(msg.itemDefinitions, this.lastState?.unlocked ?? []);
        for (const listener of this.marketPageListeners) {
          try {
            listener(msg as ServerMarketPageMessage);
          } catch (err) {
            console.error('[GameClient] error in Market page listener:', err);
          }
        }
      } else if (msg.type === 'market_result') {
        for (const listener of this.marketResultListeners) {
          try {
            listener(msg as ServerMarketResultMessage);
          } catch (err) {
            console.error('[GameClient] error in Market result listener:', err);
          }
        }
      } else if (msg.type === 'dice_result') {
        for (const listener of this.diceResultListeners) {
          try {
            listener(msg as ServerDiceResultMessage);
          } catch (err) {
            console.error('[GameClient] error in dice result listener:', err);
          }
        }
      } else if (msg.type === 'guild_achievements') {
        for (const listener of this.guildAchievementsListeners) {
          try {
            listener(msg as ServerGuildAchievementsMessage);
          } catch (err) {
            console.error('[GameClient] error in guild achievements listener:', err);
          }
        }
      } else if (msg.type === 'guild_progress') {
        for (const listener of this.guildProgressListeners) {
          try {
            listener(msg as ServerGuildProgressMessage);
          } catch (err) {
            console.error('[GameClient] error in guild progress listener:', err);
          }
        }
      } else if (msg.type === 'guild_war') {
        for (const listener of this.guildWarListeners) {
          try {
            listener(msg as ServerGuildWarMessage);
          } catch (err) {
            console.error('[GameClient] error in guild war listener:', err);
          }
        }
      } else if (msg.type === 'guild_war_history') {
        for (const listener of this.guildWarHistoryListeners) {
          try {
            listener(msg as ServerGuildWarHistoryMessage);
          } catch (err) {
            console.error('[GameClient] error in guild war history listener:', err);
          }
        }
      } else if (msg.type === 'guild_list') {
        for (const listener of this.guildListListeners) {
          try {
            listener(msg as ServerGuildListMessage);
          } catch (err) {
            console.error('[GameClient] error in guild list listener:', err);
          }
        }
      } else if (msg.type === 'guild_leaderboard') {
        for (const listener of this.guildLeaderboardListeners) {
          try {
            listener(msg as ServerGuildLeaderboardMessage);
          } catch (err) {
            console.error('[GameClient] error in guild leaderboard listener:', err);
          }
        }
      } else if (msg.type === 'dungeon_records') {
        for (const listener of this.dungeonRecordsListeners) listener(msg);
      } else if (msg.type === 'inn_board') {
        for (const listener of this.innBoardListeners) listener(msg);
      } else if (msg.type === 'worlds') {
        for (const listener of this.worldsListeners) listener(msg);
      } else if (msg.type === 'world_travel') {
        this.travelUrl = msg.url;
      } else if (msg.type === 'homes' || msg.type === 'home_view' || msg.type === 'home_invited') {
        for (const listener of this.homeListeners) listener(msg);
      } else if (msg.type === 'guild_hall_floor') {
        for (const listener of this.guildHallFloorListeners) listener(msg);
      } else if (msg.type === 'season') {
        for (const listener of this.seasonListeners) listener(msg);
      } else if (msg.type === 'arenas') {
        for (const listener of this.arenasListeners) listener(msg);
      } else if (msg.type === 'arena_match') {
        for (const listener of this.arenaMatchListeners) listener(msg);
      } else if (msg.type === 'friend_invites') {
        for (const listener of this.friendInvitesListeners) listener(msg);
      } else if (msg.type === 'loadout_applied') {
        for (const listener of this.loadoutAppliedListeners) listener(msg);
      } else if (msg.type === 'theme_submissions') {
        for (const listener of this.themeSubmissionsListeners) listener(msg);
      } else if (msg.type === 'report_result') {
        this.reportResultListener?.(msg.message);
      } else if (msg.type === 'error') {
        console.warn('[GameClient] server error:', msg.message);
        if (msg.code === 'world_refused') this.askedToTravel = false;
        for (const listener of this.serverErrorListeners) {
          try {
            listener(msg.message, msg.code, { questId: msg.questId, sendLimited: msg.sendLimited === true });
          } catch (err) {
            console.error('[GameClient] error in server-error listener:', err);
          }
        }
      }
    };

    this.ws.onclose = (event) => {
      console.log('[GameClient] disconnected', event.code);

      // Account suspended — don't reconnect, notify listeners
      if (event.code === CLOSE_SUSPENDED) {
        this.destroyed = true;
        for (const listener of this.suspensionListeners) {
          listener();
        }
        return;
      }

      if (event.code === WS_CLOSE_VIEW_ENDED) {
        this.destroyed = true;
        this.announce('view ended', this.viewEndedListeners, listener => listener(event.reason));
        return;
      }

      if (event.code === WS_CLOSE_AWAY) {
        this.destroyed = true;
        this.connectResolve?.({ success: false, error: 'You are in another world' });
        this.connectResolve = undefined;
        this.announce('away', this.awayListeners, listener => listener({ url: this.travelUrl, asked: this.askedToTravel }));
        return;
      }

      if (event.code === CLOSE_SIGNED_OUT) {
        this.destroyed = true;
        location.reload();
        return;
      }

      for (const listener of this.connectionListeners) {
        listener(false);
      }

      // If connect() is still waiting, resolve with connection failure
      if (this.connectResolve) {
        this.connectResolve({ success: false, error: 'Could not connect to server' });
        this.connectResolve = undefined;
      }

      this.scheduleReconnect(event.code === CLOSE_TOO_MANY_MESSAGES ? RECONNECT_DELAY_AFTER_TOO_MANY : RECONNECT_DELAY);
    };

    this.ws.onerror = () => {
      // onclose will fire after this, so reconnect is handled there
    };
  }

  private handleCombat(msg: ServerCombatMessage): void {
    const receivedAt = performance.now();
    this.lastCombat = msg;
    const events = msg.events ?? [];
    const log = msg.log ?? [];
    if (msg.snapshot?.full && events.length === 0) {
      this.combatLog.replaceLive(msg.battleId, log, msg.logKinds);
    } else {
      let releaseAt = msg.snapshot?.elapsedMs;
      for (const ev of events) if (releaseAt === undefined || ev.t > releaseAt) releaseAt = ev.t;
      this.combatLog.pushLive(msg.battleId, log, releaseAt, msg.logKinds);
    }
    for (const listener of this.combatListeners) {
      try {
        listener(msg, receivedAt);
      } catch (err) {
        console.error('[GameClient] error in combat listener:', err);
      }
    }
  }

  private handleForecast(msg: ServerForecastMessage): void {
    if (!msg.target) return;
    const targetKey = forecastTargetKey(msg.target);
    if (msg.status !== 'pending') {
      const pending = this.forecastPending.get(targetKey);
      if (msg.status === 'unavailable' && pending && pending.inFlight > 1) {
        pending.inFlight--;
        return;
      }
      this.forecastPending.delete(targetKey);
      const superseded = msg.status === 'unavailable' && targetKey !== this.lastForecastSent;
      if (!superseded) {
        const partyKey = msg.result?.partyKey ?? this.currentForecastKey();
        setBounded(this.forecastCache, `${targetKey}|${partyKey}`, { message: msg, at: Date.now() });
      }
      if (msg.status === 'ok' && msg.result) setBounded(this.latestForecast, targetKey, msg);
    }
    for (const listener of this.forecastListeners) {
      try {
        listener(msg);
      } catch (err) {
        console.error('[GameClient] error in forecast listener:', err);
      }
    }
    this.retryIfStale(msg, targetKey);
  }

  private retryIfStale(msg: ServerForecastMessage, targetKey: string): void {
    const forecastKey = this.currentForecastKey();
    if (!msg.result || !forecastKey || msg.result.partyKey === forecastKey || msg.target.kind === 'battle') return;
    const retryKey = `${targetKey}|${forecastKey}`;
    if (this.staleRetried.has(retryKey)) return;
    this.staleRetried.add(retryKey);
    this.requestForecast(msg.target);
  }

  private handleBestiary(msg: ServerBestiaryMessage): void {
    this.lastBestiary = msg;
    this.bestiaryRequestedAt = null;
    for (const listener of this.bestiaryListeners) {
      try {
        listener(msg);
      } catch (err) {
        console.error('[GameClient] error in bestiary listener:', err);
      }
    }
  }

  private handleCodex(msg: ServerCodexMessage): void {
    this.lastCodex = msg;
    this.codexRequestedAt = null;
    for (const listener of this.codexListeners) {
      try {
        listener(msg);
      } catch (err) {
        console.error('[GameClient] error in codex listener:', err);
      }
    }
  }

  /** Words item names for this player, in what has come in already and in all that follows. */
  setItemNamer(namer: ItemNamer): void {
    this.itemNamer = namer;
    if (this.lastState) this.nameItems(this.lastState);
    this.lastRecapItemDefinitions = namer(this.lastRecapItemDefinitions, this.lastState?.unlocked ?? []);
  }

  private nameItems(state: ServerStateMessage): void {
    if (!this.itemNamer) return;
    const found = state.unlocked ?? [];
    if (state.itemDefinitions) state.itemDefinitions = this.itemNamer(state.itemDefinitions, found);
    if (state.awayRecapItemDefinitions) state.awayRecapItemDefinitions = this.itemNamer(state.awayRecapItemDefinitions, found);
  }

  private updateRecap(state: ServerStateMessage): void {
    // Still in the state: the ack never got there.
    if (state.awayRecap && this.ackedRecapIds.has(state.awayRecap.id)) this.sendRaw({ type: 'ack_recap', id: state.awayRecap.id });
    const recap = state.awayRecap && !this.ackedRecapIds.has(state.awayRecap.id) ? state.awayRecap : null;
    this.lastRecap = recap;
    this.lastRecapItemDefinitions = recap ? (state.awayRecapItemDefinitions ?? {}) : {};
    const id = recap?.id ?? null;
    if (id === this.notifiedRecapId) return;
    this.notifiedRecapId = id;
    for (const listener of this.recapListeners) {
      try {
        listener(recap);
      } catch (err) {
        console.error('[GameClient] error in recap listener:', err);
      }
    }
  }

  private currentForecastKey(): string {
    return this.lastState?.social?.party?.forecastKey ?? '';
  }

  private resendPending(): void {
    const now = Date.now();
    for (const showing of this.cutsceneAcks.toResend()) this.sendCutsceneAck(showing);
    for (const [targetKey, pending] of this.forecastPending) {
      pending.sentAt = now;
      pending.inFlight = 1;
      this.lastForecastSent = targetKey;
      this.sendRaw({ type: 'request_forecast', target: pending.target });
    }
    if (this.bestiaryRequestedAt !== null) {
      this.bestiaryRequestedAt = now;
      this.sendRaw({ type: 'request_bestiary' });
    }
    if (this.codexRequestedAt !== null) {
      this.codexRequestedAt = now;
      this.sendRaw({ type: 'request_codex' });
    }
  }

  /** A replaced socket that kept its handlers would go on feeding every message in a second time. */
  private retireSocket(): void {
    const old = this.ws;
    if (!old) return;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    if (old.readyState === WebSocket.CONNECTING || old.readyState === WebSocket.OPEN) old.close();
    this.ws = null;
  }

  private clearReconnectTimer(): void {
    if (!this.reconnectTimer) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
  }

  private scheduleReconnect(delay: number): void {
    if (this.destroyed) return;
    // Only auto-reconnect if we've connected at least once
    if (!this.connected) return;

    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      console.log('[GameClient] reconnecting...');
      this.doConnect();
    }, delay);
  }

  /** False when the socket isn't open and the message was dropped. */
  private sendRaw(msg: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /**
   * Send the party to a room by id. Give `coords` only for a room on the party's map: an older server then
   * still walks there, and it ignores a move with an id alone, so it can never misroute one.
   */
  sendMoveTo(tileId: string, coords?: { col: number; row: number }, accept?: readonly RouteWarningKind[]): boolean {
    return this.sendRaw({ type: 'move', tileId, ...coords, ...(accept?.length ? { accept: [...accept] } : {}) });
  }

  /** A route the server wants the player to agree to first. Returns an unsubscribe function. */
  onRouteConfirm(listener: RouteConfirmListener): () => void {
    this.routeConfirmListeners.add(listener);
    return () => { this.routeConfirmListeners.delete(listener); };
  }

  /** Ask what locks a room or a door of the party's room; the answer comes back as `lock_info`. */
  sendInspectLock(target: LockTarget): boolean {
    return this.sendRaw({ type: 'inspect_lock', target });
  }

  onLockInfo(listener: LockInfoListener): () => void {
    this.lockInfoListeners.add(listener);
    return () => { this.lockInfoListeners.delete(listener); };
  }

  sendStopTravel(): boolean {
    return this.sendRaw({ type: 'stop_travel' });
  }

  sendRun(): void {
    this.sendRaw({ type: 'run' });
  }

  sendSetAutoRun(enabled: boolean): boolean {
    return this.sendRaw({ type: 'set_auto_run', enabled });
  }

  /**
   * Whether the active screen shows the live combat view. The server only streams combat messages
   * while this is true and the page is visible; every new socket is told the current value.
   */
  sendCombatView(visible: boolean): void {
    this.combatViewRequested = visible;
    this.syncCombatView();
  }

  private syncCombatView(force = false): void {
    const visible = this.combatViewRequested && document.visibilityState !== 'hidden';
    if (!force && this.combatViewSent === visible) return;
    this.combatViewSent = visible;
    this.sendRaw({ type: 'combat_view', visible });
  }

  private sendPresence(): void {
    this.sendRaw({ type: 'presence', visible: document.visibilityState !== 'hidden' });
  }

  // --- Forecasts ---

  /** Subscribe to forecast replies and server-pushed live battle forecasts. Returns an unsubscribe function. */
  onForecast(listener: ForecastListener): () => void {
    this.forecastListeners.add(listener);
    return () => { this.forecastListeners.delete(listener); };
  }

  /**
   * The cached reply for `target` when fresh for the party's current forecast inputs; otherwise
   * asks the server (once while it is the latest outstanding request) and returns null.
   */
  requestForecast(target: ForecastRequestTarget): ServerForecastMessage | null {
    const targetKey = forecastTargetKey(target);
    const cached = this.forecastCache.get(`${targetKey}|${this.currentForecastKey()}`);
    const now = Date.now();
    if (cached) {
      const ttl = cached.message.status === 'unavailable' ? FORECAST_UNAVAILABLE_TTL_MS : FORECAST_TTL_MS;
      if (now - cached.at <= ttl) return cached.message;
    }
    const pending = this.forecastPending.get(targetKey);
    if (pending && now - pending.sentAt < FORECAST_RETRY_MS && this.lastForecastSent === targetKey) return null;
    this.forecastPending.set(targetKey, { target, sentAt: now, inFlight: (pending?.inFlight ?? 0) + 1 });
    this.lastForecastSent = targetKey;
    this.sendRaw({ type: 'request_forecast', target });
    return null;
  }

  /** Latest successful reply for `target` whatever the party key or age (null when none). */
  peekForecast(target: ForecastTarget): ServerForecastMessage | null {
    return this.latestForecast.get(forecastTargetKey(target)) ?? null;
  }

  // --- Bestiary ---

  onBestiary(listener: BestiaryListener): () => void {
    this.bestiaryListeners.add(listener);
    return () => { this.bestiaryListeners.delete(listener); };
  }

  /** Returns the cached bestiary when it matches the state's mastery version; otherwise requests it. */
  requestBestiary(): ServerBestiaryMessage | null {
    const version = this.lastState?.character?.mastery?.version;
    if (this.lastBestiary && (version === undefined || this.lastBestiary.version === version)) return this.lastBestiary;
    const now = Date.now();
    if (this.bestiaryRequestedAt !== null && now - this.bestiaryRequestedAt < BESTIARY_RETRY_MS) return null;
    this.bestiaryRequestedAt = now;
    this.sendRaw({ type: 'request_bestiary' });
    return null;
  }

  // --- Codex ---

  onCodex(listener: CodexListener): () => void {
    this.codexListeners.add(listener);
    return () => { this.codexListeners.delete(listener); };
  }

  /** The cached Codex, which may be behind the state's marker; asks for a fresh one, at most once per CODEX_RETRY_MS, when it is. */
  requestCodex(): ServerCodexMessage | null {
    const marker = this.lastState?.character?.codexVersion;
    if (marker === undefined || this.lastCodex?.version === marker) return this.lastCodex;
    const now = Date.now();
    if (this.codexRequestedAt === null || now - this.codexRequestedAt >= CODEX_RETRY_MS) {
      this.codexRequestedAt = now;
      this.sendRaw({ type: 'request_codex' });
    }
    return this.lastCodex;
  }

  // --- Combat preferences ---

  sendSetCombatPrefs(autoRetreatBelowPct: AutoRetreatPct): void {
    this.sendRaw({ type: 'set_combat_prefs', autoRetreatBelowPct });
  }

  // --- Away recap ---

  /** Called with the current recap right away (when there is one) and whenever it changes or clears. */
  onRecap(listener: RecapListener): () => void {
    this.recapListeners.add(listener);
    if (this.lastRecap) listener(this.lastRecap);
    return () => { this.recapListeners.delete(listener); };
  }

  sendAckRecap(id: string): void {
    this.ackedRecapIds.add(id);
    if (this.lastRecap?.id === id) {
      this.lastRecap = null;
      this.lastRecapItemDefinitions = {};
      this.notifiedRecapId = null;
    }
    this.sendRaw({ type: 'ack_recap', id });
  }

  // --- Dungeons ---

  sendEnterDungeon(col: number, row: number, dungeonId: string): boolean {
    return this.sendRaw({ type: 'enter_dungeon', col, row, dungeonId });
  }

  sendLeaveDungeon(): void {
    this.sendRaw({ type: 'leave_dungeon' });
  }

  sendAckDungeonResult(id: string): void {
    this.sendRaw({ type: 'ack_dungeon_result', id });
  }

  /** Travel through the current room's transition to the target room (by GUID). */
  sendEnterTransition(tileId: string): boolean {
    return this.sendRaw({ type: 'enter_transition', tileId });
  }

  sendEquipSkill(skillId: string, slotIndex: number): void {
    this.sendRaw({ type: 'equip_skill', skillId, slotIndex });
  }

  sendUnequipSkill(slotIndex: number): void {
    this.sendRaw({ type: 'unequip_skill', slotIndex });
  }

  sendSetActionOrder(actionOrder: string[]): void {
    this.sendRaw({ type: 'set_action_order', actionOrder });
  }

  sendSetClass(className: string): boolean {
    return this.sendRaw({ type: 'set_class', className });
  }

  sendEquipItem(itemId: string): void {
    this.sendRaw({ type: 'equip_item', itemId });
  }

  sendUnequipItem(slot: string): void {
    this.sendRaw({ type: 'unequip_item', slot });
  }

  sendDestroyItems(itemId: string, count: number): void {
    this.sendRaw({ type: 'destroy_items', itemId, count });
  }

  sendEquipItemForceDestroy(itemId: string): void {
    this.sendRaw({ type: 'equip_item_force_destroy', itemId });
  }

  /** Subscribe to equip_blocked messages. Returns an unsubscribe function. */
  onEquipBlocked(listener: EquipBlockedListener): () => void {
    this.equipBlockedListeners.add(listener);
    return () => { this.equipBlockedListeners.delete(listener); };
  }

  /** Subscribe to move_blocked messages. Returns an unsubscribe function. */
  onMoveBlocked(listener: MoveBlockedListener): () => void {
    this.moveBlockedListeners.add(listener);
    return () => { this.moveBlockedListeners.delete(listener); };
  }

  resetXpRate(): void {
    this.sendRaw({ type: 'reset_xp_rate' });
  }

  // --- Shop ---

  /** `seenPrice` is the price the player was shown: a purchase that would now cost more is refused. */
  sendShopBuy(itemId: string, seenPrice: number): boolean {
    return this.sendRaw({ type: 'shop_buy', itemId, seenPrice });
  }

  /** Like `sendShopBuy`, for a dye or companion. */
  sendBuyCosmetic(cosmeticId: string, seenPrice: number): boolean {
    return this.sendRaw({ type: 'buy_cosmetic', cosmeticId, seenPrice });
  }

  sendPlayDice(stake: number, bet: DiceBet, seenPays: number): boolean {
    return this.sendRaw({ type: 'play_dice', stake, bet, seenPays });
  }

  onDiceResult(listener: DiceResultListener): () => void {
    this.diceResultListeners.add(listener);
    return () => { this.diceResultListeners.delete(listener); };
  }

  sendSetCosmetics(change: Omit<ClientSetCosmeticsMessage, 'type'>): boolean {
    return this.sendRaw({ type: 'set_cosmetics', ...change });
  }

  /** Null goes back to the class's own. */
  sendSetVictoryPose(emoteId: string | null): boolean {
    return this.sendRaw({ type: 'set_victory_pose', emoteId });
  }

  /** `seenPercent` is the rate the player was shown: a sale that would now pay less is refused. */
  sendShopSell(itemId: string, quantity: number, seenPercent: number): boolean {
    return this.sendRaw({ type: 'shop_sell', itemId, quantity, seenPercent });
  }

  sendShopSellMany(lines: SellLine[], seenPercent: number): boolean {
    return this.sendRaw({ type: 'shop_sell_many', lines, seenPercent });
  }

  sendSalvageItems(itemId: string, quantity: number): boolean {
    return this.sendRaw({ type: 'salvage_items', itemId, quantity });
  }

  sendLearnRecipe(itemId: string): boolean {
    return this.sendRaw({ type: 'learn_recipe', itemId });
  }

  sendBindTown(): boolean {
    return this.sendRaw({ type: 'bind_town' });
  }

  sendUsePortal(itemId: string): boolean {
    return this.sendRaw({ type: 'use_portal', itemId });
  }

  sendUseWaypoint(roomId: string): boolean {
    return this.sendRaw({ type: 'use_waypoint', roomId });
  }

  sendRecall(): boolean {
    return this.sendRaw({ type: 'recall' });
  }

  sendHarvest(): boolean {
    return this.sendRaw({ type: 'harvest' });
  }

  /** Fight the timed boss in this room again after losing to it. Owners and leaders only. */
  sendChallengeBoss(): boolean {
    return this.sendRaw({ type: 'challenge_boss' });
  }

  // --- Loadouts ---

  sendSaveLoadout(name: string): boolean {
    return this.sendRaw({ type: 'save_loadout', name });
  }

  sendUpdateLoadout(id: string): boolean {
    return this.sendRaw({ type: 'update_loadout', id });
  }

  sendRenameLoadout(id: string, name: string): boolean {
    return this.sendRaw({ type: 'rename_loadout', id, name });
  }

  sendDeleteLoadout(id: string): boolean {
    return this.sendRaw({ type: 'delete_loadout', id });
  }

  sendApplyLoadout(id: string): boolean {
    return this.sendRaw({ type: 'apply_loadout', id });
  }

  /** The reply to `sendApplyLoadout`. */
  onLoadoutApplied(listener: LoadoutAppliedListener): () => void {
    this.loadoutAppliedListeners.add(listener);
    return () => { this.loadoutAppliedListeners.delete(listener); };
  }

  // --- Crafting ---

  sendCraftQueue(recipeId: string, choice?: EnhanceChoice): void {
    this.sendRaw(choice ? { type: 'craft_queue', recipeId, choice } : { type: 'craft_queue', recipeId });
  }

  sendCraftRune(recipeId: string, destinationTileId: string): void {
    this.sendRaw({ type: 'craft_queue', recipeId, destinationTileId });
  }

  sendArtisanOrder(recipeId: string, choice: EnhanceChoice): void {
    this.sendRaw({ type: 'artisan_order', recipeId, choice });
  }

  sendCommissionRequest(crafter: string, recipeId: string, choice: EnhanceChoice, tipGold: number): void {
    this.sendRaw({ type: 'commission_request', crafter, recipeId, choice, ...(tipGold > 0 ? { tipGold } : {}) });
  }

  sendCommissionRespond(id: string, accept: boolean): void {
    this.sendRaw({ type: 'commission_respond', id, accept });
  }

  sendCommissionWithdraw(id: string): void {
    this.sendRaw({ type: 'commission_withdraw', id });
  }

  // --- Consumables ---

  sendSetPotionBelt(slot: number, itemId: string | null): void {
    this.sendRaw({ type: 'set_potion_belt', slot, itemId });
  }

  sendDrinkElixir(itemId: string): void {
    this.sendRaw({ type: 'drink_elixir', itemId });
  }

  /** Whether it went out. */
  sendVoteBoon(offerId: string, boonId: string): boolean {
    return this.sendRaw({ type: 'vote_boon', offerId, boonId });
  }

  /** Whether it went out. */
  sendUseCombatScroll(battleId: number, itemId: string, targetPos: number, skillId?: string): boolean {
    return this.sendRaw({ type: 'use_combat_scroll', battleId, itemId, targetPos, ...(skillId ? { skillId } : {}) });
  }

  sendCraftCancel(index: number): void {
    this.sendRaw({ type: 'craft_cancel', index });
  }

  // --- Lore ---

  sendRequestLore(loreId: string): boolean {
    return this.sendRaw({ type: 'request_lore', loreId });
  }

  onLorePage(listener: LorePageListener): () => void {
    this.lorePageListeners.add(listener);
    return () => { this.lorePageListeners.delete(listener); };
  }

  // --- Cutscenes ---

  sendRequestCutscene(cutsceneId: string): boolean {
    return this.sendRaw({ type: 'request_cutscene', cutsceneId });
  }

  onCutscene(listener: CutsceneListener): () => void {
    this.cutsceneListeners.add(listener);
    return () => { this.cutsceneListeners.delete(listener); };
  }

  /** The player finished this showing here or in another tab. */
  onCutsceneWatched(listener: CutsceneWatchedListener): () => void {
    this.cutsceneWatchedListeners.add(listener);
    return () => { this.cutsceneWatchedListeners.delete(listener); };
  }

  /** Watched or skipped. Sent again after a lost connection until the server confirms it. */
  ackCutscene(showing: CutsceneShowing): void {
    this.cutsceneAcks.add(showing);
    this.sendCutsceneAck(showing);
  }

  /** Nobody was there to see it: it stops waiting and stays unwatched. */
  leaveCutscene({ id, at }: CutsceneShowing): void {
    this.sendRaw({ type: 'ack_cutscene', cutsceneId: id, at, left: true });
  }

  isCutsceneAcked(showing: CutsceneShowing): boolean {
    return this.cutsceneAcks.has(showing);
  }

  sendNpcTalked(npcId: string): boolean {
    return !this.viewing && this.sendRaw({ type: 'npc_talked', npcId });
  }

  sendSetCutsceneAutoplay(enabled: boolean): boolean {
    return this.sendRaw({ type: 'set_cutscene_autoplay', enabled });
  }

  private sendCutsceneAck({ id, at }: CutsceneShowing): void {
    this.sendRaw({ type: 'ack_cutscene', cutsceneId: id, at });
  }

  private resendCutsceneAck(state: ServerStateMessage): void {
    const next = state.cutscenes?.next;
    if (next && this.cutsceneAcks.has(next)) this.sendCutsceneAck(next);
  }

  // --- Quests ---

  sendAcceptQuest(questId: string): boolean {
    return this.sendRaw({ type: 'accept_quest', questId });
  }

  sendTurnInQuest(questId: string): boolean {
    return this.sendRaw({ type: 'turn_in_quest', questId });
  }

  sendAbandonQuest(questId: string): boolean {
    return this.sendRaw({ type: 'abandon_quest', questId });
  }

  sendQuestScreenOpened(screen: QuestScreen): boolean {
    return this.sendRaw({ type: 'quest_screen_opened', screen });
  }

  // --- View Player ---

  sendViewPlayer(username: string): void {
    this.sendRaw({ type: 'view_player', username });
  }

  onPlayerProfile(listener: PlayerProfileListener): () => void {
    this.playerProfileListeners.add(listener);
    return () => { this.playerProfileListeners.delete(listener); };
  }

  // --- Social ---

  sendFriendRequest(username: string): void {
    this.sendRaw({ type: 'send_friend_request', username });
  }

  sendAcceptFriendRequest(username: string): void {
    this.sendRaw({ type: 'accept_friend_request', username });
  }

  sendDeclineFriendRequest(username: string): void {
    this.sendRaw({ type: 'decline_friend_request', username });
  }

  sendRevokeFriendRequest(username: string): void {
    this.sendRaw({ type: 'revoke_friend_request', username });
  }

  sendRemoveFriend(username: string): void {
    this.sendRaw({ type: 'remove_friend', username });
  }

  sendRequestFriendInvites(): boolean {
    return this.sendRaw({ type: 'request_friend_invites' });
  }

  sendCreateFriendInvite(): boolean {
    return this.sendRaw({ type: 'create_friend_invite' });
  }

  sendRevokeFriendInvite(id: string): boolean {
    return this.sendRaw({ type: 'revoke_friend_invite', id });
  }

  sendRequestWorlds(): boolean {
    return this.sendRaw({ type: 'request_worlds' });
  }

  sendVisitWorld(worldId: string): boolean {
    return this.askedToTravel = this.sendRaw({ type: 'visit_world', worldId });
  }

  sendLeaveVisit(): boolean {
    return this.sendRaw({ type: 'leave_visit' });
  }

  sendRequestThemeSubmissions(): boolean {
    return this.sendRaw({ type: 'request_theme_submissions' });
  }

  sendSubmitTheme(theme: ThemeDesign, showName: boolean): boolean {
    return this.sendRaw({ type: 'submit_theme', theme, showName });
  }

  sendWithdrawTheme(id: string): boolean {
    return this.sendRaw({ type: 'withdraw_theme', id });
  }

  /** Answers all three messages above. */
  onThemeSubmissions(listener: ThemeSubmissionsListener): () => void {
    this.themeSubmissionsListeners.add(listener);
    return () => { this.themeSubmissionsListeners.delete(listener); };
  }

  onFriendInvites(listener: FriendInvitesListener): () => void {
    this.friendInvitesListeners.add(listener);
    return () => { this.friendInvitesListeners.delete(listener); };
  }

  /** False when the socket isn't open and nothing was sent. */
  sendBlockUser(username: string, level: BlockLevel): boolean {
    return this.sendRaw({ type: 'block_user', username, level });
  }

  sendReportPlayer(username: string, reason: ReportReason, details: string): boolean {
    return this.sendRaw({ type: 'report_player', username, reason, details });
  }

  onReportResult(listener: (message: string) => void): void {
    this.reportResultListener = listener;
  }

  sendUnblockUser(username: string): void {
    this.sendRaw({ type: 'unblock_user', username });
  }

  // --- Notifications ---

  sendMarkNotificationRead(id: string): void {
    this.sendRaw({ type: 'mark_notification_read', id });
  }

  sendMarkAllNotificationsRead(): void {
    this.sendRaw({ type: 'mark_all_notifications_read' });
  }

  sendDismissNotification(id: string): void {
    this.sendRaw({ type: 'dismiss_notification', id });
  }

  sendClearAllNotifications(): void {
    this.sendRaw({ type: 'clear_all_notifications' });
  }

  sendSetNotificationPreferences(preferences: NotificationPreferences): void {
    this.sendRaw({ type: 'set_notification_preferences', preferences });
  }

  sendRegisterPushSubscription(subscription: WebPushSubscription): void {
    this.sendRaw({ type: 'register_push_subscription', subscription });
  }

  sendUnregisterPushSubscription(endpoint: string): void {
    this.sendRaw({ type: 'unregister_push_subscription', endpoint });
  }

  /** Reports which chat thread (if any) the player is actively looking at, so the server can suppress DM notifications for it. */
  sendSetChatFocus(channelType: ChatChannelType | null, channelId: string | null): void {
    this.sendRaw({ type: 'set_chat_focus', channelType, channelId });
  }

  /** Subscribe to live notification toasts. Returns an unsubscribe function. */
  onNotification(listener: NotificationListener): () => void {
    this.notificationListeners.add(listener);
    return () => { this.notificationListeners.delete(listener); };
  }

  // --- Guild ---

  sendCreateGuild(name: string, tag?: string): void {
    this.sendRaw({ type: 'create_guild', name, ...(tag ? { tag } : {}) });
  }

  sendSetGuildInfo(changes: { motd?: string; description?: string }): boolean {
    return this.sendRaw({ type: 'set_guild_info', ...changes });
  }

  sendSetGuildTag(tag: string): boolean {
    return this.sendRaw({ type: 'set_guild_tag', tag });
  }

  sendSetGuildRank(username: string, rank: AssignableGuildRank): boolean {
    return this.sendRaw({ type: 'set_guild_rank', username, rank });
  }

  sendTransferGuildLeadership(username: string): void {
    this.sendRaw({ type: 'transfer_guild_leadership', username });
  }

  sendSetGuildPermissions(permissions: GuildPermissions, joinRank: GuildJoinRank): boolean {
    return this.sendRaw({ type: 'set_guild_permissions', permissions, joinRank });
  }

  sendRequestGuildLog(): boolean {
    return this.sendRaw({ type: 'request_guild_log' });
  }

  onGuildLog(listener: GuildLogListener): () => void {
    this.guildLogListeners.add(listener);
    return () => { this.guildLogListeners.delete(listener); };
  }

  sendRequestGuildBank(guildId: string, log = false): boolean {
    return this.sendRaw({ type: 'request_guild_bank', guildId, ...(log ? { log } : {}) });
  }

  /** A null `itemId` is gold. */
  sendGuildBankDeposit(guildId: string, itemId: string | null, amount: number): boolean {
    return this.sendRaw({ type: 'guild_bank_deposit', guildId, itemId, amount });
  }

  sendGuildBankWithdraw(guildId: string, itemId: string | null, amount: number): boolean {
    return this.sendRaw({ type: 'guild_bank_withdraw', guildId, itemId, amount });
  }

  sendSetGuildBankLimits(limits: GuildBankLimits): boolean {
    return this.sendRaw({ type: 'set_guild_bank_limits', limits });
  }

  onGuildBank(listener: GuildBankListener): () => void {
    this.guildBankListeners.add(listener);
    return () => { this.guildBankListeners.delete(listener); };
  }

  sendRequestMarket(view: MarketView, query?: Partial<MarketQuery>): boolean {
    return this.sendRaw({ type: 'request_market', view, ...(query ? { query } : {}) });
  }

  /** `price` is for the whole lot. `seen` is what the player was shown: a lot that would now get worse is refused. */
  sendMarketList(itemId: string, quantity: number, price: number, { feePercent, hours }: Pick<MarketRules, 'feePercent' | 'hours'>): boolean {
    return this.sendRaw({ type: 'market_list', itemId, quantity, price, feePercent, hours });
  }

  sendMarketBuy(listingId: string, price: number): boolean {
    return this.sendRaw({ type: 'market_buy', listingId, price });
  }

  sendMarketCancel(listingId: string): boolean {
    return this.sendRaw({ type: 'market_cancel', listingId });
  }

  onMarketPage(listener: MarketPageListener): () => void {
    this.marketPageListeners.add(listener);
    return () => { this.marketPageListeners.delete(listener); };
  }

  onMarketResult(listener: MarketResultListener): () => void {
    this.marketResultListeners.add(listener);
    return () => { this.marketResultListeners.delete(listener); };
  }

  sendRequestGuildAchievements(): boolean {
    return this.sendRaw({ type: 'request_guild_achievements' });
  }

  onGuildAchievements(listener: GuildAchievementsListener): () => void {
    this.guildAchievementsListeners.add(listener);
    return () => { this.guildAchievementsListeners.delete(listener); };
  }

  sendRequestGuildProgress(guildId: string): boolean {
    return this.sendRaw({ type: 'request_guild_progress', guildId });
  }

  sendBuyGuildPerk(guildId: string, perkId: string, cost: number): boolean {
    return this.sendRaw({ type: 'buy_guild_perk', guildId, perkId, cost });
  }

  sendSetGuildHallStyle(guildId: string, perkId: string | null): boolean {
    return this.sendRaw({ type: 'set_guild_hall_style', guildId, perkId });
  }

  onGuildProgress(listener: GuildProgressListener): () => void {
    this.guildProgressListeners.add(listener);
    return () => { this.guildProgressListeners.delete(listener); };
  }

  sendRequestGuildWar(): boolean {
    return this.sendRaw({ type: 'request_guild_war' });
  }

  sendSetGuildWarReady(ready: boolean): boolean {
    return this.sendRaw({ type: 'set_guild_war_ready', ready });
  }

  /** The whole team; nobody clears it. */
  sendSetGuildWarTeam(roomId: string, fighters: WarFighterSlot[]): boolean {
    return this.sendRaw({ type: 'set_guild_war_team', roomId, fighters });
  }

  /** Without a room, the player's own guild's battles. */
  sendRequestGuildWarHistory(roomId?: string, before?: number): boolean {
    return this.sendRaw({ type: 'request_guild_war_history', ...(roomId ? { roomId } : {}), ...(before !== undefined ? { before } : {}) });
  }

  onGuildWar(listener: GuildWarListener): () => void {
    this.guildWarListeners.add(listener);
    return () => { this.guildWarListeners.delete(listener); };
  }

  onGuildWarHistory(listener: GuildWarHistoryListener): () => void {
    this.guildWarHistoryListeners.add(listener);
    return () => { this.guildWarHistoryListeners.delete(listener); };
  }

  sendCreateGuildEvent(title: string, startsAt: number, dungeonId?: string): boolean {
    return this.sendRaw({ type: 'create_guild_event', title, startsAt, ...(dungeonId ? { dungeonId } : {}) });
  }

  sendCancelGuildEvent(id: string): boolean {
    return this.sendRaw({ type: 'cancel_guild_event', id });
  }

  sendAnswerGuildEvent(id: string, answer: GuildEventAnswer): boolean {
    return this.sendRaw({ type: 'answer_guild_event', id, answer });
  }

  sendRequestGuildList(query: GuildListQuery): boolean {
    return this.sendRaw({ type: 'request_guild_list', query });
  }

  onGuildList(listener: GuildListListener): () => void {
    this.guildListListeners.add(listener);
    return () => { this.guildListListeners.delete(listener); };
  }

  sendRequestGuildLeaderboard(): boolean {
    return this.sendRaw({ type: 'request_guild_leaderboard' });
  }

  onGuildLeaderboard(listener: GuildLeaderboardListener): () => void {
    this.guildLeaderboardListeners.add(listener);
    return () => { this.guildLeaderboardListeners.delete(listener); };
  }

  sendRequestDungeonRecords(dungeonId?: string): boolean {
    return this.sendRaw({ type: 'request_dungeon_records', ...(dungeonId ? { dungeonId } : {}) });
  }

  onDungeonRecords(listener: DungeonRecordsListener): () => void {
    this.dungeonRecordsListeners.add(listener);
    return () => { this.dungeonRecordsListeners.delete(listener); };
  }

  sendRequestSeason(): boolean {
    return this.sendRaw({ type: 'request_season' });
  }

  onSeason(listener: SeasonListener): () => void {
    this.seasonListeners.add(listener);
    return () => { this.seasonListeners.delete(listener); };
  }

  sendRequestArenas(): boolean {
    return this.sendRaw({ type: 'request_arenas' });
  }

  /** Asks the player's party to sign up as a team. */
  sendArenaPropose(arenaId: string): boolean {
    return this.sendRaw({ type: 'arena_propose', arenaId });
  }

  sendArenaAnswer(teamId: string, accept: boolean): boolean {
    return this.sendRaw({ type: 'arena_answer', teamId, accept });
  }

  sendArenaWithdraw(teamId: string): boolean {
    return this.sendRaw({ type: 'arena_withdraw', teamId });
  }

  /** Gives the team the places its players have in the party now. */
  sendArenaUsePositions(teamId: string): boolean {
    return this.sendRaw({ type: 'arena_use_positions', teamId });
  }

  sendArenaEnterTournament(arenaId: string, tournamentId: string, teamId: string): boolean {
    return this.sendRaw({ type: 'arena_enter_tournament', arenaId, tournamentId, teamId });
  }

  sendRequestArenaMatch(matchId: string): boolean {
    return this.sendRaw({ type: 'request_arena_match', matchId });
  }

  onArenas(listener: ArenasListener): () => void {
    this.arenasListeners.add(listener);
    return () => { this.arenasListeners.delete(listener); };
  }

  onArenaMatch(listener: ArenaMatchListener): () => void {
    this.arenaMatchListeners.add(listener);
    return () => { this.arenaMatchListeners.delete(listener); };
  }

  sendApplyGuild(guildId: string): boolean {
    return this.sendRaw({ type: 'apply_guild', guildId });
  }

  sendWithdrawGuildApplication(guildId: string): boolean {
    return this.sendRaw({ type: 'withdraw_guild_application', guildId });
  }

  sendAnswerGuildApplication(username: string, accept: boolean): boolean {
    return this.sendRaw({ type: 'answer_guild_application', username, accept });
  }

  sendSetGuildListing(listed: boolean, focus: GuildFocus | null): boolean {
    return this.sendRaw({ type: 'set_guild_listing', listed, focus });
  }

  sendMuteGuildMember(username: string, minutes: GuildMuteMinutes): boolean {
    return this.sendRaw({ type: 'mute_guild_member', username, minutes });
  }

  sendUnmuteGuildMember(username: string): boolean {
    return this.sendRaw({ type: 'unmute_guild_member', username });
  }

  sendOfferGuildAlliance(target: string): boolean {
    return this.sendRaw({ type: 'offer_guild_alliance', target });
  }

  sendAnswerGuildAlliance(guildId: string, accept: boolean): boolean {
    return this.sendRaw({ type: 'answer_guild_alliance', guildId, accept });
  }

  sendWithdrawGuildAlliance(guildId: string): boolean {
    return this.sendRaw({ type: 'withdraw_guild_alliance', guildId });
  }

  sendEndGuildAlliance(allianceId: string): boolean {
    return this.sendRaw({ type: 'end_guild_alliance', allianceId });
  }

  sendDeleteGuildMessage(messageId: string): boolean {
    return this.sendRaw({ type: 'delete_guild_message', messageId });
  }

  sendLeaveGuild(): void {
    this.sendRaw({ type: 'leave_guild' });
  }

  sendInviteGuild(username: string): void {
    this.sendRaw({ type: 'invite_guild', username });
  }

  sendAcceptGuildInvite(guildId: string): boolean {
    return this.sendRaw({ type: 'accept_guild_invite', guildId });
  }

  sendDeclineGuildInvite(guildId: string): void {
    this.sendRaw({ type: 'decline_guild_invite', guildId });
  }

  sendKickGuildMember(username: string): void {
    this.sendRaw({ type: 'kick_guild_member', username });
  }

  // --- Party ---

  sendCreateParty(): void {
    this.sendRaw({ type: 'create_party' });
  }

  sendInviteParty(username: string): boolean {
    return this.sendRaw({ type: 'invite_party', username });
  }

  sendLeaveParty(): void {
    this.sendRaw({ type: 'leave_party' });
  }

  sendKickPartyMember(username: string): void {
    this.sendRaw({ type: 'kick_party_member', username });
  }

  /** Moves the sender, or the named henchman when `henchmanInstanceId` is given. */
  sendSetPartyGridPosition(position: number, henchmanInstanceId?: string): void {
    this.sendRaw({
      type: 'set_party_grid_position',
      position,
      ...(henchmanInstanceId ? { henchmanInstanceId } : {}),
    });
  }

  sendPromotePartyLeader(username: string): void {
    this.sendRaw({ type: 'promote_party_leader', username });
  }

  sendDemotePartyMember(username: string): void {
    this.sendRaw({ type: 'demote_party_member', username });
  }

  sendTransferPartyOwnership(username: string): void {
    this.sendRaw({ type: 'transfer_party_ownership', username });
  }

  sendAcceptPartyInvite(partyId: string): boolean {
    return this.sendRaw({ type: 'accept_party_invite', partyId });
  }

  sendDeclinePartyInvite(partyId: string): void {
    this.sendRaw({ type: 'decline_party_invite', partyId });
  }

  sendRevokePartyInvite(username: string): void {
    this.sendRaw({ type: 'revoke_party_invite', username });
  }

  sendStopPartyTrip(): void {
    this.sendRaw({ type: 'stop_party_trip' });
  }

  sendJoinDungeonFinder(dungeonIds: string[], minSize?: number): boolean {
    return this.sendRaw({ type: 'join_dungeon_finder', dungeonIds, ...(minSize === undefined ? {} : { minSize }) });
  }

  sendLeaveDungeonFinder(): boolean {
    return this.sendRaw({ type: 'leave_dungeon_finder' });
  }

  sendAnswerDungeonOffer(groupId: string, accept: boolean): boolean {
    return this.sendRaw({ type: 'answer_dungeon_offer', groupId, accept });
  }

  sendReadyDungeonGroup(groupId: string, ready: boolean): boolean {
    return this.sendRaw({ type: 'ready_dungeon_group', groupId, ready });
  }

  sendRequestInnBoard(): boolean {
    return this.sendRaw({ type: 'request_inn_board' });
  }

  onWorlds(listener: WorldsListener): () => void {
    this.worldsListeners.add(listener);
    return () => { this.worldsListeners.delete(listener); };
  }

  onInnBoard(listener: InnBoardListener): () => void {
    this.innBoardListeners.add(listener);
    return () => { this.innBoardListeners.delete(listener); };
  }

  sendPostInnNotice(aims: InnAim[]): boolean {
    return this.sendRaw({ type: 'post_inn_notice', aims });
  }

  sendRemoveInnNotice(): boolean {
    return this.sendRaw({ type: 'remove_inn_notice' });
  }

  sendHome(message: ClientHomeMessage): boolean {
    return this.sendRaw({ ...message });
  }

  onHome(listener: HomeListener): () => void {
    this.homeListeners.add(listener);
    return () => { this.homeListeners.delete(listener); };
  }

  sendGuildHallFloor(message: ClientGuildHallFloorMessage): boolean {
    return this.sendRaw({ ...message });
  }

  onGuildHallFloor(listener: GuildHallFloorListener): () => void {
    this.guildHallFloorListeners.add(listener);
    return () => { this.guildHallFloorListeners.delete(listener); };
  }

  sendRequestPartyJoin(username: string): void {
    this.sendRaw({ type: 'request_party_join', username });
  }

  sendWithdrawPartyJoinRequest(): void {
    this.sendRaw({ type: 'withdraw_party_join_request' });
  }

  sendAnswerPartyJoinRequest(username: string, accept: boolean, pickUp = false): void {
    this.sendRaw({ type: accept ? 'accept_party_join_request' : 'decline_party_join_request', username, ...(accept && pickUp ? { pickUp: true } : {}) });
  }

  /** Send the party to a player's room; with `pickUp`, to bring in a player holding the party's invite. */
  sendGoToPlayer(username: string, opts: { pickUp?: boolean; accept?: readonly RouteWarningKind[] } = {}): boolean {
    return this.sendRaw({
      type: 'go_to_player',
      username,
      ...(opts.pickUp ? { pickUp: true } : {}),
      ...(opts.accept?.length ? { accept: [...opts.accept] } : {}),
    });
  }

  sendSetMentor(enabled: boolean): void {
    this.sendRaw({ type: 'set_mentor', enabled });
  }

  sendSetPartyAutoAccept(autoAccept: PartyAutoAccept): boolean {
    return this.sendRaw({ type: 'set_party_auto_accept', autoAccept });
  }

  // --- Henchmen ---

  /** Hire a henchman from the current room's shop; a refusal comes back as an `error` message. */
  sendHireHenchman(henchmanId: string, replaceInstanceId?: string): void {
    this.sendRaw({ type: 'hire_henchman', henchmanId, ...(replaceInstanceId ? { replaceInstanceId } : {}) });
  }

  sendDismissHenchman(instanceId: string): void {
    this.sendRaw({ type: 'dismiss_henchman', instanceId });
  }

  // --- Chat ---

  /** False when the socket isn't open and nothing was sent. */
  sendChat(channelType: ChatChannelType, channelId: string, text: string): boolean {
    return this.sendRaw({ type: 'send_chat', channelType, channelId, text });
  }

  sendSyncChat(sinceId?: string): void {
    this.sendRaw({ type: 'sync_chat', sinceId });
  }

  /** False when the socket isn't open and nothing was sent. */
  sendReactChat(messageId: string, emoji: ChatReactionEmoji, on: boolean): boolean {
    return this.sendRaw({ type: 'react_chat', messageId, emoji, on });
  }

  /** False when the socket isn't open and nothing was sent. */
  sendUseEmote(emoteId: string): boolean {
    return this.sendRaw({ type: 'use_emote', emoteId });
  }

  /** False when the socket isn't open and nothing was sent. */
  sendAnswerMessageRequest(username: string, accept: boolean): boolean {
    return this.sendRaw({ type: 'answer_message_request', username, accept });
  }

  /** False when the socket isn't open and nothing was sent. */
  sendSetPrivacy(privacy: Partial<PrivacySettings>): boolean {
    return this.sendRaw({ type: 'set_privacy', privacy });
  }

  requestPlayerLocations(): boolean {
    return this.sendRaw({ type: 'request_player_locations' });
  }

  sendSetChatPreferences(sendChannel: string, dmTarget: string): void {
    this.sendRaw({ type: 'set_chat_preferences', sendChannel, dmTarget });
  }

  /** False when the socket isn't open and nothing was sent. */
  sendSetChatSeen(seenAt: number): boolean {
    return this.sendRaw({ type: 'set_chat_seen', seenAt });
  }

  /** Subscribe to incoming chat messages. Returns an unsubscribe function. */
  onChat(listener: ChatListener): () => void {
    this.chatListeners.add(listener);
    return () => { this.chatListeners.delete(listener); };
  }

  /** Subscribe to sync_chat responses. Returns an unsubscribe function. */
  onSyncChat(listener: SyncChatListener): () => void {
    this.syncChatListeners.add(listener);
    return () => { this.syncChatListeners.delete(listener); };
  }

  /** Lines taken down, live or found on a sync. */
  onChatRemoved(listener: ChatRemovedListener): () => void {
    this.chatRemovedListeners.add(listener);
    return () => { this.chatRemovedListeners.delete(listener); };
  }

  onChatReaction(listener: ChatReactionListener): () => void {
    this.chatReactionListeners.add(listener);
    return () => { this.chatReactionListeners.delete(listener); };
  }

  /** Lines held from before a sync whose reactions changed since. */
  onSyncReactions(listener: SyncReactionsListener): () => void {
    this.syncReactionsListeners.add(listener);
    return () => { this.syncReactionsListeners.delete(listener); };
  }

  onMessageRequests(listener: MessageRequestsListener): () => void {
    this.messageRequestsListeners.add(listener);
    return () => { this.messageRequestsListeners.delete(listener); };
  }

  /** Where friends and guildmates are, by name. Anyone missing isn't shown. */
  onPlayerLocations(listener: PlayerLocationsListener): () => void {
    this.playerLocationsListeners.add(listener);
    return () => { this.playerLocationsListeners.delete(listener); };
  }

  private announce<L>(what: string, listeners: ReadonlySet<L>, call: (listener: L) => void): void {
    for (const listener of listeners) {
      try {
        call(listener);
      } catch (err) {
        console.error(`[GameClient] error in ${what} listener:`, err);
      }
    }
  }

  private announceRemovedLines(lines: RemovedChatLine[]): void {
    for (const listener of this.chatRemovedListeners) {
      try {
        listener(lines);
      } catch (err) {
        console.error('[GameClient] error in chat removed listener:', err);
      }
    }
  }

  /** Subscribe to the chat read point moving on another of the player's devices. */
  onChatSeen(listener: ChatSeenListener): () => void {
    this.chatSeenListeners.add(listener);
    return () => { this.chatSeenListeners.delete(listener); };
  }

  /** Subscribe to world update notifications. Returns an unsubscribe function. */
  onWorldUpdate(listener: WorldUpdateListener): () => void {
    this.worldUpdateListeners.add(listener);
    return () => { this.worldUpdateListeners.delete(listener); };
  }

  /** Subscribe to server `error` messages. `code` is set only for errors a screen
   *  is expected to react to (see ServerErrorCode). */
  onServerError(listener: ServerErrorListener): () => void {
    this.serverErrorListeners.add(listener);
    return () => { this.serverErrorListeners.delete(listener); };
  }

  // --- Trade ---

  sendProposeTrade(targetUsername: string, items: TradeOfferItem[], gold = 0): void {
    console.log('[Trade] sendProposeTrade →', targetUsername, items, gold);
    this.sendRaw({ type: 'propose_trade', targetUsername, items, ...(gold > 0 ? { gold } : {}) });
  }

  /** `gold` always goes along: it tells the server this page shows gold. */
  sendCounterTrade(tradeId: string, items: TradeOfferItem[], gold = 0): void {
    console.log('[Trade] sendCounterTrade →', tradeId, items, gold);
    this.sendRaw({ type: 'counter_trade', tradeId, items, gold });
  }

  /** `nonce` must be the one from the offer the player is looking at — the server
   *  rejects a confirm whose nonce no longer matches the current offer, or whose gold isn't the gold on screen. */
  sendConfirmTrade(tradeId: string, nonce: string, gold = { give: 0, get: 0 }): void {
    this.sendRaw({ type: 'confirm_trade', tradeId, nonce, gold });
  }

  sendCancelTrade(tradeId: string): void {
    this.sendRaw({ type: 'cancel_trade', tradeId });
  }

  // --- Gift ---

  sendGift(targetUsername: string, itemId: string, quantity: number): void {
    this.sendRaw({ type: 'send_gift', targetUsername, itemId, quantity });
  }

  sendGoldGift(targetUsername: string, gold: number): void {
    this.sendRaw({ type: 'send_gift', targetUsername, gold });
  }

  sendAcceptGift(entryId: string): void {
    this.sendRaw({ type: 'accept_gift', entryId });
  }

  /** `discard` throws away a gift that already came back to this player. */
  sendDenyGift(entryId: string, discard = false): void {
    this.sendRaw({ type: 'deny_gift', entryId, ...(discard ? { discard } : {}) });
  }

  destroy(): void {
    this.destroyed = true;
    this.clearReconnectTimer();
    this.retireSocket();
    this.stateListeners.clear();
    this.connectionListeners.clear();
    this.chatListeners.clear();
    this.syncChatListeners.clear();
    this.chatSeenListeners.clear();
    this.worldUpdateListeners.clear();
    this.resumeListeners.clear();
    this.notificationListeners.clear();
    this.serverErrorListeners.clear();
    this.loadoutAppliedListeners.clear();
    this.combatListeners.clear();
    this.forecastListeners.clear();
    this.bestiaryListeners.clear();
    this.codexListeners.clear();
    this.lorePageListeners.clear();
    this.cutsceneListeners.clear();
    this.cutsceneWatchedListeners.clear();
    this.guildLogListeners.clear();
    this.guildBankListeners.clear();
    this.marketPageListeners.clear();
    this.marketResultListeners.clear();
    this.diceResultListeners.clear();
    this.guildAchievementsListeners.clear();
    this.guildProgressListeners.clear();
    this.guildWarListeners.clear();
    this.guildWarHistoryListeners.clear();
    this.guildListListeners.clear();
    this.guildLeaderboardListeners.clear();
    this.dungeonRecordsListeners.clear();
    this.innBoardListeners.clear();
    this.worldsListeners.clear();
    this.awayListeners.clear();
    this.homeListeners.clear();
    this.guildHallFloorListeners.clear();
    this.friendInvitesListeners.clear();
    this.themeSubmissionsListeners.clear();
    this.chatRemovedListeners.clear();
    this.chatReactionListeners.clear();
    this.syncReactionsListeners.clear();
    this.messageRequestsListeners.clear();
    this.playerLocationsListeners.clear();
    this.recapListeners.clear();
  }
}
