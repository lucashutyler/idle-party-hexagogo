import { randomUUID } from 'crypto';
import type { ChatMessage, PlayerReport, ReportedGuildText, ReportOutcome, ReportReason } from '@idle-party-rpg/shared';
import { MAX_REPORT_DETAILS, stripTextDirectionControls } from '@idle-party-rpg/shared';
import { RequestLimiter } from '../game/social/ChatRateLimiter.js';
import { renameFields } from '../game/UsernameKeyed.js';
import type { ReportStore } from './ReportStore.js';

export const REPORT_LIMIT = { limit: 5, windowMs: 60 * 60_000 };
export const REPORT_LIMIT_REFUSAL = 'You\'ve sent a lot of reports. Try again in an hour.';
export const REPORT_ALREADY_OPEN = 'You\'ve already reported this player. We\'ll look at it soon.';
export const REPORT_UNKNOWN_PLAYER = 'There\'s no player by that name.';

const MAX_REPORTED_MESSAGES = 20;
const RESOLVED_REPORT_KEEP_MS = 365 * 24 * 60 * 60_000;

export interface NewReport {
  reporter: string;
  target: string;
  reason: ReportReason;
  details: string;
  /** The reporter's own chat history. */
  history: readonly ChatMessage[];
  guild?: ReportedGuildText;
}

/** Player reports waiting for an admin, and what was decided. See docs/architecture/social.md → Reports. */
export class ReportService {
  private reports: PlayerReport[] = [];
  private readonly limits: RequestLimiter;
  private saveChain: Promise<void> = Promise.resolve();

  constructor(private readonly store: ReportStore, private readonly now: () => number = () => Date.now()) {
    this.limits = new RequestLimiter(REPORT_LIMIT, now);
  }

  async load(): Promise<void> {
    this.reports = await this.store.load();
    await this.prune();
  }

  /** Deletes decided reports whose year is up. */
  async prune(): Promise<void> {
    const cutoff = this.now() - RESOLVED_REPORT_KEEP_MS;
    const kept = this.reports.filter(r => !r.resolution || r.resolution.at > cutoff);
    if (kept.length === this.reports.length) return;
    this.reports = kept;
    await this.save();
  }

  list(): readonly PlayerReport[] {
    return this.reports;
  }

  get openCount(): number {
    return this.reports.filter(r => !r.resolution).length;
  }

  /** Returns a refusal to show the reporter, or null once the report is stored. */
  async submit({ reporter, target, reason, details, history, guild }: NewReport): Promise<string | null> {
    if (reporter === target) return REPORT_UNKNOWN_PLAYER;
    if (this.reports.some(r => !r.resolution && r.reporter === reporter && r.target === target)) return REPORT_ALREADY_OPEN;
    if (!this.limits.allows(reporter)) return REPORT_LIMIT_REFUSAL;
    const report: PlayerReport = {
      id: randomUUID(),
      reporter,
      target,
      reason,
      details: stripTextDirectionControls(details).trim().slice(0, MAX_REPORT_DETAILS),
      messages: history
        .filter(m => m.senderUsername === target)
        .slice(-MAX_REPORTED_MESSAGES)
        .map(({ channelType, text, timestamp }) => ({ channelType, text, timestamp })),
      ...(guild ? { guild } : {}),
      createdAt: this.now(),
    };
    this.reports.push(report);
    try {
      await this.save();
    } catch (err) {
      this.reports = this.reports.filter(r => r !== report);
      throw err;
    }
    this.limits.take(report.reporter);
    return null;
  }

  /** What a report quotes stays as it was written. */
  rename(oldUsername: string, newUsername: string): void {
    this.limits.rename(oldUsername, newUsername);
    const naming = this.reports.filter(r => r.reporter === oldUsername || r.target === oldUsername);
    if (naming.length === 0) return;
    for (const report of naming) renameFields(report, ['reporter', 'target'], oldUsername, newUsername);
    this.save().catch(err => console.error('[Reports] Could not save after a rename:', err));
  }

  getOpen(id: string): PlayerReport | null {
    return this.reports.find(r => r.id === id && !r.resolution) ?? null;
  }

  async resolve(id: string, outcome: ReportOutcome, note: string, by: string): Promise<boolean> {
    const report = this.getOpen(id);
    if (!report) return false;
    report.resolution = { outcome, note, by, at: this.now() };
    try {
      await this.save();
    } catch (err) {
      delete report.resolution;
      throw err;
    }
    return true;
  }

  private save(): Promise<void> {
    const write = (): Promise<void> => this.store.save(this.reports);
    this.saveChain = this.saveChain.then(write, write);
    return this.saveChain;
  }
}
