import type { PlayerView } from '@idle-party-rpg/shared';
import { viewAddress } from '../../ui/viewOnly';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { openModal } from './Modal';

/** Opens a player's game read only. The tab opens first: a browser blocks one opened after a wait. */
export async function openPlayerView(username: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { view } = await postAdmin<{ view: PlayerView }>('/api/admin/views', { username });
    (tab ?? window).location.assign(viewAddress(view.id));
  } catch (err) {
    tab?.close();
    alert(err instanceof Error ? err.message : 'The view could not be opened.');
  }
}

export async function openViewLog(): Promise<void> {
  const modal = openModal({ title: 'View as player: log', bodyHtml: '<p class="admin-muted">Loading...</p>', width: '720px' });
  try {
    const { views } = await fetchAdmin<{ views: PlayerView[] }>('/api/admin/views');
    modal.body.innerHTML = viewLogHtml(views);
  } catch (err) {
    modal.body.innerHTML = `<p class="admin-error" role="alert">${escapeHtml(err instanceof Error ? err.message : 'The log could not be loaded.')}</p>`;
  }
}

export function viewLogHtml(views: readonly PlayerView[]): string {
  if (views.length === 0) return '<p class="admin-muted">Nobody has viewed a player yet.</p>';
  const rows = views.map(view => `
    <tr>
      <td>${escapeHtml(view.by)}</td>
      <td>${escapeHtml(view.username)}</td>
      <td>${new Date(view.startedAt).toLocaleString()}</td>
      <td>${view.open ? 'Open now' : view.endedAt ? new Date(view.endedAt).toLocaleString() : 'Not recorded'}</td>
    </tr>`).join('');
  return `<div class="admin-table-wrap admin-table-scroll"><table class="admin-table admin-table-compact">
    <thead><tr><th>Admin</th><th>Player</th><th>Opened</th><th>Closed</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
