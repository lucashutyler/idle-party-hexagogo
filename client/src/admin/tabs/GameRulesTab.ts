import { ECONOMY_RULE_INFO, GAME_RULES_KEYS, MENTORING_RULE_INFO, SOLO_HELP_FULL_LEVELS, SOLO_HELP_LAST_LEVEL, SOLO_HELP_RULE_INFO, changeGameRules, partyXpShare } from '@idle-party-rpg/shared';
import type { GameRules, GameRulesSection, GuildLevelRules, WholeRuleInfo } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { escapeHtml, escapeValue, putAdmin } from '../api';
import { mountGuildLevelsForm, openPerkFields } from '../components/GuildLevelsForm';
import { SHOP_PERCENT_FIELDS } from './ShopsTab';

/** A section that is a switch and some whole numbers. */
interface SectionForm {
  key: GameRulesSection;
  title: string;
  hint: string;
  switchLabel: string;
  info: Readonly<Record<string, WholeRuleInfo>>;
}

const FORMS: readonly SectionForm[] = [
  {
    key: 'mentoring', title: 'Mentoring', switchLabel: 'Mentoring is on', info: MENTORING_RULE_INFO,
    hint: 'Experienced players can offer to help new ones. While they fight together, both earn extra XP. Off, players see nothing of it.',
  },
  {
    key: 'economy', title: 'Economy', switchLabel: 'Set sale prices and the Market', info: ECONOMY_RULE_INFO,
    hint: 'What players get for selling their items, and how their Market works. Off, everything sells for its full value and the Market uses its usual numbers. Each shop has its own prices and markup in the Shops tab.',
  },
  {
    key: 'soloHelp', title: 'Solo help', switchLabel: 'Help lone fighters against higher levels', info: SOLO_HELP_RULE_INFO,
    hint: `How much of the level gap a lone fighter of each class is spared against monsters above their level. Full up to ${SOLO_HELP_FULL_LEVELS} levels above, none from ${SOLO_HELP_LAST_LEVEL}. Rooms only; never bosses, dungeons or parties, and hires count as a party. Monsters with no level set have no level gap, so it does nothing there. Above about 10 an Archer may earn as much alone as with a Knight. The Simulator shows no XP, so compare wins and fight length there, alone and beside a Knight: XP an hour goes roughly with wins divided by fight length, and each of two keeps ${Math.round(partyXpShare(2) * 100)}% of a fight's XP.`,
  },
];

/** World-wide numbers, one section per feature. */
export class GameRulesTab implements Tab {
  private container: HTMLElement | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    this.container = container;
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Game Rules</h2></div>
        ${readOnly ? '<div class="admin-form-hint">Switch to a draft version to edit.</div>' : ''}
        ${FORMS.map(form => formHtml(form, content.gameRules[form.key] ?? null, readOnly)).join('')}
        <section id="gr-guildLevels" class="gr-section"></section>
      </div>`;
    for (const form of FORMS) this.wire(container.querySelector<HTMLElement>(`#gr-${form.key}`)!, form, ctx);
    this.renderGuildLevels(container.querySelector<HTMLElement>('#gr-guildLevels')!, ctx, content.gameRules);
  }

  cleanup(): void {
    this.container = null;
  }

  /** A section or a guild perk's id, from the Check list. */
  openEntry(id: string): void {
    if (!this.container) return;
    if (GAME_RULES_KEYS.some(key => key === id)) this.container.querySelector(`#gr-${id}`)?.scrollIntoView();
    else openPerkFields(this.container, id);
  }

  private renderGuildLevels(section: HTMLElement, ctx: AdminContext, { guildLevels }: GameRules): void {
    mountGuildLevelsForm(section, {
      rules: guildLevels ?? null,
      readOnly: ctx.isReadOnly(),
      save: async (rules: GuildLevelRules | null) => {
        const gameRules = await this.put(ctx, { guildLevels: rules });
        this.renderGuildLevels(section, ctx, gameRules);
      },
    });
  }

  private wire(root: HTMLElement, { key }: SectionForm, ctx: AdminContext): void {
    const on = root.querySelector<HTMLInputElement>('.gr-on')!;
    const fields = root.querySelector<HTMLElement>('.gr-fields')!;
    const syncFields = (): void => {
      fields.hidden = !on.checked;
      for (const input of fields.querySelectorAll('input')) input.disabled = ctx.isReadOnly() || !on.checked;
    };
    syncFields();
    on.addEventListener('change', syncFields);
    root.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!ctx.isReadOnly()) void this.save(root, ctx, { [key]: on.checked ? readRules(fields) : null });
    });
  }

  private async put(ctx: AdminContext, patch: Record<string, unknown>): Promise<GameRules> {
    const { gameRules } = await putAdmin<{ gameRules: GameRules }>(`/api/admin/game-rules${ctx.versionQueryParam()}`, patch);
    ctx.patchVersionContent({ gameRules });
    return gameRules;
  }

  /** Doesn't repaint the tab, which would drop what was typed into the other forms. */
  private async save(root: HTMLElement, ctx: AdminContext, patch: Record<string, unknown>): Promise<void> {
    const errorEl = root.querySelector<HTMLElement>('.gr-error')!;
    const savedEl = root.querySelector<HTMLElement>('.gr-saved')!;
    savedEl.textContent = '';
    const checked = changeGameRules({}, patch);
    if ('error' in checked) { errorEl.textContent = inLabels(checked.error); return; }
    try {
      await this.put(ctx, patch);
      errorEl.textContent = '';
      savedEl.textContent = 'Saved.';
    } catch (err) {
      errorEl.textContent = err instanceof Error ? inLabels(err.message) : 'Network error';
    }
  }
}

const LABELS: readonly [string, string][] = [...FORMS.map(({ info }) => info), SHOP_PERCENT_FIELDS]
  .flatMap(info => Object.entries(info).map(([key, { label }]): [string, string] => [key, label]));

function inLabels(text: string): string {
  return LABELS.reduce((shown, [key, label]) => shown.split(key).join(`"${label}"`), text);
}

function formHtml({ key, title, hint, switchLabel, info }: SectionForm, rules: object | null, readOnly: boolean): string {
  const disabled = readOnly ? ' disabled' : '';
  const values = Object.entries(rules ?? {});
  const fields = Object.entries(info).map(([rule, { label, description, min, max, whenAbsent }]) => {
    const value = values.find(([name]) => name === rule)?.[1] as number | undefined;
    return `<label>${escapeHtml(label)}<input type="number"${whenAbsent === undefined ? ' required' : ` placeholder="${whenAbsent}"`} min="${min}" max="${max}" step="1" data-rule="${rule}" value="${escapeValue(value)}"${disabled}><span class="admin-form-hint">${escapeHtml(inLabels(description))} From ${min} to ${max}.${whenAbsent === undefined ? '' : ` Empty is ${whenAbsent}.`}</span></label>`;
  });
  return `
    <form id="gr-${key}" class="gr-section" aria-labelledby="gr-${key}-title">
      <h3 id="gr-${key}-title">${escapeHtml(title)}</h3>
      <p class="admin-form-hint">${escapeHtml(hint)}</p>
      <label class="admin-form-checkbox"><input type="checkbox" class="gr-on"${rules ? ' checked' : ''}${disabled}> ${escapeHtml(switchLabel)}</label>
      <div class="admin-form-grid gr-fields"${rules ? '' : ' hidden'}>${fields.join('')}</div>
      <div class="admin-map-sidebar-error gr-error" role="alert"></div>
      ${readOnly ? '' : `<div class="admin-modal-actions"><span class="admin-form-hint gr-saved" role="status"></span><button type="submit" class="admin-btn admin-btn-primary">Save ${escapeHtml(title.toLowerCase())}</button></div>`}
    </form>`;
}

function readRules(root: ParentNode): Record<string, number | null> {
  return Object.fromEntries([...root.querySelectorAll<HTMLInputElement>('[data-rule]')].map(({ dataset, value }) => {
    const typed = value.trim();
    return [dataset.rule!, typed === '' ? null : Number(typed)];
  }));
}
