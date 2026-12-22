import { SCENERY_LIMITS, assetPublicPath, isValidAssetId, mapSceneryProblems, pixelOf, withFeatureIds } from '@idle-party-rpg/shared';
import type { MapPoint, MapSceneryDefinition, SceneryFeature, SceneryStyle, ScenerySprite, WorldMapMeta } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import { deleteAdmin, escapeHtml, escapeValue, putAdmin } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { openModal } from '../components/Modal';
import { SceneryPreview } from './SceneryPreview';
import type { PreviewReach } from './SceneryPreview';
import { SCENERY_PRESETS, parseObject, parseRules, rulesOf, styleLabel, tidyJson } from './sceneryText';

const PREVIEW_WAIT_MS = 250;
const NEW_FEATURE_SIZE = 80;

type SceneryReply = { mapScenery: Record<string, MapSceneryDefinition> };
interface SheetForm { art: string; columns: number; rows: number; names: string[]; extras: string[] }

const numberIn = (text: string): number => (text.trim() === '' ? NaN : Number(text));

/** "12, 5" as a room, or undefined when empty. */
export function readRoom(text: string): MapPoint | undefined {
  if (text.trim() === '') return undefined;
  const parts = text.split(',').map(numberIn);
  return parts.length === 2 ? [parts[0], parts[1]] : [NaN, NaN];
}

function sheetForm({ sheet }: MapSceneryDefinition): SheetForm {
  return {
    art: sheet?.art ?? '',
    columns: sheet?.columns ?? 4,
    rows: sheet?.rows ?? 4,
    names: sheet?.sprites.map(sprite => sprite.name) ?? [],
    extras: sheet?.sprites.map(({ name: _name, ...extras }) => (Object.keys(extras).length > 0 ? tidyJson(extras) : '')) ?? [],
  };
}

function readSheet({ art, columns, rows, names, extras }: SheetForm): { sheet?: MapSceneryDefinition['sheet']; problems: string[] } {
  let last = names.length - 1;
  while (last >= 0 && names[last] === '') last--;
  if (art === '' && last < 0) return { problems: [] };
  const problems: string[] = [];
  const sprites = names.slice(0, last + 1).map((name, i): ScenerySprite => {
    if (!extras[i]?.trim()) return { name };
    const parsed = parseObject(extras[i], `Light, ripples and ground of sprite "${name}"`);
    if ('value' in parsed) return { ...parsed.value, name };
    problems.push(parsed.problem);
    return { name };
  });
  return { sheet: { art, columns, rows, sprites }, problems };
}

/** A window to edit one map's scenery, next to the map as players get it. See docs/architecture/admin-dashboard.md → Maps tab. */
export function openSceneryEditor(ctx: AdminContext, map: WorldMapMeta): void {
  new SceneryEditor(ctx, map);
}

class SceneryEditor {
  private readonly readOnly: boolean;
  private readonly saved: MapSceneryDefinition | undefined;
  private readonly features: SceneryFeature[];
  private readonly sheet: SheetForm;
  private readonly root: HTMLElement;
  private readonly close: () => void;
  private readonly preview: SceneryPreview;
  private rulesText: string;
  private selected = -1;
  private cell = 0;
  private picked: MapPoint | null = null;
  /** The next click on the map is the new place of the selected picture. */
  private isMoving = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly opened: string;

  constructor(private readonly ctx: AdminContext, private readonly map: WorldMapMeta) {
    const content = ctx.getDisplayContent()!;
    this.readOnly = ctx.isReadOnly();
    this.saved = content.mapScenery?.[map.id];
    const def: MapSceneryDefinition = structuredClone(this.saved ?? { id: map.id, styles: [] });
    this.features = def.features ?? [];
    this.sheet = sheetForm(def);
    this.rulesText = tidyJson(rulesOf(def));
    this.opened = this.fingerprint();
    const modal = openModal({
      title: `Scenery: ${escapeHtml(map.name)}`,
      width: '1500px',
      bodyHtml: this.bodyHtml(),
      canClose: () => this.fingerprint() === this.opened || confirm('Close without saving the changes to this scenery?'),
      onClose: () => {
        if (this.timer) clearTimeout(this.timer);
        this.preview.destroy();
      },
    });
    this.root = modal.body;
    this.close = modal.close;
    this.preview = new SceneryPreview(this.find('.scenery-preview'), {
      mapId: map.id, world: content.world, tileTypes: content.tileTypes, onPick: (at, room) => this.pick(at, room),
    });
    if (this.preview.isEmpty) this.find('#sce-place').textContent = 'This map has no rooms yet, so there is nothing to show.';
    this.wire();
    this.renderFeatures();
    this.renderCells();
    this.renderStyleChoices();
    this.changed(true);
  }

  private find<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  private fingerprint(): string {
    return JSON.stringify([this.features, this.sheet, this.rulesText]);
  }

  private bodyHtml(): string {
    const off = this.readOnly ? ' disabled' : '';
    const { art, columns, rows } = this.sheet;
    const side = SCENERY_LIMITS.sheetSide;
    return `
      <div class="scenery-editor">
        <section class="scenery-map" aria-label="Preview">
          <div class="scenery-tools">
            <label>Show <select id="sce-reach">
              <option value="all">With every room found</option>
              <option value="start">To a player who found only the start room</option>
            </select></label>
            <label>Zoom <select id="sce-zoom">
              <option value="0">Fit width</option><option value="1">100%</option><option value="2">200%</option>
            </select></label>
            ${this.readOnly ? '' : '<button class="admin-btn admin-btn-sm" id="sce-move" type="button" aria-pressed="false" disabled>Move selected picture</button>'}
          </div>
          <div class="scenery-preview" tabindex="0" role="group" aria-label="Map preview"></div>
          <p class="admin-form-hint" id="sce-place" aria-live="polite">Click a picture on the map to select it, and again for the one under it. A click anywhere reads the place.</p>
          <div id="sce-problems" class="scenery-problems" role="status"></div>
        </section>
        <div class="scenery-forms">
          ${this.readOnly ? '<p class="admin-form-hint">Switch to a draft version to edit this scenery.</p>' : ''}
          <fieldset class="admin-form-fieldset"><legend>Pictures on the map</legend>
            <p class="admin-form-hint">Drawn from top to bottom, so later ones cover earlier ones. "Once found" keeps a picture hidden until that room (column, row) is found: use it where the picture would give a secret away. Without a height a picture is as high as its size.</p>
            <div class="admin-table-wrap admin-table-scroll"><table class="admin-table scenery-features">
              <thead><tr><th>Picture</th><th>Column</th><th>Row</th><th>Size, height</th><th>Once found</th>${this.readOnly ? '' : '<th>Actions</th>'}</tr></thead>
              <tbody></tbody>
            </table></div>
            ${this.readOnly ? '' : '<button class="admin-btn admin-btn-sm" id="sce-add" type="button">+ Add picture</button>'}
          </fieldset>
          <fieldset class="admin-form-fieldset"><legend>Sheet</legend>
            <div class="admin-form-grid">
              <label>Artwork ID<input type="text" id="sce-art" value="${escapeHtml(art)}"${off}></label>
              <label>Columns<input type="number" id="sce-columns" min="1" max="${side}" value="${columns}"${off}></label>
              <label>Rows<input type="number" id="sce-rows" min="1" max="${side}" value="${rows}"${off}></label>
            </div>
            <p class="admin-form-hint" id="sce-sheet-state" role="status"></p>
            <p class="admin-form-hint">Name the pictures in reading order. Artwork is live at once: put a changed sheet under a new ID, and delete the old one after the deploy. A sheet the live game uses can't be replaced here.</p>
            <div class="scenery-sheet"></div>
            <label class="admin-form-fullrow"><span id="sce-extras-label"></span><textarea id="sce-extras" rows="2" spellcheck="false"${off}></textarea></label>
            ${this.readOnly ? '' : renderArtworkSection({ kind: 'map-sheet', id: art })}
          </fieldset>
          <fieldset class="admin-form-fieldset"><legend>Styles and patterns</legend>
            ${this.readOnly ? '' : `<div class="scenery-tools">
              <label>Add <select id="sce-preset">${Object.keys(SCENERY_PRESETS).map(name => `<option>${name}</option>`).join('')}</select></label>
              <label>to style <select id="sce-style"></select></label>
              <button class="admin-btn admin-btn-sm" id="sce-insert" type="button">Insert</button>
            </div>`}
            <textarea id="sce-rules" class="scenery-rules" rows="22" spellcheck="false" aria-label="Styles and patterns as JSON"${this.readOnly ? ' readonly' : ''}>${escapeHtml(this.rulesText)}</textarea>
            <p class="admin-form-hint">Holds styles, placed, shadow, shores, softWaterEdges, keepArt, usualGround (what landmarks stand on) and tints (color over rooms without a style). Every field is listed by the MCP tool get_content_schema (mapScenery).</p>
          </fieldset>
        </div>
      </div>
      ${this.readOnly ? '' : `<div class="admin-modal-actions">
        ${this.saved ? '<button class="admin-btn admin-btn-danger" id="sce-delete" type="button">Remove scenery</button>' : ''}
        <button class="admin-btn admin-btn-primary" id="sce-save" type="button">Save</button>
      </div>`}`;
  }

  private wire(): void {
    this.find<HTMLSelectElement>('#sce-reach').addEventListener('change', e => this.preview.setReach((e.target as HTMLSelectElement).value as PreviewReach));
    this.find<HTMLSelectElement>('#sce-zoom').addEventListener('change', e => this.preview.setZoom(Number((e.target as HTMLSelectElement).value)));
    const cells = this.find('.scenery-sheet');
    cells.addEventListener('focusin', e => {
      this.cell = Number((e.target as HTMLElement).dataset.cell);
      this.renderExtras();
    });
    const body = this.find('.scenery-features tbody');
    body.addEventListener('focusin', e => this.select(this.rowOf(e.target)));
    body.addEventListener('click', e => this.select(this.rowOf(e.target)));
    if (this.readOnly) return;

    wireArtworkSection(this.root, { kind: 'map-sheet', id: this.sheet.art, onChange: url => this.sheetStored(url) });
    body.addEventListener('input', e => this.readFeature(e.target as HTMLInputElement));
    body.addEventListener('click', e => this.rowAction(e.target as HTMLElement));
    cells.addEventListener('input', e => {
      const input = e.target as HTMLInputElement;
      this.sheet.names[Number(input.dataset.cell)] = input.value.trim();
      for (let i = 0; i < this.sheet.names.length; i++) this.sheet.names[i] ??= '';
      this.renderExtras();
      this.changed();
    });
    cells.addEventListener('change', () => this.renderFeatures());
    const sheetInput = (selector: string, store: (value: string) => void) => this.find<HTMLInputElement>(selector).addEventListener('input', e => {
      store((e.target as HTMLInputElement).value);
      this.renderCells();
      this.changed();
    });
    sheetInput('#sce-art', value => {
      this.sheet.art = value.trim();
      this.find<HTMLInputElement>('[data-artwork-id]').value = this.sheet.art;
      this.preview.setSheetUrl(null);
    });
    sheetInput('#sce-columns', value => { this.sheet.columns = numberIn(value); });
    sheetInput('#sce-rows', value => { this.sheet.rows = numberIn(value); });
    this.find<HTMLTextAreaElement>('#sce-extras').addEventListener('input', e => {
      this.sheet.extras[this.cell] = (e.target as HTMLTextAreaElement).value;
      this.changed();
    });
    this.find<HTMLTextAreaElement>('#sce-rules').addEventListener('input', e => {
      this.rulesText = (e.target as HTMLTextAreaElement).value;
      this.changed();
      this.renderStyleChoices();
    });
    this.find('#sce-move').addEventListener('click', () => this.setMoving(!this.isMoving));
    this.find('#sce-add').addEventListener('click', () => this.addFeature());
    this.find('#sce-insert').addEventListener('click', () => this.insertPreset());
    this.find('#sce-save').addEventListener('click', () => void this.save());
    this.root.querySelector('#sce-delete')?.addEventListener('click', () => void this.remove());
  }

  private read(): { def: MapSceneryDefinition; problems: string[] } {
    const rules = parseRules(this.rulesText);
    const { sheet, problems } = readSheet(this.sheet);
    if ('problem' in rules) return { def: { id: this.map.id, styles: [] }, problems: [rules.problem, ...problems] };
    const def: MapSceneryDefinition = {
      id: this.map.id,
      ...(sheet ? { sheet } : {}),
      ...rules.value,
      ...(this.features.length > 0 ? { features: this.features } : {}),
    };
    return { def, problems: [...problems, ...mapSceneryProblems(def)] };
  }

  private changed(atOnce = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (atOnce) this.check();
    else this.timer = setTimeout(() => this.check(), PREVIEW_WAIT_MS);
    this.markSelected();
  }

  private check(): void {
    const { def, problems } = this.read();
    this.find('#sce-problems').innerHTML = problems.length === 0 ? ''
      : `<strong>To fix before saving. The preview shows the last version without problems.</strong><ul>${problems.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`;
    if (problems.length === 0) this.preview.show(structuredClone(def));
  }

  private pick([col, row]: MapPoint, room: { col: number; row: number }): void {
    this.picked = [col, row];
    const type = this.ctx.getDisplayContent()?.world.tiles.find(t => t.mapId === this.map.id && t.col === room.col && t.row === room.row);
    const where = type ? `room ${room.col}, ${room.row} (${type.name || type.type}, ${type.type})` : 'no room here';
    const say = (what = '') => { this.find('#sce-place').textContent = `Column ${col}, row ${row}: ${where}.${what}`; };
    const feature = this.isMoving ? this.features[this.selected] : undefined;
    if (!feature) {
      const hit = this.featureUnder([col, row]);
      if (hit >= 0) {
        this.select(hit);
        this.showSelectedRow();
      }
      say(hit >= 0 ? ` Selected ${this.features[hit].id}.` : '');
      return;
    }
    say(` Moved ${feature.id} from ${feature.at.join(', ')}.`);
    feature.at = [col, row];
    this.setMoving(false);
    this.renderFeatures();
    this.changed();
  }

  /** The topmost picture there, or the next one down when that is the selected one. -1 for none. */
  private featureUnder(at: MapPoint): number {
    const spot = pixelOf(at);
    const hits = this.features.flatMap(({ at: middle, size, height = size }, i) => {
      const { x, y } = pixelOf(middle);
      return Math.abs(spot.x - x) <= size / 2 && Math.abs(spot.y - y) <= height / 2 ? [i] : [];
    }).reverse();
    return hits[(hits.indexOf(this.selected) + 1) % hits.length] ?? -1;
  }

  /** Scrolls only the table, so that the map stays where it is. */
  private showSelectedRow(): void {
    const row = this.root.querySelector<HTMLElement>('.scenery-features tr.selected');
    const box = row?.closest<HTMLElement>('.admin-table-wrap');
    if (!row || !box) return;
    const [inner, outer] = [row.getBoundingClientRect(), box.getBoundingClientRect()];
    box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  }

  private setMoving(isMoving: boolean): void {
    this.isMoving = isMoving;
    if (isMoving) this.find('#sce-place').textContent = `Click the new place for ${this.features[this.selected].id}, or press the button again to stop.`;
    this.showMoveButton();
  }

  private showMoveButton(): void {
    const button = this.root.querySelector<HTMLButtonElement>('#sce-move');
    if (!button) return;
    button.disabled = !this.features[this.selected];
    button.setAttribute('aria-pressed', String(this.isMoving));
  }

  private rowOf(target: EventTarget | null): number {
    return Number((target as HTMLElement).closest<HTMLElement>('tr')?.dataset.index ?? -1);
  }

  private select(index: number): void {
    if (index !== this.selected) this.isMoving = false;
    this.selected = index;
    this.markSelected();
  }

  private markSelected(): void {
    this.root.querySelectorAll<HTMLElement>('.scenery-features tbody tr').forEach((row, i) => row.classList.toggle('selected', i === this.selected));
    if (!this.features[this.selected]) this.isMoving = false;
    this.showMoveButton();
    this.preview.mark(this.features[this.selected] ?? null);
  }

  private spriteNames(): string[] {
    return this.sheet.names.filter(name => name !== '');
  }

  private renderFeatures(): void {
    const off = this.readOnly ? ' disabled' : '';
    const known = this.spriteNames();
    this.find('.scenery-features tbody').innerHTML = this.features.map(({ id, sprite, at, size, height, revealAt }, i) => {
      const name = escapeHtml(id);
      const names = known.includes(sprite) ? known : [sprite, ...known];
      const number = (field: string, label: string, value: number, step: string, empty = '') =>
        `<input type="number" data-field="${field}" aria-label="${label} of ${name}" step="${step}" placeholder="${empty}" value="${Number.isFinite(value) ? value : ''}"${off}>`;
      return `<tr data-index="${i}">
        <td><select data-field="sprite" aria-label="Picture of ${name}" title="${name}"${off}>${names.map(each =>
          `<option value="${escapeHtml(each)}"${each === sprite ? ' selected' : ''}>${escapeHtml(each)}</option>`).join('')}</select><span class="scenery-feature-id">${name}</span></td>
        <td>${number('col', 'Column', at[0], '0.01')}</td><td>${number('row', 'Row', at[1], '0.01')}</td>
        <td>${number('size', 'Size', size, '1')}${number('height', 'Height', height ?? NaN, '1', 'same')}</td>
        <td><input type="text" data-field="revealAt" aria-label="Room that reveals ${name}" placeholder="always" value="${escapeValue(revealAt?.join(', '))}"${off}></td>
        ${this.readOnly ? '' : `<td class="admin-actions-cell">${[['up', '↑', 'Draw earlier'], ['down', '↓', 'Draw later'], ['copy', 'Copy', 'Copy'], ['delete', 'Del', 'Delete']].map(([act, text, label]) =>
          `<button class="admin-btn admin-btn-sm${act === 'delete' ? ' admin-btn-danger' : ''}" type="button" data-act="${act}" aria-label="${label}: ${name}">${text}</button>`).join('')}</td>`}
      </tr>`;
    }).join('');
    this.markSelected();
  }

  private readFeature(input: HTMLInputElement | HTMLSelectElement): void {
    const feature = this.features[this.rowOf(input)];
    if (!feature) return;
    const { value } = input;
    switch (input.dataset.field) {
      case 'sprite': feature.sprite = value; break;
      case 'col': feature.at = [numberIn(value), feature.at[1]]; break;
      case 'row': feature.at = [feature.at[0], numberIn(value)]; break;
      case 'size': feature.size = numberIn(value); break;
      case 'height':
        if (value.trim() === '') delete feature.height;
        else feature.height = numberIn(value);
        break;
      case 'revealAt': {
        const room = readRoom(value);
        if (room) feature.revealAt = room;
        else delete feature.revealAt;
        break;
      }
    }
    this.changed();
  }

  private rowAction(target: HTMLElement): void {
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    const from = this.rowOf(target);
    const feature = this.features[from];
    if (!act || !feature) return;
    if (act === 'delete') {
      this.features.splice(from, 1);
      this.selected = -1;
    } else if (act === 'copy') {
      const { id: _id, ...copy } = structuredClone(feature);
      this.insertFeature({ ...copy, at: [copy.at[0] + 0.5, copy.at[1]] }, from + 1);
      return;
    } else {
      const to = from + (act === 'up' ? -1 : 1);
      if (to < 0 || to >= this.features.length) return;
      this.features.splice(to, 0, ...this.features.splice(from, 1));
      this.selected = to;
    }
    this.renderFeatures();
    this.root.querySelector<HTMLElement>(`tr[data-index="${this.selected}"] [data-act="${act}"]`)?.focus();
    this.changed();
  }

  private addFeature(): void {
    const [sprite] = this.spriteNames();
    if (!sprite) { alert('Name a picture on the sheet first.'); return; }
    const start = this.map.startTile;
    this.insertFeature({ sprite, at: this.picked ?? [start.col, start.row], size: NEW_FEATURE_SIZE }, this.features.length);
  }

  private insertFeature(feature: Omit<SceneryFeature, 'id'>, index: number): void {
    const named = withFeatureIds({ features: [...this.features, feature] }).features[this.features.length] as SceneryFeature;
    this.features.splice(index, 0, named);
    this.isMoving = false;
    this.selected = index;
    this.renderFeatures();
    this.changed();
  }

  private renderCells(): void {
    const { art, columns, rows, names } = this.sheet;
    const box = this.find('.scenery-sheet');
    const state = this.find('#sce-sheet-state');
    const side = SCENERY_LIMITS.sheetSide;
    const fits = [columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= side);
    box.innerHTML = '';
    state.textContent = '';
    if (!fits) return;
    box.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    box.innerHTML = Array.from({ length: Math.min(columns * rows, SCENERY_LIMITS.sprites) }, (_, i) =>
      `<div class="scenery-cell"><input type="text" data-cell="${i}" maxlength="40" aria-label="Name of picture ${i + 1}" value="${escapeValue(names[i])}"${this.readOnly ? ' readonly' : ''}></div>`).join('');
    if (this.cell >= columns * rows) this.cell = 0;
    this.renderExtras();
    if (isValidAssetId(art)) this.showSheet(assetPublicPath('map-sheet', art));
  }

  private showSheet(url: string): void {
    const box = this.find('.scenery-sheet');
    const image = new Image();
    image.className = 'scenery-sheet-picture';
    image.alt = '';
    image.onerror = () => {
      if (!image.isConnected) return;
      image.remove();
      this.find('#sce-sheet-state').textContent = 'No sheet is stored under this ID yet, so the map is drawn plain.';
    };
    image.src = url;
    box.prepend(image);
  }

  private sheetStored(url: string | null): void {
    // The plain URL of a removed sheet may still come out of the browser's cache.
    const fresh = url ?? `${assetPublicPath('map-sheet', this.sheet.art)}?removed=${Date.now()}`;
    this.renderCells();
    this.root.querySelector('.scenery-sheet-picture')?.remove();
    this.showSheet(fresh);
    this.preview.setSheetUrl(fresh);
  }

  private renderExtras(): void {
    const name = this.sheet.names[this.cell];
    const text = this.find<HTMLTextAreaElement>('#sce-extras');
    this.find('#sce-extras-label').textContent = `Light, ripples, ground and shadow of ${name ? `"${name}"` : `picture ${this.cell + 1}`}, as JSON: glow (dy moves it up or down), ripples, pad, shadowDy. Empty for none.`;
    if (text.value !== (this.sheet.extras[this.cell] ?? '')) text.value = this.sheet.extras[this.cell] ?? '';
  }

  private styles(): SceneryStyle[] | null {
    const rules = parseRules(this.rulesText);
    return 'value' in rules && Array.isArray(rules.value.styles) ? rules.value.styles : null;
  }

  private renderStyleChoices(): void {
    const choices = this.root.querySelector<HTMLSelectElement>('#sce-style');
    const styles = this.styles();
    if (!choices || !styles) return;
    const chosen = choices.value;
    choices.innerHTML = styles.map((style, i) => `<option value="${i}">${escapeHtml(styleLabel(style, i))}</option>`).join('') + '<option value="new">a new one, for every other room</option>';
    if ([...choices.options].some(option => option.value === chosen)) choices.value = chosen;
  }

  private insertPreset(): void {
    const rules = parseRules(this.rulesText);
    const styles = this.styles();
    if ('problem' in rules || !styles) { alert('problem' in rules ? rules.problem : 'styles must be a list.'); return; }
    const chosen = this.find<HTMLSelectElement>('#sce-style').value;
    const style: SceneryStyle = chosen === 'new' ? {} : styles[Number(chosen)];
    if (typeof style !== 'object' || style === null || !Array.isArray(style.paint ?? [])) {
      alert('This style has to be an object, and its paint a list, before a preset can go in.');
      return;
    }
    if (chosen === 'new') styles.push(style);
    const painters = SCENERY_PRESETS[this.find<HTMLSelectElement>('#sce-preset').value];
    style.paint = [...(style.paint ?? []), ...structuredClone(painters)];
    this.rulesText = tidyJson({ ...rules.value, styles });
    this.find<HTMLTextAreaElement>('#sce-rules').value = this.rulesText;
    this.renderStyleChoices();
    this.changed();
  }

  private async save(): Promise<void> {
    const { def, problems } = this.read();
    if (problems.length > 0) {
      this.check();
      alert(problems.join('\n'));
      return;
    }
    await this.send(putAdmin<SceneryReply>(this.url(), def));
  }

  private async remove(): Promise<void> {
    if (confirm(`Remove the scenery of "${this.map.name}" from this draft?`)) await this.send(deleteAdmin<SceneryReply>(this.url()));
  }

  private url(): string {
    return `/api/admin/map-scenery/${encodeURIComponent(this.map.id)}${this.ctx.versionQueryParam()}`;
  }

  private async send(request: Promise<SceneryReply>): Promise<void> {
    try {
      const { mapScenery } = await request;
      this.ctx.patchVersionContent({ mapScenery });
      this.close();
      this.ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}
