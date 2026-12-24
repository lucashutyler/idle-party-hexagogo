import fs from 'fs/promises';
import path from 'path';
import { GAME_VERSION, DEV_SEED_MARKER_ZONE_ID } from '@idle-party-rpg/shared';
import { PlayerManager } from './PlayerManager.js';
import { WorldGrids } from './WorldGrids.js';
import type { GameStateStore } from './GameStateStore.js';
import { GuildStore } from './social/GuildStore.js';
import { TradeStore } from './social/TradeStore.js';
import { JsonCommissionStore } from './social/CommissionStore.js';
import { JsonGuildScoreStore } from './social/GuildScoreStore.js';
import type { GuildScoreStore } from './social/GuildScoreStore.js';
import { JsonDungeonRecordStore } from './DungeonRecordStore.js';
import type { DungeonRecordStore } from './DungeonRecordStore.js';
import { JsonGuildWarStore } from './GuildWarStore.js';
import type { GuildWarStore } from './GuildWarStore.js';
import type { CommissionStore } from './social/CommissionStore.js';
import { JsonMarketStore } from './social/MarketStore.js';
import type { MarketStore } from './social/MarketStore.js';
import { JsonMailboxStore } from './social/MailboxStore.js';
import type { MailboxStore } from './social/MailboxStore.js';
import { JsonCosmeticGrantStore } from './cosmetics/CosmeticGrantStore.js';
import { JsonSeasonStore } from './seasons/SeasonStore.js';
import type { SeasonStore } from './seasons/SeasonStore.js';
import { JsonArenaStore } from './arena/ArenaStore.js';
import type { ArenaStore } from './arena/ArenaStore.js';
import type { CosmeticGrantStore } from './cosmetics/CosmeticGrantStore.js';
import { JsonSaveJournalStore, replaySaveJournal } from './SaveJournal.js';
import type { SaveJournalStore } from './SaveJournal.js';
import { JsonOutboxStore } from './social/OutboxStore.js';
import type { OutboxStore } from './social/OutboxStore.js';
import { ContentStore } from './ContentStore.js';
import { VersionStore } from './VersionStore.js';
import { ForecastService } from './ForecastService.js';
import type { AccountStore } from '../auth/AccountStore.js';
import { DeployScheduler } from './DeployScheduler.js';
import type { DeployResult } from './DeployScheduler.js';
import { createDeployScheduleStore } from './DeployScheduleStore.js';
import { findCutsceneIssues } from './CutsceneContent.js';
import { findBossIssues } from './BossContent.js';
import { findLoreIssues } from './LoreContent.js';
import { seasonWarnings } from './SeasonContent.js';
import { arenaWarnings } from './ArenaContent.js';
import { findFactionIssues } from './FactionContent.js';
import { needsProblem } from './ContentNeeds.js';
import { diffSnapshots } from './ContentDiff.js';
import { checkSceneryAhead } from './SceneryChecks.js';
import { preserveTileGuids } from './TileGuids.js';
import { seedDevContent, seedDevPlayers } from './DevSeed.js';

const SAVE_INTERVAL_MS = 30_000; // Save every 30 seconds
const CRAFT_TICK_MS = 1000;       // Check craft completions every 1s
const FRIEND_INVITE_TICK_MS = 5_000;
const VERSION_FILE = path.resolve('data', 'game-version.txt');
const FORECAST_LOG_EVERY_MS = 60_000;

export { preserveTileGuids };

export class GameLoop {
  readonly playerManager!: PlayerManager;
  readonly contentStore: ContentStore;
  readonly versionStore: VersionStore;
  readonly deploySchedule: DeployScheduler;
  readonly forecaster: ForecastService;
  private store: GameStateStore;
  private guildStore: GuildStore;
  private guildScoreStore: GuildScoreStore;
  private readonly dungeonRecordStore: DungeonRecordStore = new JsonDungeonRecordStore();
  private readonly guildWarStore: GuildWarStore = new JsonGuildWarStore();
  private readonly marketStore: MarketStore = new JsonMarketStore();
  private tradeStore: TradeStore;
  private commissionStore: CommissionStore;
  private mailboxStore: MailboxStore;
  private readonly saveJournal: SaveJournalStore = new JsonSaveJournalStore();
  private outboxStore: OutboxStore;
  private readonly cosmeticGrantStore: CosmeticGrantStore = new JsonCosmeticGrantStore();
  private readonly seasonStore: SeasonStore = new JsonSeasonStore();
  private readonly arenaStore: ArenaStore = new JsonArenaStore();
  /** Runs once the player manager exists and before any player is in it. What it rejects with stops the start. */
  beforeRestore?: (playerManager: PlayerManager) => Promise<void>;
  private saveInterval?: ReturnType<typeof setInterval>;
  /** Memory holds only part of the files, so nothing may be saved. Stays set when the start fails. */
  private starting = false;
  private craftTickInterval?: ReturnType<typeof setInterval>;
  private friendInviteInterval?: ReturnType<typeof setInterval>;
  private saveChain: Promise<void> = Promise.resolve();
  private deployChain: Promise<unknown> = Promise.resolve();
  private stopping = false;
  private grids!: WorldGrids;

  constructor(store: GameStateStore) {
    this.contentStore = new ContentStore();
    this.versionStore = new VersionStore();
    this.deploySchedule = new DeployScheduler({
      store: createDeployScheduleStore(),
      versions: this.versionStore,
      deploy: (versionId, options) => this.deployVersion(versionId, options),
    });
    this.guildStore = new GuildStore();
    this.guildScoreStore = new JsonGuildScoreStore();
    this.tradeStore = new TradeStore();
    this.commissionStore = new JsonCommissionStore();
    this.forecaster = new ForecastService({ logEveryMs: FORECAST_LOG_EVERY_MS });
    this.mailboxStore = new JsonMailboxStore();
    this.outboxStore = new JsonOutboxStore();
    this.store = store;
  }

  /**
   * Load content, build grid, init player manager, restore saves, start periodic saving.
   * Call once after construction, before accepting connections.
   */
  async init(accountStore: AccountStore): Promise<void> {
    this.starting = true;
    let t: number;

    // Load game content from data/*.json (seeds defaults if files missing)
    t = performance.now();
    await this.contentStore.load();
    console.log(`[Startup] ContentStore loaded in ${(performance.now() - t).toFixed(1)}ms`);

    // Dev-only: inject 20 procedurally-generated zones and ~1000 rooms
    // so the map has real scale to work against. Idempotent — skipped once
    // the dev raid dungeon exists; an older dev world is upgraded once.
    // (Version-snapshot sync happens below.)
    const isDev = process.env.NODE_ENV !== 'production';
    let devContentAdded = false;
    if (isDev) {
      devContentAdded = await seedDevContent(this.contentStore);
    }

    t = performance.now();
    await this.versionStore.load();
    console.log(`[Startup] VersionStore loaded in ${(performance.now() - t).toFixed(1)}ms`);

    await this.deploySchedule.load();

    // Ensure at least one active version exists (first boot / fresh install)
    const activeId = this.versionStore.getActiveVersionId();
    if (!activeId) {
      const snapshot = this.contentStore.toSnapshot();
      const version = await this.versionStore.createDraft('1', null, snapshot);
      await this.versionStore.publish(version.id);
      await this.versionStore.setActive(version.id);
      console.log(`[GameLoop] Created initial version "1" (${version.id})`);
    } else if (isDev) {
      // In dev, keep the active version's snapshot in sync with the
      // live ContentStore whenever the dev seed has been applied.
      // Catches two cases:
      //   (a) the seed just ran this boot (devContentAdded === true)
      //   (b) the seed ran on a prior boot but the active version
      //       was created before the dev seed code existed, so its
      //       snapshot still doesn't contain the dev marker zone
      // Without this, an admin deploy of the active version would
      // play back the stale snapshot and wipe the dev content.
      let needsSync = devContentAdded;
      if (!needsSync) {
        try {
          const snap = await this.versionStore.loadSnapshot(activeId);
          needsSync = !snap.zones.some(z => z.id === DEV_SEED_MARKER_ZONE_ID);
        } catch (err) {
          console.warn('[GameLoop] Could not load active version snapshot for sync check:', err);
        }
      }
      if (needsSync) {
        await this.versionStore.saveSnapshot(activeId, this.contentStore.toSnapshot());
        console.log(`[GameLoop] Synced active version snapshot with dev seed content (${activeId})`);
      }
    }

    // Build per-map hex grids from content store world data
    t = performance.now();
    this.grids = new WorldGrids(this.contentStore);
    console.log(`[Startup] World grids built (${this.grids.totalSize()} tiles across ${this.grids.mapIds().length} map(s)) in ${(performance.now() - t).toFixed(1)}ms`);

    const replayed = await replaySaveJournal(this.saveJournal, { guilds: this.guildStore, players: this.store, mailboxes: this.mailboxStore, trades: this.tradeStore, commissions: this.commissionStore, guildWar: this.guildWarStore, market: this.marketStore });
    if (replayed) console.log('[Startup] Finished a save that was cut short');

    // Loaded before the player manager exists, so a shutdown signal can't save an empty set over either file.
    t = performance.now();
    await this.guildStore.load();
    console.log(`[Startup] GuildStore loaded in ${(performance.now() - t).toFixed(1)}ms`);
    t = performance.now();
    const savedMailboxes = await this.mailboxStore.load();
    const savedGuildScores = await this.guildScoreStore.load();
    const savedDungeonRecords = await this.dungeonRecordStore.load();
    const savedGuildWar = await this.guildWarStore.load();
    console.log(`[Startup] MailboxStore loaded in ${(performance.now() - t).toFixed(1)}ms`);

    // Create player manager now that grids + content are ready
    (this as { playerManager: PlayerManager }).playerManager = new PlayerManager(
      this.grids,
      this.contentStore,
      this.guildStore,
      accountStore,
      this.store,
      this.mailboxStore,
      this.saveJournal,
      this.tradeStore,
      this.commissionStore,
      this.guildWarStore,
      this.marketStore,
    );
    await this.beforeRestore?.(this.playerManager);
    this.playerManager.guildWar.restore(savedGuildWar);
    this.playerManager.partyBattles.setForecaster(this.forecaster);
    this.playerManager.followRenames(this.forecaster);

    this.playerManager.mailboxes.restore(savedMailboxes);
    await this.playerManager.outbox.open(this.outboxStore);
    await this.playerManager.cosmeticGrants.open(this.cosmeticGrantStore);
    this.playerManager.guildScores.restore(savedGuildScores);
    await this.playerManager.seasons.open(this.seasonStore);
    await this.playerManager.arenas.open(this.arenaStore);
    this.contentStore.arenaPrizesInPlay = () => this.playerManager.arenas.prizesInPlay();
    this.contentStore.prizesInPlay = seasons => this.playerManager.seasons.prizesInPlay(seasons);
    this.playerManager.dungeonRecords.restore(savedDungeonRecords, id => this.contentStore.getDungeon(id) !== undefined);

    this.playerManager.tickGuilds();
    this.playerManager.tickWorldEvents();
    this.playerManager.tickBosses();

    t = performance.now();
    const savedTrades = await this.tradeStore.load();
    const droppedTradeGold = this.playerManager.trades.restoreFromSaveData(savedTrades);
    console.log(`[Startup] TradeStore loaded (${savedTrades.length} trades) in ${(performance.now() - t).toFixed(1)}ms`);

    const savedCommissions = await this.commissionStore.load();
    this.playerManager.commissions.restore(savedCommissions);
    this.playerManager.market.system.restore(await this.marketStore.load());

    t = performance.now();
    const saves = await this.store.loadAll();
    console.log(`[Startup] Save files loaded (${saves.length} players) in ${(performance.now() - t).toFixed(1)}ms`);

    // Dev-only: drop 100 bot saves on disk if they don't exist yet,
    // then fold them into the saves array so restoreFromSaveData
    // builds the in-memory sessions (= they show up as other players
    // on the map).
    if (process.env.NODE_ENV !== 'production') {
      const newBots = await seedDevPlayers(this.store, accountStore, this.contentStore.getWorld().tiles);
      if (newBots.length > 0) saves.push(...newBots);
    }

    if (saves.length > 0) {
      t = performance.now();
      this.playerManager.restoreFromSaveData(saves);
      console.log(`[Startup] Sessions restored in ${(performance.now() - t).toFixed(1)}ms`);
    } else {
      console.log('[GameLoop] No save files found — fresh start');
    }

    // Entries taken in from old saves must be in the store before any player save drops them.
    await this.playerManager.saveMailboxes();

    // After that save: what these put in a mailbox may only be written with the trades and commissions it left.
    this.playerManager.returnDroppedTradeGold(droppedTradeGold);
    const orphaned = this.playerManager.reconcileCommissions();
    if (orphaned > 0) console.log(`[Startup] Returned ${orphaned} commission(s) whose job was lost`);

    this.starting = false;
    await this.playerManager.tickSeasons();

    // Announce new version to all restored sessions if GAME_VERSION changed
    let lastVersion = '';
    try { lastVersion = (await fs.readFile(VERSION_FILE, 'utf-8')).trim(); } catch { /* first boot */ }
    if (lastVersion !== GAME_VERSION) {
      this.playerManager.broadcastServerMessage(`Update ${GAME_VERSION}! Check Settings > Patch Notes for details.`);
      await fs.writeFile(VERSION_FILE, GAME_VERSION, 'utf-8');
      console.log(`[GameLoop] Version updated: ${lastVersion || '(none)'} → ${GAME_VERSION}`);
    }

    this.saveInterval = setInterval(() => {
      this.saveAll().catch(err => console.error('[GameLoop] Periodic save failed:', err));
    }, SAVE_INTERVAL_MS);

    this.craftTickInterval = setInterval(() => {
      try { this.playerManager.tickAllCrafting(); }
      catch (err) { console.error('[GameLoop] Craft tick failed:', err); }
      try { this.playerManager.tickPartyTrips(); }
      catch (err) { console.error('[GameLoop] Party trip tick failed:', err); }
      try { this.playerManager.tickWeeklyQuests(); }
      catch (err) { console.error('[GameLoop] Weekly quest tick failed:', err); }
      try { this.playerManager.tickWorldEvents(); }
      catch (err) { console.error('[GameLoop] World event tick failed:', err); }
      try { this.playerManager.tickBosses(); }
      catch (err) { console.error('[GameLoop] Timed boss tick failed:', err); }
      try { this.playerManager.tickGuilds(); }
      catch (err) { console.error('[GameLoop] Guild tick failed:', err); }
      this.playerManager.tickSeasons().catch(err => console.error('[GameLoop] Season tick failed:', err));
      this.playerManager.tickArenas().catch(err => console.error('[GameLoop] Arena tick failed:', err));
      this.tickGuildWar().catch(err => console.error('[GameLoop] Guild room battles failed:', err));
      this.playerManager.tickWeeklyStats().catch(err => console.error('[GameLoop] Weekly summaries failed:', err));
      this.playerManager.notify.flushDigests().catch(err => console.error('[GameLoop] Notification summaries failed:', err));
      this.deploySchedule.tick().catch(err => console.error('[GameLoop] Scheduled deploy failed:', err));
    }, CRAFT_TICK_MS);

    this.friendInviteInterval = setInterval(() => {
      try { this.playerManager.tickFriendInvites(); }
      catch (err) { console.error('[GameLoop] Friend invite tick failed:', err); }
    }, FRIEND_INVITE_TICK_MS);

    console.log(`[GameLoop] Periodic save every ${SAVE_INTERVAL_MS / 1000}s, craft tick every ${CRAFT_TICK_MS / 1000}s`);
  }

  /**
   * Save all player state. Passes run one at a time, so shutdown waits for a periodic pass in flight.
   */
  saveAll(): Promise<void> {
    const pass = () => this.savePass();
    this.saveChain = this.saveChain.then(pass, pass);
    return this.saveChain;
  }

  /**
   * Graceful shutdown: add log entries, save, stop timer.
   */
  async shutdown(): Promise<void> {
    if (this.starting) {
      console.log('[GameLoop] Stopped before the start was done; the files stay as they are');
      return;
    }
    if (this.saveInterval) {
      clearInterval(this.saveInterval);
      this.saveInterval = undefined;
    }
    if (this.craftTickInterval) {
      clearInterval(this.craftTickInterval);
      this.craftTickInterval = undefined;
    }
    // Both at once: a fight of one may be waiting for a fight of the other.
    await Promise.all([this.playerManager.arenas.stop(), this.playerManager.guildWar.stop()]);
    clearInterval(this.friendInviteInterval);
    await this.playerManager.stopWeeklyStats();
    await this.deploySchedule.stop();
    this.stopping = true;
    await this.deployChain;
    this.forecaster.stop();
    // Drain craft completions one last time so jobs that finished between ticks aren't lost.
    this.playerManager.tickAllCrafting();

    this.playerManager.addShutdownLog();
    await this.saveAll();
    await this.playerManager.notify.stopDigests().catch(err => console.error('[GameLoop] Waiting summaries could not be saved:', err));
    console.log('[GameLoop] State saved on shutdown');
  }

  /**
   * Deploy a published version: replace live content, rebuild grid, relocate displaced parties.
   * Deploys run one at a time. With `onlyIfLive` it is refused unless that version is still the live one.
   */
  deployVersion(versionId: string, options: { onlyIfLive?: string | null } = {}): Promise<DeployResult> {
    if (this.stopping) return Promise.resolve({ success: false, error: 'The server is shutting down, so nothing was deployed. Try again in a minute.' });
    const deploy = this.deployChain.then(() => this.runDeploy(versionId, options.onlyIfLive));
    this.deployChain = deploy.catch(() => {});
    return deploy;
  }

  private async runDeploy(versionId: string, onlyIfLive: string | null | undefined): Promise<DeployResult> {
    const version = this.versionStore.get(versionId);
    if (!version) return { success: false, error: 'Version not found.' };
    if (version.status !== 'published') return { success: false, error: 'Only published versions can be deployed.' };
    const tooNew = needsProblem(version.needs);
    if (tooNew) return { success: false, error: tooNew };
    const live = this.versionStore.getActive();
    if (onlyIfLive !== undefined && (live?.id ?? null) !== onlyIfLive) {
      const expected = (onlyIfLive && this.versionStore.get(onlyIfLive)?.name) || 'a deleted version';
      return { success: false, error: `The live version is not the one expected: it was "${expected}" and is now "${live?.name ?? 'none'}".` };
    }

    // 1. Load snapshot and preserve live GUIDs where tiles match by (map, col, row).
    //    This keeps player unlock data valid after deploying an old snapshot.
    const snapshot = await this.versionStore.loadSnapshot(versionId);
    await checkSceneryAhead(snapshot.mapScenery);
    const backup = await this.keepUnsavedLive(version.name);
    const liveWorld = this.contentStore.getWorld();
    preserveTileGuids(liveWorld.tiles, snapshot.world.tiles, snapshot.quests, snapshot.cutscenes, snapshot.lore, snapshot.bossSchedules);
    await this.contentStore.replaceAll(snapshot);
    const deployed = this.contentStore.toSnapshot();
    const warnings = [...findCutsceneIssues(deployed), ...findLoreIssues(deployed), ...findBossIssues(deployed), ...findFactionIssues(deployed)].map(issue => issue.message)
      .concat(seasonWarnings(deployed, this.contentStore.prizesInPlay), arenaWarnings(deployed, this.contentStore.arenaPrizesInPlay));
    for (const warning of warnings) console.warn(`[GameLoop] Deployed with a problem: ${warning}`);

    // 2. Rebuild grid, refresh party tiles, relocate displaced parties
    const relocated = this.rebuildGridAndRelocate();

    // 2b. Reconcile every session's skill loadout against the new content —
    //     all sessions, not just online ones (idle sessions keep fighting).
    for (const session of this.playerManager.getAllSessions()) {
      session.autoUnlockSkills();
      session.syncLore();
    }

    // 3. Set as active version
    await this.versionStore.setActive(versionId);

    // 4. Save all state
    await this.saveAll();

    // 5. Notify all connected clients that the world has changed
    this.playerManager.broadcastToAll({ type: 'world_update' });

    // 6. Send updated state to all connected players (zone/position may have changed)
    for (const username of this.playerManager.getOnlinePlayers()) {
      this.playerManager.sendStateToPlayer(username);
    }

    console.log(`[GameLoop] Deployed version "${version.name}" (${versionId}), relocated ${relocated} parties`);
    return { success: true, relocated, ...(warnings.length > 0 ? { warnings } : {}), ...(backup ? { backup } : {}) };
  }

  /** Saves the live content as a version when the active one doesn't hold all of it, such as after an edit made straight to the live game. */
  private async keepUnsavedLive(replacedBy: string): Promise<DeployResult['backup']> {
    const active = this.versionStore.getActive();
    const live = this.contentStore.toSnapshot();
    const saved = active && await this.versionStore.loadSnapshot(active.id).catch((err: unknown) => {
      console.error('[GameLoop] Could not read the active version:', err);
      return undefined;
    });
    if (saved && diffSnapshots(saved, live).length === 0) return undefined;
    const { id, name } = await this.versionStore.createDraft(`Live before "${replacedBy}"`, active?.id ?? null, live);
    await this.versionStore.publish(id);
    return { id, name };
  }

  /**
   * Rebuild the grid and relocate any parties on unreachable tiles.
   * Used after any content change (deploy or direct tile edit).
   * Returns the number of parties relocated.
   */
  rebuildGridAndRelocate(): number {
    this.grids.rebuild();
    this.playerManager.partyBattles.refreshAllPartyTiles(this.grids);
    const relocated = this.playerManager.relocateDisplacedParties(this.grids, this.contentStore);
    this.playerManager.partyBattles.endOrphanedRuns();
    return relocated;
  }

  /** Not part of `tickGuilds`, which also runs at boot, when no fighter is restored yet and every team would look empty. */
  private async tickGuildWar(): Promise<void> {
    if (await this.playerManager.guildWar.tick()) await this.saveAll();
  }

  private async savePass(): Promise<void> {
    const count = this.playerManager.sessionCount;
    const started = performance.now();
    await this.playerManager.saveAll(this.store);
    if (count > 0) console.log(`[GameLoop] Saved ${count} session(s) in ${(performance.now() - started).toFixed(0)} ms`);
    await this.playerManager.seasons.flush().catch(err => console.error('[GameLoop] Failed to save the season:', err));
    await this.playerManager.arenas.flush().catch(err => console.error('[GameLoop] Failed to save the arenas:', err));
    await this.guildScoreStore.save(this.playerManager.guildScores.snapshot());
    await this.dungeonRecordStore.save(this.playerManager.dungeonRecords.snapshot());
    await this.contentStore.persistIfDirty();
    await this.versionStore.save();
  }
}
