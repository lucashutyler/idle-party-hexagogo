import { ALL_CLASS_NAMES, MAX_AUDIENCE_NAMES, isGuestName } from '@idle-party-rpg/shared';
import type { ClassName, StaffAudience, StaffAudienceFilter, StaffToolOptions } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import { isJsonObject } from '../game/JsonFiles.js';
import { renamed } from '../game/UsernameKeyed.js';
import { StaffRefusal } from './StaffPreviews.js';

const DAY_MS = 24 * 60 * 60_000;
const NAMES_IN_LABEL = 5;
const FILTER_KEYS = ['classNames', 'minLevel', 'maxLevel', 'activeDays', 'guildId', 'zoneId'];

export interface ResolvedAudience {
  usernames: string[];
  label: string;
  /** Every player who can receive anything gets it. */
  isEveryone: boolean;
  unknownNames: string[];
  unreachableNames: string[];
}

export interface StaffAudienceDeps {
  playerManager: () => PlayerManager;
  accountStore: AccountStore;
  contentStore: () => ContentStore;
  now?: () => number;
}

export function renameInAudience(audience: StaffAudience, oldUsername: string, newUsername: string): StaffAudience {
  return audience.kind === 'players' ? { ...audience, usernames: audience.usernames.map(name => renamed(name, oldUsername, newUsername)) } : audience;
}

/** Throws unless `raw` is an audience with nothing unknown in it, so a mistyped filter can't widen a send. */
export function parseStaffAudience(raw: unknown): StaffAudience {
  if (!isJsonObject(raw)) throw new StaffRefusal('Choose who this goes to.');
  const { kind, ...rest } = raw;
  if (kind === 'everyone') {
    refuseUnknownKeys(rest, []);
    return { kind };
  }
  if (kind === 'players') {
    refuseUnknownKeys(rest, ['usernames']);
    const { usernames } = rest;
    if (!Array.isArray(usernames) || !usernames.every(name => typeof name === 'string')) throw new StaffRefusal('usernames must be a list of names.');
    const names = [...new Set((usernames as string[]).map(name => name.trim()).filter(Boolean))];
    if (names.length === 0) throw new StaffRefusal('Name at least one player.');
    if (names.length > MAX_AUDIENCE_NAMES) throw new StaffRefusal(`Name at most ${MAX_AUDIENCE_NAMES} players.`);
    return { kind, usernames: names };
  }
  if (kind === 'filter') return parseFilter(rest);
  throw new StaffRefusal('Choose who this goes to.');
}

function parseFilter(raw: Record<string, unknown>): StaffAudienceFilter {
  refuseUnknownKeys(raw, FILTER_KEYS);
  const filter: StaffAudienceFilter = { kind: 'filter' };
  if (raw.classNames !== undefined) {
    const names = raw.classNames;
    if (!Array.isArray(names) || names.length === 0 || !names.every(name => (ALL_CLASS_NAMES as readonly unknown[]).includes(name))) {
      throw new StaffRefusal('classNames must list classes that exist.');
    }
    filter.classNames = [...new Set(names as ClassName[])];
  }
  for (const key of ['minLevel', 'maxLevel', 'activeDays'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 10_000) throw new StaffRefusal(`${key} must be a whole number of at least 1.`);
    filter[key] = value;
  }
  if (filter.minLevel !== undefined && filter.maxLevel !== undefined && filter.minLevel > filter.maxLevel) {
    throw new StaffRefusal('The lowest level is above the highest.');
  }
  for (const key of ['guildId', 'zoneId'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value) throw new StaffRefusal(`${key} must be an id.`);
    filter[key] = value;
  }
  if (Object.keys(filter).length === 1) throw new StaffRefusal('Set at least one filter, or choose everyone.');
  return filter;
}

function refuseUnknownKeys(raw: Record<string, unknown>, known: readonly string[]): void {
  const unknown = Object.keys(raw).find(key => !known.includes(key));
  if (unknown !== undefined) throw new StaffRefusal(`Unknown audience field: ${unknown}`);
}

export class StaffAudiences {
  constructor(private readonly deps: StaffAudienceDeps) {}

  options(): StaffToolOptions {
    const content = this.deps.contentStore();
    const guilds = this.deps.playerManager().guilds.getAll()
      .map(({ info, members }) => ({ id: info.id, name: info.name, members: members.length }));
    const zones = Object.values(content.getAllZones()).map(({ id, displayName }) => ({ id, name: displayName }));
    const items = Object.values(content.getAllItems()).filter(item => !item.rune).map(({ id, name, rarity }) => ({ id, name, rarity }));
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    return { guilds: guilds.sort(byName), zones: zones.sort(byName), items: items.sort(byName), channels: this.deps.playerManager().notify.channelsSetUp() };
  }

  /** Suspended players and players with no character get nothing from staff tools. */
  canReceive(username: string): boolean {
    const account = this.deps.accountStore.findByUsername(username);
    if (!account?.username || account.deactivated) return false;
    const pm = this.deps.playerManager();
    return pm.away.has(account.username) || !!pm.getSessionByUsername(account.username)?.hasCharacter();
  }

  /** Guests from other worlds hear what staff say, but can't be given anything. */
  canBeTold(username: string): boolean {
    return isGuestName(username) ? this.deps.playerManager().getSessionByUsername(username) !== undefined : this.canReceive(username);
  }

  /** `withGuests` for what is only said, not given. */
  resolve(audience: StaffAudience, { withGuests = false } = {}): ResolvedAudience {
    const pm = this.deps.playerManager();
    const guests = withGuests ? pm.getAllSessions().map(session => session.username).filter(isGuestName) : [];
    const reachable = [...this.deps.accountStore.getAllUsernames().filter(name => this.canReceive(name)), ...guests].sort((a, b) => a.localeCompare(b));
    if (audience.kind === 'players') return this.resolveNames(audience.usernames, reachable.length, withGuests);
    const here = reachable.filter(name => !pm.away.has(name));
    const usernames = audience.kind === 'everyone' ? reachable : this.filterPlayers(audience, here);
    const passedOver = here.length < reachable.length ? ' (without players who are in another world)' : '';
    return {
      usernames,
      label: audience.kind === 'everyone' ? 'Everyone' : this.filterLabel(audience) + passedOver,
      isEveryone: audience.kind === 'everyone' || coversEveryone(usernames.length, reachable.length),
      unknownNames: [],
      unreachableNames: [],
    };
  }

  private resolveNames(names: readonly string[], reachableCount: number, withGuests: boolean): ResolvedAudience {
    const usernames = new Set<string>();
    const unknownNames: string[] = [];
    const unreachableNames: string[] = [];
    for (const name of names) {
      const username = this.deps.accountStore.findByUsername(name)?.username;
      if (!username && withGuests && isGuestName(name) && this.canBeTold(name)) usernames.add(name);
      else if (!username) unknownNames.push(name);
      else if (!this.canReceive(username)) unreachableNames.push(username);
      else usernames.add(username);
    }
    const listed = [...usernames];
    const rest = listed.length - NAMES_IN_LABEL;
    return {
      usernames: listed,
      label: listed.slice(0, NAMES_IN_LABEL).join(', ') + (rest > 0 ? ` and ${rest} more` : ''),
      isEveryone: coversEveryone(listed.length, reachableCount),
      unknownNames,
      unreachableNames,
    };
  }

  private filterPlayers(filter: StaffAudienceFilter, reachable: readonly string[]): string[] {
    const pm = this.deps.playerManager();
    const guild = filter.guildId === undefined ? undefined : this.guild(filter.guildId);
    if (filter.zoneId !== undefined) this.zoneName(filter.zoneId);
    const members = guild && new Set(guild.members.map(member => member.username));
    const activeSince = filter.activeDays === undefined ? undefined : (this.deps.now?.() ?? Date.now()) - filter.activeDays * DAY_MS;
    const online = new Set(pm.getOnlinePlayers());
    return reachable.filter(username => {
      const session = pm.getSessionByUsername(username)!;
      if (filter.classNames && !filter.classNames.includes(session.getClassName()!)) return false;
      if (filter.minLevel !== undefined && session.getLevel() < filter.minLevel) return false;
      if (filter.maxLevel !== undefined && session.getLevel() > filter.maxLevel) return false;
      if (members && !members.has(username)) return false;
      if (filter.zoneId !== undefined && session.getZone() !== filter.zoneId) return false;
      if (activeSince !== undefined && !online.has(username)) {
        const last = Date.parse(this.deps.accountStore.findByUsername(username)?.lastActiveAt ?? '');
        if (!(last >= activeSince)) return false;
      }
      return true;
    });
  }

  private filterLabel(filter: StaffAudienceFilter): string {
    const { classNames, minLevel, maxLevel, activeDays, guildId, zoneId } = filter;
    const parts: string[] = [];
    if (classNames) parts.push(classNames.join(' or '));
    if (minLevel !== undefined && maxLevel !== undefined) parts.push(minLevel === maxLevel ? `level ${minLevel}` : `level ${minLevel} to ${maxLevel}`);
    else if (minLevel !== undefined) parts.push(`level ${minLevel} and up`);
    else if (maxLevel !== undefined) parts.push(`up to level ${maxLevel}`);
    if (activeDays !== undefined) parts.push(activeDays === 1 ? 'active in the last day' : `active in the last ${activeDays} days`);
    if (guildId !== undefined) parts.push(`guild ${this.guild(guildId).info.name}`);
    if (zoneId !== undefined) parts.push(`in ${this.zoneName(zoneId)}`);
    return parts.join(', ');
  }

  private guild(guildId: string) {
    const guild = this.deps.playerManager().guilds.getGuild(guildId);
    if (!guild) throw new StaffRefusal('That guild no longer exists.');
    return guild;
  }

  private zoneName(zoneId: string): string {
    const zone = this.deps.contentStore().getZone(zoneId);
    if (!zone) throw new StaffRefusal('That zone is not in the live game.');
    return zone.displayName;
  }
}

function coversEveryone(count: number, reachable: number): boolean {
  return count > 1 && count === reachable;
}
