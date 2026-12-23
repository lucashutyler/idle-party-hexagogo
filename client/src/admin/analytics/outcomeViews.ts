import { FIGHT_RESULTS, ITEM_OUTCOMES, OUTCOME_ALL, PARTY_KINDS, wipeRate } from '@idle-party-rpg/shared';
import type { AnalyticsCount, FightResult, ItemOutcome, OutcomeFightRow, OutcomeItemRow, OutcomeReport, OutcomeXpCell } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { bars, card, change, choiceHtml, columns, empty, formatDuration, section, share, sortableTable, stat, sum, table, whole } from './charts';
import type { Choice, SortColumn, SortState } from './charts';

/** What the controls and headings are set to. `sorts` is by table id. */
export interface OutcomeChoices {
  xpBand: string;
  xpParty: string;
  partyBand: string;
  rarity: string;
  slot: string;
  ignoredOnly: boolean;
  skillClass: string;
  priceItem: string;
  sorts: Record<string, SortState>;
}

export function defaultOutcomeChoices(): OutcomeChoices {
  return { xpBand: OUTCOME_ALL, xpParty: OUTCOME_ALL, partyBand: OUTCOME_ALL, rarity: '', slot: '', ignoredOnly: false, skillClass: '', priceItem: '', sorts: {} };
}

const CHART_ROWS = 10;
const TABLE_ROWS = 25;
const ITEM_ROWS = 100;
const EVERY_LEVEL: Choice = { value: OUTCOME_ALL, label: 'Every level' };
const BY_WIPES: SortState = { key: 'rate', down: true };
const BY_DROPS: SortState = { key: 'dropped', down: true };
const BY_SHARE: SortState = { key: 'share', down: true };
const BY_GOLD: SortState = { key: 'gold', down: true };

/** The sort a table starts with, so a click on its heading can turn it round. */
export function defaultSort(tableId: string): SortState {
  if (tableId === 'skills') return BY_SHARE;
  if (tableId === 'prices') return BY_GOLD;
  return tableId === 'items' ? BY_DROPS : BY_WIPES;
}

export function intro(r: OutcomeReport, extra: string): string {
  const compared = r.previousDays === 0 ? 'Nothing is recorded for the period before it yet.' : `The period before it has ${r.previousDays} of ${r.rangeDays} days recorded.`;
  return `<p class="analytics-note">${r.from} to ${r.to}, in UTC days: ${r.recordedDays} of ${r.rangeDays} recorded. ${compared} Counts everyone, online or away, except staff. ${extra}</p>`;
}

export function totalsHtml(r: OutcomeReport): string {
  const { fights, previousFights } = r;
  const results = (Object.entries(FIGHT_RESULTS) as [FightResult, string][]).map(([id, label]) => ({ id, label: `Fights: ${label.toLowerCase()}`, count: fights.results[id], previous: previousFights.results[id] }));
  const rows = [...results, ...r.totals].map(t => `<tr><td>${escapeHtml(t.label)}</td><td class="analytics-num">${whole(t.count)}</td><td class="analytics-num">${whole(t.previous)}</td><td class="analytics-num">${change(t.count, t.previous)}</td></tr>`).join('');
  const levels = r.totals.find(t => t.id === 'level_up')?.count ?? 0;
  return `
    ${intro(r, 'A fight counts once for its whole party, and not at all when someone from the staff is in it.')}
    <div class="admin-stats">
      ${stat('Fights', fights.fights)}
      ${stat('Won', share(fights.results.win, fights.fights))}
      ${stat('Lost', share(fights.results.wipe + fights.results.stall, fights.fights))}
      ${stat('Levels gained', levels)}
    </div>
    ${section('Day by day', `<div class="analytics-grid">
      ${card('Fights each day', columns(r.daily, d => d.fights, whole))}
      ${card('Time spent fighting each day', columns(r.daily, d => d.ms, formatDuration))}
      ${card('Lost fights each day', columns(r.daily, d => d.lost, whole))}
      ${card('Levels gained each day', columns(r.daily, d => d.levels, whole))}
    </div>`)}
    ${section('Everything counted', table('Everything counted', ['What', '#This period', '#Period before', '#Change'], rows))}`;
}

export function classXpHtml(r: OutcomeReport, choices: OutcomeChoices): string {
  const cellOf = (className: string, band = choices.xpBand): OutcomeXpCell | undefined =>
    r.xp.find(cell => cell.className === className && cell.band === band && cell.party === choices.xpParty);
  const shown = r.classes.map(c => ({ ...c, cell: cellOf(c.id) }));
  const rated = shown.flatMap(({ id, label, cell }) => (cell?.xpPerHour == null ? [] : [{ id, label, count: cell.xpPerHour }])).sort((a, b) => b.count - a.count);
  const rate = (value: number | null | undefined): string => (value == null ? 'Too few players' : whole(value));
  const rows = shown.map(({ label, cell }) => {
    const before = cell?.previous;
    return `<tr><td>${escapeHtml(label)}</td>${[
      rate(cell?.xpPerHour), rate(before?.xpPerHour), change(cell?.xpPerHour ?? null, before?.xpPerHour ?? null),
      whole(cell?.players ?? 0), whole(cell?.fights ?? 0), share(cell?.wins ?? 0, cell?.fights ?? 0), formatDuration(cell?.ms ?? 0),
    ].map(value => `<td class="analytics-num">${value}</td>`).join('')}</tr>`;
  }).join('');
  const byLevel = r.classes.map(c => `<tr><td>${escapeHtml(c.label)}</td>${r.levelBands.map(band => {
    const cell = cellOf(c.id, band);
    return `<td class="analytics-num">${cell?.xpPerHour == null ? '—' : `${whole(cell.xpPerHour)} (${cell.players})`}</td>`;
  }).join('')}</tr>`).join('');
  const sources = r.xpSources.map(s => {
    const total = s.fights + s.quests + s.dungeons + s.bosses;
    return `<tr><td>${escapeHtml(s.label)}</td>${[s.fights, s.quests, s.dungeons, s.bosses].map(xp => `<td class="analytics-num">${whole(xp)} (${share(xp, total)})</td>`).join('')}</tr>`;
  }).join('');
  const bandLabel = choices.xpBand === OUTCOME_ALL ? 'every level' : `level ${choices.xpBand}`;
  return `
    ${intro(r, `XP per hour of fighting: the pauses between fights are left out, and so are fights Autorun walks past. A rate needs ${r.minPlayers} players. “Players” is the most on any one day.`)}
    <div class="analytics-filters">
      ${choiceHtml('xpBand', 'Level', [EVERY_LEVEL, ...r.levelBands.map(band => ({ value: band, label: band }))], choices.xpBand)}
      ${choiceHtml('xpParty', 'Party', [{ value: OUTCOME_ALL, label: 'Any' }, ...Object.entries(PARTY_KINDS).map(([value, label]) => ({ value, label }))], choices.xpParty)}
    </div>
    ${choices.xpBand === OUTCOME_ALL ? '<p class="analytics-note">Higher levels earn more, so a class with older characters looks better here. Pick a level to compare like with like.</p>' : ''}
    ${section(`XP per hour <span class="admin-count-badge">${escapeHtml(bandLabel)}</span>`, `
      <div class="analytics-grid">
        ${card('Fight XP per hour', bars(rated, sum(rated), { value: c => whole(c.count), tip: c => `${c.label}: ${whole(c.count)} XP per hour` }))}
        ${table('XP per hour', ['Class', '#XP per hour', '#Period before', '#Change', '#Players', '#Fights', '#Won', '#Time fighting'], rows)}
      </div>`)}
    ${section('Day by day', `<div class="analytics-grid">${shown.map(({ label, cell }) => card(label, cell?.daily.some(xp => xp !== null)
      ? columns(r.daily.map(({ day }, i) => ({ day, xp: cell.daily[i] ?? 0 })), d => d.xp, xp => (xp === 0 ? 'too few players' : `${whole(xp)} XP per hour`))
      : empty('Too few players on any one day.'))).join('')}</div>`)}
    ${section('XP per hour by level <span class="admin-count-badge">players in brackets</span>', table('XP per hour by level', ['Class', ...r.levelBands.map(band => `#${band}`)], byLevel))}
    ${section('Where XP comes from <span class="admin-count-badge">every level and party</span>', table('Where XP comes from', ['Class', '#Fights', '#Quests', '#Dungeon rewards', '#Timed bosses'], sources))}`;
}

const FIGHT_COLUMNS: SortColumn<OutcomeFightRow>[] = [
  { key: 'label', label: 'Name', value: row => row.label },
  { key: 'fights', label: 'Fights', value: row => row.fights },
  { key: 'rate', label: 'Lost', value: row => wipeRate(row), html: row => share(row.results.wipe + row.results.stall, row.fights) },
  { key: 'wipe', label: 'Wiped', value: row => row.results.wipe },
  { key: 'stall', label: 'Stalled', value: row => row.results.stall },
  { key: 'retreat', label: 'Auto-retreated', value: row => row.results.retreat / row.fights, html: row => `${whole(row.results.retreat)} (${share(row.results.retreat, row.fights)})` },
  { key: 'run', label: 'Ran', value: row => row.results.run / row.fights, html: row => `${whole(row.results.run)} (${share(row.results.run, row.fights)})` },
];

export function fightsHtml(r: OutcomeReport, choices: OutcomeChoices): string {
  const part = (id: string, title: string, rows: readonly OutcomeFightRow[], controls = ''): string => {
    const enough = rows.filter(row => row.fights >= r.minFights);
    const few = rows.length - enough.length;
    const note = few > 0 ? `<p class="analytics-note">${few} more had fewer than ${r.minFights} fights and ${few === 1 ? 'is' : 'are'} left out.</p>` : '';
    if (enough.length === 0) return section(title, `${controls}${empty(`Nothing with ${r.minFights} fights yet.`)}${note}`);
    const worst = enough.map((row): AnalyticsCount => ({ id: row.id, label: row.label, count: wipeRate(row) ?? 0 })).sort((a, b) => b.count - a.count).slice(0, CHART_ROWS);
    const fightsOf = new Map(enough.map(row => [row.id, row]));
    const lost = (c: AnalyticsCount): string => {
      const row = fightsOf.get(c.id)!;
      return share(row.results.wipe + row.results.stall, row.fights);
    };
    return section(title, `${controls}
      <div class="analytics-grid">
        ${card('Most often lost', bars(worst, enough.length, { value: lost, tip: c => `${c.label}: ${lost(c)} of ${whole(fightsOf.get(c.id)!.fights)} fights lost` }))}
        <div>${sortableTable(id, FIGHT_COLUMNS, enough, choices.sorts[id] ?? defaultSort(id), TABLE_ROWS)}</div>
      </div>${note}`);
  };
  const bands = choiceHtml('partyBand', 'Highest level in the party', [EVERY_LEVEL, ...r.levelBands.map(band => ({ value: band, label: band }))], choices.partyBand);
  return `
    ${intro(r, 'Lost means wiped or stalled. Auto-retreat leaves fights a party would lose, so read both columns together. The Map tab can colour rooms by these numbers.')}
    ${part('zones', 'Zones', r.zones)}
    ${part('rooms', 'Rooms', r.rooms)}
    ${part('encounters', 'Encounters', r.encounters)}
    ${part('floors', 'Dungeon floors', r.floors)}
    ${part('parties', 'Who is in the party', r.parties.filter(row => row.band === choices.partyBand), `<div class="analytics-filters">${bands}</div>`)}`;
}

const ITEM_COLUMNS: SortColumn<OutcomeItemRow>[] = [
  { key: 'label', label: 'Item', value: row => row.label, html: row => `${escapeHtml(row.label)}${row.ignored ? ' <span class="admin-count-badge">ignored</span>' : ''}` },
  { key: 'rarity', label: 'Rarity', value: row => row.rarity ?? 'none' },
  ...(Object.entries(ITEM_OUTCOMES) as [ItemOutcome, string][]).map(([key, label]): SortColumn<OutcomeItemRow> => ({ key, label, value: row => row.counts[key] })),
  { key: 'held', label: 'In bags now', value: row => row.held },
  { key: 'worn', label: 'Worn now', value: row => row.worn },
];

export function itemsHtml(r: OutcomeReport, choices: OutcomeChoices): string {
  const distinct = (values: (string | null)[]): Choice[] => [...new Set(values)].flatMap(value => (value === null ? [] : [{ value, label: value }])).sort((a, b) => a.label.localeCompare(b.label));
  const rows = r.items.filter(item => (!choices.rarity || item.rarity === choices.rarity)
    && (!choices.slot || (choices.slot === 'none' ? item.slot === null : item.slot === choices.slot))
    && (!choices.ignoredOnly || item.ignored));
  const totals = (Object.entries(ITEM_OUTCOMES) as [ItemOutcome, string][]).map(([id, label]) => ({ id, label, count: rows.reduce((total, item) => total + item.counts[id], 0) }));
  return `
    ${intro(r, 'Counts copies, after the game accepted the action. Drops a hire took and materials from salvaging are not counted. “Ignored” is gear many players got and almost nobody put on.')}
    <div class="analytics-filters">
      ${choiceHtml('rarity', 'Rarity', [{ value: '', label: 'Any' }, ...distinct(r.items.map(item => item.rarity))], choices.rarity)}
      ${choiceHtml('slot', 'Slot', [{ value: '', label: 'Any' }, { value: 'none', label: 'Not worn' }, ...distinct(r.items.map(item => item.slot))], choices.slot)}
      <label class="analytics-staff"><input type="checkbox" data-control="ignoredOnly" ${choices.ignoredOnly ? 'checked' : ''}> Only ignored gear</label>
    </div>
    ${rows.length === 0 ? empty('No items match in this range yet.') : `
      ${section('What became of them', `<div class="analytics-grid">${card('Copies', bars(totals, sum(totals), { value: c => whole(c.count), tip: c => `${c.label}: ${whole(c.count)}` }))}</div>`)}
      ${section(`Items <span class="admin-count-badge">${rows.length}</span>`, sortableTable('items', ITEM_COLUMNS, rows, choices.sorts.items ?? defaultSort('items'), ITEM_ROWS))}`}`;
}
