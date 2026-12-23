import { COSMETIC_KINDS, COSMETIC_KIND_INFO, MAX_COSMETIC_DESCRIPTION, MAX_COSMETIC_NAME, cosmeticProblems, isSoldCosmetic } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, CosmeticKind } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, putAdmin } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { openModal } from '../components/Modal';
import { cosmeticSwatchHtml, lookTitleHtml } from '../../ui/look';

type CosmeticsReply = { cosmetics: Record<string, CosmeticDefinition> };

const complain = (err: unknown): void => alert(err instanceof Error ? err.message : 'Network error');
const kindInfo = (kind: unknown) => COSMETIC_KIND_INFO[kind as CosmeticKind] as (typeof COSMETIC_KIND_INFO)[CosmeticKind] | undefined;

/** See docs/architecture/admin-dashboard.md → Cosmetics. */
export class CosmeticsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const cosmetics = Object.values(content.cosmetics ?? {})
      .sort((a, b) => COSMETIC_KINDS.indexOf(a.kind) - COSMETIC_KINDS.indexOf(b.kind) || String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    const shopsSelling = (id: string): string => Object.values(content.shops ?? {})
      .filter(shop => shop.cosmetics?.some(line => line.cosmeticId === id)).map(shop => shop.name).join(', ');
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Cosmetics <span class="admin-count-badge">${cosmetics.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="cosmetic-add">+ Add Cosmetic</button>'}
        </div>
        <p class="admin-form-hint">Things players wear for their looks only. Shops sell dyes and companions; titles and badges are earned.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Look</th><th>Name</th><th>Kind</th><th>Sold at</th><th>Actions</th></tr></thead>
            <tbody>${cosmetics.map(cosmetic => {
              const id = escapeHtml(cosmetic.id);
              const problems = cosmeticProblems(cosmetic);
              return `<tr>
                <td>${problems.length === 0 ? cosmeticSwatchHtml(cosmetic) : ''}</td>
                <td>${escapeHtml(String(cosmetic.name))}${problems.length > 0 ? `<div class="admin-error">${escapeHtml(problems.join(' '))}</div>` : ''}</td>
                <td>${escapeHtml(kindInfo(cosmetic.kind)?.label ?? String(cosmetic.kind))}</td>
                <td>${escapeHtml(shopsSelling(cosmetic.id))}</td>
                <td class="admin-actions-cell">
                  <button class="admin-btn admin-btn-sm cosmetic-open" data-id="${id}">${readOnly ? 'View' : 'Edit'}</button>
                  ${readOnly ? '' : `<button class="admin-btn admin-btn-sm admin-btn-danger cosmetic-delete" data-id="${id}">Del</button>`}
                </td>
              </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#cosmetic-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.cosmetic-open').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.cosmetic-delete').forEach(btn => btn.addEventListener('click', () => void this.delete(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const cosmetic = ctx.getDisplayContent()?.cosmetics?.[id];
    if (cosmetic) this.openForm(cosmetic, ctx);
  }

  private openForm(cosmetic: CosmeticDefinition | null, ctx: AdminContext): void {
    const readOnly = ctx.isReadOnly();
    const id = cosmetic?.id ?? crypto.randomUUID();
    const [first = '#446688', second] = cosmetic?.colors ?? [];
    const form = `
      <div class="admin-form-grid">
        <label>Name<input type="text" id="cof-name" maxlength="${MAX_COSMETIC_NAME}" value="${escapeHtml(String(cosmetic?.name ?? ''))}"></label>
        <label>Kind<select id="cof-kind">${COSMETIC_KINDS.map(kind => `<option value="${kind}">${COSMETIC_KIND_INFO[kind].label}</option>`).join('')}</select></label>
        <label data-for="colors">Colour<input type="color" id="cof-color-a" value="${escapeHtml(first)}"></label>
        <label data-for="colors" class="admin-checkbox"><input type="checkbox" id="cof-two"${second ? ' checked' : ''}> Fade to a second colour</label>
        <label data-for="colors" id="cof-second">Second colour<input type="color" id="cof-color-b" value="${escapeHtml(second ?? first)}"></label>
        <label data-for="emoji">Emoji<input type="text" id="cof-emoji" value="${escapeHtml(cosmetic?.emoji ?? '')}"><span class="admin-form-hint">Shown until there is artwork, and where artwork can't load.</span></label>
      </div>
      <label>Description (optional)<textarea id="cof-description" rows="2" maxlength="${MAX_COSMETIC_DESCRIPTION}">${escapeHtml(cosmetic?.description ?? '')}</textarea></label>
      <div class="cosmetic-form-preview">Preview<span id="cof-preview"></span></div>
      <p class="admin-form-hint" id="cof-about"></p>
      <fieldset class="admin-form-fieldset" data-for="emoji"><legend>Artwork (optional)</legend>
        ${cosmetic ? renderArtworkSection({ kind: 'cosmetic', id }) : '<div class="admin-form-hint">Add it first, then open it again to upload artwork.</div>'}
      </fieldset>`;
    const modal = openModal({
      title: cosmetic ? `${readOnly ? 'View' : 'Edit'}: ${escapeHtml(String(cosmetic.name))}` : 'Add Cosmetic',
      width: '560px',
      bodyHtml: `
        ${readOnly ? `<fieldset class="admin-form-readonly-wrap" disabled>${form}</fieldset>` : form}
        <div class="admin-modal-actions${readOnly ? ' admin-modal-actions-readonly' : ''}">
          ${readOnly
            ? '<span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>'
            : `<button class="admin-btn" id="cof-save" type="button">${cosmetic ? 'Save' : 'Add'}</button>`}
          <button class="admin-btn admin-btn-secondary" id="cof-cancel" type="button">${readOnly ? 'Close' : 'Cancel'}</button>
        </div>`,
    });
    const find = <T extends HTMLElement>(selector: string): T => modal.body.querySelector<T>(selector)!;
    const kindSelect = find<HTMLSelectElement>('#cof-kind');
    const value = (selector: string): string => find<HTMLInputElement>(selector).value.trim();
    const isFading = (): boolean => find<HTMLInputElement>('#cof-two').checked;
    const chosen = (): CosmeticDefinition => {
      const kind = kindSelect.value as CosmeticKind;
      const { needs } = COSMETIC_KIND_INFO[kind];
      const description = value('#cof-description');
      return {
        id, kind, name: value('#cof-name'),
        ...(description && { description }),
        ...(needs === 'colors' && { colors: [value('#cof-color-a'), ...(isFading() ? [value('#cof-color-b')] : [])] }),
        ...(needs === 'emoji' && { emoji: value('#cof-emoji') }),
      };
    };
    let previewShown = '';
    const showPreview = (): void => {
      const look = chosen();
      const html = look.kind === 'title' ? lookTitleHtml({ title: look.name }) : cosmeticSwatchHtml(look);
      if (html !== previewShown) find('#cof-preview').innerHTML = previewShown = html;
    };
    const showKind = (): void => {
      const { needs, description, sold } = COSMETIC_KIND_INFO[kindSelect.value as CosmeticKind];
      modal.body.querySelectorAll<HTMLElement>('[data-for]').forEach(el => { el.style.display = el.dataset.for === needs ? '' : 'none'; });
      if (!isFading()) find('#cof-second').style.display = 'none';
      showPreview();
      find('#cof-about').textContent = `${description} ${sold ? 'Shops can sell it.' : 'Shops can\'t sell it.'}`;
    };
    kindSelect.value = cosmetic?.kind ?? COSMETIC_KINDS[0];
    kindSelect.addEventListener('change', showKind);
    find('#cof-two').addEventListener('change', showKind);
    modal.body.addEventListener('input', showPreview);
    showKind();
    if (cosmetic && !readOnly) wireArtworkSection(modal.body, { kind: 'cosmetic', id });
    find('#cof-cancel').addEventListener('click', modal.close);
    modal.body.querySelector('#cof-save')?.addEventListener('click', () => void this.save(chosen(), ctx, modal.close));
  }

  private async save(cosmetic: CosmeticDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = cosmeticProblems(cosmetic);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const { cosmetics } = await putAdmin<CosmeticsReply>(`/api/admin/cosmetics/${encodeURIComponent(cosmetic.id)}${ctx.versionQueryParam()}`, cosmetic);
      ctx.patchVersionContent({ cosmetics });
      close();
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }

  private async delete(id: string, ctx: AdminContext): Promise<void> {
    const cosmetic = ctx.getDisplayContent()?.cosmetics?.[id];
    if (!cosmetic) return;
    const note = isSoldCosmetic(cosmetic) ? ' Players who bought it keep it, but it won\'t show.' : ' Players who earned it keep it, but it won\'t show.';
    if (!confirm(`Delete "${cosmetic.name}"?${note}`)) return;
    try {
      const { cosmetics } = await deleteAdmin<CosmeticsReply>(`/api/admin/cosmetics/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ cosmetics });
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }
}
