import type { ArenaView } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { ArenaFeed } from './ArenaFeed';
import { openArenaMatch } from './ArenaMatchWindow';
import { arenaHeadHtml, arenaMissingHtml, isForParty, ladderHtml, matchesHtml, proposalHtml, rulesHtml, signUpHtml, teamHtml, tournamentHtml } from './arenaText';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { paintPicker } from './SeasonPanel';
import { renderSegments, wireSegments } from './Segments';

type Tab = 'team' | 'ladder' | 'tournaments';
export type OpenPlayer = (username: string, anchor: HTMLElement) => void;

/** The named one, or the one that waits for an answer, or where the reader has a team. */
export function chooseArena(arenas: readonly ArenaView[], arenaId: string | undefined): ArenaView | undefined {
  return arenas.find(({ id }) => id === arenaId) ?? arenas.find(({ proposals }) => proposals.length > 0) ?? arenas.find(({ myTeam }) => myTeam) ?? arenas[0];
}

export function arenaOptions(arenas: readonly ArenaView[]): { id: string; name: string }[] {
  return arenas.map(({ id, name, proposals }) => ({ id, name: proposals.length > 0 ? `${name} (waiting for an answer)` : name }));
}

let current: { show: (arenaId?: string) => void } | null = null;

/** The player's team in each arena, its matches, the ladder and the tournaments. See docs/architecture/arena.md → Window. */
export function openArena(gameClient: GameClient, onUserClick: OpenPlayer, arenaId?: string): void {
  if (current) {
    current.show(arenaId);
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal arena-modal arena-window" role="dialog" aria-label="Arena">
      <div class="player-options-header">
        <span class="player-options-title">Arena</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="arena-top"><select class="dungeon-record-pick arena-pick" aria-label="Arena" hidden></select><div class="arena-tabs"></div></div>
      <div class="guild-log-body arena-body"></div>
    </div>`;
  const picker = overlay.querySelector<HTMLSelectElement>('.arena-pick')!;
  const tabs = overlay.querySelector<HTMLElement>('.arena-tabs')!;
  const body = overlay.querySelector<HTMLElement>('.arena-body')!;
  let chosen = arenaId;
  let tab: Tab = 'team';

  const shownArena = (): ArenaView | undefined => chooseArena(feed.arenas ?? [], chosen);
  const tabHtml = (arena: ArenaView): string => {
    const { username = '', social } = gameClient.lastState ?? {};
    const busy = feed.isChanging;
    if (tab === 'ladder') return ladderHtml(arena);
    if (tab === 'tournaments') return arena.tournaments.map(cup => tournamentHtml(cup, arena, busy)).join('');
    const isAsking = arena.proposals.some(team => team.captain === username || isForParty(team, social?.party));
    return `
      ${arena.proposals.map(team => proposalHtml(team, arena, username, busy)).join('')}
      ${arena.myTeam ? teamHtml(arena.myTeam, arena, username, busy) + matchesHtml(arena.myTeam) : isAsking ? '' : signUpHtml(arena, social?.party, username, busy)}
      ${rulesHtml(arena)}`;
  };
  const bodyHtml = (arena: ArenaView | undefined): string => {
    if (!arena) return arenaMissingHtml(feed);
    return `
      ${arenaHeadHtml(arena, { isNamed: !picker.hidden, withDescription: tab === 'team' })}
      ${feed.notice ? `<div class="arena-notice" role="alert">${escapeHtml(feed.notice)}</div>` : ''}
      ${tabHtml(arena)}`;
  };
  const paint = (): void => {
    const arena = shownArena();
    chosen = arena?.id ?? chosen;
    if (tab === 'tournaments' && !arena?.tournaments.length) tab = 'team';
    paintPicker(picker, arenaOptions(feed.arenas ?? []), arena?.id);
    const items = [{ id: 'team', label: 'Team', badge: arena?.proposals.length }, { id: 'ladder', label: 'Ladder' }, ...(arena?.tournaments.length ? [{ id: 'tournaments', label: 'Tournaments' }] : [])];
    const [tabsNow, bodyNow] = [arena ? renderSegments(items, tab) : '', bodyHtml(arena)];
    deferWhilePressed(tabs, () => setHtml(tabs, tabsNow));
    deferWhilePressed(body, () => setHtml(body, bodyNow));
  };
  const feed = new ArenaFeed(gameClient, paint);
  const show = (next: { tab?: Tab; arenaId?: string }): void => {
    tab = next.tab ?? tab;
    chosen = next.arenaId ?? chosen;
    feed.notice = '';
    paint();
    body.scrollTop = 0;
  };
  const unsubscribe = gameClient.subscribe(() => paint());
  const close = (): void => {
    current = null;
    unsubscribe();
    feed.destroy();
    release(overlay);
    overlay.remove();
  };
  const withdraw = async (teamId: string): Promise<void> => {
    const isSure = await confirmDialog({
      title: 'Withdraw your team?',
      body: 'This takes everyone in it out of the arena and out of any tournament it is in. The team gets its rating back if the same players sign up again within 90 days.',
      confirmLabel: 'Withdraw',
      danger: true,
    });
    if (isSure && overlay.isConnected) feed.change(() => gameClient.sendArenaWithdraw(teamId));
  };
  const act = ({ act: name, team = '', match, cup }: DOMStringMap): void => {
    const arena = shownArena();
    if (name === 'read' && match) openArenaMatch(gameClient, match);
    if (!arena || feed.isChanging) return;
    if (name === 'propose') feed.change(() => gameClient.sendArenaPropose(arena.id));
    if (name === 'accept') feed.change(() => gameClient.sendArenaAnswer(team, true));
    if (name === 'decline') feed.change(() => gameClient.sendArenaAnswer(team, false));
    if (name === 'places') feed.change(() => gameClient.sendArenaUsePositions(team));
    if (name === 'withdraw') void withdraw(team);
    if (name === 'enter' && cup && arena.myTeam) {
      const { id } = arena.myTeam;
      feed.change(() => gameClient.sendArenaEnterTournament(arena.id, cup, id));
    }
  };

  picker.addEventListener('change', () => show({ arenaId: picker.value }));
  wireSegments(tabs, id => show({ tab: id as Tab }));
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const name = target.closest<HTMLElement>('.social-user-name-clickable');
    const button = target.closest<HTMLElement>('[data-act]');
    if (name?.dataset.username) onUserClick(name.dataset.username, name);
    else if (button) act(button.dataset);
    else if (target.closest('.guild-log-retry')) {
      feed.ask();
      paint();
    } else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'arena' });
  wireFocusOnInteract(overlay);
  current = {
    show: (id) => {
      bringToFront(overlay);
      feed.ask();
      show({ tab: 'team', arenaId: id });
    },
  };
  feed.ask();
  paint();
}
