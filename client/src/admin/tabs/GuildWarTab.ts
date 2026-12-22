import { GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, changeGuildWarSettings } from '@idle-party-rpg/shared';
import type { GuildWarAdminStatus, GuildWarSettings, WarGuildRef, WorldData } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { Tab } from './Tab';
import { escapeHtml, escapeValue, fetchAdmin, putAdmin } from '../api';
import { REWARD_TARGET_LABELS, rewardText } from '../components/DefendableRoomEditor';

type SettingKey = keyof GuildWarSettings;

/** When and how guilds fight over rooms, and every room they fight over in the version shown. */
export class GuildWarTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const { world, items } = content;
    const readOnly = ctx.isReadOnly();
    const mapNames = new Map(world.maps.map(map => [map.id, map.name]));
    const rooms = world.tiles.filter(tile => tile.defendable);
    const itemName = (id: string): string => items[id]?.name ?? `Missing: ${id}`;
    const rows = rooms.map(({ id, name, mapId, col, row, defendable }) => `
      <tr>
        <td>${escapeHtml(name)}</td>
        <td>${escapeHtml(mapNames.get(mapId) ?? mapId)} (${col}, ${row})</td>
        <td>${escapeHtml(rewardText(defendable!, itemName))}</td>
        <td>${escapeHtml(REWARD_TARGET_LABELS[defendable!.to] ?? defendable!.to)}</td>
        <td class="admin-actions-cell"><button type="button" class="admin-btn admin-btn-sm gw-open" data-id="${escapeHtml(id)}">Open room</button></td>
      </tr>`).join('');

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Guild War</h2></div>
        <p class="admin-form-hint">Once a day, guilds fight over every guild room. With no guild rooms there is no guild war. An empty field uses the default shown in it.</p>
        <form id="gw-form">
          <div class="admin-form-grid">${GUILD_WAR_SETTING_KEYS.map(key => settingHtml(key, world.guildWar?.[key], readOnly)).join('')}</div>
          <div id="gw-error" class="admin-map-sidebar-error" role="alert"></div>
          ${readOnly
            ? '<div class="admin-form-hint">Switch to a draft version to edit.</div>'
            : '<div class="admin-modal-actions"><button type="submit" class="admin-btn admin-btn-primary" id="gw-save">Save settings</button></div>'}
        </form>
        <div class="admin-page-header"><h2>Guild rooms <span class="admin-count-badge">${rooms.length}</span></h2></div>
        ${rooms.length === 0 ? '<p class="admin-form-hint">None yet. Tick "Guild room" on a room in the Map Editor.</p>' : `
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Room</th><th>Where</th><th>Each day</th><th>Goes to</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`}
        <div class="admin-page-header"><h2>On this server now</h2></div>
        <div id="gw-status"><p class="admin-form-hint">Loading…</p></div>
      </div>`;
    const roomNames = new Map(world.tiles.map(tile => [tile.id, tile.name]));
    void this.loadStatus(container.querySelector('#gw-status')!, id => roomNames.get(id) ?? id);

    container.querySelector('#gw-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!ctx.isReadOnly()) void this.save(container, ctx, world.guildWar);
    });
    container.querySelectorAll<HTMLButtonElement>('.gw-open').forEach(btn =>
      btn.addEventListener('click', () => void ctx.openEntry('rooms', btn.dataset.id!)));
  }

  private async loadStatus(el: HTMLElement, roomName: (id: string) => string): Promise<void> {
    try {
      el.innerHTML = guildWarStatusHtml(await fetchAdmin<GuildWarAdminStatus>('/api/admin/world/guild-war'), roomName);
    } catch {
      el.innerHTML = '<p class="admin-form-hint">Couldn\'t load who holds the rooms.</p>';
    }
  }

  private async save(container: HTMLElement, ctx: AdminContext, current: WorldData['guildWar']): Promise<void> {
    const change = readGuildWarForm(container);
    const errorEl = container.querySelector<HTMLElement>('#gw-error')!;
    const checked = changeGuildWarSettings(current, change);
    if ('error' in checked) { errorEl.textContent = checked.error; return; }
    try {
      const { world } = await putAdmin<{ world: WorldData }>(`/api/admin/world/guild-war${ctx.versionQueryParam()}`, change);
      ctx.patchVersionContent({ world });
      ctx.rerenderTab();
    } catch (err) {
      errorEl.textContent = err instanceof Error ? err.message : 'Network error';
    }
  }
}

export function guildWarStatusHtml({ nextAt, lastDay, owners, results }: GuildWarAdminStatus, roomName: (id: string) => string): string {
  const guildName = (guild: WarGuildRef | undefined): string => (guild ? escapeHtml(`${guild.name}${guild.tag ? ` [${guild.tag}]` : ''}`) : 'Nobody');
  const table = (heads: string[], rows: string[][]): string => `
    <div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  return `
    <p class="admin-form-hint">${nextAt === null ? 'No battle is planned.' : `Next battle: ${escapeHtml(new Date(nextAt).toLocaleString())}.`}</p>
    ${owners.length === 0 ? '<p class="admin-form-hint">No guild holds a room.</p>'
    : table(['Room', 'Held by', 'Days'], owners.map(({ roomId, guild, days }) => [escapeHtml(roomName(roomId)), guildName(guild), String(days)]))}
    ${lastDay === null || results.length === 0 ? ''
    : `<p class="admin-form-hint">Last battles, ${escapeHtml(lastDay)} (UTC)</p>${table(['Room', 'Before', 'After', 'Fights'], results.map(({ roomId, from, to, fights }) => [escapeHtml(roomName(roomId)), guildName(from), guildName(to), String(fights)]))}`}`;
}

function settingHtml(key: SettingKey, value: GuildWarSettings[SettingKey] | undefined, readOnly: boolean): string {
  const info = GUILD_WAR_SETTING_INFO[key];
  const fallback = GUILD_WAR_DEFAULTS[key];
  const disabled = readOnly ? ' disabled' : '';
  const label = `${escapeHtml(info.label)}`;
  const hint = `<span class="admin-form-hint">${escapeHtml(info.description)}</span>`;
  if (info.kind === 'flag') {
    const option = (v: string, text: string): string => `<option value="${v}"${v === escapeValue(value) ? ' selected' : ''}>${text}</option>`;
    return `<label>${label}<select data-setting="${key}"${disabled}>${option('', `Default (${fallback ? 'yes' : 'no'})`)}${option('true', 'Yes')}${option('false', 'No')}</select>${hint}</label>`;
  }
  const limits = info.kind === 'number' ? `type="number" min="${info.min}" max="${info.max}" step="${info.whole ? 1 : 'any'}"` : 'type="text" inputmode="numeric" maxlength="5"';
  return `<label>${label}<input ${limits} data-setting="${key}" value="${escapeValue(value)}" placeholder="${escapeValue(fallback)}"${disabled}>${hint}</label>`;
}

/** Every setting: null where the field is empty, so it goes back to its default. */
export function readGuildWarForm(root: ParentNode): Record<string, unknown> {
  return Object.fromEntries(GUILD_WAR_SETTING_KEYS.map(key => {
    const value = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-setting="${key}"]`)!.value.trim();
    if (value === '') return [key, null];
    const { kind } = GUILD_WAR_SETTING_INFO[key];
    return [key, kind === 'number' ? Number(value) : kind === 'flag' ? value === 'true' : value];
  }));
}
