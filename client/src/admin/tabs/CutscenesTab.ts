import { cutsceneProblems } from '@idle-party-rpg/shared';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { ContentData } from '../types';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, putAdmin } from '../api';
import { openModal } from '../components/Modal';
import { CutsceneEditor } from '../cutscenes/CutsceneEditor';
import { missingLinks, triggerText } from '../cutscenes/sceneLinks';

type CutscenesReply = { cutscenes: Record<string, CutsceneDefinition> };

export class CutscenesTab implements Tab {
  private closeEditor: (() => void) | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const scenes = Object.values(content.cutscenes ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Cutscenes <span class="admin-count-badge">${scenes.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="cs-add">+ Add Cutscene</button>'}
        </div>
        <p class="admin-form-hint">Short scenes that play at a moment in a player's game. Players can always skip one, and watch it again in their Codex.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Plays when</th><th>Steps</th><th>Problems</th><th>Actions</th></tr></thead>
            <tbody>${scenes.map(scene => rowHtml(scene, content, readOnly)).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#cs-add')?.addEventListener('click', () => this.open(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.cs-open').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.cs-delete').forEach(btn => btn.addEventListener('click', () => void this.delete(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const scene = ctx.getDisplayContent()?.cutscenes?.[id];
    if (scene) this.open(scene, ctx);
  }

  cleanup(): void {
    this.closeEditor?.();
  }

  private open(scene: CutsceneDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    this.closeEditor?.();
    const readOnly = ctx.isReadOnly();
    // The form can only show a scene whose lists are lists.
    if (scene && ![scene.triggers, scene.cast, scene.steps].every(Array.isArray)) {
      alert(`This cutscene is damaged: ${cutsceneProblems(scene).join(' ')}`);
      return;
    }
    let editor: CutsceneEditor | null = null;
    const modal = openModal({
      title: scene ? `${readOnly ? 'View' : 'Edit'}: ${escapeHtml(scene.name)}` : 'Add Cutscene',
      width: '1500px',
      bodyHtml: `
        <div id="cs-form"></div>
        <div class="admin-modal-actions${readOnly ? ' admin-modal-actions-readonly' : ''}">
          ${readOnly ? '<span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>' : '<span class="cs-status" id="cs-status" role="alert"></span>'}
          ${readOnly ? '' : `<button class="admin-btn" id="cs-save" type="button">${scene ? 'Save' : 'Add'}</button>`}
          <button class="admin-btn admin-btn-secondary" id="cs-cancel" type="button">${readOnly ? 'Close' : 'Cancel'}</button>
        </div>`,
      canClose: () => !editor?.isChanged() || confirm('Close without saving this cutscene?'),
      onClose: () => {
        editor?.destroy();
        this.closeEditor = null;
      },
    });
    modal.overlay.classList.add('cs-modal');
    this.closeEditor = modal.close;
    const opened = editor = new CutsceneEditor(modal.body.querySelector<HTMLElement>('#cs-form')!, {
      scene: scene ?? { id: crypto.randomUUID(), name: '', triggers: [], cast: [], steps: [] },
      content, readOnly,
    });
    modal.body.querySelector('#cs-cancel')!.addEventListener('click', modal.requestClose);
    modal.body.querySelector('#cs-save')?.addEventListener('click', event =>
      void this.save(opened, ctx, event.currentTarget as HTMLButtonElement, modal.body.querySelector<HTMLElement>('#cs-status')!, modal.close));
  }

  private async save(editor: CutsceneEditor, ctx: AdminContext, button: HTMLButtonElement, status: HTMLElement, close: () => void): Promise<void> {
    const problems = editor.problems().length;
    status.textContent = problems > 0 ? `Not saved: fix the ${problems === 1 ? 'problem' : `${problems} problems`} marked above.` : '';
    if (problems > 0) return;
    const scene = editor.read();
    button.disabled = true;
    try {
      const data = await putAdmin<CutscenesReply>(`/api/admin/cutscenes/${encodeURIComponent(scene.id)}${ctx.versionQueryParam()}`, scene);
      ctx.patchVersionContent({ cutscenes: data.cutscenes });
      close();
      ctx.rerenderTab();
    } catch (err) {
      button.disabled = false;
      status.textContent = `Not saved: ${err instanceof Error ? err.message : 'network error.'}`;
    }
  }

  private async delete(id: string, ctx: AdminContext): Promise<void> {
    const scene = ctx.getDisplayContent()?.cutscenes?.[id];
    if (!scene || !confirm(`Delete cutscene "${scene.name}"?`)) return;
    try {
      const data = await deleteAdmin<CutscenesReply>(`/api/admin/cutscenes/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ cutscenes: data.cutscenes });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

function rowHtml(scene: CutsceneDefinition, content: ContentData, readOnly: boolean): string {
  const shape = cutsceneProblems(scene);
  const problems = shape.length > 0 ? shape.length : missingLinks(content, scene).length;
  const when = Array.isArray(scene.triggers) ? scene.triggers.map(trigger => triggerText(content, trigger)) : [];
  const id = escapeHtml(scene.id);
  return `<tr>
    <td>${escapeHtml(String(scene.name))}</td>
    <td>${when.map(text => `<div>${escapeHtml(text)}</div>`).join('') || '<span class="admin-muted">Never</span>'}${scene.repeat ? '<div class="admin-muted">Can play again</div>' : ''}</td>
    <td>${Array.isArray(scene.steps) ? scene.steps.length : 0}</td>
    <td>${problems > 0 ? `<span class="cs-problem">${problems}</span>` : '<span class="admin-muted">None</span>'}</td>
    <td class="admin-actions-cell">
      <button class="admin-btn admin-btn-sm cs-open" data-id="${id}">${readOnly ? 'View' : 'Edit'}</button>
      ${readOnly ? '' : `<button class="admin-btn admin-btn-sm admin-btn-danger cs-delete" data-id="${id}">Del</button>`}
    </td>
  </tr>`;
}
