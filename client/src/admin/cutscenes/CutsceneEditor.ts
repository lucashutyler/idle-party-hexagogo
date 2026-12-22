import {
  ALL_CLASS_NAMES, CUTSCENE_ART_KINDS, CUTSCENE_MOVES, CUTSCENE_PLACES, CUTSCENE_STEP_INFO, CUTSCENE_TRIGGER_INFO, CUTSCENE_VEILS,
  DEFAULT_CUTSCENE_CAMERA_SECONDS, DEFAULT_CUTSCENE_SECONDS, MAX_CUTSCENE_ACTOR_NAME, MAX_CUTSCENE_ALT, MAX_CUTSCENE_CAST, MAX_CUTSCENE_LAYERS,
  MAX_CUTSCENE_LINE, MAX_CUTSCENE_NAME, MAX_CUTSCENE_REPEAT_MINUTES, MAX_CUTSCENE_SECONDS, MAX_CUTSCENE_STEPS, MAX_CUTSCENE_TRIGGERS,
  MAX_CUTSCENE_ZOOM, MIN_CUTSCENE_REPEAT_MINUTES, MIN_CUTSCENE_ZOOM,
  cutsceneArts, cutsceneProblems, cutsceneStageAt, nextCutsceneStepId,
} from '@idle-party-rpg/shared';
import type {
  CutsceneArt, CutsceneArtKind, CutsceneDefinition, CutsceneStep, CutsceneStepKind, CutsceneTargetType, CutsceneTrigger, CutsceneTriggerKind,
} from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import type { ContentData } from '../types';
import { CutscenePreview } from './CutscenePreview';
import { linkTargets, missingLinks, triggerTargetId } from './sceneLinks';
import type { LinkTarget } from './sceneLinks';

const STEP_ICONS: Record<CutsceneStepKind, string> = { backdrop: '▣', camera: '⌖', fade: '◐', enter: '→', leave: '←', say: '❝', wait: '◷' };

const ART_LABELS: Record<CutsceneArt['kind'], string> = {
  cutscene: 'Drawn for cutscenes', 'room-bg': 'Room backdrop', 'combat-bg': 'Combat backdrop', zone: 'Zone', npc: 'NPC', monster: 'Monster',
  class: 'Class', henchman: 'Henchman', player: "The player's own class",
};

const NEW_REPEAT_MINUTES = 1440;
/** So that a half-typed picture id isn't looked up. */
const PICTURE_ID_PAUSE_MS = 400;

type Part = 'scene' | 'trigger' | 'cast' | 'step';
type Section = 'about' | 'cast' | 'steps';

export interface CutsceneEditorOptions {
  scene: CutsceneDefinition;
  content: ContentData;
  readOnly: boolean;
}

type Choice = readonly [value: string, label: string];

const option = ([value, label]: Choice, selected: string): string =>
  `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;

/** Lists the chosen id even when nothing by that id is left, so opening the form never changes it. */
function targetOptions(targets: readonly LinkTarget[], selected: string): string {
  const groups = new Map<string, LinkTarget[]>();
  for (const target of targets) groups.set(target.group ?? '', [...(groups.get(target.group ?? '') ?? []), target]);
  const known = targets.some(target => target.id === selected);
  return [
    option(['', 'Choose…'], selected),
    known || !selected ? '' : option([selected, `Not found: ${selected}`], selected),
    ...[...groups].map(([group, entries]) => {
      const options = entries.map(({ id, label }) => option([id, label], selected)).join('');
      return group ? `<optgroup label="${escapeHtml(group)}">${options}</optgroup>` : options;
    }),
  ].join('');
}

function numberOf(input: HTMLInputElement): number | undefined {
  return input.value.trim() === '' ? undefined : Number(input.value);
}

/** Sets or, for undefined, removes the field at a path such as `steps.2.layers.0.depth`. */
function setPath(target: object, path: string, value: unknown): void {
  const keys = path.split('.');
  const last = keys.pop()!;
  const holder = keys.reduce<Record<string, unknown>>((at, key) => at[key] as Record<string, unknown>, target as Record<string, unknown>);
  if (value === undefined) delete holder[last];
  else holder[last] = value;
}

function newTrigger(kind: CutsceneTriggerKind): CutsceneTrigger {
  const { target } = CUTSCENE_TRIGGER_INFO[kind];
  return {
    kind,
    ...(target ? { [target.field]: '' } : {}),
    ...(kind === 'dungeon_floor' ? { floor: 1 } : {}),
    ...(kind === 'reach_level' ? { level: 2 } : {}),
  } as CutsceneTrigger;
}

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Edits a copy of one scene, with a live preview. See docs/architecture/admin-dashboard.md → Cutscenes. */
export class CutsceneEditor {
  private readonly scene: CutsceneDefinition;
  private readonly original: string;
  private readonly preview: CutscenePreview;
  private readonly targets = new Map<string, LinkTarget[]>();
  private selected: string | null;
  private pictureTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly root: HTMLElement, private readonly opts: CutsceneEditorOptions) {
    this.scene = structuredClone(opts.scene);
    this.original = JSON.stringify(this.scene);
    this.selected = this.scene.steps[0]?.id ?? null;
    root.innerHTML = `
      <div class="cs-editor">
        <div class="cs-column"><div data-section="about"></div><div data-section="cast"></div></div>
        <div class="cs-column" data-section="steps"></div>
        <div class="cs-column cs-preview"></div>
      </div>
      <div class="admin-warn-box cs-problems" data-problems="scene" role="status" hidden></div>`;
    this.preview = new CutscenePreview(root.querySelector<HTMLElement>('.cs-preview')!, {
      npcArtworkUrl: id => opts.content.npcs?.[id]?.artworkUrl,
      onStep: index => this.markPlaying(index),
    });
    for (const section of ['about', 'cast', 'steps'] as const) this.render(section);
    this.refresh();

    const editor = root.querySelector<HTMLElement>('.cs-editor')!;
    editor.addEventListener('input', event => this.onInput(event));
    editor.addEventListener('change', event => this.onChange(event));
    editor.addEventListener('click', event => this.onClick(event));
  }

  /** The scene as edited. */
  read(): CutsceneDefinition {
    return structuredClone(this.scene);
  }

  problems(): string[] {
    return cutsceneProblems(this.scene);
  }

  isChanged(): boolean {
    return JSON.stringify(this.scene) !== this.original;
  }

  destroy(): void {
    clearTimeout(this.pictureTimer);
    this.preview.destroy();
  }

  private section(name: Section): HTMLElement {
    return this.root.querySelector<HTMLElement>(`[data-section="${name}"]`)!;
  }

  private stepIndex(): number {
    return this.scene.steps.findIndex(step => step.id === this.selected);
  }

  private targetsOf(type: CutsceneTargetType | 'henchman'): LinkTarget[] {
    let list = this.targets.get(type);
    if (!list) this.targets.set(type, list = linkTargets(this.opts.content, type));
    return list;
  }

  private onInput(event: Event): void {
    const field = event.target as HTMLElement;
    if (!field.matches('input[data-path], textarea[data-path]') || field.matches('[type="checkbox"]')) return;
    this.store(field as HTMLInputElement);
    if (field.matches('[data-picture-id]')) {
      this.showText();
      clearTimeout(this.pictureTimer);
      this.pictureTimer = setTimeout(() => {
        this.renderUpload(field as HTMLInputElement);
        this.refresh();
      }, PICTURE_ID_PAUSE_MS);
      return;
    }
    this.castChanged(field);
    this.refresh();
  }

  private onChange(event: Event): void {
    const field = event.target as HTMLInputElement | HTMLSelectElement;
    if (field.matches('select[data-path], [type="checkbox"][data-path]')) this.store(field);
    else if (field.dataset.triggerKind) this.scene.triggers[Number(field.dataset.triggerKind)] = newTrigger(field.value as CutsceneTriggerKind);
    else if (field.dataset.artKind) setPath(this.scene, field.dataset.artKind, field.value === 'player' ? { kind: 'player' } : { kind: field.value, id: '' });
    else if (field.matches('.cs-repeat')) {
      if ((field as HTMLInputElement).checked) this.scene.repeat = { everyMinutes: NEW_REPEAT_MINUTES };
      else delete this.scene.repeat;
    } else return;
    const section = field.closest<HTMLElement>('[data-section]')?.dataset.section as Section | undefined;
    if (section && field.matches('[data-trigger-kind], [data-art-kind], .cs-repeat')) this.renderKeepingFocus(section, field);
    this.castChanged(field);
    this.refresh();
  }

  /** The steps list who can speak, enter and leave. */
  private castChanged(field: HTMLElement): void {
    if (/^cast\.\d+\.name$/.test(field.dataset.path ?? '') || field.dataset.artKind?.startsWith('cast.')) this.render('steps');
  }

  private store(field: HTMLInputElement | HTMLSelectElement): void {
    const { path, as } = field.dataset;
    const value = as === 'flag' ? ((field as HTMLInputElement).checked || undefined)
      : as === 'number' ? numberOf(field as HTMLInputElement)
        : as === 'optional' ? (field.value.trim() || undefined)
          : field.value;
    setPath(this.scene, path!, value);
  }

  private onClick(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if (!button) return;
    const { act } = button.dataset;
    const index = Number(button.dataset.index);
    const { triggers, cast, steps } = this.scene;
    switch (act) {
      case 'add-trigger':
        triggers.push(newTrigger('enter_zone'));
        return this.rebuilt('about', `[data-trigger-kind="${triggers.length - 1}"]`);
      case 'remove-trigger':
        triggers.splice(index, 1);
        return this.rebuilt('about', '[data-act="add-trigger"]');
      case 'add-actor':
        cast.push({ id: this.nextActorId(), name: '', portrait: { kind: 'npc', id: '' } });
        return this.rebuilt('cast', `[data-path="cast.${cast.length - 1}.name"]`);
      case 'remove-actor':
        cast.splice(index, 1);
        return this.rebuilt('cast', '[data-act="add-actor"]');
      case 'select-step':
        this.selected = steps[index].id;
        return this.rebuilt('steps', `[data-act="select-step"][data-index="${index}"]`);
      case 'add-step': {
        const kind = this.section('steps').querySelector<HTMLSelectElement>('.cs-new-kind')!.value as CutsceneStepKind;
        return this.insertStep(this.newStep(kind), '.cs-step-fields :is(input, select, textarea)');
      }
      case 'copy-step':
        return this.insertStep({ ...structuredClone(steps[index]), id: nextCutsceneStepId(steps) }, '[data-act="copy-step"]');
      case 'step-up':
      case 'step-down':
        this.scene.steps = moved(steps, index, act === 'step-up' ? index - 1 : index + 1);
        return this.rebuilt('steps', `[data-act="${act}"]`);
      case 'remove-step':
        steps.splice(index, 1);
        this.selected = (steps[index] ?? steps[index - 1])?.id ?? null;
        return this.rebuilt('steps', '.is-selected [data-act="select-step"]');
      case 'add-layer': {
        const step = steps[index];
        if (step.kind !== 'backdrop') return;
        step.layers.push({ art: { kind: 'cutscene', id: '' } });
        return this.rebuilt('steps', `[data-art-kind="steps.${index}.layers.${step.layers.length - 1}.art"]`);
      }
      case 'remove-layer': {
        const step = steps[index];
        if (step.kind !== 'backdrop') return;
        step.layers.splice(Number(button.dataset.layer), 1);
        return this.rebuilt('steps', '[data-act="add-layer"]');
      }
    }
  }

  /** What takes the focus lands where the pressed button was, so the list never jumps away under the pointer. */
  private rebuilt(section: Section, focus: string): void {
    const before = document.activeElement?.getBoundingClientRect().top;
    this.render(section);
    if (section === 'cast') this.render('steps');
    const wanted = this.section(section).querySelector<HTMLButtonElement>(focus);
    const target = wanted && !wanted.disabled ? wanted : this.section(section).querySelector<HTMLElement>('.is-selected [data-act="select-step"]');
    target?.focus({ preventScroll: true });
    this.refresh();
    const page = this.root.closest('.admin-modal-overlay');
    if (page && target && before !== undefined) page.scrollTop += target.getBoundingClientRect().top - before;
  }

  private renderKeepingFocus(section: Section, field: HTMLElement): void {
    const attribute = ['path', 'triggerKind', 'artKind'].find(name => field.dataset[name] !== undefined);
    const value = attribute && field.dataset[attribute];
    this.render(section);
    if (document.activeElement !== document.body) return;
    const same = attribute
      ? [...this.section(section).querySelectorAll<HTMLElement>('input, select')].find(el => el.dataset[attribute] === value)
      : this.section(section).querySelector<HTMLElement>('.cs-repeat');
    same?.focus({ preventScroll: true });
  }

  private insertStep(step: CutsceneStep, focus: string): void {
    const at = this.stepIndex() + 1 || this.scene.steps.length;
    this.scene.steps.splice(at, 0, step);
    this.selected = step.id;
    this.rebuilt('steps', focus);
  }

  /** Someone who can enter or leave at this point, at a place that is free. */
  private newStep(kind: CutsceneStepKind): CutsceneStep {
    const { cast, steps } = this.scene;
    const id = nextCutsceneStepId(steps);
    const at = this.stepIndex();
    const { actors } = cutsceneStageAt(this.scene, at < 0 ? steps.length - 1 : at);
    switch (kind) {
      case 'backdrop': return { id, kind, layers: [{ art: { kind: 'cutscene', id: '' } }] };
      case 'camera': return { id, kind, x: 50, y: 50, zoom: 1.5 };
      case 'fade': return { id, kind, to: 'black' };
      case 'enter': {
        const waiting = cast.find(actor => !actors.some(a => a.actorId === actor.id));
        const place = CUTSCENE_PLACES.find(p => !actors.some(a => a.at === p));
        return { id, kind, actorId: (waiting ?? cast[0])?.id ?? '', at: place ?? 'left' };
      }
      case 'leave': return { id, kind, actorId: actors[0]?.actorId ?? '' };
      case 'say': return { id, kind, text: '' };
      case 'wait': return { id, kind, seconds: 1 };
    }
  }

  private nextActorId(): string {
    let n = 1;
    while (this.scene.cast.some(actor => actor.id === `a${n}`)) n++;
    return `a${n}`;
  }

  /** Everything that follows the scene without rebuilding a field someone may be typing in. */
  private refresh(): void {
    this.showText();
    this.preview.show(this.scene, this.stepIndex());
  }

  private showText(): void {
    this.scene.steps.forEach((step, index) => {
      const summary = this.root.querySelector<HTMLElement>(`[data-summary="${index}"]`);
      if (summary) summary.textContent = this.stepSummary(step);
    });
    this.showProblems();
  }

  private showProblems(): void {
    const found = new Map<string, string[]>();
    const add = (part: Part, index: number, message: string): void => {
      const key = part === 'scene' ? part : `${part}.${index}`;
      found.set(key, [...(found.get(key) ?? []), message.charAt(0).toUpperCase() + message.slice(1)]);
    };
    for (const problem of cutsceneProblems(this.scene)) {
      const own = /^(trigger|cast|step) (\d+)(?: \('.*?'\))?(?: \(\w+\))? (.+)$/s.exec(problem);
      if (own) add(own[1] as Part, Number(own[2]), own[3].replace(/^needs \w+Id\.$/, 'choose one.').replace(/^layer (\d+)/, (_, n) => `layer ${Number(n) + 1}`));
      else add('scene', 0, problem);
    }
    for (const { part, index, message } of missingLinks(this.opts.content, this.scene)) add(part, index, message);
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-problems]')) {
      const messages = found.get(el.dataset.problems!) ?? [];
      const text = messages.join(' ');
      if (el.textContent !== text) el.textContent = text;
      el.hidden = messages.length === 0;
      el.closest('.cs-step')?.classList.toggle('has-problem', messages.length > 0);
    }
  }

  private markPlaying(index: number | null): void {
    this.root.querySelectorAll<HTMLElement>('.cs-step').forEach((el, i) => el.classList.toggle('is-playing', i === index));
  }

  private actorName(id: string | undefined): string {
    const actor = this.scene.cast.find(member => member.id === id);
    if (!actor) return 'Nobody';
    return actor.portrait.kind === 'player' ? 'The player' : actor.name || 'Unnamed';
  }

  private stepSummary(step: CutsceneStep): string {
    switch (step.kind) {
      case 'backdrop': return step.layers.map(layer => (layer.art.kind === 'player' ? '' : this.artName(layer.art))).join(' + ');
      case 'camera': return `x ${step.x ?? '?'}, y ${step.y ?? '?'}, zoom ${step.zoom ?? '?'}`;
      case 'fade': return `to ${step.to}`;
      case 'enter': return `${this.actorName(step.actorId)}, ${step.at}`;
      case 'leave': return this.actorName(step.actorId);
      case 'say': return step.actorId === undefined ? step.text : `${this.actorName(step.actorId)}: ${step.text}`;
      case 'wait': return `${step.seconds ?? '?'} s`;
      default: return '';
    }
  }

  private artName(art: { kind: CutsceneArtKind; id: string }): string {
    const name = this.artTargets(art.kind)?.find(target => target.id === art.id)?.label ?? art.id;
    return name || 'no picture yet';
  }

  /** Null for pictures named by an id of their own. */
  private artTargets(kind: CutsceneArtKind): LinkTarget[] | null {
    switch (kind) {
      case 'cutscene': return null;
      case 'class': return ALL_CLASS_NAMES.map(name => ({ id: name, label: name }));
      case 'room-bg':
      case 'combat-bg': return [...this.targetsOf('zone').map(zone => ({ ...zone, group: 'Zones' })), ...this.targetsOf('room')];
      default: return this.targetsOf(kind);
    }
  }

  private render(section: Section): void {
    const { readOnly } = this.opts;
    const html = { about: () => this.aboutHtml(), cast: () => this.castHtml(), steps: () => this.stepsHtml() }[section]();
    const el = this.section(section);
    el.innerHTML = html;
    if (readOnly) el.querySelectorAll<HTMLElement>('input, select, textarea').forEach(field => field.setAttribute('disabled', ''));
    if (!readOnly) this.wireUploads(el);
  }

  private renderUpload(field: HTMLInputElement): void {
    const slot = field.parentElement?.querySelector<HTMLElement>(`[data-upload-slot="${field.dataset.path}"]`);
    if (!slot) return;
    const open = slot.querySelector('details')?.open ?? false;
    slot.innerHTML = this.uploadHtml(field.dataset.path!, field.value);
    slot.querySelector('details')!.open = open;
    this.wireUploads(slot);
  }

  private wireUploads(el: HTMLElement): void {
    for (const upload of el.querySelectorAll<HTMLElement>('[data-upload]')) {
      wireArtworkSection(upload, { kind: 'cutscene', id: upload.dataset.upload!, idPrefix: upload.dataset.prefix, onChange: () => this.preview.refreshPictures() });
    }
  }

  private button(act: string, label: string, opts: { index?: number; danger?: boolean; disabled?: boolean; name?: string; layer?: number } = {}): string {
    if (this.opts.readOnly) return '';
    return `<button type="button" class="admin-btn admin-btn-sm${opts.danger ? ' admin-btn-danger' : ''}" data-act="${act}"${
      opts.index === undefined ? '' : ` data-index="${opts.index}"`}${opts.layer === undefined ? '' : ` data-layer="${opts.layer}"`}${
      opts.name ? ` aria-label="${escapeHtml(opts.name)}" title="${escapeHtml(opts.name)}"` : ''}${opts.disabled ? ' disabled' : ''}>${label}</button>`;
  }

  private problemsHtml(key: string): string {
    return `<div class="cs-problem" data-problems="${key}" hidden></div>`;
  }

  private aboutHtml(): string {
    const { name, triggers, repeat } = this.scene;
    return `
      <label class="admin-form-fullrow">Name (players see it)<input type="text" data-path="name" maxlength="${MAX_CUTSCENE_NAME}" value="${escapeValue(name)}"></label>
      <fieldset class="admin-form-fieldset">
        <legend>Plays when</legend>
        ${triggers.map((trigger, i) => this.triggerHtml(trigger, i)).join('') || '<div class="admin-form-hint">Nothing plays it yet.</div>'}
        ${this.button('add-trigger', '+ Moment', { disabled: triggers.length >= MAX_CUTSCENE_TRIGGERS })}
        <label class="admin-form-checkbox cs-check"><input type="checkbox" class="cs-repeat"${repeat ? ' checked' : ''}> Can play again</label>
        ${repeat ? `<label class="admin-form-fullrow">Minutes before it can play again<input type="number" data-path="repeat.everyMinutes" data-as="number" min="${MIN_CUTSCENE_REPEAT_MINUTES}" max="${MAX_CUTSCENE_REPEAT_MINUTES}" step="1" value="${escapeValue(repeat.everyMinutes)}"></label>` : ''}
        <div class="admin-form-hint">Any of these moments plays it, once per player unless it can play again. Players don't get one for something they did before it went live, but one that can play again reaches them the next time they do it.</div>
      </fieldset>`;
  }

  private triggerHtml(trigger: CutsceneTrigger, i: number): string {
    const info = CUTSCENE_TRIGGER_INFO[trigger.kind];
    const kinds = Object.entries(CUTSCENE_TRIGGER_INFO).map(([kind, { label }]): Choice => [kind, label]);
    const classes: Choice[] = [['', 'Any class'], ...ALL_CLASS_NAMES.map((name): Choice => [name, name])];
    return `
      <div class="cs-entry">
        <div class="cs-entry-row">
          <select data-trigger-kind="${i}" aria-label="Moment ${i + 1}">${kinds.map(kind => option(kind, trigger.kind)).join('')}</select>
          ${this.button('remove-trigger', '×', { index: i, danger: true, name: `Remove moment ${i + 1}` })}
        </div>
        ${info?.target ? `<select data-path="triggers.${i}.${info.target.field}" aria-label="Which ${info.target.type}">${targetOptions(this.targetsOf(info.target.type), triggerTargetId(trigger))}</select>` : ''}
        ${trigger.kind === 'class_chosen' ? `<select data-path="triggers.${i}.className" data-as="optional" aria-label="Which class">${classes.map(c => option(c, trigger.className ?? '')).join('')}</select>` : ''}
        ${trigger.kind === 'dungeon_floor' ? `<label class="admin-form-fullrow">Floor (1 = entering)<input type="number" data-path="triggers.${i}.floor" data-as="number" min="1" step="1" value="${escapeValue(trigger.floor)}"></label>` : ''}
        ${trigger.kind === 'reach_level' ? `<label class="admin-form-fullrow">Level<input type="number" data-path="triggers.${i}.level" data-as="number" min="2" step="1" value="${escapeValue(trigger.level)}"></label>` : ''}
        <div class="admin-form-hint">${escapeHtml(info?.when ?? '')}</div>
        ${this.problemsHtml(`trigger.${i}`)}
      </div>`;
  }

  private castHtml(): string {
    const { cast } = this.scene;
    return `
      <fieldset class="admin-form-fieldset">
        <legend>Cast</legend>
        ${cast.map((actor, i) => `
          <div class="cs-entry">
            <div class="cs-entry-row">
              <input type="text" data-path="cast.${i}.name" maxlength="${MAX_CUTSCENE_ACTOR_NAME}" value="${escapeValue(actor.name)}" placeholder="Name" aria-label="Name of cast member ${i + 1}">
              ${this.button('remove-actor', '×', { index: i, danger: true, name: `Remove ${actor.name || `cast member ${i + 1}`}` })}
            </div>
            ${this.artHtml(`cast.${i}.portrait`, actor.portrait, true)}
            ${actor.portrait.kind === 'player' ? '<div class="admin-form-hint">Shows the name of whoever is watching instead of this one.</div>' : ''}
            ${this.problemsHtml(`cast.${i}`)}
          </div>`).join('') || '<div class="admin-form-hint">Nobody yet. Lines without a speaker are narration.</div>'}
        ${this.button('add-actor', '+ Person', { disabled: cast.length >= MAX_CUTSCENE_CAST })}
      </fieldset>`;
  }

  private artHtml(path: string, art: CutsceneArt, allowPlayer: boolean): string {
    const kinds: CutsceneArt['kind'][] = [...CUTSCENE_ART_KINDS, ...(allowPlayer ? ['player' as const] : [])];
    const kind = `<select data-art-kind="${path}" aria-label="Kind of picture">${kinds.map(k => option([k, ART_LABELS[k]], art.kind)).join('')}</select>`;
    if (art.kind === 'player') return kind;
    const targets = this.artTargets(art.kind);
    if (targets) return `${kind}<select data-path="${path}.id" aria-label="Which picture">${targetOptions(targets, art.id)}</select>`;
    const list = `cs-ids-${path.replace(/\./g, '-')}`;
    return `${kind}
      <input type="text" data-path="${path}.id" data-picture-id maxlength="128" value="${escapeValue(art.id)}" list="${list}" placeholder="Picture id, such as harbor-sky" aria-label="Picture id">
      <datalist id="${list}">${this.knownPictureIds().map(id => option([id, id], '')).join('')}</datalist>
      <div data-upload-slot="${path}.id">${this.uploadHtml(`${path}.id`, art.id)}</div>`;
  }

  private uploadHtml(path: string, id: string): string {
    if (this.opts.readOnly) return '';
    const prefix = `cs-art-${path.replace(/\./g, '-')}`;
    return `<details class="cs-upload" data-upload="${escapeHtml(id)}" data-prefix="${prefix}">
        <summary>Picture file</summary>
        ${id ? renderArtworkSection({ kind: 'cutscene', id, idPrefix: prefix }) : '<div class="admin-form-hint">Type the picture\'s id first.</div>'}
        <div class="admin-form-hint">PNG, up to 512 KB. It is live at once, in every version that uses this id, so give a changed picture a new id. Anyone who guesses the id can open it.</div>
      </details>`;
  }

  private knownPictureIds(): string[] {
    const scenes = [...Object.values(this.opts.content.cutscenes ?? {}), this.scene];
    const ids = scenes.flatMap(scene => cutsceneArts(scene)).flatMap(art => (art.kind === 'cutscene' && art.id ? [art.id] : []));
    return [...new Set(ids)].sort();
  }

  private stepsHtml(): string {
    const { steps } = this.scene;
    const kinds = Object.entries(CUTSCENE_STEP_INFO).map(([kind, { label }]): Choice => [kind, label]);
    const rows = steps.map((step, i) => {
      const selected = step.id === this.selected;
      return `
        <li class="cs-step${selected ? ' is-selected' : ''}">
          <button type="button" class="cs-step-head" data-act="select-step" data-index="${i}" aria-expanded="${selected}">
            <span class="cs-step-icon" aria-hidden="true">${STEP_ICONS[step.kind] ?? '?'}</span>
            <span class="cs-step-kind">${i + 1}. ${escapeHtml(CUTSCENE_STEP_INFO[step.kind]?.label ?? String(step.kind))}</span>
            <span class="cs-step-summary" data-summary="${i}"></span>
          </button>
          ${this.problemsHtml(`step.${i}`)}
          ${selected ? `<div class="cs-step-fields">${this.stepFieldsHtml(step, i)}
            <div class="admin-form-row">
              ${this.button('step-up', '↑', { index: i, disabled: i === 0, name: 'Move up' })}
              ${this.button('step-down', '↓', { index: i, disabled: i === steps.length - 1, name: 'Move down' })}
              ${this.button('copy-step', 'Duplicate', { index: i, disabled: steps.length >= MAX_CUTSCENE_STEPS })}
              ${this.button('remove-step', 'Delete', { index: i, danger: true })}
            </div></div>` : ''}
        </li>`;
    }).join('');
    const picked = this.root.querySelector<HTMLSelectElement>('.cs-new-kind')?.value ?? 'say';
    return `
      <fieldset class="admin-form-fieldset">
        <legend>Steps</legend>
        <ol class="cs-steps">${rows}</ol>
        ${this.opts.readOnly ? '' : `<div class="admin-form-row">
          <select class="cs-new-kind" aria-label="Kind of step">${kinds.map(kind => option(kind, picked)).join('')}</select>
          ${this.button('add-step', '+ Step after this one', { disabled: steps.length >= MAX_CUTSCENE_STEPS })}
        </div>`}
      </fieldset>`;
  }

  private stepFieldsHtml(step: CutsceneStep, i: number): string {
    const path = `steps.${i}`;
    const select = (label: string, field: string, choices: readonly Choice[], value: string, optional = false): string =>
      `<label>${label}<select data-path="${path}.${field}"${optional ? ' data-as="optional"' : ''}>${choices.map(c => option(c, value)).join('')}</select></label>`;
    const number = (label: string, field: string, min: number, max: number, value: number | undefined, placeholder = ''): string =>
      `<label>${label}<input type="number" data-path="${path}.${field}" data-as="number" min="${min}" max="${max}" step="any" value="${escapeValue(value)}" placeholder="${placeholder}"></label>`;
    const seconds = (value: number | undefined, fallback: number): string => number('Seconds', 'seconds', 0, MAX_CUTSCENE_SECONDS, value, String(fallback));
    const words = (values: readonly string[]): Choice[] => values.map(value => [value, value.charAt(0).toUpperCase() + value.slice(1)]);
    const people = (none: string, value: string): Choice[] => [
      ['', none],
      ...(value && !this.scene.cast.some(actor => actor.id === value) ? [[value, 'No longer in the cast'] as Choice] : []),
      ...this.scene.cast.map((actor): Choice => [actor.id, this.actorName(actor.id)]),
    ];
    const together = step.kind === 'say' ? '' : `<label class="admin-form-checkbox cs-check"><input type="checkbox" data-path="${path}.together" data-as="flag"${step.together ? ' checked' : ''}> Start the next step at the same time</label>`;
    const grid = (...fields: string[]): string => `<div class="admin-form-grid">${fields.join('')}</div>`;

    const fields = ((): string => {
      switch (step.kind) {
        case 'backdrop': return `
          ${step.layers.map((layer, n) => `
            <div class="cs-entry">
              <div class="cs-entry-row"><strong>${n === 0 ? 'Picture at the back' : `Layer ${n + 1}, in front`}</strong>
                ${step.layers.length > 1 ? this.button('remove-layer', '×', { index: i, layer: n, danger: true, name: `Remove layer ${n + 1}` }) : ''}</div>
              ${this.artHtml(`${path}.layers.${n}.art`, layer.art, false)}
              <label class="admin-form-fullrow">Depth (0 moves with the camera, 1 stays still)<input type="number" data-path="${path}.layers.${n}.depth" data-as="number" min="0" max="1" step="any" value="${escapeValue(layer.depth)}" placeholder="0"></label>
            </div>`).join('')}
          ${this.button('add-layer', '+ Layer in front', { index: i, disabled: step.layers.length >= MAX_CUTSCENE_LAYERS })}
          <label class="admin-form-fullrow">What it shows, for screen readers<textarea rows="2" data-path="${path}.alt" data-as="optional" maxlength="${MAX_CUTSCENE_ALT}">${escapeValue(step.alt)}</textarea></label>
          ${grid(seconds(step.seconds, DEFAULT_CUTSCENE_SECONDS))}`;
        case 'camera': return grid(
          number('Across, 0 to 100', 'x', 0, 100, step.x), number('Down, 0 to 100', 'y', 0, 100, step.y),
          number(`Zoom, ${MIN_CUTSCENE_ZOOM} to ${MAX_CUTSCENE_ZOOM}`, 'zoom', MIN_CUTSCENE_ZOOM, MAX_CUTSCENE_ZOOM, step.zoom), seconds(step.seconds, DEFAULT_CUTSCENE_CAMERA_SECONDS));
        case 'fade': return grid(select('To', 'to', words(CUTSCENE_VEILS), step.to), seconds(step.seconds, DEFAULT_CUTSCENE_SECONDS));
        case 'enter': return grid(
          select('Who', 'actorId', people('Choose…', step.actorId), step.actorId), select('Where', 'at', words(CUTSCENE_PLACES), step.at),
          select('How', 'by', words(CUTSCENE_MOVES), step.by ?? 'slide', true));
        case 'leave': return grid(select('Who', 'actorId', people('Choose…', step.actorId), step.actorId), select('How', 'by', words(CUTSCENE_MOVES), step.by ?? 'slide', true));
        case 'say': return `
          ${grid(select('Who', 'actorId', people('Nobody (narration)', step.actorId ?? ''), step.actorId ?? '', true))}
          <label class="admin-form-fullrow">Line ({player} becomes the player's name)<textarea rows="4" data-path="${path}.text" maxlength="${MAX_CUTSCENE_LINE}">${escapeValue(step.text)}</textarea></label>`;
        case 'wait': return grid(seconds(step.seconds, 1));
        default: return '';
      }
    })();
    return `<div class="admin-form-hint">${escapeHtml(CUTSCENE_STEP_INFO[step.kind]?.does ?? '')}</div>${fields}${together}`;
  }
}
