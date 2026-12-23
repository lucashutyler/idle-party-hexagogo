import type { ArenaFighter, ArenaMatchLog } from '@idle-party-rpg/shared';
import { CombatLogFormatter } from '../combat/CombatLogFormatter';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { matchReasonText, teamGridHtml } from './arenaText';
import { DuelLog } from './duelLog';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { setHtml } from './render';
import { momentText } from './SeasonPanel';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'The log couldn\'t be loaded. Check your connection and try again.';

function lineupHtml(title: string, team: readonly ArenaFighter[], self: string, result: string): string {
  return `<div class="arena-card arena-lineup"${result === 'Won' ? ' data-won="1"' : ''}><div class="arena-lineup-head"><strong>${title}</strong><span>${result}</span></div>${teamGridHtml(team, self)}</div>`;
}

/** One match of the reader's team: both line-ups and the log. */
export function openArenaMatch(gameClient: GameClient, matchId: string): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal arena-modal" role="dialog" aria-label="Match log">
      <div class="player-options-header">
        <span class="player-options-title">Match log</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-body"></div>
    </div>`;
  const body = overlay.querySelector('.guild-log-body')!;
  let match: ArenaMatchLog | null = null;
  let log: DuelLog | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const paint = (): void => {
    if (!match || !log) return;
    const self = gameClient.lastState?.username ?? '';
    const { a, b, winner, at, cut } = match;
    const isB = b.some(({ username }) => username === self);
    const [own, foes, ownSide] = isB ? [b, a, 'b'] : [a, b, 'a'];
    const result = (isOwn: boolean): string => (winner === null ? 'Draw' : (winner === ownSide) === isOwn ? 'Won' : 'Lost');
    setHtml(body, `
      <div class="guild-bank-note">${momentText(at)}. ${matchReasonText(match)}</div>
      <div class="arena-lineups">${lineupHtml('Your team', own, self, result(true))}${lineupHtml('Their team', foes, self, result(false))}</div>
      ${cut ? '<div class="guild-bank-note">This match was long, so only the end of its log is kept.</div>' : ''}
      ${log.html()}`);
  };
  const fail = (text: string): void => {
    clearTimeout(timer);
    setHtml(body, `<div class="ui-empty">${escapeHtml(text)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`);
  };
  const load = (): void => {
    setHtml(body, '<div class="ui-empty">Loading…</div>');
    if (!gameClient.sendRequestArenaMatch(matchId)) {
      fail(OFFLINE_NOTICE);
      return;
    }
    timer = setTimeout(() => fail(NO_ANSWER), ANSWER_TIMEOUT_MS);
  };
  const unsubscribes = [
    gameClient.onArenaMatch((message) => {
      if (message.match.id !== matchId || match) return;
      clearTimeout(timer);
      match = message.match;
      const names = (team: readonly ArenaFighter[]): string[] => team.map(({ username }) => username);
      const self = gameClient.lastState?.username ?? '';
      const [own, foes] = names(match.b).includes(self) ? [match.b, match.a] : [match.a, match.b];
      const formatter = new CombatLogFormatter();
      formatter.setRoster(self, names(own), names(foes));
      log = new DuelLog(match.log, formatter);
      paint();
    }),
    gameClient.onServerError((message, code) => {
      if (!match && (code === 'arena_refused' || code === 'rate_limited')) fail(message);
    }),
  ];
  const close = (): void => {
    clearTimeout(timer);
    for (const stop of unsubscribes) stop();
    release(overlay);
    overlay.remove();
  };
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (log?.click(target)) paint();
    else if (target.closest('.guild-log-retry')) load();
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'arena_match' });
  wireFocusOnInteract(overlay);
  load();
}
