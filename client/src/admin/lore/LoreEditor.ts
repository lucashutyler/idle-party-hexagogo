import {
  LORE_TRIGGER_INFO, MAX_LORE_ICON, MAX_LORE_KILLS, MAX_LORE_ORDER, MAX_LORE_SERIES, MAX_LORE_TEXT, MAX_LORE_TITLE, MAX_LORE_TRIGGERS,
  loreProblems, loreTargetOf,
} from '@idle-party-rpg/shared';
import type { LoreDefinition, LoreTrigger, LoreTriggerKind } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { numberOf, option, targetOptions } from '../components/TargetOptions';
import type { Choice } from '../components/TargetOptions';
import { linkTargets } from '../cutscenes/sceneLinks';
import type { LinkTarget } from '../cutscenes/sceneLinks';
import type { ContentData } from '../types';
import { missingLoreLinks } from './loreLinks';

const KINDS = Object.entries(LORE_TRIGGER_INFO).map(([kind, { label }]): Choice => [kind, label]);

export interface LoreEditorOptions {
  page: LoreDefinition;
  content: ContentData;
  readOnly: boolean;
  /** Pictures are kept by page id, so a page needs to exist first. */
  saved: boolean;
}

function newTrigger(kind: LoreTriggerKind): LoreTrigger {
  return { kind, [LORE_TRIGGER_INFO[kind].target]: '' } as unknown as LoreTrigger;
}

/** Edits a copy of one page. See docs/architecture/admin-dashboard.md → Lore. */
export class LoreEditor {
  private readonly page: LoreDefinition;
  private readonly original: string;
  private readonly targets = new Map<LoreTriggerKind, LinkTarget[]>();

  constructor(private readonly root: HTMLElement, private readonly opts: LoreEditorOptions) {
    this.page = structuredClone(opts.page);
    this.original = JSON.stringify(this.page);
    root.innerHTML = this.formHtml();
    this.renderTriggers();
    if (opts.readOnly) this.disable(root);
    else if (opts.saved) wireArtworkSection(root, { kind: 'lore', id: this.page.id });
    this.refresh();
    root.addEventListener('input', event => this.onInput(event.target as HTMLInputElement));
    root.addEventListener('change', event => this.onChange(event.target as HTMLSelectElement));
    root.addEventListener('click', event => this.onClick(event));
  }

  /** The page as edited. */
  read(): LoreDefinition {
    return structuredClone(this.page);
  }

  problems(): string[] {
    return loreProblems(this.page);
  }

  isChanged(): boolean {
    return JSON.stringify(this.page) !== this.original;
  }

  private onInput(field: HTMLInputElement): void {
    const { field: name, kills } = field.dataset;
    if (name === 'title' || name === 'text') this.page[name] = field.value;
    else if (name === 'series' || name === 'icon') this.setOptional(this.page, name, field.value.trim() || undefined);
    else if (name === 'order') this.setOptional(this.page, name, numberOf(field));
    else if (kills !== undefined) this.setOptional(this.page.triggers[Number(kills)] as { kills?: number }, 'kills', numberOf(field));
    else return;
    this.refresh();
  }

  private onChange(field: HTMLSelectElement): void {
    const { triggerKind, target } = field.dataset;
    if (triggerKind !== undefined) {
      this.page.triggers[Number(triggerKind)] = newTrigger(field.value as LoreTriggerKind);
      this.renderTriggers(`[data-trigger-kind="${triggerKind}"]`);
    } else if (target !== undefined) {
      const trigger = this.page.triggers[Number(target)];
      (trigger as unknown as Record<string, string>)[LORE_TRIGGER_INFO[trigger.kind].target] = field.value;
    } else return;
    this.refresh();
  }

  private onClick(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if (!button) return;
    const { triggers } = this.page;
    if (button.dataset.act === 'add-trigger') {
      triggers.push(newTrigger('room'));
      this.renderTriggers(`[data-trigger-kind="${triggers.length - 1}"]`);
    } else {
      triggers.splice(Number(button.dataset.index), 1);
      this.renderTriggers('[data-act="add-trigger"]');
    }
    this.refresh();
  }

  private setOptional<T, K extends keyof T>(holder: T, key: K, value: T[K] | undefined): void {
    if (value === undefined) delete holder[key];
    else holder[key] = value;
  }

  private refresh(): void {
    this.root.querySelector('[data-count]')!.textContent = `${this.page.text.length} of ${MAX_LORE_TEXT} characters`;
    const found = new Map<string, string[]>();
    const add = (key: string, message: string): void => {
      found.set(key, [...(found.get(key) ?? []), message.charAt(0).toUpperCase() + message.slice(1)]);
    };
    for (const problem of this.problems()) {
      const own = /^trigger (\d+)(?: \(\w+\))? (.+)$/s.exec(problem);
      if (own) add(own[1], own[2].replace(/^needs \w+Id\.$/, 'choose one.').replace(/^kills /, 'times defeated '));
      else add('page', this.pageProblem(problem));
    }
    for (const { index, message } of missingLoreLinks(this.opts.content, this.page)) add(String(index), message);
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-problems]')) {
      const messages = found.get(el.dataset.problems!) ?? [];
      const text = messages.join(' ');
      if (el.textContent !== text) el.textContent = text;
      el.hidden = messages.length === 0;
    }
  }

  /** A page-level problem in the words of the form. */
  private pageProblem(problem: string): string {
    if (problem.startsWith('has more than one trigger')) return 'the same thing is listed twice under "Found when".';
    if (problem.startsWith('triggers must be')) return this.page.triggers.length === 0 ? 'add at least one way to find it.' : `there can be at most ${MAX_LORE_TRIGGERS} ways to find it.`;
    return problem.replace(/^order needs a series/, 'a page number needs a series').replace(/^order /, 'page number in the series ');
  }

  private targetsOf(kind: LoreTriggerKind): LinkTarget[] {
    let list = this.targets.get(kind);
    if (!list) this.targets.set(kind, list = linkTargets(this.opts.content, kind));
    return list;
  }

  private renderTriggers(focus?: string): void {
    const el = this.root.querySelector<HTMLElement>('.lore-triggers')!;
    const { triggers } = this.page;
    el.innerHTML = triggers.map((trigger, i) => this.triggerHtml(trigger, i)).join('')
      + (this.opts.readOnly ? '' : `<button type="button" class="admin-btn admin-btn-sm" data-act="add-trigger"${triggers.length >= MAX_LORE_TRIGGERS ? ' disabled' : ''}>+ Way to find it</button>`);
    if (this.opts.readOnly) this.disable(el);
    if (focus) el.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }

  private disable(el: HTMLElement): void {
    el.querySelectorAll<HTMLElement>('input, select, textarea').forEach(field => field.setAttribute('disabled', ''));
  }

  private triggerHtml(trigger: LoreTrigger, i: number): string {
    const info = LORE_TRIGGER_INFO[trigger.kind];
    const remove = this.opts.readOnly ? ''
      : `<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-act="remove-trigger" data-index="${i}" aria-label="Remove way ${i + 1}" title="Remove way ${i + 1}">×</button>`;
    return `
      <div class="cs-entry">
        <div class="cs-entry-row">
          <select data-trigger-kind="${i}" aria-label="Way ${i + 1}">${KINDS.map(kind => option(kind, trigger.kind)).join('')}</select>
          ${remove}
        </div>
        ${info ? `<select data-target="${i}" aria-label="Which ${trigger.kind}">${targetOptions(this.targetsOf(trigger.kind), loreTargetOf(trigger) ?? '')}</select>` : ''}
        ${trigger.kind === 'monster' ? `<label class="admin-form-fullrow">Times defeated (empty = meeting it is enough)<input type="number" data-kills="${i}" min="1" max="${MAX_LORE_KILLS}" step="1" value="${escapeValue(trigger.kills)}"></label>` : ''}
        <div class="admin-form-hint">${escapeHtml(info?.when ?? '')}</div>
        <div class="cs-problem" data-problems="${i}" hidden></div>
      </div>`;
  }

  private formHtml(): string {
    const { id, title, text, series, order, icon } = this.page;
    const allSeries = [...new Set(Object.values(this.opts.content.lore ?? {}).flatMap(page => (page.series ? [page.series] : [])))].sort();
    const artwork = this.opts.readOnly ? '' : `
      <fieldset class="admin-form-fieldset">
        <legend>Picture (optional)</legend>
        ${this.opts.saved ? renderArtworkSection({ kind: 'lore', id }) : '<div class="admin-form-hint">Add the page first, then open it again to upload one.</div>'}
        <div class="admin-form-hint">PNG, up to 512 KB. It is live at once, in every version. Anyone who guesses the page's id can open it, so don't give the story away in it.</div>
      </fieldset>`;
    return `
      <div class="lore-editor">
        <div class="cs-column">
          <label class="admin-form-fullrow">Title<input type="text" data-field="title" maxlength="${MAX_LORE_TITLE}" value="${escapeValue(title)}"></label>
          <label class="admin-form-fullrow">Text (an empty line starts a new paragraph)<textarea rows="16" data-field="text" maxlength="${MAX_LORE_TEXT}">${escapeHtml(String(text ?? ''))}</textarea></label>
          <div class="admin-form-hint" data-count></div>
        </div>
        <div class="cs-column">
          <fieldset class="admin-form-fieldset">
            <legend>Found when</legend>
            <div class="admin-form-hint">Any one of these finds the page. Players who have already done it get it without a message.</div>
            <div class="lore-triggers"></div>
          </fieldset>
          <fieldset class="admin-form-fieldset">
            <legend>In the Codex</legend>
            <div class="admin-form-grid">
              <label>Series (optional)<input type="text" data-field="series" maxlength="${MAX_LORE_SERIES}" value="${escapeValue(series)}" list="lore-series"></label>
              <label>Page number in the series<input type="number" data-field="order" min="1" max="${MAX_LORE_ORDER}" step="1" value="${escapeValue(order)}"></label>
              <label>Icon (one emoji)<input type="text" data-field="icon" maxlength="${MAX_LORE_ICON}" value="${escapeValue(icon)}" placeholder="📜"></label>
            </div>
            <datalist id="lore-series">${allSeries.map(name => `<option value="${escapeHtml(name)}"></option>`).join('')}</datalist>
            <div class="admin-form-hint">Pages of one series are listed together. Players see the page number, so a gap tells them they have missed a page.</div>
          </fieldset>
          ${artwork}
        </div>
      </div>
      <div class="admin-warn-box cs-problems" data-problems="page" role="status" hidden></div>`;
  }
}
