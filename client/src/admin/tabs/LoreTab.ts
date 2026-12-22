import { loreProblems, loreTriggers } from '@idle-party-rpg/shared';
import type { LoreDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { ContentData } from '../types';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, putAdmin } from '../api';
import { openModal } from '../components/Modal';
import { LoreEditor } from '../lore/LoreEditor';
import { loreTriggerText, missingLoreLinks } from '../lore/loreLinks';

type LoreReply = { lore: Record<string, LoreDefinition> };

/** Series by name with their pages in order, then the pages that belong to none. */
function byPlace(a: LoreDefinition, b: LoreDefinition): number {
  return Number(!a.series) - Number(!b.series)
    || String(a.series ?? '').localeCompare(String(b.series ?? ''))
    || (a.order ?? Infinity) - (b.order ?? Infinity)
    || String(a.title).localeCompare(String(b.title));
}

/** Whether the form can show it at all; a damaged file may hold anything. */
function canBeShown({ title, text, triggers }: LoreDefinition): boolean {
  return typeof title === 'string' && typeof text === 'string' && Array.isArray(triggers) && triggers.every(trigger => typeof trigger === 'object' && trigger !== null);
}

export class LoreTab implements Tab {
  private closeEditor: (() => void) | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const pages = Object.values(content.lore ?? {}).sort(byPlace);
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Lore <span class="admin-count-badge">${pages.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="lore-add">+ Add Page</button>'}
        </div>
        <p class="admin-form-hint">Short texts players find by playing and read in their Codex. Nobody is told how many there are.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Title</th><th>Series</th><th>Page</th><th>Found when</th><th>Problems</th><th>Actions</th></tr></thead>
            <tbody>${pages.map(page => rowHtml(page, content, readOnly)).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#lore-add')?.addEventListener('click', () => this.open(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.lore-open').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.lore-delete').forEach(btn => btn.addEventListener('click', () => void this.delete(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const page = ctx.getDisplayContent()?.lore?.[id];
    if (page) this.open(page, ctx);
  }

  cleanup(): void {
    this.closeEditor?.();
  }

  private open(page: LoreDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    this.closeEditor?.();
    const readOnly = ctx.isReadOnly();
    if (page && !canBeShown(page)) {
      alert(`This page is damaged: ${loreProblems(page).join(' ')}`);
      return;
    }
    let editor: LoreEditor | null = null;
    const modal = openModal({
      title: page ? `${readOnly ? 'View' : 'Edit'}: ${escapeHtml(String(page.title))}` : 'Add Lore Page',
      width: '1100px',
      bodyHtml: `
        <div id="lore-form"></div>
        <div class="admin-modal-actions${readOnly ? ' admin-modal-actions-readonly' : ''}">
          ${readOnly
            ? '<span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>'
            : `<span class="cs-status" id="lore-status" role="alert"></span><button class="admin-btn" id="lore-save" type="button">${page ? 'Save' : 'Add'}</button>`}
          <button class="admin-btn admin-btn-secondary" id="lore-cancel" type="button">${readOnly ? 'Close' : 'Cancel'}</button>
        </div>`,
      canClose: () => !editor?.isChanged() || confirm('Close without saving this page?'),
      onClose: () => { this.closeEditor = null; },
    });
    this.closeEditor = modal.close;
    const opened = editor = new LoreEditor(modal.body.querySelector<HTMLElement>('#lore-form')!, {
      page: page ?? { id: crypto.randomUUID(), title: '', text: '', triggers: [{ kind: 'room', roomId: '' }] },
      content, readOnly, saved: page !== null,
    });
    modal.body.querySelector('#lore-cancel')!.addEventListener('click', modal.requestClose);
    modal.body.querySelector('#lore-save')?.addEventListener('click', event =>
      void this.save(opened, ctx, event.currentTarget as HTMLButtonElement, modal.body.querySelector<HTMLElement>('#lore-status')!, modal.close));
  }

  private async save(editor: LoreEditor, ctx: AdminContext, button: HTMLButtonElement, status: HTMLElement, close: () => void): Promise<void> {
    const problems = editor.problems().length;
    status.textContent = problems > 0 ? `Not saved: fix the ${problems === 1 ? 'problem' : `${problems} problems`} marked above.` : '';
    if (problems > 0) return;
    const page = editor.read();
    button.disabled = true;
    try {
      const data = await putAdmin<LoreReply>(`/api/admin/lore/${encodeURIComponent(page.id)}${ctx.versionQueryParam()}`, page);
      ctx.patchVersionContent({ lore: data.lore });
      close();
      ctx.rerenderTab();
    } catch (err) {
      button.disabled = false;
      status.textContent = `Not saved: ${err instanceof Error ? err.message : 'network error.'}`;
    }
  }

  private async delete(id: string, ctx: AdminContext): Promise<void> {
    const page = ctx.getDisplayContent()?.lore?.[id];
    if (!page || !confirm(`Delete lore page "${page.title}"?`)) return;
    try {
      const data = await deleteAdmin<LoreReply>(`/api/admin/lore/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ lore: data.lore });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

function rowHtml(page: LoreDefinition, content: ContentData, readOnly: boolean): string {
  const shape = loreProblems(page);
  const problems = shape.length > 0 ? shape.length : missingLoreLinks(content, page).length;
  const id = escapeHtml(page.id);
  return `<tr>
    <td>${escapeHtml(String(page.title))}</td>
    <td>${page.series ? escapeHtml(String(page.series)) : '<span class="admin-muted">None</span>'}</td>
    <td>${escapeHtml(String(page.order ?? ''))}</td>
    <td>${loreTriggers(page).map(trigger => `<div>${escapeHtml(loreTriggerText(content, trigger))}</div>`).join('') || '<span class="admin-muted">Never</span>'}</td>
    <td>${problems > 0 ? `<span class="cs-problem">${problems}</span>` : '<span class="admin-muted">None</span>'}</td>
    <td class="admin-actions-cell">
      <button class="admin-btn admin-btn-sm lore-open" data-id="${id}">${readOnly ? 'View' : 'Edit'}</button>
      ${readOnly ? '' : `<button class="admin-btn admin-btn-sm admin-btn-danger lore-delete" data-id="${id}">Del</button>`}
    </td>
  </tr>`;
}
