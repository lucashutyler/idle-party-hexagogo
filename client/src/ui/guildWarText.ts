import type {
  DefendableRoom, GuildWarBattleLog, GuildWarHistoryEntry, GuildWarRoomMark, GuildWarRoomView, ItemDefinition, ServerGuildWarMessage, WarGuildRef, WarLineup,
} from '@idle-party-rpg/shared';
import { guildEventTimeText } from './guildEvents';
import { escapeHtml } from './ItemIcon';
import { guildTagHtml } from './guildTag';
import { timeLeftText } from './worldEffects';

export const GUILD_ROOM_ICON = '⚑';
export const CONTESTED_ICON = '⚔';
export const NO_OWNER_TEXT = 'No guild holds it';
const UNFOUND_ROOM = 'A room you haven\'t found';

/** A room without a name is "a room in …", which starts a heading here. */
export function roomTitle(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function contestedText({ owner }: Pick<GuildWarRoomMark, 'owner'>): string {
  return owner ? 'Under attack' : 'Guilds are fighting for it';
}

export function warGuildHtml(guild: WarGuildRef): string {
  return `${escapeHtml(guild.name)}${guildTagHtml(guild.tag)}`;
}

function daysText(days: number): string {
  return days === 1 ? '1 day' : `${days.toLocaleString()} days`;
}

/** "Held by Lanterns [LAN] for 3 days", as plain text. */
export function ownerText(room: Pick<GuildWarRoomView, 'owner' | 'days'>, ownGuildId: string | undefined): string {
  const { owner, days } = room;
  if (!owner) return NO_OWNER_TEXT;
  const name = owner.guildId === ownGuildId ? 'your guild' : `${owner.name}${owner.tag ? ` [${owner.tag}]` : ''}`;
  return `Held by ${name}${days ? ` for ${daysText(days)}` : ''}`;
}

/** "500 gold, 3 Iron Ore (25% chance)" */
export function rewardText({ gold, items = [] }: DefendableRoom, itemDefinitions: Record<string, ItemDefinition>): string {
  return [
    ...(gold ? [`${gold.toLocaleString()} gold`] : []),
    ...items.map(({ itemId, quantity, chance }) => {
      const name = itemDefinitions[itemId]?.name ?? 'Unknown item';
      return `${quantity.toLocaleString()} ${name}${chance !== undefined && chance < 1 ? ` (${chanceText(chance)} chance)` : ''}`;
    }),
  ].join(', ');
}

function chanceText(chance: number): string {
  const percent = chance * 100;
  return percent < 1 ? 'under 1%' : `${Math.round(percent)}%`;
}

export function rewardTargetText({ to }: DefendableRoom): string {
  return to === 'bank' ? 'Goes to the guild bank' : 'Shared by the guild\'s fighters here, by mail';
}

/** "Battle in 3 h 5 min"; null while no battle is planned. */
export function battleInText(nextAt: number | null, now = Date.now()): string | null {
  if (nextAt === null) return null;
  return nextAt > now ? `Battle in ${timeLeftText(nextAt - now)}` : 'Battle starting now';
}

/** The line at the top of the window, in the reader's own time. */
export function battleClockText({ nextAt, lockAt, locked }: Pick<ServerGuildWarMessage, 'nextAt' | 'lockAt' | 'locked'>, now = Date.now()): { when: string; teams: string } {
  if (nextAt === null) return { when: 'No battle is planned yet.', teams: '' };
  const when = nextAt > now ? `${guildEventTimeText(nextAt)}, in ${timeLeftText(nextAt - now)}` : 'It is being fought now';
  const teams = locked || lockAt === null || lockAt <= now
    ? 'Teams are locked until it is over. A team can only lose fighters now.'
    : lockAt === nextAt ? '' : `Teams lock ${timeLeftText(nextAt - lockAt)} before, in ${timeLeftText(lockAt - now)}.`;
  return { when, teams };
}

/** The battle's own UTC day, whatever the reader's time zone. */
export function warDayText(day: string): string {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? day : new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function historyRoomText(entry: GuildWarHistoryEntry): string {
  return entry.room ? roomTitle(entry.room.name) : UNFOUND_ROOM;
}

export function historyResultHtml({ from, to }: GuildWarHistoryEntry): string {
  if (!to) return from ? `${warGuildHtml(from)} lost it, and no guild holds it` : NO_OWNER_TEXT;
  if (from?.guildId === to.guildId) return `${warGuildHtml(to)} kept it`;
  return from ? `${warGuildHtml(to)} took it from ${warGuildHtml(from)}` : `${warGuildHtml(to)} took it`;
}

function levelsOf({ fighters }: Pick<WarLineup, 'fighters'>): number {
  return fighters.reduce((sum, { level }) => sum + level, 0);
}

export function battleReasonText({ reason, undecided, round, durationMs, a, b }: Pick<GuildWarBattleLog, 'reason' | 'undecided' | 'round' | 'durationMs' | 'a' | 'b'>): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const lasted = seconds === 1 ? '1 second' : `${seconds} seconds`;
  if (reason === 'wipe') return `Over in ${lasted}.`;
  if (reason === 'time' && !undecided) return `Time ran out after ${lasted}. The team with more health left won.`;
  const how = reason === 'time' ? `Time ran out after ${lasted} with both teams on equal health` : `Both teams fell together after ${lasted}`;
  if (round === null) return `${how}, so the room's holder won.`;
  return levelsOf(a) === levelsOf(b)
    ? `${how}. Their levels were equal too, so the winner was drawn at random.`
    : `${how}, so the team with the lower levels went through.`;
}

export interface GuildRoomSummary {
  roomId: string;
  owner: string;
  /** Reward and next battle; empty until the server has answered. */
  detail: string;
  /** Set while guilds are attacking. */
  contested?: string;
  own: boolean;
}

/** What the map's room sheet and room card say. The mark is there at once; the rest follows with `guild_war`. */
export function guildRoomSummary(mark: GuildWarRoomMark, data: ServerGuildWarMessage | null, ownGuildId: string | undefined, now = Date.now()): GuildRoomSummary {
  const view = data?.rooms.find(room => room.roomId === mark.roomId);
  const parts = view && data ? [rewardText(view.reward, data.itemDefinitions), battleInText(data.nextAt, now)] : [];
  return {
    roomId: mark.roomId,
    owner: ownerText({ owner: mark.owner, ...(view?.owner && view.owner.guildId === mark.owner?.guildId ? { days: view.days } : {}) }, ownGuildId),
    detail: parts.filter(Boolean).join(' · '),
    ...(mark.contested ? { contested: contestedText(mark) } : {}),
    own: !!mark.owner && mark.owner.guildId === ownGuildId,
  };
}

/** One button; the caller handles the click. */
export function guildRoomButtonHtml({ owner, detail, contested, own }: GuildRoomSummary): string {
  return `<button type="button" class="guild-room-link" data-own="${own ? 1 : 0}" data-contested="${contested ? 1 : 0}">`
    + `<span class="guild-room-link-icon" aria-hidden="true">${contested ? CONTESTED_ICON : GUILD_ROOM_ICON}</span>`
    + `<span class="guild-room-link-text"><span class="guild-room-link-owner">${escapeHtml(owner)}${contested ? ` · ${contested}` : ''}</span>`
    + `<span class="guild-room-link-detail">${escapeHtml(detail || 'Guild room')}</span></span>`
    + '<span class="guild-room-link-more" aria-hidden="true">›</span></button>';
}
