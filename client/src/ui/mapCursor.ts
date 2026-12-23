import { cubeToPixel, offsetToCube } from '@idle-party-rpg/shared';
import type { OffsetCoord, PixelCoord } from '@idle-party-rpg/shared';

export type CursorDirection = 'left' | 'right' | 'up' | 'down';

export const CURSOR_KEYS: Readonly<Record<string, CursorDirection>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

const STEPS: Readonly<Record<CursorDirection, readonly [number, number]>> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
};

const SAME_SPOT_SLACK = 0.5;

function centre(room: OffsetCoord): PixelCoord {
  return cubeToPixel(offsetToCube(room));
}

function isAhead(dx: number, dy: number, [stepX, stepY]: readonly [number, number]): boolean {
  const along = dx * stepX + dy * stepY;
  const across = Math.abs(dx * stepY) + Math.abs(dy * stepX);
  return along > 0 && across <= along + SAME_SPOT_SLACK;
}

/** The room next door on the same row or column, else the nearest one that way, so gaps in the map are stepped over. */
export function nextRoom(rooms: readonly OffsetCoord[], from: OffsetCoord, direction: CursorDirection): OffsetCoord | null {
  const step = STEPS[direction];
  const start = centre(from);
  let best: OffsetCoord | null = null;
  let bestDistance = Infinity;
  for (const room of rooms) {
    if (room.col === from.col + step[0] && room.row === from.row + step[1]) return room;
    const { x, y } = centre(room);
    const dx = x - start.x;
    const dy = y - start.y;
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance && isAhead(dx, dy, step)) {
      best = room;
      bestDistance = distance;
    }
  }
  return best;
}

export interface SpokenRoom {
  room: OffsetCoord;
  /** Null until the room is explored. */
  found: { name: string; zone: string; offers: string[]; others: number; partyFog: boolean; guildRoom?: string; boss?: string } | null;
  isCurrent: boolean;
  locked: boolean;
  mainStory: readonly string[];
  /** The party's room, when it is on the same map. */
  party: OffsetCoord | null;
}

function placeText(room: OffsetCoord, party: OffsetCoord | null): string {
  if (!party) return `Column ${room.col}, row ${room.row}`;
  const dx = room.col - party.col;
  const dy = room.row - party.row;
  const parts = [
    dx ? `${Math.abs(dx)} ${dx > 0 ? 'right' : 'left'}` : '',
    dy ? `${Math.abs(dy)} ${dy > 0 ? 'down' : 'up'}` : '',
  ].filter(Boolean);
  return `${parts.join(', ')} from your party`;
}

/** What a screen reader hears when the map cursor lands on a room. */
export function spokenRoom({ room, found, isCurrent, locked, mainStory, party }: SpokenRoom): string {
  return [
    found ? `${found.name}, ${found.zone}` : 'Unexplored room',
    isCurrent ? 'You are here' : found ? 'Explored' : '',
    locked ? 'Locked' : '',
    isCurrent ? '' : placeText(room, party),
    ...mainStory.map(title => `Main story: ${title}`),
    ...(found ? [
      found.boss ? `Timed boss: ${found.boss}` : '',
      found.guildRoom ? `Guild room. ${found.guildRoom}` : '',
      ...found.offers,
      found.partyFog ? 'Not explored by your whole party' : '',
      found.others > 0 ? `${found.others} ${found.others === 1 ? 'player' : 'players'} here` : '',
    ] : []),
  ].filter(Boolean).join('. ') + '.';
}
