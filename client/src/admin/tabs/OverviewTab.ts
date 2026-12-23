import type { AnalyticsRange, AnalyticsReport, LiveCount, LiveOverview, WorldPlacesCount } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { OverviewData } from '../types';
import { escapeHtml, fetchAdmin } from '../api';
import { deferWhilePressed, setHtml } from '../../ui/render';
import { empty, section, stat, table } from '../analytics/charts';
import { newPlayerPathHtml } from '../analytics/newPlayerPath';
import { placesText } from './NewPlayersTab';

export const OVERVIEW_REFRESH_MS = 10_000;
const NEARLY_FULL = 0.9;
const NEW_PLAYER_RANGES: readonly AnalyticsRange[] = [7, 30];

export class OverviewTab implements Tab {
  private root: HTMLElement | null = null;
  private overview: OverviewData | null = null;
  private live: LiveOverview | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private asking = false;
  private range: AnalyticsRange = 7;
  private newPlayersRequest = 0;
  private readonly onVisible = (): void => { void this.refresh(); };

  render(container: HTMLElement, ctx: AdminContext): void {
    this.cleanup();
    this.root = container;
    this.overview ??= ctx.overview;
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Overview</h2><span class="admin-muted" data-updated></span></div>
        <div data-numbers></div>
        <div data-live></div>
        ${newPlayersSection()}
      </div>
    `;
    container.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(button => button.addEventListener('click', () => {
      this.range = Number(button.dataset.range) as AnalyticsRange;
      void this.loadNewPlayers();
    }));
    container.querySelector('[data-open-analytics]')!.addEventListener('click', () => ctx.openAnalytics());
    this.paint();
    void this.loadNewPlayers();
    void this.refresh();
    this.timer = setInterval(() => { void this.refresh(); }, OVERVIEW_REFRESH_MS);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  cleanup(): void {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.root = null;
  }

  private async refresh(): Promise<void> {
    if (document.hidden || !this.root || this.asking) return;
    this.asking = true;
    try {
      const [overview, live] = await Promise.all([
        fetchAdmin<OverviewData>('/api/admin/overview'),
        fetchAdmin<LiveOverview>('/api/admin/live'),
      ]);
      this.overview = overview;
      this.live = live;
      this.paint();
      this.note(`Updated ${new Date().toLocaleTimeString()}`);
    } catch {
      this.note('Could not update. Trying again soon.');
    } finally {
      this.asking = false;
    }
  }

  /** Not on the refresh timer: the report reads every visit in the range. */
  private async loadNewPlayers(): Promise<void> {
    const root = this.root;
    const body = root?.querySelector('[data-new-players]');
    if (!root || !body) return;
    const request = ++this.newPlayersRequest;
    root.querySelectorAll<HTMLElement>('[data-range]').forEach(button => {
      const on = Number(button.dataset.range) === this.range;
      button.classList.toggle('admin-btn-secondary', !on);
      button.setAttribute('aria-pressed', String(on));
    });
    body.classList.add('loading');
    const status = root.querySelector('[data-new-players-status]')!;
    status.textContent = 'Loading…';
    let html: string;
    let loaded: string;
    try {
      const report = await fetchAdmin<AnalyticsReport>(`/api/admin/analytics?days=${this.range}`);
      html = newPlayerPathHtml(report);
      loaded = `Showing the last ${this.range} days`;
    } catch (err) {
      loaded = 'Not loaded';
      html = empty(`The report could not be loaded. ${escapeHtml(err instanceof Error ? err.message : '')}`);
    }
    if (request !== this.newPlayersRequest || this.root !== root) return;
    status.textContent = loaded;
    deferWhilePressed(body, () => {
      setHtml(body, html);
      body.classList.remove('loading');
    });
  }

  private note(text: string): void {
    const updated = this.root?.querySelector('[data-updated]');
    if (updated) updated.textContent = text;
  }

  private paint(): void {
    const root = this.root;
    if (!root) return;
    deferWhilePressed(root, () => {
      const numbers = root.querySelector('[data-numbers]');
      const live = root.querySelector('[data-live]');
      if (numbers) setHtml(numbers, numbersHtml(this.overview, this.live));
      if (live && this.live) setHtml(live, liveHtml(this.live));
    });
  }
}

function newPlayersSection(): string {
  return section('New players', `
    <div class="analytics-filters">
      <div class="analytics-ranges" role="group" aria-label="Joined in">
        ${NEW_PLAYER_RANGES.map(days => `<button type="button" class="admin-btn admin-btn-sm" data-range="${days}">Last ${days} days</button>`).join('')}
      </div>
      <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-open-analytics>Open Analytics</button>
      <span class="admin-muted" role="status" data-new-players-status></span>
    </div>
    <div class="analytics-body" data-new-players>${empty('Loading…')}</div>`);
}

function numbersHtml(data: OverviewData | null, live: LiveOverview | null): string {
  const value = (known: number | undefined): number | string => known ?? '—';
  return `<div class="admin-stats">
    ${stat('Online', value(data?.onlinePlayers))}
    ${stat('Fights now', value(live?.battles))}
    ${stat('Accounts', value(data?.totalAccounts))}
    ${stat('Players', data?.places ? placesHtml(data.places) : '—')}
    ${stat('Sessions', value(data?.totalSessions))}
    ${stat('Connections', value(data?.totalConnections))}
    ${stat('Open reports', value(data?.openReports))}
    ${stat('Shared devices to review', value(data?.sharedDevicesToReview))}
    ${stat('Themes waiting', value(data?.themesWaiting))}
    ${stat('Uptime', data ? uptime(data.uptime) : '—')}
    ${stat('Memory used', live ? `${live.memoryMb.toLocaleString('en-US')} MB` : '—')}
    ${stat('Longest delay, last minute', live?.worstDelayMs == null ? '—' : `${live.worstDelayMs} ms`)}
  </div>`;
}

/** The last tenth is a warning: the limit is raised under New players. */
function placesHtml({ taken, cap, full }: WorldPlacesCount): string {
  const count = placesText({ taken, cap });
  if (cap === null || taken < cap * NEARLY_FULL) return count;
  return `<span class="admin-stat-warn">${count}${full ? ' Full' : ''}</span>`;
}

function uptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function liveHtml(live: LiveOverview): string {
  const rows = (counts: readonly LiveCount[]): string => counts.map(c =>
    `<tr><td>${escapeHtml(c.label)}</td>${[c.online, c.offline, c.online + c.offline].map(n => `<td class="analytics-num">${n.toLocaleString('en-US')}</td>`).join('')}</tr>`).join('');
  const places = (heading: string, counts: readonly LiveCount[]): string =>
    (counts.length === 0 ? empty('Nobody is playing.') : table(`Players by ${heading.toLowerCase()}`, [heading, '#Online', '#Offline', '#All'], rows(counts)));
  return `
    ${section(`What parties are doing <span class="admin-count-badge">${live.parties}</span>`, `
      <p class="analytics-note">A party is online when any of its players is connected. Parties keep fighting while everyone is away.</p>
      ${table('What parties are doing', ['Parties', '#Online', '#Offline', '#All'], rows(live.activities))}`)}
    <div class="analytics-grid">
      ${section('Characters by zone', places('Zone', live.zones))}
      ${section(`Fullest rooms <span class="admin-count-badge">${live.rooms.length} of ${live.occupiedRooms} with someone in</span>`, places('Room', live.rooms))}
    </div>`;
}
