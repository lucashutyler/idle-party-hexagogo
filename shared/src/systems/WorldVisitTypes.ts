/** The player is in another world, or on their way to or from it. The client asks `/auth/session` where they are. */
export const WS_CLOSE_AWAY = 4011;

/** A guest from a linked world: `Ann.east`. Names chosen here never hold a dot. */
export function isGuestName(username: string): boolean {
  return username.includes('.');
}

/** Why a guest can't do something here. `{home}` stands for the name of their own world. */
export const GUEST_REFUSALS = {
  quest: 'Quests wait for you in {home}.',
  guild: 'Guild business waits for you in {home}.',
  trade: 'Guests can\'t trade or send gifts.',
  commission: 'Guests can\'t take or give crafting orders.',
  market: 'The Market is only for players of this world.',
  arena: 'Arenas are only for players of this world.',
  town: 'You can only choose a town in {home}.',
  house: 'Your house and furniture are in {home}.',
  inn: 'Guests can read the board but not post on it.',
  friend: 'Guests can\'t add friends here.',
  invite: 'Send invite links from {home}.',
  theme: 'Send in themes from {home}.',
  class: 'Your class is set in {home}.',
  gift: 'Use gift codes in {home}.',
  push: 'Notifications on this device come from {home}.',
  world: 'Return to {home} first.',
} as const satisfies Record<string, string>;

export type GuestRefusal = keyof typeof GUEST_REFUSALS;

export function guestRefusalText(refusal: GuestRefusal, homeName: string): string {
  return GUEST_REFUSALS[refusal].replace('{home}', () => homeName);
}

/** On the state of a guest. */
export interface VisitingState {
  homeName: string;
  /** The two worlds no longer match, so the guest goes home within a day. */
  endsSoon?: true;
}

/** What `GET /auth/session` tells a guest's browser. */
export interface VisitingInfo {
  homeName: string;
  /** Empty once the link is gone. */
  homeUrl: string;
  worldName: string;
}

/** What `GET /auth/session` tells a player whose character is in another world. */
export interface AwayInfo {
  worldName: string;
  homeName: string;
}

export interface WorldRow {
  id: string;
  name: string;
  /** Null while the world doesn't answer. */
  playersOnline: number | null;
  /** Why nobody can go there now, in words for the player. */
  closed?: string;
}

/** What `GET /api/worlds/away` tells a player whose character is in another world. */
export interface AwayStatus {
  worldName: string;
  /** `returning`: the character is on its way back, which finishes by itself. */
  state: 'away' | 'returning';
  /** Since when the other world hasn't answered (epoch ms). */
  silentSince?: number;
  /** It has been silent for so long that the player may come back without it. */
  canAbandon: boolean;
  /** How old the character would then be (epoch ms). */
  copyFrom: number;
  /** There is no later copy than the character as it left. */
  isAsLeft?: true;
  /** As of the last answer to a call back. */
  inDungeon?: true;
}

/** The worlds that can be visited from here. */
export interface ClientRequestWorldsMessage {
  type: 'request_worlds';
}

export interface ClientVisitWorldMessage {
  type: 'visit_world';
  worldId: string;
}

/** A guest goes back to their own world. */
export interface ClientLeaveVisitMessage {
  type: 'leave_visit';
}

export type ClientWorldMessage = ClientRequestWorldsMessage | ClientVisitWorldMessage | ClientLeaveVisitMessage;

export interface ServerWorldsMessage {
  type: 'worlds';
  worlds: WorldRow[];
  /** The player has trades or Market items open, which come back before a trip. */
  hasDeals?: true;
}

/** The character is in another world now: open this address there. The socket closes with {@link WS_CLOSE_AWAY} after it. */
export interface ServerWorldTravelMessage {
  type: 'world_travel';
  url: string;
}
