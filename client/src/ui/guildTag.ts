import type { ClientSocialState, PlayerListEntry } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';

const tagsByRoster = new WeakMap<readonly PlayerListEntry[], Map<string, string>>();

/** The guild tag of any listed player, online or not. */
export function guildTagOf(social: Pick<ClientSocialState, 'allPlayers'> | null | undefined, username: string): string | undefined {
  const players = social?.allPlayers;
  if (!players) return undefined;
  let tags = tagsByRoster.get(players);
  if (!tags) {
    tags = new Map(players.flatMap(p => (p.guildTag ? [[p.username, p.guildTag] as const] : [])));
    tagsByRoster.set(players, tags);
  }
  return tags.get(username);
}

const wantingByRoster = new WeakMap<readonly PlayerListEntry[], Set<string>>();

/** Whether a player joins any party that invites them, and is free to. */
export function wantsPartyOf(social: Pick<ClientSocialState, 'allPlayers'> | null | undefined, username: string): boolean {
  const players = social?.allPlayers;
  if (!players) return false;
  let wanting = wantingByRoster.get(players);
  if (!wanting) {
    wanting = new Set(players.flatMap(p => (p.wantsParty ? [p.username] : [])));
    wantingByRoster.set(players, wanting);
  }
  return wanting.has(username);
}

export const WANTS_PARTY_TEXT = 'Wants a party';

/** Empty without a tag. For running text; a name in a box of its own takes `taggedNameHtml`. */
export function guildTagHtml(tag: string | undefined): string {
  return tag ? ` <span class="guild-tag">[${escapeHtml(tag)}]</span>` : '';
}

/** One line holding the name and its tag. Where both don't fit, the tag goes first, whole. */
export function taggedNameHtml(username: string, tag: string | undefined): string {
  const name = escapeHtml(username);
  if (!tag) return name;
  return `<span class="tagged-name"><span class="tagged-name-text">${name}</span>${guildTagHtml(tag)}</span>`;
}
