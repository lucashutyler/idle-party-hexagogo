import {
  HexTile,
  HexPathfinder,
  offsetToCube,
  cubeToOffset,
  COMBAT_PACE,
  combatRealElapsedMs,
  createPartyCombatState,
  createEncounter,
  createPack,
  runFloors,
  sanitizeRoguelikeRun,
  dungeonRecordMetrics,
  emptyDamageTally,
  noteDamage,
  paceDropChance,
  getZone,
  rollDrops,
  validateDungeonEntry,
  occurrenceId,
  rollDungeonRewards,
  rewardAppliesToClass,
  hostGuildOf,
  validateRoomEntry,
  buildClientCombatSnapshot,
  combatScrollsWork,
  useCombatScroll,
  fightXp,
  floorPayFactor,
  hireLevelLimitText,
  isHireWithinLevelLimit,
  withHires,
  partyXpBonus,
  recordAwayBattle,
  recordAwayDungeon,
  pickWeightedEncounter,
  planRouteDoors,
  fightKey,
  fightModifiers,
  effectsOfRoom,
  partyDropFactor,
  rewardFactor,
  activeMentoring,
  activeSoloHelp,
  mentorXpPercent,
  boostedCoins,
  NO_CONDITIONS,
  RUN_AVAILABLE_MS,
  AUTO_RUN_ROOM_MS,
  GAUGE_LONG_FIGHT_FACTOR,
  RoomTally,
  gaugeStrata,
  holdShownGauge,
  meanPackXp,
  meanWinPay,
  packRawXp,
  readRoomGauge,
  roundToTwoFigures,
  usualFightMs,
  ROUTE_WARNING_KINDS,
} from '@idle-party-rpg/shared';
import type {
  FightConditions,
  FightModifiers,
  ClientWaypoint,
  ClientXpGauge,
  GaugeEntry,
  GaugePayInput,
  GaugeStratum,
  ShownGauge,
  BattleResult,
  PartyCombatant,
  PartyCombatantInit,
  PartyCombatState,
  PartyGridPosition,
  ServerPartyState,
  ServerBattleState,
  ServerCombatMessage,
  DungeonDefinition,
  RunFloor,
  RunPot,
  DungeonRunInfo,
  DungeonRunResult,
  DungeonRunOutcome,
  DungeonLoot,
  DungeonRunState,
  RoguelikeRunState,
  DungeonEntryMemberInfo,
  BossSchedule,
  DungeonReward,
  AwayDungeonOutcome,
  AwayRetreatEntry,
  RoomEntryMemberInfo,
  RoomEntryLabels,
  RoomEntryFailure,
  SoloHelpRules,
  RoomEntryGuild,
  RoomGate,
  HiredHenchman,
  EncounterDefinition,
  EncounterTableEntry,
  MonsterDefinition,
  DamageTally,
  MonsterInstance,
  RolledPack,
  MonsterTier,
  ZoneDefinition,
  ForecastRequestTarget,
  ForecastResult,
  ServerForecastMessage,
  PartyAutoRetreatInfo,
  MapTransitionLink,
  RouteDoor,
  RouteWarning,
  RouteWarningKind,
  LockTarget,
  RoomLockInfo,
  WorldTileDefinition,
  QuestKill,
  FightResult,
  GameEvent,
  CombatScrollRefusal,
  CombatScrollUse,
} from '@idle-party-rpg/shared';
import { randomUUID } from 'crypto';
import { ServerParty } from './ServerParty.js';
import { lockRequirements } from './LockInfo.js';
import type { LockMemberFacts } from './LockInfo.js';
import { moveRefusalText } from './MoveRefusals.js';
import type { RouteRefusal } from './MoveRefusals.js';
import type { PartyRoute, SavedPartyRoute } from './ServerParty.js';
import { routeIndexOf } from './RouteIndexCache.js';
import { waypointsOf } from './Waypoints.js';
import { ServerBattleTimer } from './ServerBattleTimer.js';
import type { CombatFlush } from './ServerBattleTimer.js';
import type { BossAppearance } from './BossSchedules.js';
import { RoguelikeRuns } from './RoguelikeRuns.js';
import type { RoguelikeWorld } from './RoguelikeRuns.js';
import { dungeonForecastKey, liveForecastKey, roomForecastKey } from './ForecastService.js';
import type { ForecastService, ForecastWork } from './ForecastService.js';
import { AUTO_RETREAT_SKIP_WINDOW, decideAutoRetreat, doorRetreatDelayMs, isKnownSafe, pickRetreatTarget, stratumUpperPct } from './AutoRetreat.js';
import type { RelocateCause, RetreatCandidate } from './AutoRetreat.js';
import type { PlayerSession } from './PlayerSession.js';
import type { GameOutcomeSink } from './GameOutcomes.js';
import { isGuildHall } from './GuildHalls.js';
import type { FullClear } from './DungeonRecords.js';
import type { CodexFightPlace } from './codex/CodexKnowledge.js';
import type { ContentStore } from './ContentStore.js';
import type { WorldGrids } from './WorldGrids.js';
import { gatherLooks, withLooks } from './CombatLooks.js';
import type { CombatLooks } from './CombatLooks.js';
import { renameFields, renameInList, renameInSet, renameMapKey, renameRecordKey } from './UsernameKeyed.js';

export type { DungeonRunState } from '@idle-party-rpg/shared';

/** A live forecast re-runs at most this long after a party member falls. */
export const LIVE_FORECAST_DEBOUNCE_MS = 3000;
const AUTO_RETREAT_NOTICE = 'Auto-retreat kept your party out of a losing fight. Change it in Options.';
const RETREAT_REASON: Record<PendingRetreat['kind'], string> = {
  skip: 'Your party slips away from the fight.',
  relocate: 'Your party falls back to a safer room.',
  door: 'Your party falls back through the door.',
};
const DUNGEON_EVENTS: Record<AwayDungeonOutcome, GameEvent> = {
  in_progress: 'dungeon_entered',
  cleared: 'dungeon_cleared',
  ejected: 'dungeon_wiped',
  left: 'dungeon_left',
};
const ROUTE_CHANGED = 'the way on has changed.';

export type { RouteRefusal } from './MoveRefusals.js';

export type MoveResult =
  | { success: true }
  | { success: false; blocked?: RoomEntryFailure; reason?: RouteRefusal };

export type RoomMoveResult = MoveResult | { success: false; confirm: RouteWarning[] };

/** `throughFog`: every door counts, found or not, as on a trip to join a party. */
interface RouteOptions {
  throughFog?: boolean;
}

type RoutePlan =
  | { ok: true; firstLeg: HexTile[]; route: PartyRoute; warnings: RouteWarning[] }
  | { ok: false; refusal: { blocked?: RoomEntryFailure; reason?: RouteRefusal } };

/** What an overworld fight was rolled from, for auto-retreat. */
interface OverworldBattle {
  battleId: number;
  tileId: string;
  /** The table entry the encounter came from ('' for the fallback pack). */
  entryId: string;
  players: PartyCombatantInit[];
  /** What the world did to fights when this one began. Its forecasts, tally and pay all go by it. */
  conditions: FightConditions;
  partyKey?: string;
  roomKey?: string;
  decided?: boolean;
}

interface ForecastPlan {
  key: string;
  build: () => ForecastWork;
}

interface PendingRetreat {
  battleId: number;
  kind: 'skip' | 'relocate' | 'door';
  winPct: number;
  cause?: RelocateCause;
  target?: HexTile;
  /** For a door retreat, the door of the party's room it takes. */
  link?: MapTransitionLink;
}

interface RetreatTarget {
  tile: HexTile;
  door?: MapTransitionLink;
}

/** The last time the party came through a door, and between which rooms. */
interface DoorArrival {
  at: number;
  fromTileId: string;
  tileId: string;
}

/** A door retreat's crossing, due once the retreat itself has finished. */
interface DoorRetreatStep {
  battleId: number;
  fromTileId: string;
  toTileId: string;
}

/** The live forecast of the party's current fight: the latest result and the job still running. */
interface LiveForecastState {
  battleId: number;
  result: ForecastResult | null;
  pendingKey: string | null;
}

/** What the XP gauge knows about one room's table, the same for every party. */
interface GaugeRoom {
  strata: GaugeStratum[];
  packXp: number[];
  paysXp: boolean;
}

/** What the XP gauge knows about one room for one party key. */
interface GaugeContext {
  key: string;
  room: GaugeRoom;
  /** Kept for the whole stay, past the forecast cache's life. */
  forecast: ForecastResult | null;
  requested: boolean;
  winPay: Map<string, number[]>;
  /** What each member was last sent, by username. */
  shown: Map<string, ShownGauge>;
}

interface GaugeRoster {
  players: PartyCombatantInit[];
  conditions: FightConditions;
  pk: string;
}

interface RunGauge {
  startedAt: number;
  /** The server restarted during the run, so the tally only covers what came after. */
  restored?: true;
  floorsCleared: number;
  damage: DamageTally;
  xp: Map<string, number>;
  loot: Map<string, MemberRunLoot>;
}

interface LootTally {
  xp: number;
  gold: number;
  items: Map<string, number>;
}

/** XP for the run lives in `RunGauge.xp`, which the gauge reads too. */
interface MemberRunLoot {
  gold: number;
  items: Map<string, number>;
  firstClear?: LootTally;
}

export type PortalResult = { success: true } | { success: false; error: string };

/** What sets one kind of whole-party jump apart from another. */
export interface PartyJump {
  /** Checked against the party as it stands once the fight before the trip is settled. */
  refusal?: () => string | null;
  notFound: string;
  arrived: (roomName: string) => string;
}

const TOWN_PORTAL_JUMP: PartyJump = {
  notFound: "Someone in your party hasn't found that town yet.",
  arrived: name => `A town portal took your party to ${name}.`,
};

interface PartyBattleEntry {
  partyId: string;
  serverParty: ServerParty;
  battleTimer: ServerBattleTimer;
  members: Set<string>;
  /** Present only while the party is inside a dungeon. */
  dungeonRun?: DungeonRunState;
  /** The current fight, when it is in the overworld. */
  battle?: OverworldBattle;
  /** The current fight, when it is against a timed boss. `unpaid` had no reward for this appearance when it began. */
  boss?: BossAppearance & { unpaid: string[] };
  /** The appearance the party lost to or ran from. It fights the room's usual monsters until told otherwise. */
  bossStoodDown?: string;
  /** The current fight began in a guild hall: it pays and counts nothing. */
  training?: true;
  /** What the current fight pays by, in a dungeon too. */
  fightConditions?: FightConditions;
  /** Taken when the current fight began, as its stats were. */
  looks?: CombatLooks;
  /** No auto-retreat while the party stays in this room. */
  retreatHold?: { tileId: string };
  pendingRetreat?: PendingRetreat;
  doorStep?: DoorRetreatStep;
  doorArrival?: DoorArrival;
  /** One flag per recent overworld battle: whether auto-retreat skipped it. */
  recentSkips: boolean[];
  precheckKey?: string;
  liveForecastTimer?: ReturnType<typeof setTimeout>;
  live?: LiveForecastState;
  /** Instance ids of the hires over the level limit at the last fight, for the log. */
  sidelinedHires: Set<string>;
  /** Overworld fights in the current room under its forecast key. */
  tally?: { key: string; fights: RoomTally };
  gauge?: GaugeContext;
  runGauge?: RunGauge;
  partyFog?: PartyFogCache;
}

const appearanceId = ({ schedule, startsAt }: BossAppearance): string => occurrenceId({ id: schedule.id, startsAt });

interface PartyFogCache {
  key: string;
  byMember: Map<string, string[]>;
}

type Notifier = (username: string, eventKey: string, vars: { title: string; body: string }) => void;

/** Why a trip to a party can't be made; 'guild_hall' when it stands in a guild's copy of a hall the traveller wouldn't get into. */
export type TripFailure = RoomEntryFailure | 'unreachable' | 'guild_hall';

/** Result of a dungeon entry attempt. */
export type DungeonEntryResult = { success: true } | { success: false; error: string };

/** What a party is doing right now, for the World Manager. */
export interface PartySnapshot {
  members: string[];
  roomId: string;
  zoneId: string;
  fighting: boolean;
  travelling: boolean;
  inDungeon: boolean;
}

export interface CombatSendOptions {
  /** A congested socket may skip this message (anything without a full snapshot). */
  droppable: boolean;
}

export interface CombatDelivery {
  /** Whether any of this player's sockets shows the combat view right now. */
  isWatching: (username: string) => boolean;
  /** Sends to this player's sockets that show the combat view. */
  sendRaw: (username: string, payload: string, opts: CombatSendOptions) => void;
}

export class PartyBattleManager {
  private entries = new Map<string, PartyBattleEntry>();
  private grids: WorldGrids;
  private content: ContentStore;
  private getSession: (username: string) => PlayerSession | undefined;
  private broadcastToMember: (username: string) => void;
  private onMembersMoved?: (members: ReadonlySet<string>) => void;
  private getPartyHenchmen: (partyId: string) => HiredHenchman[] = () => [];
  private dismissHenchmenOffMap: (partyId: string, mapId: string) => HiredHenchman[] = () => [];
  private getGridPosition: (partyId: string, username: string) => PartyGridPosition | undefined = () => undefined;
  private delivery: CombatDelivery = { isWatching: () => false, sendRaw: () => {} };
  private forecaster: ForecastService | null = null;
  private autoRetreatPolicy: (partyId: string) => PartyAutoRetreatInfo | null = () => null;
  private autoRunPolicy: (partyId: string) => boolean = () => false;
  private notify: Notifier = () => {};
  private readonly roguelikes: RoguelikeRuns;
  private onDungeonCleared: (members: readonly string[], dungeonId: string) => void = () => {};
  private onFullClear: (dungeon: DungeonDefinition, clear: FullClear) => void = () => {};
  private onMonstersKilled: (members: readonly string[], tiers: readonly MonsterTier[]) => void = () => {};
  private outcomes?: GameOutcomeSink;
  private conditions: () => FightConditions = () => NO_CONDITIONS;
  private bossAt: (tileId: string) => BossAppearance | null = () => null;
  private guildOf: (username: string) => RoomEntryGuild | undefined = () => undefined;
  private isPartyOwner: (username: string) => boolean = () => false;
  private keyingParty = false;
  private gaugeRooms = new Map<string, GaugeRoom>();
  private gaugeRoomsEpoch = -1;

  constructor(
    grids: WorldGrids,
    content: ContentStore,
    getSession: (username: string) => PlayerSession | undefined,
    broadcastToMember: (username: string) => void,
    onMembersMoved?: (members: ReadonlySet<string>) => void,
  ) {
    this.grids = grids;
    this.content = content;
    this.getSession = getSession;
    this.broadcastToMember = broadcastToMember;
    this.roguelikes = new RoguelikeRuns(content, getSession);
    this.onMembersMoved = onMembersMoved;
  }

  /** Wire the henchmen roster callbacks. Called once by PlayerManager at boot. */
  setHenchmenCallbacks(
    getPartyHenchmen: (partyId: string) => HiredHenchman[],
    dismissHenchmenOffMap: (partyId: string, mapId: string) => HiredHenchman[],
  ): void {
    this.getPartyHenchmen = getPartyHenchmen;
    this.dismissHenchmenOffMap = dismissHenchmenOffMap;
  }

  /** Wire what a guild gate needs to know. Unwired, nobody is in a guild. */
  setGuildLookups(guildOf: (username: string) => RoomEntryGuild | undefined, isPartyOwner: (username: string) => boolean): void {
    this.guildOf = guildOf;
    this.isPartyOwner = isPartyOwner;
  }

  /** Wire the live combat stream to the sockets. Called once by PlayerManager at boot. */
  setCombatDelivery(delivery: CombatDelivery): void {
    this.delivery = delivery;
  }

  setDungeonClearListener(listener: (members: readonly string[], dungeonId: string) => void): void {
    this.onDungeonCleared = listener;
  }

  setRoguelikeWorld(world: RoguelikeWorld): void {
    this.roguelikes.setWorld(world);
  }

  /** Called for a clear that counts for the dungeon's records: every floor, without a server restart in between. */
  setFullClearListener(listener: (dungeon: DungeonDefinition, clear: FullClear) => void): void {
    this.onFullClear = listener;
  }

  /** Called once for each fight won, with the members it paid and the tier of every monster killed in it. */
  setKillListener(listener: (members: readonly string[], tiers: readonly MonsterTier[]) => void): void {
    this.onMonstersKilled = listener;
  }

  /** Wire the party roster's grid positions. Unwired, each session reads its own from social state. */
  setGridPositionLookup(lookup: (partyId: string, username: string) => PartyGridPosition | undefined): void {
    this.getGridPosition = lookup;
  }

  /** One member's XP gauge for the Hero screen. See docs/architecture/combat.md → XP gauge. */
  getXpGauge(partyId: string, username: string): ClientXpGauge | null {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(username)) return null;
    const gauge = this.guardForecast('XP gauge', () => (entry.dungeonRun ? runGaugeOf(entry, username) : this.roomGaugeOf(entry, username)));
    return gauge ?? null;
  }

  /**
   * Rooms on the party's map that `username` has explored and some other member has not: the party
   * fights before walking into them. Null for a party of one. See docs/architecture/client.md → Party fog.
   */
  getPartyFog(partyId: string, username: string): string[] | null {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(username) || entry.members.size < 2) return null;
    const mapId = entry.serverParty.currentMapId;
    const sessions = [...entry.members].sort().map(m => ({ username: m, session: this.getSession(m) }));
    const key = `${mapId}|${this.content.contentEpoch}|${sessions.map(m => `${m.username}:${m.session?.exploredCount() ?? -1}`).join(',')}`;
    if (entry.partyFog?.key !== key) entry.partyFog = { key, byMember: this.computePartyFog(mapId, sessions) };
    const rooms = entry.partyFog.byMember.get(username);
    return rooms && rooms.length > 0 ? rooms : null;
  }

  /** Wire the forecaster. Without one, forecasts are unavailable and auto-retreat never acts. */
  setForecaster(forecaster: ForecastService | null): void {
    this.forecaster = forecaster;
  }

  /** Wire what the world does to fights right now. Unwired, it does nothing. */
  setFightConditions(conditions: () => FightConditions): void {
    this.conditions = conditions;
  }

  /** Wire which timed boss is up in a room. Unwired, none ever is. */
  setBossLookup(bossAt: (tileId: string) => BossAppearance | null): void {
    this.bossAt = bossAt;
  }

  /** Wire who decides a party's auto-retreat threshold (its owner). Unwired, auto-retreat is off. */
  setAutoRetreatPolicy(policy: (partyId: string) => PartyAutoRetreatInfo | null): void {
    this.autoRetreatPolicy = policy;
  }

  /** Wire whether a party has auto run on. Unwired, auto run is off. */
  setAutoRunPolicy(policy: (partyId: string) => boolean): void {
    this.autoRunPolicy = policy;
  }

  /** Call when a party's auto run setting changes: arms or disarms the fight under way. */
  autoRunChanged(partyId: string): void {
    this.entries.get(partyId)?.battleTimer.syncAutoRun();
  }

  partySnapshots(): PartySnapshot[] {
    return [...this.entries.values()].map(({ members, serverParty, battleTimer, dungeonRun }) => ({
      members: [...members],
      roomId: serverParty.tile.id,
      zoneId: serverParty.tile.zone,
      fighting: battleTimer.isFighting(battleTimer.battleId),
      travelling: serverParty.hasDestination,
      inDungeon: dungeonRun !== undefined,
    }));
  }

  setOutcomeSink(outcomes: GameOutcomeSink): void {
    this.outcomes = outcomes;
  }

  setNotifier(notify: Notifier): void {
    this.notify = notify;
  }

  /**
   * Build the battle timer for a party and register the entry. Shared by
   * {@link createEntry} and {@link createEntryFromSave} so movement gating and
   * battle callbacks can never drift between fresh and restored parties.
   */
  private registerEntry(partyId: string, serverParty: ServerParty, members: Set<string>): void {
    const battleTimer = new ServerBattleTimer(
      serverParty,
      () => this.createCombatForParty(partyId),
      {
        onBattleStart: () => {
          for (const m of this.entries.get(partyId)?.training ? [] : members) {
            this.getSession(m)?.incrementBattleCount();
          }
          this.afterBattleStart(partyId);
        },
        onStateChange: () => {
          for (const m of members) {
            this.broadcastToMember(m);
          }
        },
        onCombatFlush: (flush) => {
          this.deliverCombat(members, flush, this.entries.get(partyId)?.looks);
          this.noteRunDamage(partyId, flush);
          this.watchLiveForecastTriggers(partyId, flush);
        },
        onBattleEnd: (result: BattleResult) => {
          this.handleBattleEnd(partyId, result);
        },
        onRetreat: (battleId) => this.applyRetreat(partyId, battleId),
        isAutoRun: () => !this.entries.get(partyId)?.dungeonRun && this.autoRunPolicy(partyId),
        onAutoRun: () => { this.autoRunAway(partyId); },
        onMove: () => {
          const allQuests = this.content.getQuestCatalog();
          const tileId = serverParty.tile.id;
          for (const m of members) {
            const s = this.getSession(m);
            if (s) {
              const allZones = this.content.getAllZones();
              const zone = getZone(serverParty.tile.zone, allZones);
              const zName = zone ? zone.displayName : serverParty.tile.zone;
              const tileDef = this.content.getTileById(serverParty.tile.id);
              const rName = tileDef?.name ?? '';
              s.addLogEntry(`Moved to ${zName}${rName ? `, ${rName}` : ''}`, 'move');
              s.quests.applyVisit(tileId, allQuests);
              s.noteWaypoint(tileId);
            }
          }
          this.onMembersMoved?.(members);
        },
        onDoorStep: () => this.takeRouteDoor(partyId),
        canMoveToNextTile: () => {
          const nextTile = serverParty.nextTile;
          if (!nextTile) return serverParty.doorStepDue;
          // Entry requirements were checked when the move was ordered, but a guild can be lost on the way.
          if (nextTile.isGuildHall && this.checkRoomEntry(members, nextTile.entryRequirements)) return false;
          return this.foundByAll(members, nextTile.id);
        },
      },
      partyId,
    );

    this.entries.set(partyId, { partyId, serverParty, battleTimer, members, recentSkips: [], sidelinedHires: new Set() });
  }

  /** Create a party battle entry and start fighting. */
  createEntry(partyId: string, username: string, startTile: HexTile, mapId: string): void {
    if (this.entries.has(partyId)) return;

    const serverParty = new ServerParty(this.grids.getOrThrow(mapId), startTile, mapId);
    this.registerEntry(partyId, serverParty, new Set([username]));
    this.startEntry(partyId);
  }

  /** Start a registered party's battle loop (idempotent). Restored entries wait for this until fully assembled. */
  startEntry(partyId: string): void {
    this.entries.get(partyId)?.battleTimer.start();
  }

  /** Create a party battle entry from saved movement state (for restoring). Does not start fighting — call {@link startEntry}. */
  createEntryFromSave(
    partyId: string,
    username: string,
    currentTile: HexTile,
    targetTile: HexTile | null,
    movementQueue: HexTile[],
    mapId: string,
  ): void {
    if (this.entries.has(partyId)) return;

    const serverParty = ServerParty.restore(this.grids.getOrThrow(mapId), currentTile, targetTile, movementQueue, mapId);
    this.registerEntry(partyId, serverParty, new Set([username]));
  }

  /** Add a member to an existing party battle. They join the next combat cycle; a queued route they can't walk is dropped. */
  addMember(partyId: string, username: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    entry.battleTimer.settlePendingResult();
    entry.members.add(username);
    this.clearRetreatHold(partyId);
    this.stopIfRouteBlocked(entry, username);
  }

  private stopIfRouteBlocked(entry: PartyBattleEntry, joiner: string): void {
    const blocked = this.validatePathRequirements(entry);
    if (!blocked) return;
    entry.serverParty.clearDestination();
    entry.battleTimer.syncAutoRun();
    const names = blocked.missingPlayers.length > 0 ? blocked.missingPlayers.join(', ') : joiner;
    const text = `The party stops: ${names} can't enter a room on the way.`;
    for (const m of entry.members) this.getSession(m)?.addLogEntry(text, 'move');
  }

  /**
   * What would stop `username` alone, from `fromPartyId`'s room, travelling to `toPartyId`'s room: a gate, no way at all, or null.
   * Fog never stops a trip. Changes nothing. See docs/architecture/social.md → Travelling to join.
   */
  tripFailure(username: string, fromPartyId: string, toPartyId: string): TripFailure | null {
    const from = this.entries.get(fromPartyId);
    const to = this.entries.get(toPartyId);
    if (!from || !to) return 'unreachable';
    if (!this.fitsInHallOf(username, toPartyId)) return 'guild_hall';
    if (from.serverParty.tile.id === to.serverParty.tile.id) return null;
    return this.roomTargetFailure({ ...from, members: new Set([username]) }, to.serverParty.tile.id, { throughFog: true });
  }

  /** As {@link tripFailure}, to a room rather than a party. Unless `throughFog`, only doors `username` has found count. */
  roomTripFailure(username: string, fromPartyId: string, tileId: string, opts: RouteOptions = {}): RoomEntryFailure | 'unreachable' | null {
    const from = this.entries.get(fromPartyId);
    if (!from || !this.tileById(tileId)?.isTraversable) return 'unreachable';
    if (from.serverParty.tile.id === tileId) return null;
    return this.roomTargetFailure({ ...from, members: new Set([username]) }, tileId, opts);
  }

  /** What would stop a whole party travelling to `toPartyId`'s room, as {@link tripFailure} reads it for one player. */
  partyTripFailure(fromPartyId: string, toPartyId: string): TripFailure | null {
    const from = this.entries.get(fromPartyId);
    const to = this.entries.get(toPartyId);
    if (!from || !to) return 'unreachable';
    if (!this.reachesHallOf(fromPartyId, toPartyId)) return 'guild_hall';
    if (from.serverParty.tile.id === to.serverParty.tile.id) return null;
    return this.roomTargetFailure(from, to.serverParty.tile.id, { throughFog: true });
  }

  /** Send a party to another party's room, through fog, saying yes to the route warnings in `accept`. */
  travelToParty(partyId: string, toPartyId: string, accept: readonly RouteWarningKind[] = ROUTE_WARNING_KINDS): RoomMoveResult {
    const target = this.entries.get(toPartyId)?.serverParty.tile;
    if (!target) return { success: false, reason: 'gone' };
    return this.handleMoveToRoom(partyId, target.id, accept, { throughFog: true });
  }

  /** The room a party is heading for, or null when it has nowhere to go. */
  getDestinationId(partyId: string): string | null {
    const party = this.entries.get(partyId)?.serverParty;
    if (!party) return null;
    const path = party.remainingPath;
    return party.plannedRoute?.destinationId ?? path[path.length - 1]?.id ?? null;
  }

  /**
   * Remove a member from a party battle. Does not create a new solo entry — caller should do that.
   * A dungeon run ends with them, for the whole party, and an undecided room fight they are in restarts
   * for those left. See docs/architecture/combat.md → Dungeon runs and XP pay.
   */
  removeMember(partyId: string, username: string): void {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(username)) return;
    const wasInRun = !!entry.dungeonRun;
    entry.battleTimer.settlePendingResult();
    const wasFighting = this.isInUndecidedFight(entry, username);

    // Settling can finish or fail the run on its own (last floor cleared, wipe).
    const run = entry.dungeonRun;
    if (run) {
      if (entry.members.size > 1) this.announceRunEnded(entry, run, 'party');
      else this.announceLeft(entry, run);
    }
    entry.members.delete(username);
    this.clearRetreatHold(partyId);

    if (entry.members.size === 0) {
      this.destroyEntry(partyId);
      return;
    }
    if (!wasInRun && !wasFighting) return;
    if (run) this.exitDungeon(entry, this.resolveEntranceTile(entry));
    entry.battleTimer.restartBattle();
    for (const m of entry.members) this.broadcastToMember(m);
  }

  /** Restart the current battle for a party (e.g., after a member changes class). */
  restartBattle(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    this.clearRetreatHold(partyId);
    entry.battleTimer.settlePendingResult();
    entry.battleTimer.restartBattle();
  }

  /** What a member's last fight still owes them and what they drank in it, while their session answers to the name it has there. */
  settleFight(partyId: string): void {
    this.settlePendingResult(partyId);
    const combat = this.entries.get(partyId)?.battleTimer.currentCombat;
    if (combat) this.settlePotions(combat);
  }

  /** Call once the member's session answers to the new name. A dungeon run goes on from its floor; an undecided fight starts over. */
  renameMember(partyId: string, oldUsername: string, newUsername: string): void {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(oldUsername)) return;
    const wasFighting = this.isInUndecidedFight(entry, oldUsername);
    renameInSet(entry.members, oldUsername, newUsername);
    if (entry.boss) renameInList(entry.boss.unpaid, oldUsername, newUsername);
    const { runGauge, battle } = entry;
    if (runGauge) {
      for (const tally of [runGauge.xp, runGauge.loot, runGauge.damage.dealt, runGauge.damage.taken]) renameMapKey<unknown>(tally, oldUsername, newUsername);
    }
    const combat = entry.battleTimer.currentCombat;
    for (const fighter of [...(combat ? humansIn(combat) : []), ...(battle?.players.filter(p => !p.isHenchman) ?? [])]) {
      renameFields(fighter, ['username'], oldUsername, newUsername);
    }
    const roguelike = entry.dungeonRun?.roguelike;
    if (roguelike) {
      renameRecordKey(roguelike.pot, oldUsername, newUsername);
      if (roguelike.offer) renameRecordKey(roguelike.offer.votes, oldUsername, newUsername);
    }
    entry.gauge = undefined;
    entry.partyFog = undefined;
    if (!wasFighting) return;
    entry.pendingRetreat = undefined;
    this.cancelLiveForecast(entry);
    entry.battleTimer.restartBattle();
  }

  /** Pay a fight that has ended but is still in its kill beat, now rather than when the beat is over. */
  settlePendingResult(partyId: string): void {
    this.entries.get(partyId)?.battleTimer.settlePendingResult();
  }

  /**
   * Let auto-retreat act again: a player moved the party, its roster changed, or the owner changed the
   * setting. A retreat already scheduled for this fight is called off.
   */
  clearRetreatHold(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    entry.retreatHold = undefined;
    entry.recentSkips = [];
    entry.pendingRetreat = undefined;
    entry.doorStep = undefined;
    entry.battleTimer.cancelRetreat();
  }

  /** Whether the party may Run right now (overworld fight, far enough in, not already won or lost). */
  canEscape(partyId: string): boolean {
    const entry = this.entries.get(partyId);
    if (!entry || entry.dungeonRun) return false;
    return entry.battleTimer.canEscape();
  }

  /**
   * Call after hiring or dismissing henchmen. Overworld combat restarts around the new
   * roster; inside a dungeon the fight carries on and any `joined` hire waits at the entrance.
   */
  henchmenChanged(partyId: string, joined: readonly HiredHenchman[] = []): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    if (entry.dungeonRun) {
      this.logHenchmen(entry, joined, name => `${name} waits at the dungeon entrance.`);
      return;
    }
    this.restartBattle(partyId);
  }

  /** Escape the current battle for a party. No rewards given. */
  escapeBattle(partyId: string): boolean {
    const entry = this.entries.get(partyId);
    if (!entry) return false;
    if (!this.canEscape(partyId)) return false;

    for (const m of entry.members) {
      const s = this.getSession(m);
      if (s) s.addLogEntry('Escaped the battle!', 'battle');
    }

    // Before leaving: a party that stays starts its next fight, and that fight's forecast, at once.
    this.cancelLiveForecast(entry);
    this.noteFightOutcome(entry, 'run');
    this.standDown(entry);
    entry.battleTimer.escapeBattle();

    for (const m of entry.members) {
      this.broadcastToMember(m);
    }
    return true;
  }

  /** The appearance this party lost to and waits out, as `occurrenceId` names it. */
  bossStoodDown(partyId: string): string | undefined {
    return this.entries.get(partyId)?.bossStoodDown;
  }

  /** The appearance this party is fighting right now, as `occurrenceId` names it. */
  bossFought(partyId: string): string | undefined {
    const boss = this.entries.get(partyId)?.boss;
    if (!boss) return undefined;
    const { schedule, startsAt, unpaid } = boss;
    return unpaid.some(username => this.getSession(username)?.hasClaimedBoss(schedule.id, startsAt) === false) ? appearanceId(boss) : undefined;
  }

  /** Use a combat scroll in the party's fight. `spend` runs once, only when it worked. Returns why it didn't. */
  useCombatScroll(partyId: string, battleId: number, use: CombatScrollUse, spend: () => void): CombatScrollRefusal | null {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(use.username)) return 'not_in_fight';
    if (entry.training) return 'easy_fight';
    const special = !!entry.dungeonRun || !!entry.boss;
    let refusal: CombatScrollRefusal | null = null;
    const live = entry.battleTimer.act(battleId, combat => {
      if (!combatScrollsWork(special, combat.monsters.map(m => ({ tier: m.tier, hp: m.currentHp, passive: m.passive })))) {
        refusal = 'easy_fight';
        return null;
      }
      const outcome = useCombatScroll(combat, use);
      if (!outcome.ok) {
        refusal = outcome.reason;
        return null;
      }
      spend();
      return outcome.tick;
    });
    return live ? refusal : 'over';
  }

  /** Sends the party back at the boss in its room, from its next fight. Returns why it can't. */
  challengeBoss(partyId: string): string | null {
    const entry = this.entries.get(partyId);
    if (!entry || entry.dungeonRun) return 'Leave the dungeon first.';
    const boss = this.bossAt(entry.serverParty.tile.id);
    if (!boss) return 'No boss is up in this room.';
    if (this.unpaidFor(entry, boss).length === 0) return `Everyone in your party has had their reward for ${boss.schedule.name}.`;
    entry.bossStoodDown = undefined;
    return null;
  }

  /** Destroy a party battle entry and stop its timers. A won-but-unshown fight is paid out first. */
  destroyEntry(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    entry.battleTimer.settlePendingResult();
    entry.battleTimer.destroy();
    if (entry.liveForecastTimer) clearTimeout(entry.liveForecastTimer);
    entry.liveForecastTimer = undefined;
    this.cancelLiveForecast(entry);
    this.entries.delete(partyId);
  }

  /** A full-snapshot combat message for a (re)connecting socket, or null when no fight is live. A viewer passes `flush: false`: flushing sends to the players. */
  buildCombatResync(partyId: string, { flush = true }: { flush?: boolean } = {}): ServerCombatMessage | null {
    const entry = this.entries.get(partyId);
    const timer = entry?.battleTimer;
    const combat = timer?.currentCombat;
    if (!timer || !combat || !timer.isLive) return null;
    if (flush) timer.flushPending();
    return {
      type: 'combat',
      battleId: timer.battleId,
      snapshot: withLooks(buildClientCombatSnapshot(combat, timer.battleId, true), entry.looks),
      events: [],
      log: timer.recentLog,
      logKinds: timer.recentLogKinds,
    };
  }

  /** Handle a col/row move, which old tabs send: a walk within the party's area. Returns the unmet requirement if the path is gated. */
  handleMove(partyId: string, col: number, row: number): MoveResult {
    const entry = this.entries.get(partyId);
    if (!entry) return { success: false, reason: 'no_party' };
    if (entry.dungeonRun) return { success: false, reason: 'in_dungeon' };

    const coord = offsetToCube({ col, row });
    const tile = this.grids.getOrThrow(entry.serverParty.currentMapId).getTile(coord);
    if (!tile || !tile.isTraversable) return { success: false, reason: 'not_walkable' };
    return this.walkTo(entry, tile);
  }

  /**
   * Send the party to any room by id: a walk within its area, else a route through doors, maybe across maps.
   * A route with a warning not in `accept` changes nothing and asks first. See docs/architecture/content.md → Routes through doors.
   */
  handleMoveToRoom(partyId: string, tileId: string, accept: readonly RouteWarningKind[] = [], opts: RouteOptions = {}): RoomMoveResult {
    const entry = this.entries.get(partyId);
    if (!entry) return { success: false, reason: 'no_party' };
    if (entry.dungeonRun) return { success: false, reason: 'in_dungeon' };

    const index = routeIndexOf(this.content);
    const mapId = index.mapOf(tileId);
    const target = mapId ? this.grids.get(mapId)?.getTileById(tileId) : undefined;
    if (!mapId || !target) return { success: false, reason: 'gone' };
    if (!target.isTraversable) return { success: false, reason: 'not_walkable' };

    const party = entry.serverParty;
    const hereArea = index.areaOf(party.tile.id);
    // A room that can't be walked into has no area: only a walk leaves it, as a col/row move does.
    if (mapId === party.currentMapId && (hereArea === undefined || hereArea === index.areaOf(target.id))) {
      return this.walkTo(entry, target);
    }

    const plan = this.planRoute(entry, target, opts);
    if (!plan.ok) return { success: false, ...plan.refusal };
    if (plan.warnings.some(w => !accept.includes(w.kind))) return { success: false, confirm: plan.warnings };
    party.setRoute(plan.firstLeg, plan.route);
    this.afterOrder(entry);
    return { success: true };
  }

  /**
   * Stop where the party is now. A move to the room the client last saw would walk it back
   * when it has already stepped on.
   */
  stopTravel(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry || entry.dungeonRun) return;
    entry.serverParty.clearDestination();
    this.clearRetreatHold(partyId);
    entry.battleTimer.syncAutoRun();
    for (const m of entry.members) {
      this.broadcastToMember(m);
    }
  }

  /**
   * What would stop the party going to a room, or through a door of the room it stands in, as `viewer` sees it;
   * null when nothing would. Changes nothing. See docs/architecture/content.md → Lock info.
   */
  inspectLock(partyId: string, target: LockTarget, viewer: string): RoomLockInfo | null {
    const entry = this.entries.get(partyId);
    if (!entry || entry.dungeonRun) return null;
    const failure = target.kind === 'door' ? this.doorTargetFailure(entry, target) : this.roomTargetFailure(entry, target.tileId);
    if (failure === 'unreachable') return { roomId: target.tileId, unreachable: true, requirements: [] };
    return failure ? this.describeLock(entry, failure, viewer) : null;
  }

  /** The lock card for a refused order, from the room or door its failure names. */
  lockForRefusal(partyId: string, failure: RoomEntryFailure, viewer: string): RoomLockInfo | null {
    const entry = this.entries.get(partyId);
    return entry ? this.describeLock(entry, failure, viewer) : null;
  }

  /**
   * Travel through the transition on the party's current room to its linked
   * (mapId, tileId): swap the party's grid + position, reveal the arrival area
   * for every member, and start a fresh battle on the new map.
   */
  enterTransition(partyId: string, targetTileId: string): { success: true } | { success: false; error: string; blocked?: RoomEntryFailure } {
    const entry = this.entries.get(partyId);
    if (!entry) return { success: false, error: moveRefusalText('no_party') };
    entry.battleTimer.settlePendingResult();
    if (entry.dungeonRun) return { success: false, error: moveRefusalText('in_dungeon') };

    const fromDef = this.content.getTileById(entry.serverParty.tile.id);
    // The current room must actually offer a transition to the requested target.
    const link = fromDef?.transitions?.find(t => t.tileId === targetTileId);
    if (!link) return { success: false, error: 'Nothing to enter here.' };

    const destGrid = this.grids.get(link.mapId);
    const destDef = this.content.getTileById(link.tileId);
    if (!destGrid || !destDef || destDef.mapId !== link.mapId) {
      return { success: false, error: 'That passage leads nowhere right now.' };
    }

    let destTile = destGrid.getTileById(link.tileId);
    if (!destTile) {
      // Defensive: tile exists in content but not the grid — fall back to the map's start tile.
      const meta = this.content.getWorld().maps.find(m => m.id === link.mapId);
      if (meta) destTile = destGrid.getTile(offsetToCube(meta.startTile));
      if (!destTile) return { success: false, error: 'That passage leads nowhere right now.' };
    }

    // A transition is a door into a room: the link's own gate and the
    // destination room's gate both apply.
    const failure = this.checkRoomEntry(entry.members, link.entryRequirements)
      ?? this.checkRoomEntry(entry.members, destTile.entryRequirements);
    if (failure) {
      const blocked: RoomEntryFailure = { ...failure, roomId: entry.serverParty.tile.id, door: true, doorTileId: link.tileId };
      return { success: false, error: blocked.reason, blocked };
    }

    const fromTileId = entry.serverParty.tile.id;
    entry.serverParty.switchMap(destGrid, destTile, link.mapId);
    this.afterDoorCrossing(entry, link, fromTileId, destTile, destDef.name);

    // New map → fresh encounter.
    entry.battleTimer.restartBattle();
    for (const m of entry.members) this.broadcastToMember(m);
    return { success: true };
  }

  /**
   * Take the whole party to a room every member has found and may enter, by town portal, waypoint or teleport rune.
   * `onLeave` runs once nothing can refuse the trip any more, before the party moves.
   */
  portalTo(partyId: string, tileId: string, onLeave: () => void, jump: PartyJump = TOWN_PORTAL_JUMP): PortalResult {
    const entry = this.entries.get(partyId);
    if (!entry) return { success: false, error: moveRefusalText('no_party') };
    entry.battleTimer.settlePendingResult();
    if (entry.dungeonRun) return { success: false, error: moveRefusalText('in_dungeon') };
    const mapId = routeIndexOf(this.content).mapOf(tileId);
    const grid = mapId ? this.grids.get(mapId) : undefined;
    const tile = grid?.getTileById(tileId);
    if (!mapId || !grid || !tile?.isTraversable) return { success: false, error: moveRefusalText('gone') };
    if (tile.id === entry.serverParty.tile.id) return { success: false, error: 'Your party is already there.' };
    const refusal = jump.refusal?.();
    if (refusal) return { success: false, error: refusal };
    if (!this.foundByAll(entry.members, tile.id)) return { success: false, error: jump.notFound };
    const failure = this.checkRoomEntry(entry.members, tile.entryRequirements);
    if (failure) return { success: false, error: failure.reason };

    onLeave();
    this.clearRetreatHold(partyId);
    entry.doorArrival = undefined;
    entry.serverParty.switchMap(grid, tile, mapId);
    this.arrive(entry, mapId, tile, jump.arrived(this.roomName(tile)));
    entry.battleTimer.restartBattle();
    for (const m of entry.members) this.broadcastToMember(m);
    return { success: true };
  }

  /** The other waypoints `username` has visited; null unless the party stands at one outside a dungeon. */
  getWaypoints(partyId: string, username: string): ClientWaypoint[] | null {
    const entry = this.entries.get(partyId);
    const costs = waypointsOf(this.content);
    if (costs.size === 0 || !entry || entry.dungeonRun || !costs.has(entry.serverParty.tile.id)) return null;
    const viewer = this.getSession(username);
    const index = routeIndexOf(this.content);
    const list: ClientWaypoint[] = [];
    for (const [roomId, cost] of costs) {
      if (roomId === entry.serverParty.tile.id || !viewer?.hasFoundWaypoint(roomId)) continue;
      const waitingOn = [...entry.members].filter(m => !this.hasVisitedWaypoint(m, roomId));
      const mapId = index.mapOf(roomId);
      const room = mapId ? this.grids.get(mapId)?.getTileById(roomId) : undefined;
      const locked = this.checkRoomEntry(entry.members, room?.entryRequirements) !== null;
      list.push({ roomId, cost, ...(waitingOn.length > 0 ? { waitingOn } : {}), ...(locked ? { locked: true as const } : {}) });
    }
    return list;
  }

  /** Why the party can't take `payer`'s trip between waypoints from where it stands now, or null. */
  waypointRefusal(partyId: string, roomId: string, payer: PlayerSession): string | null {
    const entry = this.entries.get(partyId);
    if (!entry) return moveRefusalText('no_party');
    const costs = waypointsOf(this.content);
    if (!costs.has(entry.serverParty.tile.id)) return 'Your party has to stand at a waypoint first.';
    const cost = costs.get(roomId);
    if (cost === undefined) return 'There is no waypoint there.';
    if (!this.hasVisitedWaypoint(payer.username, roomId)) return "You haven't visited that waypoint yet.";
    const waitingOn = [...entry.members].filter(m => !this.hasVisitedWaypoint(m, roomId));
    if (waitingOn.length > 0) return `${waitingOn.join(', ')} ${waitingOn.length === 1 ? "hasn't" : "haven't"} visited that waypoint yet.`;
    if (payer.getGold() < cost) return `You need ${cost.toLocaleString('en-US')} gold for that trip.`;
    return null;
  }

  private hasVisitedWaypoint(username: string, roomId: string): boolean {
    const session = this.getSession(username);
    return !!session && session.hasFoundWaypoint(roomId) && session.isTileIdUnlocked(roomId);
  }

  /** What every way through a door shares. Never restarts the fight or broadcasts: the door step runs inside the battle loop. */
  private afterDoorCrossing(entry: PartyBattleEntry, link: MapTransitionLink, fromTileId: string, destTile: HexTile, destName: string): void {
    entry.doorArrival = { at: Date.now(), fromTileId, tileId: destTile.id };
    this.arrive(entry, link.mapId, destTile, `Traveled to ${destName}.`);
  }

  private arrive(entry: PartyBattleEntry, mapId: string, destTile: HexTile, logLine: string): void {
    this.announceHenchmenLeft(entry, this.dismissHenchmenOffMap(entry.partyId, mapId));
    const quests = this.content.getQuestCatalog();
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session) continue;
      session.switchMapGrid(destTile);
      session.addLogEntry(logLine, 'move');
      session.quests.applyVisit(destTile.id, quests);
      session.noteWaypoint(destTile.id);
    }
    this.onMembersMoved?.(entry.members);
  }

  private announceHenchmenLeft(entry: PartyBattleEntry, dismissed: HiredHenchman[]): void {
    this.logHenchmen(entry, dismissed, name => `${name} parts ways with the party.`);
  }

  /** One combat-log line per hire, sent to every member. */
  private logHenchmen(entry: PartyBattleEntry, hires: readonly HiredHenchman[], line: (name: string) => string): void {
    for (const hired of hires) {
      const text = line(this.content.getHenchman(hired.henchmanId)?.name ?? 'Your henchman');
      for (const username of entry.members) {
        this.getSession(username)?.addLogEntry(text, 'notice');
      }
    }
  }

  /**
   * Per-member facts for the shared room-entry validator. A member with no live
   * session satisfies nothing — the same conservative rule the item gate has
   * always applied.
   */
  private buildMemberInfos(members: ReadonlySet<string>): RoomEntryMemberInfo[] {
    const infos: RoomEntryMemberInfo[] = [];
    for (const username of members) {
      const session = this.getSession(username);
      if (!session) {
        infos.push({ username, level: 0, equippedItemIds: new Set(), completedQuestIds: new Set() });
        continue;
      }
      infos.push({
        ...this.guildSeat(username),
        username,
        level: session.getLevel(),
        equippedItemIds: session.getEquippedBaseIds(),
        completedQuestIds: session.quests.getCompletedQuestIds(),
      });
    }
    return infos;
  }

  private guildSeat(username: string): Pick<RoomEntryMemberInfo, 'guild' | 'owner'> {
    const guild = this.guildOf(username);
    return { ...(guild ? { guild } : {}), ...(this.isPartyOwner(username) ? { owner: true as const } : {}) };
  }

  private hostGuildId(members: Iterable<string>): string | undefined {
    return hostGuildOf([...members].map(username => this.guildSeat(username)))?.id;
  }

  /** Content-backed display names so gate rejections read as player-facing prose. */
  private roomLabels(): RoomEntryLabels {
    return {
      itemName: id => this.content.getItem(id)?.name,
      questName: id => this.content.getQuest(id)?.name,
    };
  }

  /**
   * Whether this party satisfies a room's entry requirements. Used after a
   * content change to find parties standing in a room that just became gated.
   */
  checkPartyRoomEntry(partyId: string, tile: HexTile): RoomEntryFailure | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    return this.checkRoomEntry(entry.members, tile.entryRequirements);
  }

  /** Evaluate one gate against a party. Returns the unmet requirement, or null. */
  private checkRoomEntry(members: ReadonlySet<string>, reqs: RoomGate | undefined): RoomEntryFailure | null {
    if (!reqs) return null;
    return validateRoomEntry(reqs, this.buildMemberInfos(members), this.roomLabels());
  }

  private computePartyFog(
    mapId: string,
    members: readonly { username: string; session: PlayerSession | undefined }[],
  ): Map<string, string[]> {
    const byMember = new Map<string, string[]>(members.map(m => [m.username, []]));
    const grid = this.grids.get(mapId);
    if (!grid) return byMember;
    for (const tile of grid.getAllTiles()) {
      if (!tile.isTraversable) continue;
      const found = members.filter(m => m.session?.isTileIdUnlocked(tile.id));
      if (found.length === 0 || found.length === members.length) continue;
      for (const m of found) byMember.get(m.username)!.push(tile.id);
    }
    return byMember;
  }

  hasPartyFound(partyId: string, tileId: string): boolean {
    const members = this.getMembers(partyId);
    return !!members && this.foundByAll(members, tileId);
  }

  /** Whether every member, offline ones included, has found the room: a party walks into fog only by winning first. */
  private foundByAll(members: ReadonlySet<string>, tileId: string): boolean {
    for (const m of members) {
      if (!this.getSession(m)?.isTileIdUnlocked(tileId)) return false;
    }
    return true;
  }

  /**
   * Check every room in the party's queued path against its entry
   * requirements. All members must satisfy every gate. Member info is built
   * once and reused across the path.
   */
  private validatePathRequirements(entry: PartyBattleEntry): RoomEntryFailure | null {
    const path = entry.serverParty.remainingPath;
    if (!path.some(tile => tile.entryRequirements)) return null;

    const infos = this.buildMemberInfos(entry.members);
    const labels = this.roomLabels();
    for (const tile of path) {
      const failure = validateRoomEntry(tile.entryRequirements, infos, labels);
      if (failure) return { ...failure, roomId: tile.id };
    }
    return null;
  }

  /** A walk within the party's map. A refused walk puts back the queue and any door route. */
  private walkTo(entry: PartyBattleEntry, tile: HexTile): MoveResult {
    const previous = entry.serverParty.routeSnapshot();
    if (!entry.serverParty.setDestination(tile)) return { success: false, reason: 'no_route' };

    const blocked = this.validatePathRequirements(entry);
    if (blocked) {
      entry.serverParty.restoreRoute(previous);
      return { success: false, blocked: blocked.roomId === tile.id ? blocked : { ...blocked, onRoute: true } };
    }
    this.afterOrder(entry);
    return { success: true };
  }

  private afterOrder(entry: PartyBattleEntry): void {
    this.clearRetreatHold(entry.partyId);
    entry.battleTimer.syncAutoRun();
    for (const m of entry.members) this.broadcastToMember(m);
  }

  /**
   * The doors and legs from the party's room to `target`, with what to ask first, or why there is no way. Changes nothing.
   * Doors count once some member, offline ones included, has found their room.
   */
  private planRoute(entry: PartyBattleEntry, target: HexTile, opts: RouteOptions = {}): RoutePlan {
    const index = routeIndexOf(this.content);
    const party = entry.serverParty;
    const here = party.tile;
    const targetMapId = index.mapOf(target.id);
    const infos = this.buildMemberInfos(entry.members);
    const labels = this.roomLabels();
    const sessions = [...entry.members].map(m => this.getSession(m)).filter((s): s is PlayerSession => !!s);
    const found = (tileId: string) => sessions.some(s => s.isTileIdUnlocked(tileId));
    const arrival = (door: RouteDoor) => this.grids.get(door.toMapId)?.getTileById(door.toTileId);
    const doorFailure = (door: RouteDoor): RoomEntryFailure | null => {
      const linkFailure = validateRoomEntry(door.link.entryRequirements, infos, labels);
      const failure = linkFailure ?? validateRoomEntry(arrival(door)?.entryRequirements, infos, labels);
      if (!failure) return null;
      if (!linkFailure && door.toTileId === target.id) return { ...failure, roomId: target.id };
      return { ...failure, roomId: door.fromTileId, onRoute: true, door: true, doorTileId: door.toTileId };
    };
    const usable = (door: RouteDoor) => (opts.throughFog || found(door.fromTileId)) && !!arrival(door);
    const noRoute: RoutePlan = { ok: false, refusal: { reason: 'no_route' } };
    if (!targetMapId) return noRoute;

    const doors = planRouteDoors(index, here.id, target.id, door => usable(door) && !doorFailure(door));
    if (!doors) return this.lockedDoorOnTheWay(planRouteDoors(index, here.id, target.id, usable), doorFailure, found) ?? noRoute;

    const legs: HexTile[][] = [];
    let from = here;
    for (let k = 0; k <= doors.length; k++) {
      const door: RouteDoor | undefined = doors[k];
      const grid = this.grids.get(door?.fromMapId ?? targetMapId);
      const to = door ? grid?.getTileById(door.fromTileId) : target;
      const path = grid && to ? new HexPathfinder(grid).findPath(from.coord, to.coord) : null;
      if (!path) return noRoute;
      legs.push(path.slice(1));
      if (!door) break;
      const next = arrival(door);
      if (!next) return noRoute;
      from = next;
    }

    for (const tile of legs.flat()) {
      const failure = validateRoomEntry(tile.entryRequirements, infos, labels);
      if (!failure) continue;
      if (tile.id === target.id) return { ok: false, refusal: { blocked: { ...failure, roomId: tile.id } } };
      const name = found(tile.id) ? this.roomName(tile) : 'a room on the way';
      const reason = `The way there passes ${name}. ${failure.reason}`;
      return { ok: false, refusal: { blocked: { ...failure, reason, roomId: tile.id, onRoute: true } } };
    }

    const warnings: RouteWarning[] = [];
    const hires = this.getPartyHenchmen(entry.partyId);
    if (hires.length > 0 && doors.some(d => d.toMapId !== d.fromMapId)) {
      warnings.push({
        kind: 'hires_leave',
        names: hires.map(h => this.content.getHenchman(h.henchmanId)?.name ?? 'Your henchman'),
        mapName: this.mapName(party.currentMapId),
      });
    }
    const routeRooms = new Set([here.id, ...doors.map(d => d.toTileId), ...legs.flat().map(t => t.id)]);
    const back = planRouteDoors(index, target.id, here.id, door =>
      (found(door.fromTileId) || routeRooms.has(door.fromTileId)) && !!arrival(door) && !doorFailure(door));
    if (!back) warnings.push({ kind: 'no_way_back' });

    return {
      ok: true,
      firstLeg: legs[0],
      route: {
        destinationId: target.id,
        destinationMapId: targetMapId,
        doors: doors.map(d => ({ fromTileId: d.fromTileId, toTileId: d.toTileId, toMapId: d.toMapId })),
        legLengths: legs.slice(1).map(leg => leg.length),
      },
      warnings,
    };
  }

  /** The first door on the only route that is locked, as a refusal naming its room. */
  private lockedDoorOnTheWay(
    doors: RouteDoor[] | null,
    doorFailure: (door: RouteDoor) => RoomEntryFailure | null,
    found: (tileId: string) => boolean,
  ): RoutePlan | null {
    for (const door of doors ?? []) {
      const failure = doorFailure(door);
      if (!failure) continue;
      if (!failure.onRoute) return { ok: false, refusal: { blocked: failure } };
      const where = found(door.fromTileId) ? ` in ${this.roomNameById(door.fromTileId)}` : '';
      const reason = `The way there passes a locked door${where}. ${failure.reason}`;
      return { ok: false, refusal: { blocked: { ...failure, reason } } };
    }
    return null;
  }

  /** A dry run of the order a move by room id would give: its gate refusal, no way there at all, or null. */
  private roomTargetFailure(entry: PartyBattleEntry, tileId: string, opts: RouteOptions = {}): RoomEntryFailure | 'unreachable' | null {
    const index = routeIndexOf(this.content);
    const target = this.tileById(tileId);
    if (!target?.isTraversable) return null;
    const party = entry.serverParty;
    const hereArea = index.areaOf(party.tile.id);
    if (index.mapOf(tileId) === party.currentMapId && (hereArea === undefined || hereArea === index.areaOf(tileId))) {
      const path = new HexPathfinder(this.grids.getOrThrow(party.currentMapId)).findPath(party.tile.coord, target.coord);
      if (!path) return 'unreachable';
      const infos = this.buildMemberInfos(entry.members);
      const labels = this.roomLabels();
      for (const tile of path.slice(1)) {
        const failure = validateRoomEntry(tile.entryRequirements, infos, labels);
        if (!failure) continue;
        if (tile.id === tileId) return { ...failure, roomId: tile.id };
        const found = [...entry.members].some(m => this.getSession(m)?.isTileIdUnlocked(tile.id));
        const reason = `The way there passes ${found ? this.roomName(tile) : 'a room on the way'}. ${failure.reason}`;
        return { ...failure, reason, roomId: tile.id, onRoute: true };
      }
      return null;
    }
    const plan = this.planRoute(entry, target, opts);
    if (plan.ok) return null;
    return plan.refusal.blocked ?? 'unreachable';
  }

  /** Only a door of the party's own room is answered. */
  private doorTargetFailure(entry: PartyBattleEntry, target: Extract<LockTarget, { kind: 'door' }>): RoomEntryFailure | null {
    if (target.fromTileId !== entry.serverParty.tile.id) return null;
    const link = this.content.getTileById(target.fromTileId)?.transitions?.find(t => t.tileId === target.tileId);
    if (!link) return null;
    const failure = this.checkRoomEntry(entry.members, link.entryRequirements)
      ?? this.checkRoomEntry(entry.members, this.tileById(link.tileId)?.entryRequirements);
    return failure ? { ...failure, roomId: target.fromTileId, door: true, doorTileId: target.tileId } : null;
  }

  private describeLock(entry: PartyBattleEntry, failure: RoomEntryFailure, viewer: string): RoomLockInfo | null {
    const roomId = failure.roomId;
    if (!roomId) return null;
    const gates = failure.door ? this.doorGates(roomId, failure.doorTileId) : [this.tileById(roomId)?.entryRequirements];
    const viewerSession = this.getSession(viewer);
    const requirements = lockRequirements(gates, this.lockMembers(entry), this.roomLabels(), this.content, viewerSession?.getLevel() ?? 0);
    if (requirements.length === 0) return null;
    return {
      roomId,
      ...(viewerSession?.isTileIdUnlocked(roomId) ? { roomName: this.roomNameById(roomId) } : {}),
      ...(failure.onRoute ? { onRoute: true as const } : {}),
      ...(failure.door ? { door: true as const, doorTileId: failure.doorTileId } : {}),
      requirements,
    };
  }

  /** A door's own gate, then the gate of the room behind it. */
  private doorGates(fromTileId: string, toTileId: string | undefined): (RoomGate | undefined)[] {
    const link = this.content.getTileById(fromTileId)?.transitions?.find(t => t.tileId === toTileId);
    if (!link) return [];
    return [link.entryRequirements, this.tileById(link.tileId)?.entryRequirements];
  }

  private lockMembers(entry: PartyBattleEntry): LockMemberFacts[] {
    const infos = this.buildMemberInfos(entry.members);
    return infos.map(info => ({ info, session: this.getSession(info.username) }));
  }

  private tileById(tileId: string): HexTile | undefined {
    const mapId = routeIndexOf(this.content).mapOf(tileId);
    return mapId ? this.grids.get(mapId)?.getTileById(tileId) : undefined;
  }

  /** The battle loop's door step: cross the route's next door if it is still there and still open, else stop here. */
  private takeRouteDoor(partyId: string): boolean {
    const entry = this.entries.get(partyId);
    if (!entry) return false;
    const party = entry.serverParty;
    const route = party.plannedRoute;
    if (!party.doorStepDue || !route) {
      party.clearDestination();
      return false;
    }

    const step = route.doors[0];
    const door = routeIndexOf(this.content).doorsFrom(party.tile.id).find(d => d.toTileId === step.toTileId);
    const destGrid = door && door.toMapId === step.toMapId ? this.grids.get(door.toMapId) : undefined;
    const arrival = destGrid?.getTileById(step.toTileId);
    if (!door || !destGrid || !arrival) return this.stopRoute(entry, ROUTE_CHANGED);

    const infos = this.buildMemberInfos(entry.members);
    const labels = this.roomLabels();
    const gate = validateRoomEntry(door.link.entryRequirements, infos, labels)
      ?? validateRoomEntry(arrival.entryRequirements, infos, labels);
    if (gate) return this.stopRoute(entry, gate.reason);

    const nextStop = destGrid.getTileById(route.doors[1]?.fromTileId ?? route.destinationId);
    const path = nextStop ? new HexPathfinder(destGrid).findPath(arrival.coord, nextStop.coord) : null;
    if (!path) return this.stopRoute(entry, ROUTE_CHANGED);
    const leg = path.slice(1);
    for (const tile of leg) {
      const failure = validateRoomEntry(tile.entryRequirements, infos, labels);
      if (failure) return this.stopRoute(entry, failure.reason);
    }

    party.crossDoor(destGrid, arrival, door.toMapId, leg);
    this.afterDoorCrossing(entry, door.link, door.fromTileId, arrival, this.roomNameById(arrival.id));
    return true;
  }

  /** The party fights on in the room it stands in, with a journal line and a recap entry. */
  private stopRoute(entry: PartyBattleEntry, reason: string): false {
    entry.serverParty.clearDestination();
    const room = this.roomName(entry.serverParty.tile);
    for (const m of entry.members) this.getSession(m)?.addLogEntry(`Your party stopped at ${room}: ${reason}`, 'move');
    this.recordRouteStopped(entry.partyId, room);
    return false;
  }

  /** The saved route as it can still be walked, with its legs measured afresh; null when anything on it changed. */
  private checkSavedRoute(entry: PartyBattleEntry, saved: SavedPartyRoute): PartyRoute | null {
    if (typeof saved?.destinationId !== 'string' || !Array.isArray(saved.doors) || saved.doors.length === 0) return null;
    const index = routeIndexOf(this.content);
    const party = entry.serverParty;
    const destMapId = index.mapOf(saved.destinationId);
    const destination = destMapId ? this.grids.get(destMapId)?.getTileById(saved.destinationId) : undefined;
    if (!destMapId || !destination) return null;

    const queue = party.remainingPath;
    const startId = (queue[queue.length - 1] ?? party.tile).id;
    if (saved.doors[0]?.fromTileId !== startId) return null;

    const doors: PartyRoute['doors'] = [];
    const legLengths: number[] = [];
    for (let k = 0; k < saved.doors.length; k++) {
      const step = saved.doors[k];
      const door = typeof step?.fromTileId === 'string'
        ? index.doorsFrom(step.fromTileId).find(d => d.toTileId === step.toTileId)
        : undefined;
      const grid = door ? this.grids.get(door.toMapId) : undefined;
      const arrival = grid?.getTileById(door?.toTileId ?? '');
      if (!door || !grid || !arrival) return null;
      const nextId = saved.doors[k + 1]?.fromTileId ?? saved.destinationId;
      if (index.areaOf(door.toTileId) !== index.areaOf(nextId)) return null;
      const nextStop = grid.getTileById(nextId);
      const path = nextStop ? new HexPathfinder(grid).findPath(arrival.coord, nextStop.coord) : null;
      if (!path) return null;
      doors.push({ fromTileId: door.fromTileId, toTileId: door.toTileId, toMapId: door.toMapId });
      legLengths.push(path.length - 1);
    }
    return { destinationId: saved.destinationId, destinationMapId: destMapId, doors, legLengths };
  }

  private roomNameById(tileId: string): string {
    const def = this.content.getTileById(tileId);
    if (def?.name) return def.name;
    return (def && getZone(def.zone, this.content.getAllZones())?.displayName) || 'a room';
  }

  private mapName(mapId: string): string {
    return this.content.getWorld().maps.find(m => m.id === mapId)?.name || mapId;
  }

  /** Get the party's current position. */
  getPosition(partyId: string): { col: number; row: number } | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    return cubeToOffset(entry.serverParty.position);
  }

  /** Get the party's current tile. */
  getTile(partyId: string): HexTile | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    return entry.serverParty.tile;
  }

  /** Get the party's remaining movement path. */
  getPath(partyId: string): HexTile[] {
    const entry = this.entries.get(partyId);
    if (!entry) return [];
    return entry.serverParty.remainingPath;
  }

  /** Get zone string for the party's current tile. */
  getZone(partyId: string): string | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    return entry.serverParty.tile.zone;
  }

  /** Get the ServerPartyState for the state message. */
  getPartyState(partyId: string): ServerPartyState | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    return entry.serverParty.toJSON();
  }

  /** Get the ServerBattleState for the state message. */
  getBattleState(partyId: string): ServerBattleState | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;

    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    const regroupMs = timer.regroupRemainingMs;
    const autoRunLeaveMs = timer.autoRunLeaveMs;
    return {
      state: timer.currentState,
      result: timer.lastResult,
      visual: timer.visual,
      duration: timer.currentDuration,
      ...(regroupMs > 0 && !timer.isLive ? { regroupMs } : {}),
      ...(timer.autoRunWalking ? { autoRunWalking: true } : {}),
      ...(autoRunLeaveMs !== undefined ? { autoRunLeaveMs } : {}),
      ...(timer.isRecovering ? { recovering: true } : {}),
      ...(entry.boss ? { timedBoss: true as const } : {}),
      combat: combat ? withLooks(buildClientCombatSnapshot(combat, timer.battleId, true), entry.looks) : undefined,
    };
  }

  /** Get movement save data for a party (used for PlayerSession save). */
  getMovementSaveData(partyId: string): {
    position: { col: number; row: number };
    mapId: string;
    target: { col: number; row: number } | null;
    movementQueue: { col: number; row: number }[];
    route?: SavedPartyRoute;
  } | null {
    const entry = this.entries.get(partyId);
    if (!entry) return null;
    const json = entry.serverParty.toJSON();
    return {
      position: { col: json.col, row: json.row },
      mapId: entry.serverParty.currentMapId,
      target: json.targetCol !== undefined && json.targetRow !== undefined
        ? { col: json.targetCol, row: json.targetRow }
        : null,
      movementQueue: json.path,
      route: entry.serverParty.routeSave(),
    };
  }

  /**
   * Put back a saved door route after a restart, once the party's queue is restored. Kept only if every door,
   * arrival room and leg is still there; otherwise the party walks its queue and stops, and the recap says so.
   */
  restoreRoute(partyId: string, saved: SavedPartyRoute | undefined): void {
    const entry = this.entries.get(partyId);
    if (!saved || !entry || entry.dungeonRun) return;
    const route = this.checkSavedRoute(entry, saved);
    if (route) {
      entry.serverParty.restoreSavedRoute(route);
      return;
    }
    const queue = entry.serverParty.remainingPath;
    this.recordRouteStopped(partyId, this.roomName(queue[queue.length - 1] ?? entry.serverParty.tile));
  }

  /** Get the map the party is currently on. */
  getMapId(partyId: string): string | null {
    return this.entries.get(partyId)?.serverParty.currentMapId ?? null;
  }

  /** Whether two parties stand in the same room, on the same map, and in the same copy of a guild hall. */
  isSameRoom(partyIdA: string, partyIdB: string): boolean {
    return this.onSameTile(partyIdA, partyIdB) && this.roomInstance(partyIdA) === this.roomInstance(partyIdB);
  }

  private onSameTile(partyIdA: string, partyIdB: string): boolean {
    const a = this.entries.get(partyIdA)?.serverParty;
    const b = this.entries.get(partyIdB)?.serverParty;
    return !!a && !!b && a.currentMapId === b.currentMapId && a.tile.id === b.tile.id;
  }

  /**
   * Which copy of its room a party stands in: '' outside guild halls, else the id of the guild whose hall it is.
   * A party that lost its right to be there shares its copy with nobody until it is moved. See docs/architecture/social.md → Guild halls.
   */
  roomInstance(partyId: string): string {
    const entry = this.entries.get(partyId);
    if (!entry?.serverParty.tile.isGuildHall) return '';
    return this.hostGuildId(entry.members) ?? `party:${partyId}`;
  }

  /** Whether `username` can join `toPartyId` from where they stand. An ally in their own guild's copy of a hall can. */
  canJoinHere(username: string, fromPartyId: string, toPartyId: string): boolean {
    return this.onSameTile(fromPartyId, toPartyId) && this.fitsInHallOf(username, toPartyId);
  }

  /** Whether the hall a party stands in would still be its guild's with `username` in the party. True outside halls. */
  fitsInHallOf(username: string, partyId: string): boolean {
    const entry = this.entries.get(partyId);
    if (!entry?.serverParty.tile.isGuildHall) return true;
    return this.hostGuildId([...entry.members, username]) === this.roomInstance(partyId);
  }

  /** Whether `partyId`, walking into the hall `targetPartyId` stands in, would find it there. True outside halls. */
  reachesHallOf(partyId: string, targetPartyId: string): boolean {
    const target = this.entries.get(targetPartyId);
    if (!target?.serverParty.tile.isGuildHall) return true;
    return this.hostGuildId(this.entries.get(partyId)?.members ?? []) === this.roomInstance(targetPartyId);
  }

  /** The parties standing in a guild hall they may no longer be in. Stops every route that leads through such a hall. */
  partiesShutOut(): string[] {
    const shutOut: string[] = [];
    for (const [partyId, entry] of this.entries) {
      const { tile, remainingPath } = entry.serverParty;
      if (tile.isGuildHall && this.checkRoomEntry(entry.members, tile.entryRequirements)) {
        shutOut.push(partyId);
        continue;
      }
      const shut = remainingPath.filter(next => next.isGuildHall).map(next => this.checkRoomEntry(entry.members, next.entryRequirements)).find(failure => failure);
      if (!shut) continue;
      this.stopRoute(entry, shut.reason);
      for (const m of entry.members) this.broadcastToMember(m);
    }
    return shutOut;
  }

  /** Get all party IDs. */
  getAllPartyIds(): string[] {
    return Array.from(this.entries.keys());
  }

  /** Get members of a party. */
  getMembers(partyId: string): Set<string> | undefined {
    return this.entries.get(partyId)?.members;
  }

  /** Relocate a party to a new tile, restarting its battle. */
  relocateParty(partyId: string, newTile: HexTile, mapId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    entry.battleTimer.settlePendingResult();
    if (entry.dungeonRun) this.announceRunEnded(entry, entry.dungeonRun, 'world');
    if (entry.serverParty.currentMapId !== mapId) {
      // Relocation crosses to a different map (e.g. the party's map was deleted).
      entry.serverParty.switchMap(this.grids.getOrThrow(mapId), newTile, mapId);
      this.announceHenchmenLeft(entry, this.dismissHenchmenOffMap(partyId, mapId));
    } else {
      entry.serverParty.relocateTo(newTile);
    }
    // Keeping the run would leave the party movement-locked on the new room.
    this.endDungeonRun(entry);
    entry.battleTimer.restartBattle();
  }

  /**
   * After a grid rebuild, re-resolve all parties' tile references against their
   * own map. The grid objects are the same but tiles inside them are new instances.
   * Parties whose map vanished are left for relocateDisplacedParties to handle.
   */
  refreshAllPartyTiles(grids: WorldGrids): void {
    for (const entry of this.entries.values()) {
      const grid = grids.get(entry.serverParty.currentMapId);
      if (!grid) continue;
      const pos = cubeToOffset(entry.serverParty.position);
      const coord = offsetToCube(pos);
      const freshTile = grid.getTile(coord);
      if (!freshTile) continue;
      const hadDoorRoute = entry.serverParty.plannedRoute !== null;
      entry.serverParty.relocateTo(freshTile);
      if (!hadDoorRoute) continue;
      const room = this.roomName(freshTile);
      for (const m of entry.members) this.getSession(m)?.addLogEntry(`The world changed, so your party stopped at ${room}.`, 'move');
      this.recordRouteStopped(entry.partyId, room);
    }
  }

  /** Recap hook for auto-retreat: counts the retreat for every member of the party. */
  recordRetreat(partyId: string, retreat: AwayRetreatEntry): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    for (const username of entry.members) this.getSession(username)?.recordRetreat(retreat);
  }

  /** Recap hook for a party whose queued route was abandoned (e.g. by an auto-retreat relocation). */
  recordRouteStopped(partyId: string, where: string): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    for (const username of entry.members) this.getSession(username)?.recordRouteStopped(where);
  }

  /** The party's fighters as the next battle would build them (members, then henchmen), or without the run's boons. No side effects. */
  buildPartyCombatants(partyId: string, withBoons = true): PartyCombatantInit[] {
    const entry = this.entries.get(partyId);
    if (!entry) return [];

    const players: PartyCombatantInit[] = [];
    const run = withBoons ? entry.dungeonRun : undefined;
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session?.hasCharacter()) continue;
      players.push(session.getCombatInfo(this.getGridPosition(partyId, username), this.roguelikes.bonusesFor(run, session.getClassName())));
    }

    return withHires(players, this.getPartyHenchmen(partyId), id => this.content.getHenchman(id), this.content.getAllSkills());
  }

  /** The weighted table a fight in this room rolls from: its own, else its zone's (empty → the fallback pack). */
  resolveEncounterTable(tileId: string, zoneId?: string): EncounterTableEntry[] {
    return this.encounterSource(tileId, zoneId).table;
  }

  /** Digest of the party's forecast inputs (`GamePartyInfo.forecastKey`); undefined without a forecaster. */
  forecastKey(partyId: string): string | undefined {
    // Re-entrant through getCombatInfo → social state when a member's grid slot is unknown.
    if (!this.forecaster || this.keyingParty) return undefined;
    this.keyingParty = true;
    try {
      const players = this.buildPartyCombatants(partyId);
      return players.length > 0 ? fightKey(players, this.conditions()) : undefined;
    } finally {
      this.keyingParty = false;
    }
  }

  /**
   * Answer a player's forecast request for a room on their map or a dungeon whose entrance they
   * have found. The reply echoes `target`; a queued job replies again when it finishes.
   */
  requestForecast(
    partyId: string,
    requester: string,
    target: ForecastRequestTarget,
    reply: (message: ServerForecastMessage) => void,
  ): void {
    const send = (status: ServerForecastMessage['status'], key = '', result: ForecastResult | null = null): void => {
      reply({ type: 'forecast', target, key, result, status });
    };
    const svc = this.forecaster;
    const entry = this.entries.get(partyId);
    const session = this.getSession(requester);
    if (!svc || !entry || !session?.hasCharacter() || !entry.members.has(requester)) return send('unavailable');
    if (!svc.allowRequest(requester)) return send('unavailable');

    const request = target.kind === 'room'
      ? this.roomRequest(entry, session, target.tileId)
      : this.dungeonRequest(entry, session, target.dungeonId);
    if (request === 'denied' || request === 'unavailable') return send(request);

    const answer = svc.request({
      key: request.key,
      priority: 'explicit',
      build: request.build,
      supersede: { group: `explicit:${requester}`, previous: 'drop' },
      onDone: (result) => send(result ? 'ok' : 'unavailable', request.key, result),
    });
    if (answer.status === 'ok') send('ok', request.key, answer.result);
    else send(answer.status, request.key);
  }

  // --- Private ---

  private createCombatForParty(partyId: string): PartyCombatState {
    const entry = this.entries.get(partyId);
    const allMonsters = this.content.getAllMonsters();
    const allZones = this.content.getAllZones();
    const allEncounters = this.content.getAllEncounters();

    if (!entry) {
      // Fallback: empty combat
      return createPartyCombatState([], createEncounter(undefined, allMonsters, allZones, allEncounters), { pace: COMBAT_PACE });
    }

    const previous = entry.battleTimer.currentCombat;
    if (previous) this.settlePotions(previous);
    const floor = this.currentDungeonFloor(entry);
    this.roguelikes.settleOffer(entry.dungeonRun, entry.members);
    const roster = this.buildPartyCombatants(partyId);
    const players = entry.dungeonRun ? roster.filter(p => !p.isHenchman) : roster;
    entry.looks = gatherLooks(players, username => this.getSession(username)?.getCombatLook());
    const zone = entry.serverParty.tile.zone;
    entry.battle = undefined;
    entry.boss = undefined;
    entry.training = undefined;
    const conditions = this.conditions();
    entry.fightConditions = conditions;

    if (entry.dungeonRun && floor) {
      const { monsters, monsterGrid } = createPack(zone, allMonsters, allZones, allEncounters, floor.encounterTable, Math.random, floor.gridShape);
      // Before the Codex learns of the dungeon, which is how a first visit is told.
      for (const username of entry.members) this.getSession(username)?.noteDungeonFloor(entry.dungeonRun.dungeonId, entry.dungeonRun.currentFloorIndex + 1);
      // The party's tile is the entrance room during a run: credit no shop or encounter from it.
      this.noteCodexFight(players, monsters, { kind: 'dungeon', dungeonId: entry.dungeonRun.dungeonId });
      return createPartyCombatState(players, monsters, { pace: COMBAT_PACE, monsterGrid, modifiers: fightModifiers(conditions, floor.twist?.effects) });
    }

    const tileId = entry.serverParty.tile.id;
    const place = { roomId: tileId, zoneId: zone, mapId: entry.serverParty.currentMapId };
    for (const username of entry.members) {
      const session = this.getSession(username);
      session?.noteWaypoint(tileId);
      session?.enterPlace(place);
    }
    this.logSidelinedHires(entry, highestLevel(roster.filter(p => !p.isHenchman)));
    const { table, tile } = this.encounterSource(tileId, zone);
    if (entry.serverParty.tile.isGuildHall) entry.training = true;
    entry.boss = entry.training ? undefined : this.bossToFight(entry);
    const rolled = rollEncounter(zone, allMonsters, allZones, allEncounters, entry.boss ? [{ encounterId: entry.boss.schedule.encounterId, weight: 1 }] : table);
    if (!entry.training) this.noteCodexFight(players, rolled.monsters, { kind: 'room', encounterId: rolled.entryId || undefined, shopId: tile?.shopId || undefined });
    // Without `entry.battle` a boss fight has no auto-retreat and leaves the room's XP gauge alone.
    if (!entry.boss) {
      entry.battle = { battleId: entry.battleTimer.battleId, tileId, entryId: rolled.entryId, players, conditions };
      entry.recentSkips = [...entry.recentSkips, false].slice(-AUTO_RETREAT_SKIP_WINDOW);
    }

    // Out of the fight only: the roster feeds the forecast keys, which must not change with the room.
    const fighters = entry.training ? players.map(p => ({ ...p, potions: undefined })) : players;
    return createPartyCombatState(fighters, rolled.monsters, {
      pace: COMBAT_PACE, monsterGrid: rolled.monsterGrid, modifiers: this.roomModifiers(tileId, conditions), soloHelp: entry.boss ? null : this.soloHelp(),
    });
  }

  /** The boss a party staying in this room fights next. One only passing through, stood down or all paid gets the usual fight. */
  private bossToFight(entry: PartyBattleEntry): PartyBattleEntry['boss'] {
    return entry.serverParty.hasDestination ? undefined : this.bossWaitingIn(entry, entry.serverParty.tile.id);
  }

  private bossWaitingIn(entry: PartyBattleEntry, tileId: string): PartyBattleEntry['boss'] {
    const boss = this.bossAt(tileId);
    if (!boss || entry.bossStoodDown === appearanceId(boss)) return undefined;
    const unpaid = this.unpaidFor(entry, boss);
    return unpaid.length > 0 ? { ...boss, unpaid } : undefined;
  }

  private unpaidFor(entry: PartyBattleEntry, { schedule, startsAt }: BossAppearance): string[] {
    return [...entry.members].filter(username => this.getSession(username)?.hasClaimedBoss(schedule.id, startsAt) === false);
  }

  private standDown(entry: PartyBattleEntry): void {
    const { boss } = entry;
    if (!boss) return;
    const appearance = appearanceId(boss);
    const up = this.bossAt(entry.serverParty.tile.id);
    const canRetry = up !== null && appearanceId(up) === appearance;
    entry.bossStoodDown = appearance;
    entry.boss = undefined;
    const outcome = canRetry
      ? `${boss.schedule.name} still stands. You fight the usual monsters here until your party's owner or a leader tries again from this room on the Map.`
      : `${boss.schedule.name} still stands, but its time here is over.`;
    for (const username of entry.members) this.getSession(username)?.addLogEntry(outcome, 'battle');
  }

  private grantBossReward(session: PlayerSession, { name, rewardGold = 0, rewardXp = 0, rewards = [] }: BossSchedule): void {
    session.addLogEntry(`Defeated ${name}!`, 'victory');
    if (rewardGold > 0) {
      session.grantRewardGold(rewardGold, 'gold_bosses');
      session.addLogEntry(`${name}: +${rewardGold} Gold!`, 'loot');
    }
    if (rewardXp > 0) session.grantRewardXp(rewardXp, name, 'boss');
    this.grantRolledRewards(session, rewards, name);
  }

  /** Rolls the lines this player's class may have, and returns what reached their bags. */
  private grantRolledRewards(session: PlayerSession, rewards: readonly DungeonReward[], label: string): string[] {
    const stored: string[] = [];
    for (const { itemId, quantity } of rollDungeonRewards(rewards.filter(reward => rewardAppliesToClass(reward, session.getClassName())))) {
      const itemDef = this.content.getItem(itemId);
      if (!itemDef) continue;
      for (let i = 0; i < quantity; i++) {
        if (!session.grantRewardItem(itemId)) continue;
        session.addLogEntry(`${label}: ${itemDef.name}!`, 'loot');
        stored.push(itemId);
      }
    }
    return stored;
  }

  private roomModifiers(tileId: string, conditions: FightConditions): FightModifiers | undefined {
    const tile = this.content.getTileById(tileId);
    return fightModifiers(conditions, effectsOfRoom(tile, tile && this.content.getTileType(tile.type)));
  }

  private encounterSource(tileId: string, zoneId?: string): { table: EncounterTableEntry[]; tile: WorldTileDefinition | undefined } {
    const tile = this.content.getTileById(tileId);
    if (tile?.encounterTable?.length) return { table: tile.encounterTable, tile };
    const zone = zoneId ?? tile?.zone;
    return { table: (zone ? this.content.getAllZones()[zone]?.encounterTable : undefined) ?? [], tile };
  }

  private noteCodexFight(players: readonly PartyCombatantInit[], monsters: readonly MonsterInstance[], place: CodexFightPlace): void {
    for (const player of players) {
      // A hire's username is its display name, which can equal a real player's.
      if (player.isHenchman) continue;
      this.getSession(player.username)?.noteCodexFight(monsters, place);
    }
  }

  private handleBattleEnd(partyId: string, result: BattleResult): void {
    const entry = this.entries.get(partyId);
    if (!entry || entry.members.size === 0) return;
    this.cancelLiveForecast(entry);
    const combat = entry.battleTimer.currentCombat;
    if (!combat) return;
    if (entry.training) {
      this.endTraining(entry, combat, result);
      return;
    }
    this.settlePotions(combat);

    if (!entry.dungeonRun) this.noteGaugeFight(entry, combat, result);
    this.noteFightOutcome(entry, fightResult(combat, result));
    if (result === 'victory') {
      this.payVictory(entry, combat);
      return;
    }
    for (const { username } of humansIn(combat)) {
      const session = this.getSession(username);
      if (!session) continue;
      session.addLogEntry('Defeat...', 'defeat');
      session.recordAway(l => recordAwayBattle(l, { won: false }));
    }
    this.standDown(entry);
    if (entry.dungeonRun) this.handleDungeonDefeat(entry);
  }

  private endTraining(entry: PartyBattleEntry, combat: PartyCombatState, result: BattleResult): void {
    for (const { username } of humansIn(combat)) {
      const session = this.getSession(username);
      if (result === 'victory') session?.noteTrainingWin(entry.serverParty.tile);
      else session?.addLogEntry('Defeat...', 'defeat');
    }
  }

  /** Before the result is applied: a win can move the run to its next floor, and a loss ends it. */
  private noteFightOutcome(entry: PartyBattleEntry, result: FightResult): void {
    const combat = entry.battleTimer.currentCombat;
    if (!this.outcomes || !combat || entry.training) return;
    const fighters = humansIn(combat);
    const run = entry.dungeonRun;
    const tile = entry.serverParty.tile;
    this.outcomes.fight({
      result,
      ms: combatRealElapsedMs(combat),
      fighters,
      hires: combat.players.length - fighters.length,
      place: run
        ? { dungeonId: run.dungeonId, floor: run.currentFloorIndex + 1 }
        : { tileId: tile.id, zoneId: tile.zone, encounterId: entry.battle?.entryId ?? entry.boss?.schedule.encounterId ?? '', ...(entry.boss ? { boss: true as const } : {}) },
    });
  }

  /** Take each player's drunk potions out of their bags, once per fight. */
  private settlePotions(combat: PartyCombatState): void {
    for (const player of humansIn(combat)) {
      if (Object.keys(player.potionsUsed).length === 0) continue;
      this.getSession(player.username)?.consumePotions(player.potionsUsed);
      player.potionsUsed = {};
      player.potions = [];
    }
  }

  private isInUndecidedFight(entry: PartyBattleEntry, username: string): boolean {
    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    return !!combat && timer.isFighting(timer.battleId) && humansIn(combat).some(p => p.username === username);
  }

  /** One log line each time a hire drops under or comes back within the level limit. */
  private logSidelinedHires(entry: PartyBattleEntry, topLevel: number): void {
    const before = entry.sidelinedHires;
    const hires = this.getPartyHenchmen(entry.partyId);
    entry.sidelinedHires = new Set();
    for (const hired of hires) {
      const def = this.content.getHenchman(hired.henchmanId);
      if (def && !isHireWithinLevelLimit(def.level, topLevel)) entry.sidelinedHires.add(hired.instanceId);
    }
    const out = hires.filter(h => entry.sidelinedHires.has(h.instanceId) && !before.has(h.instanceId));
    const back = hires.filter(h => before.has(h.instanceId) && !entry.sidelinedHires.has(h.instanceId));
    for (const hired of out) {
      const level = this.content.getHenchman(hired.henchmanId)?.level ?? 0;
      this.logHenchmen(entry, [hired], name => `${name} sits out. ${hireLevelLimitText(level, topLevel)}`);
    }
    this.logHenchmen(entry, back, name => `${name} is back in the fight.`);
  }

  /** Everything here reads the fight's own roster: a joiner waits for the next fight. See docs/architecture/combat.md → XP pay. */
  private payVictory(entry: PartyBattleEntry, combat: PartyCombatState): void {
    const humans = humansIn(combat);
    const { boss } = entry;
    const earners = boss
      ? humans.filter(({ username }) => boss.unpaid.includes(username) && !this.getSession(username)?.hasClaimedBoss(boss.schedule.id, boss.startsAt))
      : humans;
    const hires = combat.players.filter(p => p.isHenchman);
    const bodies = Math.max(1, humans.length + hires.length);
    const floor = entry.dungeonRun ? this.roguelikes.floorFought(entry.dungeonRun) : undefined;
    const potRun = entry.dungeonRun?.roguelike;
    const events = entry.fightConditions?.events;
    const starterZone = !entry.dungeonRun && this.content.getAllZones()[entry.serverParty.tile.zone]?.starterZone === true;

    let totalGold = 0;
    for (const m of combat.monsters) {
      const def = this.content.getMonster(m.id);
      if (def) {
        totalGold += def.goldMin + Math.floor(Math.random() * (def.goldMax - def.goldMin + 1));
      }
    }
    const goldShare = (totalGold * COMBAT_PACE.rewardMultiplier * floorPayFactor(floor?.coinFactor)) / bodies;
    const dropFactor = partyDropFactor(events, humans);

    // Roll item drops once and give each to one random share; a henchman's share is discarded.
    const memberItems: Map<string, string[]> = new Map();
    const memberSources: Map<string, string[]> = new Map();
    for (const { username } of humans) {
      memberItems.set(username, []);
      memberSources.set(username, []);
    }
    const shares: { username: string | null; className: string }[] = [
      ...earners.map(p => ({ username: p.username, className: p.className })),
      ...hires.map(p => ({ username: null, className: p.className })),
    ];

    for (const m of combat.monsters) {
      const def = this.content.getMonster(m.id);
      if (def?.drops) {
        const dropped = rollDrops(def.drops.map(drop => ({ ...drop, chance: Math.min(1, paceDropChance(COMBAT_PACE, drop.chance) * dropFactor) })));
        for (const itemId of dropped) {
          const itemDef = this.content.getItem(itemId);
          let eligible = shares;
          if (itemDef?.classRestriction && itemDef.classRestriction.length > 0) {
            const matching = shares.filter(sh => itemDef.classRestriction!.includes(sh.className));
            if (matching.length > 0) eligible = matching;
          }
          const recipient = eligible[Math.floor(Math.random() * eligible.length)];
          if (recipient?.username) {
            memberItems.get(recipient.username)!.push(itemId);
            memberSources.get(recipient.username)!.push(m.id);
          }
        }
      }
    }

    // Mastery and the recap count monsters actually killed; XP/gold/drops/quests still cover every monster.
    const killed = combat.monsters.filter(m => !m.passive && !(m.currentHp > 0));
    const reputation = combat.monsters.filter(m => !(m.currentHp > 0)).flatMap(m => this.content.getMonster(m.id)?.reputation ?? []);
    const anyoneAway = humans.some(p => this.getSession(p.username)?.isAway());
    const closeCall = anyoneAway ? this.closeCall(entry, combat) : null;
    const topHumanLevel = highestLevel(humans);
    const xpBonus = partyXpBonus(combat.players);
    const paid: string[] = [];

    for (const fighter of humans) {
      const session = this.getSession(fighter.username);
      if (!session) continue;
      if (boss && !earners.includes(fighter)) {
        session.handleVictory({ xp: 0, gold: 0, items: [] }, entry.serverParty.tile);
        session.addLogEntry(`You've had your reward for ${boss.schedule.name}, so helping pays nothing.`, 'battle');
        continue;
      }
      if (boss) session.claimBoss(boss.schedule.id, boss.startsAt);
      paid.push(fighter.username);
      const xp = fightXp({
        monsters: combat.monsters,
        memberLevel: fighter.level,
        topHumanLevel,
        bodies,
        starterZone,
        floorXpFactor: floor?.xpFactor,
        xpBonus,
        rewardMultiplier: COMBAT_PACE.rewardMultiplier,
        boost: rewardFactor('xpPercent', events, fighter.rewards, this.mentorPercent(fighter, earners, combat.monsters)),
      });
      const gold = boostedCoins(goldShare, rewardFactor('goldPercent', events, fighter.rewards));
      const items = memberItems.get(fighter.username)!;
      const itemSources = memberSources.get(fighter.username)!;
      const kept = session.handleVictory(
        potRun ? { xp, gold: 0, items: [] } : { xp, gold, items, itemSources },
        entry.serverParty.tile,
        // Dungeon floors aren't overworld tiles — don't unlock neighbours mid-run.
        { unlockTiles: !entry.dungeonRun, kills: killed.length },
      );
      if (potRun) this.roguelikes.addWinnings(potRun, session, gold, items, itemSources);
      this.outcomes?.fightXp(fighter, humans.length, hires.length, kept.xp);
      const run = entry.runGauge;
      if (run) run.xp.set(fighter.username, (run.xp.get(fighter.username) ?? 0) + kept.xp);
      const loot = this.runLoot(entry, fighter.username);
      if (loot) {
        loot.gold += kept.gold;
        for (const itemId of kept.items) addItem(loot.items, itemId);
      }
      session.recordKills(killed.map(m => ({ id: m.id, name: m.name, tier: m.tier })));
      if (reputation.length > 0) session.earnReputation(reputation, 'kill');
      if (closeCall) session.recordCloseCall(closeCall);
    }

    if (killed.length > 0) this.onMonstersKilled(paid, killed.map(m => m.tier ?? 'trash'));

    const allQuests = this.content.getQuestCatalog();
    const zoneId = entry.dungeonRun ? undefined : entry.serverParty.tile.zone;
    for (const m of combat.monsters) {
      const kill: QuestKill = { monsterId: m.id, tier: m.tier ?? 'trash', passive: m.passive, zoneId, players: humans.length, hires: hires.length };
      for (const { username } of earners) {
        this.getSession(username)?.quests.applyKill(kill, allQuests);
      }
    }
    if (boss) {
      for (const username of paid) this.grantBossReward(this.getSession(username)!, boss.schedule);
    }

    // Dungeon: grant floor rewards, then advance to the next floor or complete the run.
    if (entry.dungeonRun) {
      if (entry.runGauge) entry.runGauge.floorsCleared++;
      this.handleDungeonFloorCleared(entry, humans.map(({ username }) => username));
    }
  }

  private mentorPercent(member: PartyCombatantInit, players: readonly PartyCombatantInit[], monsters: readonly Pick<MonsterInstance, 'level'>[]): number {
    const rules = activeMentoring(this.content.getGameRules());
    return rules ? mentorXpPercent({ rules, players, monsters, member }) : 0;
  }

  private closeCall(entry: PartyBattleEntry, combat: PartyCombatState): { hpPct: number; vs: string; where: string } | null {
    const frac = combat.minPartyHpFrac;
    if (typeof frac !== 'number' || !Number.isFinite(frac)) return null;
    const names = [...new Set(combat.monsters.filter(m => !m.passive).map(m => m.name))];
    return {
      hpPct: Math.max(0, Math.round(frac * 100)),
      vs: names.slice(0, 3).join(', ') || 'monsters',
      where: this.describeLocation(entry),
    };
  }

  /** "Goblin Warren, floor 3" inside a dungeon, else the room's name (or its zone's). */
  private describeLocation(entry: PartyBattleEntry): string {
    const run = entry.dungeonRun;
    if (run) {
      const dungeon = this.content.getDungeon(run.dungeonId);
      if (dungeon) return `${dungeon.name}, floor ${run.currentFloorIndex + 1}`;
    }
    return this.roomName(entry.serverParty.tile);
  }

  /** The room's name, else its zone's. */
  private roomName(tile: HexTile): string {
    const name = this.content.getTileById(tile.id)?.name;
    if (name) return name;
    return getZone(tile.zone, this.content.getAllZones())?.displayName ?? tile.zone;
  }

  private noteRunDamage(partyId: string, { combat, events }: CombatFlush): void {
    const run = this.entries.get(partyId)?.runGauge;
    if (!run) return;
    const seats = new Map<number, string>(combat.players.map(p => [p.gridPosition, p.username]));
    noteDamage(run.damage, events, ref => (ref.side === 'player' ? seats.get(ref.pos) : undefined));
  }

  private deliverCombat(members: ReadonlySet<string>, flush: CombatFlush, looks: CombatLooks | undefined): void {
    const recipients: string[] = [];
    for (const m of members) {
      if (this.delivery.isWatching(m)) recipients.push(m);
    }
    if (recipients.length === 0) return;

    const message: ServerCombatMessage = {
      type: 'combat',
      battleId: flush.battleId,
      events: flush.events,
      log: flush.log,
      logKinds: flush.logKinds,
    };
    if (flush.snapshot) {
      message.snapshot = withLooks(buildClientCombatSnapshot(flush.combat, flush.battleId, flush.snapshot === 'full'), looks);
    }
    const payload = JSON.stringify(message);
    const opts: CombatSendOptions = { droppable: flush.snapshot !== 'full' };
    for (const m of recipients) this.delivery.sendRaw(m, payload, opts);
  }

  // --- XP gauge ---

  /** Every finished overworld fight joins its room's tally; a new room or party key starts a new one. */
  private noteGaugeFight(entry: PartyBattleEntry, combat: PartyCombatState, result: BattleResult): void {
    const battle = entry.battle;
    if (!battle || battle.battleId !== entry.battleTimer.battleId || battle.players.length === 0) return;
    const key = roomForecastKey(this.content.contentEpoch, battleKey(battle), battle.tileId);
    if (entry.tally?.key !== key) entry.tally = { key, fights: new RoomTally() };
    entry.tally.fights.record(battle.entryId, result === 'victory', combatRealElapsedMs(combat), packRawXp(combat.monsters));
  }

  private roomGaugeOf(entry: PartyBattleEntry, username: string): ClientXpGauge | null {
    const tile = entry.serverParty.tile;
    const room = this.gaugeRoom(tile.id, tile.zone);
    if (!room.paysXp) return { basis: 'steady', perHour: 0, noXp: true };
    const roster = this.gaugeRoster(entry);
    const member = roster.players.find(p => !p.isHenchman && p.username === username);
    if (!member) return null;
    const context = this.gaugeContext(entry, roomForecastKey(this.content.contentEpoch, roster.pk, tile.id), room);
    this.attachGaugeForecast(entry, context, roster, tile.id);
    const tally = entry.tally?.key === context.key ? entry.tally.fights : new RoomTally();
    const gaugeEntries = this.gaugeEntries(entry, context, roster, member);
    const reading = readRoomGauge(gaugeEntries, tally);
    if (reading.perHour === null) return { basis: 'measuring' };
    const shown = holdShownGauge(context.shown.get(username), reading.perHour, reading.winChance);
    context.shown.set(username, shown);
    const gauge: ClientXpGauge = { basis: reading.basis, perHour: shown.perHour };
    if (shown.losing) gauge.losing = true;
    const longFightInMs = this.longFightInMs(entry, tile.id, gaugeEntries, tally);
    if (longFightInMs !== null) gauge.longFightInMs = longFightInMs;
    return gauge;
  }

  /** A room's packs depend only on content, so every party shares them until it changes. */
  private gaugeRoom(tileId: string, zoneId: string): GaugeRoom {
    const epoch = this.content.contentEpoch;
    if (this.gaugeRoomsEpoch !== epoch) {
      this.gaugeRooms.clear();
      this.gaugeRoomsEpoch = epoch;
    }
    const known = this.gaugeRooms.get(tileId);
    if (known) return known;
    const strata = gaugeStrata(this.resolveEncounterTable(tileId, zoneId), this.content.getAllMonsters(), this.content.getAllEncounters());
    const packXp = strata.map(meanPackXp);
    const room: GaugeRoom = { strata, packXp, paysXp: packXp.some(xp => xp > 0) && !isGuildHall(this.content, this.content.getTileById(tileId)) };
    this.gaugeRooms.set(tileId, room);
    return room;
  }

  /** The roster of the fight under way in this room when every member is in it, else the next fight's. */
  private gaugeRoster(entry: PartyBattleEntry): GaugeRoster {
    const battle = entry.battle;
    const here = battle?.tileId === entry.serverParty.tile.id;
    if (battle && here && entry.battleTimer.isFighting(battle.battleId) && this.fightsEveryMember(entry, battle.players)) {
      return { players: battle.players, conditions: battle.conditions, pk: battleKey(battle) };
    }
    const players = this.buildPartyCombatants(entry.partyId);
    const conditions = this.conditions();
    return { players, conditions, pk: fightKey(players, conditions) };
  }

  private fightsEveryMember(entry: PartyBattleEntry, players: readonly PartyCombatantInit[]): boolean {
    let humans = 0;
    for (const p of players) {
      if (p.isHenchman) continue;
      if (!entry.members.has(p.username)) return false;
      humans++;
    }
    let members = 0;
    for (const username of entry.members) {
      if (this.getSession(username)?.hasCharacter()) members++;
    }
    return humans === members;
  }

  private gaugeContext(entry: PartyBattleEntry, key: string, room: GaugeRoom): GaugeContext {
    if (entry.gauge?.key === key) return entry.gauge;
    entry.gauge = { key, room, forecast: null, requested: false, winPay: new Map(), shown: new Map() };
    return entry.gauge;
  }

  /** The room forecast auto-retreat already caches, else one request per stay once the party stops walking. */
  private attachGaugeForecast(entry: PartyBattleEntry, context: GaugeContext, roster: GaugeRoster, tileId: string): void {
    const svc = this.forecaster;
    if (!svc || context.forecast) return;
    context.forecast = svc.get(context.key);
    if (context.forecast || context.requested || entry.serverParty.hasDestination) return;
    const answer = svc.request({
      key: context.key,
      priority: 'precheck',
      build: () => this.roomWork(roster.players, roster.conditions, roster.pk, tileId),
      onDone: (result) => this.guardForecast('XP gauge', () => {
        if (!result || entry.gauge !== context || this.entries.get(entry.partyId) !== entry) return;
        context.forecast = result;
        for (const m of entry.members) this.broadcastToMember(m);
      }),
    });
    context.requested = answer.status === 'pending';
  }

  private gaugeEntries(entry: PartyBattleEntry, context: GaugeContext, roster: GaugeRoster, member: PartyCombatantInit): GaugeEntry[] {
    const pay = this.memberWinPay(entry, context, roster, member);
    const forecast = context.forecast;
    const belowPct = this.retreatThreshold(entry);
    const held = entry.retreatHold?.tileId === entry.serverParty.tile.id;
    return context.room.strata.map((stratum, i) => {
      const gaugeEntry: GaugeEntry = { entryId: stratum.entryId, share: stratum.share, winPay: pay[i], packXp: context.room.packXp[i] };
      const forecastEntry = forecast?.strata?.find(s => s.entryId === stratum.entryId);
      if (forecast && forecastEntry?.meanMs !== undefined) {
        gaugeEntry.forecast = {
          win: forecastEntry.winPct / 100,
          meanMs: forecastEntry.meanMs,
          packFactor: forecastEntry.packFactor ?? 1,
          skip: belowPct > 0 && !held && stratumUpperPct(forecastEntry, forecast.sims) < belowPct,
        };
      }
      return gaugeEntry;
    });
  }

  /** Built as payVictory builds it, from the gauge's roster. */
  private memberWinPay(entry: PartyBattleEntry, context: GaugeContext, { players, conditions }: GaugeRoster, member: PartyCombatantInit): number[] {
    const known = context.winPay.get(member.username);
    if (known) return known;
    const input: GaugePayInput = {
      memberLevel: member.level,
      topHumanLevel: highestLevel(players.filter(p => !p.isHenchman)),
      bodies: Math.max(1, players.length),
      starterZone: this.content.getAllZones()[entry.serverParty.tile.zone]?.starterZone === true,
      xpBonus: partyXpBonus(players),
      rewardMultiplier: COMBAT_PACE.rewardMultiplier,
    };
    const boostOf = (pack: readonly Pick<MonsterInstance, 'level'>[]) => rewardFactor('xpPercent', conditions.events, member.rewards, this.mentorPercent(member, players, pack));
    const winPay = context.room.strata.map(stratum => meanWinPay(stratum, input, boostOf));
    context.winPay.set(member.username, winPay);
    return winPay;
  }

  private longFightInMs(entry: PartyBattleEntry, tileId: string, gaugeEntries: GaugeEntry[], tally: RoomTally): number | null {
    const battle = entry.battle;
    const combat = entry.battleTimer.currentCombat;
    if (!battle || !combat || battle.tileId !== tileId || !entry.battleTimer.isFighting(battle.battleId)) return null;
    const usual = usualFightMs(gaugeEntries, tally, battle.entryId);
    if (usual === null) return null;
    return Math.max(0, Math.round(GAUGE_LONG_FIGHT_FACTOR * usual - combatRealElapsedMs(combat)));
  }

  // --- Forecasts & auto-retreat ---

  private roomRequest(entry: PartyBattleEntry, session: PlayerSession, tileId: string): ForecastPlan | 'denied' | 'unavailable' {
    const mapId = entry.serverParty.currentMapId;
    const tileDef = this.content.getTileById(tileId);
    if (!tileDef || tileDef.mapId !== mapId || !this.grids.get(mapId)?.getTileById(tileId)) return 'denied';
    if (!session.isTileIdUnlocked(tileId)) return 'denied';
    const { roster: players, conditions, pk, cacheKey } = this.forecastRoster(entry);
    if (players.length === 0) return 'unavailable';
    return { key: roomForecastKey(this.content.contentEpoch, cacheKey, tileId), build: () => this.roomWork(players, conditions, pk, tileId) };
  }

  /**
   * The party for a forecast of `run`, or of a place where the party's current run and its boons don't count.
   * `pk` always includes the boons, because clients compare it against forecastKey().
   */
  private forecastRoster(entry: PartyBattleEntry, run?: DungeonRunState) {
    const boosted = this.buildPartyCombatants(entry.partyId);
    const conditions = this.conditions();
    const pk = fightKey(boosted, conditions);
    if (run || !entry.dungeonRun?.roguelike?.boonIds.length) return { roster: boosted, conditions, pk, cacheKey: pk };
    const roster = this.buildPartyCombatants(entry.partyId, false);
    return { roster, conditions, pk, cacheKey: `${pk}~${fightKey(roster, conditions)}` };
  }

  /** The dungeons with an entrance in a room this player has found. */
  foundDungeons(session: PlayerSession): DungeonDefinition[] {
    const ids = new Set(this.content.getWorld().tiles.flatMap(t => (t.dungeonId && session.isTileIdUnlocked(t.id) ? [t.dungeonId] : [])));
    return [...ids].flatMap(id => this.content.getDungeon(id) ?? []);
  }

  private dungeonRequest(entry: PartyBattleEntry, session: PlayerSession, dungeonId: string): ForecastPlan | 'denied' | 'unavailable' {
    const dungeon = this.content.getDungeon(dungeonId);
    const entrance = this.content.getWorld().tiles.find(t => t.dungeonId === dungeonId && session.isTileIdUnlocked(t.id));
    if (!dungeon || !entrance) return 'denied';
    const run = entry.dungeonRun?.dungeonId === dungeonId ? entry.dungeonRun : undefined;
    const { roster, conditions, pk, cacheKey } = this.forecastRoster(entry, run);
    const players = roster.filter(p => !p.isHenchman);
    if (players.length === 0) return 'unavailable';
    const startFloorIndex = this.dungeonForecastStart(entry, dungeon);
    const drawn = run?.roguelike && runFloors(dungeon, run);
    const fallbackTable = this.content.getAllZones()[entrance.zone]?.encounterTable ?? [];
    return {
      key: dungeonForecastKey(this.content.contentEpoch, cacheKey, dungeonId, startFloorIndex, run?.roguelike?.id),
      build: () => ({
        input: {
          kind: 'dungeon',
          players,
          dungeon: drawn ? { ...dungeon, floors: drawn, roguelike: undefined } : dungeon,
          monsters: this.content.getAllMonsters(),
          encounters: this.content.getAllEncounters(),
          fallbackTable,
          startFloorIndex,
          pace: COMBAT_PACE,
          modifiers: fightModifiers(conditions),
          ...(drawn ? { floorModifiers: drawn.map(floor => fightModifiers(conditions, floor.twist?.effects)) } : {}),
        },
        opts: { partyKey: pk },
      }),
    };
  }

  /** The floor a forecast starts from: the party's current one when it is inside this dungeon, else the first. */
  private dungeonForecastStart(entry: PartyBattleEntry, dungeon: DungeonDefinition): number {
    const run = entry.dungeonRun;
    return run?.dungeonId === dungeon.id && this.floorOfRun(run) ? run.currentFloorIndex : 0;
  }

  private roomWork(players: PartyCombatantInit[], conditions: FightConditions, pk: string, tileId: string): ForecastWork {
    return {
      input: {
        kind: 'room',
        players,
        table: this.resolveEncounterTable(tileId),
        monsters: this.content.getAllMonsters(),
        encounters: this.content.getAllEncounters(),
        pace: COMBAT_PACE,
        modifiers: this.roomModifiers(tileId, conditions),
        soloHelp: this.soloHelp(),
      },
      opts: { partyKey: pk },
    };
  }

  private soloHelp(): SoloHelpRules | null {
    return activeSoloHelp(this.content.getGameRules());
  }

  /** Forecasting must never break a fight: its failures are logged and dropped. */
  private guardForecast<T>(what: string, fn: () => T): T | undefined {
    try {
      return fn();
    } catch (err) {
      console.error(`[PartyBattleManager] forecasting (${what}) failed:`, err);
      return undefined;
    }
  }

  /** Not journalled as an escape: each room already gets its "Moved to" line. */
  private autoRunAway(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry || entry.dungeonRun) return;
    if (entry.battleTimer.autoRunAway()) this.cancelLiveForecast(entry);
  }

  private afterBattleStart(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry || !this.forecaster) return;
    this.cancelLiveForecast(entry);
    if (!entry.battleTimer.autoRunWalking) {
      this.forecastBattle(entry);
      return;
    }
    // Autorun leaves before a forecast could matter, so only a fight still on after the room's time gets one.
    const battleId = entry.battleTimer.battleId;
    setTimeout(() => {
      if (this.entries.get(partyId) === entry && entry.battleTimer.isFighting(battleId)) this.forecastBattle(entry);
    }, AUTO_RUN_ROOM_MS);
  }

  private forecastBattle(entry: PartyBattleEntry): void {
    this.guardForecast('battle start', () => {
      this.startLiveForecast(entry);
      this.checkAutoRetreat(entry);
    });
  }

  /** Decide from the room's cached forecast, or queue one and decide when it lands (if the fight is still on). */
  private checkAutoRetreat(entry: PartyBattleEntry): void {
    const svc = this.forecaster;
    const battle = entry.battle;
    if (!svc || !battle || entry.dungeonRun || battle.players.length === 0) return;
    if (battle.battleId !== entry.battleTimer.battleId) return;
    const belowPct = this.retreatThreshold(entry);
    if (belowPct <= 0 || this.holdApplies(entry) || entry.serverParty.isRetreatStepQueued) return;

    const pk = battleKey(battle);
    const key = roomForecastKey(this.content.contentEpoch, pk, battle.tileId);
    battle.roomKey = key;
    const cached = svc.get(key);
    if (cached) {
      this.decideRetreat(entry, battle, cached, belowPct);
      return;
    }
    if (entry.precheckKey === key) return;
    const answer = svc.request({
      key,
      priority: 'precheck',
      build: () => this.roomWork(battle.players, battle.conditions, pk, battle.tileId),
      onDone: (result) => this.guardForecast('pre-check', () => this.onPrecheckDone(entry, key, result)),
    });
    if (answer.status === 'pending') entry.precheckKey = key;
  }

  private onPrecheckDone(entry: PartyBattleEntry, key: string, result: ForecastResult | null): void {
    if (entry.precheckKey === key) entry.precheckKey = undefined;
    const battle = entry.battle;
    if (!result || this.entries.get(entry.partyId) !== entry || !battle || battle.roomKey !== key || battle.decided) return;
    if (entry.dungeonRun || !entry.battleTimer.isFighting(battle.battleId)) return;
    const belowPct = this.retreatThreshold(entry);
    if (belowPct <= 0 || this.holdApplies(entry)) return;
    this.decideRetreat(entry, battle, result, belowPct);
  }

  private decideRetreat(entry: PartyBattleEntry, battle: OverworldBattle, room: ForecastResult, belowPct: number): void {
    battle.decided = true;
    const decision = decideAutoRetreat(room, battle.entryId, belowPct, entry.recentSkips.filter(Boolean).length);
    if (decision.kind === 'unknown') {
      entry.recentSkips = entry.recentSkips.slice(0, -1);
      return;
    }
    if (decision.kind === 'none') return;
    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    if (!combat || !timer.isFighting(battle.battleId)) return;

    let pending: PendingRetreat = { battleId: battle.battleId, kind: 'skip', winPct: decision.winPct };
    let delayMs = RUN_AVAILABLE_MS - combatRealElapsedMs(combat);
    if (decision.kind === 'relocate') {
      const target = this.findRetreatTarget(entry, battle, belowPct);
      if (target === null) {
        this.holdHere(entry);
        return;
      }
      if (target !== 'wait' && target !== 'route') {
        pending = { ...pending, kind: target.door ? 'door' : 'relocate', cause: decision.cause, target: target.tile, link: target.door };
        if (target.door) delayMs = doorRetreatDelayMs(delayMs, entry.doorArrival?.at, Date.now());
      }
    }
    entry.pendingRetreat = pending;
    timer.scheduleRetreat(battle.battleId, delayMs, RETREAT_REASON[pending.kind]);
  }

  /**
   * An adjacent room on this map that a member has found, the party may enter, and whose forecast is
   * known to clear the threshold; with none, the same through a door of this room. Never one where a timed boss would be the
   * party's next fight, nor a guild hall, where the party would stay and earn nothing. 'wait' while rooms are still being forecast or only a boss is in the way;
   * 'route' when the route's own next door leads to such a room, so the party only slips away and the route's door step crosses.
   */
  private findRetreatTarget(entry: PartyBattleEntry, battle: OverworldBattle, belowPct: number): RetreatTarget | 'route' | 'wait' | null {
    const svc = this.forecaster;
    const grid = this.grids.get(entry.serverParty.currentMapId);
    if (!svc || !grid) return null;
    const pk = battleKey(battle);
    const here = entry.serverParty.tile;
    const previousId = entry.serverParty.previousTile?.id;
    const epoch = this.content.contentEpoch;
    const found: RetreatCandidate[] = [];
    for (const tile of grid.getAllNeighbors(here.coord)) {
      if (!tile.isTraversable || tile.isGuildHall || tile.id === here.id) continue;
      if (!this.foundByAll(entry.members, tile.id)) continue;
      if (this.checkRoomEntry(entry.members, tile.entryRequirements)) continue;
      found.push({ tile, forecast: svc.get(roomForecastKey(epoch, pk, tile.id)), previous: tile.id === previousId });
    }
    const bossless = (rooms: RetreatCandidate[]) => rooms.filter(c => !this.bossWaitingIn(entry, c.tile.id));
    const pick = pickRetreatTarget(bossless(found), belowPct);
    if (pick.kind === 'target') return { tile: pick.tile };
    if (pick.kind === 'wait') return this.forecastRetreatRooms(pick.unknown, battle, pk) ? 'wait' : null;

    const doors = this.doorRetreatCandidates(entry, pk);
    if (this.routeDoorIsSafe(entry, doors, belowPct)) return 'route';
    const doorPick = pickRetreatTarget(bossless(doors), belowPct);
    if (doorPick.kind === 'target') return { tile: doorPick.tile, door: doors.find(c => c.tile === doorPick.tile)?.door };
    if (doorPick.kind === 'none') {
      // Holding here would outlast the boss.
      const opensLater = [...found, ...doors].some(c => this.bossWaitingIn(entry, c.tile.id) && (!c.forecast || isKnownSafe(c, belowPct)));
      return opensLater ? 'wait' : null;
    }
    return this.forecastRetreatRooms(doorPick.unknown, battle, pk) ? 'wait' : null;
  }

  /**
   * Rooms behind this room's doors that a member has found and every member may enter, with found, open doors leading
   * back. None while the party has hires: a player's trip asks before leaving hires behind or going where there is
   * no way back, and an automatic retreat can't ask.
   */
  private doorRetreatCandidates(entry: PartyBattleEntry, pk: string): RetreatCandidate[] {
    const svc = this.forecaster;
    if (!svc || this.getPartyHenchmen(entry.partyId).length > 0) return [];
    const index = routeIndexOf(this.content);
    const here = entry.serverParty.tile;
    const doors = index.doorsFrom(here.id);
    if (doors.length === 0) return [];
    const arrival = entry.doorArrival?.tileId === here.id ? entry.doorArrival : undefined;
    const sessions = [...entry.members].map(m => this.getSession(m)).filter((s): s is PlayerSession => !!s);
    const found = (tileId: string) => sessions.some(s => s.isTileIdUnlocked(tileId));
    const infos = this.buildMemberInfos(entry.members);
    const labels = this.roomLabels();
    const open = (door: RouteDoor, to: HexTile) =>
      !validateRoomEntry(door.link.entryRequirements, infos, labels) && !validateRoomEntry(to.entryRequirements, infos, labels);
    const usableBack = (door: RouteDoor) => {
      const to = this.grids.get(door.toMapId)?.getTileById(door.toTileId);
      return found(door.fromTileId) && !!to && open(door, to);
    };
    const epoch = this.content.contentEpoch;
    const candidates: RetreatCandidate[] = [];
    for (const door of doors) {
      const tile = this.grids.get(door.toMapId)?.getTileById(door.toTileId);
      if (!tile || tile.isGuildHall || tile.id === here.id || !this.foundByAll(entry.members, tile.id) || !open(door, tile)) continue;
      if (!planRouteDoors(index, tile.id, here.id, usableBack)) continue;
      candidates.push({ tile, door: door.link, forecast: svc.get(roomForecastKey(epoch, pk, tile.id)), previous: tile.id === arrival?.fromTileId });
    }
    return candidates;
  }

  /** Whether the party's next step is its route's door, into one of these rooms known to clear the threshold. */
  private routeDoorIsSafe(entry: PartyBattleEntry, doors: readonly RetreatCandidate[], belowPct: number): boolean {
    const party = entry.serverParty;
    const next = party.doorStepDue ? party.plannedRoute?.doors[0] : undefined;
    const candidate = next && doors.find(c => c.tile.id === next.toTileId);
    return !!candidate && isKnownSafe(candidate, belowPct);
  }

  /**
   * Whether the room behind a scheduled door retreat is still one it would take: open, with a way back, known to win,
   * and the route's own door not now safe instead.
   */
  private retreatDoorStillSafe(entry: PartyBattleEntry, tileId: string): boolean {
    const battle = entry.battle;
    const belowPct = this.retreatThreshold(entry);
    if (!battle || belowPct <= 0) return false;
    const doors = this.doorRetreatCandidates(entry, battleKey(battle));
    if (this.routeDoorIsSafe(entry, doors, belowPct)) return false;
    const candidate = doors.find(c => c.tile.id === tileId);
    return !!candidate && isKnownSafe(candidate, belowPct) && !this.bossWaitingIn(entry, tileId);
  }

  /** Queues pre-check forecasts for retreat rooms; false when none could be queued. */
  private forecastRetreatRooms(rooms: readonly RetreatCandidate[], battle: OverworldBattle, pk: string): boolean {
    const svc = this.forecaster;
    if (!svc) return false;
    const epoch = this.content.contentEpoch;
    let queued = false;
    for (const { tile } of rooms) {
      const answer = svc.request({
        key: roomForecastKey(epoch, pk, tile.id),
        priority: 'precheck',
        build: () => this.roomWork(battle.players, battle.conditions, pk, tile.id),
      });
      if (answer.status !== 'unavailable') queued = true;
    }
    return queued;
  }

  /** Nowhere safer to go: fight on in this room, and journal it unless that is already the latest retreat line. */
  private holdHere(entry: PartyBattleEntry): void {
    entry.retreatHold = { tileId: entry.serverParty.tile.id };
    const text = `Nowhere safer to retreat from ${this.describeLocation(entry)} — fighting on`;
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (session && session.lastLogEntryOfType('retreat')?.text !== text) session.addLogEntry(text, 'retreat');
    }
  }

  /** The timer is ending the fight as a retreat: set the route, then journal, recap and the first-time notice. */
  private applyRetreat(partyId: string, battleId: number): void {
    const entry = this.entries.get(partyId);
    const pending = entry?.pendingRetreat;
    if (!entry) return;
    this.noteFightOutcome(entry, 'retreat');
    this.cancelLiveForecast(entry);
    if (!pending || pending.battleId !== battleId) return;
    entry.pendingRetreat = undefined;
    const from = this.describeLocation(entry);
    const pct = Math.round(pending.winPct);
    const at = Date.now();

    const target = pending.target && this.grids.get(entry.serverParty.currentMapId)?.getTileById(pending.target.id);
    const why = pending.cause === 'skips'
      ? '(lost-cause fights kept coming up)'
      : `— ${from} was too dangerous (win chance ${pct}%)`;
    if (pending.kind === 'door' && pending.target && pending.link && this.retreatDoorStillSafe(entry, pending.target.id)) {
      this.stopRouteForRetreat(entry, from);
      entry.serverParty.clearDestination();
      entry.recentSkips = [];
      const to = this.roomName(pending.target);
      this.logRetreat(entry, `Auto-retreat took your party through the door from ${from} to ${to} ${why}`);
      this.recordRetreat(partyId, { at, kind: 'relocate', from, to, winPct: pending.winPct });
      const step: DoorRetreatStep = { battleId, fromTileId: entry.serverParty.tile.id, toTileId: pending.link.tileId };
      entry.doorStep = step;
      // Crossing here would start the next fight while the timer is still finishing this retreat.
      setTimeout(() => this.takeRetreatDoor(entry, step), 0);
    } else if (pending.kind === 'relocate' && target && !this.bossWaitingIn(entry, target.id)) {
      this.stopRouteForRetreat(entry, from);
      entry.serverParty.retreatTo(target);
      entry.retreatHold = { tileId: target.id };
      entry.recentSkips = [];
      const to = this.roomName(target);
      this.logRetreat(entry, `Auto-retreat moved your party from ${from} to ${to} ${why}`);
      this.recordRetreat(partyId, { at, kind: 'relocate', from, to, winPct: pending.winPct });
    } else {
      entry.recentSkips = [...entry.recentSkips.slice(0, -1), true];
      const names = opponentNames(entry.battleTimer.currentCombat);
      this.logRetreat(entry, `Avoided ${names} (win chance ${pct}%)`);
      this.recordRetreat(partyId, { at, kind: 'skip', from, winPct: pending.winPct });
    }

    for (const username of entry.members) {
      if (this.getSession(username)?.noteAutoRetreat()) {
        this.notify(username, 'auto_retreat', { title: 'Auto-retreat', body: AUTO_RETREAT_NOTICE });
      }
    }
  }

  /** A route the retreat abandons counts as stopped in the recap; the retreat's own queued step does not. */
  private stopRouteForRetreat(entry: PartyBattleEntry, from: string): void {
    if (entry.serverParty.hasDestination && !entry.serverParty.isRetreatStepQueued) this.recordRouteStopped(entry.partyId, from);
  }

  /** The crossing of a door retreat. Anything that changed since (an order, a hire, a new fight) calls it off. */
  private takeRetreatDoor(entry: PartyBattleEntry, step: DoorRetreatStep): void {
    try {
      if (this.entries.get(entry.partyId) !== entry || entry.doorStep !== step) return;
      entry.doorStep = undefined;
      if (entry.dungeonRun || entry.battleTimer.battleId !== step.battleId || entry.serverParty.tile.id !== step.fromTileId) return;
      if (this.getPartyHenchmen(entry.partyId).length > 0) {
        this.holdHere(entry);
        return;
      }
      // Set first: the crossing starts the next fight, which must not decide a retreat straight back.
      entry.retreatHold = { tileId: step.toTileId };
      if (!this.enterTransition(entry.partyId, step.toTileId).success) this.holdHere(entry);
    } catch (err) {
      console.error('[PartyBattleManager] door retreat failed:', err);
    }
  }

  private retreatThreshold(entry: PartyBattleEntry): number {
    return this.autoRetreatPolicy(entry.partyId)?.belowPct ?? 0;
  }

  /** A hold lasts while the party stays in its room. */
  private holdApplies(entry: PartyBattleEntry): boolean {
    const hold = entry.retreatHold;
    if (!hold) return false;
    if (hold.tileId === entry.serverParty.tile.id) return true;
    entry.retreatHold = undefined;
    return false;
  }

  private logRetreat(entry: PartyBattleEntry, text: string): void {
    for (const username of entry.members) this.getSession(username)?.addLogEntry(text, 'retreat');
  }

  /**
   * Live-forecast messages for a socket that starts showing a fight mid-way: the latest result and
   * any re-forecast still running, else a newly queued forecast (elite, boss and raid fights only).
   */
  liveForecastResync(partyId: string): ServerForecastMessage[] {
    const entry = this.entries.get(partyId);
    if (!entry || !this.forecaster) return [];
    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    const battleId = timer.battleId;
    if (!combat || !timer.isLive || !timer.isFighting(battleId) || !isToughFight(combat) || timer.autoRunWalking) return [];
    const live = entry.live?.battleId === battleId ? entry.live : undefined;
    const target = { kind: 'battle' as const, battleId };
    const messages: ServerForecastMessage[] = [];
    if (live?.result) messages.push({ type: 'forecast', target, key: live.result.key, result: live.result, status: 'ok' });
    if (live?.pendingKey) messages.push({ type: 'forecast', target, key: live.pendingKey, result: null, status: 'pending' });
    if (messages.length > 0) return messages;
    const queued = this.guardForecast('live resync', () => this.startLiveForecast(entry, false));
    return queued ? [queued] : [];
  }

  /**
   * Queue a forecast of the fight in progress when someone is watching it (elite, boss and raid fights
   * only). The pending notice goes to the watchers when `announce`, and is returned either way.
   */
  private startLiveForecast(entry: PartyBattleEntry, announce = true): ServerForecastMessage | null {
    const svc = this.forecaster;
    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    const battleId = timer.battleId;
    if (!svc || !combat || !timer.isFighting(battleId) || !isToughFight(combat)) return null;
    if (![...entry.members].some(u => this.delivery.isWatching(u))) return null;

    const key = liveForecastKey(battleId, combat.elapsedMs);
    const pk = this.forecastKey(entry.partyId);
    const henchmenAllowed = !entry.dungeonRun;
    const answer = svc.request({
      key,
      priority: 'live',
      cache: false,
      supersede: { group: `live:${entry.partyId}`, previous: 'drop' },
      build: () => ({ input: { kind: 'battle', state: combat, henchmenAllowed }, opts: pk ? { partyKey: pk } : undefined }),
      onDone: (result) => this.guardForecast('live forecast', () => this.deliverLiveForecast(entry, battleId, key, result)),
    });
    if (answer.status !== 'pending') return null;
    const previous = entry.live?.battleId === battleId ? entry.live.result : null;
    entry.live = { battleId, result: previous, pendingKey: key };
    const pending: ServerForecastMessage = { type: 'forecast', target: { kind: 'battle', battleId }, key, result: null, status: 'pending' };
    if (announce) this.sendToViewers(entry, pending);
    return pending;
  }

  private deliverLiveForecast(entry: PartyBattleEntry, battleId: number, key: string, result: ForecastResult | null): void {
    const live = entry.live?.battleId === battleId ? entry.live : undefined;
    if (live?.pendingKey === key) live.pendingKey = null;
    if (!result || this.entries.get(entry.partyId) !== entry) return;
    const timer = entry.battleTimer;
    const combat = timer.currentCombat;
    if (timer.battleId !== battleId || !timer.isLive || !combat || combat.finished) return;
    entry.live = { battleId, result, pendingKey: live?.pendingKey ?? null };
    this.sendToViewers(entry, { type: 'forecast', target: { kind: 'battle', battleId }, key, result, status: 'ok' });
  }

  private cancelLiveForecast(entry: PartyBattleEntry): void {
    this.forecaster?.cancelGroup(`live:${entry.partyId}`);
  }

  private sendToViewers(entry: PartyBattleEntry, message: ServerForecastMessage): void {
    const payload = JSON.stringify(message);
    for (const username of entry.members) {
      if (this.delivery.isWatching(username)) this.delivery.sendRaw(username, payload, { droppable: false });
    }
  }

  /** A fallen party member changes the odds: re-forecast shortly after (debounced). */
  private watchLiveForecastTriggers(partyId: string, flush: CombatFlush): void {
    if (!this.forecaster) return;
    if (!flush.events.some(e => e.kind === 'death' && e.dst?.side === 'player')) return;
    const entry = this.entries.get(partyId);
    if (!entry || entry.liveForecastTimer || !isToughFight(flush.combat)) return;
    const battleId = flush.battleId;
    entry.liveForecastTimer = setTimeout(() => {
      entry.liveForecastTimer = undefined;
      if (this.entries.get(partyId) !== entry || entry.battleTimer.battleId !== battleId) return;
      this.guardForecast('live re-forecast', () => this.startLiveForecast(entry));
    }, LIVE_FORECAST_DEBOUNCE_MS);
  }

  // --- Dungeon runtime ---

  isAtEntrance(partyId: string, dungeonId: string): boolean {
    const tile = this.entries.get(partyId)?.serverParty.tile;
    return !!tile && !tile.isGuildHall && this.content.getTileById(tile.id)?.dungeonId === dungeonId;
  }

  /** Why the party can't enter a dungeon from where it stands, or null. Changes nothing. */
  dungeonEntryProblem(partyId: string, dungeonId: string): string | null {
    const entry = this.entries.get(partyId);
    if (!entry) return 'No party.';
    if (entry.dungeonRun) return 'Already in a dungeon.';
    const dungeon = this.content.getDungeon(dungeonId);
    if (!dungeon) return 'Dungeon not found.';
    if (!this.isAtEntrance(partyId, dungeonId)) return 'You must be at the dungeon entrance.';

    return this.dungeonRulesProblem(dungeon, entry.members);
  }

  /** What the dungeon's rules have against these players, wherever they are. */
  dungeonRulesProblem(dungeon: DungeonDefinition, usernames: Iterable<string>): string | null {
    if (!this.roguelikes.isReady(dungeon)) return `${dungeon.name} isn't ready yet. Try again later.`;
    const requiredItemId = dungeon.entryRequirements?.requiredItemId;
    const consumes = !!dungeon.entryRequirements?.consumeRequiredItem;
    const memberInfos: DungeonEntryMemberInfo[] = [];
    for (const username of usernames) {
      const session = this.getSession(username);
      if (!session) continue;
      const className = session.getClassName();
      if (!className) return `${username} has no class yet.`;
      const hasRequiredItem = !requiredItemId
        || (consumes ? session.getInventoryCount(requiredItemId) >= 1 : session.holdsAnyCopy(requiredItemId));
      memberInfos.push({ username, level: session.getLevel(), className, hasRequiredItem });
    }

    const requiredItem = requiredItemId ? this.content.getItem(requiredItemId) : undefined;
    return validateDungeonEntry(dungeon, memberInfos, requiredItem);
  }

  /**
   * Attempt to enter a dungeon with the party currently standing on its
   * entrance room. Validates entry requirements, consumes the entry item if
   * configured, and starts floor 1. The whole party enters together.
   */
  enterDungeon(partyId: string, dungeonId: string): DungeonEntryResult {
    const entry = this.entries.get(partyId);
    entry?.battleTimer.settlePendingResult();
    const error = this.dungeonEntryProblem(partyId, dungeonId);
    const dungeon = this.content.getDungeon(dungeonId);
    if (!entry || !dungeon || error) return { success: false, error: error ?? 'No party.' };
    const requiredItemId = dungeon.entryRequirements?.requiredItemId;
    const consumes = !!dungeon.entryRequirements?.consumeRequiredItem;

    // Consume the entry item from every member (validation guarantees it's present).
    if (requiredItemId && consumes) {
      for (const username of entry.members) {
        if (this.getSession(username)?.removeOneFromInventory(requiredItemId)) this.outcomes?.item(username, requiredItemId, 'used');
      }
    }

    // Drop any in-flight overworld movement so a leftover destination can't pull
    // the party off the floor when a battle resolves.
    entry.serverParty.clearDestination();

    const roguelike = this.roguelikes.start(dungeon);
    entry.dungeonRun = { dungeonId, currentFloorIndex: 0, entrance: cubeToOffset(entry.serverParty.position), ...(roguelike ? { roguelike } : {}) };
    entry.runGauge = newRunGauge();

    const text = `Entered ${dungeon.name} — floor 1 of ${runFloors(dungeon, entry.dungeonRun).length}!`;
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session) continue;
      session.addLogEntry(text, 'battle');
    }
    this.recordDungeonOutcome(entry, dungeon, 'in_progress');
    this.logHenchmen(entry, this.getPartyHenchmen(partyId), name => `${name} waits at the dungeon entrance.`);

    // Rebuild combat from the starting floor.
    entry.battleTimer.restartBattle();
    for (const m of entry.members) this.broadcastToMember(m);
    return { success: true };
  }

  /** Voluntarily leave (bail out of) the current dungeon: the run ends and the party returns to the entrance room. */
  leaveDungeon(partyId: string): boolean {
    const entry = this.entries.get(partyId);
    if (!entry || !entry.dungeonRun) return false;
    entry.battleTimer.settlePendingResult();

    // Settling can finish or fail the run on its own (last floor cleared, wipe).
    const run = entry.dungeonRun;
    if (run) {
      this.announceLeft(entry, run);
      this.exitDungeon(entry, this.resolveEntranceTile(entry));
    }
    // Mid-battle bail-out — restart so overworld combat resumes immediately.
    entry.battleTimer.restartBattle();
    for (const m of entry.members) this.broadcastToMember(m);
    return true;
  }

  /** Unlike `getDungeonRunInfo`, still true while the run's dungeon is missing from content. */
  isInDungeonRun(partyId: string): boolean {
    return !!this.entries.get(partyId)?.dungeonRun;
  }

  /** After a content change: a run whose dungeon or floor has gone ends now, not when its fight does. */
  endOrphanedRuns(): void {
    for (const entry of this.entries.values()) {
      if (!entry.dungeonRun || this.floorOfRun(entry.dungeonRun)) continue;
      entry.battleTimer.settlePendingResult();
      // Settling can finish or fail the run on its own (last floor cleared, wipe).
      const run = entry.dungeonRun;
      if (run) {
        this.announceRunEnded(entry, run, 'world');
        this.exitDungeon(entry, this.resolveEntranceTile(entry));
      }
      entry.battleTimer.restartBattle();
      for (const m of entry.members) this.broadcastToMember(m);
    }
  }

  /** Get the client-facing dungeon run info for the state message (null if not in a dungeon). */
  getDungeonRunInfo(partyId: string, viewer: string): DungeonRunInfo | null {
    const entry = this.entries.get(partyId);
    if (!entry || !entry.dungeonRun) return null;
    const dungeon = this.content.getDungeon(entry.dungeonRun.dungeonId);
    if (!dungeon) return null;
    const run = entry.dungeonRun;
    const floors = runFloors(dungeon, run);
    const roguelike = this.roguelikes.infoFor(run, viewer);
    return {
      dungeonId: run.dungeonId,
      name: dungeon.name,
      floor: run.currentFloorIndex + 1,
      totalFloors: floors.length,
      isBossFloor: !!floors[run.currentFloorIndex]?.isBoss,
      ...(roguelike ? { roguelike } : {}),
    };
  }

  /** A member's choice between the boons on offer. A vote for an offer that has closed is ignored. */
  voteBoon(partyId: string, username: string, offerId: string, boonId: string): void {
    const entry = this.entries.get(partyId);
    if (!entry?.members.has(username) || !this.roguelikes.vote(entry.dungeonRun, username, offerId, boonId)) return;
    if (!this.closeOfferIfDecided(entry)) for (const m of entry.members) this.broadcastToMember(m);
  }

  /** The players still online may all have voted. */
  noteMemberOffline(partyId: string): void {
    const entry = this.entries.get(partyId);
    if (entry) this.closeOfferIfDecided(entry);
  }

  private closeOfferIfDecided(entry: PartyBattleEntry): boolean {
    if (!this.roguelikes.everyoneVoted(entry.dungeonRun, entry.members)) return false;
    this.roguelikes.settleOffer(entry.dungeonRun, entry.members);
    entry.battleTimer.releaseChoice();
    for (const m of entry.members) this.broadcastToMember(m);
    return true;
  }

  /** Pays one player's pot from a saved run that can't go on, because its entrance has gone. */
  payStrandedPot(username: string, saved: DungeonRunState): void {
    const { roguelike } = this.readRun(saved);
    if (roguelike) this.roguelikes.pay(roguelike, new Set([username]), this.content.getDungeon(saved.dungeonId)?.name ?? 'the dungeon');
  }

  /** Get dungeon run save data for a party (used for PlayerSession save). */
  getDungeonSaveData(partyId: string): DungeonRunState | null {
    const run = this.entries.get(partyId)?.dungeonRun;
    if (!run) return null;
    return copyRun(run);
  }

  /**
   * Restore a saved dungeon run onto an already-created battle entry (startup), keeping the floor index
   * and nothing else. Validates the dungeon/floor still exist; a running timer restarts on the saved floor.
   */
  restoreDungeonRun(partyId: string, run: DungeonRunState): void {
    const entry = this.entries.get(partyId);
    if (!entry) return;
    entry.dungeonRun = this.readRun(run);
    entry.runGauge = { ...newRunGauge(), restored: true };
    if (!this.currentDungeonFloor(entry)) return;
    entry.serverParty.clearDestination();
    if (entry.battleTimer.isStarted) entry.battleTimer.restartBattle();
  }

  // --- Private dungeon helpers ---

  private readRun(saved: DungeonRunState): DungeonRunState {
    const { roguelike, ...run } = copyRun(saved);
    const kept = sanitizeRoguelikeRun(roguelike, this.content.getDungeon(saved.dungeonId)?.roguelike);
    return { ...run, ...(kept ? { roguelike: kept } : {}) };
  }

  /** Resolve the entrance HexTile for a run, falling back to the party's current tile. */
  private resolveEntranceTile(entry: PartyBattleEntry): HexTile {
    if (entry.dungeonRun) {
      // The entrance is on the party's current map — a dungeon run never switches maps.
      const grid = this.grids.get(entry.serverParty.currentMapId);
      const tile = grid?.getTile(offsetToCube(entry.dungeonRun.entrance));
      if (tile) return tile;
    }
    return entry.serverParty.tile;
  }

  /**
   * End a dungeon run: clear run state and relocate the party to `toTile`.
   * Does NOT touch the battle timer — callers decide whether to restart (bail-out)
   * or let the in-flight result→next-battle cycle pick up overworld combat.
   */
  private exitDungeon(entry: PartyBattleEntry, toTile: HexTile): void {
    this.endDungeonRun(entry);
    entry.serverParty.relocateTo(toTile);
  }

  /** Clear the run state. Every path out of a dungeon goes through here so parked hires rejoin. */
  private endDungeonRun(entry: PartyBattleEntry): void {
    if (!entry.dungeonRun) return;
    entry.dungeonRun = undefined;
    entry.runGauge = undefined;
    entry.battleTimer.dropChoiceHold();
    this.logHenchmen(entry, this.getPartyHenchmen(entry.partyId), name => `${name} rejoins the party.`);
  }

  /** The floor a dungeon run is on; ends the run when its dungeon or floor no longer exists. */
  private currentDungeonFloor(entry: PartyBattleEntry): RunFloor | undefined {
    const run = entry.dungeonRun;
    if (!run) return undefined;
    const floor = this.floorOfRun(run);
    if (!floor) {
      this.announceRunEnded(entry, run, 'world');
      this.endDungeonRun(entry);
    }
    return floor;
  }

  private floorOfRun(run: DungeonRunState): RunFloor | undefined {
    return this.roguelikes.floorOf(run);
  }

  /** Victory inside a dungeon: grant floor rewards, then advance or complete. */
  private handleDungeonFloorCleared(entry: PartyBattleEntry, fighters: readonly string[]): void {
    const run = entry.dungeonRun;
    if (!run) return;
    const dungeon = this.content.getDungeon(run.dungeonId);
    if (!dungeon || !dungeon.roguelike !== !run.roguelike) {
      this.announceRunEnded(entry, run, 'world');
      this.exitDungeon(entry, this.resolveEntranceTile(entry));
      return;
    }

    const floors = runFloors(dungeon, run);
    const floor = floors[run.currentFloorIndex];

    // Bonus floor-clear rewards (per member, in addition to monster loot).
    if (floor?.rewards && floor.rewards.length > 0) {
      if (run.roguelike) this.roguelikes.addFloorRewards(run.roguelike, fighters.filter(username => entry.members.has(username)), floor.rewards);
      else this.grantDungeonRewards(entry, floor.rewards, 'Floor reward');
    }

    run.currentFloorIndex += 1;

    if (run.currentFloorIndex >= floors.length) {
      // Final floor cleared — dungeon complete.
      if (run.roguelike) this.payPots(entry, run.roguelike, dungeon.name);
      for (const username of entry.members) {
        const session = this.getSession(username);
        if (!session) continue;
        session.addLogEntry(`Cleared ${dungeon.name}!`, 'victory');
        session.quests.applyClear(dungeon.id, this.content.getQuestCatalog());
        // One-time first-clear rewards, per player.
        const isFirstClear = !session.hasDungeonCleared(dungeon.id);
        if (isFirstClear) {
          session.markDungeonCleared(dungeon.id);
          session.addAwayMoment('first_clear', `First clear of ${dungeon.name}`);
          const firstClear: LootTally = { xp: 0, gold: 0, items: new Map() };
          const loot = this.runLoot(entry, username);
          if (loot) loot.firstClear = firstClear;
          if (dungeon.firstClearGold && dungeon.firstClearGold > 0) {
            session.grantRewardGold(dungeon.firstClearGold);
            firstClear.gold = dungeon.firstClearGold;
            session.addLogEntry(`First-clear bonus: +${dungeon.firstClearGold} Gold!`, 'loot');
          }
          if (dungeon.firstClearXp && dungeon.firstClearXp > 0) {
            firstClear.xp = session.grantRewardXp(dungeon.firstClearXp, 'First-clear bonus');
          }
          for (const itemId of this.grantRolledRewards(session, dungeon.firstClearRewards ?? [], 'First-clear reward')) addItem(firstClear.items, itemId);
        }
        session.cutsceneMoment('dungeon_cleared', dungeon.id, () => isFirstClear);
      }
      this.onDungeonCleared([...entry.members], dungeon.id);
      this.noteFullClear(entry, dungeon);
      this.recordDungeonOutcome(entry, dungeon, 'cleared');
      this.publishRunResults(entry, dungeon, 'cleared', run.currentFloorIndex);
      this.exitDungeon(entry, this.resolveEntranceTile(entry));
    } else {
      const nextFloor = run.currentFloorIndex + 1;
      for (const username of entry.members) {
        this.getSession(username)?.addLogEntry(`Descending to floor ${nextFloor} of ${floors.length}...`, 'battle');
      }
      if (this.roguelikes.offer(run, entry.members) === 'open') entry.battleTimer.holdForChoice(run.roguelike!.offer!.endsAt);
    }
  }

  private payPots(entry: PartyBattleEntry, run: RoguelikeRunState, dungeonName: string): void {
    this.roguelikes.pay(run, entry.members, dungeonName, (username, { gold, items }) => {
      const loot = this.runLoot(entry, username);
      if (!loot) return;
      loot.gold += gold;
      for (const [itemId, quantity] of Object.entries(items)) loot.items.set(itemId, (loot.items.get(itemId) ?? 0) + quantity);
    });
  }

  private noteFullClear(entry: PartyBattleEntry, dungeon: DungeonDefinition): void {
    const run = entry.runGauge;
    // A deploy can change the floor count mid-run, so the floors won have to add up too.
    if (!run || run.restored || run.floorsCleared !== runFloors(dungeon, entry.dungeonRun ?? {}).length) return;
    const party = [...entry.members].flatMap((username) => {
      const session = this.getSession(username);
      return session?.hasCharacter() ? [{ username, className: session.getClassName() ?? undefined, level: session.getLevel() }] : [];
    });
    this.onFullClear(dungeon, { durationMs: Date.now() - run.startedAt, damage: run.damage, party });
  }

  /** A wipe on any floor ends the run: the party is driven back to the entrance room. */
  private handleDungeonDefeat(entry: PartyBattleEntry): void {
    const run = entry.dungeonRun;
    if (!run) return;
    const name = this.recordRunOutcome(entry, run, 'ejected');
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session) continue;
      session.addLogEntry(`Wiped in ${name} — driven back to the entrance.`, 'defeat');
      session.addAwayMoment('eject', `Driven out of ${name}`);
    }
    const dungeon = this.content.getDungeon(run.dungeonId);
    const lost = this.roguelikes.lose(run.roguelike, entry.members);
    if (dungeon) this.publishRunResults(entry, dungeon, 'ejected', run.currentFloorIndex, lost);
    this.exitDungeon(entry, this.resolveEntranceTile(entry));
  }

  /** The party walked out of the run: journal it for every member, and recap it unless a lone player chose it. */
  private announceLeft(entry: PartyBattleEntry, run: DungeonRunState): void {
    const name = this.recordRunOutcome(entry, run, 'left');
    const shared = entry.members.size > 1;
    for (const username of entry.members) {
      const session = this.getSession(username);
      session?.addLogEntry(`Left ${name}.`, 'move');
      if (shared) session?.addAwayMoment('run_ended', `Left ${name}`);
    }
    this.roguelikes.lose(run.roguelike, entry.members);
  }

  /** Something outside the dungeon ended the run: tell every member. The caller moves the party out. */
  private announceRunEnded(entry: PartyBattleEntry, run: DungeonRunState, cause: 'party' | 'world'): void {
    const name = this.recordRunOutcome(entry, run, 'left', cause === 'party');
    this.logRetreat(entry, `Your run in ${name} has ended because the ${cause} changed.`);
    for (const username of entry.members) this.getSession(username)?.addAwayMoment('run_ended', `Left ${name} when the ${cause} changed`);
    if (cause === 'party') this.roguelikes.lose(run.roguelike, entry.members);
    else if (run.roguelike) this.payPots(entry, run.roguelike, name);
  }

  /** Puts the run's outcome in each member's recap, even with its dungeon gone from content; returns the dungeon's name. */
  private recordRunOutcome(entry: PartyBattleEntry, run: DungeonRunState, outcome: AwayDungeonOutcome, losesPot = true): string {
    const name = this.content.getDungeon(run.dungeonId)?.name ?? 'the dungeon';
    this.recordDungeonOutcome(entry, { id: run.dungeonId, name }, outcome, username => losesPot && this.roguelikes.hasPot(run.roguelike, username));
    return name;
  }

  private recordDungeonOutcome(entry: PartyBattleEntry, dungeon: Pick<DungeonDefinition, 'id' | 'name'>, outcome: AwayDungeonOutcome, losesPot: (username: string) => boolean = () => false): void {
    this.outcomes?.event(entry.members, DUNGEON_EVENTS[outcome]);
    const record = { dungeonId: dungeon.id, name: dungeon.name, outcome };
    for (const username of entry.members) {
      const full = losesPot(username) ? { ...record, potLost: true as const } : record;
      this.getSession(username)?.recordAway(l => recordAwayDungeon(l, full));
    }
  }

  /** The member's tally for the run under way; null outside a dungeon. */
  private runLoot(entry: PartyBattleEntry, username: string): MemberRunLoot | null {
    const run = entry.runGauge;
    if (!run) return null;
    let loot = run.loot.get(username);
    if (!loot) {
      loot = { gold: 0, items: new Map() };
      run.loot.set(username, loot);
    }
    return loot;
  }

  /** Every member gets a card for the run, offline ones too: it waits in their state until they ack it. */
  private publishRunResults(entry: PartyBattleEntry, dungeon: DungeonDefinition, outcome: DungeonRunOutcome, floorsCleared: number, lost?: ReadonlyMap<string, RunPot>): void {
    const run = entry.runGauge;
    const totalFloors = runFloors(dungeon, entry.dungeonRun ?? {}).length;
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session) continue;
      const loot = run?.loot.get(username);
      const lostPot = lost?.get(username);
      const { gold, items } = this.lootOf({ xp: 0, gold: lostPot?.gold ?? 0, items: new Map(Object.entries(lostPot?.items ?? {})) });
      const result: DungeonRunResult = {
        id: randomUUID(),
        dungeonId: dungeon.id,
        name: dungeon.name,
        outcome,
        floorsCleared,
        totalFloors,
        ...(run && !run.restored ? { durationMs: Date.now() - run.startedAt } : {}),
        loot: this.lootOf({ xp: run?.xp.get(username) ?? 0, gold: loot?.gold ?? 0, items: loot?.items ?? new Map() }),
        ...(loot?.firstClear ? { firstClear: this.lootOf(loot.firstClear) } : {}),
        ...(outcome === 'cleared' && dungeonRecordMetrics(dungeon).length > 0 ? { records: true as const } : {}),
        ...(lost && entry.dungeonRun?.roguelike ? { lostPot: { gold, items } } : {}),
      };
      session.setDungeonResult(result);
    }
  }

  private lootOf(tally: LootTally): DungeonLoot {
    const items = [...tally.items].flatMap(([itemId, quantity]) => {
      const def = this.content.getItem(itemId);
      return def ? [{ itemId, name: def.name, rarity: def.rarity, quantity }] : [];
    });
    return { xp: tally.xp, gold: tally.gold, items };
  }

  /** Roll a reward table once per member (respecting per-reward class restrictions) and grant the results. */
  private grantDungeonRewards(entry: PartyBattleEntry, rewards: DungeonReward[], label: string): void {
    for (const username of entry.members) {
      const session = this.getSession(username);
      if (!session) continue;
      const className = session.getClassName();
      const eligible = rewards.filter(r => rewardAppliesToClass(r, className));
      const drops = rollDungeonRewards(eligible);
      for (const { itemId, quantity } of drops) {
        const itemDef = this.content.getItem(itemId);
        if (!itemDef) continue;
        for (let i = 0; i < quantity; i++) {
          if (session.grantRewardItem(itemId)) {
            session.addLogEntry(`${label}: ${itemDef.name}!`, 'loot');
            const loot = this.runLoot(entry, username);
            if (loot) addItem(loot.items, itemId);
          }
        }
      }
    }
  }
}

function newRunGauge(): RunGauge {
  return { startedAt: Date.now(), floorsCleared: 0, damage: emptyDamageTally(), xp: new Map(), loot: new Map() };
}

function addItem(items: Map<string, number>, itemId: string): void {
  items.set(itemId, (items.get(itemId) ?? 0) + 1);
}

/** Inside a dungeon the gauge is the XP per hour this run has paid so far. */
function runGaugeOf(entry: PartyBattleEntry, username: string): ClientXpGauge {
  const run = entry.runGauge;
  if (!run || run.floorsCleared === 0) return { basis: 'run' };
  const hours = Math.max(1, Date.now() - run.startedAt) / 3_600_000;
  return { basis: 'run', perHour: roundToTwoFigures((run.xp.get(username) ?? 0) / hours) };
}

function copyRun(run: DungeonRunState): DungeonRunState {
  return {
    dungeonId: run.dungeonId,
    currentFloorIndex: run.currentFloorIndex,
    entrance: { ...run.entrance },
    ...(run.roguelike ? { roguelike: structuredClone(run.roguelike) } : {}),
  };
}

function humansIn(combat: PartyCombatState): PartyCombatant[] {
  return combat.players.filter(p => !p.isHenchman);
}

/** The engine calls a stalled fight a defeat; someone still standing tells them apart. */
function fightResult(combat: PartyCombatState, result: BattleResult): FightResult {
  if (result === 'victory') return 'win';
  return combat.players.some(p => p.currentHp > 0) ? 'stall' : 'wipe';
}

/** The key this fight's room forecasts, tally and gauge share. */
function battleKey(battle: OverworldBattle): string {
  battle.partyKey ??= fightKey(battle.players, battle.conditions);
  return battle.partyKey;
}

function highestLevel(humans: readonly { level: number }[]): number {
  return Math.max(0, ...humans.map(p => p.level));
}

/** A fight worth a live forecast: it has an elite, boss or raid monster. */
function isToughFight(combat: PartyCombatState): boolean {
  return combat.monsters.some(m => !m.passive && (m.tier ?? 'trash') !== 'trash');
}

function opponentNames(combat: PartyCombatState | null): string {
  const names = [...new Set((combat?.monsters ?? []).filter(m => !m.passive).map(m => m.name))];
  return names.length > 0 ? names.slice(0, 3).join(', ') : 'the enemy';
}

/** Roll an encounter from `table` and report the entry it came from ('' when the fallback pack was used). */
function rollEncounter(
  zoneId: string,
  monsters: Record<string, MonsterDefinition>,
  zones: Record<string, ZoneDefinition>,
  encounters: Record<string, EncounterDefinition>,
  table: EncounterTableEntry[],
): RolledPack & { entryId: string } {
  const first: { roll: number | null } = { roll: null };
  const rng = (): number => {
    const r = Math.random();
    // createPack's first draw is its table pick; replaying it names the entry without an extra draw.
    if (first.roll === null) first.roll = r;
    return r;
  };
  const rolled = createPack(zoneId, monsters, zones, encounters, table, rng);
  const roll = first.roll;
  const entryId = table.length > 0 && roll !== null ? pickWeightedEncounter(table, () => roll).encounterId : '';
  return { ...rolled, entryId };
}
