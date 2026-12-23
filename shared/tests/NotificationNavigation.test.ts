import { describe, it, expect } from 'vitest';
import { resolveNotificationNavigation, NOTIFICATION_EVENT_REGISTRY } from '../src/systems/NotificationTypes';
import type { NotificationEntry } from '../src/systems/NotificationTypes';

function entryFor(eventKey: string, payload?: Record<string, unknown>): Pick<NotificationEntry, 'category' | 'eventKey' | 'payload'> {
  const def = NOTIFICATION_EVENT_REGISTRY.find(d => d.eventKey === eventKey)!;
  return { category: def.category, eventKey, payload };
}

describe('resolveNotificationNavigation', () => {
  it('routes every party-category event to the party target', () => {
    const partyEvents = NOTIFICATION_EVENT_REGISTRY.filter(d => d.category === 'party').map(d => d.eventKey);
    expect(partyEvents.length).toBeGreaterThan(1); // sanity: more than just the invite event exists
    for (const eventKey of partyEvents) {
      expect(resolveNotificationNavigation(entryFor(eventKey))).toEqual({ kind: 'party' });
    }
  });

  it('opens the Market for news from it', () => {
    for (const eventKey of ['market_sold', 'market_unsold']) expect(resolveNotificationNavigation(entryFor(eventKey))).toEqual({ kind: 'market' });
  });

  it('opens the room a boss rises in', () => {
    expect(resolveNotificationNavigation(entryFor('boss_rising', { roomId: 'r1' }))).toEqual({ kind: 'boss', roomId: 'r1' });
    expect(resolveNotificationNavigation(entryFor('boss_rising'))).toEqual({ kind: 'boss' });
  });

  it('opens the room of a home, or Friends when it is not found yet', () => {
    expect(resolveNotificationNavigation(entryFor('home_invite', { roomId: 'r1', fromUsername: 'Bo' }))).toEqual({ kind: 'room', roomId: 'r1' });
    expect(resolveNotificationNavigation(entryFor('home_invite', { fromUsername: 'Bo' }))).toEqual({ kind: 'friends' });
  });

  it('opens the season that started, or the one that ended', () => {
    expect(resolveNotificationNavigation(entryFor('season_started'))).toEqual({ kind: 'season', part: 'now' });
    expect(resolveNotificationNavigation(entryFor('season_ended'))).toEqual({ kind: 'season', part: 'past' });
    expect(resolveNotificationNavigation({ ...entryFor('season_ended'), payload: { occurrence: 'q@1' } })).toEqual({ kind: 'season', part: 'past', occurrence: 'q@1' });
  });

  it('opens the arena that the news is about', () => {
    for (const eventKey of ['arena_team_invite', 'arena_team_news', 'arena_round_result', 'arena_tournament_result']) {
      expect(resolveNotificationNavigation(entryFor(eventKey))).toEqual({ kind: 'arena' });
      expect(resolveNotificationNavigation(entryFor(eventKey, { arenaId: 'pit' }))).toEqual({ kind: 'arena', arenaId: 'pit' });
    }
  });

  it('opens the quest log for quest events', () => {
    expect(resolveNotificationNavigation({ category: 'quest', eventKey: 'quest_ready' })).toEqual({ kind: 'quests' });
  });

  it('routes every guild-category event to the guild target', () => {
    const guildEvents = NOTIFICATION_EVENT_REGISTRY.filter(d => d.category === 'guild').map(d => d.eventKey);
    expect(guildEvents).toEqual(['guild_invite_received', 'guild_kicked', 'guild_became_leader', 'guild_promoted', 'guild_demoted', 'guild_application_received', 'guild_application_answered', 'guild_muted', 'guild_member_joined', 'guild_achievement', 'guild_level', 'guild_event_reminder', 'guild_alliance_offered', 'guild_hall_left', 'guild_alliance_changed']);
    for (const eventKey of guildEvents) {
      expect(resolveNotificationNavigation(entryFor(eventKey))).toEqual({ kind: 'guild' });
    }
  });

  it('routes a new friend request to the friend_requests target', () => {
    expect(resolveNotificationNavigation(entryFor('friend_request_received'))).toEqual({ kind: 'friend_requests' });
  });

  it('opens the friends list when an invited friend arrives, and the party when they wait to get in', () => {
    expect(resolveNotificationNavigation(entryFor('friend_invite_joined', { username: 'alice' }))).toEqual({ kind: 'friends' });
    expect(resolveNotificationNavigation(entryFor('friend_invite_waiting', { username: 'alice' }))).toEqual({ kind: 'party' });
  });

  it('opens the trade an offer is about, and the chat for a mention', () => {
    expect(resolveNotificationNavigation(entryFor('trade_proposed', { tradeId: 't1' }))).toEqual({ kind: 'trade', tradeId: 't1' });
    expect(resolveNotificationNavigation(entryFor('trade_countered'))).toEqual({ kind: 'none' });
    expect(resolveNotificationNavigation(entryFor('trade_cancelled', { tradeId: 't1' }))).toEqual({ kind: 'none' });
    expect(resolveNotificationNavigation(entryFor('chat_mention', { fromUsername: 'alice' }))).toEqual({ kind: 'chat' });
  });

  it('routes a DM to a dm_reply target addressed to the sender', () => {
    expect(resolveNotificationNavigation(entryFor('dm_received', { fromUsername: 'alice' })))
      .toEqual({ kind: 'dm_reply', username: 'alice' });
  });

  it('falls back to none when a DM payload is missing/malformed fromUsername', () => {
    expect(resolveNotificationNavigation(entryFor('dm_received'))).toEqual({ kind: 'none' });
    expect(resolveNotificationNavigation(entryFor('dm_received', { fromUsername: 42 }))).toEqual({ kind: 'none' });
  });

  it('friend_request_accepted (informational, already resolved) is a no-op', () => {
    expect(resolveNotificationNavigation(entryFor('friend_request_accepted'))).toEqual({ kind: 'none' });
  });

  it('routes the first auto-retreat notice to Player Options', () => {
    expect(resolveNotificationNavigation(entryFor('auto_retreat'))).toEqual({ kind: 'options' });
  });

  it('opens chat for announcements from staff', () => {
    expect(resolveNotificationNavigation(entryFor('server_announcement'))).toEqual({ kind: 'chat' });
    expect(resolveNotificationNavigation(entryFor('server_notice'))).toEqual({ kind: 'chat' });
  });

  it('an unknown eventKey/category falls back to none', () => {
    expect(resolveNotificationNavigation({ category: 'system', eventKey: 'nonexistent_event' })).toEqual({ kind: 'none' });
  });
});
