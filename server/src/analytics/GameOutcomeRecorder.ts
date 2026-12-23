import { OUTCOME_ALL, baseItemId, parseItemKey } from '@idle-party-rpg/shared';
import type { AnalyticsRange, GameEvent, GoldPlace, ItemOutcome, OutcomeReport, PartyKind } from '@idle-party-rpg/shared';
import type { FightOutcome, GameOutcomeSink, OutcomeFighter } from '../game/GameOutcomes.js';
import { renameInSet, renameMapKey } from '../game/UsernameKeyed.js';
import { DAY_MS, dayKey, dayNumber } from './days.js';
import { levelBand } from './levelBands.js';
import type { LiveGame } from './LiveReport.js';
import { buildOutcomeReport } from './OutcomeReport.js';
import type { OutcomeDay, OutcomeLabels } from './OutcomeReport.js';
import type { OutcomeStore } from './OutcomeStore.js';
import { OUTCOME_TABLES, PEAK_FIELD, PRESENCE_ANYONE, PRESENCE_PARTIED, add, cellOf, emptyTables, mergeTables } from './OutcomeTables.js';
import type { OutcomeTable, OutcomeTables } from './OutcomeTables.js';

const TICK_MS = 60_000;
/** Two of the longest report range, so it can be compared with the period before it. */
export const OUTCOME_RETENTION_DAYS = 180;
/** Finished days kept in memory while they can't be saved. */
const MAX_UNSAVED_DAYS = 7;

export interface OutcomeSources {
  /** Staff and dev bots. */
  isLeftOut(username: string): boolean;
  labels(): OutcomeLabels;
  /** Copies in bags and worn, by base item id, among players who aren't left out. */
  holdings(isLeftOut: (username: string) => boolean): Map<string, { held: number; worn: number }>;
  /** All the gold there is now, however long its owner has been away. */
  goldHeld(isLeftOut: (username: string) => boolean): Record<GoldPlace, number>;
  /** Characters whose player is here now or was at or after `since`, and their parties. */
  live(isLeftOut: (username: string) => boolean, since: number): LiveGame;
  /** Everyone connected, with how many players are in their party. */
  online(): { username: string; partySize: number }[];
}

interface RecordedDay {
  number: number;
  tables: OutcomeTables;
}

/** Adds up what happens in the game, by UTC day. Never throws into the game. See docs/architecture/analytics.md → Game totals. */
export class GameOutcomeRecorder implements GameOutcomeSink {
  private current: RecordedDay;
  private unsaved: RecordedDay[] = [];
  /** Who has been counted today per `classPlayers` or `presence` cell, only to count them. Never saved. */
  private playersToday = new Map<string, Set<string>>();
  private leftOut = new Map<string, boolean>();
  private enabled = false;
  private dirty = false;
  private failureLogged = false;
  private prunedDay = 0;
  private timer?: ReturnType<typeof setInterval>;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: OutcomeStore,
    private readonly sources: OutcomeSources,
    private readonly now: () => number = Date.now,
  ) {
    this.current = this.emptyDay();
  }

  async load(): Promise<void> {
    try {
      const day = this.emptyDay();
      const saved = await this.store.loadDay(dayKey(day.number * DAY_MS));
      this.current = saved ? { number: day.number, tables: saved } : day;
      this.enabled = true;
    } catch (err) {
      console.error('[Outcomes] Could not load; nothing is counted until the next restart:', err);
    }
  }

  start(): void {
    this.timer = setInterval(() => {
      this.sampleParties();
      void this.tick();
    }, TICK_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.tick();
  }

  fight(fight: FightOutcome): void {
    this.record(tables => {
      const { fighters, hires, result, ms, place } = fight;
      const counted = fighters.filter(fighter => !this.isLeftOut(fighter.username));
      const kind = partyKind(fighters.length, hires);
      for (const fighter of counted) {
        const band = levelBand(fighter.level);
        const key = xpKey(fighter.className, band, kind);
        add(tables.classXp, key, 'fights', 1);
        add(tables.classXp, key, 'ms', ms);
        if (result === 'win') add(tables.classXp, key, 'wins', 1);
        for (const b of [band, OUTCOME_ALL]) {
          for (const k of [kind, OUTCOME_ALL]) this.countPlayer(tables.classPlayers, xpKey(fighter.className, b, k), fighter.username);
        }
      }
      // One person left out changes how the whole party does.
      if (counted.length === 0 || counted.length < fighters.length) return;

      const addFight = (table: OutcomeTable, key: string): void => {
        add(table, key, result, 1);
        add(table, key, 'ms', ms);
      };
      addFight(tables.totals, 'fights');
      addFight(tables.parties, partyMixKey(fighters, hires));
      if ('dungeonId' in place) {
        addFight(tables.floors, `${place.dungeonId}|${place.floor}`);
        return;
      }
      if (!place.boss) {
        addFight(tables.rooms, place.tileId);
        addFight(tables.zones, place.zoneId);
      }
      if (place.encounterId) addFight(tables.encounters, place.encounterId);
    });
  }

  fightXp(fighter: OutcomeFighter, fighters: number, hires: number, xp: number): void {
    this.record(tables => {
      if (this.isLeftOut(fighter.username)) return;
      add(tables.classXp, xpKey(fighter.className, levelBand(fighter.level), partyKind(fighters, hires)), 'xp', xp);
    });
  }

  rewardXp(username: string, className: string, source: 'quest' | 'dungeon' | 'boss', xp: number): void {
    this.record(tables => {
      if (!this.isLeftOut(username)) add(tables.rewardXp, `${className}|${source}`, 'xp', xp);
    });
  }

  item(username: string, itemId: string, outcome: ItemOutcome, count = 1): void {
    this.record(tables => {
      if (!this.isLeftOut(username)) add(tables.items, baseItemId(itemId), outcome, count);
    });
  }

  marketSale(buyer: string, seller: string, itemId: string, units: number, gold: number): void {
    this.record(tables => {
      if (this.isLeftOut(buyer) || this.isLeftOut(seller)) return;
      const key = marketKey(itemId);
      add(tables.market, key, 'sales', 1);
      add(tables.market, key, 'units', units);
      add(tables.market, key, 'gold', gold);
    });
  }

  marketListing(seller: string, itemId: string, change: 'listed' | 'unsold', units: number): void {
    this.record(tables => {
      if (!this.isLeftOut(seller)) add(tables.market, marketKey(itemId), change, units);
    });
  }

  skill(username: string, skillId: string, change: 'equips' | 'unequips'): void {
    this.record(tables => {
      if (!this.isLeftOut(username)) add(tables.skills, skillId, change, 1);
    });
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const seen of this.playersToday.values()) renameInSet(seen, oldUsername, newUsername);
    renameMapKey(this.leftOut, oldUsername, newUsername);
  }

  /** Counts one minute online for everyone connected, by the size of their party. */
  sampleParties(): void {
    this.record(tables => {
      for (const { username, partySize } of this.sources.online()) {
        if (this.isLeftOut(username)) continue;
        add(tables.presence, String(partySize), 'minutes', 1);
        this.countPlayer(tables.presence, PRESENCE_ANYONE, username);
        if (partySize > 1) this.countPlayer(tables.presence, PRESENCE_PARTIED, username);
      }
    });
  }

  event(usernames: Iterable<string>, event: GameEvent, count = 1): void {
    this.record(tables => {
      for (const username of usernames) if (this.isLeftOut(username)) return;
      add(tables.totals, event, 'n', count);
    });
  }

  guildEvent(members: readonly string[], event: GameEvent, count = 1): void {
    this.record(tables => {
      if (!members.every(username => this.isLeftOut(username))) add(tables.totals, event, 'n', count);
    });
  }

  async report(rangeDays: AnalyticsRange): Promise<OutcomeReport> {
    const today = dayNumber(this.now());
    const firstDay = today - rangeDays + 1;
    const saved = new Set(await this.store.days());
    const days: OutcomeDay[] = [];
    const current = emptyTables();
    const previous = emptyTables();
    let recordedDays = 0;
    let previousDays = 0;
    for (let number = firstDay - rangeDays; number <= today; number++) {
      const day = dayKey(number * DAY_MS);
      const inRange = number >= firstDay;
      const tables = this.inMemory(number) ?? (saved.has(day) ? await this.store.loadDay(day) : undefined);
      if (tables) {
        mergeTables(inRange ? current : previous, tables);
        if (inRange) recordedDays++;
        else previousDays++;
      }
      if (inRange) days.push({ day, ...(tables ? { tables } : {}) });
    }
    return buildOutcomeReport({
      rangeDays, days, current, previous, recordedDays, previousDays,
      labels: this.sources.labels(),
      holdings: this.sources.holdings(username => this.isLeftOut(username)),
      goldHeld: this.sources.goldHeld(username => this.isLeftOut(username)),
      live: this.sources.live(username => this.isLeftOut(username), firstDay * DAY_MS),
    });
  }

  /** Saves what changed, and forgets who counts as staff so a new role is noticed. */
  tick(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    this.leftOut.clear();
    this.failureLogged = false;
    this.rollOver();
    this.saving = this.saving.then(() => this.save()).catch(err => {
      this.dirty = true;
      console.error('[Outcomes] Failed to save:', err);
    });
    return this.saving;
  }

  private async save(): Promise<void> {
    while (this.unsaved.length > 0) {
      const day = this.unsaved[0];
      await this.store.saveDay(dayKey(day.number * DAY_MS), day.tables);
      this.unsaved = this.unsaved.filter(waiting => waiting !== day);
    }
    if (this.dirty) {
      this.dirty = false;
      await this.store.saveDay(dayKey(this.current.number * DAY_MS), this.current.tables);
    }
    const today = this.current.number;
    if (today === this.prunedDay) return;
    await this.store.deleteDaysBefore(dayKey((today - OUTCOME_RETENTION_DAYS + 1) * DAY_MS));
    this.prunedDay = today;
  }

  private record(count: (tables: OutcomeTables) => void): void {
    if (!this.enabled) return;
    try {
      this.rollOver();
      count(this.current.tables);
      this.dirty = true;
    } catch (err) {
      if (this.failureLogged) return;
      this.failureLogged = true;
      console.error('[Outcomes] Could not count something:', err);
    }
  }

  /** A clock set back keeps counting into the day already open. */
  private rollOver(): void {
    if (dayNumber(this.now()) <= this.current.number) return;
    if (OUTCOME_TABLES.some(name => this.current.tables[name].size > 0)) this.unsaved = [...this.unsaved, this.current].slice(-MAX_UNSAVED_DAYS);
    this.current = this.emptyDay();
    this.playersToday.clear();
    this.dirty = false;
  }

  private countPlayer(table: OutcomeTable, key: string, username: string): void {
    let seen = this.playersToday.get(key);
    if (!seen) this.playersToday.set(key, seen = new Set());
    if (seen.has(username)) return;
    seen.add(username);
    const cell = cellOf(table, key);
    cell[PEAK_FIELD] = Math.max(cell[PEAK_FIELD] ?? 0, seen.size);
  }

  private isLeftOut(username: string): boolean {
    let out = this.leftOut.get(username);
    if (out === undefined) this.leftOut.set(username, out = this.sources.isLeftOut(username));
    return out;
  }

  private inMemory(number: number): OutcomeTables | undefined {
    if (number === this.current.number) return this.enabled ? this.current.tables : undefined;
    return this.unsaved.find(day => day.number === number)?.tables;
  }

  private emptyDay(): RecordedDay {
    return { number: dayNumber(this.now()), tables: emptyTables() };
  }
}

function marketKey(itemId: string): string {
  return parseItemKey(itemId)?.destinationTileId ? baseItemId(itemId) : itemId;
}

function partyKind(fighters: number, hires: number): PartyKind {
  if (fighters > 1) return 'party';
  return hires > 0 ? 'hires' : 'solo';
}

export function xpKey(className: string, band: string, party: string): string {
  return `${className}|${band}|${party}`;
}

/** `Knight,Priest+1|5-9`: classes in order, hires, and the band of the highest level. */
function partyMixKey(fighters: readonly OutcomeFighter[], hires: number): string {
  const classes = fighters.map(fighter => fighter.className).sort().join(',');
  return `${classes}${hires > 0 ? `+${hires}` : ''}|${levelBand(Math.max(...fighters.map(fighter => fighter.level)))}`;
}
