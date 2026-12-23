import type { AnalyticsCount } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

export function section(titleHtml: string, bodyHtml: string): string {
  return `<div class="admin-page-section"><h3>${titleHtml}</h3>${bodyHtml}</div>`;
}

export function card(title: string, bodyHtml: string): string {
  return `<div class="analytics-card"><h4>${escapeHtml(title)}</h4>${bodyHtml}</div>`;
}

export function stat(label: string, value: number | string): string {
  return `<div class="admin-stat"><span class="admin-stat-label">${label}</span><span class="admin-stat-value">${typeof value === 'number' ? value.toLocaleString('en-US') : value}</span></div>`;
}

export function empty(text: string): string {
  return `<div class="admin-page-empty">${text}</div>`;
}

/** `label` names it for screen readers. A heading that starts with `#` is a number column. */
export function table(label: string, headings: readonly string[], rowsHtml: string): string {
  const head = headings.map(h => h.startsWith('#') ? `<th class="analytics-num">${h.slice(1)}</th>` : `<th>${h}</th>`).join('');
  return `<div class="admin-table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(label)}"><table class="admin-table admin-table-compact"><thead><tr>${head}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

interface BarText {
  value: (item: AnalyticsCount) => string;
  tip: (item: AnalyticsCount) => string;
}

export function bars(items: readonly AnalyticsCount[], total: number, text: Partial<BarText> = {}): string {
  if (total === 0 || items.length === 0) return empty('Nothing recorded yet.');
  const valueOf = text.value ?? (item => String(item.count));
  const tipOf = text.tip ?? (item => `${item.label}: ${item.count} of ${total} (${percent(item.count, total)})`);
  const max = Math.max(...items.map(item => item.count));
  return items.map(item => `
    <div class="analytics-bar-row" tabindex="0" data-tip="${escapeHtml(tipOf(item))}">
      <span class="analytics-bar-label">${escapeHtml(item.label)}</span>
      <span class="analytics-bar-track"><div class="analytics-bar" style="width:${max > 0 ? (item.count / max) * 100 : 0}%"></div></span>
      <span class="analytics-bar-value">${escapeHtml(valueOf(item))}</span>
    </div>`).join('');
}

export function columns<T extends { day: string }>(days: readonly T[], valueOf: (day: T) => number, format: (value: number) => string): string {
  const max = Math.max(...days.map(valueOf));
  if (max === 0) return empty('Nothing recorded yet.');
  const marks = days.map(day => {
    const value = valueOf(day);
    return `<div class="analytics-column" tabindex="0" data-tip="${escapeHtml(`${day.day}: ${format(value)}`)}"><span style="height:${(value / max) * 100}%"></span></div>`;
  }).join('');
  return `
    <div class="analytics-axis"><span>Most: ${escapeHtml(format(max))}</span></div>
    <div class="analytics-columns">${marks}</div>
    <div class="analytics-axis"><span>${days[0].day}</span><span>${days[days.length - 1].day}</span></div>`;
}

/** Like `columns`, for values that can fall below zero. */
export function netColumns<T extends { day: string }>(days: readonly T[], valueOf: (day: T) => number, format: (value: number) => string): string {
  const high = Math.max(0, ...days.map(valueOf));
  const low = Math.min(0, ...days.map(valueOf));
  if (high === low) return empty('Nothing recorded yet.');
  const share = (value: number): number => (Math.abs(value) / (high - low)) * 100;
  const marks = days.map(day => {
    const value = valueOf(day);
    const bottom = value < 0 ? share(low) - share(value) : share(low);
    return `<div class="analytics-column analytics-column-net" tabindex="0" data-tip="${escapeHtml(`${day.day}: ${format(value)}`)}"><span class="${value < 0 ? 'below' : ''}" style="height:${share(value)}%;bottom:${bottom}%"></span></div>`;
  }).join('');
  return `
    <div class="analytics-axis"><span>Most: ${escapeHtml(format(high))}</span><span>Least: ${escapeHtml(format(low))}</span></div>
    <div class="analytics-columns">${marks}<span class="analytics-zero" style="bottom:${share(low)}%"></span></div>
    <div class="analytics-axis"><span>${days[0].day}</span><span>${days[days.length - 1].day}</span></div>`;
}

/** A line over the days, broken where there is no value. The scale runs from the lowest value to the highest, not from zero. */
export function line<T extends { day: string }>(days: readonly T[], valueOf: (day: T) => number | null, format: (value: number) => string, none: string): string {
  const values = days.map(valueOf);
  const known = values.filter(value => value !== null);
  if (known.length === 0) return empty('Nothing recorded yet.');
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const heightOf = (value: number): number => (high === low ? 50 : 5 + ((value - low) / (high - low)) * 90);
  const runs: string[][] = [[]];
  values.forEach((value, i) => {
    if (value === null) runs.push([]);
    else runs[runs.length - 1].push(`${i + 0.5},${100 - heightOf(value)}`);
  });
  const paths = runs.filter(run => run.length > 1).map(run => `<polyline points="${run.join(' ')}"/>`).join('');
  const marks = days.map((day, i) => {
    const value = values[i];
    const dot = value === null ? '' : `<span style="bottom:${heightOf(value)}%"></span>`;
    return `<div class="analytics-column analytics-point" tabindex="0" data-tip="${escapeHtml(`${day.day}: ${value === null ? none : format(value)}`)}">${dot}</div>`;
  }).join('');
  return `
    <div class="analytics-axis"><span>Highest: ${escapeHtml(format(high))}</span><span>Lowest: ${escapeHtml(format(low))}</span></div>
    <div class="analytics-columns analytics-line"><svg viewBox="0 0 ${days.length} 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>${marks}</div>
    <div class="analytics-axis"><span>${days[0].day}</span><span>${days[days.length - 1].day}</span></div>`;
}

export function sum(items: readonly AnalyticsCount[]): number {
  return items.reduce((total, item) => total + item.count, 0);
}

export function percent(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${Math.round((part / whole) * 100)}%`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Like `formatDuration`, with days for the long ones. */
export function formatSpan(ms: number | null): string {
  const hours = (ms ?? 0) / 3_600_000;
  return hours < 48 ? formatDuration(ms) : `${(hours / 24).toFixed(1)} days`;
}

export function whole(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function share(part: number, total: number): string {
  if (total === 0) return '—';
  const pct = (part / total) * 100;
  return pct > 0 && pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
}

/** "+12%" against the period before, or a dash when there is nothing to compare with. */
export function change(now: number | null, before: number | null): string {
  if (now === null || !before) return '—';
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

export interface Choice {
  value: string;
  label: string;
}

/** `control` names it to the tab, which keeps the choice and the focus over a repaint. */
export function choiceHtml(control: string, label: string, choices: readonly Choice[], chosen: string): string {
  const options = choices.map(c => `<option value="${escapeHtml(c.value)}"${c.value === chosen ? ' selected' : ''}>${escapeHtml(c.label)}</option>`).join('');
  return `<label class="analytics-choice"><span>${escapeHtml(label)}</span><select class="admin-select admin-select-sm" data-control="${control}">${options}</select></label>`;
}

export interface SortColumn<T> {
  key: string;
  label: string;
  /** Text columns sort by name; everything else by number, with nulls last. */
  value: (row: T) => number | string | null;
  html?: (row: T) => string;
}

export interface SortState {
  key: string;
  down: boolean;
}

export function sortRows<T>(rows: readonly T[], columns: readonly SortColumn<T>[], sort: SortState): T[] {
  const column = columns.find(c => c.key === sort.key);
  if (!column) return [...rows];
  const sign = sort.down ? -1 : 1;
  return [...rows].sort((a, b) => {
    const [x, y] = [column.value(a), column.value(b)];
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    return sign * (typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y);
  });
}

/** A table whose headings sort it. Shows the first `limit` rows and says how many it left out. */
export function sortableTable<T>(id: string, columns: readonly SortColumn<T>[], rows: readonly T[], sort: SortState, limit: number): string {
  const text = (column: SortColumn<T>): boolean => rows.some(row => typeof column.value(row) === 'string');
  const head = columns.map(column => {
    const on = column.key === sort.key;
    const arrow = on ? (sort.down ? ' ▼' : ' ▲') : '';
    return `<th class="${text(column) ? '' : 'analytics-num'}"${on ? ` aria-sort="${sort.down ? 'descending' : 'ascending'}"` : ''}><button type="button" class="analytics-sort" data-control="sort-${id}-${column.key}" data-sort-table="${id}" data-sort-key="${column.key}">${escapeHtml(column.label)}${arrow}</button></th>`;
  }).join('');
  const body = sortRows(rows, columns, sort).slice(0, limit).map(row => `<tr>${columns.map(column => {
    const value = column.value(row);
    const html = column.html?.(row) ?? (value === null ? '—' : escapeHtml(typeof value === 'number' ? whole(value) : value));
    return `<td class="${typeof value === 'string' ? '' : 'analytics-num'}">${html}</td>`;
  }).join('')}</tr>`).join('');
  const more = rows.length > limit ? `<p class="analytics-note">Showing ${limit} of ${rows.length}. Sort or filter to see others.</p>` : '';
  return `<div class="admin-table-wrap"><table class="admin-table admin-table-compact"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${more}`;
}
