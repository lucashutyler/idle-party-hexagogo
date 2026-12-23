import type { ClientSocialState, GuildAllianceOfferInfo } from '@idle-party-rpg/shared';
import { GUILD_ALLIANCE_OFFER_TTL_MS } from '@idle-party-rpg/shared';
import { guildTagHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** What an alliance does. Guild rooms are named only where the world has them. */
export function allianceNote({ guildWarRev }: ClientSocialState): string {
  const rooms = guildWarRev === undefined ? '.' : ', and an alliance has no effect on guild rooms: allies can still attack each other\'s.';
  return `Members of both guilds can read and write in alliance chat. Nothing else is shared${rooms}`;
}

/** "Open for 3 more days". */
export function offerTimeLeftText(createdAt: number, now: number = Date.now()): string {
  const left = createdAt + GUILD_ALLIANCE_OFFER_TTL_MS - now;
  if (left < HOUR_MS) return 'Open for less than an hour';
  const [count, unit] = left < DAY_MS ? [Math.floor(left / HOUR_MS), 'hour'] : [Math.round(left / DAY_MS), 'day'];
  return `Open for ${count} more ${unit}${count === 1 ? '' : 's'}`;
}

function memberCountText(count: number): string {
  return `${count} ${count === 1 ? 'member' : 'members'}`;
}

/** The guild this one is allied with; empty while it has none. */
export function allyHtml(social: ClientSocialState): string {
  const ally = social.guildAlliance;
  if (!ally) return '';
  const since = new Date(ally.since).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `
    <div class="social-guild-info guild-ally">
      <div class="social-guild-label">Alliance</div>
      <div class="guild-ally-name">${escapeHtml(ally.name)}${guildTagHtml(ally.tag)}</div>
      <div class="social-guild-leader">Leader: ${escapeHtml(ally.leaderUsername)}</div>
      <div class="social-guild-leader">${memberCountText(ally.memberCount)}, allied since ${escapeHtml(since)}</div>
      <p class="guild-ally-note">${allianceNote(social)}</p>
    </div>`;
}

/** Points the leader to the offers waiting for an answer; only a leader is sent any. */
export function allianceOffersCardHtml({ guildAllianceOffers: offers = [] }: ClientSocialState): string {
  if (offers.length === 0) return '';
  const text = offers.length === 1 ? `${offers[0]!.name} offers your guild an alliance.` : `${offers.length} guilds offer yours an alliance.`;
  return `
    <div class="social-guild-info guild-ally">
      <div class="social-guild-label">Alliance</div>
      <div class="social-guild-text">${escapeHtml(text)}</div>
      <div class="social-guild-tools"><button type="button" class="social-action-btn social-guild-tool" data-guild-tool="alliance">Answer</button></div>
    </div>`;
}

export type AllianceAction = 'accept' | 'decline' | 'withdraw';

function offerRowHtml(offer: GuildAllianceOfferInfo, actions: readonly (readonly [AllianceAction, string])[], busy: boolean): string {
  const buttons = actions.map(([action, label]) => `
    <button type="button" class="social-action-btn${action === 'accept' ? ' add-friend' : ''}" data-alliance-action="${action}" data-guild-id="${escapeHtml(offer.guildId)}" aria-label="${escapeHtml(`${label}: ${offer.name}`)}"${busy ? ' disabled' : ''}>${label}</button>`).join('');
  return `
    <li class="guild-event">
      <div class="guild-event-title">${escapeHtml(offer.name)}${guildTagHtml(offer.tag)}</div>
      ${offerSubHtml(offer)}
      <div class="social-user-sub">${offerTimeLeftText(offer.createdAt)}</div>
      <div class="guild-event-actions">${buttons}</div>
    </li>`;
}

function offerSubHtml({ leaderUsername, memberCount }: GuildAllianceOfferInfo): string {
  if (leaderUsername === undefined || memberCount === undefined) return '';
  return `<div class="social-user-sub">${escapeHtml(`Leader: ${leaderUsername}, ${memberCountText(memberCount)}`)}</div>`;
}

function offersHtml(title: string, offers: readonly GuildAllianceOfferInfo[], actions: readonly (readonly [AllianceAction, string])[], busy: boolean): string {
  if (offers.length === 0) return '';
  return `
    <h3 class="social-group-header">${title}</h3>
    <ul class="guild-perks">${offers.map(offer => offerRowHtml(offer, actions, busy)).join('')}</ul>`;
}

export function offersInHtml(social: ClientSocialState, busy: boolean): string {
  return offersHtml('Offers to your guild', social.guildAllianceOffers ?? [], [['accept', 'Accept'], ['decline', 'Decline']], busy);
}

export function offersOutHtml(social: ClientSocialState, busy: boolean): string {
  return offersHtml('Offers you sent', social.ownGuildAllianceOffers ?? [], [['withdraw', 'Withdraw']], busy);
}
