import { MAX_REPORT_NOTE, REPORT_REASONS, STAFF_CLEARABLE_GUILD_FIELDS } from '@idle-party-rpg/shared';
import type { ChatRefusalCount, CurrentGuildText, PlayerReport, ReportOutcome, StaffClearableGuildField } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { openPlayerInspector } from '../components/PlayerInspector';
import { chatRefusalsText } from '../chatRefusals';

const STALE_AFTER_MS = 5_000;
const OUTCOME_LABEL: Record<ReportOutcome, string> = { dismissed: 'Dismissed', warned: 'Warned', suspended: 'Suspended' };
const GUILD_FIELD_LABEL: Record<StaffClearableGuildField, string> = { tag: 'tag', motd: 'message of the day', description: 'description' };

export class ReportsTab implements Tab {
  private reports: PlayerReport[] = [];
  private guildsNow: Record<string, CurrentGuildText> = {};
  private chatRefusals: Record<string, ChatRefusalCount> = {};
  private loaded = false;
  private loadedAt = 0;
  private error = '';

  render(container: HTMLElement, ctx: AdminContext): void {
    const open = this.reports.filter(r => !r.resolution).sort((a, b) => a.createdAt - b.createdAt);
    const closed = this.reports.filter(r => r.resolution).sort((a, b) => b.resolution!.at - a.resolution!.at);
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Reports <span class="admin-count-badge">${open.length} open</span></h2>
          <button class="admin-btn admin-btn-sm" id="reports-refresh">Refresh</button>
        </div>
        <p class="admin-page-subtitle">Players reported by other players, oldest first. Decided reports are deleted after a year.</p>
        ${this.error ? `<p class="admin-error">${escapeHtml(this.error)}</p>` : ''}
        ${open.map(r => reportCardHtml(r, this.reports, this.guildsNow[r.id], this.chatRefusals[r.id])).join('') || `<p class="admin-muted">${this.loaded ? 'Nothing to look at.' : 'Loading...'}</p>`}
        ${closed.length > 0 ? `<h3>Decided</h3>
          <div class="admin-table-wrap"><table class="admin-table">
            <thead><tr><th>Player</th><th>Reason</th><th>Reported by</th><th>Outcome</th><th>Note</th><th>Decided</th><th>Guild text</th></tr></thead>
            <tbody>${closed.map(r => closedRowHtml(r, this.guildsNow[r.id])).join('')}</tbody>
          </table></div>` : ''}
      </div>
    `;
    container.querySelector('#reports-refresh')?.addEventListener('click', () => void this.refresh(ctx));
    container.querySelectorAll<HTMLButtonElement>('[data-outcome]').forEach(btn => {
      btn.addEventListener('click', () => void this.decide(btn, ctx));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-clear]').forEach(btn => {
      btn.addEventListener('click', () => void this.clearGuildText(btn, ctx));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-remove-event]').forEach(btn => {
      btn.addEventListener('click', () => void this.removeGuildEvent(btn, ctx));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-inspect]').forEach(btn => {
      btn.addEventListener('click', () => void openPlayerInspector(btn.dataset.inspect!));
    });
    if (Date.now() - this.loadedAt > STALE_AFTER_MS) void this.refresh(ctx);
  }

  private async decide(btn: HTMLButtonElement, ctx: AdminContext): Promise<void> {
    const card = btn.closest<HTMLElement>('[data-report]')!;
    const report = this.reports.find(r => r.id === card.dataset.report);
    if (!report) return;
    const outcome = btn.dataset.outcome as ReportOutcome;
    const note = card.querySelector('textarea')!.value.trim();
    if (outcome === 'warned' && !note) { alert('Write the message to send first.'); return; }
    if (outcome === 'warned' && !confirm(`Send this to ${report.target}?\n\n${note}`)) return;
    if (outcome === 'suspended' && !confirm(`Suspend ${report.target}? This will kick them and prevent login. You can undo it in Accounts.`)) return;
    btn.disabled = true;
    try {
      await postAdmin(`/api/admin/reports/${encodeURIComponent(report.id)}/resolve`, { outcome, note });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'That didn\'t work.');
    }
    await this.refresh(ctx);
  }

  private async clearGuildText(btn: HTMLButtonElement, ctx: AdminContext): Promise<void> {
    const id = btn.closest<HTMLElement>('[data-report]')!.dataset.report!;
    const field = btn.dataset.clear as StaffClearableGuildField;
    const guild = this.guildsNow[id];
    const text = guild?.[field];
    if (!text) return;
    if (!confirm(`Clear the ${GUILD_FIELD_LABEL[field]} of ${guild.name}? This can't be undone. The guild's members will see in their guild log that the game staff did it.\n\n${text}`)) return;
    btn.disabled = true;
    try {
      await postAdmin(`/api/admin/reports/${encodeURIComponent(id)}/clear-guild-text`, { field, text });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'That didn\'t work.');
    }
    await this.refresh(ctx);
  }

  private async removeGuildEvent(btn: HTMLButtonElement, ctx: AdminContext): Promise<void> {
    const id = btn.closest<HTMLElement>('[data-report]')!.dataset.report!;
    const guild = this.guildsNow[id];
    const event = guild?.events?.find(e => e.id === btn.dataset.removeEvent);
    if (!event) return;
    if (!confirm(`Remove this event from ${guild.name}, and its name from the guild log? This can't be undone. The guild's members will see in their guild log that the game staff did it.\n\n${event.title}`)) return;
    btn.disabled = true;
    try {
      await postAdmin(`/api/admin/reports/${encodeURIComponent(id)}/remove-guild-event`, { eventId: event.id });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'That didn\'t work.');
    }
    await this.refresh(ctx);
  }

  private async refresh(ctx: AdminContext): Promise<void> {
    try {
      const loaded = await fetchAdmin<{ reports: PlayerReport[]; guildsNow?: Record<string, CurrentGuildText>; chatRefusals?: Record<string, ChatRefusalCount> }>('/api/admin/reports');
      this.reports = loaded.reports;
      this.guildsNow = loaded.guildsNow ?? {};
      this.chatRefusals = loaded.chatRefusals ?? {};
      this.error = '';
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Reports could not be loaded.';
    }
    this.loaded = true;
    this.loadedAt = Date.now();
    ctx.rerenderTab();
  }
}

/** The guild's text as it is now, which can differ from what was reported, with a button to clear each part. */
function guildNowHtml(guild: CurrentGuildText): string {
  const rows = STAFF_CLEARABLE_GUILD_FIELDS.flatMap((field) => {
    const text = guild[field];
    return text ? [`<p>Now, ${GUILD_FIELD_LABEL[field]}: ${escapeHtml(text)} <button class="admin-btn admin-btn-sm admin-btn-danger" data-clear="${field}">Clear ${GUILD_FIELD_LABEL[field]}</button></p>`] : [];
  });
  for (const event of guild.events ?? []) {
    rows.push(`<p>Now, event: ${escapeHtml(event.title)} <button class="admin-btn admin-btn-sm admin-btn-danger" data-remove-event="${escapeHtml(event.id)}">Remove event</button></p>`);
  }
  return rows.length > 0 ? rows.join('') : '<p class="admin-muted">This guild has no tag, message, description or events now.</p>';
}

export function reportCardHtml(r: PlayerReport, all: readonly PlayerReport[], guildNow?: CurrentGuildText, refused?: ChatRefusalCount): string {
  const others = all.filter(o => o.id !== r.id && o.target === r.target);
  const past = others.filter(o => o.resolution && o.resolution.outcome !== 'dismissed').length;
  const history = others.length > 0 ? `${others.length} other report${others.length === 1 ? '' : 's'}, ${past} led to action` : 'First report';
  const messages = r.messages.map(m => `<li><span class="admin-muted">${new Date(m.timestamp).toLocaleString()} · ${escapeHtml(m.channelType)}</span> ${escapeHtml(m.text)}</li>`).join('');
  const guildLines = r.guild ? [
    `Guild: ${r.guild.name}${r.guild.tag ? ` [${r.guild.tag}]` : ''}`,
    r.guild.motd ? `Their message of the day: ${r.guild.motd}` : '',
    r.guild.description ? `Their guild description: ${r.guild.description}` : '',
    ...(r.guild.events ?? []).map(event => `Their planned event: ${event.title}`),
  ].filter(Boolean).map(line => `<p>${escapeHtml(line)}</p>`).join('') : '';
  return `
    <div class="admin-info-box" data-report="${escapeHtml(r.id)}">
      <strong>${escapeHtml(r.target)}</strong>: ${escapeHtml(REPORT_REASONS[r.reason])}
      <p class="admin-muted">Reported by ${escapeHtml(r.reporter)} on ${new Date(r.createdAt).toLocaleString()} · ${history}</p>
      ${refused ? `<p class="admin-muted">Chat refused lately: ${chatRefusalsText(refused)}</p>` : ''}
      ${r.details ? `<p>${escapeHtml(r.details)}</p>` : ''}
      ${guildLines}
      ${guildNow ? guildNowHtml(guildNow) : r.guild ? '<p class="admin-muted">This guild no longer exists.</p>' : ''}
      ${messages ? `<details><summary>${r.messages.length} recent message${r.messages.length === 1 ? '' : 's'} the reporter saw</summary><ul>${messages}</ul></details>` : '<p class="admin-muted">No recent messages from this player in the reporter\'s chat.</p>'}
      <textarea rows="2" maxlength="${MAX_REPORT_NOTE}" placeholder="Note for staff. If you choose Warn, this is sent to the player instead." aria-label="Note, or the warning to send"></textarea>
      <div class="admin-modal-actions">
        <button class="admin-btn" data-inspect="${escapeHtml(r.target)}">Inspect</button>
        <button class="admin-btn" data-outcome="dismissed">Dismiss</button>
        <button class="admin-btn" data-outcome="warned">Warn</button>
        <button class="admin-btn admin-btn-danger" data-outcome="suspended">Suspend</button>
      </div>
    </div>`;
}

function closedRowHtml(r: PlayerReport, guildNow?: CurrentGuildText): string {
  const { outcome, note, by, at } = r.resolution!;
  return `<tr><td>${escapeHtml(r.target)}</td><td>${escapeHtml(REPORT_REASONS[r.reason])}</td><td>${escapeHtml(r.reporter)}</td><td>${OUTCOME_LABEL[outcome]}</td><td>${escapeHtml(note)}</td><td>${new Date(at).toLocaleString()} by ${escapeHtml(by)}</td><td data-report="${escapeHtml(r.id)}">${guildNow ? guildNowHtml(guildNow) : ''}</td></tr>`;
}
