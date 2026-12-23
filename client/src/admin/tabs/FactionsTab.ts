import {
  MAX_FACTION_DESCRIPTION, MAX_FACTION_NAME, MAX_FACTION_TIERS, MAX_FACTION_TIER_NAME, MAX_STANDING, factionProblems, shopGates,
} from '@idle-party-rpg/shared';
import type { FactionDefinition, FactionOpponent, FactionTier, QuestDefinition, ShopDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { LinkTarget } from '../cutscenes/sceneLinks';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, escapeValue, putAdmin } from '../api';
import { byName, factionTargets } from '../components/FactionFields';
import { openModal } from '../components/Modal';
import { targetOptions } from '../components/TargetOptions';

type FactionsReply = { factions: Record<string, FactionDefinition> };

const NEW_FACTION: Omit<FactionDefinition, 'id'> = {
  name: '', description: '', min: -1000, max: 1000, killFloor: -300, killCap: 400,
  tiers: [{ name: '', at: -1000 }, { name: '', at: 0 }, { name: '', at: 500 }],
};

const NUMBER_FIELDS = {
  min: { label: 'Lowest standing', hint: '0 or less.' },
  max: { label: 'Highest standing', hint: '0 or more.' },
  killFloor: { label: 'Kills lower it to', hint: 'Only quests take it below this.' },
  killCap: { label: 'Kills raise it to', hint: 'Only quests take it above this.' },
} as const;
const NUMBER_KEYS = Object.keys(NUMBER_FIELDS) as (keyof typeof NUMBER_FIELDS)[];

function rowHtml(faction: FactionDefinition, factions: Record<string, FactionDefinition>, readOnly: boolean): string {
  const problems = factionProblems(faction);
  const id = escapeHtml(String(faction.id));
  const cells = problems.length > 0 ? `<td colspan="2">${escapeHtml(problems.join(' '))}</td>` : `
        <td>${faction.tiers.map(({ name, at }) => `<div>${escapeHtml(`${name}: from ${at.toLocaleString()}`)}</div>`).join('')}</td>
        <td>${(faction.opposes ?? []).map(({ factionId, percent }) => `<div>${escapeHtml(`${factions[factionId]?.name ?? factionId} (${percent}%)`)}</div>`).join('')}</td>`;
  return `
      <tr>
        <td>${escapeHtml(String(faction.icon ?? ''))}</td>
        <td>${escapeHtml(String(faction.name))}</td>${cells}
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button type="button" class="admin-btn admin-btn-sm fa-edit" data-id="${id}">Edit</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger fa-delete" data-id="${id}">Delete</button>
        </td>`}
      </tr>`;
}

/** Gates count tiers from the bottom, so a changed list can leave one asking for a different standing. One line for each such tier. */
export function movedGates(before: FactionDefinition, after: FactionDefinition, quests: readonly QuestDefinition[], shops: readonly ShopDefinition[]): string[] {
  const gates = [
    ...quests.flatMap(({ name, requiredReputation: required }) => (required ? [{ name, required }] : [])),
    ...shops.flatMap(shop => shopGates(shop).map(({ required }) => ({ name: shop.name, required }))),
  ].filter(({ required }) => required.factionId === before.id);
  return (before.tiers ?? []).flatMap((was, tier) => {
    const now = after.tiers[tier];
    const names = [...new Set(gates.filter(({ required }) => required.tier === tier).map(({ name }) => name))];
    if (!now || now.at === was.at || names.length === 0) return [];
    return [`"${was.name}" from ${was.at.toLocaleString()} becomes "${now.name}" from ${now.at.toLocaleString()}: ${names.join(', ')}`];
  });
}

/** Factions in the version shown. */
export class FactionsTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const all = content.factions ?? {};
    const factions = Object.values(all).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Factions <span class="admin-count-badge">${factions.length}</span></h2>
          ${readOnly ? '' : '<button type="button" class="admin-btn" id="fa-add">+ Add Faction</button>'}
        </div>
        <p class="admin-form-hint">Each player's standing with a faction starts at 0. Monsters and quest rewards change it, and quests and shops can ask for a tier. Set those on the Monsters, Quests and Shops tabs. Players see a faction once their standing with it first moves.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th></th><th>Name</th><th>Tiers</th><th>Rivals</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${factions.map(faction => rowHtml(faction, all, readOnly)).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#fa-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.fa-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.fa-delete').forEach(btn => btn.addEventListener('click', () => void this.deleteFaction(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const faction = ctx.getDisplayContent()?.factions?.[id];
    if (faction && !ctx.isReadOnly()) this.openForm(faction, ctx);
  }

  private openForm(faction: FactionDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const shown = { ...NEW_FACTION, ...faction };
    const titles: LinkTarget[] = Object.values(content.cosmetics ?? {}).filter(({ kind }) => kind === 'title').sort(byName).map(({ id, name }) => ({ id, label: name }));
    const rivals = factionTargets(content.factions).filter(({ id }) => id !== faction?.id);
    const modal = openModal({
      title: faction ? `Edit: ${escapeHtml(String(faction.name))}` : 'Add Faction',
      width: '720px',
      bodyHtml: `
        <div class="admin-form-grid">
          <label>Name<input type="text" id="faf-name" maxlength="${MAX_FACTION_NAME}" value="${escapeHtml(String(shown.name))}"></label>
          <label>Icon (emoji)<input type="text" id="faf-icon" value="${escapeHtml(String(shown.icon ?? ''))}"></label>
        </div>
        <label>What players read<textarea id="faf-description" rows="2" maxlength="${MAX_FACTION_DESCRIPTION}">${escapeHtml(String(shown.description))}</textarea></label>
        <fieldset class="admin-form-fieldset">
          <legend>Limits</legend>
          <div class="admin-form-grid">${NUMBER_KEYS.map(key =>
            `<label>${NUMBER_FIELDS[key].label}<input type="number" id="faf-${key}" step="1" min="${-MAX_STANDING}" max="${MAX_STANDING}" value="${escapeValue(shown[key])}"><span class="admin-form-hint">${NUMBER_FIELDS[key].hint}</span></label>`).join('')}
          </div>
          <div class="admin-form-hint">The game fights day and night, so kills alone should not reach the best tiers.</div>
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Tiers</legend>
          <div class="admin-form-hint">Lowest first. The first starts at the lowest standing, and one should start at 0, where every player begins. A title is given for keeps on reaching the tier. Quests and shops count tiers from the bottom, so adding or removing one can change what they ask for. Saving lists any that would.</div>
          <div id="faf-tiers">${(shown.tiers ?? []).map(tier => tierHtml(tier, titles)).join('')}</div>
          <button type="button" class="admin-btn admin-btn-sm" id="faf-add-tier">+ Add tier</button>
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Rivals</legend>
          <div class="admin-form-hint">When a player gains standing with this faction, they lose this percent of it with the rival. Set it on both for a feud.</div>
          <div id="faf-rivals">${(shown.opposes ?? []).map(rival => rivalHtml(rival, rivals)).join('')}</div>
          <button type="button" class="admin-btn admin-btn-sm" id="faf-add-rival">+ Add rival</button>
        </fieldset>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="faf-save" type="button">${faction ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="faf-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    const tiers = root.querySelector('#faf-tiers')!;
    root.addEventListener('click', ({ target }) => {
      const button = target as HTMLElement;
      if (button.closest('.fa-remove')) button.closest('.fa-row')?.remove();
      else if (button.id === 'faf-add-rival') root.querySelector('#faf-rivals')!.insertAdjacentHTML('beforeend', rivalHtml({ factionId: '', percent: 50 }, rivals));
      else if (button.id === 'faf-add-tier' && tiers.children.length < MAX_FACTION_TIERS) tiers.insertAdjacentHTML('beforeend', tierHtml({ name: '' }, titles));
    });
    root.querySelector('#faf-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#faf-save')!.addEventListener('click', () => void this.save(readFactionForm(root, faction?.id ?? crypto.randomUUID()), faction, ctx, modal.close));
  }

  private async save(faction: FactionDefinition, before: FactionDefinition | null, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = factionProblems(faction);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    const { quests = {}, shops = {} } = ctx.getDisplayContent() ?? {};
    const moved = before ? movedGates(before, faction, Object.values(quests), Object.values(shops)) : [];
    if (moved.length > 0 && !confirm(`These quests and shops would ask for a different standing:\n${moved.join('\n')}\nSave anyway?`)) return;
    try {
      const data = await putAdmin<FactionsReply>(`/api/admin/factions/${encodeURIComponent(faction.id)}${ctx.versionQueryParam()}`, faction);
      ctx.patchVersionContent({ factions: data.factions });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteFaction(id: string, ctx: AdminContext): Promise<void> {
    const faction = ctx.getDisplayContent()?.factions?.[id];
    if (!faction || !confirm(`Delete faction "${faction.name}"? Players keep their standing with it, unseen, in case it comes back.`)) return;
    try {
      const data = await deleteAdmin<FactionsReply>(`/api/admin/factions/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ factions: data.factions });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

const removeButton = '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger fa-remove" aria-label="Remove">×</button>';

function tierHtml({ name, at, cosmeticId }: Partial<FactionTier>, titles: readonly LinkTarget[]): string {
  return `
            <div class="admin-form-row fa-row fa-tier">
              <label>Name<input type="text" class="fa-tier-name" maxlength="${MAX_FACTION_TIER_NAME}" value="${escapeHtml(String(name ?? ''))}"></label>
              <label>Starts at<input type="number" class="fa-tier-at" step="1" value="${escapeValue(at)}"></label>
              <label>Title<select class="fa-tier-title">${targetOptions(titles, cosmeticId ?? '')}</select></label>
              ${removeButton}
            </div>`;
}

function rivalHtml({ factionId, percent }: FactionOpponent, rivals: readonly LinkTarget[]): string {
  return `
            <div class="admin-form-row fa-row fa-rival">
              <label>Faction<select class="fa-rival-id">${targetOptions(rivals, factionId)}</select></label>
              <label>Percent<input type="number" class="fa-rival-percent" min="1" max="100" step="1" value="${escapeValue(percent)}"></label>
              ${removeButton}
            </div>`;
}

export function readFactionForm(root: ParentNode, id: string): FactionDefinition {
  const text = (parent: ParentNode, selector: string): string => parent.querySelector<HTMLInputElement>(selector)!.value.trim();
  const number = (parent: ParentNode, selector: string): number => (text(parent, selector) === '' ? NaN : Number(text(parent, selector)));
  const icon = text(root, '#faf-icon');
  const opposes = [...root.querySelectorAll('.fa-rival')].map(row => ({ factionId: text(row, '.fa-rival-id'), percent: number(row, '.fa-rival-percent') })).filter(({ factionId }) => factionId);
  return {
    id, name: text(root, '#faf-name'), description: text(root, '#faf-description'), ...(icon ? { icon } : {}),
    min: number(root, '#faf-min'), max: number(root, '#faf-max'), killFloor: number(root, '#faf-killFloor'), killCap: number(root, '#faf-killCap'),
    tiers: [...root.querySelectorAll('.fa-tier')].map((row) => {
      const cosmeticId = text(row, '.fa-tier-title');
      return { name: text(row, '.fa-tier-name'), at: number(row, '.fa-tier-at'), ...(cosmeticId ? { cosmeticId } : {}) };
    }),
    ...(opposes.length > 0 ? { opposes } : {}),
  };
}
