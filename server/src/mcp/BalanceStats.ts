import {
  ANALYTICS_RANGES, CLASS_DEFINITIONS, OUTCOME_ALL, OUTCOME_MIN_CHARACTERS, OUTCOME_MIN_FIGHTS, OUTCOME_MIN_PLAYERS, OUTCOME_MIN_SALES, goldShareTakenOut, wipeRate,
} from '@idle-party-rpg/shared';
import type { AnalyticsRange, ClassName, OutcomeFightRow, OutcomePartyRow, OutcomeReport } from '@idle-party-rpg/shared';
import { SlidingWindowLimiter } from '../RateLimiter.js';

export const BALANCE_CALLS = { limit: 20, windowMs: 60_000 };
export const BALANCE_CACHE_MS = 60_000;
export const BALANCE_ROWS = { default: 25, max: 100 };
export const BALANCE_SECTIONS = ['xp', 'places', 'parties', 'items', 'skills', 'gold', 'market', 'groups'] as const;
export type BalanceSection = typeof BALANCE_SECTIONS[number];

export interface BalanceQuery {
  days?: AnalyticsRange;
  sections?: readonly BalanceSection[];
  className?: ClassName;
  /** A level band's label. */
  levels?: string;
  zone?: string;
  limit?: number;
}

export interface BalanceSources {
  report(days: AnalyticsRange): Promise<OutcomeReport>;
  zoneOfRoom(roomId: string): string | undefined;
}

/** The game totals report for AI clients: rates only, never a row too small to mean anything. See docs/architecture/mcp.md → Balance stats. */
export class BalanceStats {
  private readonly calls: SlidingWindowLimiter;
  private readonly cache = new Map<AnalyticsRange, { at: number; report: Promise<OutcomeReport> }>();

  constructor(private readonly sources: BalanceSources, private readonly now: () => number = Date.now) {
    this.calls = new SlidingWindowLimiter(BALANCE_CALLS.limit, BALANCE_CALLS.windowMs, now);
  }

  async query(caller: string, query: BalanceQuery) {
    if (!this.calls.tryTake(caller)) return { error: `Too many balance_stats calls: at most ${BALANCE_CALLS.limit} a minute. Wait a minute, then ask for several sections at once.` };
    const days = query.days ?? 30;
    if (!ANALYTICS_RANGES.includes(days)) return { error: `days must be one of ${ANALYTICS_RANGES.join(', ')}` };
    const report = await this.cached(days);
    if (query.levels !== undefined && !report.levelBands.includes(query.levels)) return { error: `levels must be one of ${report.levelBands.join(', ')}` };
    if (query.zone !== undefined && !report.zones.some(zone => zone.id === query.zone)) return { error: `No fights are recorded in a zone with the id "${query.zone}" in this range.` };
    const build = this.sections(report, query);
    const sections = query.sections?.length ? query.sections : BALANCE_SECTIONS;
    return {
      from: report.from, to: report.to, recordedDays: report.recordedDays, rangeDays: report.rangeDays, levelBands: report.levelBands,
      minimums: { players: OUTCOME_MIN_PLAYERS, fights: OUTCOME_MIN_FIGHTS, characters: OUTCOME_MIN_CHARACTERS, sales: OUTCOME_MIN_SALES },
      ...Object.fromEntries(sections.map(section => [section, build[section]()])),
    };
  }

  private cached(days: AnalyticsRange): Promise<OutcomeReport> {
    const held = this.cache.get(days);
    if (held && this.now() - held.at < BALANCE_CACHE_MS) return held.report;
    const report = this.sources.report(days);
    this.cache.set(days, { at: this.now(), report });
    report.catch(() => { if (this.cache.get(days)?.report === report) this.cache.delete(days); });
    return report;
  }

  private sections(r: OutcomeReport, { className, levels, zone, limit = BALANCE_ROWS.default }: BalanceQuery): Record<BalanceSection, () => unknown> {
    const band = levels ?? OUTCOME_ALL;
    const isClass = (id: string): boolean => className === undefined || id === className;
    const top = <Row>(rows: readonly Row[], enough: (row: Row) => boolean) => {
      const kept = rows.filter(enough);
      return { rows: kept.slice(0, limit), notShown: Math.max(0, kept.length - limit), tooFew: rows.length - kept.length };
    };
    const fights = (rows: readonly OutcomeFightRow[]) => {
      const { rows: shown, ...rest } = top([...rows].sort((a, b) => (wipeRate(b) ?? -1) - (wipeRate(a) ?? -1)), row => row.fights >= OUTCOME_MIN_FIGHTS);
      return { ...rest, rows: shown.map(row => ({ id: row.id, name: row.label, fights: row.fights, lostShare: rounded(wipeRate(row)), results: row.results })) };
    };
    return {
      xp: () => r.xp
        .filter(cell => isClass(cell.className) && cell.band === band && cell.xpPerHour !== null)
        .map(cell => ({
          className: cell.className, party: cell.party, players: cell.players, fights: cell.fights, wonShare: share(cell.wins, cell.fights),
          xpPerHour: cell.xpPerHour, xpPerHourBefore: cell.previous.xpPerHour,
        })),
      places: () => ({
        zones: fights(r.zones.filter(row => zone === undefined || row.id === zone)),
        rooms: fights(r.rooms.filter(row => zone === undefined || this.sources.zoneOfRoom(row.id) === zone)),
        ...(zone === undefined ? { encounters: fights(r.encounters), dungeonFloors: fights(r.floors) } : {}),
      }),
      parties: () => fights(r.parties.filter(row => row.band === band && (className === undefined || hasClass(row, className)))),
      items: () => {
        const { rows, ...rest } = top(r.items, item => total(Object.values(item.counts)) >= OUTCOME_MIN_FIGHTS);
        return { ...rest, rows: rows.map(({ id, label, rarity, slot, counts, ignored }) => ({ id, name: label, rarity, slot, counts, ignored })) };
      },
      skills: () => {
        const { rows, ...rest } = top(r.skills.filter(skill => isClass(skill.className)), skill => skill.available >= OUTCOME_MIN_CHARACTERS);
        return {
          ...rest,
          rows: rows.map(skill => ({
            id: skill.id, name: skill.label, className: skill.className, type: skill.type, unlockLevel: skill.unlockLevel,
            available: skill.available, equipped: skill.equipped, equippedShare: share(skill.equipped, skill.available),
            medianLevel: skill.equipped >= OUTCOME_MIN_CHARACTERS ? skill.medianLevel : null,
            equips: skill.equips, unequips: skill.unequips, ignored: skill.ignored,
          })),
        };
      },
      gold: () => ({
        reasons: r.totals.filter(row => row.id.startsWith('gold_')).map(row => ({ id: row.id, name: row.label, gold: row.count, before: row.previous })),
        takenOutShare: rounded(goldShareTakenOut(r.totals, 'count')), takenOutShareBefore: rounded(goldShareTakenOut(r.totals, 'previous')),
        daily: r.gold.daily,
        heldByPlace: r.gold.held,
        held: r.gold.purses.filter(row => row.percentiles !== null && (levels === undefined || row.band === levels))
          .map(row => ({ levels: row.band, players: row.players, ...row.percentiles, richestTenthShare: rounded(row.topShare) })),
      }),
      market: () => {
        const { rows, ...rest } = top(r.market.items, item => item.sales >= OUTCOME_MIN_SALES);
        return {
          daily: r.market.daily,
          items: {
            ...rest,
            rows: rows.map(({ id, label, rarity, sales, units, gold, average, previousAverage, value, listed, unsold }) => ({
              id, name: label, rarity, sales, units, gold, averagePrice: average, averagePriceBefore: previousAverage, fullValue: value,
              listed, unsold, soldShare: share(units, units + unsold),
            })),
          },
        };
      },
      groups: () => {
        const { characters, partied, parties, averageSize, sizes, withHires, hires, combos } = r.groups;
        if (characters < OUTCOME_MIN_CHARACTERS) return { tooFew: true };
        const common = (rows: typeof combos) => rows.filter(row => row.count >= OUTCOME_MIN_PLAYERS).slice(0, limit).map(row => ({ name: row.label, parties: row.count }));
        return {
          characters, partiedShare: share(partied, characters), parties, averageSize: rounded(averageSize),
          sizes: sizes.map(row => ({ players: Number(row.id), parties: row.count })), withHires, hires: common(hires), combos: common(combos),
          daily: r.groups.daily.filter(day => day.players >= OUTCOME_MIN_PLAYERS)
            .map(day => ({ day: day.day, players: day.players, partied: day.partied, partiedTimeShare: share(day.partiedMinutes, day.minutes), averageSize: rounded(day.averageSize) })),
        };
      },
    };
  }
}

function hasClass(row: OutcomePartyRow, className: ClassName): boolean {
  return row.id.split('+')[0].split(',').includes(className);
}

function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

function rounded(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1000) / 1000;
}

function share(part: number, whole: number): number | null {
  return whole === 0 ? null : rounded(part / whole);
}

export const BALANCE_CLASS_NAMES = Object.keys(CLASS_DEFINITIONS) as [ClassName, ...ClassName[]];
