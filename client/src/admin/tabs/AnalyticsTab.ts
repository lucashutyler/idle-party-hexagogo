import { ANALYTICS_RANGES } from '@idle-party-rpg/shared';
import type { AnalyticsCount, AnalyticsDay, AnalyticsRange, AnalyticsReport, AnalyticsReturnRate } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import { escapeHtml, fetchAdmin } from '../api';

const DEFAULT_RANGE: AnalyticsRange = 30;

export class AnalyticsTab implements Tab {
  private range: AnalyticsRange = DEFAULT_RANGE;
  private includeStaff = false;
  private body: HTMLElement | null = null;
  private tip: HTMLElement | null = null;
  private requestId = 0;

  render(container: HTMLElement): void {
    this.cleanup();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Analytics</h2></div>
        <div class="analytics-filters">
          <div class="analytics-ranges" role="group" aria-label="Date range">
            ${ANALYTICS_RANGES.map(days => `<button type="button" class="admin-btn admin-btn-sm" data-range="${days}">Last ${days} days</button>`).join('')}
          </div>
          <label class="analytics-staff"><input type="checkbox" ${this.includeStaff ? 'checked' : ''}> Include admins</label>
        </div>
        <div class="analytics-body" aria-live="polite"><div class="admin-page-empty">Loading…</div></div>
      </div>
    `;
    this.body = container.querySelector('.analytics-body');
    container.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(button => {
      button.addEventListener('click', () => {
        this.range = Number(button.dataset.range) as AnalyticsRange;
        void this.load(container);
      });
    });
    container.querySelector<HTMLInputElement>('.analytics-staff input')!.addEventListener('change', (e) => {
      this.includeStaff = (e.target as HTMLInputElement).checked;
      void this.load(container);
    });
    this.wireTips(this.body!);
    void this.load(container);
  }

  cleanup(): void {
    this.requestId++;
    this.body = null;
    this.tip?.remove();
    this.tip = null;
  }

  private async load(container: HTMLElement): Promise<void> {
    const body = this.body;
    if (!body) return;
    const request = ++this.requestId;
    container.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(button => {
      const on = Number(button.dataset.range) === this.range;
      button.classList.toggle('admin-btn-secondary', !on);
      button.setAttribute('aria-pressed', String(on));
    });
    body.classList.add('loading');
    try {
      const report = await fetchAdmin<AnalyticsReport>(`/api/admin/analytics?days=${this.range}${this.includeStaff ? '&staff=1' : ''}`);
      if (request !== this.requestId) return;
      body.innerHTML = analyticsReportHtml(report);
    } catch (err) {
      if (request !== this.requestId) return;
      body.innerHTML = `<div class="admin-page-empty">The report could not be loaded. ${escapeHtml(err instanceof Error ? err.message : '')}</div>`;
    }
    this.hideTip();
    body.classList.remove('loading');
  }

  private wireTips(root: HTMLElement): void {
    const show = (e: Event): void => {
      const mark = (e.target as Element).closest<HTMLElement>('[data-tip]');
      if (!mark) { this.hideTip(); return; }
      if (!this.tip) {
        this.tip = document.createElement('div');
        this.tip.className = 'analytics-tip';
        document.body.appendChild(this.tip);
      }
      this.tip.hidden = false;
      this.tip.textContent = mark.dataset.tip!;
      const box = mark.getBoundingClientRect();
      const tip = this.tip.getBoundingClientRect();
      const left = box.left + box.width / 2 - tip.width / 2;
      this.tip.style.left = `${Math.max(8, Math.min(left, window.innerWidth - tip.width - 8))}px`;
      this.tip.style.top = `${Math.max(8, box.top - tip.height - 6)}px`;
    };
    root.addEventListener('pointerover', show);
    root.addEventListener('focusin', show);
    root.addEventListener('pointerleave', () => this.hideTip());
    root.addEventListener('focusout', () => this.hideTip());
  }

  private hideTip(): void {
    if (this.tip) this.tip.hidden = true;
  }
}

export function analyticsReportHtml(r: AnalyticsReport): string {
  return `
    <p class="analytics-note">${r.from} to ${r.to}, in UTC days. Recording began ${r.trackingSince.slice(0, 10)}; accounts made before then are never counted as new. Time counts only while the game is on screen.</p>
    <div class="admin-stats">
      ${stat('Visitors', r.totals.visitors)}
      ${stat('Players', r.totals.players)}
      ${stat('New people', r.totals.newPeople)}
      ${stat('New accounts', r.totals.newAccounts)}
      ${stat('Visits', r.totals.visits)}
      ${stat('Typical visit', formatDuration(r.totals.medianVisitMs))}
    </div>
    ${section('Where new people stop', funnelHtml(r))}
    ${section(`New people who left <span class="admin-count-badge">${r.quiet.total} not seen for ${r.quiet.quietDays}+ days</span>`, `
      <div class="analytics-grid">
        ${card('Last screen they saw', bars(r.quiet.lastViews.slice(0, 10), r.quiet.total))}
        ${card('Furthest step they reached', bars(r.quiet.furthestSteps, r.quiet.total))}
        ${card('Level they left at', bars(r.quiet.levels, sum(r.quiet.levels)))}
      </div>`)}
    ${section('Day by day', dailyHtml(r.daily))}
    ${section('Screens', screensHtml(r))}
    ${section('What players do', actionsHtml(r))}
    ${section(`What new players try <span class="admin-count-badge">${r.milestoneBase} chose a class</span>`, bars(r.milestones, r.milestoneBase))}
    ${section('Coming back <span class="admin-count-badge">all new players since recording began</span>', returnsHtml(r))}
    ${section('Who they are', `
      <div class="analytics-grid">
        ${card('Device', bars(r.devices, sum(r.devices)))}
        ${card('Where new people came from', bars(r.sources.slice(0, 10), sum(r.sources)))}
        ${card('Class, every character', bars(r.classes, sum(r.classes)))}
        ${card('Level, every character', bars(r.levels, sum(r.levels)))}
      </div>
      <h4>Characters of each class by level</h4>
      ${table(['Class', ...r.levels.map(band => `#${band.label}`)], r.classLevels.map(row => `<tr><td>${escapeHtml(row.label)}</td>${row.levels.map(band => `<td class="analytics-num">${band.count}</td>`).join('')}</tr>`).join(''))}`)}
  `;
}

function funnelHtml(r: AnalyticsReport): string {
  const total = r.funnel[0]?.count ?? 0;
  if (total === 0) return empty('Nobody new in this range yet.');
  const drops = r.funnel.slice(1).map((step, i) => ({ from: r.funnel[i], to: step, lost: r.funnel[i].count - step.count }));
  const worst = drops.reduce((a, b) => (b.lost > a.lost ? b : a));
  const summary = worst.lost > 0
    ? `<p>Biggest drop: ${worst.lost} of ${worst.from.count} people (${percent(worst.lost, worst.from.count)}) got to “${escapeHtml(worst.from.label)}” but not “${escapeHtml(worst.to.label)}”.</p>`
    : '';
  const rows = r.funnel.map((step, i) => {
    const before = i === 0 ? null : r.funnel[i - 1].count;
    const lost = before === null ? '' : `${before - step.count} (${percent(before - step.count, before)})`;
    return `<tr><td>${escapeHtml(step.label)}</td><td class="analytics-num">${step.count}</td><td class="analytics-num">${percent(step.count, total)}</td><td class="analytics-num">${lost}</td></tr>`;
  }).join('');
  return `${summary}
    <div class="analytics-grid">
      ${card('People who got this far', bars(r.funnel, total))}
      ${table(['Step', '#People', '#Of all', '#Lost since last step'], rows)}
    </div>`;
}

function dailyHtml(days: readonly AnalyticsDay[]): string {
  const rows = [...days].reverse().map(d => `<tr><td>${d.day}</td><td class="analytics-num">${d.visitors}</td><td class="analytics-num">${d.players}</td><td class="analytics-num">${d.newAccounts}</td><td class="analytics-num">${d.visits}</td><td class="analytics-num">${formatDuration(d.medianVisitMs)}</td></tr>`).join('');
  return `
    <div class="analytics-grid">
      ${card('Players each day', columns(days, d => d.players, String))}
      ${card('New accounts each day', columns(days, d => d.newAccounts, String))}
      ${card('Typical visit each day', columns(days, d => d.medianVisitMs ?? 0, formatDuration))}
    </div>
    <details class="analytics-table-toggle"><summary>Show as a table</summary>
      ${table(['Day', '#Visitors', '#Players', '#New accounts', '#Visits', '#Typical visit'], rows)}
    </details>`;
}

function screensHtml(r: AnalyticsReport): string {
  if (r.views.length === 0) return empty('No screens recorded in this range yet.');
  const rows = r.views.map(v => `<tr><td>${escapeHtml(v.label)}</td><td class="analytics-num">${v.people}</td><td class="analytics-num">${v.opens}</td><td class="analytics-num">${formatDuration(v.medianMs)}</td><td class="analytics-num">${v.exits} (${percent(v.exits, r.totals.visits)})</td></tr>`).join('');
  return `
    <p class="analytics-note">“Visits ended here” is the last thing on screen before someone left.</p>
    ${table(['Screen or window', '#People', '#Opens', '#Typical time per visit', '#Visits ended here'], rows)}
    ${r.unopenedViews.length > 0 ? `<p class="analytics-note">Not opened by anyone: ${escapeHtml(r.unopenedViews.join(', '))}.</p>` : ''}`;
}

function actionsHtml(r: AnalyticsReport): string {
  if (r.actions.length === 0) return empty('No actions recorded in this range yet.');
  const rows = r.actions.map(a => `<tr><td>${escapeHtml(a.label)}</td><td class="analytics-num">${a.people}</td><td class="analytics-num">${a.count}</td></tr>`).join('');
  return `<p class="analytics-note">Attempts count, including ones the game refused.</p>${table(['Action', '#People', '#Times'], rows)}`;
}

function returnsHtml(r: AnalyticsReport): string {
  const cell = (rate: AnalyticsReturnRate): string => rate.eligible === 0 ? 'Too soon' : `${percent(rate.returned, rate.eligible)} (${rate.returned} of ${rate.eligible})`;
  const overall = r.returnRates.map(rate => `<tr><td>${rate.days} day${rate.days === 1 ? '' : 's'} later, or after</td><td class="analytics-num">${cell(rate)}</td></tr>`).join('');
  const cohorts = r.cohorts.map(c => `<tr><td>${c.week}</td><td class="analytics-num">${c.size}</td>${c.returns.map(rate => `<td class="analytics-num">${cell(rate)}</td>`).join('')}</tr>`).join('');
  return `
    <div class="analytics-grid">
      ${table(['Came back', '#New players'], overall)}
      ${cohorts ? table(['First week', '#New players', '#1+ days', '#7+ days', '#30+ days'], cohorts) : ''}
    </div>`;
}

function section(titleHtml: string, bodyHtml: string): string {
  return `<div class="admin-page-section"><h3>${titleHtml}</h3>${bodyHtml}</div>`;
}

function card(title: string, bodyHtml: string): string {
  return `<div class="analytics-card"><h4>${escapeHtml(title)}</h4>${bodyHtml}</div>`;
}

function stat(label: string, value: number | string): string {
  return `<div class="admin-stat"><span class="admin-stat-label">${label}</span><span class="admin-stat-value">${typeof value === 'number' ? value.toLocaleString('en-US') : value}</span></div>`;
}

function empty(text: string): string {
  return `<div class="admin-page-empty">${text}</div>`;
}

/** A heading that starts with `#` is a number column. */
function table(headings: readonly string[], rowsHtml: string): string {
  const head = headings.map(h => h.startsWith('#') ? `<th class="analytics-num">${h.slice(1)}</th>` : `<th>${h}</th>`).join('');
  return `<div class="admin-table-wrap"><table class="admin-table admin-table-compact"><thead><tr>${head}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function bars(items: readonly AnalyticsCount[], total: number): string {
  if (total === 0 || items.length === 0) return empty('Nothing recorded yet.');
  const max = Math.max(...items.map(item => item.count), 1);
  return items.map(item => `
    <div class="analytics-bar-row" tabindex="0" data-tip="${escapeHtml(`${item.label}: ${item.count} of ${total} (${percent(item.count, total)})`)}">
      <span class="analytics-bar-label">${escapeHtml(item.label)}</span>
      <span class="analytics-bar-track"><div class="analytics-bar" style="width:${(item.count / max) * 100}%"></div></span>
      <span class="analytics-bar-value">${item.count}</span>
    </div>`).join('');
}

function columns(days: readonly AnalyticsDay[], valueOf: (day: AnalyticsDay) => number, format: (value: number) => string): string {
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

function sum(items: readonly AnalyticsCount[]): number {
  return items.reduce((total, item) => total + item.count, 0);
}

function percent(part: number, whole: number): string {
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
