/** How long an offer of an alliance stays open. */
export const GUILD_ALLIANCE_OFFER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Offers one guild can have out at once. */
export const MAX_GUILD_ALLIANCE_OFFERS_OUT = 5;
/** Offers one guild can have waiting for its answer. */
export const MAX_GUILD_ALLIANCE_OFFERS_IN = 20;

/** The other guild in an alliance or an offer. */
export interface AlliedGuildInfo {
  guildId: string;
  name: string;
  tag?: string;
  leaderUsername: string;
  memberCount: number;
}

export interface GuildAllianceInfo extends AlliedGuildInfo {
  /** Also the `channelId` of alliance chat. */
  id: string;
  since: number;
}

/** The guild that was asked keeps its leader and size to itself while it isn't listed in the guild finder. */
export interface GuildAllianceOfferInfo extends Omit<AlliedGuildInfo, 'leaderUsername' | 'memberCount'>, Partial<Pick<AlliedGuildInfo, 'leaderUsername' | 'memberCount'>> {
  createdAt: number;
}

export interface ClientOfferGuildAllianceMessage {
  type: 'offer_guild_alliance';
  /** A guild's whole name or its tag. A tag in [brackets] is never read as a name. */
  target: string;
}

export interface ClientAnswerGuildAllianceMessage {
  type: 'answer_guild_alliance';
  /** The guild that made the offer. */
  guildId: string;
  accept: boolean;
}

export interface ClientWithdrawGuildAllianceMessage {
  type: 'withdraw_guild_alliance';
  /** The guild that was asked. */
  guildId: string;
}

export interface ClientEndGuildAllianceMessage {
  type: 'end_guild_alliance';
  /** Keeps an old window from ending a newer alliance. */
  allianceId: string;
}

export type ClientGuildAllianceMessage =
  | ClientOfferGuildAllianceMessage
  | ClientAnswerGuildAllianceMessage
  | ClientWithdrawGuildAllianceMessage
  | ClientEndGuildAllianceMessage;
