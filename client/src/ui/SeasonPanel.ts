import type { PastSeasonView, SeasonBoard, SeasonLadderView, SeasonPrize, SeasonRow, SeasonView, ServerSeasonMessage } from '@idle-party-rpg/shared';
import { ARENA_SEASON_MATCHES, ARENA_SEASON_OPPONENTS, COSMETIC_KIND_INFO, MAX_SEASON_LEVEL, SEASON_BOARD_INFO, SEASON_GUILD_MEMBER_DAYS, SEASON_ROWS } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { guildTagHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';
import { lookBadgeHtml } from './look';
import { deferWhilePressed, setHtml } from './render';
import { timeLeftText } from './worldEffects';

export type SeasonPart = 'now' | 'past';

/** What the picker of ladders needs, of a running season or a past one. */
type AnyLadder = PastSeasonView['ladders'][number] & Pick<SeasonLadderView, 'counts'>;

type PlayerBoard = Extract<SeasonBoard, { kind: 'player_xp' }>;

const CLOCK_MS = 30_000;
const WHERE_TO_WEAR = 'under Hero, then Stats, then Look';

function isOfPlayers(board: SeasonBoard): boolean {
  return SEASON_BOARD_INFO[board.kind].of === 'player';
}

/** "You", "Your guild" or "Your team". */
function readerText(board: SeasonBoard): string {
  return { player: 'You', guild: 'Your guild', team: 'Your team' }[SEASON_BOARD_INFO[board.kind].of];
}

function dateText(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function momentText(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function scoreText(score: number, board: SeasonBoard): string {
  if (board.kind === 'arena') return `Rating ${score.toLocaleString()}`;
  if (board.kind !== 'guild_clears') return `${score.toLocaleString()} XP`;
  return `${score.toLocaleString()} ${score === 1 ? 'dungeon' : 'dungeons'}`;
}

function isForEveryLevel({ minLevel, maxLevel }: PlayerBoard): boolean {
  return minLevel === 1 && maxLevel >= MAX_SEASON_LEVEL;
}

function levelsText({ minLevel, maxLevel }: PlayerBoard): string {
  if (maxLevel >= MAX_SEASON_LEVEL) return `at level ${minLevel} or above`;
  return minLevel === maxLevel ? `at level ${minLevel}` : `at level ${minLevel} to ${maxLevel}`;
}

export function boardAbout(board: SeasonBoard): string {
  switch (board.kind) {
    case 'player_xp': return isForEveryLevel(board) ? 'XP that each player earns this season.' : `XP earned this season, for players ${levelsText(board)}. You stay on the first ladder you earn XP on, even when you gain levels.`;
    case 'guild_xp': return 'XP that members earn this season while they are in the guild.';
    case 'guild_clears': return 'Dungeons that members clear this season. A run counts once for the guild, however many members are in it.';
    case 'arena': return `The ratings of the teams in this arena, which start again with the season. A team gets a place after ${ARENA_SEASON_MATCHES} matches against ${ARENA_SEASON_OPPONENTS} different teams.`;
  }
}

/** "Ends in 12 d 4 h (Thu, Jan 1, 1:00 AM)", by this device's clock. */
export function seasonTimeText({ current, next }: Pick<ServerSeasonMessage, 'current' | 'next'>, now = Date.now()): string {
  if (current) return now < current.endsAt ? `Ends in ${timeLeftText(current.endsAt - now)} (${momentText(current.endsAt)})` : 'Ending now';
  if (next) return now < next.startsAt ? `Starts in ${timeLeftText(next.startsAt - now)} (${momentText(next.startsAt)})` : 'Starting now';
  return '';
}

function titleHtml({ name, icon }: { name: string; icon?: string }): string {
  return `<div class="season-title">${icon ? `<span aria-hidden="true">${escapeHtml(icon)}</span> ` : ''}${escapeHtml(name)}</div>`;
}

export function prizeHtml({ id, kind, name, emoji }: SeasonPrize): string {
  const badge = emoji ? `<span aria-hidden="true">${lookBadgeHtml({ badge: { id, emoji, name } })}</span>` : '';
  return `<span class="season-prize">${badge}<span><strong>${escapeHtml(name)}</strong> <span class="season-prize-kind">${COSMETIC_KIND_INFO[kind].label}</span></span></span>`;
}

function placesText(from: number, to: number): string {
  return from === to ? `Place ${to}` : `Places ${from} to ${to}`;
}

function prizesHtml({ rewards, board }: SeasonLadderView): string {
  const tiers = rewards.map(({ toRank, prizes }, i) => ({ from: (rewards[i - 1]?.toRank ?? 0) + 1, toRank, prizes })).filter(({ prizes }) => prizes.length > 0);
  if (tiers.length === 0) return '';
  const who = isOfPlayers(board) ? '' : board.kind === 'arena' ? ' They go to every player in the team.' : ` They go to every member who joined at least ${SEASON_GUILD_MEMBER_DAYS} days before the end.`;
  return `
    <div class="season-card">
      <div class="social-guild-label">Prizes to keep</div>
      <ul class="season-tiers">${tiers.map(({ from, toRank, prizes }) => `
        <li><span class="season-places">${placesText(from, toRank)}</span><span class="season-prizes">${prizes.map(prizeHtml).join('')}</span></li>`).join('')}
      </ul>
      <p>They arrive by themselves when the season ends, even while you are away. Wear them ${WHERE_TO_WEAR}.${who}</p>
    </div>`;
}

function ownHtml({ own, board, rewards, counts, entrants }: SeasonLadderView): string {
  const ofPlayers = isOfPlayers(board);
  if (!own) {
    const why = board.kind === 'arena'
      ? counts ? 'Your team has no place here yet.' : 'Sign up for this arena to take part in this ladder.'
      : ofPlayers
      ? counts ? 'You have no place yet. Earn XP to get one.' : 'Your XP doesn\'t count on this ladder.'
      : counts ? 'Your guild has no place here yet.' : 'Join a guild to take part in this ladder.';
    return `<div class="season-card season-own">${why}</div>`;
  }
  const prizes = rewards.find(({ toRank }) => own.rank <= toRank)?.prizes ?? [];
  const now = prizes.length > 0 ? `<div>Prize for this place: ${prizes.map(({ name }) => escapeHtml(name)).join(', ')}</div>` : '';
  return `
    <div class="season-card season-own">
      <div><strong>${readerText(board)}: #${own.rank.toLocaleString()}</strong> of ${entrants.toLocaleString()} · ${scoreText(own.score, board)}</div>${now}
    </div>`;
}

function rowHtml({ rank, name, tag, score, own }: SeasonRow, board: SeasonBoard): string {
  const ofPlayers = isOfPlayers(board);
  const words = name === null
    ? '<span class="season-gone">A former player</span>'
    : `<span class="season-name">${escapeHtml(name) || 'A guild that has closed'}</span>${guildTagHtml(tag)}`;
  const who = ofPlayers && name !== null
    ? `<button type="button" class="season-who social-user-name-clickable" data-username="${escapeHtml(name)}">${words}</button>`
    : `<span class="season-who">${words}</span>`;
  return `
    <div class="social-user-row social-rank-row${own ? ' self' : ''}">
      <span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>
      ${who}${own ? `<span class="season-you">${readerText(board)}</span>` : ''}
      <span class="guild-score">${scoreText(score, board)}</span>
    </div>`;
}

function rowsHtml(rows: readonly SeasonRow[], board: SeasonBoard): string {
  return `<div class="social-user-list social-rank-list">${rows.map(row => rowHtml(row, board)).join('')}</div>`;
}

export function runningSeasonHtml(season: SeasonView, ladder: SeasonLadderView): string {
  const { rows, own, board, entrants } = ladder;
  const shown = own && !rows.some(row => row.own) ? [...rows, own] : rows;
  return `
    ${titleHtml(season)}
    <p>${escapeHtml(season.description)}</p>
    <p class="season-time"></p>
    <p>Your character keeps everything when a season ends. Only the ladders start again.</p>
    <div class="season-ladder">${escapeHtml(ladder.name)}</div>
    <p>${boardAbout(board)}</p>
    ${ownHtml(ladder)}
    ${prizesHtml(ladder)}
    ${shown.length > 0 ? rowsHtml(shown, board) : '<div class="ui-empty">Nobody has a place yet.</div>'}
    ${entrants > SEASON_ROWS ? `<p>Showing the first ${SEASON_ROWS} of ${entrants.toLocaleString()}.</p>` : ''}`;
}

export function pastSeasonHtml(season: PastSeasonView, ladder: PastSeasonView['ladders'][number]): string {
  const { rows, board } = ladder;
  return `
    ${titleHtml(season)}
    <p>${dateText(season.startsAt)} to ${dateText(season.endsAt)}. This season is over.</p>
    <div class="season-ladder">${escapeHtml(ladder.name)}</div>
    ${rows.some(row => row.own) ? `<p>If you won a title or badge, it is ${WHERE_TO_WEAR}.</p>` : ''}
    ${rows.length > 0 ? rowsHtml(rows, board) : '<div class="ui-empty">Nobody got a place on this ladder.</div>'}
    ${rows.length >= SEASON_ROWS ? `<p>Only the first ${SEASON_ROWS} are shown, and your own place if it won a prize.</p>` : ''}`;
}

function hasSeason({ current, next, past }: ServerSeasonMessage): boolean {
  return current !== undefined || next !== undefined || past.length > 0;
}

/** Fills a picker without rewriting it for a new choice, so it keeps the focus. */
export function paintPicker(select: HTMLSelectElement, options: readonly { id: string; name: string }[], chosen: string | undefined): void {
  select.hidden = options.length < 2;
  setHtml(select, options.map(({ id, name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join(''));
  if (chosen !== undefined && select.value !== chosen) select.value = chosen;
}

/** The Season tab of the leaderboard window. See docs/architecture/client.md → Leaderboard. */
export class SeasonPanel {
  private message: ServerSeasonMessage | null = null;
  private problem = '';
  private part: SeasonPart = 'now';
  /** The run of the past season shown. */
  private occurrence: string | undefined;
  private ladderId: string | undefined;
  private clock: ReturnType<typeof setInterval> | undefined;
  private readonly unsubscribe: (() => void)[];

  /** `onKnown` hears whether there is any season to show, with each answer. */
  constructor(
    private readonly root: HTMLElement,
    private readonly gameClient: GameClient,
    private readonly onUserClick: (username: string, anchor: HTMLElement) => void,
    onKnown: (hasOne: boolean) => void,
  ) {
    root.innerHTML = `
      <div class="guild-scores-chips season-parts"></div>
      <select class="dungeon-record-pick season-past-pick" aria-label="Past season" hidden></select>
      <select class="dungeon-record-pick season-ladder-pick" aria-label="Ladder" hidden></select>
      <div class="season-body"></div>`;
    root.addEventListener('click', e => this.onClick(e.target as Element));
    root.addEventListener('change', (e) => {
      const select = e.target as HTMLSelectElement;
      if (select.matches('.season-past-pick')) this.occurrence = select.value;
      else if (select.matches('.season-ladder-pick')) this.ladderId = select.value;
      this.paint();
    });
    this.unsubscribe = [
      gameClient.onSeason((message) => {
        this.message = message;
        this.problem = '';
        onKnown(hasSeason(message));
        this.paint();
      }),
      gameClient.onServerError((message, code) => {
        if (this.message || root.hidden || code !== 'season_refused') return;
        this.problem = message;
        this.paint();
      }),
    ];
  }

  ask(): void {
    this.problem = this.gameClient.sendRequestSeason() ? '' : OFFLINE_NOTICE;
  }

  /** Asks for the standings again. Without a part it stays on the one already shown; a past one without a run is the newest. */
  show(part?: SeasonPart, occurrence?: string): void {
    if (part) {
      this.part = part;
      this.occurrence = occurrence;
    }
    this.ask();
    this.clock ??= setInterval(() => this.tick(), CLOCK_MS);
    this.paint();
  }

  destroy(): void {
    clearInterval(this.clock);
    for (const stop of this.unsubscribe) stop();
  }

  private tick(): void {
    if (this.root.hidden || !this.message) return;
    const { current, next } = this.message;
    const changesAt = current?.endsAt ?? next?.startsAt;
    if (changesAt !== undefined && Date.now() >= changesAt) this.gameClient.sendRequestSeason();
    this.paintTime();
  }

  private onClick(target: Element): void {
    const name = target.closest<HTMLElement>('.social-user-name-clickable');
    const part = target.closest<HTMLElement>('[data-part]')?.dataset.part;
    if (name?.dataset.username) this.onUserClick(name.dataset.username, name);
    else if (part) {
      this.part = part as SeasonPart;
      this.paint();
    } else if (target.closest('.season-retry')) this.show();
  }

  private paint(): void {
    deferWhilePressed(this.root, () => {
      const past = this.shownPast();
      const ladders: readonly AnyLadder[] = past?.ladders ?? this.message?.current?.ladders ?? [];
      const ladder = ladders.find(({ id }) => id === this.ladderId)
        ?? ladders.find(({ counts, rows }) => counts || rows.some(row => row.own)) ?? ladders[0];
      setHtml(this.root.querySelector('.season-parts')!, this.partsHtml(past !== undefined));
      paintPicker(
        this.root.querySelector('.season-past-pick')!,
        past ? this.message!.past.map(({ occurrence, name, endsAt }) => ({ id: occurrence, name: `${name}, ended ${dateText(endsAt)}` })) : [],
        past?.occurrence,
      );
      paintPicker(this.root.querySelector('.season-ladder-pick')!, ladders, ladder?.id);
      setHtml(this.root.querySelector('.season-body')!, this.bodyHtml(past, ladder?.id));
      this.paintTime();
    });
  }

  private paintTime(): void {
    const time = this.root.querySelector('.season-time');
    const text = seasonTimeText(this.message ?? {});
    if (time && time.textContent !== text) time.textContent = text;
  }

  /** Undefined while the running or next season is shown. */
  private shownPast(): PastSeasonView | undefined {
    if (!this.message) return undefined;
    const { current, next, past } = this.message;
    if (this.part === 'now' && (current || next)) return undefined;
    return past.find(({ occurrence }) => occurrence === this.occurrence) ?? past[0];
  }

  private partsHtml(isPast: boolean): string {
    if (!this.message) return '';
    const { current, next, past } = this.message;
    if (past.length === 0 || !(current || next)) return '';
    const parts = [{ id: 'now', label: current ? 'This season' : 'Next season', active: !isPast }, { id: 'past', label: past.length > 1 ? 'Past seasons' : 'Last season', active: isPast }];
    return parts.map(({ id, label, active }) =>
      `<button type="button" class="social-filter-btn${active ? ' active' : ''}" aria-pressed="${active}" data-part="${id}">${label}</button>`).join('');
  }

  private bodyHtml(past: PastSeasonView | undefined, ladderId: string | undefined): string {
    if (!this.message) {
      return this.problem
        ? `<div class="ui-empty">${escapeHtml(this.problem)}<br><button type="button" class="pixel-btn season-retry">Try again</button></div>`
        : '<div class="ui-empty">Loading…</div>';
    }
    const { current, next } = this.message;
    const pastLadder = past?.ladders.find(({ id }) => id === ladderId);
    if (past && pastLadder) return pastSeasonHtml(past, pastLadder);
    const ladder = current?.ladders.find(({ id }) => id === ladderId);
    if (current && ladder) return runningSeasonHtml(current, ladder);
    if (next) return `${titleHtml(next)}<p class="season-time"></p><p>Its ladders start at zero for everyone. Your character keeps everything it has.</p>`;
    return '<div class="ui-empty">There is no season now.</div>';
  }
}
