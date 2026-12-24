import type { NamedRef, PlayerInspection } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue, fetchAdmin } from '../api';
import { openModal } from './Modal';

/** A read-only look at one player's game, with an export of the same data. */
export async function openPlayerInspector(username: string): Promise<void> {
  const modal = openModal({ title: `${escapeHtml(username)}: Inspector`, bodyHtml: '<p class="admin-muted">Loading...</p>', width: '860px' });
  try {
    const player = await fetchAdmin<PlayerInspection>(`/api/admin/players/${encodeURIComponent(username)}/state`);
    modal.body.innerHTML = inspectionHtml(player);
    modal.body.querySelector('#inspector-export')!.addEventListener('click', () => downloadJson(player));
  } catch (err) {
    modal.body.innerHTML = `<p class="admin-error" role="alert">${escapeHtml(err instanceof Error ? err.message : 'This player could not be loaded.')}</p>`;
  }
}

function downloadJson(player: PlayerInspection): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(player, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${player.username}-${new Date(player.takenAt).toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export function inspectionHtml(p: PlayerInspection): string {
  const { character, position, party, guild, quests, codex, dungeon } = p;
  const where = position.roomName ? `${position.roomName}, ${position.zoneName ?? 'no zone'}` : 'A room that no longer exists';
  const partyLine = party.members.length > 0 ? `${party.members.join(', ')}${party.role ? ` (${p.username} is ${party.role})` : ''}` : 'None';
  return `
    <div class="admin-page-header">
      <span class="admin-muted">${p.source === 'live' ? `${p.isOnline ? 'Online' : 'Offline'}, as of ${new Date(p.takenAt).toLocaleString()}` : escapeHtml(p.awayIn ? `Visiting ${p.awayIn}: this is their save from when they left` : 'Suspended: this is their last save')}</span>
      <button class="admin-btn admin-btn-sm" id="inspector-export">Export JSON</button>
    </div>
    ${detailsHtml([
      ['Character', character ? `${character.className}, level ${character.level} (${character.xp.toLocaleString()} XP)` : 'None yet'],
      ['Gold', (character?.gold ?? 0).toLocaleString()],
      ['Crafting', character ? `Level ${character.craftLevel} (${character.craftXp.toLocaleString()} XP)` : 'None yet'],
      ['Room', `${where} (${position.mapId}: ${position.col}, ${position.row})`],
      ['Rooms found', position.roomsFound.toLocaleString()],
      ['Fights', p.battleCount.toLocaleString()],
      ['Party', partyLine],
      ['Henchmen', namesOf(party.henchmen)],
      ['Auto run', party.autoRun ? 'On' : 'Off'],
      ['Guild', guild ? `${guild.name}${guild.tag ? ` [${guild.tag}]` : ''} (${guild.rank})` : 'None'],
      ['Dungeon run', dungeon.run ? `${dungeon.run.name}, floor ${dungeon.run.floor}` : 'None'],
      ['Dungeons cleared', namesOf(dungeon.cleared)],
      ['Codex', `${codex.monsters} monsters, ${codex.items} items, ${codex.encounters} encounters, ${codex.shops} shops, ${codex.dungeons} dungeons`],
      ['Auto-retreat', p.preferences.autoRetreatBelowPct === 0 ? 'Off' : `Below ${p.preferences.autoRetreatBelowPct}%`],
    ])}
    ${sectionHtml('Equipment', ['Slot', 'Item'], p.equipment.map(e => [e.slot, e.name]), true)}
    ${sectionHtml('Inventory', ['Item', 'Quantity'], p.inventory.map(i => [i.name, i.quantity]), true)}
    ${sectionHtml('Mailbox', ['From', 'Holds', 'Sent'], p.mailbox.map(m => [
      m.from,
      [m.item ? `${m.item.name} x${m.quantity}` : '', m.gold ? `${m.gold.toLocaleString()} gold` : ''].filter(Boolean).join(' and '),
      new Date(m.sentAt).toLocaleString(),
    ]))}
    ${sectionHtml('Skills', ['Slot', 'Skill'], p.skills.equipped.map((skill, i) => [i + 1, skill?.name ?? 'Empty']))}
    ${p.skills.priority.length > 0 ? `<p class="admin-muted">Priority: ${escapeHtml(namesOf(p.skills.priority))}</p>` : ''}
    ${sectionHtml('Saved loadouts', ['Name', 'Gear', 'Skills'], p.loadouts.map(l => [l.name, namesOf(l.equipment), namesOf(l.skills)]))}
    ${sectionHtml('Potions and elixir', ['Kind', 'Item'], [
      ...p.consumables.belt.map((potion): Cell[] => ['Belt', potion?.name ?? 'Empty']),
      ...(p.consumables.elixir ? [['Elixir', `${p.consumables.elixir.name}, until ${new Date(p.consumables.elixir.expiresAt).toLocaleString()}`]] : []),
    ])}
    ${sectionHtml('Craft queue', ['Recipe', 'On'], p.crafting.map(job => [job.name, job.targetItem?.name ?? '']))}
    ${sectionHtml('Active quests', ['Quest', 'Status', 'Progress'], quests.active.map(q => [q.name, q.status, q.progress.join(', ')]))}
    ${sectionHtml('Completed quests', ['Quest', 'When'], quests.completed.map(q => [q.name, new Date(q.completedAt).toLocaleString()]))}
    ${sectionHtml('Monster kills', ['Monster', 'Kills'], p.monsterKills.map(m => [m.name, m.kills]))}`;
}

type Cell = string | number;

function namesOf(refs: readonly (NamedRef | null)[]): string {
  return refs.map(ref => ref?.name ?? 'Empty').join(', ') || 'None';
}

function detailsHtml(rows: readonly [string, string][]): string {
  return `<dl class="admin-detail-list">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`;
}

function sectionHtml(title: string, columns: readonly string[], rows: readonly Cell[][], open = false): string {
  const body = rows.length > 0
    ? `<div class="admin-table-wrap admin-table-scroll"><table class="admin-table admin-table-compact">
        <thead><tr>${columns.map(column => `<th>${column}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeValue(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`
    : '<p class="admin-muted">None.</p>';
  return `<details class="admin-inspector-section"${open ? ' open' : ''}><summary>${title} (${rows.length})</summary>${body}</details>`;
}
