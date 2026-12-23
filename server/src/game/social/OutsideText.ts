import type { NotificationEntry } from '@idle-party-rpg/shared';
import { getNotificationEventDefinition } from '@idle-party-rpg/shared';

/** For events whose own body quotes a player. */
const FIXED_BODY: Readonly<Record<string, string>> = {
  dm_received: 'You have a new direct message. Open the game to read it.',
  chat_mention: 'Someone said your name in chat. Open the game to read it.',
  guild_event_reminder: 'A guild event you answered starts soon. Open the game to see it.',
};

/** Several of these become one line, "5 new party invites". Events left out read "Label (5 times)". */
const PLURALS: Readonly<Record<string, string>> = {
  party_invite_received: 'new party invites',
  party_join_request: 'requests to join your party',
  dungeon_group_found: 'dungeon groups found',
  dungeon_group_ready: 'dungeon groups asking if you\'re ready',
  party_member_joined: 'players joined your party',
  party_member_left: 'players left your party',
  guild_invite_received: 'new guild invites',
  guild_application_received: 'new guild applications',
  guild_application_answered: 'answers to your guild applications',
  guild_member_joined: 'players joined your guild',
  guild_war_assigned: 'places on teams for guild rooms',
  guild_war_won: 'guild rooms won or kept',
  guild_war_lost: 'guild rooms or attacks lost',
  guild_war_match: 'battles your team fought',
  quest_ready: 'quests ready to turn in',
  quest_step: 'quest steps finished',
  quest_weekly_open: 'weekly quests open again',
  dm_received: 'new direct messages',
  chat_mention: 'mentions in chat',
  friend_request_received: 'new friend requests',
  home_invite: 'invites to visit a home',
  friend_request_accepted: 'friend requests accepted',
  friend_invite_joined: 'friends joined from your invite links',
  trade_proposed: 'new trade offers',
  trade_countered: 'changed trade offers',
  trade_completed: 'finished trades',
  trade_cancelled: 'cancelled trades',
  commission_received: 'new crafting requests',
  commission_answered: 'answers to your crafting requests',
  commission_finished: 'items back from commissions',
  market_sold: 'updates on your Market sales',
  market_unsold: 'updates on things that didn\'t sell',
  visit_ended: 'visits to other worlds ended',
};

/** Each says something different, so a summary never counts them together. */
const ALWAYS_LISTED: ReadonlySet<string> = new Set(['server_announcement', 'world_announcement', 'world_room_gated', 'guild_hall_left', 'boss_rising', 'weekly_stats']);

/** What may leave the game by email or in a summary: never another player's own words. */
export function outsideBody({ eventKey, body }: Pick<NotificationEntry, 'eventKey' | 'body'>): string {
  return FIXED_BODY[eventKey] ?? body;
}

export interface DigestText {
  title: string;
  lines: string[];
}

/** One summary of `entries`, plus how many older ones no longer fit. */
export function digestText(entries: readonly NotificationEntry[], missed = 0): DigestText {
  const groups = new Map<string, NotificationEntry[]>();
  for (const entry of entries) {
    const key = ALWAYS_LISTED.has(entry.eventKey) ? entry.id : entry.eventKey;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const lines = [...groups.values()].map(groupLine);
  if (missed > 0) lines.push(`And ${missed} more in the game.`);
  const plural = groups.size === 1 && missed === 0 ? PLURALS[entries[0].eventKey] : undefined;
  const count = entries.length + missed;
  return { title: `${count} ${plural ?? (count === 1 ? 'new notification' : 'new notifications')}`, lines };
}

function groupLine(group: readonly NotificationEntry[]): string {
  const [{ eventKey, title, body }] = group;
  if (group.length === 1) return eventKey in FIXED_BODY ? title : `${title}: ${body}`;
  const plural = PLURALS[eventKey];
  return plural ? `${group.length} ${plural}` : `${getNotificationEventDefinition(eventKey)?.label ?? title} (${group.length} times)`;
}
