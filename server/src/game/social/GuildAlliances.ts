import { randomUUID } from 'crypto';
import { GUILD_ALLIANCE_OFFER_TTL_MS, MAX_GUILD_ALLIANCE_OFFERS_IN, MAX_GUILD_ALLIANCE_OFFERS_OUT, parseGuildTag } from '@idle-party-rpg/shared';
import type { AlliedGuildInfo, GuildAllianceInfo, GuildAllianceOfferInfo } from '@idle-party-rpg/shared';
import type { GuildData, SavedAllianceOffer } from './GuildStore.js';
import { GUILD_LEADER_ONLY, NOT_IN_A_GUILD } from './GuildSystem.js';
import type { GuildSystem } from './GuildSystem.js';

export const ALLIANCE_GUILD_NOT_FOUND = 'No guild has that name or tag.';
export const ALLIANCE_TARGET_UNCLEAR = 'One guild has that name and another has it as a tag. Put the tag in brackets, like [ABC], or have the other guild send you the offer.';
export const ALLIANCE_OWN_GUILD = 'That\'s your own guild.';
export const ALREADY_ALLIED = 'Your guild is already in an alliance. End it first.';
export const TARGET_ALREADY_ALLIED = 'That guild is already in an alliance.';
/** One answer for a block, a leader who is out of the game and a guild with too many offers waiting, so it doesn't reveal a block. */
export const ALLIANCE_REFUSED = 'That guild can\'t be asked.';
export const ALLIANCE_OFFER_NOT_FOUND = 'That offer is no longer open.';
export const ALLIANCE_NOT_FOUND = 'That alliance has already ended.';

export interface AlliancePlayers {
  /** Whether either player has blocked the other. */
  blocked(a: string, b: string): boolean;
  isInGame(username: string): boolean;
}

/** What changed, for the guild that acted and the other one. */
export interface AllianceChange {
  guild: GuildData;
  other: GuildData;
  /** The two are allied now. */
  allied: boolean;
}

/** Pairs of guilds that share a chat channel. See docs/architecture/social.md → Alliances. */
export class GuildAlliances {
  constructor(
    private readonly guilds: GuildSystem,
    private readonly players: AlliancePlayers,
    private readonly now: () => number = () => Date.now(),
  ) {
    guilds.onClosing = (guild, lastMember) => this.close(guild, lastMember);
  }

  /** Offering to a guild that has already offered accepts its offer. */
  offer(leader: string, target: string): AllianceChange | string {
    const guild = this.ledBy(leader);
    if (typeof guild === 'string') return guild;
    if (guild.alliance) return ALREADY_ALLIED;
    const other = this.findTarget(guild, target);
    if (typeof other === 'string') return other;
    if (other.alliance) return TARGET_ALREADY_ALLIED;
    const open = this.openOffers(other);
    if (open.some(offer => offer.guildId === guild.info.id)) return 'You\'ve already sent that guild an offer.';
    const theirs = this.visibleOffer(guild, other.info.id);
    if (theirs) return this.ally(guild, other, leader, theirs);

    if (this.offersBy(guild).length >= MAX_GUILD_ALLIANCE_OFFERS_OUT) {
      return `Your guild can have ${MAX_GUILD_ALLIANCE_OFFERS_OUT} offers open at once. Withdraw one first.`;
    }
    const theirLeader = other.info.leaderUsername;
    const waiting = open.filter(offer => this.visibleOffer(other, offer.guildId));
    if (this.players.blocked(leader, theirLeader) || !this.players.isInGame(theirLeader) || waiting.length >= MAX_GUILD_ALLIANCE_OFFERS_IN) return ALLIANCE_REFUSED;
    this.setOffers(other, [...open, { guildId: guild.info.id, by: leader, createdAt: this.now() }]);
    return { guild, other, allied: false };
  }

  answer(leader: string, guildId: string, accept: boolean): AllianceChange | string {
    const guild = this.ledBy(leader);
    if (typeof guild === 'string') return guild;
    const offer = this.visibleOffer(guild, guildId);
    const other = this.guilds.getGuild(guildId);
    if (!offer || !other) return ALLIANCE_OFFER_NOT_FOUND;
    if (accept) return this.ally(guild, other, leader, offer);
    this.dropOffer(guild, guildId);
    return { guild, other, allied: false };
  }

  withdraw(leader: string, guildId: string): AllianceChange | string {
    const guild = this.ledBy(leader);
    if (typeof guild === 'string') return guild;
    const other = this.guilds.getGuild(guildId);
    if (!other || !this.openOffers(other).some(offer => offer.guildId === guild.info.id)) return ALLIANCE_OFFER_NOT_FOUND;
    this.dropOffer(other, guild.info.id);
    return { guild, other, allied: false };
  }

  end(leader: string, allianceId: string): AllianceChange | string {
    const guild = this.ledBy(leader);
    if (typeof guild === 'string') return guild;
    const other = this.partnerOf(guild);
    if (!other || guild.alliance?.id !== allianceId) return ALLIANCE_NOT_FOUND;
    this.part(guild, other, leader);
    return { guild, other, allied: false };
  }

  partnerOf(guild: GuildData): GuildData | undefined {
    return guild.alliance && this.guilds.getGuild(guild.alliance.guildId);
  }

  view(guild: GuildData): GuildAllianceInfo | undefined {
    const other = this.partnerOf(guild);
    return guild.alliance && other && { id: guild.alliance.id, since: guild.alliance.since, ...describe(other) };
  }

  /** Oldest first, for the leader who answers them. */
  offersTo(guild: GuildData): GuildAllianceOfferInfo[] {
    return this.openOffers(guild).flatMap(({ guildId, createdAt }) => {
      const other = this.visibleOffer(guild, guildId) && this.guilds.getGuild(guildId);
      return other ? [{ ...describe(other), createdAt }] : [];
    });
  }

  offersBy(guild: GuildData): GuildAllianceOfferInfo[] {
    return this.guilds.getAll().flatMap((other) => {
      const offer = this.openOffers(other).find(o => o.guildId === guild.info.id);
      return offer ? [{ ...describeAsked(other), createdAt: offer.createdAt }] : [];
    });
  }

  prune(): void {
    for (const guild of this.guilds.getAll()) {
      if (guild.allianceOffers) this.setOffers(guild, this.openOffers(guild));
    }
  }

  private close(guild: GuildData, lastMember: string): void {
    const other = this.partnerOf(guild);
    if (other) this.part(guild, other, lastMember);
    this.dropOffersBy(guild);
  }

  private ally(guild: GuildData, other: GuildData, leader: string, offer: SavedAllianceOffer): AllianceChange {
    const [id, since] = [randomUUID(), this.now()];
    guild.alliance = { id, guildId: other.info.id, since };
    other.alliance = { id, guildId: guild.info.id, since };
    for (const allied of [guild, other]) {
      delete allied.allianceOffers;
      this.dropOffersBy(allied);
    }
    this.guilds.record(guild, { kind: 'ally_joined', actor: leader, detail: other.info.name });
    this.guilds.record(other, { kind: 'ally_joined', actor: offer.by, detail: guild.info.name });
    return { guild, other, allied: true };
  }

  private part(guild: GuildData, other: GuildData, actor: string): void {
    delete guild.alliance;
    delete other.alliance;
    this.guilds.record(guild, { kind: 'ally_ended', actor, detail: other.info.name });
    this.guilds.record(other, { kind: 'ally_ended', actor, detail: guild.info.name });
  }

  private ledBy(leader: string): GuildData | string {
    const guild = this.guilds.getPlayerGuild(leader);
    if (!guild) return NOT_IN_A_GUILD;
    return guild.info.leaderUsername === leader ? guild : GUILD_LEADER_ONLY;
  }

  private findTarget(own: GuildData, text: string): GuildData | string {
    const typed = text.trim();
    const all = this.guilds.getAll();
    const withTag = (value: string): GuildData | undefined => {
      const tag = parseGuildTag(value);
      return tag ? all.find(g => g.info.tag === tag) : undefined;
    };
    const bracketed = /^\[(.*)\]$/.exec(typed);
    const byBracket = bracketed && withTag(bracketed[1]);
    const byName = all.find(g => g.info.name.toLowerCase() === typed.toLowerCase());
    const found = byBracket ? [byBracket] : [...new Set([byName, withTag(typed)])].filter(g => g !== undefined);
    const others = found.filter(g => g !== own);
    if (others.length > 1) return ALLIANCE_TARGET_UNCLEAR;
    return others[0] ?? (found.length > 0 ? ALLIANCE_OWN_GUILD : ALLIANCE_GUILD_NOT_FOUND);
  }

  private openOffers(guild: GuildData): SavedAllianceOffer[] {
    const cutoff = this.now() - GUILD_ALLIANCE_OFFER_TTL_MS;
    return (guild.allianceOffers ?? []).filter(offer => offer.createdAt > cutoff);
  }

  /** An open offer, unless a block between the two leaders hides it. */
  private visibleOffer(guild: GuildData, from: string): SavedAllianceOffer | undefined {
    const other = this.guilds.getGuild(from);
    if (!other || this.players.blocked(guild.info.leaderUsername, other.info.leaderUsername)) return undefined;
    return this.openOffers(guild).find(offer => offer.guildId === from);
  }

  private dropOffer(to: GuildData, from: string): void {
    if (to.allianceOffers) this.setOffers(to, to.allianceOffers.filter(offer => offer.guildId !== from));
  }

  private dropOffersBy(guild: GuildData): void {
    for (const other of this.guilds.getAll()) this.dropOffer(other, guild.info.id);
  }

  private setOffers(guild: GuildData, offers: SavedAllianceOffer[]): void {
    if (offers.length > 0) guild.allianceOffers = offers;
    else delete guild.allianceOffers;
  }
}

function describeAsked(guild: GuildData): Omit<GuildAllianceOfferInfo, 'createdAt'> {
  const { leaderUsername, memberCount, ...named } = describe(guild);
  return guild.info.listed === false ? named : { ...named, leaderUsername, memberCount };
}

/** Nothing here may tell what a guild plans for guild rooms. */
function describe({ info, members }: GuildData): AlliedGuildInfo {
  return { guildId: info.id, name: info.name, ...(info.tag ? { tag: info.tag } : {}), leaderUsername: info.leaderUsername, memberCount: members.length };
}
