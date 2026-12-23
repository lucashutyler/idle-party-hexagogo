import { MENTORING_RULE_INFO, MENTORING_RULE_KEYS, changeGameRules } from '@idle-party-rpg/shared';
import type { GameRules, GuildLevelRules, MentoringRules } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { escapeHtml, escapeValue, putAdmin } from '../api';
import { mountGuildLevelsForm, openPerkFields } from '../components/GuildLevelsForm';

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
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Game Rules</h2></div>
        <section id="gr-mentoring-section"></section>
        <section id="gr-guild-levels-section"></section>
      </div>`;
    this.renderMentoring(container.querySelector('#gr-mentoring-section')!, ctx, content.gameRules);
    this.renderGuildLevels(container.querySelector('#gr-guild-levels-section')!, ctx, content.gameRules);
  }

  cleanup(): void {
    this.container = null;
  }

  /** A guild perk's id, from the Check list. */
  openEntry(id: string): void {
    if (this.container) openPerkFields(this.container, id);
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

  private renderMentoring(container: HTMLElement, ctx: AdminContext, rules: GameRules): void {
    const readOnly = ctx.isReadOnly();
    const disabled = readOnly ? ' disabled' : '';
    const mentoring = rules.mentoring ?? null;
    container.innerHTML = `
        <form id="gr-mentoring">
          <h3>Mentoring</h3>
          <p class="admin-form-hint">Experienced players can offer to help new ones. While they fight together, both earn extra XP. Off, players see nothing of it.</p>
          <label class="admin-form-checkbox"><input type="checkbox" id="gr-mentoring-on"${mentoring ? ' checked' : ''}${disabled}> Mentoring is on</label>
          <div class="admin-form-grid" id="gr-mentoring-fields"${mentoring ? '' : ' hidden'}>
            ${MENTORING_RULE_KEYS.map(key => fieldHtml(key, mentoring?.[key], disabled)).join('')}
          </div>
          <div id="gr-error" class="admin-map-sidebar-error" role="alert"></div>
          ${readOnly
            ? '<div class="admin-form-hint">Switch to a draft version to edit.</div>'
            : '<div class="admin-modal-actions"><button type="submit" class="admin-btn admin-btn-primary" id="gr-save">Save mentoring</button></div>'}
        </form>`;

    const on = container.querySelector<HTMLInputElement>('#gr-mentoring-on')!;
    const fields = container.querySelector<HTMLElement>('#gr-mentoring-fields')!;
    const syncFields = (): void => {
      fields.hidden = !on.checked;
      for (const input of fields.querySelectorAll('input')) input.disabled = readOnly || !on.checked;
    };
    syncFields();
    on.addEventListener('change', syncFields);
    container.querySelector('#gr-mentoring')!.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!ctx.isReadOnly()) void this.save(container, ctx, { mentoring: on.checked ? readMentoring(fields) : null });
    });
  }

  /** Each section redraws only itself, so saving one keeps what was typed in another. */
  private async put(ctx: AdminContext, patch: Record<string, unknown>): Promise<GameRules> {
    const { gameRules } = await putAdmin<{ gameRules: GameRules }>(`/api/admin/game-rules${ctx.versionQueryParam()}`, patch);
    ctx.patchVersionContent({ gameRules });
    return gameRules;
  }

  private async save(container: HTMLElement, ctx: AdminContext, patch: Record<string, unknown>): Promise<void> {
    const errorEl = container.querySelector<HTMLElement>('#gr-error')!;
    const checked = changeGameRules({}, patch);
    if ('error' in checked) { errorEl.textContent = inLabels(checked.error); return; }
    try {
      this.renderMentoring(container, ctx, await this.put(ctx, patch));
    } catch (err) {
      errorEl.textContent = err instanceof Error ? inLabels(err.message) : 'Network error';
    }
  }
}

function inLabels(text: string): string {
  return MENTORING_RULE_KEYS.reduce((shown, key) => shown.split(key).join(`"${MENTORING_RULE_INFO[key].label}"`), text);
}

function fieldHtml(key: keyof MentoringRules, value: number | undefined, disabled: string): string {
  const { label, description, min, max } = MENTORING_RULE_INFO[key];
  return `<label>${escapeHtml(label)}<input type="number" required min="${min}" max="${max}" step="1" data-rule="${key}" value="${escapeValue(value)}"${disabled}><span class="admin-form-hint">${escapeHtml(inLabels(description))} From ${min} to ${max}.</span></label>`;
}

function readMentoring(root: ParentNode): Record<string, number | null> {
  return Object.fromEntries(MENTORING_RULE_KEYS.map(key => {
    const value = root.querySelector<HTMLInputElement>(`[data-rule="${key}"]`)!.value.trim();
    return [key, value === '' ? null : Number(value)];
  }));
}
