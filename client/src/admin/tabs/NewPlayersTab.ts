import { WORLD_SETTING_LIMITS, worldSettingsProblem } from '@idle-party-rpg/shared';
import type { WorldPlacesCount, WorldPlacesReport, WorldSettings } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type { InviteListData } from '../types';
import { deleteAdmin, escapeHtml, escapeValue, fetchAdmin, postAdmin, putAdmin } from '../api';

const COUNT_FORMAT = new Intl.NumberFormat('en-US');

export function placesText({ taken, cap }: Pick<WorldPlacesCount, 'taken' | 'cap'>): string {
  return `${COUNT_FORMAT.format(taken)} / ${cap === null ? 'no limit' : COUNT_FORMAT.format(cap)}`;
}

/** How full the world is, its limit, and the addresses that may come in anyway. */
export class NewPlayersTab implements Tab {
  private root: HTMLElement | null = null;
  private report: WorldPlacesReport | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    this.root = container;
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>New players</h2></div>
        <section class="admin-page-section" data-places aria-label="Places in this world"><p class="admin-muted" role="status">Loading…</p></section>
        <section class="admin-page-section" data-limit aria-label="Limit"></section>
        <section class="admin-page-section" data-invites aria-label="Invite list"></section>
      </div>`;
    void this.load(ctx);
  }

  cleanup(): void {
    this.root = null;
  }

  private async load(ctx: AdminContext): Promise<void> {
    const root = this.root;
    try {
      const [report, invites] = await Promise.all([
        fetchAdmin<WorldPlacesReport>('/api/admin/world-places'),
        fetchAdmin<InviteListData>('/api/admin/invite-list'),
      ]);
      if (!root || this.root !== root) return;
      this.paintPlaces(root, report);
      this.paintLimit(root, report, !!ctx.me?.isSuperAdmin);
      this.paintInvites(root, invites.emails);
    } catch (err) {
      const status = root?.querySelector('[data-places] [role="status"]');
      if (status) status.textContent = `Could not load this page. ${err instanceof Error ? err.message : ''}`;
    }
  }

  private paintPlaces(root: HTMLElement, report: WorldPlacesReport): void {
    this.report = report;
    root.querySelector('[data-places]')!.innerHTML = placesHtml(report);
    root.querySelector('[data-invites-why]')?.replaceChildren(inviteListUse(report));
  }

  private paintLimit(root: HTMLElement, { settings }: WorldPlacesReport, canEdit: boolean): void {
    const section = root.querySelector<HTMLElement>('[data-limit]')!;
    const disabled = canEdit ? '' : ' disabled';
    const { playerCap, activeDays } = WORLD_SETTING_LIMITS;
    section.innerHTML = `
      <h3>Limit</h3>
      <form novalidate>
        <div class="admin-form-grid">
          <label>Most players<input type="number" name="playerCap" min="${playerCap.min}" max="${playerCap.max}" step="1" placeholder="No limit" value="${escapeValue(settings.playerCap)}"${disabled}><span class="admin-form-hint">Empty is no limit.</span></label>
          <label>Days a place is held<input type="number" name="activeDays" min="${activeDays.min}" max="${activeDays.max}" step="1" value="${settings.activeDays}"${disabled}><span class="admin-form-hint">A character nobody has played for this long gives up its place. Its player can still come back at any time.</span></label>
        </div>
        <div class="admin-map-sidebar-error" role="alert"></div>
        ${canEdit ? '<div class="admin-modal-actions"><span class="admin-form-hint" role="status"></span><button type="submit" class="admin-btn admin-btn-primary">Save limit</button></div>' : '<p class="admin-form-hint">Only super admins can change this.</p>'}
      </form>`;
    const form = section.querySelector('form')!;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (canEdit) void this.saveLimit(root, form);
    });
  }

  private async saveLimit(root: HTMLElement, form: HTMLFormElement): Promise<void> {
    const error = form.querySelector('[role="alert"]')!;
    const status = form.querySelector('[role="status"]')!;
    // A number field reads as empty when its text isn't a number.
    const typed = (name: keyof WorldSettings): number | null => {
      const { validity, value } = form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      if (validity.badInput) return NaN;
      return value.trim() === '' ? null : Number(value);
    };
    const settings: WorldSettings = { playerCap: typed('playerCap'), activeDays: typed('activeDays') ?? NaN };
    status.textContent = '';
    error.textContent = worldSettingsProblem(settings) ?? '';
    if (error.textContent) return;
    try {
      this.paintPlaces(root, await putAdmin<WorldPlacesReport>('/api/admin/world-places', settings));
      status.textContent = 'Saved.';
    } catch (err) {
      error.textContent = err instanceof Error ? err.message : 'Could not save.';
    }
  }

  private paintInvites(root: HTMLElement, emails: readonly string[]): void {
    const rows = emails.map(email => `
      <tr>
        <td>${escapeHtml(email)}</td>
        <td><button class="admin-btn admin-btn-sm admin-btn-danger invite-remove-btn" data-email="${escapeHtml(email)}" aria-label="Remove ${escapeHtml(email)}">Remove</button></td>
      </tr>`).join('');
    const section = root.querySelector<HTMLElement>('[data-invites]')!;
    section.innerHTML = `
      <h3>Invite list <span class="admin-count-badge">${emails.length}</span></h3>
      <p class="admin-form-hint" data-invites-why>${this.report ? escapeHtml(inviteListUse(this.report)) : ''}</p>
      <div class="admin-filter-bar">
        <input type="email" id="invite-email-input" aria-label="Email to invite" placeholder="player@example.com">
        <button class="admin-btn admin-btn-primary" id="invite-add-btn">Add</button>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Email</th><th>Action</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="2"><em>No emails added yet</em></td></tr>'}</tbody>
        </table>
      </div>`;

    const input = section.querySelector<HTMLInputElement>('#invite-email-input')!;
    const change = async (send: () => Promise<{ emails: string[] }>, failed: string): Promise<void> => {
      try {
        const { emails: now } = await send();
        if (this.root === root) this.paintInvites(root, now);
      } catch (err) {
        alert(err instanceof Error ? err.message : failed);
      }
    };
    const add = (): void => {
      const email = input.value.trim();
      if (email) void change(() => postAdmin('/api/admin/invite-list', { email }), 'Failed to add email');
    };
    section.querySelector('#invite-add-btn')!.addEventListener('click', add);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    section.querySelectorAll<HTMLButtonElement>('.invite-remove-btn').forEach(button => button.addEventListener('click', () => {
      const email = button.dataset.email!;
      if (!confirm(`Remove ${email} from the invite list?`)) return;
      void change(() => deleteAdmin(`/api/admin/invite-list/${encodeURIComponent(email)}`), 'Failed to remove email');
    }));
  }
}

function placesHtml({ taken, characters, cap, settings }: WorldPlacesReport): string {
  const count = COUNT_FORMAT.format;
  const heading = cap === null ? `${count(taken)} places taken, no limit` : `${count(taken)} of ${count(cap)} places taken`;
  return `
    <h3>${heading}</h3>
    ${cap === null ? '' : `<progress class="admin-places-bar" max="${cap}" value="${Math.min(taken, cap)}" aria-label="Places taken"></progress>`}
    <p class="admin-form-hint">${count(characters)} characters in all; ${count(characters - taken)} weren't here in the last ${settings.activeDays} days. Suspended ones aren't counted.</p>`;
}

function inviteListUse({ inviteOnly, full }: WorldPlacesReport): string {
  if (inviteOnly) return 'This server is invite-only (INVITE_ONLY=true). Only admins, these addresses and players with a friend\'s invite link can sign in.';
  if (full) return 'The world is full. Only admins, these addresses and players with a friend\'s invite link can start playing. Everyone who has a character can still sign in.';
  return 'Anyone can start playing while there is room. Once the world is full, these addresses still get in, as do admins and players with a friend\'s invite link.';
}
