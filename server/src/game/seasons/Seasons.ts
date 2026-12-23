import { isDeepStrictEqual } from 'util';
import {
  PAST_SEASONS_KEPT, SEASON_BOARD_INFO, SEASON_GUILD_MEMBER_DAYS, SEASON_ROWS, currentSeasonRun, nextSeasonStart, seasonBracketOf, seasonProblems, seasonRewardAt,
} from '@idle-party-rpg/shared';
import type {
  PastSeasonView, SeasonAdminStatus, SeasonDefinition, SeasonLadder, SeasonLadderView, SeasonPrize, SeasonRow, SeasonView, ServerSeasonMessage,
} from '@idle-party-rpg/shared';
import { renameInList, renameMapKey, renamed } from '../UsernameKeyed.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import type { GuildSeasonScore, PastSeason, PastSeasonRow, PlayerSeasonScore, SavedSeasons, SeasonStore, SeasonWinner } from './SeasonStore.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10_000;

export interface SeasonGuild {
  name: string;
  tag?: string;
  members: readonly { username: string; joinedAt: number }[];
}

export interface SeasonWorld {
  definitions(): Iterable<SeasonDefinition>;
  prize(cosmeticId: string): SeasonPrize | undefined;
  /** They have an account and aren't suspended. */
  isPlayer(username: string): boolean;
  isStaff(username: string): boolean;
  /** Undefined once it has closed. */
  guild(guildId: string): SeasonGuild | undefined;
  /** Teams that have fought enough to place, best first. */
  arenaStandings(arenaId: string): { teamId: string; members: string[]; rating: number }[];
  arenaTeamOf(arenaId: string, username: string): string | null;
  /** Some matches of a round are still to be fought. */
  isArenaMidRound(arenaId: string): boolean;
}

export interface SeasonReader {
  username: string;
  level: number;
  guildId: string | null;
}

interface RunningSeason {
  occurrence: string;
  startsAt: number;
  endsAt: number;
  definition: SeasonDefinition;
  players: Map<string, PlayerSeasonScore>;
  guilds: Map<string, GuildSeasonScore>;
}

/** `key` is a username, or the id of a guild or an arena team. */
interface Place {
  key: string;
  /** The players of a team. */
  members?: string[];
  score: number;
  rank: number;
}

/** Hands these their prizes, and resolves once that would survive a crash. Doing it twice must change nothing. */
export type GrantPrizes = (winners: readonly SeasonWinner[]) => Promise<void>;

/** The season under way, the last few, and who is owed what. See docs/architecture/content.md → Seasons. */
export class Seasons implements UsernameKeyed {
  private store?: SeasonStore;
  private current?: RunningSeason;
  private past: PastSeason[] = [];
  /** The live definition last compared with the running copy. */
  private seenDefinition?: SeasonDefinition;
  private hasStartedOne = false;
  private isDirty = false;
  private writes: Promise<void> = Promise.resolve();
  private isSettling = false;
  private retryAt = 0;

  constructor(private readonly world: SeasonWorld, private readonly now: () => number = () => Date.now()) {}

  async open(store: SeasonStore): Promise<void> {
    const saved = await store.load();
    this.store = store;
    if (!saved) return;
    const { current } = saved;
    this.current = current && { ...current, players: new Map(Object.entries(current.players)), guilds: new Map(Object.entries(current.guilds)) };
    this.past = saved.past;
  }

  get isRunning(): boolean {
    return this.current !== undefined;
  }

  /** An arena of this season has matches left to fight, and the season can't end before that. */
  get isFinishingRound(): boolean {
    return !!this.current && arenasOf(this.current.definition.ladders).some(id => this.world.isArenaMidRound(id));
  }

  addXp({ username, level, guildId }: SeasonReader, xp: number): void {
    const season = this.seasonNow();
    if (!season || xp <= 0) return;
    const { ladders } = season.definition;
    const score = season.players.get(username);
    if (score && (seasonBracketOf(ladders, score.level) || !seasonBracketOf(ladders, level))) score.xp += xp;
    else season.players.set(username, { xp, level });
    if (guildId) guildScoreOf(season, guildId).xp += xp;
    this.isDirty = true;
  }

  addClear(guildId: string): void {
    const season = this.seasonNow();
    if (!season) return;
    guildScoreOf(season, guildId).clears += 1;
    this.isDirty = true;
  }

  /** Ends a season that is over and starts one that is due. True once for each start. */
  tick(): boolean {
    this.roll();
    const { hasStartedOne } = this;
    this.hasStartedOne = false;
    return hasStartedOne;
  }

  /** Ends the season now for the staff, with prizes or without. That run never starts again. */
  endNow(occurrence: string, award: boolean): boolean {
    this.roll();
    if (this.current?.occurrence !== occurrence || this.isFinishingRound) return false;
    this.close(this.current, this.now(), award);
    this.start();
    return true;
  }

  /**
   * Hands out what is owed. The final standings are on disk before the first prize, and prizes are only marked as given
   * once `grant` has kept them, so a crash at any point repeats a prize instead of losing it or picking other winners.
   */
  async settle(grant: GrantPrizes, tell: (season: PastSeason, winners: readonly SeasonWinner[]) => void): Promise<void> {
    if (this.isSettling || this.now() < this.retryAt || !this.past.some(({ owed }) => owed)) return;
    this.isSettling = true;
    try {
      await this.flush();
      for (const season of this.past.filter(({ owed }) => owed)) {
        const winners = season.owed!;
        await grant(winners);
        tell(season, winners);
        delete season.owed;
        this.isDirty = true;
        await this.flush().catch(err => console.error('[Seasons] Failed to note that prizes were given; trying again with the next save:', err));
      }
    } catch (err) {
      this.retryAt = this.now() + RETRY_MS;
      console.error('[Seasons] Failed to hand out prizes; trying again soon:', err);
    } finally {
      this.isSettling = false;
    }
  }

  /** Rejects when the standings can't be written; the next flush tries again. */
  flush(): Promise<void> {
    const write = async (): Promise<void> => {
      if (!this.isDirty || !this.store) return;
      this.isDirty = false;
      try {
        await this.store.save(this.snapshot());
      } catch (err) {
        this.isDirty = true;
        throw err;
      }
    };
    this.writes = this.writes.then(write, write);
    return this.writes;
  }

  rename(oldUsername: string, newUsername: string): void {
    if (this.current) renameMapKey(this.current.players, oldUsername, newUsername);
    for (const { ladders, owed = [] } of this.past) {
      for (const row of [...ladders.flatMap(({ rows }) => rows), ...owed]) {
        if ('username' in row) row.username = renamed(row.username, oldUsername, newUsername);
        else if ('members' in row) renameInList(row.members, oldUsername, newUsername);
      }
    }
    this.isDirty = true;
    this.flush().catch(err => console.error('[Seasons] Failed to save a new name; trying again with the next save:', err));
  }

  /** The titles and badges that the season under way, or one still paying out, would give with these seasons as content, each with that season's name. */
  prizesInPlay(seasons: Iterable<SeasonDefinition>): Map<string, string> {
    const prizes = new Map<string, string>();
    for (const { name, owed = [] } of this.past) for (const { cosmeticIds } of owed) for (const id of cosmeticIds) prizes.set(id, name);
    if (this.current) {
      const { name, ladders } = withEdits(this.current.definition, seasons);
      for (const { rewards } of ladders) for (const { cosmeticIds } of rewards) for (const id of cosmeticIds) prizes.set(id, name);
    }
    return prizes;
  }

  view(reader: SeasonReader): Omit<ServerSeasonMessage, 'type'> {
    this.roll();
    const next = this.next();
    return {
      ...(this.current ? { current: this.viewOf(this.current, reader) } : {}),
      ...(next ? { next } : {}),
      past: this.past.slice(0, PAST_SEASONS_KEPT).map(season => this.viewOfPast(season, reader)),
    };
  }

  status(): SeasonAdminStatus {
    const { current, next } = this.view({ username: '', level: 0, guildId: null });
    return {
      ...(current && this.current ? { current: { ...current, occurrence: this.current.occurrence } } : {}),
      ...(next ? { next } : {}),
      past: this.past.map(season => ({ ...this.viewOfPast(season), ...(season.owed ? { owed: season.owed.length } : {}) })),
    };
  }

  /** By arena id: the run its ratings belong to, which changes when a season with that arena starts and when it ends. */
  arenaRuns(): Map<string, string> {
    const runs = new Map<string, string>();
    for (const { occurrence, ladders } of [...this.past].reverse()) for (const id of arenasOf(ladders)) runs.set(id, `${occurrence} over`);
    if (this.current) for (const id of arenasOf(this.current.definition.ladders)) runs.set(id, this.current.occurrence);
    return runs;
  }

  /** Arenas that mustn't start a round, because their season is over and only waits for the round under way. */
  arenasToHold(): string[] {
    return this.current && this.isOver(this.current) ? arenasOf(this.current.definition.ladders) : [];
  }

  private seasonNow(): RunningSeason | undefined {
    if (this.current && this.isOver(this.current)) this.roll();
    return this.current && !this.isOver(this.current) ? this.current : undefined;
  }

  private isOver({ endsAt }: RunningSeason): boolean {
    return this.now() >= endsAt;
  }

  private roll(): void {
    if (this.current && this.isOver(this.current)) {
      if (this.isFinishingRound) return;
      this.close(this.current, this.current.endsAt, true);
    }
    if (this.current) this.takeEdits(this.current);
    else this.start();
  }

  private start(): void {
    const now = this.now();
    const due = [...this.world.definitions()].filter(season => seasonProblems(season).length === 0).flatMap((definition) => {
      const run = currentSeasonRun(definition.schedule, now);
      return run && !this.hasRunOver(definition.id, run.startsAt) ? [{ occurrence: `${definition.id}@${run.startsAt}`, ...run, definition }] : [];
    }).sort((a, b) => a.startsAt - b.startsAt)[0];
    if (!due) return;
    this.current = { ...due, definition: structuredClone(due.definition), players: new Map(), guilds: new Map() };
    this.seenDefinition = due.definition;
    this.hasStartedOne = true;
    this.isDirty = true;
  }

  /** Dates it already had don't give a season a second run, however they are edited afterwards. */
  private hasRunOver(seasonId: string, startsAt: number): boolean {
    return this.past.some(({ occurrence, plannedEnd }) => occurrence.startsWith(`${seasonId}@`) && startsAt < plannedEnd);
  }

  private takeEdits(season: RunningSeason): void {
    const live = [...this.world.definitions()].find(({ id }) => id === season.definition.id);
    if (!live || live === this.seenDefinition) return;
    this.seenDefinition = live;
    const definition = withEdits(season.definition, [live]);
    if (isDeepStrictEqual(definition, season.definition)) return;
    season.definition = definition;
    this.isDirty = true;
  }

  private close(season: RunningSeason, endsAt: number, award: boolean): void {
    const { occurrence, startsAt, definition: { name, icon, ladders } } = season;
    const standings = ladders.map(ladder => ({ ladder, places: this.placesOn(season, ladder) }));
    const owed = award ? this.winnersOf(standings, endsAt) : [];
    const ended: PastSeason = {
      occurrence, name, ...(icon ? { icon } : {}), startsAt, endsAt, plannedEnd: season.endsAt,
      ladders: standings.map(({ ladder: { id, name: ladderName, board, rewards }, places }) => ({
        id, name: ladderName, board,
        rows: places.filter(({ rank }, index) => index < SEASON_ROWS || (award && seasonRewardAt(rewards, rank))).map(place => this.pastRow(board.kind, place)),
      })),
      ...(owed.length > 0 ? { owed } : {}),
    };
    this.past = [ended, ...this.past].filter((past, index) => index < PAST_SEASONS_KEPT || past.owed);
    this.current = undefined;
    this.seenDefinition = undefined;
    this.isDirty = true;
  }

  private teamName(members: readonly string[]): string {
    return members.map(name => (this.world.isPlayer(name) ? name : 'a former player')).join(', ');
  }

  private pastRow(kind: SeasonLadder['board']['kind'], { key, score, rank, members }: Place): PastSeasonRow {
    if (members) return { rank, score, members: [...members] };
    return SEASON_BOARD_INFO[kind].of === 'player' ? { rank, score, username: key } : { rank, score, guildId: key, guildName: this.world.guild(key)?.name ?? '' };
  }

  private winnersOf(standings: readonly { ladder: SeasonLadder; places: Place[] }[], endsAt: number): SeasonWinner[] {
    const winners = new Map<string, SeasonWinner>();
    const award = (username: string, cosmeticIds: readonly string[], place: SeasonWinner['places'][number]): void => {
      const winner = winners.get(username) ?? { username, cosmeticIds: [], places: [] };
      winner.cosmeticIds = [...new Set([...winner.cosmeticIds, ...cosmeticIds])];
      winner.places.push(place);
      winners.set(username, winner);
    };
    const joinedBy = endsAt - SEASON_GUILD_MEMBER_DAYS * DAY_MS;
    for (const { ladder, places } of standings) {
      for (const { key, rank, members } of places) {
        const reward = seasonRewardAt(ladder.rewards, rank);
        if (!reward) break;
        const place = { ladder: ladder.name, rank };
        if (SEASON_BOARD_INFO[ladder.board.kind].of === 'player') {
          award(key, reward.cosmeticIds, place);
          continue;
        }
        if (members) {
          for (const username of members) if (this.canPlace(username)) award(username, reward.cosmeticIds, { ...place, isTeam: true });
          continue;
        }
        const guild = this.world.guild(key)!;
        for (const { username, joinedAt } of guild.members) {
          if (joinedAt <= joinedBy && this.canPlace(username)) award(username, reward.cosmeticIds, { ...place, guildName: guild.name });
        }
      }
    }
    return [...winners.values()];
  }

  private canPlace(username: string): boolean {
    return this.world.isPlayer(username) && !this.world.isStaff(username);
  }

  /** Best first. Leaves out staff and teams with staff in them, suspended players and guilds that have closed. */
  private placesOn(season: RunningSeason, ladder: SeasonLadder): Place[] {
    const { board } = ladder;
    const scores: Omit<Place, 'rank'>[] = board.kind === 'arena'
      ? this.world.arenaStandings(board.arenaId).filter(({ members }) => members.some(name => this.canPlace(name)) && !members.some(name => this.world.isStaff(name))).map(({ teamId, members, rating }) => ({ key: teamId, score: rating, members }))
      : [...this.scoresOn(season, ladder)].filter(([, score]) => score > 0).map(([key, score]) => ({ key, score }));
    const places: Place[] = [];
    scores.sort((a, b) => b.score - a.score).forEach((entry, index) => {
      const above = places[index - 1];
      places.push({ ...entry, rank: above?.score === entry.score ? above.rank : index + 1 });
    });
    return places;
  }

  private* scoresOn({ definition, players, guilds }: RunningSeason, { id, board }: SeasonLadder): Iterable<[string, number]> {
    if (board.kind === 'player_xp') {
      for (const [username, { xp, level }] of players) if (seasonBracketOf(definition.ladders, level)?.id === id && this.canPlace(username)) yield [username, xp];
    } else if (board.kind !== 'arena') {
      for (const [guildId, { xp, clears }] of guilds) if (this.world.guild(guildId)) yield [guildId, board.kind === 'guild_xp' ? xp : clears];
    }
  }

  private viewOf(season: RunningSeason, reader: SeasonReader): SeasonView {
    const { startsAt, endsAt, definition: { name, description, icon, ladders }, players } = season;
    const bracket = seasonBracketOf(ladders, players.get(reader.username)?.level ?? reader.level) ?? seasonBracketOf(ladders, reader.level);
    const isStaff = reader.username !== '' && this.world.isStaff(reader.username);
    return {
      name, description, ...(icon ? { icon } : {}), startsAt, endsAt,
      ladders: ladders.map((ladder): SeasonLadderView => {
        const isOfPlayers = SEASON_BOARD_INFO[ladder.board.kind].of === 'player';
        const { board } = ladder;
        const ownKey = isOfPlayers ? reader.username : board.kind === 'arena' ? this.world.arenaTeamOf(board.arenaId, reader.username) : reader.guildId;
        const places = this.placesOn(season, ladder);
        const toRow = ({ key, rank, score, members }: Place): SeasonRow => {
          const guild = isOfPlayers || members ? undefined : this.world.guild(key);
          return { rank, name: (members && this.teamName(members)) ?? guild?.name ?? key, ...(guild?.tag ? { tag: guild.tag } : {}), score, ...(key === ownKey ? { own: true as const } : {}) };
        };
        const own = places.find(({ key }) => key === ownKey);
        return {
          id: ladder.id, name: ladder.name, board: ladder.board,
          rewards: ladder.rewards.map(({ toRank, cosmeticIds }) => ({ toRank, prizes: cosmeticIds.flatMap(id => this.world.prize(id) ?? []) })),
          rows: places.slice(0, SEASON_ROWS).map(toRow),
          ...(own ? { own: toRow(own) } : {}),
          entrants: places.length,
          ...((isOfPlayers ? ladder === bracket && !isStaff : ownKey !== null) ? { counts: true as const } : {}),
        };
      }),
    };
  }

  private viewOfPast({ occurrence, name, icon, startsAt, endsAt, ladders }: PastSeason, reader?: SeasonReader): PastSeasonView {
    const toRow = (row: PastSeasonRow): SeasonRow => {
      const { rank, score } = row;
      if ('username' in row) {
        return { rank, name: this.world.isPlayer(row.username) ? row.username : null, score, ...(row.username === reader?.username ? { own: true as const } : {}) };
      }
      if ('members' in row) {
        return { rank, name: this.teamName(row.members), score, ...(reader && row.members.includes(reader.username) ? { own: true as const } : {}) };
      }
      const tag = this.world.guild(row.guildId)?.tag;
      return { rank, name: row.guildName, ...(tag ? { tag } : {}), score, ...(row.guildId === reader?.guildId ? { own: true as const } : {}) };
    };
    const shown = (rows: readonly PastSeasonRow[]): SeasonRow[] => rows.map(toRow).filter(({ own }, index) => index < SEASON_ROWS || own);
    return { occurrence, name, ...(icon ? { icon } : {}), startsAt, endsAt, ladders: ladders.map(({ id, name: ladderName, board, rows }) => ({ id, name: ladderName, board, rows: shown(rows) })) };
  }

  private next(): ServerSeasonMessage['next'] {
    if (this.current) return undefined;
    const now = this.now();
    const coming = [...this.world.definitions()].filter(season => seasonProblems(season).length === 0).flatMap(({ id, name, icon, schedule }) => {
      let startsAt = nextSeasonStart(schedule, now);
      while (startsAt !== null && this.hasRunOver(id, startsAt)) startsAt = nextSeasonStart(schedule, startsAt);
      return startsAt === null ? [] : [{ name, ...(icon ? { icon } : {}), startsAt }];
    });
    return coming.sort((a, b) => a.startsAt - b.startsAt)[0];
  }

  private snapshot(): SavedSeasons {
    const { current, past } = this;
    return {
      ...(current ? { current: { ...current, players: Object.fromEntries(current.players), guilds: Object.fromEntries(current.guilds) } } : {}),
      past,
    };
  }
}

function arenasOf(ladders: readonly Pick<SeasonLadder, 'board'>[]): string[] {
  return ladders.flatMap(({ board }) => (board.kind === 'arena' ? [board.arenaId] : []));
}

/** Texts and prizes follow the live entry. The dates, and which ladders there are and what they count, stay as the season began. */
function withEdits(running: SeasonDefinition, seasons: Iterable<SeasonDefinition>): SeasonDefinition {
  const { id, schedule, ladders } = running;
  const live = [...seasons].find(season => season.id === id);
  if (!live || seasonProblems(live).length > 0) return running;
  return {
    ...live, id, schedule,
    ladders: ladders.map((ladder) => {
      const edited = live.ladders.find(other => other.id === ladder.id && isDeepStrictEqual(other.board, ladder.board));
      return edited ? structuredClone(edited) : ladder;
    }),
  };
}

function guildScoreOf({ guilds }: RunningSeason, guildId: string): GuildSeasonScore {
  const score = guilds.get(guildId) ?? { xp: 0, clears: 0 };
  guilds.set(guildId, score);
  return score;
}
