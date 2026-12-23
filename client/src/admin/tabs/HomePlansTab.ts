import { HOME_COLS, HOME_PLAN_KINDS, HOME_ROWS, MAX_HOME_PLAN_DESCRIPTION, MAX_HOME_PLAN_NAME, MAX_HOME_PRICE, homePlanProblems, spotKey } from '@idle-party-rpg/shared';
import type { HomePlanDefinition, HomePlanKind, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, escapeValue, putAdmin } from '../api';
import { renderArtworkSection, wireArtworkSection } from '../components/ArtworkSection';
import { openModal } from '../components/Modal';

type HomePlansReply = { homePlans: Record<string, HomePlanDefinition> };

const KIND_LABELS: Readonly<Record<HomePlanKind, string>> = { player: 'Home for a player', guild: 'Floor for guild halls' };

const NEW_PLAN: Omit<HomePlanDefinition, 'id'> = { name: '', description: '', kind: 'player', cols: 6, rows: 4, price: 500 };

function rowHtml(plan: HomePlanDefinition, rooms: readonly WorldTileDefinition[], readOnly: boolean): string {
  const problems = homePlanProblems(plan);
  const id = escapeHtml(String(plan.id));
  const places = rooms.filter(({ homePlanIds }) => homePlanIds?.includes(plan.id)).map(({ name }) => name);
  const cells = problems.length > 0 ? `<td colspan="5">${escapeHtml(problems.join(' '))}</td>` : `
        <td>${KIND_LABELS[plan.kind]}</td>
        <td>${plan.cols} × ${plan.rows}</td>
        <td>${plan.price.toLocaleString()}</td>
        <td>${plan.requiredLevel ?? ''}</td>
        <td>${places.length > 0 ? escapeHtml(places.join(', ')) : 'No room offers it'}</td>`;
  return `
      <tr>
        <td>${escapeHtml(String(plan.name))}</td>${cells}
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button type="button" class="admin-btn admin-btn-sm hp-edit" data-id="${id}">Edit</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger hp-delete" data-id="${id}">Delete</button>
        </td>`}
      </tr>`;
}

/** Homes in the version shown. */
export class HomePlansTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const plans = Object.values(content.homePlans ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Homes <span class="admin-count-badge">${plans.length}</span></h2>
          ${readOnly ? '' : '<button type="button" class="admin-btn" id="hp-add">+ Add Home</button>'}
        </div>
        <p class="admin-form-hint">A floor players can move onto and furnish. Offer it in a room on the Map Editor: that room is its address. A floor for guild halls goes in a guild hall room, and guilds lay it with gold from their bank. Furniture is any item with the use Furniture, on the Items tab. Homes give players no bonus.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>For</th><th>Size</th><th>Gold</th><th>Level</th><th>Rooms</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${plans.map(plan => rowHtml(plan, content.world.tiles, readOnly)).join('')}</tbody>
          </table>
        </div>
      </div>`;
    container.querySelector('#hp-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.hp-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.hp-delete').forEach(btn => btn.addEventListener('click', () => void this.deletePlan(btn.dataset.id!, ctx)));
  }

  openEntry(id: string, ctx: AdminContext): void {
    const plan = ctx.getDisplayContent()?.homePlans?.[id];
    if (plan && !ctx.isReadOnly()) this.openForm(plan, ctx);
  }

  private openForm(plan: HomePlanDefinition | null, ctx: AdminContext): void {
    const shown = { ...NEW_PLAN, ...plan };
    const id = plan?.id ?? crypto.randomUUID();
    const modal = openModal({
      title: plan ? `Edit: ${escapeHtml(String(plan.name))}` : 'Add Home',
      width: '640px',
      bodyHtml: `
        <label>Name<input type="text" id="hpf-name" maxlength="${MAX_HOME_PLAN_NAME}" value="${escapeHtml(String(shown.name))}"></label>
        <label>What players read<textarea id="hpf-description" rows="2" maxlength="${MAX_HOME_PLAN_DESCRIPTION}">${escapeHtml(String(shown.description))}</textarea></label>
        <label>For<select id="hpf-kind">${HOME_PLAN_KINDS.map(kind => `<option value="${kind}"${kind === shown.kind ? ' selected' : ''}>${KIND_LABELS[kind]}</option>`).join('')}</select></label>
        <div class="admin-form-grid">
          <label>Columns<input type="number" id="hpf-cols" min="${HOME_COLS.min}" max="${HOME_COLS.max}" step="1" value="${escapeValue(shown.cols)}"></label>
          <label>Rows<input type="number" id="hpf-rows" min="${HOME_ROWS.min}" max="${HOME_ROWS.max}" step="1" value="${escapeValue(shown.rows)}"></label>
          <label>Gold (a player's, or the guild bank's)<input type="number" id="hpf-price" min="0" max="${MAX_HOME_PRICE}" step="1" value="${escapeValue(shown.price)}"></label>
          <label>Needs level, the player's or the guild's (empty: none)<input type="number" id="hpf-level" min="1" step="1" value="${escapeValue(shown.requiredLevel ?? '')}"></label>
        </div>
        <fieldset class="admin-form-fieldset">
          <legend>Blocked squares</legend>
          <div class="admin-form-hint">Tick the squares nothing fits on, such as a wall or a hearth. Furniture players have there goes back to their stored pieces.</div>
          <div id="hpf-floor"></div>
        </fieldset>
        ${plan ? renderArtworkSection({ kind: 'home-bg', id }) : '<div class="admin-form-hint">Save it first to add a picture of the floor.</div>'}
        <div class="admin-modal-actions">
          <button class="admin-btn" id="hpf-save" type="button">${plan ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="hpf-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    if (plan) wireArtworkSection(root, { kind: 'home-bg', id });
    const blocked = new Set((shown.blocked ?? []).map(spotKey));
    const floor = root.querySelector<HTMLElement>('#hpf-floor')!;
    const paint = (): void => {
      for (const box of floor.querySelectorAll('input')) {
        if (box.checked) blocked.add(box.value);
        else blocked.delete(box.value);
      }
      const size = (selector: string, { min, max }: { min: number; max: number }) =>
        Math.min(max, Math.max(min, Math.round(Number(root.querySelector<HTMLInputElement>(selector)!.value)) || min));
      floor.innerHTML = floorHtml(size('#hpf-cols', HOME_COLS), size('#hpf-rows', HOME_ROWS), blocked);
    };
    paint();
    for (const selector of ['#hpf-cols', '#hpf-rows']) root.querySelector(selector)!.addEventListener('change', paint);
    root.querySelector('#hpf-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#hpf-save')!.addEventListener('click', () => void this.save(readHomePlanForm(root, id), ctx, modal.close));
  }

  private async save(plan: HomePlanDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = homePlanProblems(plan);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const data = await putAdmin<HomePlansReply>(`/api/admin/home-plans/${encodeURIComponent(plan.id)}${ctx.versionQueryParam()}`, plan);
      ctx.patchVersionContent({ homePlans: data.homePlans });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deletePlan(id: string, ctx: AdminContext): Promise<void> {
    const plan = ctx.getDisplayContent()?.homePlans?.[id];
    if (!plan || !confirm(`Delete home "${plan.name}"? Players who live in one, and guilds that laid it, keep their furniture.`)) return;
    try {
      const data = await deleteAdmin<HomePlansReply>(`/api/admin/home-plans/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ homePlans: data.homePlans });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

function floorHtml(cols: number, rows: number, blocked: ReadonlySet<string>): string {
  const cells = Array.from({ length: cols * rows }, (_, i) => {
    const [col, row] = [i % cols, Math.floor(i / cols)];
    const key = spotKey({ col, row });
    return `<input type="checkbox" value="${key}" aria-label="Column ${col + 1}, row ${row + 1}"${blocked.has(key) ? ' checked' : ''}>`;
  });
  return `<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,28px));gap:4px">${cells.join('')}</div>`;
}

export function readHomePlanForm(root: ParentNode, id: string): HomePlanDefinition {
  const text = (selector: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!.value.trim();
  const number = (selector: string) => (text(selector) === '' ? NaN : Number(text(selector)));
  const blocked = [...root.querySelectorAll<HTMLInputElement>('#hpf-floor input:checked')].map(({ value }) => {
    const [col, row] = value.split(',').map(Number);
    return { col, row };
  });
  return {
    id, name: text('#hpf-name'), description: text('#hpf-description'), kind: text('#hpf-kind') as HomePlanKind,
    cols: number('#hpf-cols'), rows: number('#hpf-rows'), price: number('#hpf-price'),
    ...(text('#hpf-level') ? { requiredLevel: number('#hpf-level') } : {}),
    ...(blocked.length > 0 ? { blocked } : {}),
  };
}
