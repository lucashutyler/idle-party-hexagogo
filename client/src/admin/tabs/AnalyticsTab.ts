import { ANALYTICS_RANGES } from '@idle-party-rpg/shared';
import type { AnalyticsRange, AnalyticsReport, OutcomeReport } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, putAdmin } from '../api';
import type { Choice } from '../analytics/charts';
import { classXpHtml, defaultOutcomeChoices, defaultSort, fightsHtml, itemsHtml, totalsHtml } from '../analytics/outcomeViews';
import type { OutcomeChoices } from '../analytics/outcomeViews';
import { goldHtml, groupsHtml, skillsHtml } from '../analytics/liveViews';
import { pricesHtml } from '../analytics/pricesView';
import { defaultHoursChoices } from '../analytics/hoursView';
import type { HoursChoices } from '../analytics/hoursView';
import { analyticsReportHtml } from '../analytics/peopleView';

const DEFAULT_RANGE: AnalyticsRange = 30;
const PLAYER_FILTER = 'player-';

const VIEWS = {
  people: 'Players',
  totals: 'Game totals',
  xp: 'XP by class',
  fights: 'Lost fights',
  items: 'Items',
  gold: 'Gold',
  prices: 'Market prices',
  skills: 'Skills',
  groups: 'Parties',
} as const;
type ViewId = keyof typeof VIEWS;

const OUTCOME_VIEWS: Record<Exclude<ViewId, 'people'>, (report: OutcomeReport, choices: OutcomeChoices) => string> = {
  totals: totalsHtml,
  xp: classXpHtml,
  fights: fightsHtml,
  items: itemsHtml,
  gold: goldHtml,
  prices: pricesHtml,
  skills: skillsHtml,
  groups: groupsHtml,
};

export class AnalyticsTab implements Tab {
  private view: ViewId = 'people';
  private range: AnalyticsRange = DEFAULT_RANGE;
  private includeStaff = false;
  private playerFilter: Record<string, string> = {};
  private choices: OutcomeChoices & HoursChoices = { ...defaultOutcomeChoices(), ...defaultHoursChoices() };
  private people: AnalyticsReport | null = null;
  private outcomes: OutcomeReport | null = null;
  private quests: Choice[] = [];
  private root: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private tip: HTMLElement | null = null;
  private requestId = 0;

  render(container: HTMLElement, ctx?: AdminContext): void {
    this.cleanup();
    this.quests = Object.values(ctx?.getDisplayContent()?.quests ?? {})
      .map(quest => ({ value: quest.id, label: quest.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Analytics</h2></div>
        <div class="analytics-filters">
          <div class="analytics-ranges" role="group" aria-label="Report">
            ${Object.entries(VIEWS).map(([id, label]) => `<button type="button" class="admin-btn admin-btn-sm" data-view="${id}">${label}</button>`).join('')}
          </div>
          <div class="analytics-ranges" role="group" aria-label="Date range">
            ${ANALYTICS_RANGES.map(days => `<button type="button" class="admin-btn admin-btn-sm" data-range="${days}">Last ${days} days</button>`).join('')}
          </div>
          <label class="analytics-staff" data-staff><input type="checkbox" ${this.includeStaff ? 'checked' : ''}> Include admins</label>
        </div>
        <div class="analytics-body" aria-live="polite"><div class="admin-page-empty">Loading…</div></div>
      </div>
    `;
    this.root = container;
    this.body = container.querySelector('.analytics-body');
    container.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
      button.addEventListener('click', () => {
        this.view = button.dataset.view as ViewId;
        void this.load();
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(button => {
      button.addEventListener('click', () => {
        this.range = Number(button.dataset.range) as AnalyticsRange;
        void this.load();
      });
    });
    container.querySelector<HTMLInputElement>('[data-staff] input')!.addEventListener('change', (e) => {
      this.includeStaff = (e.target as HTMLInputElement).checked;
      void this.load();
    });
    this.body!.addEventListener('change', e => this.onControl(e.target as HTMLElement));
    this.body!.addEventListener('click', e => this.onSort((e.target as Element).closest<HTMLElement>('[data-sort-table]')));
    this.wireTips(this.body!);
    void this.load();
  }

  cleanup(): void {
    this.requestId++;
    this.root = null;
    this.body = null;
    this.tip?.remove();
    this.tip = null;
  }

  private onControl(control: HTMLElement): void {
    const name = control.dataset.control;
    if (!name) return;
    const value = (control as HTMLSelectElement).value;
    if (name === 'tutorial-quest') {
      void this.saveTutorialQuest(value || null);
    } else if (name.startsWith(PLAYER_FILTER)) {
      this.playerFilter = { ...this.playerFilter, [name.slice(PLAYER_FILTER.length)]: value };
      void this.load();
    } else {
      this.choices = { ...this.choices, [name]: name === 'ignoredOnly' ? (control as HTMLInputElement).checked : value };
      this.paint();
    }
  }

  private onSort(heading: HTMLElement | null): void {
    const { sortTable, sortKey } = heading?.dataset ?? {};
    if (!sortTable || !sortKey) return;
    const now = this.choices.sorts[sortTable] ?? defaultSort(sortTable);
    const sort = { key: sortKey, down: now.key === sortKey ? !now.down : sortKey !== 'label' };
    this.choices = { ...this.choices, sorts: { ...this.choices.sorts, [sortTable]: sort } };
    this.paint();
  }

  private async saveTutorialQuest(questId: string | null): Promise<void> {
    try {
      await putAdmin('/api/admin/analytics/tutorial-quest', { questId });
    } catch (err) {
      alert(err instanceof Error ? err.message : 'The quest could not be saved.');
    }
    await this.load();
  }

  private async load(): Promise<void> {
    const body = this.body;
    if (!body) return;
    const request = ++this.requestId;
    this.syncButtons();
    body.classList.add('loading');
    try {
      if (this.view === 'people') {
        const query = new URLSearchParams({ days: String(this.range), ...(this.includeStaff ? { staff: '1' } : {}) });
        for (const [name, value] of Object.entries(this.playerFilter)) if (value) query.set(name, value);
        const report = await fetchAdmin<AnalyticsReport>(`/api/admin/analytics?${query}`);
        if (request !== this.requestId) return;
        this.people = report;
      } else {
        const report = await fetchAdmin<OutcomeReport>(`/api/admin/analytics/outcomes?days=${this.range}`);
        if (request !== this.requestId) return;
        this.outcomes = report;
      }
      this.paint();
    } catch (err) {
      if (request !== this.requestId) return;
      body.innerHTML = `<div class="admin-page-empty">The report could not be loaded. ${escapeHtml(err instanceof Error ? err.message : '')}</div>`;
    }
    body.classList.remove('loading');
  }

  private syncButtons(): void {
    const mark = (selector: string, isOn: (button: HTMLElement) => boolean): void => {
      this.root?.querySelectorAll<HTMLElement>(selector).forEach(button => {
        const on = isOn(button);
        button.classList.toggle('admin-btn-secondary', !on);
        button.setAttribute('aria-pressed', String(on));
      });
    };
    mark('[data-range]', button => Number(button.dataset.range) === this.range);
    mark('[data-view]', button => button.dataset.view === this.view);
    const staff = this.root?.querySelector<HTMLElement>('[data-staff]');
    if (staff) staff.style.display = this.view === 'people' ? '' : 'none';
  }

  private paint(): void {
    const body = this.body;
    if (!body) return;
    const focused = body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.control : undefined;
    if (this.view === 'people') {
      if (this.people) body.innerHTML = analyticsReportHtml(this.people, this.quests, this.choices);
    } else if (this.outcomes) {
      body.innerHTML = OUTCOME_VIEWS[this.view](this.outcomes, this.choices);
    }
    if (focused) [...body.querySelectorAll<HTMLElement>('[data-control]')].find(control => control.dataset.control === focused)?.focus();
    this.hideTip();
  }

  private wireTips(root: HTMLElement): void {
    const show = (e: Event): void => {
      const mark = (e.target as Element).closest<HTMLElement>('[data-tip]');
      if (!mark) { this.hideTip(); return; }
      if (!this.tip) {
        this.tip = document.createElement('div');
        this.tip.className = 'analytics-tip';
        document.body.appendChild(this.tip);
      }
      this.tip.hidden = false;
      this.tip.textContent = mark.dataset.tip!;
      const box = mark.getBoundingClientRect();
      const tip = this.tip.getBoundingClientRect();
      const left = box.left + box.width / 2 - tip.width / 2;
      this.tip.style.left = `${Math.max(8, Math.min(left, window.innerWidth - tip.width - 8))}px`;
      this.tip.style.top = `${Math.max(8, box.top - tip.height - 6)}px`;
    };
    root.addEventListener('pointerover', show);
    root.addEventListener('focusin', show);
    root.addEventListener('pointerleave', () => this.hideTip());
    root.addEventListener('focusout', () => this.hideTip());
  }

  private hideTip(): void {
    if (this.tip) this.tip.hidden = true;
  }
}
