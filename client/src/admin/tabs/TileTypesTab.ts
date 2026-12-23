import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { TileTypeDefinition } from '@idle-party-rpg/shared';
import { toRoomRequirements } from '@idle-party-rpg/shared';
import { escapeHtml, putAdmin, deleteAdmin, postAdmin } from '../api';
import { openModal } from '../components/Modal';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { artUrls } from '../map/roomArt';
import { mountRoomEffects } from '../components/RoomEffects';
import type { RoomEffectsEditor } from '../components/RoomEffects';
import { mountTileLook } from '../components/TileLook';
import type { TileLookEditor } from '../components/TileLook';
import { mountHarvestNode } from '../components/HarvestNode';
import type { HarvestNodeEditor } from '../components/HarvestNode';
import { entryRequirementsHtml, readEntryRequirements, summarizeEntryRequirements } from '../components/EntryRequirements';

function paintPreview(preview: HTMLElement, url: string | null | undefined): void {
  preview.querySelector('.tile-type-card-art')?.remove();
  preview.classList.toggle('has-art', !!url);
  if (!url) return;
  const image = document.createElement('img');
  image.className = 'tile-type-card-art';
  image.alt = '';
  image.loading = 'lazy';
  image.onerror = () => paintPreview(preview, null);
  image.src = url;
  preview.querySelector('.tile-type-card-hex')?.append(image);
}

async function showArt(root: HTMLElement): Promise<void> {
  const urls = await artUrls('tile-type').catch(() => null);
  if (!urls) return;
  root.querySelectorAll<HTMLElement>('[data-art-type]').forEach(box => paintPreview(box, urls.get(box.dataset.artType!)));
}

export class TileTypesTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const tileTypes = Object.values(content.tileTypes ?? {});
    const items = content.items;
    const readOnly = ctx.isReadOnly();

    const quests = content.quests ?? {};
    const cards = tileTypes.map(t => {
      const gate = summarizeEntryRequirements(
        toRoomRequirements(t.entryRequirements, t.requiredItemId),
        id => items[id]?.name ?? id,
        id => quests[id]?.name ?? id,
      );
      const blockedClass = t.traversable ? '' : ' is-blocked';
      const requiredItemTag = gate
        ? `<div class="tile-type-card-tag">Requires: ${escapeHtml(gate)}</div>`
        : '';
      const editBtn = readOnly
        ? `<button class="admin-btn admin-btn-sm tile-type-view-btn" data-id="${escapeHtml(t.id)}">View</button>`
        : `<button class="admin-btn admin-btn-sm tile-type-edit-btn" data-id="${escapeHtml(t.id)}">Edit</button>`;
      const deleteBtn = readOnly ? '' : `<button class="admin-btn admin-btn-sm admin-btn-danger tile-type-delete-btn" data-id="${escapeHtml(t.id)}">Del</button>`;
      return `
        <div class="tile-type-card">
          <div class="tile-type-card-preview${blockedClass}" data-art-type="${escapeHtml(t.id)}" style="--tile-color:${escapeHtml(t.color)}" title="${t.traversable ? '' : 'Non-traversable'}">
            <div class="tile-type-card-hex"></div>
            <div class="tile-type-card-icon">${escapeHtml(t.icon)}</div>
          </div>
          <div class="tile-type-card-name">${escapeHtml(t.name)}</div>
          ${requiredItemTag}
          ${t.harvest ? `<div class="tile-type-card-tag">Harvest: ${escapeHtml(t.harvest.name)}</div>` : ''}
          <div class="tile-type-card-actions">${editBtn}${deleteBtn}</div>
        </div>
      `;
    }).join('');

    const newBtn = readOnly ? '' : '<button class="admin-btn" id="tile-type-new-btn">+ New Tile Type</button>';
    const seedBtn = !readOnly && tileTypes.length === 0
      ? '<button class="admin-btn" id="tile-type-seed-btn">Restore Seed Data</button>'
      : '';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Tile Types <span class="admin-count-badge">${tileTypes.length}</span></h2>
          ${newBtn}${seedBtn}
        </div>
        <div class="tile-type-grid">
          ${cards || '<div class="admin-page-empty">No tile types yet.</div>'}
        </div>
      </div>
    `;

    void showArt(container);
    container.querySelectorAll<HTMLButtonElement>('.tile-type-edit-btn, .tile-type-view-btn').forEach(btn => {
      btn.addEventListener('click', () => this.openModal(btn.dataset.id!, ctx));
    });
    container.querySelectorAll<HTMLButtonElement>('.tile-type-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deleteTileType(ctx, btn.dataset.id!));
    });
    container.querySelector('#tile-type-new-btn')?.addEventListener('click', () => this.openModal(null, ctx));
    container.querySelector('#tile-type-seed-btn')?.addEventListener('click', () => this.seed(ctx));
  }

  openEntry(id: string, ctx: AdminContext): void {
    if (ctx.getDisplayContent()?.tileTypes?.[id]) this.openModal(id, ctx);
  }

  private openModal(editId: string | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const existing = editId ? content.tileTypes?.[editId] ?? null : null;
    const readOnly = ctx.isReadOnly();
    const items = Object.values(content.items);
    const gate = toRoomRequirements(existing?.entryRequirements, existing?.requiredItemId);

    const initColor = existing?.color ?? '#888888';
    const initBlocked = existing ? existing.traversable === false : false;
    // Auto-generate IDs for new tile types — they're hidden from the UI; only the name matters.
    const id = existing?.id ?? crypto.randomUUID();
    const formHtml = `
      <div class="tile-type-form">
        <div class="tile-type-form-preview tile-type-card-preview${initBlocked ? ' is-blocked' : ''}" data-art-type="${escapeHtml(id)}" style="--tile-color:${escapeHtml(initColor)}">
          <div class="tile-type-card-hex"></div>
          <div class="tile-type-card-icon" id="ttf-preview-icon">${escapeHtml(existing?.icon ?? '?')}</div>
        </div>
        <div class="admin-form-grid">
          <input type="hidden" id="ttf-id" value="${escapeHtml(id)}">
          <label>Name<input type="text" id="ttf-name" value="${escapeHtml(existing?.name ?? '')}"></label>
          <label>Icon (emoji)<input type="text" id="ttf-icon" value="${escapeHtml(existing?.icon ?? '')}"></label>
          <label class="tile-type-color-field">
            Color
            <span class="tile-type-color-row">
              <input id="ttf-color" type="color" value="${escapeHtml(initColor)}">
              <code id="ttf-color-text" class="tile-type-color-hex">${escapeHtml(initColor)}</code>
            </span>
          </label>
          <label class="admin-form-checkbox">
            <input id="ttf-traversable" type="checkbox" ${existing?.traversable !== false ? 'checked' : ''}>
            Traversable
          </label>
          <label class="admin-form-checkbox" title="Only parties of one guild get in, each guild has a copy of its own, and fights there pay nothing.">
            <input id="ttf-guild-hall" type="checkbox" ${existing?.guildHall ? 'checked' : ''}>
            Guild hall
          </label>
        </div>
        ${entryRequirementsHtml({
          idPrefix: 'ttf-req',
          current: gate,
          items,
          quests: Object.values(content.quests ?? {}),
          readOnly,
          itemLabel: 'Required Item',
          itemNoneLabel: '(none)',
          hint: 'Default gate for every room of this type. Individual rooms override it field by field.',
        })}
      </div>
      <fieldset class="admin-form-fieldset">
        <legend>Fight effects</legend>
        <div class="admin-form-hint">Small changes to fights in every room of this type. A room can have its own instead.</div>
        <div id="ttf-effects"></div>
      </fieldset>
      <fieldset class="admin-form-fieldset tile-look">
        <legend>Map look</legend>
        <div class="admin-form-hint">How rooms of this type are drawn on the map. Their picture is under Artwork.</div>
        <div id="ttf-look"></div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Harvest</legend>
        <label class="admin-form-checkbox"><input id="ttf-harvest-on" type="checkbox"${existing?.harvest ? ' checked' : ''}> Players can harvest in every room of this type</label>
        <div class="admin-form-hint">Rooms of this type share one wait per player. A room can have its own node, or none.</div>
        <div id="ttf-harvest"></div>
      </fieldset>
      <fieldset class="admin-form-fieldset">
        <legend>Artwork</legend>
        ${renderArtworkSection({ kind: 'tile-type', id })}
      </fieldset>
    `;
    const actionsHtml = readOnly
      ? `<div class="admin-modal-actions admin-modal-actions-readonly">
          <span class="admin-form-hint admin-modal-readonly-hint">* Create a new draft to edit</span>
          <button class="admin-btn admin-btn-secondary" id="ttf-cancel" type="button">Close</button>
        </div>`
      : `<div class="admin-modal-actions">
          <button class="admin-btn" id="ttf-save" type="button">Save</button>
          <button class="admin-btn admin-btn-secondary" id="ttf-cancel" type="button">Cancel</button>
        </div>`;
    const bodyHtml = readOnly
      ? `<fieldset class="admin-form-readonly-wrap" disabled>${formHtml}</fieldset>${actionsHtml}`
      : `${formHtml}${actionsHtml}`;
    const titlePrefix = existing ? (readOnly ? 'View' : 'Edit') : 'New';
    let lookEditor: TileLookEditor | null = null;
    const modal = openModal({
      title: existing ? `${titlePrefix}: ${existing.name}` : 'New Tile Type',
      bodyHtml,
      width: '820px',
      onClose: () => lookEditor?.destroy(),
    });
    const root = modal.body;

    const previewBox = root.querySelector('.tile-type-form-preview') as HTMLElement;
    const iconInput = root.querySelector<HTMLInputElement>('#ttf-icon');
    const previewIcon = root.querySelector<HTMLElement>('#ttf-preview-icon');
    const colorInput = root.querySelector<HTMLInputElement>('#ttf-color');
    const colorText = root.querySelector<HTMLElement>('#ttf-color-text');
    const traversableInput = root.querySelector<HTMLInputElement>('#ttf-traversable');

    iconInput?.addEventListener('input', () => {
      if (previewIcon) previewIcon.textContent = iconInput.value || '?';
      lookEditor?.typeChanged();
    });
    colorInput?.addEventListener('input', () => {
      if (previewBox) previewBox.style.setProperty('--tile-color', colorInput.value);
      if (colorText) colorText.textContent = colorInput.value;
      lookEditor?.typeChanged();
    });
    traversableInput?.addEventListener('change', () => {
      previewBox?.classList.toggle('is-blocked', !traversableInput.checked);
      lookEditor?.typeChanged();
    });

    void showArt(root);
    wireArtworkSection(root, {
      kind: 'tile-type', id, onChange: url => {
        paintPreview(previewBox, url);
        lookEditor?.pictureChanged();
        document.querySelectorAll<HTMLElement>('.tile-type-card [data-art-type]').forEach(box => {
          if (box.dataset.artType === id) paintPreview(box, url);
        });
      },
    });
    const effectsEditor: RoomEffectsEditor = mountRoomEffects(root.querySelector<HTMLElement>('#ttf-effects')!, {
      effects: existing?.effects, monsters: Object.values(content.monsters), readOnly,
    });

    lookEditor = mountTileLook(root.querySelector<HTMLElement>('#ttf-look')!, {
      look: existing?.look,
      tileTypes: content.tileTypes ?? {},
      type: () => ({
        id,
        name: existing?.name ?? '',
        icon: iconInput?.value.trim() ?? '',
        color: colorInput?.value ?? initColor,
        traversable: traversableInput?.checked ?? true,
      }),
    });

    const harvestOn = root.querySelector<HTMLInputElement>('#ttf-harvest-on')!;
    const harvestHost = root.querySelector<HTMLElement>('#ttf-harvest')!;
    const harvestEditor: HarvestNodeEditor = mountHarvestNode(harvestHost, { harvest: existing?.harvest, items, readOnly });
    const showHarvest = (): void => { harvestHost.hidden = !harvestOn.checked; };
    harvestOn.addEventListener('change', showHarvest);
    showHarvest();

    root.querySelector('#ttf-cancel')?.addEventListener('click', modal.close);
    root.querySelector('#ttf-save')?.addEventListener('click', async () => {
      const id = (root.querySelector('#ttf-id') as HTMLInputElement).value.trim();
      const name = (root.querySelector('#ttf-name') as HTMLInputElement).value.trim();
      const icon = (root.querySelector('#ttf-icon') as HTMLInputElement).value.trim();
      const color = (root.querySelector('#ttf-color') as HTMLInputElement).value;
      const traversable = (root.querySelector('#ttf-traversable') as HTMLInputElement).checked;
      const entryRequirements = readEntryRequirements('ttf-req', root);
      if (!id) { alert('ID is required.'); return; }
      if (!name) { alert('Name is required.'); return; }
      const { effects, problems } = effectsEditor.read();
      const { look, problems: lookProblems } = lookEditor!.read();
      const node = harvestOn.checked ? harvestEditor.read() : { harvest: undefined, problems: [] };
      const allProblems = [...problems, ...lookProblems.map(problem => `Map look: ${problem}`), ...node.problems];
      if (allProblems.length > 0) { alert(allProblems.join('\n')); return; }
      try {
        const data = await putAdmin<{ tileTypes: Record<string, TileTypeDefinition> }>(
          `/api/admin/tile-types/${encodeURIComponent(id)}${ctx.versionQueryParam()}`,
          // The legacy scalar is folded into entryRequirements above, so it is
          // deliberately not sent back — the gate is the single source now.
          { name, icon, color, traversable, entryRequirements, effects, look, harvest: node.harvest,
            guildHall: root.querySelector<HTMLInputElement>('#ttf-guild-hall')!.checked || undefined });
        ctx.patchVersionContent({ tileTypes: data.tileTypes });
        modal.close();
        ctx.rerenderTab();
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Network error');
      }
    });
  }

  private async deleteTileType(ctx: AdminContext, id: string): Promise<void> {
    const tt = ctx.getDisplayContent()?.tileTypes?.[id];
    if (!tt) return;
    if (!confirm(`Delete tile type "${tt.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ tileTypes: Record<string, TileTypeDefinition> }>(
        `/api/admin/tile-types/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ tileTypes: data.tileTypes });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async seed(ctx: AdminContext): Promise<void> {
    if (!confirm('Restore default tile types? This will add any missing seed types.')) return;
    try {
      const data = await postAdmin<{ tileTypes: Record<string, TileTypeDefinition> }>(
        `/api/admin/tile-types/seed${ctx.versionQueryParam()}`, {});
      ctx.patchVersionContent({ tileTypes: data.tileTypes });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
