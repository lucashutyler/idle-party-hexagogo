import {
  ALL_CLASS_NAMES, EMOTE_MOTIONS, EMOTE_MOTION_INFO, MAX_EMOTE_LINE, MAX_EMOTE_NAME, MAX_EMOTE_ORDER,
  canUseEmote, classPoseArtId, emoteFitProblem, emoteProblems,
} from '@idle-party-rpg/shared';
import type { ClassName, EmoteDefinition, EmoteMotion, EmoteUse } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, fetchAdmin, putAdmin } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { openModal } from '../components/Modal';
import { playEmoteMotion } from '../../ui/emoteMotion';
import { reducedMotion } from '../../ui/motion';

type EmotesReply = { emotes: Record<string, EmoteDefinition> };
type ClassField = 'defaultFor' | 'classArt';

const USE_LABELS: Readonly<Record<EmoteUse, string>> = { emote: 'In a room', victory: 'Victory pose' };

const complain = (err: unknown): void => alert(err instanceof Error ? err.message : 'Network error');
const text = (value: unknown): string => escapeHtml(String(value ?? ''));
/** A damaged file may hold anything here. */
const classesIn = (emote: EmoteDefinition | null, field: ClassField): ClassName[] => {
  const value: unknown = emote?.[field];
  return Array.isArray(value) ? ALL_CLASS_NAMES.filter(name => value.includes(name)) : [];
};

function byPlace(a: EmoteDefinition, b: EmoteDefinition): number {
  return (a.order ?? Infinity) - (b.order ?? Infinity) || String(a.name).localeCompare(String(b.name));
}

function problemsOf(emote: EmoteDefinition, all: readonly EmoteDefinition[]): string[] {
  const fit = emoteFitProblem(emote, all.filter(({ id }) => id !== emote.id));
  return [...emoteProblems(emote), ...(fit ? [fit] : [])];
}

/** See docs/architecture/admin-dashboard.md → Emotes. */
export class EmotesTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const emotes = Object.values(content.emotes ?? {}).sort(byPlace);
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Emotes <span class="admin-count-badge">${emotes.length}</span></h2>
          ${readOnly ? '' : '<button class="admin-btn" id="emote-add">+ Add Emote</button>'}
        </div>
        <p class="admin-form-hint">Short moves of a player's portrait: emotes they do for everyone in their room, and poses they strike after a win.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Icon</th><th>Name</th><th>Used</th><th>Motion</th><th>Room line</th><th>Own pose of</th><th>Pictures missing</th><th>Actions</th></tr></thead>
            <tbody>${emotes.map(emote => rowHtml(emote, emotes, readOnly)).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#emote-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.emote-open').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.emote-delete').forEach(btn => btn.addEventListener('click', () => void this.delete(btn.dataset.id!, ctx)));
    void this.showMissingPictures(container, content.emotes ?? {});
  }

  openEntry(id: string, ctx: AdminContext): void {
    const emote = ctx.getDisplayContent()?.emotes?.[id];
    if (emote) this.openForm(emote, ctx);
  }

  private async showMissingPictures(container: HTMLElement, emotes: Record<string, EmoteDefinition>): Promise<void> {
    const cells = [...container.querySelectorAll<HTMLElement>('.emote-missing')].filter(cell => classesIn(emotes[cell.dataset.id!], 'classArt').length > 0);
    if (cells.length === 0) return;
    const stored = await fetchAdmin<{ assets: { id: string }[] }>('/api/admin/assets/class-pose')
      .then(({ assets }) => new Set(assets.map(({ id }) => id)), () => null);
    for (const cell of cells) {
      const id = cell.dataset.id!;
      cell.textContent = stored ? classesIn(emotes[id], 'classArt').filter(name => !stored.has(classPoseArtId(name, id))).join(', ') : 'Could not check';
    }
  }

  private openForm(emote: EmoteDefinition | null, ctx: AdminContext): void {
    const readOnly = ctx.isReadOnly();
    const id = emote?.id ?? crypto.randomUUID();
    const classBoxes = (field: ClassField): string => {
      const chosen = classesIn(emote, field);
      return `<div class="admin-checkbox-row">${ALL_CLASS_NAMES.map(name =>
        `<label class="admin-checkbox"><input type="checkbox" data-class-field="${field}" value="${name}"${chosen.includes(name) ? ' checked' : ''}> ${name}</label>`).join('')}</div>`;
    };
    const useBox = (use: EmoteUse): string =>
      `<label class="admin-checkbox"><input type="checkbox" id="emf-${use}"${(emote ? canUseEmote(emote, use) : use === 'emote') ? ' checked' : ''}> ${USE_LABELS[use]}</label>`;
    const form = `
      <div class="admin-form-grid">
        <label>Name<input type="text" id="emf-name" maxlength="${MAX_EMOTE_NAME}" value="${text(emote?.name)}"></label>
        <label>Emoji<input type="text" id="emf-icon" value="${text(emote?.icon)}"></label>
        <label>Motion<select id="emf-motion">${EMOTE_MOTIONS.map(motion => `<option value="${motion}">${EMOTE_MOTION_INFO[motion].label}</option>`).join('')}</select></label>
        <label>Order (optional)<input type="number" id="emf-order" min="0" max="${MAX_EMOTE_ORDER}" step="1" value="${text(emote?.order)}"><span class="admin-form-hint">Lower comes first. Without one it comes last.</span></label>
      </div>
      <fieldset class="admin-form-fieldset"><legend>Used</legend>
        <div class="admin-checkbox-row">${useBox('emote')}${useBox('victory')}</div>
      </fieldset>
      <label data-for="emote">Room line, after the player's name<input type="text" id="emf-line" maxlength="${MAX_EMOTE_LINE}" placeholder="waves hello." value="${text(emote?.line)}"></label>
      <fieldset class="admin-form-fieldset" data-for="victory"><legend>Own pose of</legend>
        ${classBoxes('defaultFor')}
        <div class="admin-form-hint">These classes do it after a win unless the player picks another. A class can have one.</div>
      </fieldset>
      <fieldset class="admin-form-fieldset" data-for="victory"><legend>Pictures (optional)</legend>
        ${classBoxes('classArt')}
        <div class="admin-form-hint">The picture shows in place of the class's portrait for a moment. ${emote ? 'An upload is live at once.' : 'Add the emote first, then open it again to upload them.'}</div>
        <div id="emf-art"></div>
      </fieldset>`;
    const modal = openModal({
      title: emote ? `${readOnly ? 'View' : 'Edit'}: ${text(emote.name)}` : 'Add Emote',
      width: '560px',
      bodyHtml: `
        <div class="cosmetic-form-preview">Preview
          <span class="cosmetic-swatch" id="emf-preview" aria-hidden="true"></span>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" id="emf-play">Play</button>
          <span class="admin-form-hint" id="emf-about"></span>
        </div>
        ${readOnly ? `<fieldset class="admin-form-readonly-wrap" disabled>${form}</fieldset>` : form}
        <div class="admin-modal-actions${readOnly ? ' admin-modal-actions-readonly' : ''}">
          ${readOnly
            ? '<span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>'
            : `<button class="admin-btn" id="emf-save" type="button">${emote ? 'Save' : 'Add'}</button>`}
          <button class="admin-btn admin-btn-secondary" id="emf-cancel" type="button">${readOnly ? 'Close' : 'Cancel'}</button>
        </div>`,
    });
    const find = <T extends HTMLElement>(selector: string): T => modal.body.querySelector<T>(selector)!;
    const value = (selector: string): string => find<HTMLInputElement>(selector).value.trim();
    const isFor = (use: EmoteUse): boolean => find<HTMLInputElement>(`#emf-${use}`).checked;
    const ticked = (field: ClassField): ClassName[] =>
      [...modal.body.querySelectorAll<HTMLInputElement>(`[data-class-field="${field}"]:checked`)].map(box => box.value as ClassName);
    const motionSelect = find<HTMLSelectElement>('#emf-motion');
    const chosen = (): EmoteDefinition => {
      const order = find<HTMLInputElement>('#emf-order');
      const [defaultFor, classArt] = [ticked('defaultFor'), ticked('classArt')];
      return {
        id, name: value('#emf-name'), icon: value('#emf-icon'), motion: motionSelect.value as EmoteMotion,
        uses: (['emote', 'victory'] as const).filter(isFor),
        ...(isFor('emote') && { line: value('#emf-line') }),
        ...((order.value !== '' || order.validity.badInput) && { order: order.validity.badInput ? NaN : Number(order.value) }),
        ...(isFor('victory') && defaultFor.length > 0 && { defaultFor }),
        ...(isFor('victory') && classArt.length > 0 && { classArt }),
      };
    };
    const preview = find('#emf-preview');
    let playing: Animation | null = null;
    const play = (): void => {
      playing?.cancel();
      playing = playEmoteMotion(preview, motionSelect.value as EmoteMotion);
    };
    const showIcon = (): void => { preview.textContent = value('#emf-icon') || '🙂'; };
    const showMotion = (): void => {
      find('#emf-about').textContent = EMOTE_MOTION_INFO[motionSelect.value as EmoteMotion].description
        + (reducedMotion() ? ' Shown still, because this device or your Motion setting asks for less motion.' : '');
    };
    const showUses = (): void => modal.body.querySelectorAll<HTMLElement>('[data-for]')
      .forEach((el) => { el.style.display = isFor(el.dataset.for as EmoteUse) ? '' : 'none'; });
    const showArtwork = (): void => {
      if (!emote) return;
      const wanted = ticked('classArt');
      const host = find('#emf-art');
      for (const name of wanted) {
        if (host.querySelector(`[data-art-class="${name}"]`)) continue;
        const art = { kind: 'class-pose', id: classPoseArtId(name, id), idPrefix: `emf-art-${name}` } as const;
        const section = document.createElement('fieldset');
        section.className = 'admin-form-fieldset';
        section.dataset.artClass = name;
        section.innerHTML = `<legend>${name}</legend>${renderArtworkSection(art)}`;
        host.append(section);
        if (!readOnly) wireArtworkSection(section, art);
      }
      host.querySelectorAll<HTMLElement>('[data-art-class]').forEach((el) => { el.style.display = wanted.some(name => name === el.dataset.artClass) ? '' : 'none'; });
    };
    motionSelect.value = EMOTE_MOTIONS.find(motion => motion === emote?.motion) ?? EMOTE_MOTIONS[0];
    motionSelect.addEventListener('change', () => { showMotion(); play(); });
    find('#emf-play').addEventListener('click', play);
    find('#emf-play').style.display = reducedMotion() ? 'none' : '';
    find('#emf-icon').addEventListener('input', showIcon);
    for (const use of ['emote', 'victory'] as const) find(`#emf-${use}`).addEventListener('change', showUses);
    modal.body.querySelectorAll('[data-class-field="classArt"]').forEach(box => box.addEventListener('change', showArtwork));
    showIcon();
    showMotion();
    showUses();
    showArtwork();
    find('#emf-cancel').addEventListener('click', modal.close);
    modal.body.querySelector('#emf-save')?.addEventListener('click', () => void this.save(chosen(), ctx, modal.close));
  }

  private async save(emote: EmoteDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = problemsOf(emote, Object.values(ctx.getDisplayContent()?.emotes ?? {}));
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const { emotes } = await putAdmin<EmotesReply>(`/api/admin/emotes/${encodeURIComponent(emote.id)}${ctx.versionQueryParam()}`, emote);
      ctx.patchVersionContent({ emotes });
      close();
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }

  private async delete(id: string, ctx: AdminContext): Promise<void> {
    const emote = ctx.getDisplayContent()?.emotes?.[id];
    if (!emote) return;
    const note = canUseEmote(emote, 'victory') ? ' Players who picked it as their pose go back to their class\'s own.' : '';
    if (!confirm(`Delete "${emote.name}"?${note}`)) return;
    try {
      const { emotes } = await deleteAdmin<EmotesReply>(`/api/admin/emotes/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ emotes });
      ctx.rerenderTab();
    } catch (err) {
      complain(err);
    }
  }
}

function rowHtml(emote: EmoteDefinition, all: readonly EmoteDefinition[], readOnly: boolean): string {
  const id = text(emote.id);
  const problems = problemsOf(emote, all);
  const uses = (['emote', 'victory'] as const).filter(use => canUseEmote(emote, use)).map(use => USE_LABELS[use]);
  return `<tr>
    <td>${text(emote.icon)}</td>
    <td>${text(emote.name)}${problems.length > 0 ? `<div class="admin-error">${escapeHtml(problems.join(' '))}</div>` : ''}</td>
    <td>${uses.join(', ')}</td>
    <td>${escapeHtml(EMOTE_MOTION_INFO[emote.motion]?.label ?? String(emote.motion))}</td>
    <td>${text(emote.line)}</td>
    <td>${classesIn(emote, 'defaultFor').join(', ')}</td>
    <td class="emote-missing" data-id="${id}"></td>
    <td class="admin-actions-cell">
      <button class="admin-btn admin-btn-sm emote-open" data-id="${id}">${readOnly ? 'View' : 'Edit'}</button>
      ${readOnly ? '' : `<button class="admin-btn admin-btn-sm admin-btn-danger emote-delete" data-id="${id}">Del</button>`}
    </td>
  </tr>`;
}
