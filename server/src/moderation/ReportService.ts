import { randomUUID } from 'crypto';
import type { ChatMessage, PlayerReport, ReportOutcome, ReportReason } from '@idle-party-rpg/shared';
import { MAX_REPORT_DETAILS, stripTextDirectionControls } from '@idle-party-rpg/shared';
import { RequestLimiter } from '../game/social/ChatRateLimiter.js';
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
  }

  list(): readonly PlayerReport[] {
    return this.reports;
  }

  get openCount(): number {
    return this.reports.filter(r => !r.resolution).length;
  }

  /** Returns a refusal to show the reporter, or null once the report is stored. */
  async submit({ reporter, target, reason, details, history }: NewReport): Promise<string | null> {
    if (reporter === target) return REPORT_UNKNOWN_PLAYER;
    if (this.reports.some(r => !r.resolution && r.reporter === reporter && r.target === target)) return REPORT_ALREADY_OPEN;
    if (!this.limits.allows(reporter)) return REPORT_LIMIT_REFUSAL;
    this.limits.take(reporter);
    this.reports.push({
      id: randomUUID(),
      reporter,
      target,
      reason,
      details: stripTextDirectionControls(details).trim().slice(0, MAX_REPORT_DETAILS),
      messages: history
        .filter(m => m.senderUsername === target)
        .slice(-MAX_REPORTED_MESSAGES)
        .map(({ channelType, text, timestamp }) => ({ channelType, text, timestamp })),
      createdAt: this.now(),
    });
    await this.save();
    return null;
  }

  getOpen(id: string): PlayerReport | null {
    return this.reports.find(r => r.id === id && !r.resolution) ?? null;
  }

  async resolve(id: string, outcome: ReportOutcome, note: string, by: string): Promise<boolean> {
    const report = this.getOpen(id);
    if (!report) return false;
    report.resolution = { outcome, note, by, at: this.now() };
    await this.save();
    return true;
  }

  private save(): Promise<void> {
    const cutoff = this.now() - RESOLVED_REPORT_KEEP_MS;
    this.reports = this.reports.filter(r => !r.resolution || r.resolution.at > cutoff);
    const write = (): Promise<void> => this.store.save(this.reports);
    this.saveChain = this.saveChain.then(write, write);
    return this.saveChain;
  }
}
