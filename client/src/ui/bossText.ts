import { bossNoticeId } from '@idle-party-rpg/shared';
import type { ClientBoss, ServerStateMessage } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';
import { timeLeftText } from './worldEffects';

export const BOSS_ICON = '👹';

/** Timed bosses as a player reads them. See docs/architecture/client.md → Timed bosses. */

export interface BossPlace {
  /** The party stands in the boss's room. */
  here: boolean;
  travelling: boolean;
  /** The player is the party's owner or a leader. */
  leads: boolean;
  inDungeon: boolean;
}

export interface BossCard {
  title: string;
  time: string;
  description: string;
  status: string;
  /** Offers "Fight it again". */
  retry: boolean;
}

/** Up or announced, by this device's clock. */
export function currentBosses(state: Pick<ServerStateMessage, 'bosses'> | null, now = Date.now()): ClientBoss[] {
  return (state?.bosses ?? []).filter(boss => boss.endsAt > now);
}

/** The room a notification about a boss leads to. A push names only its notice, so its room is known until the boss is gone. */
export function bossRoomId({ roomId, noticeId }: { roomId?: string; noticeId?: string }, state: Pick<ServerStateMessage, 'bosses'> | null): string | undefined {
  const isAbout = (boss: ClientBoss): boolean => [boss.startsAt, boss.nextAt].some(startsAt => startsAt !== undefined && bossNoticeId({ id: boss.id, startsAt }) === noticeId);
  return roomId ?? state?.bosses?.find(isAbout)?.tileId;
}

export function isBossUp({ startsAt }: Pick<ClientBoss, 'startsAt'>, now = Date.now()): boolean {
  return startsAt <= now;
}

/** The party's next fight in that room is the boss, so a forecast of the usual monsters would mislead. */
export function bossTakesOver(boss: ClientBoss, now = Date.now()): boolean {
  return isBossUp(boss, now) && (!!boss.fighting || (!boss.paid && !boss.stoodDown));
}

/** Marks a forecast shown beside a boss as being about the room's other fights. */
export function usualForecastText(headline: string): string {
  return `Usual monsters: ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`;
}

export function bossIcon({ icon }: Pick<ClientBoss, 'icon'>): string {
  return icon || BOSS_ICON;
}

export function bossTitle(boss: Pick<ClientBoss, 'icon' | 'name'>): string {
  return `${bossIcon(boss)} ${boss.name}`;
}

/** "24 min left", or "rises in 8 min". */
export function bossTimeText(boss: Pick<ClientBoss, 'startsAt' | 'endsAt'>, now = Date.now()): string {
  return isBossUp(boss, now) ? `${timeLeftText(boss.endsAt - now)} left` : `rises in ${timeLeftText(boss.startsAt - now)}`;
}

/** "24 min left", or that it has paid this player. */
export function bossStateText(boss: ClientBoss, now = Date.now()): string {
  return boss.paid ? 'you\'ve had your reward' : bossTimeText(boss, now);
}

/** "👹 Tide Warden · 24 min left", for the map. */
export function bossLine(boss: ClientBoss, now = Date.now()): string {
  return `${bossTitle(boss)} · ${bossStateText(boss, now)}`;
}

export function bossCard(boss: ClientBoss, place: BossPlace, now = Date.now()): BossCard {
  const time = bossTimeText(boss, now);
  return {
    title: bossTitle(boss),
    time: time.charAt(0).toUpperCase() + time.slice(1),
    description: boss.description,
    status: statusText(boss, place, now),
    retry: isBossUp(boss, now) && !!boss.stoodDown && place.here && place.leads && !place.inDungeon,
  };
}

function statusText(boss: ClientBoss, { here, travelling, leads, inDungeon }: BossPlace, now: number): string {
  if (!isBossUp(boss, now)) {
    if (!here) return 'Be in this room when it rises to fight it.';
    return inDungeon ? 'Your party can fight it once it is up and the dungeon is over.' : 'Stay in this room and your party fights it when it rises.';
  }
  const next = boss.nextAt ? ` It rises again ${riseTimeText(boss.nextAt)}.` : '';
  if (boss.paid) {
    return boss.fighting
      ? `You've had your reward. Your party fights it again for someone who hasn't.${next}`
      : `You've had your reward this time.${next}`;
  }
  if (boss.fighting) return 'Your party is fighting it now.';
  if (!here) return boss.stoodDown ? 'Your party lost to it or ran. Come back here to try again.' : 'Come here to fight it. It pays each player once.';
  if (inDungeon) return 'Your party can fight it after the dungeon.';
  if (boss.stoodDown) {
    return leads
      ? 'Your party lost to it or ran, so it fights the usual monsters here.'
      : 'Your party lost to it or ran. Only its owner or a leader can send it back.';
  }
  if (travelling) return 'Your party is passing through. It fights the boss only if it stops here.';
  return 'Your party fights it next.';
}

/** In the reader's own time: "Sat, Dec 26, 6:00 PM". */
function riseTimeText(at: number): string {
  return new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function bossCardHtml({ title, time, description, status, retry }: BossCard): string {
  return `<div class="boss-card" role="group" aria-label="Timed boss">`
    + `<div class="boss-card-head"><span class="boss-card-title">${escapeHtml(title)}</span><span class="boss-card-time">${escapeHtml(time)}</span></div>`
    + `<div class="boss-card-text">${escapeHtml(description)}</div>`
    + `<div class="boss-card-status">${escapeHtml(status)}</div>`
    + (retry ? '<button type="button" class="pixel-btn boss-card-retry">Fight it again</button>' : '')
    + '</div>';
}
