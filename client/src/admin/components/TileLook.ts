import { tileLookProblems } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { lookBookOf } from '../../ui/tileLooks';
import { escapeHtml } from '../api';
import { TileLookPreview } from '../map/TileLookPreview';
import type { TileTypes } from '../map/TileLookPreview';
import { parseObject, tidyJson } from '../map/sceneryText';

const PREVIEW_WAIT_MS = 250;
const NEW_WASH_STRENGTH = '80';

type Kind = 'none' | 'picture' | 'field' | 'stamp';
/** Fields that have a control. The rest are edited as JSON. */
const WITH_CONTROL = ['as', 'ground', 'mixed', 'varied', 'wash', 'size', 'turn', 'shore'] as const;
const JSON_FIELDS: Record<Kind, readonly string[]> = { none: [], picture: ['light'], field: ['crop', 'specks', 'scraps', 'light'], stamp: [] };

export interface TileLookEditor {
  /** The look to store, or null for none. */
  read(): { look: TileTypeLook | null; problems: string[] };
  /** The name, color or walkability of the type changed. */
  typeChanged(): void;
  /** The type's picture was stored or removed. */
  pictureChanged(): void;
  destroy(): void;
}

export interface TileLookOptions {
  look: TileTypeLook | undefined;
  tileTypes: TileTypes;
  /** The type as the rest of the form has it. */
  type: () => TileTypeDefinition;
}

function kindOf(look: TileTypeLook | undefined): Kind {
  return look ? look.as ?? 'picture' : 'none';
}

/** #rgb, #rgba, #rrggbb or #rrggbbaa as the six digits a color input takes and the two for its strength. */
function splitColor(text: string): { solid: string; strength: string } | null {
  const digits = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)?.[1];
  if (!digits) return null;
  const long = digits.length < 6 ? [...digits].map(digit => digit + digit).join('') : digits;
  return { solid: `#${long.slice(0, 6).toLowerCase()}`, strength: long.slice(6) };
}

function colorField(field: string, label: string): string {
  return `<div class="tile-look-field" data-for="field"><span>${label}</span>
    <span class="tile-look-color">
      <input type="color" data-picker="${field}" aria-label="${label}, color">
      <input type="text" data-look="${field}" aria-label="${label}, as text" placeholder="none" spellcheck="false">
    </span></div>`;
}

function check(field: string, label: string, kinds: string): string {
  return `<label class="admin-form-checkbox" data-for="${kinds}"><input type="checkbox" data-look="${field}"> ${label}</label>`;
}

/** The "Map look" part of the tile type form. See docs/architecture/admin-dashboard.md → Tile Types. */
export function mountTileLook(host: HTMLElement, { look: stored, tileTypes, type }: TileLookOptions): TileLookEditor {
  const { id } = type();
  const builtIn = lookBookOf().lookOf(id);
  const hasBuiltIn = Object.keys(builtIn).length > 0;
  /** What the controls start with, so that a built-in look can be changed from where it is. */
  const source = stored ?? builtIn;
  const looks = lookBookOf(each => tileTypes[each]);

  host.innerHTML = `
    <div class="tile-look-body">
    <div class="tile-look-preview" role="img" aria-label="Preview of rooms of this type"></div>
    <div>
    <div class="tile-look-problems scenery-problems" role="status"></div>
    <div class="admin-form-grid">
      <label>Drawn as<select data-look="kind">
        <option value="none">${hasBuiltIn ? 'Not set: the built-in look' : 'Not set: its picture fills the room'}</option>
        <option value="picture">Picture that fills its room</option>
        <option value="field">Continuous ground</option>
        <option value="stamp">Small picture on ground</option>
      </select></label>
      <label data-for="field stamp"><span class="tile-look-ground-label"></span><select data-look="ground"></select></label>
      ${colorField('wash', 'Tint')}
      <label data-for="stamp" data-unless-varied>Width (16 to 80)<input type="number" data-look="size" min="16" max="80" placeholder="52"></label>
      <label data-for="picture field">As a crossing<select data-look="turn">
        <option value="">Never turned</option>
        <option value="along">The way runs sideways in the picture</option>
        <option value="across">The way runs up and down in the picture</option>
      </select></label>
      ${check('mixed', 'Hide repeats with a second layer', 'field')}
      ${check('varied', 'Vary it from room to room', 'picture stamp')}
    </div>
    <div data-for="field">
      <label class="admin-form-fullrow">Shore beside<span class="tile-look-color"><select data-look="shore" aria-label="Type to add a shore beside"></select><button type="button" class="admin-btn admin-btn-sm" data-shore-add>Add</button></span></label>
      <div class="tile-look-shores" role="group" aria-label="Types it has a shore with"></div>
      <div class="admin-form-grid" data-for-shore>
        ${colorField('shoreColor', 'Shore color')}
        ${check('surf', 'Waves', 'field')}
      </div>
    </div>
    <label class="admin-form-fullrow" data-for="picture field"><span class="tile-look-json-label"></span>
      <textarea rows="3" spellcheck="false" data-look="extras" placeholder='{ "light": { "tint": "#8090a080", "shade": "#20304038" } }'></textarea></label>
    <p class="admin-form-hint tile-look-hint"></p>
    </div></div>`;

  const find = <T extends HTMLElement = HTMLInputElement>(name: string): T => host.querySelector<T>(`[data-look="${name}"]`)!;
  const kindSelect = find<HTMLSelectElement>('kind');
  const groundSelect = find<HTMLSelectElement>('ground');
  const shoreSelect = find<HTMLSelectElement>('shore');
  const extras = find<HTMLTextAreaElement>('extras');
  const problemBox = host.querySelector<HTMLElement>('.tile-look-problems')!;
  const preview = new TileLookPreview(host.querySelector<HTMLElement>('.tile-look-preview')!);
  const grounds: Partial<Record<Kind, string>> = { [kindOf(source)]: source.ground ?? '' };
  const shores = host.querySelector<HTMLElement>('.tile-look-shores')!;
  let shoreTypes = [...source.shore?.types ?? []];
  let kind = kindOf(stored);
  let edited = false;
  let extrasEdited = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn: TileTypeLook | undefined;

  const names = new Map<string, number>();
  for (const { name } of Object.values(tileTypes)) names.set(name, (names.get(name) ?? 0) + 1);
  const label = (each: string): string => {
    const name = tileTypes[each]?.name;
    if (name === undefined) return `${each} (missing)`;
    return names.get(name) === 1 ? name : `${name} (${each})`;
  };
  const options = (ids: string[], chosen: readonly string[]): string => [...new Set([...ids, ...chosen])]
    .sort((a, b) => label(a).localeCompare(label(b)))
    .map(each => `<option value="${escapeHtml(each)}">${escapeHtml(label(each))}</option>`).join('');

  function showGround(): void {
    const isStamp = kind === 'stamp';
    const chosen = grounds[kind] ?? '';
    const fits = Object.keys(tileTypes).filter(each => each !== id && looks.isField(each) && (isStamp || !looks.lookOf(each).ground));
    host.querySelector('.tile-look-ground-label')!.textContent = isStamp ? 'Stands on' : 'Picture and finish';
    groundSelect.innerHTML = `<option value="">${isStamp ? 'The ground beside it' : 'Its own'}</option>${options(fits, chosen ? [chosen] : [])}`;
    groundSelect.value = chosen;
  }

  function showShores(): void {
    const rest = Object.keys(tileTypes).filter(each => each !== id && !shoreTypes.includes(each));
    shoreSelect.innerHTML = `<option value="">${shoreTypes.length > 0 ? 'Choose another type' : 'None. Choose a type'}</option>${options(rest, [])}`;
    shores.innerHTML = shoreTypes.map(each =>
      `<button type="button" class="admin-btn admin-btn-sm" data-shore-type="${escapeHtml(each)}" aria-label="Remove the shore beside ${escapeHtml(label(each))}">${escapeHtml(label(each))} ×</button>`).join('');
  }

  function showExtras(): void {
    if (extrasEdited) return;
    const own: readonly string[] = WITH_CONTROL;
    const shown = Object.entries(source).filter(([key]) => (stored && kind === kindOf(stored) ? !own.includes(key) : JSON_FIELDS[kind].includes(key)));
    extras.value = shown.length > 0 ? tidyJson(Object.fromEntries(shown)) : '';
  }

  function showFitting(): void {
    for (const part of host.querySelectorAll<HTMLElement>('[data-for]')) part.hidden = !part.dataset.for!.split(' ').includes(kind);
    if (find('varied').checked) host.querySelector<HTMLElement>('[data-unless-varied]')!.hidden = true;
    host.querySelector<HTMLElement>('[data-for-shore]')!.hidden = shoreTypes.length === 0;
    host.querySelector('.tile-look-json-label')!.textContent = `More, as JSON: ${JSON_FIELDS[kind].join(', ')}. Empty for none.`;
    host.querySelector('.tile-look-hint')!.textContent = kind === 'none'
      ? (hasBuiltIn ? 'Saving it like this keeps the look that comes with the game. Pick another choice to change it from there.' : 'This type has no look of its own.')
      : `Colors are #rrggbb, with two more digits for how strong they are.${kind === 'stamp' ? '' : ' The MCP tool get_content_schema (tileTypes) lists every field.'}`;
  }

  const paint = (field: string) => {
    const color = splitColor(find(field).value.trim());
    if (color) host.querySelector<HTMLInputElement>(`[data-picker="${field}"]`)!.value = color.solid;
  };

  function compose(): { look: TileTypeLook | null; problems: string[] } {
    if (!edited) return { look: stored ?? null, problems: [] };
    if (kind === 'none') return { look: null, problems: [] };
    const problems: string[] = [];
    let more: Record<string, unknown> = {};
    if (kind !== 'stamp' && extras.value.trim() !== '') {
      const parsed = parseObject(extras.value, 'More');
      if ('problem' in parsed) problems.push(parsed.problem);
      else {
        more = parsed.value;
        const misplaced = WITH_CONTROL.find(key => key in more);
        if (misplaced) problems.push(`More can't hold "${misplaced}": it has its own place in this form.`);
      }
    }
    const isField = kind === 'field';
    const isVaried = !isField && find('varied').checked;
    const size = find('size');
    const text = (name: string) => find(name).value.trim();
    const turn = find<HTMLSelectElement>('turn').value as TileTypeLook['turn'] | '';
    const look: TileTypeLook = {
      ...(kind === 'picture' ? {} : { as: kind as 'field' | 'stamp' }),
      ...(kind !== 'picture' && groundSelect.value ? { ground: groundSelect.value } : {}),
      ...(isField && find('mixed').checked ? { mixed: true } : {}),
      ...(isVaried ? { varied: true } : {}),
      ...(isField && text('wash') ? { wash: text('wash') } : {}),
      ...(kind === 'stamp' && !isVaried && (size.value.trim() || size.validity?.badInput) ? { size: size.value.trim() ? Number(size.value) : NaN } : {}),
      ...(kind !== 'stamp' && turn ? { turn } : {}),
      ...more,
      ...(isField && shoreTypes.length > 0 ? {
        shore: { types: [...shoreTypes], ...(text('shoreColor') ? { color: text('shoreColor') } : {}), ...(find('surf').checked ? { surf: true } : {}) },
      } : {}),
    };
    return { look, problems };
  }

  function read(): { look: TileTypeLook | null; problems: string[] } {
    const { look, problems } = compose();
    return { look, problems: [...problems, ...(look ? tileLookProblems(id, look) : [])] };
  }

  function show(): void {
    timer = null;
    const { look, problems } = read();
    problemBox.innerHTML = problems.length === 0 ? ''
      : `<strong>To fix before saving. The preview shows the last look without problems.</strong><ul>${problems.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`;
    if (problems.length === 0) drawn = look ? structuredClone(look) : undefined;
    const { look: _look, ...plain } = type();
    preview.show(drawn ? { ...plain, look: drawn } : plain, tileTypes);
  }

  function changed(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(show, PREVIEW_WAIT_MS);
  }

  host.addEventListener('input', event => {
    const target = event.target as HTMLInputElement;
    edited = true;
    const { picker, look: name } = target.dataset;
    if (picker) {
      const strength = splitColor(find(picker).value.trim())?.strength ?? (picker === 'wash' ? NEW_WASH_STRENGTH : '');
      find(picker).value = target.value + strength;
    }
    if (name === 'kind') {
      kind = kindSelect.value as Kind;
      showGround();
      showExtras();
    }
    if (name === 'ground') grounds[kind] = groundSelect.value;
    if (name === 'extras') extrasEdited = true;
    if (name === 'wash' || name === 'shoreColor') paint(name);
    showFitting();
    changed();
  });

  function setShores(next: string[]): void {
    edited = true;
    shoreTypes = next;
    showShores();
    showFitting();
    shoreSelect.focus();
    changed();
  }

  shores.addEventListener('click', event => {
    const removed = (event.target as HTMLElement).closest<HTMLElement>('[data-shore-type]')?.dataset.shoreType;
    if (removed !== undefined) setShores(shoreTypes.filter(each => each !== removed));
  });
  host.querySelector('[data-shore-add]')!.addEventListener('click', () => {
    if (shoreSelect.value) setShores([...shoreTypes, shoreSelect.value]);
  });

  kindSelect.value = kind;
  find('wash').value = source.wash ?? '';
  find('size').value = source.size === undefined ? '' : String(source.size);
  find<HTMLSelectElement>('turn').value = source.turn ?? '';
  find('mixed').checked = source.mixed === true;
  find('varied').checked = source.varied === true;
  showShores();
  find('shoreColor').value = source.shore?.color ?? '';
  find('surf').checked = source.shore?.surf === true;
  paint('wash');
  paint('shoreColor');
  showGround();
  showExtras();
  showFitting();
  show();

  return {
    read,
    typeChanged: changed,
    pictureChanged: () => void preview.reloadPicture(),
    destroy: () => {
      if (timer) clearTimeout(timer);
      preview.destroy();
    },
  };
}
