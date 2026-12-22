import type { AdminContext } from '../AdminContext';
import { deferWhilePressed, setHtml } from '../../ui/render';
import { escapeHtml } from '../api';
import { openModal } from '../components/Modal';
import { cancelDeploy, fetchSchedule, scheduleDeploy } from './versionApi';
import type { ScheduledDeploy } from './versionApi';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const REFRESH_MS = 15_000;

const STATUS_TEXT: Record<ScheduledDeploy['status'], string> = {
  scheduled: 'Waiting',
  running: 'Running now',
  done: 'Deployed',
  missed: 'Missed',
  refused: 'Refused',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** A time in the viewer's own time zone, with the zone named. */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return 'any moment now';
  if (ms < MINUTE) return 'in under a minute';
  const minutes = Math.floor(ms / MINUTE);
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  return `in ${[days && `${days}d`, hours && `${hours}h`, rest && days === 0 && `${rest}m`].filter(Boolean).join(' ')}`;
}

/** The value a datetime-local input takes for this moment, in local time. */
export function toLocalInput(time: number): string {
  const date = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function scheduleHtml(deploys: readonly ScheduledDeploy[], now: number): string {
  const waiting = deploys.find(d => d.status === 'scheduled' || d.status === 'running');
  const past = deploys.filter(d => d !== waiting);
  if (deploys.length === 0) return '<p class="admin-muted">Nothing scheduled. Use Schedule on a published version to deploy it later.</p>';

  const waitingHtml = waiting ? `
    <div class="admin-info-box">
      <strong>${escapeHtml(waiting.versionName)}</strong>
      ${waiting.status === 'running' ? 'is deploying now' : `deploys ${escapeHtml(formatWhen(waiting.runAt))}, ${formatCountdown(Date.parse(waiting.runAt) - now)}`}
      <div class="admin-form-hint">Scheduled by ${escapeHtml(waiting.by)} while "${escapeHtml(waiting.liveVersionName)}" was live.</div>
      ${waiting.liveChanged ? '<div class="admin-warn-box">The live version has changed since then, so this will be refused. Cancel it and schedule it again if you still want it.</div>' : ''}
      ${waiting.status === 'scheduled' ? `<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-cancel="${escapeHtml(waiting.id)}">Cancel it</button>` : ''}
    </div>` : '<p class="admin-muted">Nothing scheduled.</p>';

  const rows = past.map(d => {
    const moved = d.relocated ? `${d.relocated} ${d.relocated === 1 ? 'party' : 'parties'} moved.` : '';
    const detail = [d.note, moved, d.cancelledBy && `Cancelled by ${d.cancelledBy}.`].filter(Boolean).join(' ');
    return `<tr><td>${escapeHtml(d.versionName)}</td><td>${escapeHtml(formatWhen(d.runAt))}</td><td>${STATUS_TEXT[d.status] ?? escapeHtml(d.status)}</td><td>${escapeHtml(d.by)}</td><td>${escapeHtml(detail)}</td></tr>`;
  }).join('');
  const history = past.length > 0 ? `
    <details class="version-schedule-history">
      <summary>Earlier scheduled deploys (${past.length})${past[0].status === 'done' && past[0].note ? ': the last one needs a look' : past[0].status === 'done' || past[0].status === 'cancelled' ? '' : `: the last one ${STATUS_TEXT[past[0].status].toLowerCase()}`}</summary>
      <div class="admin-table-wrap"><table class="admin-table">
        <thead><tr><th>Version</th><th>Set for</th><th>Result</th><th>By</th><th>Details</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </details>` : '';
  return waitingHtml + history;
}

/** The live schedule panel on the Versions page. */
export class SchedulePanel {
  private timer: ReturnType<typeof setInterval> | null = null;
  private deploys: ScheduledDeploy[] = [];

  mount(root: HTMLElement, ctx: AdminContext): void {
    this.stop();
    root.addEventListener('click', e => {
      const id = (e.target as Element).closest<HTMLButtonElement>('[data-cancel]')?.dataset.cancel;
      if (id) void this.cancel(root, ctx, id);
    });
    this.timer = setInterval(() => void this.refresh(root, ctx), REFRESH_MS);
    void this.refresh(root, ctx);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async refresh(root: HTMLElement, ctx: AdminContext): Promise<void> {
    const wasWaiting = this.deploys.some(d => d.status === 'scheduled' || d.status === 'running');
    try {
      this.deploys = await fetchSchedule();
    } catch {
      if (root.isConnected && !root.hasChildNodes()) root.textContent = 'Couldn\'t load the schedule.';
      return;
    }
    if (!root.isConnected) return;
    this.paint(root);
    const ran = wasWaiting && this.deploys[0]?.status === 'done';
    if (!ran) return;
    await ctx.refreshVersions();
    ctx.refreshStatusBar();
    if (root.isConnected) deferWhilePressed(root, () => ctx.rerenderTab());
  }

  private paint(root: HTMLElement): void {
    deferWhilePressed(root, () => {
      const open = root.querySelector('details')?.open;
      if (setHtml(root, scheduleHtml(this.deploys, Date.now())) && open) root.querySelector('details')?.setAttribute('open', '');
    });
  }

  private async cancel(root: HTMLElement, ctx: AdminContext, id: string): Promise<void> {
    if (!confirm('Cancel this scheduled deploy?')) return;
    try {
      await cancelDeploy(id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Couldn\'t cancel it.');
    }
    await this.refresh(root, ctx);
  }
}

/** Asks when to deploy a published version. */
export function openSchedule(ctx: AdminContext, versionId: string): void {
  const version = ctx.versions.find(v => v.id === versionId);
  const nextHour = Math.ceil((Date.now() + 5 * MINUTE) / HOUR) * HOUR;
  const modal = openModal({
    title: `Schedule "${escapeHtml(version?.name ?? '')}"`,
    width: '460px',
    bodyHtml: `
      <p>The server deploys this version by itself at the time you pick. It won't run if another version goes live first.</p>
      <label class="version-schedule-time">Date and time
        <input type="datetime-local" id="version-schedule-at" min="${toLocalInput(Date.now())}" value="${toLocalInput(nextHour)}">
      </label>
      <p class="admin-form-hint" id="version-schedule-when" aria-live="polite"></p>
      <div id="version-schedule-error" role="alert"></div>
      <div class="admin-modal-actions"><button type="button" class="admin-btn admin-btn-primary" id="version-schedule-go">Schedule</button></div>`,
  });
  const input = modal.body.querySelector<HTMLInputElement>('#version-schedule-at')!;
  const when = modal.body.querySelector<HTMLElement>('#version-schedule-when')!;
  const go = modal.body.querySelector<HTMLButtonElement>('#version-schedule-go')!;
  const error = modal.body.querySelector<HTMLElement>('#version-schedule-error')!;
  const showWhen = () => {
    const time = Date.parse(input.value);
    go.disabled = !(time > Date.now());
    when.textContent = Number.isNaN(time) ? 'Pick a date and time.'
      : go.disabled ? 'That time has passed.'
        : `${formatWhen(new Date(time).toISOString())}, ${formatCountdown(time - Date.now())}. This is your own time zone.`;
  };
  input.addEventListener('input', showWhen);
  showWhen();
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      await scheduleDeploy(versionId, new Date(input.value).toISOString());
      modal.close();
      ctx.rerenderTab();
    } catch (err) {
      go.disabled = false;
      error.innerHTML = `<div class="admin-warn-box">${escapeHtml(err instanceof Error ? err.message : 'That did not work.')}</div>`;
    }
  });
}
