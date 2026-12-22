import {
  MAX_THEME_DESCRIPTION, MAX_THEME_NAME, THEME_BUTTONS, THEME_CHAT_SIDES, THEME_COLORS, THEME_CORNERS, themeColorIssues, themeDesignProblems, themeTextIssue,
} from '@idle-party-rpg/shared';
import type { ThemeColor, ThemeColorIssue, ThemeDesign } from '@idle-party-rpg/shared';
import { formatNumber, t, tHtml } from '../i18n';
import type { TextKey } from '../i18n/format';
import { escapeHtml } from './ItemIcon';
import { setHtml } from './render';
import { themePreviewHtml } from './themePreview';

const HEX = /^#[0-9a-f]{6}$/i;

const COLOR_LABELS = {
  background: 'theme.color.background', panel: 'theme.color.panel', text: 'theme.color.text',
  mutedText: 'theme.color.mutedText', accent: 'theme.color.accent', action: 'theme.color.action',
} as const satisfies Record<ThemeColor, TextKey>;

const CHOICES = {
  corners: { label: 'theme.corners', values: THEME_CORNERS, names: { round: 'theme.corners.round', soft: 'theme.corners.soft', square: 'theme.corners.square' } },
  buttons: { label: 'theme.buttons', values: THEME_BUTTONS, names: { raised: 'theme.buttons.raised', flat: 'theme.buttons.flat' } },
  chatSide: { label: 'theme.chatSide', values: THEME_CHAT_SIDES, names: { right: 'theme.chatSide.right', left: 'theme.chatSide.left' } },
} as const;
type ChoiceField = keyof typeof CHOICES;
type ChoiceKey = { [F in ChoiceField]: typeof CHOICES[F]['names'][keyof typeof CHOICES[F]['names']] }[ChoiceField];
const CHOICE_FIELDS = Object.keys(CHOICES) as ChoiceField[];

function issueText({ color, faint }: ThemeColorIssue): string {
  const name = t(COLOR_LABELS[color]);
  if (!faint) return t('theme.issue.light', { color: name });
  const amounts = { color: name, ratio: formatNumber(faint.ratio, { minimumFractionDigits: 1 }), needs: faint.needs };
  return faint.on === 'panels' ? t('theme.issue.faintPanels', amounts) : t('theme.issue.faintBackground', amounts);
}

function textProblem(field: string, text: string, max: number): string[] {
  const issue = themeTextIssue(text, max);
  if (!issue) return [];
  if (issue === 'long') return [t('theme.issue.long', { field, max })];
  return [t(issue === 'html' ? 'theme.issue.html' : 'theme.issue.hidden', { field })];
}

/** Why a theme being made can't be saved yet, in a player's words. */
export function themeFormProblems(design: ThemeDesign): string[] {
  const problems = design.name ? textProblem(t('theme.name'), design.name, MAX_THEME_NAME) : [t('theme.issue.name')];
  if (design.description) problems.push(...textProblem(t('theme.description.short'), design.description, MAX_THEME_DESCRIPTION));
  const malformed = THEME_COLORS.filter(color => !HEX.test(design.colors[color]));
  problems.push(...malformed.map(color => t('theme.issue.hex', { color: t(COLOR_LABELS[color]) })));
  if (malformed.length === 0) problems.push(...themeColorIssues(design.colors).map(issueText));
  return problems.length > 0 ? problems : themeDesignProblems(design);
}

function colorRow(color: ThemeColor, value: string): string {
  const label = tHtml(COLOR_LABELS[color]);
  return `
    <div class="theme-color-row">
      <label for="theme-hex-${color}">${label}</label>
      <input type="color" data-pick="${color}" value="${HEX.test(value) ? value.toLowerCase() : '#000000'}" aria-label="${tHtml('theme.color.pick', { color: t(COLOR_LABELS[color]) })}">
      <input type="text" class="social-search theme-hex" id="theme-hex-${color}" data-hex="${color}" value="${escapeHtml(value)}" maxlength="7" autocomplete="off" autocapitalize="off" spellcheck="false">
    </div>`;
}

function choiceRow(field: ChoiceField, current: string | undefined): string {
  const { label, values, names } = CHOICES[field];
  const options = values.map((value) => {
    const name = (names as Record<string, ChoiceKey>)[value];
    return `<option value="${value}"${value === (current ?? values[0]) ? ' selected' : ''}>${tHtml(name)}</option>`;
  }).join('');
  return `
    <label class="theme-choice-row"><span>${tHtml(label)}</span>
      <select class="items-sort-select" data-choice-field="${field}">${options}</select>
    </label>`;
}

export interface ThemeForm {
  /** What the fields hold, sound or not. */
  design(): ThemeDesign;
  set(design: ThemeDesign): void;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The fields of a theme with a live sample and what is wrong with it. Used in the game and in the World Manager. */
export function mountThemeForm(host: HTMLElement, initial: ThemeDesign, options: { description: boolean; onChange: (problems: string[]) => void }): ThemeForm {
  const field = <T extends HTMLElement>(selector: string): T => host.querySelector<T>(selector)!;
  /** A field that isn't shown is kept as it was. */
  let base = initial;

  const design = (): ThemeDesign => {
    const description = options.description ? oneLine(field<HTMLTextAreaElement>('.theme-description').value) : base.description;
    const next: ThemeDesign = {
      name: oneLine(field<HTMLInputElement>('.theme-name').value),
      ...(description && { description }),
      colors: Object.fromEntries(THEME_COLORS.map((color) => {
        const typed = field<HTMLInputElement>(`[data-hex="${color}"]`).value.trim().toLowerCase();
        return [color, typed.startsWith('#') ? typed : `#${typed}`];
      })) as ThemeDesign['colors'],
    };
    for (const choice of CHOICE_FIELDS) {
      const { value } = field<HTMLSelectElement>(`[data-choice-field="${choice}"]`);
      if (value !== CHOICES[choice].values[0]) Object.assign(next, { [choice]: value });
    }
    return next;
  };

  const check = (): void => {
    const now = design();
    const problems = themeFormProblems(now);
    if (THEME_COLORS.every(color => HEX.test(now.colors[color]))) setHtml(field('.theme-form-preview'), themePreviewHtml(now));
    const list = problems.map(problem => `<li>${escapeHtml(problem)}</li>`).join('');
    setHtml(field('.theme-form-problems'), list ? `<ul>${list}</ul>` : `<p>${tHtml('theme.issue.none')}</p>`);
    field('.theme-form-problems').dataset.ok = list ? '0' : '1';
    options.onChange(problems);
  };

  const draw = (from: ThemeDesign): void => {
    base = from;
    host.innerHTML = `
      <div class="theme-form">
        <label class="theme-field"><span>${tHtml('theme.name')}</span>
          <input type="text" class="social-search theme-name" maxlength="${MAX_THEME_NAME}" value="${escapeHtml(from.name)}" autocomplete="off">
        </label>
        ${options.description ? `<label class="theme-field"><span>${tHtml('theme.description')}</span>
          <textarea class="suspension-textarea theme-description" rows="2" maxlength="${MAX_THEME_DESCRIPTION}">${escapeHtml(from.description ?? '')}</textarea>
        </label>` : ''}
        <div class="theme-form-preview"></div>
        <div class="theme-form-colors" role="group" aria-label="${tHtml('theme.colors')}">${THEME_COLORS.map(color => colorRow(color, from.colors[color])).join('')}</div>
        <div class="theme-form-problems" role="status"></div>
        ${CHOICE_FIELDS.map(choice => choiceRow(choice, from[choice])).join('')}
        <p class="theme-hint">${tHtml('theme.chatSide.hint')}</p>
      </div>`;
    check();
  };

  host.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const { pick, hex } = input.dataset;
    if (pick) field<HTMLInputElement>(`[data-hex="${pick}"]`).value = input.value;
    if (hex) {
      const value = design().colors[hex as ThemeColor];
      if (HEX.test(value)) field<HTMLInputElement>(`[data-pick="${hex}"]`).value = value;
    }
    check();
  });
  draw(initial);
  return { design, set: draw };
}
