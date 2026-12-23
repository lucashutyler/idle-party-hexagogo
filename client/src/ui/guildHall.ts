import { GUILD_ACHIEVEMENTS } from '@idle-party-rpg/shared';
import type { ClientGuildHall, ServerStateMessage } from '@idle-party-rpg/shared';
import { showToast } from './Toast';
import { guildTagHtml } from './guildTag';
import { artworkUrl } from './assets';
import { ROOM_ICONS } from './RoomActions';
import { escapeHtml } from './ItemIcon';
import type { GameClient } from '../network/GameClient';

export const HALL_ICON = ROOM_ICONS.hall;
export const TRAINING_LABEL = 'Training';
export const TRAINING_TEXT = 'Training: fights here pay nothing';
export const HALL_ENTERED_TEXT = 'Your party earns nothing here. Fights are only training.';
export const HALL_NOT_FOUND_TEXT = "You haven't found a guild hall yet. Look for one on the map.";

/** What the room sheet says about a hall the party isn't in. */
export interface HallNote {
  /** The look it would have for this party, when the client can tell. */
  styleId?: string;
}

export function hallTitle(name: string): string {
  return `${name}'s hall`;
}

export function hallArtUrls(styleId: string | undefined): string[] {
  return styleId === undefined ? [] : [artworkUrl('guild-hall', styleId)];
}

/** The look of the viewer's own guild, when the party's owner is in it too: the owner's guild decides whose hall a party enters. */
export function partyHallStyle(state: ServerStateMessage | null): string | undefined {
  const social = state?.social;
  const owner = social?.party?.members.find(member => member.role === 'owner')?.username;
  const isOurs = owner !== undefined && (social?.guildMembers ?? []).some(member => member.username === owner);
  return isOurs ? social?.guildHallStyles?.chosen : undefined;
}

export function hallCardHtml({ name, tag, level, achievements }: ClientGuildHall): string {
  const names = achievements.flatMap(id => GUILD_ACHIEVEMENTS.find(achievement => achievement.id === id)?.name ?? []);
  return `<div class="room-view-hall">
      <div class="room-view-hall-name">${HALL_ICON} ${escapeHtml(hallTitle(name))}${guildTagHtml(tag)}</div>
      ${level === undefined ? '' : `<div>Guild level ${level}</div>`}
      ${names.length > 0 ? `<div>Latest achievements: ${escapeHtml(names.join(', '))}</div>` : ''}
      <div class="room-view-hall-training">${TRAINING_TEXT}</div>
    </div>`;
}

/** Reminds a player who comes to stand in a guild hall, once each time, that the party earns nothing there. */
export class GuildHallToasts {
  private inside: string | undefined;
  private unsubscribe: () => void;

  constructor(gameClient: Pick<GameClient, 'subscribe'>) {
    this.unsubscribe = gameClient.subscribe(({ guildHall }) => {
      const entered = guildHall !== undefined && this.inside === undefined;
      this.inside = guildHall?.guildId;
      if (entered) showToast({ kind: 'arrival', key: 'guild-hall', title: hallTitle(guildHall.name), text: HALL_ENTERED_TEXT });
    }, { replay: true });
  }

  destroy(): void {
    this.unsubscribe();
  }
}
