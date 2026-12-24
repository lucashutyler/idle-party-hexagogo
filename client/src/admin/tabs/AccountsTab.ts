import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { AccountData, AdminRole, AccountSortColumn, SortDirection } from '../types';
import { escapeHtml, fetchAdmin, formatRelativeTime, postAdmin, putAdmin } from '../api';
import { chatRefusalsText } from '../chatRefusals';
import { openModal } from '../components/Modal';
import type { SharedDeviceGroup } from '@idle-party-rpg/shared';
import { DEVICE_FILTERS, deviceBadge, deviceGroupHtml, matchesDeviceFilter, wireDeviceGroup } from '../sharedDevices';
import type { DeviceFilter } from '../sharedDevices';
import { openPlayerInspector } from '../components/PlayerInspector';
import { openPlayerView, openViewLog } from '../components/PlayerViews';
import { deferWhilePressed } from '../../ui/render';

const CLASSES = ['Knight', 'Archer', 'Priest', 'Mage', 'Bard'];

const ROLE_LABELS: Record<AdminRole, string> = { admin: 'Admin', superadmin: 'Super Admin' };

const MASTER_RESET_PROMPT = 'This sends every player back to level 1 and empties all purses, bags, craft queues, trades, commissions, the Market, running elixirs, guild banks and gifts from players, but keeps unopened staff gifts. It also clears faction standing, arena teams and ratings, and which guild holds each room.\n\nType "IT ALL MUST END" to confirm:';

function invitesHtml(account: AccountData, accounts: readonly AccountData[]): string {
  const invited = account.username ? accounts.filter(a => a.invitedBy === account.username).map(a => a.username ?? a.email) : [];
  return (account.invitedBy ? `<div><dt>Invited by</dt><dd>${escapeHtml(account.invitedBy)}</dd></div>` : '')
    + (invited.length > 0 ? `<div><dt>Invited</dt><dd>${escapeHtml(invited.join(', '))}</dd></div>` : '');
}

export class AccountsTab implements Tab {
  // Filters & sort persist across tab switches.
  private sortColumn: AccountSortColumn = 'created';
  private sortDir: SortDirection = 'desc';
  private filterShowNoChar = false;
  private filterShowBanned = false;
  private filterActiveDays = '';
  private filterCreatedDays = '';
  private filterDevices: DeviceFilter = '';
  private duplicateTokens: Record<string, string[]> = {};
  private groupOf = new Map<string, SharedDeviceGroup>();
  private container: HTMLElement | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    this.container = container;
    this.draw(container, ctx);
    void this.loadSharedDevices(ctx);
  }

  cleanup(): void {
    this.container = null;
  }

  private draw(container: HTMLElement, ctx: AdminContext): void {
    const sorted = this.getSortedAccounts(ctx.accounts);
    const filteredCount = sorted.length;
    const totalCount = ctx.accounts.length;

    const rows = sorted.map(a => {
      const classCell = a.username && a.className && !a.away
        ? `<select class="account-class-select" data-username="${escapeHtml(a.username)}">
            ${CLASSES.map(c => `<option value="${c}"${c === a.className ? ' selected' : ''}>${c}</option>`).join('')}
           </select>`
        : (a.className ?? '—');

      const usernameCell = a.username
        ? `<a href="#" class="account-detail-link" data-email="${escapeHtml(a.email)}">${escapeHtml(a.username)}</a>`
        : '<em>none</em>';

      const statusBadges: string[] = [];
      statusBadges.push(a.isOnline
        ? '<span class="status-online">Online</span>'
        : '<span class="status-offline">Offline</span>');
      if (a.away) statusBadges.push('<span class="admin-pill" title="Class and level are from when they left">In another world</span>');
      if (a.deactivated) {
        const appealIcon = a.hasReactivationRequest
          ? ' <span class="status-appeal" title="Has reactivation request">!</span>'
          : '';
        statusBadges.push(`<span class="status-banned" title="Suspended">BAN${appealIcon}</span>`);
      }
      if (a.role) {
        statusBadges.push(`<span class="admin-pill" title="${a.roleLocked ? 'Super admin via ADMIN_EMAILS' : 'Granted in the World Manager'}">${ROLE_LABELS[a.role]}</span>`);
      }

      statusBadges.push(deviceBadge(this.groupOf.get(a.email)));

      return `
        <tr${a.deactivated ? ' class="admin-row-disabled"' : ''}>
          <td>${usernameCell}</td>
          <td>${escapeHtml(a.email)}</td>
          <td>${statusBadges.join(' ')}</td>
          <td>${a.level ?? '—'}</td>
          <td>${classCell}</td>
          <td>${new Date(a.createdAt).toLocaleDateString()}</td>
          <td title="${a.lastActiveAt ? new Date(a.lastActiveAt).toLocaleString() : ''}">${formatRelativeTime(a.lastActiveAt)}</td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Accounts <span class="admin-count-badge">${filteredCount} of ${totalCount}</span></h2>
          ${ctx.me?.isSuperAdmin ? '<button class="admin-btn" id="view-log-btn">View log</button>' : ''}
        </div>
        <div class="admin-filter-bar">
          <label class="admin-checkbox">
            <input type="checkbox" id="filter-show-no-char" ${this.filterShowNoChar ? 'checked' : ''}>
            Show no character
          </label>
          <label class="admin-checkbox">
            <input type="checkbox" id="filter-show-banned" ${this.filterShowBanned ? 'checked' : ''}>
            Show banned
          </label>
          <label class="admin-inline-field">
            Devices
            <select id="filter-devices">
              ${Object.entries(DEVICE_FILTERS).map(([id, label]) => `<option value="${id}"${id === this.filterDevices ? ' selected' : ''}>${label}</option>`).join('')}
            </select>
          </label>
          <label class="admin-inline-field">
            Active in last
            <input type="number" id="filter-active-days" value="${this.filterActiveDays}" min="1" placeholder="–">
            days
          </label>
          <label class="admin-inline-field">
            Created in last
            <input type="number" id="filter-created-days" value="${this.filterCreatedDays}" min="1" placeholder="–">
            days
          </label>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table admin-table-sortable">
            <thead>
              <tr>
                <th data-sort="username">Username${this.sortIndicator('username')}</th>
                <th data-sort="email">Email${this.sortIndicator('email')}</th>
                <th data-sort="status">Status${this.sortIndicator('status')}</th>
                <th data-sort="level">Lv${this.sortIndicator('level')}</th>
                <th data-sort="class">Class${this.sortIndicator('class')}</th>
                <th data-sort="created">Created${this.sortIndicator('created')}</th>
                <th data-sort="lastActive">Last Active${this.sortIndicator('lastActive')}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <div class="admin-danger-zone">
          <h3>Danger Zone</h3>
          <p>Reset ALL players to Level 1, 0 XP, starting room. Classes are kept. Purses, bags, guild banks and gifts from players are emptied.</p>
          <button id="master-reset-btn" class="admin-btn admin-btn-danger">Master Reset</button>
        </div>
      </div>
    `;

    this.wire(container, ctx);
  }

  /** The table is on screen before these arrive, so it is drawn again when they change it. */
  private async loadSharedDevices(ctx: AdminContext): Promise<void> {
    try {
      const [{ groups }, { duplicates }] = await Promise.all([
        fetchAdmin<{ groups: SharedDeviceGroup[] }>('/api/admin/shared-devices'),
        fetchAdmin<{ duplicates: Record<string, string[]> }>('/api/admin/duplicate-tokens'),
      ]);
      this.duplicateTokens = duplicates;
      this.showGroups(groups, ctx);
    } catch { /* the badges stay as they were */ }
  }

  private showGroups(groups: readonly SharedDeviceGroup[], ctx: AdminContext): void {
    const before = JSON.stringify([...this.groupOf.values()]);
    this.groupOf = new Map(groups.flatMap(group => group.emails.map(email => [email, group] as const)));
    const container = this.container;
    if (before === JSON.stringify([...this.groupOf.values()])) return;
    if (container) deferWhilePressed(container, () => { if (this.container === container) this.redraw(container, ctx); });
  }

  private redraw(container: HTMLElement, ctx: AdminContext): void {
    const focused = container.contains(document.activeElement) ? document.activeElement!.id : '';
    this.draw(container, ctx);
    if (focused) container.querySelector<HTMLElement>(`#${focused}`)?.focus();
  }

  private wire(container: HTMLElement, ctx: AdminContext): void {
    container.querySelector('#filter-show-no-char')?.addEventListener('change', e => {
      this.filterShowNoChar = (e.target as HTMLInputElement).checked;
      ctx.rerenderTab();
    });
    container.querySelector('#view-log-btn')?.addEventListener('click', () => { void openViewLog(); });
    container.querySelector('#filter-show-banned')?.addEventListener('change', e => {
      this.filterShowBanned = (e.target as HTMLInputElement).checked;
      ctx.rerenderTab();
    });
    container.querySelector('#filter-devices')?.addEventListener('change', e => {
      this.filterDevices = (e.target as HTMLSelectElement).value as DeviceFilter;
      ctx.rerenderTab();
    });
    container.querySelector('#filter-active-days')?.addEventListener('input', e => {
      this.filterActiveDays = (e.target as HTMLInputElement).value;
      ctx.rerenderTab();
    });
    container.querySelector('#filter-created-days')?.addEventListener('input', e => {
      this.filterCreatedDays = (e.target as HTMLInputElement).value;
      ctx.rerenderTab();
    });

    container.querySelectorAll<HTMLElement>('.admin-table-sortable th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort as AccountSortColumn;
        if (this.sortColumn === col) {
          this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          this.sortColumn = col;
          this.sortDir = 'asc';
        }
        ctx.rerenderTab();
      });
    });

    container.querySelectorAll<HTMLAnchorElement>('.account-detail-link').forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        const email = link.dataset.email!;
        const account = ctx.accounts.find(a => a.email === email);
        if (account) this.showDetailModal(account, ctx);
      });
    });

    container.querySelectorAll<HTMLSelectElement>('.account-class-select').forEach(sel => {
      sel.addEventListener('change', () => {
        this.changeClass(sel, ctx);
      });
    });

    container.querySelector('#master-reset-btn')?.addEventListener('click', async () => {
      const input = prompt(MASTER_RESET_PROMPT);
      if (input !== 'IT ALL MUST END') return;
      try {
        const data = await postAdmin<{ playersReset: number }>('/api/admin/master-reset', { confirmation: input });
        alert(`Master reset complete: ${data.playersReset} players reset`);
        await ctx.refresh();
      } catch (err) {
        alert('Master reset failed: ' + (err instanceof Error ? err.message : err));
      }
    });
  }

  private async changeClass(sel: HTMLSelectElement, ctx: AdminContext): Promise<void> {
    const username = sel.dataset.username!;
    const className = sel.value;
    const account = ctx.accounts.find(a => a.username === username);
    if (!confirm(`Change ${username}'s class to ${className}? Their equipment will be unequipped.`)) {
      if (account?.className) sel.value = account.className;
      return;
    }
    try {
      await postAdmin(`/api/admin/players/${encodeURIComponent(username)}/class`, { className });
      await ctx.refresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error — could not change class');
      if (account?.className) sel.value = account.className;
    }
  }

  private getFiltered(accounts: AccountData[]): AccountData[] {
    let filtered = accounts.filter(a => matchesDeviceFilter(this.groupOf.get(a.email), this.filterDevices));
    // A second account is often suspended, or has no character yet.
    const wholeGroups = this.filterDevices !== '';
    if (!this.filterShowNoChar && !wholeGroups) {
      filtered = filtered.filter(a => a.username && a.className);
    }
    if (!this.filterShowBanned && !wholeGroups) {
      filtered = filtered.filter(a => !a.deactivated);
    }
    const activeDays = parseInt(this.filterActiveDays);
    if (!isNaN(activeDays) && activeDays > 0) {
      const cutoff = Date.now() - activeDays * 24 * 60 * 60 * 1000;
      filtered = filtered.filter(a => a.lastActiveAt && new Date(a.lastActiveAt).getTime() >= cutoff);
    }
    const createdDays = parseInt(this.filterCreatedDays);
    if (!isNaN(createdDays) && createdDays > 0) {
      const cutoff = Date.now() - createdDays * 24 * 60 * 60 * 1000;
      filtered = filtered.filter(a => new Date(a.createdAt).getTime() >= cutoff);
    }
    return filtered;
  }

  private getSortedAccounts(accounts: AccountData[]): AccountData[] {
    const sorted = this.getFiltered(accounts);
    const dir = this.sortDir === 'asc' ? 1 : -1;
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (this.sortColumn) {
        case 'username':
          cmp = (a.username ?? '').localeCompare(b.username ?? '');
          break;
        case 'email':
          cmp = a.email.localeCompare(b.email);
          break;
        case 'status':
          cmp = (a.isOnline ? 1 : 0) - (b.isOnline ? 1 : 0);
          break;
        case 'level':
          cmp = (a.level ?? 0) - (b.level ?? 0);
          break;
        case 'class':
          cmp = (a.className ?? '').localeCompare(b.className ?? '');
          break;
        case 'created':
          cmp = (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
          break;
        case 'lastActive':
          cmp = (a.lastActiveAt ?? '').localeCompare(b.lastActiveAt ?? '');
          break;
      }
      return cmp * dir;
    });
    return sorted;
  }

  private sortIndicator(col: AccountSortColumn): string {
    if (this.sortColumn !== col) return '';
    return this.sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  private showDetailModal(account: AccountData, ctx: AdminContext): void {
    const accountDuplicateTokens = new Set<string>();
    for (const [token, emails] of Object.entries(this.duplicateTokens)) {
      if (emails.includes(account.email)) accountDuplicateTokens.add(token);
    }
    const group = this.groupOf.get(account.email);

    const sessionRows = (account.sessionHistory ?? []).map(s => {
      const isDuplicate = accountDuplicateTokens.has(s.deviceToken);
      return `
        <tr${isDuplicate ? ' class="account-row-duplicate"' : ''}>
          <td title="${escapeHtml(s.deviceToken)}">${escapeHtml(s.deviceToken.slice(0, 8))}…${isDuplicate ? ' <span class="status-banned" title="Shared with other accounts">DUP</span>' : ''}</td>
          <td>${escapeHtml(s.ip)}</td>
          <td title="${escapeHtml(s.userAgent)}">${escapeHtml(s.userAgent.slice(0, 40))}${s.userAgent.length > 40 ? '…' : ''}</td>
          <td>${new Date(s.timestamp).toLocaleString()}</td>
        </tr>
      `;
    }).join('');

    const linkedSection = group ? deviceGroupHtml(group, account.email, ctx.accounts) : '';

    const reactivationSection = account.reactivationRequest
      ? `<div class="admin-info-box">
          <strong>Reactivation Request:</strong>
          <p>${escapeHtml(account.reactivationRequest)}</p>
        </div>`
      : '';

    const roleControl = this.renderRoleControl(account, ctx);

    const actionBtn = account.deactivated
      ? `<button class="admin-btn" id="account-reactivate-btn">Reactivate Account</button>`
      : account.username
        ? `<button class="admin-btn admin-btn-danger" id="account-deactivate-btn">Suspend Account</button>`
        : '';

    const inspectBtn = account.username ? '<button class="admin-btn" id="account-inspect-btn">Inspect</button>' : '';
    const viewBtn = account.username && account.className && !account.away && !account.deactivated && ctx.me?.isSuperAdmin
      ? '<button class="admin-btn" id="account-view-btn" title="Opens their game in a new tab, read only. It is logged">View as player</button>'
      : '';

    const bodyHtml = `
      <dl class="admin-detail-list">
        <div><dt>Email</dt><dd>${escapeHtml(account.email)}</dd></div>
        <div><dt>Created</dt><dd>${new Date(account.createdAt).toLocaleString()}</dd></div>
        <div><dt>Last Active</dt><dd>${account.lastActiveAt ? new Date(account.lastActiveAt).toLocaleString() : '—'}</dd></div>
        <div><dt>Status</dt><dd>${account.isOnline ? '<span class="status-online">Online</span>' : '<span class="status-offline">Offline</span>'}${account.deactivated ? ' <span class="status-banned">SUSPENDED</span>' : ''}${account.away ? ' In another world' : ''}</dd></div>
        <div><dt>Class / Level</dt><dd>${account.className ?? '—'} Lv${account.level ?? '—'}</dd></div>
        <div><dt>Chat refused</dt><dd>${chatRefusalsText(account.chatRefusals)}</dd></div>
        ${invitesHtml(account, ctx.accounts)}
        <div><dt>Admin Role</dt><dd>${roleControl}</dd></div>
        <div><dt>Themes</dt><dd><label class="admin-checkbox"><input type="checkbox" id="account-theme-author"${account.themeAuthor ? ' checked' : ''}> May send in themes for the game</label></dd></div>
      </dl>
      <div class="admin-modal-actions">${inspectBtn}${viewBtn}${actionBtn}</div>
      ${reactivationSection}
      ${linkedSection}
      <h4>Session History (last ${account.sessionHistory?.length ?? 0})</h4>
      ${sessionRows
        ? `<div class="admin-table-wrap admin-table-scroll">
            <table class="admin-table admin-table-compact">
              <thead><tr><th>Device Token</th><th>IP</th><th>User Agent</th><th>Time</th></tr></thead>
              <tbody>${sessionRows}</tbody>
            </table>
          </div>`
        : '<p class="admin-muted">No session history recorded yet.</p>'}
    `;

    const modal = openModal({
      title: `${escapeHtml(account.username ?? 'No username')} — Account Details`,
      bodyHtml,
      width: '720px',
    });

    this.wireRoleControl(modal.body, account, ctx);
    this.wireThemeAuthor(modal.body, account, ctx);
    if (group) {
      wireDeviceGroup(modal.body, group, groups => {
        modal.close();
        this.showGroups(groups, ctx);
      }, () => { void this.loadSharedDevices(ctx); });
    }

    modal.body.querySelector('#account-inspect-btn')?.addEventListener('click', () => {
      modal.close();
      void openPlayerInspector(account.username!);
    });

    modal.body.querySelector('#account-view-btn')?.addEventListener('click', () => { void openPlayerView(account.username!); });

    modal.body.querySelector('#account-deactivate-btn')?.addEventListener('click', async () => {
      if (!confirm(`Suspend account "${account.username}"? This will kick them and prevent login.`)) return;
      try {
        await postAdmin(`/api/admin/players/${encodeURIComponent(account.username!)}/deactivate`, {});
        modal.close();
        await ctx.refresh();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Failed to suspend');
      }
    });

    modal.body.querySelector('#account-reactivate-btn')?.addEventListener('click', async () => {
      if (!confirm(`Reactivate account "${account.username}"?`)) return;
      try {
        await postAdmin(`/api/admin/players/${encodeURIComponent(account.username!)}/reactivate`, {});
        modal.close();
        await ctx.refresh();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Failed to reactivate');
      }
    });
  }

  /**
   * Editable only for super admins, and never for an account whose role comes from ADMIN_EMAILS
   * or for the signed-in admin themselves — both are rejected server-side too.
   */
  private renderRoleControl(account: AccountData, ctx: AdminContext): string {
    const current = account.role ? ROLE_LABELS[account.role] : 'None';
    if (account.roleLocked) {
      return `${current} <span class="admin-muted">(from ADMIN_EMAILS)</span>`;
    }
    if (!ctx.me?.isSuperAdmin) {
      return current;
    }
    if (account.email === ctx.me.email) {
      return `${current} <span class="admin-muted">(you — change this from another super admin's account)</span>`;
    }
    const option = (value: string, label: string) =>
      `<option value="${value}"${(account.role ?? '') === value ? ' selected' : ''}>${label}</option>`;
    return `<select id="account-role-select">
        ${option('', 'None')}
        ${option('admin', ROLE_LABELS.admin)}
        ${option('superadmin', ROLE_LABELS.superadmin)}
      </select>`;
  }

  private wireThemeAuthor(root: HTMLElement, account: AccountData, ctx: AdminContext): void {
    const box = root.querySelector<HTMLInputElement>('#account-theme-author')!;
    box.addEventListener('change', async () => {
      const allowed = box.checked;
      box.disabled = true;
      try {
        await putAdmin(`/api/admin/accounts/${encodeURIComponent(account.email)}/theme-author`, { allowed });
        account.themeAuthor = allowed;
        await ctx.refresh();
      } catch (err) {
        box.checked = !allowed;
        alert(err instanceof Error ? err.message : 'Failed to change who may send themes in');
      }
      box.disabled = false;
    });
  }

  private wireRoleControl(root: HTMLElement, account: AccountData, ctx: AdminContext): void {
    const select = root.querySelector<HTMLSelectElement>('#account-role-select');
    select?.addEventListener('change', async () => {
      const previous = account.role ?? '';
      const role = select.value === '' ? null : (select.value as AdminRole);
      const description = role ? ROLE_LABELS[role] : 'no admin access';
      if (!confirm(`Set ${account.username ?? account.email} to ${description}?`)) {
        select.value = previous;
        return;
      }
      try {
        await putAdmin(`/api/admin/accounts/${encodeURIComponent(account.email)}/role`, { role });
        account.role = role;
        await ctx.refresh();
      } catch (err) {
        select.value = previous;
        alert(err instanceof Error ? err.message : 'Failed to change role');
      }
    });
  }
}
