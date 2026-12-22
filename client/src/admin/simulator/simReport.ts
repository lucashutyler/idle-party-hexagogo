import type { SimFighterReport, SimReport } from '@idle-party-rpg/shared';
import { formatClock } from '../../combat/CombatFormat';
import { escapeHtml } from '../api';

interface Row {
  label: string;
  value: (report: SimReport) => string;
  /** What the difference column compares; left out, it stays empty. */
  number?: (report: SimReport) => number | undefined;
  unit?: string;
}

const whole = (value: number): string => Math.round(value).toLocaleString();
const pct = (value: number): string => `${Math.round(value * 10) / 10}%`;

function fighterRow(label: string, list: (report: SimReport) => SimFighterReport[], name: string, field: 'dealt' | 'taken' | 'downPct'): Row {
  const read = (report: SimReport): number | undefined => list(report).find(f => f.name === name)?.[field];
  const text = field === 'downPct' ? pct : whole;
  return {
    label: `${name}: ${label}`,
    value: report => { const value = read(report); return value === undefined ? 'Not in it' : text(value); },
    number: read,
    unit: field === 'downPct' ? '%' : '',
  };
}

function rowsFor(reports: readonly SimReport[]): Row[] {
  const names = (list: (report: SimReport) => SimFighterReport[]): string[] => [...new Set(reports.flatMap(report => list(report).map(f => f.name)))];
  const party = (report: SimReport): SimFighterReport[] => report.party;
  const monsters = (report: SimReport): SimFighterReport[] => report.monsters;
  return [
    { label: 'Wins', value: r => `${pct(r.winPct)} (${pct(r.ci[0])} to ${pct(r.ci[1])})`, number: r => r.winPct, unit: '%' },
    { label: 'Won, lost, stalled', value: r => `${r.wins}, ${r.losses}, ${r.stalls}` },
    { label: 'Middle fight length', value: r => formatClock(r.medianMs), number: r => r.medianMs / 1000, unit: 's' },
    { label: 'Party damage a fight', value: r => whole(r.partyDealt), number: r => r.partyDealt },
    { label: 'Damage the party takes a fight', value: r => whole(r.partyTaken), number: r => r.partyTaken },
    ...names(party).flatMap(name => [
      fighterRow('damage dealt', party, name, 'dealt'), fighterRow('damage taken', party, name, 'taken'), fighterRow('down at the end', party, name, 'downPct'),
    ]),
    ...names(monsters).map(name => fighterRow('damage dealt', monsters, name, 'dealt')),
  ];
}

function differenceText(row: Row, before: SimReport, after: SimReport): string {
  const from = row.number?.(before);
  const to = row.number?.(after);
  if (from === undefined || to === undefined) return '';
  const change = Math.round((to - from) * 10) / 10;
  return `${change > 0 ? '+' : ''}${change.toLocaleString()}${row.unit ?? ''}`;
}

export function winsTellApart(a: SimReport, b: SimReport): boolean {
  return a.ci[0] > b.ci[1] || b.ci[0] > a.ci[1];
}

export function simReportHtml(before: SimReport, after?: SimReport): string {
  const rows = rowsFor(after ? [before, after] : [before]);
  const verdict = !after ? '' : `<p>${winsTellApart(before, after)
    ? 'The win rates are further apart than chance explains.'
    : 'The win rates are close enough that the difference could be chance. More fights would narrow it.'}</p>`;
  return `
    ${verdict}
    <div class="sim-scroll">
      <table class="admin-table sim-report">
        <thead><tr><th>Averages over ${before.runs} fight${before.runs === 1 ? '' : 's'}</th><th>As it is</th>${after ? '<th>With changes</th><th>Difference</th>' : ''}</tr></thead>
        <tbody>${rows.map(row => `
          <tr><th scope="row">${escapeHtml(row.label)}</th><td>${escapeHtml(row.value(before))}</td>${after ? `<td>${escapeHtml(row.value(after))}</td><td>${escapeHtml(differenceText(row, before, after))}</td>` : ''}</tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}
