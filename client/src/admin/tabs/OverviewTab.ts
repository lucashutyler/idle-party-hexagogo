import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';

export class OverviewTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const data = ctx.overview;
    const onlineStr = data ? `${data.onlinePlayers}` : '—';
    const accountsStr = data ? `${data.totalAccounts}` : '—';
    const sessionsStr = data ? `${data.totalSessions}` : '—';
    const connectionsStr = data ? `${data.totalConnections}` : '—';
    let uptimeStr = '—';
    if (data) {
      const hours = Math.floor(data.uptime / 3600);
      const mins = Math.floor((data.uptime % 3600) / 60);
      uptimeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
    }

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Overview</h2></div>

        <div class="admin-stats">
          <div class="admin-stat">
            <span class="admin-stat-label">Online</span>
            <span class="admin-stat-value">${onlineStr}</span>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">Accounts</span>
            <span class="admin-stat-value">${accountsStr}</span>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">Sessions</span>
            <span class="admin-stat-value">${sessionsStr}</span>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">Connections</span>
            <span class="admin-stat-value">${connectionsStr}</span>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">Uptime</span>
            <span class="admin-stat-value">${uptimeStr}</span>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">Open reports</span>
            <span class="admin-stat-value">${data ? data.openReports : '—'}</span>
          </div>
        </div>
      </div>
    `;
  }
}
