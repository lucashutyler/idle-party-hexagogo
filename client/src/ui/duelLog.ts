import type { CombatLineKind } from '@idle-party-rpg/shared';
import type { CombatLogFormatter } from '../combat/CombatLogFormatter';
import { LOG_FILTERS, showsLine, toggleLogFilter } from '../combat/combatLogFilter';
import type { LogFilterId } from '../combat/combatLogFilter';

const LINES_PER_PAGE = 200;

/** The log of a fight between players, with the battle log's filters, a page at a time. */
export class DuelLog {
  private filters: ReadonlySet<LogFilterId> = new Set();
  private shown = LINES_PER_PAGE;

  constructor(private readonly lines: readonly { text: string; kind: CombatLineKind }[], private readonly formatter: CombatLogFormatter) {}

  html(): string {
    const { filters } = this;
    const kinds = new Set<string>(this.lines.map(line => line.kind));
    const lines = this.lines.filter(line => showsLine(filters, { type: 'damage', kind: line.kind }));
    const chip = (id: string, label: string, on: boolean): string => `<button type="button" class="social-filter-btn${on ? ' active' : ''}" data-log-filter="${id}" aria-pressed="${on}">${label}</button>`;
    const left = lines.length - this.shown;
    return `
      <div class="war-log-filters" role="group" aria-label="Lines to show">${chip('', 'All', filters.size === 0)}${LOG_FILTERS.filter(f => kinds.has(f.id)).map(f => chip(f.id, f.label, filters.has(f.id))).join('')}</div>
      <div class="war-log">${lines.slice(0, this.shown).map(line => `<div class="log-entry damage">${this.formatter.format(line.text)}</div>`).join('')}</div>
      ${lines.length === 0 ? '<div class="ui-empty">Nothing to show.</div>' : ''}
      ${left > 0 ? `<button type="button" class="social-action-btn war-log-more">Show more (${left.toLocaleString()} ${left === 1 ? 'line' : 'lines'} left)</button>` : ''}`;
  }

  /** Whether the click was on one of its controls, so it has to be painted again. */
  click(target: Element): boolean {
    const filter = target.closest<HTMLElement>('[data-log-filter]')?.dataset.logFilter;
    if (filter !== undefined) {
      this.filters = filter === '' ? new Set() : toggleLogFilter(this.filters, filter as LogFilterId);
      this.shown = LINES_PER_PAGE;
      return true;
    }
    if (!target.closest('.war-log-more')) return false;
    this.shown += LINES_PER_PAGE;
    return true;
  }
}
