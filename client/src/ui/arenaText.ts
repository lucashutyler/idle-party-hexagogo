import type {
  ArenaBracketMatchView, ArenaFighter, ArenaLadderRow, ArenaMatchLog, ArenaMatchSummary, ArenaNames, ArenaOutcome, ArenaTeamView, ArenaTournamentView, ArenaView, GamePartyInfo,
} from '@idle-party-rpg/shared';
import { ARENA_LADDER_ROWS, ARENA_START_RATING, MIN_TOURNAMENT_TEAMS, TOURNAMENT_GAMES, classIconHtml } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';
import { partyGridCell } from './partyGridLayout';
import { momentText, prizeHtml } from './SeasonPanel';
import { timeLeftText } from './worldEffects';
import { guestOff } from './visiting';

const FORMER_PLAYER = 'A former player';
const OUTCOME_TEXT: Readonly<Record<ArenaOutcome, string>> = { won: 'Won', lost: 'Lost', draw: 'Draw' };

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

export function everyText(minutes: number): string {
  if (minutes === 24 * 60) return 'every day';
  if (minutes === 60) return 'every hour';
  return minutes % 60 === 0 ? `every ${minutes / 60} hours` : `every ${minutes} minutes`;
}

function levelsText({ minLevel, maxLevel }: Pick<ArenaView, 'minLevel' | 'maxLevel'>): string {
  if (minLevel === undefined) return maxLevel === undefined ? '' : `levels up to ${maxLevel}`;
  if (maxLevel === undefined) return `level ${minLevel} or higher`;
  return minLevel === maxLevel ? `level ${minLevel}` : `levels ${minLevel} to ${maxLevel}`;
}

/** "Teams of 3 · at most 1 of each class · levels 10 to 20 · a match every hour" */
export function arenaFactsText(arena: Pick<ArenaView, 'teamSize' | 'maxSameClass' | 'minLevel' | 'maxLevel' | 'roundMinutes'>): string {
  const { teamSize, maxSameClass, roundMinutes } = arena;
  return [
    `Teams of ${teamSize}`,
    maxSameClass !== undefined && maxSameClass < teamSize ? `at most ${maxSameClass} of each class` : '',
    levelsText(arena),
    `a match ${everyText(roundMinutes)}`,
  ].filter(Boolean).join(' · ');
}

export function nextRoundText({ nextRoundAt }: Pick<ArenaView, 'nextRoundAt'>, now = Date.now()): string {
  if (nextRoundAt === undefined) return 'This arena is closed for now. Teams and ratings are kept.';
  return now < nextRoundAt ? `Next matches in ${timeLeftText(nextRoundAt - now)} (${momentText(nextRoundAt)})` : 'Matches are being fought now.';
}

export function namesText(names: ArenaNames): string {
  return names.map(name => name ?? FORMER_PLAYER).join(', ');
}

function recordText({ wins, losses, draws }: Pick<ArenaTeamView, 'wins' | 'losses' | 'draws'>): string {
  if (wins + losses + draws === 0) return 'No matches yet';
  return [plural(wins, 'win', 'wins'), plural(losses, 'loss', 'losses'), ...(draws > 0 ? [plural(draws, 'draw', 'draws')] : [])].join(', ');
}

/** "+12" or "−8", with a real minus sign. */
export function changeText(change: number): string {
  return change < 0 ? `\u2212${-change}` : `+${change}`;
}

/** What keeps this party from signing up, as far as the client can tell. The server has the last word. */
export function signUpProblem({ teamSize }: Pick<ArenaView, 'teamSize'>, party: Pick<GamePartyInfo, 'members' | 'henchmen'> | null | undefined, username: string): string | null {
  const members = party?.members ?? [];
  const count = Math.max(1, members.length);
  if (count !== teamSize) {
    const hired = party?.henchmen?.length ? ' Hired helpers don\'t count.' : '';
    return `You need a party of exactly ${teamSize} players. ${count === 1 ? 'You are on your own.' : `Yours has ${count}.`}${hired}`;
  }
  const role = members.find(member => member.username === username)?.role;
  return role === 'owner' || role === 'leader' ? null : 'Your party\'s owner or a leader can sign it up.';
}

/** Whether a proposal is for exactly the players who are in the party now. */
export function isForParty({ members }: Pick<ArenaTeamView, 'members'>, party: Pick<GamePartyInfo, 'members'> | null | undefined): boolean {
  return party?.members.length === members.length && members.every(({ username }) => party.members.some(member => member.username === username));
}

/** How a fight here differs from any other, one line for each rule. */
export function ruleTexts({ rules }: Pick<ArenaView, 'rules'>): string[] {
  const { healthScale, damageScale, healingScale, buffCopyShare, levelGap, stunGuardSeconds, suddenDeathSeconds, timeLimitSeconds } = rules;
  const percent = (share: number): string => `${Math.round(share * 100).toLocaleString()}%`;
  const healing = healingScale === 0 ? 'Heals, shields and revives do nothing.' : `Heals, shields and revives are worth ${percent(healingScale)} of the usual.`;
  const copies = buffCopyShare === 0 ? 'only the strongest counts' : `each further one counts for ${percent(buffCopyShare)} of the one before`;
  return [
    healthScale === 1 ? '' : `Everyone has ${healthScale.toLocaleString()} times their usual health.`,
    damageScale === 1 ? '' : `All damage is ${percent(damageScale)} of the usual.`,
    healingScale === 1 ? '' : healing,
    buffCopyShare === 1 ? '' : `When several players bring the same party-wide passive, ${copies}.`,
    levelGap ? 'Higher levels also hit harder, as they do against monsters.' : '',
    stunGuardSeconds === 0 ? '' : `After a stun, nobody can be stunned again for ${plural(stunGuardSeconds, 'second', 'seconds')}.`,
    `From ${plural(suddenDeathSeconds, 'second', 'seconds')} on, all damage keeps growing.`,
    `After ${plural(timeLimitSeconds, 'second', 'seconds')} time is up, and the team with the larger share of its health left wins.`,
  ].filter(Boolean);
}

export function rulesHtml(arena: Pick<ArenaView, 'rules'>): string {
  return `
    <div class="arena-card">
      <div class="social-guild-label">How a match goes</div>
      <ul class="arena-rules">${ruleTexts(arena).map(rule => `<li>${escapeHtml(rule)}</li>`).join('')}</ul>
    </div>`;
}

/** Shown while there is no arena to show. */
export function arenaMissingHtml({ arenas, problem }: { arenas: readonly ArenaView[] | null; problem: string }): string {
  if (arenas) return '<div class="ui-empty">There is no arena at the moment.</div>';
  return problem
    ? `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`
    : '<div class="ui-empty">Loading…</div>';
}

/** `isNamed` when a picker above it already says which arena it is. */
export function arenaHeadHtml(arena: ArenaView, { isNamed = false, withDescription = false } = {}): string {
  const { icon, name, description } = arena;
  return `
    ${isNamed ? '' : `<div class="arena-name">${icon ? `<span aria-hidden="true">${escapeHtml(icon)}</span> ` : ''}${escapeHtml(name)}</div>`}
    ${withDescription ? `<p>${escapeHtml(description)}</p>` : ''}
    <p class="arena-dim">${escapeHtml(arenaFactsText(arena))}</p>
    <p class="arena-status">${escapeHtml(nextRoundText(arena))}</p>`;
}

type GridFighter = Pick<ArenaFighter, 'username' | 'gridPosition'> & { className?: string; level?: number };

/** A team in its 3×3 places, the front on the right as in the party's grid. */
export function teamGridHtml(team: readonly GridFighter[], self: string): string {
  const cells = Array.from({ length: 9 }, (_, position) => {
    const fighter = team.find(({ gridPosition }) => gridPosition === position);
    if (!fighter) return '<div class="arena-cell" aria-hidden="true"></div>';
    const { username, className, level } = fighter;
    return `<div class="arena-cell arena-cell-taken"${username === self ? ' data-self="1"' : ''}>${className ? classIconHtml(className) : ''}<span class="arena-cell-name">${escapeHtml(username)}</span>`
      + `${level === undefined ? '' : `<span class="arena-cell-level">Lv ${level}</span>`}<span class="visually-hidden">, ${partyGridCell(position).columnLabel}</span></div>`;
  }).join('');
  return `<div class="arena-grid"><div class="arena-grid-columns" aria-hidden="true"><span>Back</span><span>Mid</span><span>Front</span></div><div class="arena-cells">${cells}</div></div>`;
}

function whenTogetherText(teamSize: number): string {
  return `Sign up once with your party of ${teamSize} and the server fights your matches against teams of similar rating, also while you are away. Everyone fights as they are at that moment. Nobody leaves their room or loses anything, and potions and elixirs stay in the bag.`;
}

export function signUpHtml(arena: ArenaView, party: GamePartyInfo | null | undefined, username: string, busy: boolean): string {
  if (arena.closed) return '<div class="arena-card">No new teams can sign up while it is closed.</div>';
  const problem = signUpProblem(arena, party, username);
  return `
    <div class="arena-card">
      <div class="social-guild-label">Sign up</div>
      <p>${whenTogetherText(arena.teamSize)}</p>
      ${party && !problem ? `<p>Your team would be:</p>${teamGridHtml(party.members, username)}<p>Everyone else in it has to agree first.</p>` : ''}
      ${problem ? `<p class="arena-problem">${escapeHtml(problem)}</p>`
    : `<div class="arena-actions"><button type="button" class="social-action-btn add-friend" data-act="propose"${guestOff('arena') || busyAttr(busy)}>Sign up my party</button></div>`}
    </div>`;
}

function busyAttr(busy: boolean): string {
  return busy ? ' aria-disabled="true"' : '';
}

export function proposalHtml(team: ArenaTeamView, { closed }: Pick<ArenaView, 'closed'>, username: string, busy: boolean, now = Date.now()): string {
  const { id, captain, members, lapsesAt } = team;
  const isWaiting = members.some(member => member.username === username && member.accepted);
  const actions = isWaiting
    ? `<button type="button" class="social-action-btn remove-friend" data-act="decline" data-team="${escapeHtml(id)}"${busyAttr(busy)}>Take it back</button>`
    : `${closed ? '' : `<button type="button" class="social-action-btn add-friend" data-act="accept" data-team="${escapeHtml(id)}"${guestOff('arena') || busyAttr(busy)}>Join the team</button>`}
       <button type="button" class="social-action-btn remove-friend" data-act="decline" data-team="${escapeHtml(id)}"${busyAttr(busy)}>No thanks</button>`;
  return `
    <div class="arena-card arena-proposal">
      <div class="social-guild-label">${captain === username ? 'You asked your party to sign up' : `${escapeHtml(captain)} asks you to sign up together`}</div>
      <ul class="arena-members">${members.map(member => `<li><span class="arena-member-name">${escapeHtml(member.username)}</span><span class="arena-member-answer" data-yes="${member.accepted ? 1 : 0}">${member.accepted ? 'Agreed' : 'Not answered yet'}</span></li>`).join('')}</ul>
      ${closed ? '<p class="arena-problem">This arena is closed for now, so nobody can join the team until it opens again.</p>' : ''}
      <p>The team starts once everyone has agreed. One no calls it off${lapsesAt === undefined ? '' : `, and so does waiting for another ${timeLeftText(lapsesAt - now)}`}.</p>
      <div class="arena-actions">${actions}</div>
    </div>`;
}

export function teamHtml(team: ArenaTeamView, { own }: Pick<ArenaView, 'own'>, username: string, busy: boolean): string {
  const { id, captain, members, rating, sitsOut = [] } = team;
  return `
    <div class="arena-card arena-own">
      <div class="social-guild-label">Your team</div>
      <div class="arena-rating"><strong>Rating ${rating.toLocaleString()}</strong>${own ? ` · place ${own.rank.toLocaleString()}` : ''}</div>
      <div class="arena-record">${recordText(team)}</div>
      ${sitsOut.length > 0 ? `<div class="arena-problem">Your team sits out for now:<ul>${sitsOut.map(reason => `<li>${escapeHtml(reason)}</li>`).join('')}</ul></div>` : ''}
      ${teamGridHtml(members, username)}
      ${captain === username ? '' : `<p>${escapeHtml(captain)} signed the team up and can change its places.</p>`}
      <div class="arena-actions">
        ${captain === username ? `<button type="button" class="social-action-btn" data-act="places" data-team="${escapeHtml(id)}"${busyAttr(busy)}>Use our party places</button>` : ''}
        <button type="button" class="social-action-btn remove-friend" data-act="withdraw" data-team="${escapeHtml(id)}"${busyAttr(busy)}>Withdraw team</button>
      </div>
    </div>`;
}

function matchHtml({ id, at, foe, outcome, ratingChange, tournament, hasLog }: ArenaMatchSummary): string {
  const what = tournament ? `${escapeHtml(tournament.name)}, round ${tournament.round}` : `Rating ${changeText(ratingChange)}`;
  return `
    <li class="arena-match">
      <div class="arena-match-text">
        <div><span class="arena-outcome" data-outcome="${outcome}">${OUTCOME_TEXT[outcome]}</span> · ${what}</div>
        <div class="arena-match-foe">against ${escapeHtml(namesText(foe))}</div>
        <div class="arena-dim">${momentText(at)}</div>
      </div>
      ${hasLog ? `<button type="button" class="social-action-btn" data-act="read" data-match="${escapeHtml(id)}" aria-label="${escapeHtml(`Read log: ${OUTCOME_TEXT[outcome]} against ${namesText(foe)}, ${momentText(at)}`)}">Read log</button>` : ''}
    </li>`;
}

export function matchesHtml({ matches }: Pick<ArenaTeamView, 'matches'>): string {
  return `<div class="social-group-header">Latest matches</div>${matches.length > 0
    ? `<ul class="arena-matches">${matches.map(matchHtml).join('')}</ul>`
    : '<div class="ui-empty">No matches yet. They show here after the next round.</div>'}`;
}

function ladderRowHtml(row: ArenaLadderRow): string {
  const { rank, names, rating, own } = row;
  const who = names.map(name => (name === null
    ? `<span class="arena-gone">${FORMER_PLAYER}</span>`
    : `<button type="button" class="arena-who social-user-name-clickable" data-username="${escapeHtml(name)}">${escapeHtml(name)}</button>`)).join('');
  return `
    <li class="arena-row${own ? ' self' : ''}">
      <span class="social-rank-num${rank <= 3 ? ` social-rank-top social-rank-${rank}` : ''}">${rank}</span>
      <span class="arena-row-score"><strong>${rating.toLocaleString()}</strong>${own ? ' <span class="arena-you">Your team</span>' : ''} <span class="arena-dim">${recordText(row)}</span></span>
      <span class="arena-row-names">${who}</span>
    </li>`;
}

export function ladderHtml({ ladder, own, teams }: Pick<ArenaView, 'ladder' | 'own' | 'teams'>): string {
  const rows = own && !ladder.some(row => row.own) ? [...ladder, own] : ladder;
  if (rows.length === 0) return '<div class="ui-empty">No team has signed up yet.</div>';
  return `
    <p>Every team starts at ${ARENA_START_RATING.toLocaleString()}. Beating a higher-rated team is worth more.</p>
    <ol class="arena-ladder">${rows.map(ladderRowHtml).join('')}</ol>
    ${teams > ladder.length && ladder.length >= ARENA_LADDER_ROWS ? `<p>Showing the first ${ARENA_LADDER_ROWS} of ${teams.toLocaleString()} teams.</p>` : ''}`;
}

function placesText(from: number, to: number): string {
  if (to === 1) return 'Winner';
  if (to === 2) return from === 2 ? 'Runner-up' : 'Both finalists';
  return from === 1 ? 'Last 4' : from === 2 ? 'Rest of the last 4' : 'Semi-finalists';
}

function rewardsHtml({ rewards }: Pick<ArenaTournamentView, 'rewards'>): string {
  const tiers = rewards.map(({ toPlace, prizes }, i) => ({ from: (rewards[i - 1]?.toPlace ?? 0) + 1, toPlace, prizes })).filter(({ prizes }) => prizes.length > 0);
  if (tiers.length === 0) return '';
  return `<ul class="season-tiers">${tiers.map(({ from, toPlace, prizes }) =>
    `<li><span class="season-places">${placesText(from, toPlace)}</span><span class="season-prizes">${prizes.map(prizeHtml).join('')}</span></li>`).join('')}</ul>`;
}

/** What is going on with a tournament, most important first. */
export function tournamentStatus(cup: ArenaTournamentView, now = Date.now()): string[] {
  const { closesAt, entriesClosed, opensAt, nextRoundAt, entrants, champion, noChampion, calledOff, entered } = cup;
  const lines: string[] = [];
  if (closesAt !== undefined) {
    if (entriesClosed && now < closesAt) lines.push(`No more teams can enter. The first round is fought in ${timeLeftText(closesAt - now)} (${momentText(closesAt)}).`);
    else lines.push(now < closesAt ? `Open for entries for another ${timeLeftText(closesAt - now)} (until ${momentText(closesAt)}). The first round is fought then.` : 'Entries are closing now.');
    lines.push(`${plural(entrants, 'team has', 'teams have')} entered.${entered ? ' Yours is in.' : ''}${entrants < MIN_TOURNAMENT_TEAMS ? ` It needs ${MIN_TOURNAMENT_TEAMS} to go ahead.` : ''}`);
  }
  if (nextRoundAt !== undefined) lines.push(now < nextRoundAt ? `Next round in ${timeLeftText(nextRoundAt - now)} (${momentText(nextRoundAt)}).` : 'A round is being fought now.');
  if (calledOff) lines.push('Too few teams entered the last one, so it was called off.');
  if (champion) lines.push(`${closesAt === undefined ? 'Won' : 'The last one was won'} by ${namesText(champion)}.`);
  if (noChampion) lines.push(`Nobody won${closesAt === undefined ? '' : ' the last one'}, because no team in the final could fight.`);
  if (opensAt !== undefined) lines.push(now < opensAt ? `Teams can enter${closesAt === undefined ? '' : ' the next one'} in ${timeLeftText(opensAt - now)} (${momentText(opensAt)}).` : 'Entries are opening now.');
  return lines.length > 0 ? lines : ['No date is planned.'];
}

export function roundName(index: number, rounds: number): string {
  const left = rounds - index;
  return left === 1 ? 'Final' : left === 2 ? 'Semi-finals' : `Round ${index + 1}`;
}

function bracketMatchHtml({ a, b, winner, neither, score, walkover, own }: ArenaBracketMatchView): string {
  const side = (names: ArenaNames | null, key: 'a' | 'b', games: number | undefined): string => {
    const won = winner === key;
    return `<div class="arena-side"${won ? ' data-won="1"' : ''}><span class="arena-side-names">${names ? escapeHtml(namesText(names)) : `<span class="arena-dim">${neither ? 'Nobody' : 'Not known yet'}</span>`}</span>`
      + `<span class="arena-side-score">${won ? '<span class="arena-through">Won</span>' : ''}${games === undefined ? '' : ` ${games}`}</span></div>`;
  };
  const note = neither ? a === null ? 'No team came this far.' : b === undefined ? 'The team couldn\'t fight.' : 'Neither team could fight.'
    : b === undefined ? 'No opponent in this round.' : walkover ? 'The other team couldn\'t fight.' : '';
  return `<li class="arena-bracket-match"${own ? ' data-own="1"' : ''}>${own ? '<div class="arena-you">Your team</div>' : ''}${side(a, 'a', score?.[0])}${b === undefined ? '' : side(b, 'b', score?.[1])}${note ? `<div class="arena-dim">${note}</div>` : ''}</li>`;
}

function bracketHtml({ id, name, rounds = [], closesAt }: ArenaTournamentView): string {
  if (rounds.length === 0) return '';
  return `
    ${closesAt === undefined ? '' : '<div class="arena-round-name">The last one</div>'}
    <div class="arena-bracket" role="group" tabindex="0" aria-label="${escapeHtml(`Bracket of ${name}`)}" data-bracket="${escapeHtml(id)}">${rounds.map((round, i) => `
      <section class="arena-round"><h3 class="arena-round-name">${roundName(i, rounds.length)}</h3><ul>${round.map(bracketMatchHtml).join('')}</ul></section>`).join('')}
    </div>`;
}

function enterHtml({ id, closesAt, entriesClosed, entered }: ArenaTournamentView, { myTeam }: Pick<ArenaView, 'myTeam'>, busy: boolean, now: number): string {
  if (closesAt === undefined || now >= closesAt || entered || entriesClosed) return '';
  if (!myTeam) return '<p class="arena-problem">Sign up a team for this arena first. Then anyone in it can enter it here.</p>';
  if (myTeam.sitsOut) return '<p class="arena-problem">Your team can\'t fight at the moment, so it can\'t enter. Team says why.</p>';
  return `<div class="arena-actions"><button type="button" class="social-action-btn add-friend" data-act="enter" data-cup="${escapeHtml(id)}"${busyAttr(busy)}>Enter my team</button></div>`;
}

export function tournamentHtml(cup: ArenaTournamentView, arena: Pick<ArenaView, 'myTeam'>, busy: boolean, now = Date.now()): string {
  const { name, maxTeams, roundMinutes } = cup;
  return `
    <section class="arena-cup">
      <h2 class="arena-cup-name">${escapeHtml(name)}</h2>
      ${tournamentStatus(cup, now).map(line => `<p class="arena-status">${escapeHtml(line)}</p>`).join('')}
      <p>The ${maxTeams} highest-rated teams that enter play a knockout, a round ${everyText(roundMinutes)}. Each match is the best of ${TOURNAMENT_GAMES} fights, and no rating changes.</p>
      ${rewardsHtml(cup)}
      ${enterHtml(cup, arena, busy, now)}
      ${bracketHtml(cup)}
    </section>`;
}

/** How a match ended, for the players who were in it. */
export function matchReasonText({ reason, winner, durationMs }: Pick<ArenaMatchLog, 'reason' | 'winner' | 'durationMs'>): string {
  const lasted = plural(Math.max(1, Math.round(durationMs / 1000)), 'second', 'seconds');
  if (reason === 'wipe') return `Over in ${lasted}.`;
  if (reason === 'draw') return `Both teams fell together after ${lasted}.`;
  return winner ? `Time ran out after ${lasted}. The team with more health left won.` : `Time ran out after ${lasted} with both teams on equal health.`;
}
