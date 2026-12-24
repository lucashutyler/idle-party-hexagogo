import type { ClassName } from './CharacterStats.js';
import type { NotificationChannel } from './NotificationTypes.js';
import type { MailboxContents } from './SocialTypes.js';
import { stripTextDirectionControls } from './TextControls.js';

/** Shown as the sender of gifts from staff. The space keeps it out of reach of player names. */
export const STAFF_SENDER_NAME = 'Idle Party RPG';

export const MAX_STAFF_GIFT_GOLD = 1_000_000;
export const MAX_GIFT_MESSAGE = 200;
export const MAX_BROADCAST_TEXT = 500;
export const MAX_AUDIENCE_NAMES = 200;
/** What an admin types before a gift goes to everyone. */
export const EVERYONE_CONFIRMATION = 'SEND TO EVERYONE';

/** Page address parameter that opens the game as a view of a player. */
export const VIEW_PARAM = 'view';
/** WebSocket address parameter that asks for a view instead of the admin's own game. */
export const WATCH_PARAM = 'watch';
/** Close code for a view that ended or was refused. The page doesn't reconnect. */
export const WS_CLOSE_VIEW_ENDED = 4010;

/** One look at a player's game by a super admin. */
export interface PlayerView {
  id: string;
  by: string;
  username: string;
  startedAt: number;
  endedAt?: number;
  open?: true;
}

/** Every filter given has to match. */
export interface StaffAudienceFilter {
  kind: 'filter';
  classNames?: ClassName[];
  minLevel?: number;
  maxLevel?: number;
  activeDays?: number;
  guildId?: string;
  zoneId?: string;
}

/** Who a staff gift or broadcast goes to. */
export type StaffAudience =
  | { kind: 'everyone' }
  | { kind: 'players'; usernames: string[] }
  | StaffAudienceFilter;

export interface AudiencePreview {
  /** Send this back to send exactly what was previewed, to exactly these players. */
  previewId: string;
  expiresAt: number;
  audienceLabel: string;
  count: number;
  /** The first few recipients by name. */
  sample: string[];
  /** Names that match no account. */
  unknownNames: string[];
  /** Named players who can't receive anything: suspended, or no character yet. */
  unreachableNames: string[];
}

export interface GiftPreview extends AudiencePreview {
  contents: MailboxContents;
  itemName?: string;
  /** The words to type before sending, when the gift goes to every player. */
  confirmation?: string;
}

export interface GiftBatchView {
  id: string;
  by: string;
  createdAt: number;
  audienceLabel: string;
  contents: MailboxContents;
  itemName?: string;
  /** `sending` means it stopped before anyone got it, and can be continued. */
  status: 'sending' | 'sent';
  recipientCount: number;
  sentAt?: number;
  sentCount?: number;
}

export type OutboundChannel = Exclude<NotificationChannel, 'in_app'>;
export const OUTBOUND_CHANNELS: readonly OutboundChannel[] = ['browser_push', 'email', 'discord'];

/** `world_event` news goes only to players who have it on, and a few times a day at most. */
export type BroadcastTopic = 'general' | 'world_event';

export interface BroadcastPreview extends AudiencePreview {
  text: string;
  critical: boolean;
  topic: BroadcastTopic;
  channels: OutboundChannel[];
  /** Recipients who turned this kind of announcement on for each chosen channel. */
  optedIn: Partial<Record<OutboundChannel, number>>;
}

export interface BroadcastView {
  id: string;
  by: string;
  createdAt: number;
  audienceLabel: string;
  text: string;
  critical: boolean;
  /** Absent on announcements from before there was a choice: general. */
  topic?: BroadcastTopic;
  channels: OutboundChannel[];
  recipientCount: number;
}

/** What the staff forms choose from, out of the live game. */
export interface StaffToolOptions {
  guilds: { id: string; name: string; members: number }[];
  zones: { id: string; name: string }[];
  items: { id: string; name: string; rarity: string }[];
  /** The ones this server has set up. */
  channels: OutboundChannel[];
}

/** One line, as players will read it. */
export function cleanStaffText(text: string): string {
  return stripTextDirectionControls(text).replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

export interface NamedRef {
  id: string;
  name: string;
}

/** Read-only view of one player for staff. Built field by field: see docs/architecture/admin-dashboard.md → Player inspector. */
export interface PlayerInspection {
  username: string;
  takenAt: number;
  /** `saved` is the file of a player who is out of the game: suspended, or in another world. */
  source: 'live' | 'saved';
  /** The world they are visiting. The save is from when they left. */
  awayIn?: string;
  isOnline: boolean;
  character: { className: string; level: number; xp: number; gold: number; craftLevel: number; craftXp: number } | null;
  equipment: (NamedRef & { slot: string })[];
  inventory: (NamedRef & { quantity: number })[];
  skills: { equipped: (NamedRef | null)[]; priority: NamedRef[] };
  loadouts: { name: string; equipment: (NamedRef & { slot: string })[]; skills: (NamedRef | null)[] }[];
  consumables: { belt: (NamedRef | null)[]; elixir: (NamedRef & { expiresAt: number }) | null };
  position: { mapId: string; col: number; row: number; roomName: string | null; zoneName: string | null; roomsFound: number };
  party: { role: string | null; members: string[]; henchmen: NamedRef[]; autoRun: boolean };
  guild: (NamedRef & { tag: string | null; rank: string }) | null;
  quests: {
    active: (NamedRef & { status: string; progress: number[]; acceptedAt: string })[];
    completed: (NamedRef & { completedAt: string })[];
  };
  crafting: (NamedRef & { targetItem: NamedRef | null })[];
  mailbox: { from: string; item: NamedRef | null; quantity: number; gold: number; sentAt: number; staff: boolean }[];
  codex: { monsters: number; encounters: number; items: number; shops: number; dungeons: number };
  monsterKills: (NamedRef & { kills: number })[];
  dungeon: { run: (NamedRef & { floor: number }) | null; cleared: NamedRef[] };
  preferences: { autoRetreatBelowPct: number };
  battleCount: number;
}
