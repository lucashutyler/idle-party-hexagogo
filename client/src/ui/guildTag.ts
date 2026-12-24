import { isGuestName } from '@idle-party-rpg/shared';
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

type Roster = Pick<ClientSocialState, 'allPlayers'> | null | undefined;

function rosterFlag(flag: 'wantsParty' | 'mentor'): (social: Roster, username: string) => boolean {
  const namesByRoster = new WeakMap<readonly PlayerListEntry[], Set<string>>();
  return (social, username) => {
    const players = social?.allPlayers;
    if (!players) return false;
    let names = namesByRoster.get(players);
    if (!names) {
      names = new Set(players.flatMap(p => (p[flag] ? [p.username] : [])));
      namesByRoster.set(players, names);
    }
    return names.has(username);
  };
}

/** Whether a player joins any party that invites them, and is free to. */
export const wantsPartyOf = rosterFlag('wantsParty');
export const mentorOf = rosterFlag('mentor');

export const WANTS_PARTY_TEXT = 'Wants a party';

export function playerBadgesHtml(player: { mentor?: boolean }): string {
  return player.mentor ? '<span class="mentor-tag">Mentor</span>' : '';
}

/** Empty without a tag. For running text; a name in a box of its own takes `taggedNameHtml`. */
export function guildTagHtml(tag: string | undefined): string {
  return tag ? ` <span class="guild-tag">[${escapeHtml(tag)}]</span>` : '';
}

/** Splits off a guest's world, which stays readable wherever the name is shortened. */
export function playerNameHtml(username: string): string {
  if (!isGuestName(username)) return escapeHtml(username);
  const dot = username.lastIndexOf('.');
  return `<span class="guest-name"><span class="guest-name-own">${escapeHtml(username.slice(0, dot))}</span><wbr><span class="guest-name-world">${escapeHtml(username.slice(dot))}</span></span>`;
}

/** One line holding the name and its tag. Where both don't fit, the tag goes first, whole. */
export function taggedNameHtml(username: string, tag: string | undefined): string {
  const name = playerNameHtml(username);
  if (!tag) return name;
  return `<span class="tagged-name"><span class="tagged-name-text">${name}</span>${guildTagHtml(tag)}</span>`;
}
