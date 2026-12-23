import { randomUUID } from 'crypto';
import type {
  ClientRequestThemeSubmissionsMessage, ClientSubmitThemeMessage, ClientWithdrawThemeMessage, ServerThemeSubmissionsMessage, ThemeDefinition, ThemeDesign, ThemeSubmission, ThemeSubmissionStatus,
} from '@idle-party-rpg/shared';
import { MAX_WAITING_THEMES, themeDesignProblems } from '@idle-party-rpg/shared';
import { hasBlockedTerm, hasBlockedTermInText } from '../auth/nameFilter.js';
import { nameOf } from '../game/UsernameKeyed.js';
import type { LiveName } from '../game/UsernameKeyed.js';
import type { ThemeSubmissionStore } from './ThemeSubmissionStore.js';

const DAY_MS = 24 * 60 * 60_000;
export const THEMES_PER_DAY = 5;
export const DECIDED_THEME_KEEP_MS = 90 * DAY_MS;

export const NOT_AN_AUTHOR = 'Staff haven\'t turned on sending themes for your account.';
export const TOO_MANY_WAITING = `You already have ${MAX_WAITING_THEMES} themes waiting. Withdraw one, or wait for an answer.`;
export const TOO_MANY_TODAY = `You can send ${THEMES_PER_DAY} themes a day. Try again tomorrow.`;
export const BLOCKED_THEME_TEXT = 'That name or description can\'t be used.';
export const NOT_WAITING = 'That theme is no longer waiting for an answer.';
const FAILED = 'That didn\'t work. Please try again.';

type ThemeMessage = ClientSubmitThemeMessage | ClientWithdrawThemeMessage | ClientRequestThemeSubmissionsMessage;
export type ThemeDecision = { success: true; submission: ThemeSubmission; again: boolean } | { success: false; status: number; error: string };

const GONE: ThemeDecision = { success: false, status: 409, error: NOT_WAITING };

function hasBlockedWords({ name, description = '' }: ThemeDesign): boolean {
  return hasBlockedTerm(name) || hasBlockedTermInText(name) || hasBlockedTermInText(description);
}

/** Themes sent in by players, and what staff answered. See docs/architecture/content.md → Themes. */
export class ThemeSubmissionService {
  private submissions: ThemeSubmission[] = [];
  /** Being accepted: the draft is written first, so nothing else may decide it meanwhile. */
  private readonly accepting = new Set<string>();
  /** Out of the list while their deletion is saved. A failed save puts them back, so a rename covers them too. */
  private readonly dropping = new Set<ThemeSubmission>();
  private saveChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: ThemeSubmissionStore,
    private readonly isAuthor: (username: string) => boolean,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async load(): Promise<void> {
    this.submissions = await this.store.load();
    await this.prune();
  }

  /** Deletes answered and withdrawn submissions whose time is up. */
  async prune(): Promise<void> {
    const cutoff = this.now() - DECIDED_THEME_KEEP_MS;
    await this.drop(this.submissions.filter(s => s.decision && s.decision.at <= cutoff));
  }

  get waitingCount(): number {
    return this.submissions.filter(s => s.status === 'waiting').length;
  }

  list(): ThemeSubmission[] {
    return [...this.submissions].reverse();
  }

  async handle(name: LiveName, message: ThemeMessage): Promise<ServerThemeSubmissionsMessage> {
    let error: string | null = null;
    try {
      if (message.type === 'submit_theme') error = await this.submit(nameOf(name), message.theme, message.showName);
      if (message.type === 'withdraw_theme') error = await this.withdraw(nameOf(name), message.id);
    } catch (err) {
      console.error('[Themes] Could not store a submission:', err);
      error = FAILED;
    }
    const username = nameOf(name);
    const own = this.list().filter(s => s.author === username);
    return {
      type: 'theme_submissions',
      canSubmit: this.isAuthor(username),
      submissions: own.map(({ id, theme, showName, status, createdAt, decision }) => (
        { id, theme, showName, status, createdAt, ...(decision?.reason && { reason: decision.reason }) }
      )),
      ...(error && { error }),
    };
  }

  /**
   * Writes the theme into a draft with `write`, then marks it accepted. A retry after a failure uses the same theme id.
   * One accepted before is only written, so a lost draft can be made good; `again` tells `write` and the caller.
   */
  async accept(id: string, by: string, write: (theme: ThemeDefinition, again: boolean) => Promise<{ status: number; error: string } | null>): Promise<ThemeDecision> {
    const submission = this.open(id, 'waiting', 'accepted');
    if (!submission) return GONE;
    const again = submission.status === 'accepted';
    const { theme, showName, author } = submission;
    const themeId = `player-${id.replace(/-/g, '').slice(0, 8)}`;
    this.accepting.add(id);
    try {
      const refused = await write({ ...theme, id: themeId, ...(showName && { credit: author }) }, again);
      if (refused) return { success: false, ...refused };
      if (!again) await this.decide(submission, 'accepted', { at: this.now(), by, themeId });
      return { success: true, submission, again };
    } finally {
      this.accepting.delete(id);
    }
  }

  async decline(id: string, by: string, reason: string): Promise<ThemeDecision> {
    const submission = this.open(id, 'waiting');
    if (!submission) return GONE;
    await this.decide(submission, 'declined', { at: this.now(), by, reason });
    return { success: true, submission, again: false };
  }

  async remove(id: string): Promise<boolean> {
    const submission = this.submissions.find(s => s.id === id);
    if (!submission || this.accepting.has(id)) return false;
    await this.drop([submission]);
    return true;
  }

  /** The credit on a theme already written into a draft stays as it was. */
  rename(oldUsername: string, newUsername: string): void {
    const own = [...this.submissions, ...this.dropping].filter(s => s.author === oldUsername);
    if (own.length === 0) return;
    for (const submission of own) submission.author = newUsername;
    this.save().catch(err => console.error('[Themes] Could not save after a rename:', err));
  }

  private async submit(author: string, theme: ThemeDesign, showName: boolean): Promise<string | null> {
    if (!this.isAuthor(author)) return NOT_AN_AUTHOR;
    const problems = themeDesignProblems(theme);
    if (problems.length > 0) return problems.join(' ');
    if (hasBlockedWords(theme)) return BLOCKED_THEME_TEXT;
    const own = this.submissions.filter(s => s.author === author);
    if (own.filter(s => s.status === 'waiting').length >= MAX_WAITING_THEMES) return TOO_MANY_WAITING;
    if (own.filter(s => s.createdAt > this.now() - DAY_MS).length >= THEMES_PER_DAY) return TOO_MANY_TODAY;
    const submission: ThemeSubmission = { id: randomUUID(), author, theme, showName, status: 'waiting', createdAt: this.now() };
    this.submissions.push(submission);
    try {
      await this.save();
    } catch (err) {
      this.submissions = this.submissions.filter(s => s !== submission);
      throw err;
    }
    return null;
  }

  private async withdraw(author: string, id: string): Promise<string | null> {
    const submission = this.open(id, 'waiting');
    if (submission?.author !== author) return NOT_WAITING;
    await this.decide(submission, 'withdrawn', { at: this.now() });
    return null;
  }

  private open(id: string, ...statuses: ThemeSubmissionStatus[]): ThemeSubmission | undefined {
    return this.accepting.has(id) ? undefined : this.submissions.find(s => s.id === id && statuses.includes(s.status));
  }

  /** Puts them back when saving fails: they are still in the file. */
  private async drop(gone: readonly ThemeSubmission[]): Promise<void> {
    if (gone.length === 0) return;
    this.submissions = this.submissions.filter(s => !gone.includes(s));
    for (const submission of gone) this.dropping.add(submission);
    try {
      await this.save();
    } catch (err) {
      this.submissions = [...this.submissions, ...gone].sort((a, b) => a.createdAt - b.createdAt);
      throw err;
    } finally {
      for (const submission of gone) this.dropping.delete(submission);
    }
  }

  private async decide(submission: ThemeSubmission, status: ThemeSubmission['status'], decision: NonNullable<ThemeSubmission['decision']>): Promise<void> {
    submission.status = status;
    submission.decision = decision;
    try {
      await this.save();
    } catch (err) {
      submission.status = 'waiting';
      delete submission.decision;
      throw err;
    }
  }

  private save(): Promise<void> {
    const write = (): Promise<void> => this.store.save(this.submissions);
    this.saveChain = this.saveChain.then(write, write);
    return this.saveChain;
  }
}
