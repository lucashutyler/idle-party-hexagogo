import type { ArenaView } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { ArenaFeed } from './ArenaFeed';
import { arenaHeadHtml, arenaMissingHtml, ladderHtml } from './arenaText';
import { arenaOptions, chooseArena, openArena } from './ArenaWindow';
import type { OpenPlayer } from './ArenaWindow';
import { deferWhilePressed, setHtml } from './render';
import { paintPicker } from './SeasonPanel';

/** The Arena tab of the leaderboard window: a ladder, and the way to the arena itself. */
export class ArenaLadderPanel {
  private feed: ArenaFeed | null = null;
  private arenaId: string | undefined;

  constructor(private readonly root: HTMLElement, private readonly gameClient: GameClient, private readonly onUserClick: OpenPlayer) {
    root.innerHTML = '<select class="dungeon-record-pick arena-pick" aria-label="Arena" hidden></select><div class="arena-body"></div>';
    root.addEventListener('change', (e) => {
      this.arenaId = (e.target as HTMLSelectElement).value;
      this.paint();
    });
    root.addEventListener('click', e => this.onClick(e.target as Element));
  }

  show(): void {
    this.feed ??= new ArenaFeed(this.gameClient, () => this.paint(), () => !this.root.hidden);
    this.feed.ask();
    this.paint();
  }

  destroy(): void {
    this.feed?.destroy();
  }

  private onClick(target: Element): void {
    const name = target.closest<HTMLElement>('.social-user-name-clickable');
    if (name?.dataset.username) this.onUserClick(name.dataset.username, name);
    else if (target.closest('.arena-open')) openArena(this.gameClient, this.onUserClick, this.shown()?.id);
    else if (target.closest('.guild-log-retry')) this.show();
  }

  private shown(): ArenaView | undefined {
    return chooseArena(this.feed?.arenas ?? [], this.arenaId);
  }

  private paint(): void {
    deferWhilePressed(this.root, () => {
      const arena = this.shown();
      this.arenaId = arena?.id ?? this.arenaId;
      paintPicker(this.root.querySelector('.arena-pick')!, arenaOptions(this.feed?.arenas ?? []), arena?.id);
      setHtml(this.root.querySelector('.arena-body')!, this.bodyHtml(arena));
    });
  }

  private bodyHtml(arena: ArenaView | undefined): string {
    if (!arena) return arenaMissingHtml(this.feed ?? { arenas: null, problem: '' });
    return `
      ${arenaHeadHtml(arena, { isNamed: (this.feed?.arenas?.length ?? 0) > 1 })}
      <div class="arena-actions"><button type="button" class="social-action-btn add-friend arena-open">${arena.myTeam ? 'My team and matches' : 'Sign up or read more'}</button></div>
      ${ladderHtml(arena)}`;
  }
}
