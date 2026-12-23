// --- Notification framework ---
//
// Pluggable by design: a new notification *type* is one entry in
// NOTIFICATION_EVENT_REGISTRY plus a `notify()` call at the game-event site.
// A new delivery *channel* is one NotificationChannelDriver implementation on
// the server — nothing here needs to change for either addition.

import type { QuietHours } from './QuietHours.js';
import { parseQuietHours } from './QuietHours.js';
import type { DigestCadences } from './DigestCadence.js';
import { parseDigestCadences } from './DigestCadence.js';

export type NotificationCategory =
  | 'party'
  | 'guild'
  | 'guild_combat'
  | 'dm'
  | 'friend'
  | 'trade'
  | 'world_event'
  | 'quest'
  | 'weekly'
  | 'system';

export type NotificationChannel = 'in_app' | 'browser_push' | 'email' | 'discord';

export const ALL_NOTIFICATION_CHANNELS: NotificationChannel[] = ['in_app', 'browser_push', 'email', 'discord'];

export interface NotificationCategoryMeta {
  category: NotificationCategory;
  label: string;
}

export const NOTIFICATION_CATEGORY_META: NotificationCategoryMeta[] = [
  { category: 'party', label: 'Party' },
  { category: 'guild', label: 'Guild' },
  { category: 'guild_combat', label: 'Guild rooms' },
  { category: 'dm', label: 'Direct Messages' },
  { category: 'friend', label: 'Friends' },
  { category: 'trade', label: 'Trades' },
  { category: 'world_event', label: 'World Events' },
  { category: 'quest', label: 'Quests' },
  { category: 'weekly', label: 'Weekly summary' },
  { category: 'system', label: 'System' },
];

export interface NotificationEventDefinition {
  eventKey: string;
  category: NotificationCategory;
  label: string;
  /** Channels enabled the first time a player sees this event — only in_app is ever on by default. */
  defaultChannels: NotificationChannel[];
  /** Always sent on `defaultChannels`, and left out of the player's settings. */
  required?: true;
  /** Means nothing a minute later, so it never waits in a summary. */
  fleeting?: true;
}

/** Every notification the server can currently emit. Add an entry here + a notify() call to add a new type. */
export const NOTIFICATION_EVENT_REGISTRY: NotificationEventDefinition[] = [
  { eventKey: 'party_invite_received', category: 'party', label: 'Party invite received', defaultChannels: ['in_app'] },
  { eventKey: 'party_join_request', category: 'party', label: 'Someone asked to join your party', defaultChannels: ['in_app'] },
  { eventKey: 'party_kicked', category: 'party', label: 'Removed from party', defaultChannels: ['in_app'] },
  { eventKey: 'party_promoted', category: 'party', label: 'Promoted to party leader', defaultChannels: ['in_app'] },
  { eventKey: 'party_demoted', category: 'party', label: 'Demoted from party leader', defaultChannels: ['in_app'] },
  { eventKey: 'party_ownership_transferred', category: 'party', label: 'Became party owner', defaultChannels: ['in_app'] },
  { eventKey: 'party_member_joined', category: 'party', label: 'Member joined your party', defaultChannels: [] },
  { eventKey: 'party_member_left', category: 'party', label: 'Member left your party', defaultChannels: [] },
  { eventKey: 'dungeon_group_found', category: 'party', label: 'The dungeon finder found you a group', defaultChannels: ['in_app'], fleeting: true },
  { eventKey: 'dungeon_group_ready', category: 'party', label: 'Your dungeon group is waiting for you to press Ready', defaultChannels: ['in_app'], fleeting: true },
  { eventKey: 'guild_invite_received', category: 'guild', label: 'Guild invite received', defaultChannels: ['in_app'] },
  { eventKey: 'guild_kicked', category: 'guild', label: 'Removed from guild', defaultChannels: ['in_app'] },
  { eventKey: 'guild_became_leader', category: 'guild', label: 'Became guild leader', defaultChannels: ['in_app'] },
  { eventKey: 'guild_promoted', category: 'guild', label: 'Promoted in your guild', defaultChannels: ['in_app'] },
  { eventKey: 'guild_demoted', category: 'guild', label: 'Demoted in your guild', defaultChannels: ['in_app'] },
  { eventKey: 'guild_application_received', category: 'guild', label: 'Someone applied to join your guild', defaultChannels: ['in_app'] },
  { eventKey: 'guild_application_answered', category: 'guild', label: 'A guild answered your application', defaultChannels: ['in_app'] },
  { eventKey: 'guild_muted', category: 'guild', label: 'Muted in guild chat', defaultChannels: ['in_app'] },
  { eventKey: 'guild_member_joined', category: 'guild', label: 'Someone joined your guild', defaultChannels: [] },
  { eventKey: 'guild_achievement', category: 'guild', label: 'Your guild earned an achievement', defaultChannels: ['in_app'] },
  { eventKey: 'guild_level', category: 'guild', label: 'Your guild reached a new level', defaultChannels: ['in_app'] },
  { eventKey: 'guild_event_reminder', category: 'guild', label: 'A guild event you answered starts soon', defaultChannels: ['in_app'] },
  { eventKey: 'guild_alliance_offered', category: 'guild', label: 'A guild offered yours an alliance', defaultChannels: ['in_app'] },
  { eventKey: 'guild_hall_left', category: 'guild', label: 'Moved because your party could no longer stay in a guild hall', defaultChannels: ['in_app'] },
  { eventKey: 'guild_alliance_changed', category: 'guild', label: 'Your guild\'s alliance began or ended', defaultChannels: ['in_app'] },
  { eventKey: 'guild_war_assigned', category: 'guild_combat', label: 'You were put on a team for a guild room', defaultChannels: [] },
  { eventKey: 'guild_war_won', category: 'guild_combat', label: 'Your guild won or kept a guild room', defaultChannels: [] },
  { eventKey: 'guild_war_lost', category: 'guild_combat', label: 'Your guild lost a guild room or an attack', defaultChannels: [] },
  { eventKey: 'guild_war_match', category: 'guild_combat', label: 'Your team fought for a guild room', defaultChannels: [] },
  { eventKey: 'quest_ready', category: 'quest', label: 'Quest ready to turn in', defaultChannels: [] },
  { eventKey: 'quest_step', category: 'quest', label: 'Quest moved on to its next step', defaultChannels: [] },
  { eventKey: 'quest_weekly_open', category: 'quest', label: 'Weekly quest available again', defaultChannels: [] },
  { eventKey: 'world_room_gated', category: 'world_event', label: 'Moved because your room was locked, removed or cut off', defaultChannels: ['in_app'] },
  { eventKey: 'world_announcement', category: 'world_event', label: 'News about a world event', defaultChannels: ['in_app'] },
  { eventKey: 'boss_rising', category: 'world_event', label: 'A timed boss is about to rise in a room you\'ve found', defaultChannels: [] },
  { eventKey: 'season_ended', category: 'world_event', label: 'You or your guild won something in a season', defaultChannels: ['in_app'] },
  { eventKey: 'season_started', category: 'world_event', label: 'A new season started', defaultChannels: [] },
  { eventKey: 'arena_team_invite', category: 'world_event', label: 'Your party wants to sign up for an arena with you', defaultChannels: ['in_app'] },
  { eventKey: 'arena_team_news', category: 'world_event', label: 'What became of your arena team or its sign-up', defaultChannels: ['in_app'] },
  { eventKey: 'arena_tournament_result', category: 'world_event', label: 'An arena tournament you were in is over', defaultChannels: ['in_app'] },
  { eventKey: 'arena_round_result', category: 'world_event', label: 'Your arena team fought a match', defaultChannels: [] },
  { eventKey: 'dm_received', category: 'dm', label: 'New direct message', defaultChannels: ['in_app'] },
  { eventKey: 'chat_mention', category: 'dm', label: 'Someone said your name in chat', defaultChannels: ['in_app'] },
  { eventKey: 'friend_request_received', category: 'friend', label: 'New friend request', defaultChannels: ['in_app'] },
  { eventKey: 'friend_request_accepted', category: 'friend', label: 'Friend request accepted', defaultChannels: ['in_app'] },
  { eventKey: 'friend_invite_joined', category: 'friend', label: 'A friend joined from your invite link', defaultChannels: ['in_app'] },
  { eventKey: 'friend_invite_waiting', category: 'friend', label: 'A friend you invited can\'t get into your party yet', defaultChannels: ['in_app'] },
  { eventKey: 'home_invite', category: 'friend', label: 'Someone invited you to their home', defaultChannels: ['in_app'] },
  { eventKey: 'trade_proposed', category: 'trade', label: 'Someone offered you a trade', defaultChannels: [] },
  { eventKey: 'trade_countered', category: 'trade', label: 'A trade offer changed', defaultChannels: [] },
  { eventKey: 'trade_completed', category: 'trade', label: 'A trade went through', defaultChannels: [] },
  { eventKey: 'trade_cancelled', category: 'trade', label: 'A trade was cancelled', defaultChannels: [] },
  { eventKey: 'commission_received', category: 'trade', label: 'Someone asked you to work on their item', defaultChannels: ['in_app'] },
  { eventKey: 'commission_answered', category: 'trade', label: 'A crafter took on or turned down your request', defaultChannels: ['in_app'] },
  { eventKey: 'commission_finished', category: 'trade', label: 'An item came back from a commission', defaultChannels: ['in_app'] },
  { eventKey: 'market_sold', category: 'trade', label: 'Something you listed on the Market sold', defaultChannels: ['in_app'] },
  { eventKey: 'market_unsold', category: 'trade', label: 'Something you listed on the Market didn\'t sell', defaultChannels: ['in_app'] },
  { eventKey: 'weekly_stats', category: 'weekly', label: 'Your week: monsters defeated, XP and items', defaultChannels: [] },
  { eventKey: 'visit_ended', category: 'system', label: 'Your visit to another world ended without you asking', defaultChannels: ['in_app'] },
  { eventKey: 'auto_retreat', category: 'system', label: 'Auto-retreat pulled your party out of a fight for the first time', defaultChannels: ['in_app'] },
  { eventKey: 'staff_warning', category: 'system', label: 'Warning from the game staff', defaultChannels: ['in_app'], required: true },
  { eventKey: 'theme_decided', category: 'system', label: 'Staff looked at a theme you sent in', defaultChannels: ['in_app'] },
  { eventKey: 'server_announcement', category: 'system', label: 'Announcement from the game', defaultChannels: ['in_app'] },
  { eventKey: 'server_notice', category: 'system', label: 'Important notice from the game', defaultChannels: ['in_app'], required: true },
];

export const OPTIONAL_NOTIFICATION_EVENTS = NOTIFICATION_EVENT_REGISTRY.filter(e => !e.required);

export function getNotificationEventDefinition(eventKey: string): NotificationEventDefinition | undefined {
  return NOTIFICATION_EVENT_REGISTRY.find(d => d.eventKey === eventKey);
}

// --- Per-user preferences ---

export interface NotificationPreferences {
  /** Per-event channel overrides. Absent eventKey → the registry's defaultChannels apply. */
  events: Record<string, NotificationChannel[]>;
  /** Master per-channel kill switch — true fully disables that channel regardless of event settings. */
  channelDisabled: Partial<Record<NotificationChannel, boolean>>;
  /** Absent → never set. */
  quietHours?: QuietHours;
  /** How often push, email and Discord messages go out. A channel left out sends each notification by itself. */
  cadence?: DigestCadences;
}

export function emptyNotificationPreferences(): NotificationPreferences {
  return { events: {}, channelDisabled: {} };
}

/** The channels a player gets an optional event on. */
export function enabledChannels(def: Pick<NotificationEventDefinition, 'eventKey' | 'defaultChannels'>, prefs: NotificationPreferences | undefined): NotificationChannel[] {
  return (prefs?.events[def.eventKey] ?? def.defaultChannels).filter(ch => !prefs?.channelDisabled?.[ch]);
}

/** Events that were once one, so a choice made then still counts. */
const RENAMED_FROM: Readonly<Record<string, string>> = { guild_promoted: 'guild_rank_changed', guild_demoted: 'guild_rank_changed' };

/** Preferences from a message or a save, with everything unknown or malformed left out. */
export function parseNotificationPreferences(raw: unknown): NotificationPreferences {
  const prefs = emptyNotificationPreferences();
  if (!raw || typeof raw !== 'object') return prefs;
  const { events, channelDisabled, quietHours, cadence } = raw as { events?: Record<string, unknown>; channelDisabled?: Record<string, unknown>; quietHours?: unknown; cadence?: unknown };
  for (const { eventKey } of OPTIONAL_NOTIFICATION_EVENTS) {
    const channels = events?.[eventKey] ?? events?.[RENAMED_FROM[eventKey]];
    if (Array.isArray(channels)) prefs.events[eventKey] = ALL_NOTIFICATION_CHANNELS.filter(ch => channels.includes(ch));
  }
  for (const channel of ALL_NOTIFICATION_CHANNELS) {
    const disabled = channelDisabled?.[channel];
    if (typeof disabled === 'boolean') prefs.channelDisabled[channel] = disabled;
  }
  const quiet = parseQuietHours(quietHours);
  if (quiet) prefs.quietHours = quiet;
  const cadences = parseDigestCadences(cadence);
  if (cadences) prefs.cadence = cadences;
  return prefs;
}

// --- Inbox entries (persisted + sent to client) ---

export interface NotificationEntry {
  id: string;
  category: NotificationCategory;
  eventKey: string;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  createdAt: number;
  readAt: number | null;
}

// --- Web Push ---

export interface WebPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
}

// --- Client -> Server messages ---

export interface ClientMarkNotificationReadMessage {
  type: 'mark_notification_read';
  id: string;
}

export interface ClientMarkAllNotificationsReadMessage {
  type: 'mark_all_notifications_read';
}

export interface ClientDismissNotificationMessage {
  type: 'dismiss_notification';
  id: string;
}

export interface ClientClearAllNotificationsMessage {
  type: 'clear_all_notifications';
}

export interface ClientSetNotificationPreferencesMessage {
  type: 'set_notification_preferences';
  preferences: NotificationPreferences;
}

export interface ClientRegisterPushSubscriptionMessage {
  type: 'register_push_subscription';
  subscription: WebPushSubscription;
}

export interface ClientUnregisterPushSubscriptionMessage {
  type: 'unregister_push_subscription';
  endpoint: string;
}

/** Reported by the client so the server can suppress DM notifications for a thread the user is actively viewing. */
export interface ClientSetChatFocusMessage {
  type: 'set_chat_focus';
  channelType: string | null;
  channelId: string | null;
}

export type ClientNotificationMessage =
  | ClientMarkNotificationReadMessage
  | ClientMarkAllNotificationsReadMessage
  | ClientDismissNotificationMessage
  | ClientClearAllNotificationsMessage
  | ClientSetNotificationPreferencesMessage
  | ClientRegisterPushSubscriptionMessage
  | ClientUnregisterPushSubscriptionMessage
  | ClientSetChatFocusMessage;

// --- Server -> Client messages ---

/** Live push of a freshly created notification, for instant toast + badge updates. */
export interface ServerNotificationMessage {
  type: 'notification';
  notification: NotificationEntry;
}

// --- Click navigation ---

/** Where clicking a notification should take the player, resolved per eventKey/category. */
export type NotificationNavigationTarget =
  | { kind: 'party' }
  | { kind: 'guild' }
  | { kind: 'quests' }
  | { kind: 'friend_requests' }
  | { kind: 'friends' }
  | { kind: 'people_here' }
  | { kind: 'dm_reply'; username: string }
  | { kind: 'chat' }
  | { kind: 'trade'; tradeId: string }
  | { kind: 'options' }
  | { kind: 'crafting' }
  | { kind: 'market' }
  | { kind: 'season'; part: 'now' | 'past'; occurrence?: string }
  /** Without a room, `noticeId` tells which boss. */
  | { kind: 'boss'; roomId?: string; noticeId?: string }
  | { kind: 'arena'; arenaId?: string }
  | { kind: 'room'; roomId: string }
  | { kind: 'none' };

/**
 * Resolves a notification's click destination from its category/eventKey/payload.
 * Any 'party' category notification (invite, kick, promotion, membership churn, ...) routes to the
 * Party tab, and any 'guild' one to the Guild tab — add a case here for other event types only once there's an
 * equally obvious destination; everything else falls through to 'none' (clicking still just marks the notification read).
 */
export function resolveNotificationNavigation(
  entry: Pick<NotificationEntry, 'category' | 'eventKey' | 'payload'>,
): NotificationNavigationTarget {
  if (entry.category === 'party') return { kind: 'party' };
  if (entry.category === 'guild' || entry.category === 'guild_combat') return { kind: 'guild' };
  if (entry.category === 'quest') return { kind: 'quests' };

  switch (entry.eventKey) {
    case 'friend_request_received':
      return { kind: 'friend_requests' };
    case 'friend_invite_joined':
      return { kind: 'friends' };
    case 'friend_invite_waiting':
      return { kind: 'party' };
    case 'dm_received': {
      const from = entry.payload?.fromUsername;
      return typeof from === 'string' ? { kind: 'dm_reply', username: from } : { kind: 'none' };
    }
    case 'chat_mention':
    case 'server_announcement':
    case 'server_notice':
    case 'world_announcement':
      return { kind: 'chat' };
    case 'trade_proposed':
    case 'trade_countered': {
      const tradeId = entry.payload?.tradeId;
      return typeof tradeId === 'string' ? { kind: 'trade', tradeId } : { kind: 'none' };
    }
    case 'auto_retreat':
      return { kind: 'options' };
    case 'commission_received':
    case 'commission_answered':
    case 'commission_finished':
      return { kind: 'crafting' };
    case 'market_sold':
    case 'market_unsold':
      return { kind: 'market' };
    case 'boss_rising': {
      const roomId = entry.payload?.roomId;
      return { kind: 'boss', ...(typeof roomId === 'string' ? { roomId } : {}) };
    }
    case 'home_invite': {
      const roomId = entry.payload?.roomId;
      return typeof roomId === 'string' ? { kind: 'room', roomId } : { kind: 'friends' };
    }
    case 'season_started':
      return { kind: 'season', part: 'now' };
    case 'season_ended': {
      const occurrence = entry.payload?.occurrence;
      return { kind: 'season', part: 'past', ...(typeof occurrence === 'string' ? { occurrence } : {}) };
    }
    case 'arena_team_invite':
    case 'arena_team_news':
    case 'arena_tournament_result':
    case 'arena_round_result': {
      const arenaId = entry.payload?.arenaId;
      return { kind: 'arena', ...(typeof arenaId === 'string' ? { arenaId } : {}) };
    }
    default:
      return { kind: 'none' };
  }
}
