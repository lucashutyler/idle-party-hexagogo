import { cleanGuildMotd } from './GuildTypes.js';

export const MAX_GUILD_EVENTS = 10;
export const MAX_GUILD_EVENT_TITLE = 60;
/** How soon and how far ahead an event can start. */
export const GUILD_EVENT_MIN_LEAD_MS = 5 * 60_000;
export const GUILD_EVENT_MAX_AHEAD_MS = 60 * 24 * 60 * 60_000;
export const GUILD_EVENT_REMINDER_MS = 15 * 60_000;
/** How long an event stays listed after it starts. */
export const GUILD_EVENT_KEEP_MS = 2 * 60 * 60_000;

export const GUILD_EVENT_ANSWERS = ['going', 'maybe', 'no'] as const;
export type GuildEventAnswer = typeof GUILD_EVENT_ANSWERS[number];
export const GUILD_EVENT_ANSWER_LABELS: Readonly<Record<GuildEventAnswer, string>> = { going: 'Going', maybe: 'Maybe', no: 'Can\'t' };

export interface GuildEventReply {
  username: string;
  answer: GuildEventAnswer;
}

export interface GuildEventInfo {
  id: string;
  title: string;
  dungeonId?: string;
  startsAt: number;
  createdBy: string;
  replies: GuildEventReply[];
}

export function isGuildEventAnswer(value: unknown): value is GuildEventAnswer {
  return (GUILD_EVENT_ANSWERS as readonly unknown[]).includes(value);
}

/** One line. The client compares against this too, to tell when its event has been saved. */
export function cleanGuildEventTitle(text: string): string {
  return cleanGuildMotd(text);
}

export interface ClientCreateGuildEventMessage {
  type: 'create_guild_event';
  title: string;
  dungeonId?: string;
  startsAt: number;
}

export interface ClientCancelGuildEventMessage {
  type: 'cancel_guild_event';
  id: string;
}

export interface ClientAnswerGuildEventMessage {
  type: 'answer_guild_event';
  id: string;
  answer: GuildEventAnswer;
}

export type ClientGuildEventMessage =
  | ClientCreateGuildEventMessage
  | ClientCancelGuildEventMessage
  | ClientAnswerGuildEventMessage;
