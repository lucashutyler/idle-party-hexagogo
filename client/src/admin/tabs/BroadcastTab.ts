import { MAX_BROADCAST_TEXT } from '@idle-party-rpg/shared';
import type { BroadcastPreview, BroadcastTopic, BroadcastView, OutboundChannel, StaffToolOptions } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { FORM_CHANGED, audienceFieldsHtml, emptyAudienceForm, playerCount, recipientsHtml, toAudience, wireAudienceFields } from '../components/AudiencePicker';

const STALE_AFTER_MS = 5_000;
const CHANNEL_LABELS: Record<OutboundChannel, string> = { browser_push: 'Push', email: 'Email', discord: 'Discord' };

const TOPIC_LABELS: Record<BroadcastTopic, string> = {
  general: 'General: maintenance, updates and other news',
  world_event: 'World event: only players who have world event news on, a few times a day at most',
};

const emptyMessage = () => ({ text: '', critical: false, topic: 'general' as BroadcastTopic, channels: ['browser_push'] as OutboundChannel[] });

export class BroadcastTab implements Tab {
  private options: StaffToolOptions = { guilds: [], zones: [], items: [], channels: [] };
  private history: BroadcastView[] = [];
  private loadedAt = 0;
  private error = '';
  private notice = '';
  private audience = emptyAudienceForm();
  private message = emptyMessage();
  private preview: BroadcastPreview | null = null;
  private busy = false;

  render(container: HTMLElement, ctx: AdminContext): void {
    const { text, critical, channels, topic } = this.message;
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Broadcast</h2><button class="admin-btn admin-btn-sm" id="broadcast-refresh">Refresh</button></div>
        <p class="admin-page-subtitle">Posts in Server chat and notifies players. It can't be taken back.</p>
        ${this.notice ? `<p class="admin-muted" role="status">${escapeHtml(this.notice)}</p>` : ''}
        ${this.error ? `<p class="admin-error" role="alert">${escapeHtml(this.error)}</p>` : ''}
        <fieldset class="admin-form-fieldset">
          <legend>Announcement</legend>
          <label class="admin-form-fullrow">Text, up to ${MAX_BROADCAST_TEXT} characters
            <textarea id="broadcast-text" rows="3" maxlength="${MAX_BROADCAST_TEXT}">${escapeHtml(text)}</textarea></label>
          <label class="admin-form-fullrow">Kind
            <select id="broadcast-topic">${(Object.keys(TOPIC_LABELS) as BroadcastTopic[]).map(key => `<option value="${key}"${key === topic ? ' selected' : ''}>${TOPIC_LABELS[key]}</option>`).join('')}</select></label>
          ${this.options.channels.length > 0 ? `<div class="admin-form-row">Also send to players who turned it on:
            ${this.options.channels.map(channel => `<label class="admin-checkbox"><input type="checkbox" data-channel="${channel}"${channels.includes(channel) ? ' checked' : ''}> ${CHANNEL_LABELS[channel]}</label>`).join('')}
          </div>` : ''}
          <label class="admin-checkbox"><input type="checkbox" id="broadcast-critical"${critical ? ' checked' : ''}${topic === 'world_event' ? ' disabled' : ''}> Critical: the in-game notification also reaches players who turned announcements off</label>
        </fieldset>
        ${audienceFieldsHtml(this.audience, this.options)}
        <button class="admin-btn admin-btn-primary" id="broadcast-preview-btn"${this.busy ? ' disabled' : ''}>Preview</button>
        <div id="broadcast-preview">${this.preview ? broadcastPreviewHtml(this.preview, this.busy) : ''}</div>
        <div class="admin-page-section">
          <h3>Sent announcements</h3>
          ${broadcastHistoryHtml(this.history, this.loadedAt > 0)}
        </div>
      </div>`;
    this.wire(container, ctx);
    if (Date.now() - this.loadedAt > STALE_AFTER_MS && !this.busy) void this.refresh(ctx);
  }

  private wire(container: HTMLElement, ctx: AdminContext): void {
    const edited = () => {
      this.preview = null;
      container.querySelector('#broadcast-preview')!.innerHTML = '';
    };
    container.querySelector<HTMLTextAreaElement>('#broadcast-text')!.addEventListener('input', e => {
      this.message.text = (e.target as HTMLTextAreaElement).value;
      edited();
    });
    const criticalBox = container.querySelector<HTMLInputElement>('#broadcast-critical')!;
    container.querySelector<HTMLSelectElement>('#broadcast-topic')!.addEventListener('change', e => {
      this.message.topic = (e.target as HTMLSelectElement).value as BroadcastTopic;
      criticalBox.disabled = this.message.topic === 'world_event';
      if (criticalBox.disabled) this.message.critical = criticalBox.checked = false;
      edited();
    });
    criticalBox.addEventListener('change', e => {
      this.message.critical = (e.target as HTMLInputElement).checked;
      edited();
    });
    container.querySelectorAll<HTMLInputElement>('[data-channel]').forEach(box => box.addEventListener('change', () => {
      const channel = box.dataset.channel as OutboundChannel;
      const others = this.message.channels.filter(other => other !== channel);
      this.message.channels = box.checked ? [...others, channel] : others;
      edited();
    }));
    wireAudienceFields(container, this.audience, edited, () => { edited(); ctx.rerenderTab(); });

    container.querySelector('#broadcast-refresh')!.addEventListener('click', () => void this.refresh(ctx));
    container.querySelector('#broadcast-preview-btn')!.addEventListener('click', () => void this.run(ctx, async () => {
      const asked = this.request();
      const preview = await postAdmin<BroadcastPreview>('/api/admin/broadcasts/preview', asked);
      if (JSON.stringify(this.request()) !== JSON.stringify(asked)) throw new Error(FORM_CHANGED);
      this.preview = preview;
    }));
    container.querySelector('#broadcast-send-btn')?.addEventListener('click', () => void this.send(ctx));
  }

  private request() {
    const channels = this.message.channels.filter(channel => this.options.channels.includes(channel));
    return { ...this.message, channels, audience: toAudience(this.audience) };
  }

  private async send(ctx: AdminContext): Promise<void> {
    const preview = this.preview;
    if (!preview || this.busy) return;
    if (!confirm(`Send this to ${playerCount(preview.count)}?\n\n${preview.text}`)) return;
    await this.run(ctx, async () => {
      const { broadcast } = await postAdmin<{ broadcast: BroadcastView }>('/api/admin/broadcasts', { previewId: preview.previewId });
      this.preview = null;
      this.message = emptyMessage();
      this.audience = emptyAudienceForm();
      this.notice = `Sent to ${playerCount(broadcast.recipientCount)}.`;
    });
  }

  private async run(ctx: AdminContext, work: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    ctx.rerenderTab();
    try {
      await work();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'That didn\'t work.';
    }
    this.busy = false;
    await this.refresh(ctx);
  }

  private async refresh(ctx: AdminContext): Promise<void> {
    try {
      const [options, { broadcasts }] = await Promise.all([
        fetchAdmin<StaffToolOptions>('/api/admin/staff-options'),
        fetchAdmin<{ broadcasts: BroadcastView[] }>('/api/admin/broadcasts'),
      ]);
      this.options = options;
      this.history = broadcasts;
    } catch (err) {
      this.error ||= err instanceof Error ? err.message : 'Announcements could not be loaded.';
    }
    this.loadedAt = Date.now();
    if (document.getElementById('broadcast-refresh')) ctx.rerenderTab();
  }
}

export function broadcastPreviewHtml(preview: BroadcastPreview, busy: boolean): string {
  const outside = preview.channels.map(channel => `<p>${CHANNEL_LABELS[channel]}: ${playerCount(preview.optedIn[channel] ?? 0)} turned it on</p>`).join('');
  return `<div class="admin-info-box">
    <strong>Check this before you send it</strong>
    <p>${escapeHtml(preview.text)}</p>
    ${preview.topic === 'world_event' ? '<p>World event: only players who have this news on are counted below.</p>' : ''}
    ${preview.critical ? '<p>Critical: everyone below gets the in-game notification.</p>' : ''}
    ${recipientsHtml(preview)}
    ${outside}
    <div class="admin-modal-actions">
      <button class="admin-btn admin-btn-danger" id="broadcast-send-btn"${busy || preview.count === 0 ? ' disabled' : ''}>Send to ${playerCount(preview.count)}</button>
    </div>
  </div>`;
}

export function broadcastHistoryHtml(history: readonly BroadcastView[], loaded: boolean): string {
  if (history.length === 0) return `<p class="admin-muted">${loaded ? 'Nothing has been sent yet.' : 'Loading...'}</p>`;
  const rows = history.map(entry => `<tr>
    <td>${new Date(entry.createdAt).toLocaleString()}</td>
    <td>${escapeHtml(entry.by)}</td>
    <td>${escapeHtml(entry.text)}</td>
    <td>${escapeHtml(entry.audienceLabel)} (${playerCount(entry.recipientCount)})</td>
    <td>${['In game', ...entry.channels.map(channel => CHANNEL_LABELS[channel])].join(', ')}${entry.critical ? ' <span class="admin-pill admin-pill-gold">Critical</span>' : ''}${entry.topic === 'world_event' ? ' <span class="admin-pill">World event</span>' : ''}</td>
  </tr>`).join('');
  return `<div class="admin-table-wrap"><table class="admin-table">
    <thead><tr><th>When</th><th>Sent by</th><th>Text</th><th>For</th><th>Through</th></tr></thead><tbody>${rows}</tbody>
  </table></div>`;
}
