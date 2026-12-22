import type { LiveCount, LiveOverview } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { OverviewData } from '../types';
import { escapeHtml, fetchAdmin } from '../api';
import { deferWhilePressed, setHtml } from '../../ui/render';
import { empty, section, stat, table } from '../analytics/charts';

export const OVERVIEW_REFRESH_MS = 10_000;

export class OverviewTab implements Tab {
  private root: HTMLElement | null = null;
  private overview: OverviewData | null = null;
  private live: LiveOverview | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private asking = false;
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
      </div>
    `;
    this.paint();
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

function numbersHtml(data: OverviewData | null, live: LiveOverview | null): string {
  const value = (known: number | undefined): number | string => known ?? '—';
  return `<div class="admin-stats">
    ${stat('Online', value(data?.onlinePlayers))}
    ${stat('Fights now', value(live?.battles))}
    ${stat('Accounts', value(data?.totalAccounts))}
    ${stat('Sessions', value(data?.totalSessions))}
    ${stat('Connections', value(data?.totalConnections))}
    ${stat('Open reports', value(data?.openReports))}
    ${stat('Shared devices to review', value(data?.sharedDevicesToReview))}
    ${stat('Uptime', data ? uptime(data.uptime) : '—')}
    ${stat('Memory used', live ? `${live.memoryMb.toLocaleString('en-US')} MB` : '—')}
    ${stat('Longest delay, last minute', live?.worstDelayMs == null ? '—' : `${live.worstDelayMs} ms`)}
  </div>`;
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
    (counts.length === 0 ? empty('Nobody is playing.') : table([heading, '#Online', '#Offline', '#All'], rows(counts)));
  return `
    ${section(`What parties are doing <span class="admin-count-badge">${live.parties}</span>`, `
      <p class="analytics-note">A party is online when any of its players is connected. Parties keep fighting while everyone is away.</p>
      ${table(['Parties', '#Online', '#Offline', '#All'], rows(live.activities))}`)}
    <div class="analytics-grid">
      ${section('Characters by zone', places('Zone', live.zones))}
      ${section(`Fullest rooms <span class="admin-count-badge">${live.rooms.length} of ${live.occupiedRooms} with someone in</span>`, places('Room', live.rooms))}
    </div>`;
}
