import { DEFAULT_THEME_COLORS, MAX_THEME_CREDIT, MAX_THEME_DECLINE_REASON, themeProblems } from '@idle-party-rpg/shared';
import type { ThemeDefinition, ThemeSubmission } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, fetchAdmin, postAdmin, putAdmin } from '../api';
import { openModal } from '../components/Modal';
import { deferWhilePressed } from '../../ui/render';
import { mountThemeForm } from '../../ui/themeForm';
import { themePreviewHtml } from '../../ui/themePreview';

type ThemesReply = { themes: Record<string, ThemeDefinition> };

const API = '/api/admin/theme-submissions';
const STALE_AFTER_MS = 5_000;
const STATUS_LABEL: Record<ThemeSubmission['status'], string> = { waiting: 'Waiting', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn' };

const complain = (err: unknown): void => alert(err instanceof Error ? err.message : 'Network error');

function shapeText({ corners = 'round', buttons = 'raised', chatSide = 'right' }: ThemeSubmission['theme']): string {
  return `Corners: ${corners}. Buttons: ${buttons}. Chat: ${chatSide}.`;
}

/** See docs/architecture/admin-dashboard.md → Themes. */
export class ThemesTab implements Tab {
  private submissions: ThemeSubmission[] = [];
  private loadedAt = 0;
  private loading = false;
  private lastLoad = 0;
  private error = '';
  private container: HTMLElement | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    this.container = container;
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const themes = Object.values(content.themes ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const readOnly = ctx.isReadOnly();
    const waiting = this.submissions.filter(s => s.status === 'waiting');
    const answered = this.submissions.filter(s => s.status !== 'waiting');
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Themes <span class="admin-count-badge">${themes.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="theme-add">+ Add Theme</button>'}
        </div>
        <p class="admin-form-hint">Looks for the interface that every player can choose in Player Options. ${readOnly ? 'Choose a draft to change them.' : ''}</p>
        <div class="theme-admin-grid">${themes.map(theme => this.themeHtml(theme, readOnly)).join('') || '<p class="admin-muted">No themes in this version.</p>'}</div>
        <h3>Sent in by players <span class="admin-count-badge">${waiting.length} waiting</span></h3>
        <p class="admin-form-hint">You choose who may send themes in, on their account in the Accounts tab. Accepting one adds it to a draft. Answered ones are deleted after 90 days.</p>
        ${this.error ? `<p class="admin-error">${escapeHtml(this.error)}</p>` : ''}
        <div class="theme-admin-grid">${waiting.map(s => this.submissionHtml(s)).join('') || `<p class="admin-muted">${this.loadedAt ? 'Nothing to look at.' : 'Loading...'}</p>`}</div>
        ${answered.length === 0 ? '' : `<h4>Answered</h4>
          <div class="admin-table-wrap"><table class="admin-table">
            <thead><tr><th>Theme</th><th>From</th><th>Answer</th><th>By</th><th>When</th><th>Reason</th><th></th></tr></thead>
            <tbody>${answered.map(s => `<tr>
              <td>${escapeHtml(s.theme.name)}</td>
              <td>${escapeHtml(s.author)}</td>
              <td>${STATUS_LABEL[s.status]}</td>
              <td>${escapeHtml(s.decision?.by ?? '')}</td>
              <td>${s.decision ? new Date(s.decision.at).toLocaleString() : ''}</td>
              <td>${escapeHtml(s.decision?.reason ?? '')}</td>
              <td>${s.status === 'accepted' ? `<button class="admin-btn admin-btn-sm" data-act="accept" data-id="${escapeHtml(s.id)}">Add to a draft...</button> ` : ''}<button class="admin-btn admin-btn-sm admin-btn-danger" data-act="remove" data-id="${escapeHtml(s.id)}">Delete</button></td>
            </tr>`).join('')}</tbody>
          </table></div>`}
      </div>`;
    container.querySelector('#theme-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('[data-act]').forEach(btn => btn.addEventListener('click', () => this.act(btn.dataset.act!, btn.dataset.id!, ctx)));
    if (!this.loading && Date.now() - this.loadedAt > STALE_AFTER_MS) void this.loadSubmissions(ctx);
  }

  cleanup(): void {
    this.container = null;
  }

  openEntry(id: string, ctx: AdminContext): void {
    const theme = ctx.getDisplayContent()?.themes?.[id];
    if (theme && !ctx.isReadOnly()) this.openForm(theme, ctx);
  }

  private themeHtml(theme: ThemeDefinition, readOnly: boolean): string {
    const problems = themeProblems(theme);
    const id = escapeHtml(theme.id);
    return `
      <article class="theme-admin-card">
        ${problems.length === 0 ? themePreviewHtml(theme) : `<p class="admin-error">${escapeHtml(problems.join(' '))}</p>`}
        <strong>${escapeHtml(String(theme.name))}</strong>
        <span class="admin-muted">${id}${theme.credit ? ` · by ${escapeHtml(String(theme.credit))}` : ''}</span>
        ${theme.description ? `<span>${escapeHtml(String(theme.description))}</span>` : ''}
        <span class="admin-muted">${escapeHtml(shapeText(theme))}</span>
        ${readOnly ? '' : `<div class="theme-admin-actions">
          <button class="admin-btn admin-btn-sm" data-act="edit" data-id="${id}">Edit</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger" data-act="delete" data-id="${id}">Del</button>
        </div>`}
      </article>`;
  }

  private submissionHtml({ id, theme, author, showName, createdAt }: ThemeSubmission): string {
    const key = escapeHtml(id);
    return `
      <article class="theme-admin-card">
        ${themePreviewHtml(theme)}
        <strong>${escapeHtml(theme.name)}</strong>
        <span>From ${escapeHtml(author)}, ${showName ? 'who wants to be named' : 'who doesn\'t want to be named'}</span>
        ${theme.description ? `<span>${escapeHtml(theme.description)}</span>` : ''}
        <span class="admin-muted">${escapeHtml(shapeText(theme))} Sent ${new Date(createdAt).toLocaleString()}.</span>
        <div class="theme-admin-actions">
          <button class="admin-btn admin-btn-sm" data-act="accept" data-id="${key}">Accept...</button>
          <button class="admin-btn admin-btn-sm" data-act="decline" data-id="${key}">Decline...</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger" data-act="remove" data-id="${key}">Delete</button>
        </div>
      </article>`;
  }

  private act(action: string, id: string, ctx: AdminContext): void {
    if (action === 'edit') return this.openEntry(id, ctx);
    if (action === 'delete') return void this.deleteTheme(id, ctx);
    const submission = this.submissions.find(s => s.id === id);
    if (!submission) return;
    if (action === 'accept') this.openAccept(submission, ctx);
    if (action === 'decline') this.openDecline(submission, ctx);
    if (action === 'remove') void this.remove(submission, ctx);
  }

  private async loadSubmissions(ctx: AdminContext): Promise<void> {
    const load = ++this.lastLoad;
    this.loading = true;
    let error = '';
    let submissions = this.submissions;
    try {
      ({ submissions } = await fetchAdmin<{ submissions: ThemeSubmission[] }>(API));
    } catch (err) {
      error = err instanceof Error ? err.message : 'Network error';
    }
    if (load !== this.lastLoad) return;
    Object.assign(this, { submissions, error, loading: false, loadedAt: Date.now() });
    const { container } = this;
    if (container) deferWhilePressed(container, () => { if (this.container === container) this.render(container, ctx); });
  }

  private openForm(theme: ThemeDefinition | null, ctx: AdminContext): void {
    const modal = openModal({
      title: theme ? `Edit: ${escapeHtml(theme.name)}` : 'Add Theme',
      width: '520px',
      bodyHtml: `
        <div id="tf-form"></div>
        <label class="theme-field"><span>Made by (optional, shown to players)</span>
          <input type="text" id="tf-credit" maxlength="${MAX_THEME_CREDIT}" value="${escapeHtml(theme?.credit ?? '')}">
        </label>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="tf-save" type="button">${theme ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="tf-cancel" type="button">Cancel</button>
        </div>`,
    });
    const find = <T extends HTMLElement>(selector: string): T => modal.body.querySelector<T>(selector)!;
    const save = find<HTMLButtonElement>('#tf-save');
    const form = mountThemeForm(find('#tf-form'), theme ?? { name: '', colors: DEFAULT_THEME_COLORS }, {
      description: true,
      onChange: (problems) => { save.disabled = problems.length > 0; },
    });
    const id = theme?.id ?? crypto.randomUUID();
    find('#tf-cancel').addEventListener('click', modal.close);
    save.addEventListener('click', () => {
      const credit = find<HTMLInputElement>('#tf-credit').value.trim();
      void this.save({ id, ...form.design(), ...(credit && { credit }) }, ctx, modal.close);
    });
  }

  private async save(theme: ThemeDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = themeProblems(theme);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const { themes } = await putAdmin<ThemesReply>(`/api/admin/themes/${encodeURIComponent(theme.id)}${ctx.versionQueryParam()}`, theme);
      ctx.patchVersionContent({ themes });
      close();
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }

  private async deleteTheme(id: string, ctx: AdminContext): Promise<void> {
    const theme = ctx.getDisplayContent()?.themes?.[id];
    if (!theme || !confirm(`Delete theme "${theme.name}"? Players who use it get the standard look once this version is live.`)) return;
    try {
      const { themes } = await deleteAdmin<ThemesReply>(`/api/admin/themes/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ themes });
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }

  private openAccept(submission: ThemeSubmission, ctx: AdminContext): void {
    const drafts = ctx.versions.filter(v => v.status === 'draft');
    if (drafts.length === 0) { alert('Make a draft first: an accepted theme is added to one.'); return; }
    const again = submission.status === 'accepted';
    const modal = openModal({
      title: `${again ? 'Add to a draft' : 'Accept'}: ${escapeHtml(submission.theme.name)}`,
      width: '420px',
      bodyHtml: `
        ${again ? `${themePreviewHtml(submission.theme)}<p class="admin-form-hint">${escapeHtml(shapeText(submission.theme))}</p>` : ''}
        <label class="theme-field"><span>Add it to draft</span>
          <select id="ta-draft">${drafts.map(v => `<option value="${escapeHtml(v.id)}"${v.id === ctx.selectedVersionId ? ' selected' : ''}>${escapeHtml(v.name)}</option>`).join('')}</select>
        </label>
        <p class="admin-form-hint">Players see it after you publish and deploy that draft. ${again ? 'Use this when the draft it was in is gone. Its author isn\'t told again.' : `${escapeHtml(submission.author)} is told now that it was accepted.`}</p>
        <div class="admin-modal-actions"><button class="admin-btn" id="ta-ok" type="button">${again ? 'Add' : 'Accept'}</button></div>`,
    });
    const button = modal.body.querySelector<HTMLButtonElement>('#ta-ok')!;
    button.addEventListener('click', async () => {
      const versionId = modal.body.querySelector('select')!.value;
      button.disabled = true;
      try {
        await postAdmin(`${API}/${encodeURIComponent(submission.id)}/accept`, { versionId });
        modal.close();
        await Promise.all([this.loadSubmissions(ctx), versionId === ctx.selectedVersionId && ctx.selectVersion(versionId)]);
      } catch (err) {
        button.disabled = false;
        complain(err);
      }
    });
  }

  private openDecline(submission: ThemeSubmission, ctx: AdminContext): void {
    const modal = openModal({
      title: `Decline: ${escapeHtml(submission.theme.name)}`,
      width: '420px',
      bodyHtml: `
        <label class="theme-field"><span>Reason, which ${escapeHtml(submission.author)} will read</span>
          <textarea id="td-reason" rows="3" maxlength="${MAX_THEME_DECLINE_REASON}"></textarea>
        </label>
        <div class="admin-modal-actions"><button class="admin-btn" id="td-ok" type="button">Decline</button></div>`,
    });
    const button = modal.body.querySelector<HTMLButtonElement>('#td-ok')!;
    button.addEventListener('click', async () => {
      const reason = modal.body.querySelector('textarea')!.value.trim();
      if (!reason) { alert('Write a reason: the player will see it.'); return; }
      button.disabled = true;
      try {
        await postAdmin(`${API}/${encodeURIComponent(submission.id)}/decline`, { reason });
        modal.close();
        await this.loadSubmissions(ctx);
      } catch (err) {
        button.disabled = false;
        complain(err);
      }
    });
  }

  private async remove(submission: ThemeSubmission, ctx: AdminContext): Promise<void> {
    if (!confirm(`Delete "${submission.theme.name}" from ${submission.author}? They aren't told, and it can't be undone.`)) return;
    try {
      await deleteAdmin(`${API}/${encodeURIComponent(submission.id)}`);
    } catch (err) {
      complain(err);
    }
    await this.loadSubmissions(ctx);
  }
}
