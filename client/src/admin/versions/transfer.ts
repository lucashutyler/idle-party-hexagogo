import type { ArtworkList, FileImportResult, ImportedDraft, LinkedImport, LinkedServerStatus, LinkedVersion } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import { deferWhilePressed, setHtml } from '../../ui/render';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { openModal } from '../components/Modal';

const POLL_MS = 1500;
const MAX_FILE_BYTES = 16 * 1024 * 1024;

const pictures = (count: number) => (count === 1 ? '1 picture' : `${count} pictures`);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'That did not work.');

/** Saves a version as a file. */
export async function exportVersion(id: string): Promise<void> {
  const res = await fetch(`/api/admin/versions/${encodeURIComponent(id)}/bundle`, { credentials: 'include' });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})) as { error?: string }).error ?? 'Couldn\'t export this version.');
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'version.json.gz';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function sendFile(file: File): Promise<FileImportResult> {
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than the 16 MB limit.');
  const res = await fetch('/api/admin/versions/import', {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/gzip' }, body: file,
  });
  const data = await res.json().catch(() => ({})) as FileImportResult & { error?: string };
  if (!res.ok) throw new Error(data.error ?? (res.status === 413 ? 'The web server in front of the game refused a file this large. See docs/hosting.md, "Move content between servers".' : 'Couldn\'t import this file.'));
  return data;
}

function artworkHtml(summary: string, list: ArtworkList): string {
  if (list.count === 0) return '';
  const rows = list.shown.map(({ kind, id }) => `<li>${escapeHtml(kind)}: ${escapeHtml(id)}</li>`).join('');
  const rest = list.count > list.shown.length ? `<li>And ${list.count - list.shown.length} more.</li>` : '';
  return `<details class="version-transfer-artwork"><summary>${summary}</summary><ul>${rows}${rest}</ul></details>`;
}

function draftHtml(draft: ImportedDraft): string {
  return `
    <p><strong>${escapeHtml(draft.name)}</strong> is here as a draft. Nothing in the live game changed.</p>
    ${draft.blocked ? `<div class="admin-warn-box">${escapeHtml(draft.blocked)}</div>` : ''}
    ${draft.problems > 0 ? `<p>${draft.problems} ${draft.problems === 1 ? 'thing needs' : 'things need'} fixing before it can be published. Use Check to see ${draft.problems === 1 ? 'it' : 'them'}.</p>` : ''}
    ${draft.warnings.length > 0 ? `<ul>${draft.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : ''}`;
}

export function fileResultHtml({ draft, missing, different }: FileImportResult): string {
  return draftHtml(draft)
    + (missing.count + different.count > 0 ? '<p>A file holds no pictures. Upload these yourself:</p>' : '')
    + artworkHtml(`${pictures(missing.count)} missing here`, missing)
    + artworkHtml(`${pictures(different.count)} different here`, different);
}

export function linkedImportHtml(job: LinkedImport, serverName: string): string {
  const { total, copied, failed, held } = job.artwork;
  if (job.status === 'running') {
    const progress = job.draft || total > 0 ? `Copying artwork: ${copied} of ${total}.` : `Getting the version from ${escapeHtml(serverName)}.`;
    return `<div class="admin-info-box" role="status">${progress}</div>`;
  }
  return `
    <div class="admin-info-box">
      ${job.error ? `<div class="admin-warn-box" role="alert">${escapeHtml(job.error)}</div>` : ''}
      ${job.draft ? draftHtml(job.draft) : ''}
      ${copied > 0 ? `<p>${pictures(copied)} copied.</p>` : ''}
      ${artworkHtml(`${pictures(failed.count)} not copied`, failed)}
      ${failed.count > 0 ? '<button type="button" class="admin-btn admin-btn-sm" data-artwork="failed">Try again</button>' : ''}
      ${artworkHtml(`${pictures(held.count)} waiting for you`, held)}
      ${held.count > 0 ? `
        <p>These replace a picture here, or belong to something already in the live game. They show on the live game straight away, before you deploy.</p>
        <button type="button" class="admin-btn admin-btn-sm" data-artwork="held">Copy ${held.count === 1 ? 'it' : `these ${held.count}`} now</button>` : ''}
    </div>`;
}

/** The import and linked server part of the Versions page. */
export class TransferPanel {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private server: LinkedServerStatus | null = null;
  private job: LinkedImport | null = null;

  mount(root: HTMLElement, controls: HTMLElement, ctx: AdminContext): void {
    this.stop();
    const input = controls.querySelector<HTMLInputElement>('#version-import-input')!;
    controls.querySelector('#version-import')!.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.importFile(ctx, file);
    });
    controls.querySelector('#version-bring')!.addEventListener('click', () => this.pick(root, ctx));
    root.addEventListener('click', e => {
      const which = (e.target as Element).closest<HTMLButtonElement>('[data-artwork]')?.dataset.artwork;
      if (which) void this.copyArtwork(root, ctx, which === 'held');
    });
    this.paint(root, controls);
    void this.load(root, controls, ctx);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async load(root: HTMLElement, controls: HTMLElement, ctx: AdminContext): Promise<void> {
    const refreshed = this.refresh(root, ctx);
    try {
      this.server = await fetchAdmin<LinkedServerStatus>('/api/admin/linked-server');
    } catch {
      return;
    }
    await refreshed;
    if (root.isConnected) this.paint(root, controls);
  }

  private paint(root: HTMLElement, controls?: HTMLElement): void {
    const { server, job } = this;
    const bring = controls?.querySelector<HTMLButtonElement>('#version-bring');
    if (bring) {
      bring.hidden = !server?.configured;
      bring.textContent = `Bring from ${server?.name ?? ''}`;
    }
    const problem = server?.problem ? `<div class="admin-warn-box">${server.configured ? `${escapeHtml(server.name)}: ` : ''}${escapeHtml(server.problem)}</div>` : '';
    deferWhilePressed(root, () => {
      const open = [...root.querySelectorAll('details')].map(details => details.open);
      if (setHtml(root, problem + (job ? linkedImportHtml(job, server?.name ?? 'the linked server') : ''))) {
        root.querySelectorAll('details').forEach((details, i) => { details.open = open[i] ?? false; });
      }
    });
  }

  /** Follows a running import, and shows the new draft in the list once it is there. */
  private async refresh(root: HTMLElement, ctx: AdminContext): Promise<void> {
    this.stop();
    const before = this.job;
    try {
      this.job = (await fetchAdmin<{ import: LinkedImport | null }>('/api/admin/linked-server/import')).import;
    } catch {
      if (before?.status === 'running' && root.isConnected) this.timer = setTimeout(() => void this.refresh(root, ctx), POLL_MS);
      return;
    }
    if (!root.isConnected) return;
    this.paint(root);
    if (this.job?.status === 'running') {
      this.stop();
      this.timer = setTimeout(() => void this.refresh(root, ctx), POLL_MS);
    }
    const draftId = this.job?.draft?.id;
    if (draftId && !ctx.versions.some(version => version.id === draftId) && before?.status === 'running') await showVersions(ctx, root);
  }

  private async importFile(ctx: AdminContext, file: File): Promise<void> {
    const modal = openModal({ title: 'Import a version', width: '520px', bodyHtml: '<p role="status">Reading the file…</p>' });
    try {
      modal.body.innerHTML = fileResultHtml(await sendFile(file));
      await showVersions(ctx);
    } catch (err) {
      modal.body.innerHTML = `<div class="admin-warn-box" role="alert">${escapeHtml(messageOf(err))}</div>`;
    }
  }

  private pick(root: HTMLElement, ctx: AdminContext): void {
    const name = this.server?.name ?? '';
    const modal = openModal({
      title: `Bring a version from ${escapeHtml(name)}`,
      width: '520px',
      bodyHtml: '<p role="status">Loading the list…</p>',
    });
    const fail = (err: unknown) => { modal.body.innerHTML = `<div class="admin-warn-box" role="alert">${escapeHtml(messageOf(err))}</div>`; };
    fetchVersions().then(versions => {
      if (versions.length === 0) {
        modal.body.innerHTML = `<p>${escapeHtml(name)} has no published versions yet.</p>`;
        return;
      }
      const options = versions.map(version => {
        const date = version.publishedAt ? `, ${new Date(version.publishedAt).toLocaleDateString()}` : '';
        return `<option value="${escapeHtml(version.id)}">${escapeHtml(version.name)}${version.isActive ? ' (live there)' : ''}${date}</option>`;
      }).join('');
      modal.body.innerHTML = `
        <p>It arrives as a draft, so the live game doesn't change until you publish and deploy it. New artwork comes along.</p>
        <label class="version-transfer-pick">Version <select id="version-bring-select">${options}</select></label>
        <div class="admin-modal-actions"><button type="button" class="admin-btn admin-btn-primary" id="version-bring-go">Bring it here</button></div>`;
      const go = modal.body.querySelector<HTMLButtonElement>('#version-bring-go')!;
      go.addEventListener('click', async () => {
        go.disabled = true;
        try {
          const versionId = modal.body.querySelector<HTMLSelectElement>('#version-bring-select')!.value;
          this.job = (await postAdmin<{ import: LinkedImport }>('/api/admin/linked-server/import', { versionId })).import;
          modal.close();
          this.paint(root);
          await this.refresh(root, ctx);
        } catch (err) {
          fail(err);
        }
      });
    }, fail);
  }

  private async copyArtwork(root: HTMLElement, ctx: AdminContext, held: boolean): Promise<void> {
    if (held && !confirm('Copy these pictures now? Players see them straight away.')) return;
    try {
      this.job = (await postAdmin<{ import: LinkedImport }>('/api/admin/linked-server/artwork', { held })).import;
      this.paint(root);
    } catch (err) {
      alert(messageOf(err));
    }
    await this.refresh(root, ctx);
  }
}

/** The other server's own reason matters here, and `fetchAdmin` drops it. */
async function fetchVersions(): Promise<LinkedVersion[]> {
  const res = await fetch('/api/admin/linked-server/versions', { credentials: 'include' });
  const data = await res.json() as { versions?: LinkedVersion[]; error?: string };
  if (!res.ok || !data.versions) throw new Error(data.error ?? 'Couldn\'t load the list.');
  return data.versions;
}

async function showVersions(ctx: AdminContext, root?: HTMLElement): Promise<void> {
  await ctx.refreshVersions();
  ctx.refreshStatusBar();
  if (!root) ctx.rerenderTab();
  else if (root.isConnected) deferWhilePressed(root, () => ctx.rerenderTab());
}
