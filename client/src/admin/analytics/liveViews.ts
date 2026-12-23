import { GOLD_FLOWS, GOLD_PLACES, OUTCOME_ALL, OUTCOME_MIN_CHARACTERS, goldTakenOut } from '@idle-party-rpg/shared';
import type { GoldPlace, GoldReason, OutcomeGoldDay, OutcomeReport, OutcomeSkillRow } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { bars, card, change, choiceHtml, columns, empty, formatDuration, netColumns, section, share, sortableTable, stat, sum, table, whole } from './charts';
import type { SortColumn } from './charts';
import { defaultSort, intro } from './outcomeViews';
import type { OutcomeChoices } from './outcomeViews';

const SKILL_ROWS = 200;
const COMBO_ROWS = 15;
const MINUTE_MS = 60_000;

const FLOW_LABELS: Record<typeof GOLD_FLOWS[GoldReason], string> = {
  in: 'Made', out: 'Spent', back: 'Given back', passed_out: 'Between players', passed_in: 'Between players',
};

const number = (value: number | string): string => `<td class="analytics-num">${typeof value === 'number' ? whole(value) : value}</td>`;
const row = (label: string, cells: readonly (number | string)[]): string => `<tr><td>${escapeHtml(label)}</td>${cells.map(number).join('')}</tr>`;

function sinksText(r: OutcomeReport): string {
  const takenOut = (period: 'count' | 'previous'): number | null => {
    const total = (flow: typeof GOLD_FLOWS[GoldReason]): number => r.totals.reduce((sum, t) => (GOLD_FLOWS[t.id as GoldReason] === flow ? sum + t[period] : sum), 0);
    return goldTakenOut({ made: total('in'), spent: total('out'), refunded: total('back') });
  };
  const [now, before] = [takenOut('count'), takenOut('previous')];
  if (now === null) return '';
  return `<p>Costs took <strong>${share(now, 1)}</strong> of the gold made, after what was given back.${before === null ? '' : ` In the period before: ${share(before, 1)}.`}</p>`;
}

function heldHtml({ gold: { held } }: OutcomeReport): string {
  const places = (Object.entries(GOLD_PLACES) as [GoldPlace, string][]).map(([id, label]) => ({ id, label, count: held[id] }));
  const all = sum(places);
  const amount = (count: number): string => `${whole(count)} (${share(count, all)})`;
  return section('Where all the gold is now', `
    <p class="analytics-note">${whole(all)} gold in all. This counts every player, however long they have been away, so it is more than the table above it. Staff are left out, but a guild bank counts in full unless the whole guild is staff. Gold in the mail from staff or a guild room counts as made only once it is taken.</p>
    <div class="analytics-grid">${card('Gold by place', bars(places, all, { value: c => amount(c.count), tip: c => `${c.label}: ${amount(c.count)}` }))}</div>`);
}

export function goldHtml(r: OutcomeReport): string {
  const net = (day: OutcomeGoldDay): number => day.made + day.refunded - day.spent;
  const totalOf = (valueOf: (day: OutcomeGoldDay) => number): number => r.gold.daily.reduce((total, day) => total + valueOf(day), 0);
  const signed = (value: number): string => `${value > 0 ? '+' : ''}${whole(value)}`;
  const reasons = r.totals.filter(t => t.id in GOLD_FLOWS)
    .map(t => `<tr><td>${escapeHtml(t.label)}</td><td>${FLOW_LABELS[GOLD_FLOWS[t.id as GoldReason]]}</td>${[t.count, t.previous, change(t.count, t.previous)].map(number).join('')}</tr>`).join('');
  const purses = r.gold.purses.map(p => row(p.band === OUTCOME_ALL ? 'Every level' : p.band, [
    p.players, p.total,
    ...(p.percentiles ? [p.percentiles.p10, p.percentiles.p25, p.percentiles.median, p.percentiles.p75, p.percentiles.p90] : new Array<string>(5).fill('Too few')),
    p.topShare === null ? '—' : share(p.topShare, 1),
  ])).join('');
  const days = [...r.gold.daily].reverse().map(day => row(day.day, [day.made, day.spent, day.refunded, signed(net(day))])).join('');
  return `
    ${intro(r, 'Gold is counted when it changes hands, and only what fits in a full purse. Tips, guild bank moves, trades, gifts and Market sales pass between players, so they are neither made nor spent. The fee the Market keeps is spent. What things sell for is under Market prices.')}
    <div class="admin-stats">
      ${stat('Gold made', totalOf(day => day.made))}
      ${stat('Gold spent', totalOf(day => day.spent))}
      ${stat('Given back', totalOf(day => day.refunded))}
      ${stat('Net', signed(totalOf(net)))}
    </div>
    ${sinksText(r)}
    ${section('Day by day', `<div class="analytics-grid">
      ${card('Gold made each day', columns(r.gold.daily, d => d.made, whole))}
      ${card('Gold spent each day', columns(r.gold.daily, d => d.spent, whole))}
      ${card('Net gold each day', netColumns(r.gold.daily, net, signed))}
    </div>
    <details class="analytics-table-toggle"><summary>Show as a table</summary>${table(['Day', '#Made', '#Spent', '#Given back', '#Net'], days)}</details>`)}
    ${section('Where gold comes from and goes', table(['What', 'Kind', '#This period', '#Period before', '#Change'], reasons))}
    ${section(`What players hold now <span class="admin-count-badge">${r.groups.characters} here in this range</span>`, r.gold.purses.length === 0 ? empty('Nobody has played in this range yet.') : `
      <p class="analytics-note">The numbers under 10% to 90% are the gold held by the character at that point, from poorest to richest. They need ${OUTCOME_MIN_CHARACTERS} characters.</p>
      ${table(['Level', '#Characters', '#All their gold', '#10%', '#25%', '#Middle', '#75%', '#90%', '#Held by the richest tenth'], purses)}`)}
    ${heldHtml(r)}`;
}

const skillShare = (skill: OutcomeSkillRow): number | null => (skill.available < OUTCOME_MIN_CHARACTERS ? null : skill.equipped / skill.available);

export function skillsHtml(r: OutcomeReport, choices: OutcomeChoices): string {
  const classLabel = new Map(r.classes.map(c => [c.id, c.label]));
  const skillColumns: SortColumn<OutcomeSkillRow>[] = [
    { key: 'label', label: 'Skill', value: s => s.label },
    { key: 'class', label: 'Class', value: s => classLabel.get(s.className) ?? s.className },
    { key: 'type', label: 'Type', value: s => s.type },
    { key: 'unlock', label: 'Learned at', value: s => s.unlockLevel, html: s => (s.unlockLevel === null ? 'From gear' : String(s.unlockLevel)) },
    { key: 'available', label: 'Could equip', value: s => s.available },
    { key: 'equipped', label: 'Have it equipped', value: s => s.equipped },
    { key: 'share', label: 'Share', value: skillShare, html: s => (skillShare(s) === null ? 'Too few' : share(s.equipped, s.available)) },
    { key: 'level', label: 'Their middle level', value: s => s.medianLevel },
    { key: 'equips', label: 'Times put in', value: s => s.equips },
    { key: 'unequips', label: 'Times taken out', value: s => s.unequips },
  ];
  const rows = r.skills.filter(s => !choices.skillClass || s.className === choices.skillClass);
  const ignored = rows.filter(s => s.ignored);
  const rated = rows.filter(s => skillShare(s) !== null);
  const skillOf = new Map(rated.map(s => [s.id, s]));
  const popular = [...rated].sort((a, b) => b.equipped / b.available - a.equipped / a.available).slice(0, COMBO_ROWS).map(s => ({ id: s.id, label: s.label, count: s.equipped / s.available }));
  const shareOf = (id: string): string => share(skillOf.get(id)!.equipped, skillOf.get(id)!.available);
  return `
    ${intro(r, `Who has what equipped is read now, from the ${whole(r.groups.characters)} characters here in this range. A share needs ${OUTCOME_MIN_CHARACTERS} who could equip the skill. Attacks are left out, since everyone uses theirs.`)}
    <div class="analytics-filters">${choiceHtml('skillClass', 'Class', [{ value: '', label: 'Every class' }, ...r.classes.map(c => ({ value: c.id, label: c.label }))], choices.skillClass)}</div>
    <p class="analytics-note">With a few characters, one player's choice moves a share a lot. Read “Could equip” first.</p>
    ${section('Most equipped', `<div class="analytics-grid">${card('Share of those who could', popular.length === 0 ? empty('Too few characters yet.')
      : bars(popular, popular.length, { value: c => shareOf(c.id), tip: c => `${c.label}: ${skillOf.get(c.id)!.equipped} of ${skillOf.get(c.id)!.available} (${shareOf(c.id)})` }))}</div>`)}
    ${section(`Equipped by nobody <span class="admin-count-badge">${ignored.length}</span>`, ignored.length === 0 ? empty('No skill is ignored by enough characters to say so.')
      : table(['Skill', 'Class', '#Could equip'], ignored.map(s => `<tr><td>${escapeHtml(s.label)}</td><td>${escapeHtml(classLabel.get(s.className) ?? s.className)}</td>${number(s.available)}</tr>`).join('')))}
    ${section(`Every skill <span class="admin-count-badge">${rows.length}</span>`, sortableTable('skills', skillColumns, rows, choices.sorts.skills ?? defaultSort('skills'), SKILL_ROWS))}`;
}

export function groupsHtml(r: OutcomeReport): string {
  const g = r.groups;
  const size = (value: number | null): string => (value === null ? '—' : value.toFixed(1));
  const seen = g.daily.filter(day => day.players > 0);
  const days = [...seen].reverse().map(day => row(day.day, [
    day.players, `${day.partied} (${share(day.partied, day.players)})`, formatDuration(day.minutes * MINUTE_MS), share(day.partiedMinutes, day.minutes), size(day.averageSize),
  ])).join('');
  return `
    ${intro(r, 'Parties are read now, and count when a member was here in this range. A party counts all its players, even one who has been away longer.')}
    <div class="admin-stats">
      ${stat('Characters', g.characters)}
      ${stat('In a party with others', `${share(g.partied, g.characters)} (${whole(g.partied)})`)}
      ${stat('Parties', g.parties)}
      ${stat('Players per party', size(g.averageSize))}
      ${stat('Parties with hires', `${share(g.withHires, g.parties)} (${whole(g.withHires)})`)}
    </div>
    ${section('Parties now', `<div class="analytics-grid">
      ${card('Players in the party', bars(g.sizes, sum(g.sizes)))}
      ${card('Class mixes, two players or more', g.combos.length === 0 ? empty('Nobody is partied yet.') : bars(g.combos.slice(0, COMBO_ROWS), sum(g.combos)))}
      ${card('Hires, by parties with one', g.hires.length === 0 ? empty('Nobody has a hire.') : bars(g.hires.slice(0, COMBO_ROWS), g.parties))}
    </div>`)}
    ${section('Day by day, while online', seen.length === 0 ? empty('Nothing recorded yet.') : `
      <p class="analytics-note">Checked once a minute for everyone connected. The share is of time spent online.</p>
      <div class="analytics-grid">
        ${card('Time online in a party with others', columns(g.daily, d => (d.minutes > 0 ? (d.partiedMinutes / d.minutes) * 100 : 0), pct => `${Math.round(pct)}%`))}
        ${card('Players in the party of someone online', columns(g.daily, d => d.averageSize ?? 0, value => value.toFixed(1)))}
      </div>
      ${table(['Day', '#Players online', '#Seen partied', '#Time online, all players', '#Partied share of it', '#Players per party'], days)}`)}
    <p class="analytics-note">Whether partied players and guild members come back, and how many left, is under Players.</p>`;
}
