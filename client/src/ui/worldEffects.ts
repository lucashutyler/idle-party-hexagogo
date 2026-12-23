import type { ActiveWorldEvent, HourWindow, ServerStateMessage, WorldTileDefinition } from '@idle-party-rpg/shared';
import { combineEventModifiers, describeEventModifiers, describeRoomEffect, effectsOfRoom, isWindowOpen } from '@idle-party-rpg/shared';
import { TRAINING_LABEL } from './guildHall';
import type { WorldCache } from '../network/WorldCache';

export const ROOM_EFFECT_ICON = '✨';
export const DEFAULT_EVENT_ICON = '🌍';

const MINUTE_MS = 60_000;

/** One room effect as a player reads it. */
export interface RoomEffectLine {
  /** Its name, or what it does when it has none. */
  short: string;
  text: string;
  /** False outside its hours. */
  open: boolean;
}

/** A UTC hour today on the reader's clock. */
function localHour(utcHour: number, now: number): string {
  const date = new Date(now);
  date.setUTCHours(utcHour, 0, 0, 0);
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function windowText(window: HourWindow, now: number): string {
  return `${localHour(window.fromHour, now)} to ${localHour(window.toHour, now)}`;
}

/** What a room does to fights in it, its hours on the reader's clock. */
export function roomEffectLines(
  room: Pick<WorldTileDefinition, 'type' | 'effects'> | undefined,
  worldCache: Pick<WorldCache, 'getTileTypeDef'>,
  now: number = Date.now(),
): RoomEffectLine[] {
  if (!room) return [];
  const utcHour = new Date(now).getUTCHours();
  return effectsOfRoom(room, worldCache.getTileTypeDef(room.type)).map(effect => {
    const text = describeRoomEffect(effect);
    return {
      short: effect.name ?? text,
      text: effect.window ? `${text} (${windowText(effect.window, now)})` : text,
      open: isWindowOpen(effect.window, utcHour),
    };
  });
}

/** "2 d 3 h", "2 h 5 min", "5 min"; under a minute reads as one. */
export function timeLeftText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS));
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  return `${rest} min`;
}

export function eventTitle(event: Pick<ActiveWorldEvent, 'icon' | 'name'>): string {
  return `${event.icon || DEFAULT_EVENT_ICON} ${event.name}`;
}

export interface WorldStatus {
  title: string;
  detail: string;
  rows: { title: string; text: string; time?: string }[];
}

/** What changes the party's fights right now: world events, and the room's effects outside dungeons. Null when nothing does. */
export function worldStatus(
  state: ServerStateMessage | null,
  worldCache: Pick<WorldCache, 'getTileOn' | 'getTileTypeDef'>,
  now: number = Date.now(),
): WorldStatus | null {
  const events = (state?.worldEvents ?? []).filter(event => event.endsAt > now);
  const room = state?.party && !state.dungeon ? worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row) : undefined;
  const effects = [
    ...(state?.guildHall && !state.dungeon ? [{ short: TRAINING_LABEL, text: 'Fights in a guild hall pay nothing', open: true }] : []),
    ...roomEffectLines(room, worldCache, now).filter(effect => effect.open),
  ];
  if (events.length === 0 && effects.length === 0) return null;

  const together = describeEventModifiers(combineEventModifiers(events.map(event => event.modifiers)));
  const rows: WorldStatus['rows'] = [
    ...events.map(event => ({
      title: eventTitle(event),
      text: [event.description, describeEventModifiers(event.modifiers)].filter(Boolean).join(' '),
      time: `ends in ${timeLeftText(event.endsAt - now)}`,
    })),
    ...(events.length > 1 && together ? [{ title: 'All events together', text: together }] : []),
    ...effects.map(effect => ({ title: `${ROOM_EFFECT_ICON} This room`, text: effect.text })),
  ];
  const [first] = events;
  if (!first) {
    return { title: `${ROOM_EFFECT_ICON} ${effects.map(effect => effect.short).join(' · ')}`, detail: effects.map(effect => effect.text).join(' · '), rows };
  }
  const more = events.length > 1 ? ` +${events.length - 1} more` : '';
  return {
    title: `${eventTitle(first)}${more} · ends in ${timeLeftText(first.endsAt - now)}`,
    detail: [together, ...effects.map(effect => `${ROOM_EFFECT_ICON} ${effect.short}`)].filter(Boolean).join(' · '),
    rows,
  };
}
