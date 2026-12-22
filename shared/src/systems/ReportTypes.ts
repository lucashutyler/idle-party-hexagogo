import type { ChatChannelType } from './SocialTypes.js';

export const REPORT_REASONS = {
  harassment: 'Harassment or threats',
  hate: 'Hateful or offensive language',
  name: 'Offensive name',
  spam: 'Spam or advertising',
  cheating: 'Cheating or using bots',
  other: 'Something else',
} as const;

export type ReportReason = keyof typeof REPORT_REASONS;
export type ReportOutcome = 'dismissed' | 'warned' | 'suspended';

export const MAX_REPORT_DETAILS = 500;
export const MAX_REPORT_NOTE = 500;

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(REPORT_REASONS, value);
}

/** A player's chat lines refused in about the last day. Kept in memory only, for staff. */
export interface ChatRefusalCount {
  spam: number;
  tooFast: number;
  lastAt: number;
}

export interface ReportedMessage {
  channelType: ChatChannelType;
  text: string;
  timestamp: number;
}

export interface ReportedGuildEvent {
  id: string;
  title: string;
}

/**
 * The message, description and planned events are only there if the target wrote them and the reporter could read them, and then `name`
 * and `tag` are the reporter's guild, which the target may have left. Otherwise they are the target's guild.
 */
export interface ReportedGuildText {
  /** Absent on reports from before staff could clear guild text. */
  id?: string;
  name: string;
  tag?: string;
  motd?: string;
  description?: string;
  events?: ReportedGuildEvent[];
}

/** What a reported guild shows now, for staff to clear. */
export interface CurrentGuildText {
  name: string;
  tag?: string;
  motd?: string;
  description?: string;
  /** What is planned, and reported events whose name is still in the guild's log. */
  events?: ReportedGuildEvent[];
}

export interface PlayerReport {
  id: string;
  reporter: string;
  target: string;
  reason: ReportReason;
  details: string;
  /** The target's latest messages in the reporter's own chat history, oldest first. */
  messages: ReportedMessage[];
  guild?: ReportedGuildText;
  createdAt: number;
  resolution?: {
    outcome: ReportOutcome;
    /** With `warned`, the text the player was sent. */
    note: string;
    by: string;
    at: number;
  };
}

export interface ClientReportPlayerMessage {
  type: 'report_player';
  username: string;
  reason: ReportReason;
  details: string;
}

export interface ServerReportResultMessage {
  type: 'report_result';
  ok: boolean;
  message: string;
}
