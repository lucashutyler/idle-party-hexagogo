import type { GuildWarBattleLog, WarLineup } from '@idle-party-rpg/shared';
import { WATCH_PARAM, classIconHtml } from '@idle-party-rpg/shared';
import { CombatLogFormatter } from '../combat/CombatLogFormatter';
import { LOG_FILTERS, showsLine, toggleLogFilter } from '../combat/combatLogFilter';
import type { LogFilterId } from '../combat/combatLogFilter';
import type { GameClient } from '../network/GameClient';
import { battleReasonText, warDayText, warGuildHtml } from './guildWarText';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { partyGridCell } from './partyGridLayout';
import { setHtml } from './render';
import { viewIdFromAddress } from './viewOnly';

const LINES_PER_PAGE = 200;
const NO_CONNECTION = 'The log couldn\'t be loaded. Check your connection and try again.';
const NOT_AVAILABLE = 'That battle log isn\'t available. Logs are kept for 14 days, for the guilds that fought.';

function lineupHtml({ guild, fighters }: WarLineup, won: boolean): string {
  const rows = [...fighters].sort((a, b) => b.position % 3 - a.position % 3 || a.position - b.position).map(({ username, className, level, position }) =>
    `<li>${classIconHtml(className)}<span class="war-lineup-name">${escapeHtml(username)}</span><span class="war-lineup-sub">Lv ${level} · ${partyGridCell(position).columnLabel}</span></li>`).join('');
  return `<div class="war-lineup" data-won="${won ? 1 : 0}"><div class="war-lineup-guild">${warGuildHtml(guild)}</div><div class="war-lineup-result">${won ? 'Won' : 'Lost'}</div><ul>${rows}</ul></div>`;
}

/** The reader's own guild in the party's colour, and the other in the enemy's. */
export function battleFormatter({ a, b }: Pick<GuildWarBattleLog, 'a' | 'b'>, self: string, ownGuildId: string | undefined): CombatLogFormatter {
  const formatter = new CombatLogFormatter();
  const [own, other] = b.guild.guildId === ownGuildId ? [b, a] : [a, b];
  const names = (side: WarLineup): string[] => side.fighters.map(f => f.username);
  formatter.setRoster([...names(a), ...names(b)].includes(self) ? self : '', names(own), names(other));
  return formatter;
}

/** One fight's whole log, a page at a time. */
export function openGuildWarBattle(gameClient: GameClient, battleId: string): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Battle log">
      <div class="player-options-header">
        <span class="player-options-title">Battle log</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-body"></div>
    </div>`;
  const body = overlay.querySelector('.guild-log-body')!;
  let battle: GuildWarBattleLog | null = null;
  let formatter: CombatLogFormatter | null = null;
  let filters: ReadonlySet<LogFilterId> = new Set();
  let shown = LINES_PER_PAGE;

  const paint = (): void => {
    if (!battle || !formatter) return;
    const { a, b, winnerId, round, day, log } = battle;
    const kinds = new Set<string>(log.map(line => line.kind));
    const lines = log.filter(line => showsLine(filters, { type: 'damage', kind: line.kind }));
    const chip = (id: string, label: string, on: boolean): string => `<button type="button" class="social-filter-btn${on ? ' active' : ''}" data-log-filter="${id}" aria-pressed="${on}">${label}</button>`;
    const left = lines.length - shown;
    setHtml(body, `
      <div class="guild-bank-note">${escapeHtml(warDayText(day))} · ${round === null ? 'Fight against the holder' : `Round ${round}`}. ${escapeHtml(battleReasonText(battle))}</div>
      <div class="war-lineups">${lineupHtml(a, winnerId === a.guild.guildId)}${lineupHtml(b, winnerId === b.guild.guildId)}</div>
      <div class="war-log-filters" role="group" aria-label="Lines to show">${chip('', 'All', filters.size === 0)}${LOG_FILTERS.filter(f => kinds.has(f.id)).map(f => chip(f.id, f.label, filters.has(f.id))).join('')}</div>
      <div class="war-log">${lines.slice(0, shown).map(line => `<div class="log-entry damage">${formatter!.format(line.text)}</div>`).join('')}</div>
      ${lines.length === 0 ? '<div class="ui-empty">Nothing to show.</div>' : ''}
      ${left > 0 ? `<button type="button" class="social-action-btn war-log-more">Show more (${left.toLocaleString()} ${left === 1 ? 'line' : 'lines'} left)</button>` : ''}`);
  };
  const fail = (text: string, retry: boolean): void => {
    setHtml(body, `<div class="ui-empty">${escapeHtml(text)}${retry ? '<br><button type="button" class="pixel-btn guild-log-retry">Try again</button>' : ''}</div>`);
  };
  const load = async (): Promise<void> => {
    setHtml(body, '<div class="ui-empty">Loading…</div>');
    try {
      const viewId = viewIdFromAddress();
      const res = await fetch(`/api/guild-war/battles/${encodeURIComponent(battleId)}${viewId ? `?${WATCH_PARAM}=${encodeURIComponent(viewId)}` : ''}`, { credentials: 'include' });
      if (res.status === 404) {
        fail(NOT_AVAILABLE, false);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      battle = await res.json() as GuildWarBattleLog;
      const state = gameClient.lastState;
      formatter = battleFormatter(battle, state?.username ?? '', state?.social?.guild?.id);
      paint();
    } catch {
      fail(NO_CONNECTION, true);
    }
  };
  const close = (): void => {
    release(overlay);
    overlay.remove();
  };
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const filter = target.closest<HTMLElement>('[data-log-filter]')?.dataset.logFilter;
    if (filter !== undefined) {
      filters = filter === '' ? new Set() : toggleLogFilter(filters, filter as LogFilterId);
      shown = LINES_PER_PAGE;
      paint();
    } else if (target.closest('.war-log-more')) {
      shown += LINES_PER_PAGE;
      paint();
    } else if (target.closest('.guild-log-retry')) void load();
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_war_battle' });
  wireFocusOnInteract(overlay);
  void load();
}
