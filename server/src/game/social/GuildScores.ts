import { GUILD_LEADERBOARD_ROWS, guildWeekStart } from '@idle-party-rpg/shared';
import type { GuildInfo, GuildScoreOrder, GuildScoreRow, GuildScoreTable } from '@idle-party-rpg/shared';
import type { GuildScore, PastGuildScore, SavedGuildScores } from './GuildScoreStore.js';

/** What each guild's members earned this week, and how last week ended. See docs/architecture/social.md → Guild leaderboard. */
export class GuildScores {
  private weekStart: number;
  private scores = new Map<string, GuildScore>();
  private last: SavedGuildScores['last'];

  constructor(private readonly infoOf: (guildId: string) => GuildInfo | undefined, private readonly now: () => number = () => Date.now()) {
    this.weekStart = guildWeekStart(now());
  }

  restore(saved: SavedGuildScores | undefined): void {
    if (!saved) return;
    this.weekStart = saved.weekStart;
    this.scores = new Map(saved.scores.map(score => [score.guildId, { ...score }]));
    this.last = saved.last;
  }

  snapshot(): SavedGuildScores {
    return { weekStart: this.weekStart, scores: [...this.scores.values()], ...(this.last ? { last: this.last } : {}) };
  }

  addXp(guildId: string, xp: number): void {
    if (xp > 0) this.scoreOf(guildId).xp += xp;
  }

  addClear(guildId: string): void {
    this.scoreOf(guildId).clears += 1;
  }

  /** Closes the week once Monday 00:00 UTC has passed. A clock that went back changes nothing. */
  rollOver(): boolean {
    const week = guildWeekStart(this.now());
    if (week <= this.weekStart) return false;
    this.last = { weekStart: this.weekStart, scores: this.namedScores() };
    this.scores.clear();
    this.weekStart = week;
    return true;
  }

  /** The top guilds of each order, plus `ownGuildId`'s row wherever it is. */
  tables(ownGuildId: string | null): { current: GuildScoreTable; last: GuildScoreTable | null } {
    this.rollOver();
    return {
      current: { weekStart: this.weekStart, rows: this.rows(this.namedScores(), ownGuildId) },
      last: this.last ? { weekStart: this.last.weekStart, rows: this.rows(this.last.scores, ownGuildId) } : null,
    };
  }

  private scoreOf(guildId: string): GuildScore {
    this.rollOver();
    let score = this.scores.get(guildId);
    if (!score) {
      score = { guildId, xp: 0, clears: 0 };
      this.scores.set(guildId, score);
    }
    return score;
  }

  /** Leaves out guilds that have closed. */
  private namedScores(): PastGuildScore[] {
    return [...this.scores.values()].flatMap((score) => {
      const info = this.infoOf(score.guildId);
      return info ? [{ ...score, name: info.name }] : [];
    });
  }

  private rows(scores: readonly PastGuildScore[], ownGuildId: string | null): GuildScoreRow[] {
    const xpRanks = ranksBy(scores, 'xp');
    const clearsRanks = ranksBy(scores, 'clears');
    const listed = (rank: number | undefined): boolean => rank !== undefined && rank <= GUILD_LEADERBOARD_ROWS;
    return scores
      .filter(({ guildId }) => guildId === ownGuildId || listed(xpRanks.get(guildId)) || listed(clearsRanks.get(guildId)))
      .map(({ guildId, name, xp, clears }) => {
        const tag = this.infoOf(guildId)?.tag;
        return {
          guildId,
          name,
          ...(tag ? { tag } : {}),
          xp,
          clears,
          xpRank: xpRanks.get(guildId) ?? null,
          clearsRank: clearsRanks.get(guildId) ?? null,
        };
      });
  }
}

/** Equal scores share a rank, and the next one skips ahead: 1, 2, 2, 4. */
function ranksBy(scores: readonly GuildScore[], order: GuildScoreOrder): Map<string, number> {
  const sorted = scores.filter(score => score[order] > 0).sort((a, b) => b[order] - a[order]);
  const ranks = new Map<string, number>();
  sorted.forEach((score, i) => {
    const above = sorted[i - 1];
    ranks.set(score.guildId, above && above[order] === score[order] ? ranks.get(above.guildId)! : i + 1);
  });
  return ranks;
}
