import {
  ALL_CLASS_NAMES, CLASS_DEFINITIONS, FIGHT_RESULTS, GAME_EVENTS, IGNORED_ITEM, ITEM_OUTCOMES, OUTCOME_ALL, OUTCOME_MIN_FIGHTS, OUTCOME_MIN_PLAYERS, OUTCOME_MIN_SALES, PARTY_KINDS, describeVariant, itemSellValue,
} from '@idle-party-rpg/shared';
import type {
  AnalyticsRange, FightResult, GameEvent, GoldPlace, ItemDefinition, ItemOutcome, OutcomeFightRow, OutcomeItemRow, OutcomeMarketDay, OutcomePartyRow, OutcomePriceRow, OutcomeReport, OutcomeXpCell, OutcomeXpSample, PartyKind,
} from '@idle-party-rpg/shared';
import { LEVEL_BAND_LABELS } from './levelBands.js';
import { goldDays, groupReport, purseRows, skillRows } from './LiveReport.js';
import type { LiveGame } from './LiveReport.js';
import { OVERFLOW_KEY, mergeCell } from './OutcomeTables.js';
import type { OutcomeCell, OutcomeTable, OutcomeTables } from './OutcomeTables.js';

const HOUR_MS = 3_600_000;
const RESULTS = Object.keys(FIGHT_RESULTS) as FightResult[];
const OVERFLOW_LABEL = 'Everything else';

/** Names from the live content; undefined for something no longer in it. */
export interface OutcomeLabels {
  zone(id: string): string | undefined;
  encounter(id: string): string | undefined;
  dungeon(id: string): string | undefined;
  room(id: string): string | undefined;
  item(id: string): ItemDefinition | undefined;
}

export interface OutcomeDay {
  day: string;
  tables?: OutcomeTables;
}

export interface OutcomeReportInput {
  rangeDays: AnalyticsRange;
  /** Every day of the range, oldest first. */
  days: readonly OutcomeDay[];
  current: OutcomeTables;
  previous: OutcomeTables;
  recordedDays: number;
  previousDays: number;
  labels: OutcomeLabels;
  holdings: ReadonlyMap<string, { held: number; worn: number }>;
  goldHeld: Record<GoldPlace, number>;
  live: LiveGame;
}

export function buildOutcomeReport(input: OutcomeReportInput): OutcomeReport {
  const { rangeDays, days, current, previous, labels } = input;
  const label = (name: (id: string) => string | undefined) => (id: string): string => (id === OVERFLOW_KEY ? OVERFLOW_LABEL : name(id) ?? `${id} (removed)`);
  return {
    rangeDays,
    from: days[0].day,
    to: days[days.length - 1].day,
    recordedDays: input.recordedDays,
    previousDays: input.previousDays,
    minPlayers: OUTCOME_MIN_PLAYERS,
    minFights: OUTCOME_MIN_FIGHTS,
    levelBands: [...LEVEL_BAND_LABELS],
    classes: ALL_CLASS_NAMES.map(id => ({ id, label: CLASS_DEFINITIONS[id].displayName })),
    daily: days.map(({ day, tables }) => {
      const cell = tables?.totals.get('fights') ?? {};
      const { fights, results } = fightRow('fights', '', cell);
      return { day, fights, lost: results.wipe + results.stall, ms: cell.ms ?? 0, levels: tables?.totals.get('level_up')?.n ?? 0 };
    }),
    fights: fightRow('fights', 'Fights', current.totals.get('fights')),
    previousFights: fightRow('fights', 'Fights', previous.totals.get('fights')),
    totals: (Object.entries(GAME_EVENTS) as [GameEvent, string][])
      .map(([id, name]) => ({ id, label: name, count: current.totals.get(id)?.n ?? 0, previous: previous.totals.get(id)?.n ?? 0 })),
    xp: xpCells(days, current, previous),
    xpSources: ALL_CLASS_NAMES.map(className => ({
      className,
      label: CLASS_DEFINITIONS[className].displayName,
      fights: [...current.classXp].reduce((sum, [key, cell]) => sum + (key.startsWith(`${className}|`) ? cell.xp ?? 0 : 0), 0),
      quests: current.rewardXp.get(`${className}|quest`)?.xp ?? 0,
      dungeons: current.rewardXp.get(`${className}|dungeon`)?.xp ?? 0,
      bosses: current.rewardXp.get(`${className}|boss`)?.xp ?? 0,
    })),
    zones: fightRows(current.zones, label(labels.zone)),
    encounters: fightRows(current.encounters, label(labels.encounter)),
    floors: fightRows(current.floors, label(id => floorLabel(id, labels))),
    rooms: fightRows(current.rooms, label(labels.room)),
    parties: partyRows(current.parties),
    items: itemRows(current.items, input),
    gold: { daily: goldDays(days), purses: purseRows(input.live.characters), held: input.goldHeld },
    market: { daily: marketDays(days), items: priceRows(input) },
    skills: skillRows(input.live, current),
    groups: groupReport(input.live, days),
  };
}

function floorLabel(id: string, labels: OutcomeLabels): string | undefined {
  const at = id.lastIndexOf('|');
  const dungeon = labels.dungeon(id.slice(0, at));
  return dungeon && `${dungeon}, floor ${id.slice(at + 1)}`;
}

function fightRow(id: string, label: string, cell: OutcomeCell = {}): OutcomeFightRow {
  const results = Object.fromEntries(RESULTS.map(result => [result, cell[result] ?? 0])) as Record<FightResult, number>;
  return { id, label, fights: RESULTS.reduce((sum, result) => sum + results[result], 0), results };
}

function fightRows(table: OutcomeTable, labelOf: (id: string) => string): OutcomeFightRow[] {
  return [...table].map(([id, cell]) => fightRow(id, labelOf(id), cell)).sort((a, b) => b.fights - a.fights);
}

/** One row per mix and level band, and one per mix over every level. */
function partyRows(table: OutcomeTable): OutcomePartyRow[] {
  const everyLevel = new Map<string, OutcomeCell>();
  const rows: OutcomePartyRow[] = [];
  for (const [key, cell] of table) {
    const [mix, band] = key === OVERFLOW_KEY ? [key, OUTCOME_ALL] : key.split('|');
    if (band !== OUTCOME_ALL) rows.push({ ...fightRow(mix, partyLabel(mix), cell), band });
    let total = everyLevel.get(mix);
    if (!total) everyLevel.set(mix, total = {});
    mergeCell(total, cell);
  }
  for (const [mix, cell] of everyLevel) rows.push({ ...fightRow(mix, partyLabel(mix), cell), band: OUTCOME_ALL });
  return rows.sort((a, b) => b.fights - a.fights);
}

function partyLabel(mix: string): string {
  if (mix === OVERFLOW_KEY) return OVERFLOW_LABEL;
  const [classes, hires] = mix.split('+');
  return `${classes.split(',').join(' + ')}${hires ? ` + ${hires} hire${hires === '1' ? '' : 's'}` : ''}`;
}

/** The table with every key also counted under "all" bands and "all" party kinds. */
function xpTotals(tables: OutcomeTables | undefined): Map<string, OutcomeCell> {
  const totals = new Map<string, OutcomeCell>();
  for (const [key, cell] of tables?.classXp ?? []) {
    const [className, band, party] = key.split('|');
    for (const b of [band, OUTCOME_ALL]) {
      for (const p of [party, OUTCOME_ALL]) {
        const wide = `${className}|${b}|${p}`;
        let total = totals.get(wide);
        if (!total) totals.set(wide, total = {});
        mergeCell(total, cell);
      }
    }
  }
  return totals;
}

function xpSample(cell: OutcomeCell | undefined, players: number): OutcomeXpSample {
  const { fights = 0, wins = 0, ms = 0, xp = 0 } = cell ?? {};
  return { players, fights, wins, ms, xpPerHour: players >= OUTCOME_MIN_PLAYERS && ms > 0 ? Math.round((xp * HOUR_MS) / ms) : null };
}

function xpCells(days: readonly OutcomeDay[], current: OutcomeTables, previous: OutcomeTables): OutcomeXpCell[] {
  const playersIn = (tables: OutcomeTables | undefined, key: string): number => tables?.classPlayers.get(key)?.players ?? 0;
  const now = xpTotals(current);
  const before = xpTotals(previous);
  const byDay = days.map(({ tables }) => ({ tables, totals: xpTotals(tables) }));
  const cells: OutcomeXpCell[] = [];
  for (const className of ALL_CLASS_NAMES) {
    for (const band of [OUTCOME_ALL, ...LEVEL_BAND_LABELS]) {
      for (const party of [OUTCOME_ALL, ...Object.keys(PARTY_KINDS)] as (PartyKind | typeof OUTCOME_ALL)[]) {
        const key = `${className}|${band}|${party}`;
        if (!now.has(key) && !before.has(key)) continue;
        cells.push({
          className, band, party,
          ...xpSample(now.get(key), playersIn(current, key)),
          previous: xpSample(before.get(key), playersIn(previous, key)),
          daily: byDay.map(({ tables, totals }) => xpSample(totals.get(key), playersIn(tables, key)).xpPerHour),
        });
      }
    }
  }
  return cells;
}

function marketDays(days: readonly OutcomeDay[]): OutcomeMarketDay[] {
  return days.map(({ day, tables }) => {
    const total = (field: string): number => [...tables?.market.values() ?? []].reduce((sum, cell) => sum + (cell[field] ?? 0), 0);
    return { day, sales: total('sales'), gold: total('gold'), fees: tables?.totals.get('gold_market_fees')?.n ?? 0 };
  });
}

/** Best sellers by gold first. */
function priceRows({ days, current, previous, labels }: OutcomeReportInput): OutcomePriceRow[] {
  return [...current.market].map(([id, cell]): OutcomePriceRow => {
    const def = labels.item(id);
    const { listed = 0, unsold = 0, sales = 0, units = 0, gold = 0 } = cell;
    const average = id === OVERFLOW_KEY ? null : typicalPrice(cell);
    return {
      id, listed, unsold, sales, units, gold, average,
      label: id === OVERFLOW_KEY ? OVERFLOW_LABEL : def ? copyLabel(def, labels) : `${id} (removed)`,
      rarity: def?.rarity ?? null,
      previousAverage: id === OVERFLOW_KEY ? null : typicalPrice(previous.market.get(id)),
      value: def ? itemSellValue(def) : null,
      daily: average === null ? [] : days.map(({ tables }) => priceEach(tables?.market.get(id))),
    };
  }).sort((a, b) => b.gold - a.gold || b.listed - a.listed || a.label.localeCompare(b.label));
}

/** The name already says +1 to +3, but not what is in the sockets or which enchant it has. */
function copyLabel(def: ItemDefinition, labels: OutcomeLabels): string {
  const inserts = def.variant ? describeVariant({ ...def, variant: { ...def.variant, upgrade: 0 } }, id => labels.item(id)) : [];
  return inserts.length > 0 ? `${def.name} (${inserts.join('; ')})` : def.name;
}

function typicalPrice(cell: OutcomeCell = {}): number | null {
  return (cell.sales ?? 0) < OUTCOME_MIN_SALES ? null : priceEach(cell);
}

function priceEach({ units = 0, gold = 0 }: OutcomeCell = {}): number | null {
  return units > 0 ? Math.round((gold / units) * 100) / 100 : null;
}

function itemRows(table: OutcomeTable, input: OutcomeReportInput): OutcomeItemRow[] {
  return [...table].map(([id, cell]): OutcomeItemRow => {
    const def = input.labels.item(id);
    const counts = Object.fromEntries(Object.keys(ITEM_OUTCOMES).map(outcome => [outcome, cell[outcome] ?? 0])) as Record<ItemOutcome, number>;
    const gained = counts.dropped + counts.reward + counts.bought + counts.made;
    return {
      id,
      label: id === OVERFLOW_KEY ? OVERFLOW_LABEL : def?.name ?? `${id} (removed)`,
      rarity: def?.rarity ?? null,
      slot: def?.equipSlot ?? null,
      counts,
      held: input.holdings.get(id)?.held ?? 0,
      worn: input.holdings.get(id)?.worn ?? 0,
      ignored: !!def?.equipSlot && gained >= IGNORED_ITEM.gained && counts.equipped < gained * IGNORED_ITEM.equipShare,
    };
  }).sort((a, b) => b.counts.dropped - a.counts.dropped || a.label.localeCompare(b.label));
}
