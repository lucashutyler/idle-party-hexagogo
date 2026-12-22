import { HEX_HEIGHT, HEX_SIZE } from '@idle-party-rpg/shared';
import type {
  RoomPainter, SceneryBars, SceneryBlot, SceneryColor, SceneryPath, SceneryRope, SceneryScatter,
} from '@idle-party-rpg/shared';
import type { BakeRoom } from '../MapBaker';

export type Ctx = CanvasRenderingContext2D;
/** Draws a named sprite with its middle at x, y. */
export type DrawSprite = (ctx: Ctx, name: string, x: number, y: number, size: number) => void;
type Rand = () => number;

const FULL_TURN = Math.PI * 2;
/** From the middle of a room to a side. */
const SIDE = HEX_HEIGHT / 2;
const ARM = SIDE + 1;
/** Half of a box that covers a room. */
const COVER = HEX_SIZE + 1;

const BOARD_LENGTH = 48;
const BOARD_STEP = 8;
const PLANK_STEP = 7;
const PLANK_GAP = 0.6;
const BRIDGE_GAP = 1;
const ROOT_STEP = 5;
const LIT_EDGE = 1;
const DARK_EDGE = 1.3;

const GREY = {
  boards: { colors: ['#8e8e8e', '#9b9b9b', '#858585'], highlight: '#c4c4c4', nail: '#4a4a4a' },
  rail: ['#5c5c5c', '#c4c4c4'],
  post: ['#5c5c5c', '#c4c4c4'],
} as const;

type Boards = NonNullable<SceneryPath['boards']>;

export function mod(value: number, by: number): number {
  return ((value % by) + by) % by;
}

/** The same colour, fully clear. */
function cleared(color: SceneryColor): SceneryColor {
  const hex = color.slice(1);
  return hex.length < 6 ? `#${hex.slice(0, 3)}0` : `#${hex.slice(0, 6)}00`;
}

export function coverRoom(ctx: Ctx, color: SceneryColor): void {
  ctx.fillStyle = color;
  ctx.fillRect(-COVER, -COVER, COVER * 2, COVER * 2);
}

function fillOval(ctx: Ctx, x: number, y: number, rx: number, ry: number, tilt: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, 0, FULL_TURN);
  ctx.fill();
}

/** Runs `draw` with x pointing at the neighbour. */
function facing(ctx: Ctx, room: BakeRoom, neighbor: BakeRoom, draw: () => void): void {
  ctx.save();
  ctx.rotate(Math.atan2(neighbor.y - room.y, neighbor.x - room.x));
  draw();
  ctx.restore();
}

function neighborsThat(room: BakeRoom, fits: (neighbor: BakeRoom) => boolean): BakeRoom[] {
  return room.neighbors.filter((n): n is BakeRoom => n !== null && fits(n));
}

const isBlocked = (room: BakeRoom) => !room.traversable;
const isWalkable = (room: BakeRoom) => room.traversable;

function drawCrack(ctx: Ctx, width: number, height: number, fill: SceneryColor, outline?: SceneryColor): void {
  const x = (share: number) => share * width;
  const y = (share: number) => share * height;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x(-0.57), y(0.125));
  ctx.lineTo(x(0.05), y(-0.375));
  ctx.lineTo(x(0.17), y(0.25));
  ctx.lineTo(x(0.43), 0);
  ctx.lineTo(x(0.14), y(0.625));
  ctx.lineTo(0, 0);
  ctx.fill();
  if (!outline) return;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Random numbers per item, in this order: two for the place, one for a range of widths, one for a range of heights. */
export function paintScatter(ctx: Ctx, scatter: SceneryScatter, rand: Rand): void {
  const { shape, count, reach, box, origin = [0, 0], width, height, aspect, colors, rim } = scatter;
  const pick = ([min, max]: [number, number]) => (min < max ? min + rand() * (max - min) : min);
  for (let i = 0; i < count; i++) {
    let x: number;
    let y: number;
    if (box) {
      x = rand() * box[0] - box[0] / 2;
      y = rand() * box[1] - box[1] / 2;
    } else {
      const angle = rand() * FULL_TURN;
      const distance = Math.sqrt(rand()) * (reach ?? 0);
      x = Math.cos(angle) * distance;
      y = Math.sin(angle) * distance;
    }
    x += origin[0];
    y += origin[1];
    const w = pick(width);
    const h = height ? pick(height) : w * (aspect ?? 1);
    const beyond = rim && Math.hypot(x, y) > rim.beyond;
    const color = beyond ? rim.color : colors[i % colors.length];
    const tilt = scatter.tilt ?? (shape === 'crack' ? rand() * Math.PI : 0);

    if (shape === 'pebble') {
      ctx.fillStyle = color;
      fillOval(ctx, x, y, w / 2, h / 2, tilt);
    } else if (shape === 'ring') {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2, h / 2, tilt, 0, Math.PI * 1.7);
      ctx.stroke();
    } else if (shape === 'dash' && !tilt) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    } else {
      ctx.save();
      ctx.translate(x, y);
      if (tilt) ctx.rotate(tilt);
      if (shape === 'crack') {
        drawCrack(ctx, w, h, beyond ? rim.color : colors[0], colors[1]);
      } else if (shape === 'brick') {
        ctx.fillStyle = colors[0];
        ctx.fillRect(0, 0, w, h);
        if (colors.length > 1) {
          ctx.fillStyle = beyond ? rim.color : colors[1 + i % (colors.length - 1)];
          ctx.fillRect(0, 0, w, h / 2);
        }
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }
  }
}

export function paintBars(ctx: Ctx, { angle, count, step, offset, length, width, colors }: SceneryBars): void {
  ctx.save();
  if (offset) ctx.translate(offset[0], offset[1]);
  if (angle) ctx.rotate(angle);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(-length / 2, (i - (count - 1) / 2) * step - width / 2, length, width);
  }
  ctx.restore();
}

export function paintBlots(ctx: Ctx, items: readonly SceneryBlot[], color: SceneryColor): void {
  ctx.fillStyle = color;
  for (const [x, y, rx, ry, tilt] of items) fillOval(ctx, x, y, rx, ry, tilt);
}

export function paintRope(ctx: Ctx, { from, to, bend, strands, posts, postColors = [...GREY.post] }: SceneryRope): void {
  const [post, cap] = postColors;
  for (const [x, y] of posts ? [from, to] : []) {
    const tall = posts === 'tall';
    ctx.fillStyle = post;
    if (tall) ctx.fillRect(x - 2, y - 4, 5, 27);
    else ctx.fillRect(x - 2, y, 4, 9);
    ctx.fillStyle = cap;
    if (tall) {
      ctx.fillRect(x - 3, y - 7, 7, 6);
      ctx.fillRect(x - 5, y + 21, 11, 3);
    } else {
      ctx.fillRect(x - 3, y - 3, 6, 6);
    }
  }
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(from[0], from[1]);
  ctx.quadraticCurveTo(bend[0], bend[1], to[0], to[1]);
  for (const [width, color] of strands) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

/** One deck lined up with the map, so boards run on from room to room. */
function paintDeck(ctx: Ctx, room: BakeRoom, { colors, highlight, nail }: Boards): void {
  for (let course = Math.floor((room.y - HEX_SIZE) / BOARD_STEP); course * BOARD_STEP < room.y + HEX_SIZE; course++) {
    const y = course * BOARD_STEP - room.y;
    const shift = mod(course, 2) * BOARD_LENGTH / 2;
    for (let i = Math.floor((room.x - HEX_SIZE - shift) / BOARD_LENGTH); i * BOARD_LENGTH + shift < room.x + HEX_SIZE; i++) {
      const x = i * BOARD_LENGTH + shift - room.x;
      ctx.fillStyle = colors[mod(course, colors.length)];
      ctx.fillRect(x, y, BOARD_LENGTH - 1, BOARD_STEP - 1);
      if (highlight) {
        ctx.fillStyle = highlight;
        ctx.fillRect(x, y, BOARD_LENGTH - 1, 1);
      }
      if (nail) {
        ctx.fillStyle = nail;
        ctx.fillRect(x + 3, y + 3, 1.5, 1.5);
      }
    }
  }
}

/** Bricks in courses that line up from room to room. */
function paintMasonry(ctx: Ctx, { brick: [width, height], gap, mortar, colors, light, shade }: Extract<RoomPainter, { kind: 'masonry' }>, room: BakeRoom, rand: Rand): void {
  coverRoom(ctx, mortar);
  const w = Math.max(1, width - gap);
  const h = Math.max(1, height - gap);
  for (let course = Math.floor((room.y - COVER) / height); course * height < room.y + COVER; course++) {
    const y = course * height - room.y;
    const shift = mod(course, 2) * width / 2;
    for (let i = Math.floor((room.x - COVER - shift) / width); i * width + shift < room.x + COVER; i++) {
      const x = i * width + shift - room.x;
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      ctx.fillRect(x, y, w, h);
      if (light) {
        ctx.fillStyle = light;
        ctx.fillRect(x, y, w, LIT_EDGE);
      }
      if (shade) {
        ctx.fillStyle = shade;
        ctx.fillRect(x, y + h - DARK_EDGE, w, DARK_EDGE);
      }
    }
  }
}

/** Boards side by side along x from `start`, `half` to each side of it. */
function paintPlanks(ctx: Ctx, start: number, length: number, half: number, { colors, highlight, nail }: Boards, gap = PLANK_GAP): void {
  for (let i = 0; i * PLANK_STEP < length; i++) {
    const x = start + i * PLANK_STEP;
    const width = Math.min(PLANK_STEP - gap, length - i * PLANK_STEP);
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(x, -half, width, half * 2);
    if (highlight) {
      ctx.fillStyle = highlight;
      ctx.fillRect(x, -half, 1, half * 2);
    }
    if (nail) {
      ctx.fillStyle = nail;
      for (const side of [-1, 1]) ctx.fillRect(x + 3, side * (half - 3) - 0.8, 1.6, 1.6);
    }
  }
}

function paintRoots(ctx: Ctx, half: number, [root, lit]: [SceneryColor, SceneryColor]): void {
  const reach = Math.floor(half / ROOT_STEP);
  for (let i = -reach; i <= reach; i++) {
    const y = i * ROOT_STEP;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.quadraticCurveTo(ARM * 0.45, y + Math.sin(y) * 8, ARM, y);
    ctx.strokeStyle = root;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = lit;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function paintRails(ctx: Ctx, half: number, [rail, lit]: readonly [SceneryColor, SceneryColor]): void {
  for (const y of [-half, half]) {
    ctx.fillStyle = rail;
    ctx.fillRect(0, y - 2, ARM, 4);
    ctx.fillStyle = lit;
    ctx.fillRect(0, y - 1, ARM, 1.5);
  }
}

function paintPosts(ctx: Ctx, half: number, { color, cap }: NonNullable<SceneryPath['posts']>): void {
  for (const x of [-half, half]) {
    for (const y of [-half, half]) {
      ctx.fillStyle = color;
      fillOval(ctx, x, y, 3.5, 3.5, 0);
      ctx.fillStyle = cap;
      ctx.fillRect(x - 1.6, y - 2, 3.2, 3);
    }
  }
}

function paintPaving(ctx: Ctx, room: BakeRoom, { spacing, color }: NonNullable<SceneryPath['paving']>): void {
  ctx.fillStyle = color;
  const pair = spacing * 2;
  for (let course = Math.floor((room.y - COVER) / spacing); course * spacing <= room.y + COVER; course++) {
    const y = course * spacing - room.y;
    ctx.fillRect(-COVER, y, COVER * 2, 0.85);
    const first = mod(mod(course, 2) * spacing - room.x + COVER, pair) - COVER;
    for (let x = first; x <= COVER; x += pair) ctx.fillRect(x, y, 0.85, spacing);
  }
}

/** Two arms straight across from each other need no landing. */
function runsStraight(room: BakeRoom, links: readonly BakeRoom[]): boolean {
  if (links.length !== 2) return false;
  const [a, b] = links;
  return Math.abs(a.x + b.x - 2 * room.x) < 1 && Math.abs(a.y + b.y - 2 * room.y) < 1;
}

function paintLanding(ctx: Ctx, half: number, isEnd: boolean, path: SceneryPath, boards: Boards): void {
  const radius = Math.min(HEX_SIZE, half * (isEnd ? 1.9 : 1.33));
  const [edge, top] = path.roots?.colors ?? [boards.rail?.[0] ?? GREY.rail[0], boards.colors[0]];
  ctx.fillStyle = edge;
  fillOval(ctx, 0, 0, radius, radius, 0);
  ctx.fillStyle = top;
  const courses = Math.floor(radius / 6);
  for (let i = -courses; i <= courses; i++) {
    const width = Math.sqrt(radius * radius - (i * 6) ** 2) - 1;
    if (width <= 0) continue;
    ctx.fillRect(-width, i * 6 - 2.5, width * 2, 5);
  }
}

/** Bands as one shape each, so that a see-through band doesn't darken where arms cross. */
function traceBand(ctx: Ctx, room: BakeRoom, links: readonly BakeRoom[], path: SceneryPath, radius: number): void {
  ctx.beginPath();
  if (path.square) ctx.rect(-radius, -radius, radius * 2, radius * 2);
  else ctx.arc(0, 0, radius, 0, FULL_TURN);
  ctx.closePath();
  for (const link of links) {
    const end = Math.max(0, radius + growth(path, link));
    facing(ctx, room, link, () => {
      ctx.moveTo(0, -radius);
      ctx.lineTo(ARM, -end);
      ctx.lineTo(ARM, end);
      ctx.lineTo(0, radius);
      ctx.closePath();
    });
  }
}

function growth({ joins }: SceneryPath, link: BakeRoom): number {
  if (!joins || joins.types?.includes(link.type) === false || joins.notTypes?.includes(link.type)) return 0;
  return joins.grow;
}

function paintPath(ctx: Ctx, path: SceneryPath, room: BakeRoom, rand: Rand): void {
  if (!room.traversable) return;
  const links = neighborsThat(room, isWalkable);
  const boards: Boards = path.boards ?? { ...GREY.boards, colors: [...GREY.boards.colors] };
  const inner = path.bands[path.bands.length - 1][0];
  ctx.save();
  for (const [radius, color] of path.bands) {
    ctx.fillStyle = color;
    traceBand(ctx, room, links, path, radius);
    ctx.fill();
  }

  ctx.save();
  ctx.clip();
  if (path.look === 'boards' && !path.roots) paintDeck(ctx, room, boards);
  if (path.look === 'planks' && !path.roots) {
    for (const link of links) facing(ctx, room, link, () => paintPlanks(ctx, 0, ARM, Math.max(0, inner + Math.max(0, growth(path, link)) - 1), boards));
    if (!path.square) {
      ctx.beginPath();
      ctx.arc(0, 0, inner, 0, FULL_TURN);
      ctx.clip();
    }
    paintPlanks(ctx, -inner, inner * 2, Math.max(0, inner - 1), boards);
  }
  ctx.restore();

  if (path.look === 'bridge' || path.roots) {
    for (const link of links) {
      facing(ctx, room, link, () => {
        if (path.roots) {
          paintRoots(ctx, Math.max(0, inner - 2), path.roots.colors);
          return;
        }
        paintPlanks(ctx, 0, ARM, Math.max(0, inner - 1), boards, BRIDGE_GAP);
        paintRails(ctx, inner, boards.rail ?? GREY.rail);
      });
    }
    if (path.look === 'bridge' && !runsStraight(room, links)) paintLanding(ctx, inner, links.length === 1, path, boards);
  }

  if (path.paving || path.specks) {
    ctx.save();
    traceBand(ctx, room, links, path, inner);
    ctx.clip();
    if (path.paving) paintPaving(ctx, room, path.paving);
    if (path.specks) paintScatter(ctx, path.specks, rand);
    ctx.restore();
  }
  if (path.posts) paintPosts(ctx, Math.max(0, inner - 2), path.posts);
  ctx.restore();
}

function paintEdge(ctx: Ctx, { toward, bands, length, fade }: Extract<RoomPainter, { kind: 'edge' }>, room: BakeRoom): void {
  const fits = toward === 'walkable' ? isWalkable
    : toward === 'blocked' ? isBlocked
    : (n: BakeRoom) => !toward.notTypes.includes(n.type);
  for (const neighbor of neighborsThat(room, fits)) {
    facing(ctx, room, neighbor, () => {
      for (const [depth, width, color] of bands) {
        if (fade) {
          const wash = ctx.createLinearGradient(SIDE - depth, 0, SIDE - depth + width, 0);
          wash.addColorStop(0, cleared(color));
          wash.addColorStop(1, color);
          ctx.fillStyle = wash;
        } else {
          ctx.fillStyle = color;
        }
        ctx.fillRect(SIDE - depth, -length / 2, width, length);
      }
    });
  }
}

function paintRoomSprite(ctx: Ctx, painter: Extract<RoomPainter, { kind: 'sprite' }>, room: BakeRoom, rand: Rand, drawSprite: DrawSprite): void {
  const { names, jitter, sizeJitter, toward } = painter;
  let { x, y, size } = painter;
  if (toward) {
    const [blocked] = neighborsThat(room, isBlocked);
    if (!blocked) return;
    const angle = Math.atan2(blocked.y - room.y, blocked.x - room.x);
    y += Math.sin(angle) * x;
    x = Math.cos(angle) * x;
  }
  if (jitter) x += (rand() * 2 - 1) * jitter;
  if (sizeJitter) size += rand() * sizeJitter;
  drawSprite(ctx, names[mod(room.col + room.row * 2, names.length)], x, y, size);
}

/** Draws one painter around the middle of its room. A kind this client doesn't know is left out. */
export function paintInRoom(ctx: Ctx, painter: RoomPainter, room: BakeRoom, rand: Rand, drawSprite: DrawSprite): void {
  const chance = 'chance' in painter ? painter.chance : undefined;
  if (chance !== undefined && rand() >= chance) return;
  switch (painter.kind) {
    case 'fill':
      coverRoom(ctx, painter.color);
      break;
    case 'path':
      paintPath(ctx, painter, room, rand);
      break;
    case 'scatter':
      if (!painter.toward) paintScatter(ctx, painter, rand);
      else for (const n of neighborsThat(room, isBlocked)) facing(ctx, room, n, () => paintScatter(ctx, painter, rand));
      break;
    case 'bars':
      paintBars(ctx, painter);
      break;
    case 'blots':
      ctx.save();
      if (painter.turnByRoom) ctx.rotate(Math.sin(room.x + room.y));
      paintBlots(ctx, painter.items, painter.color);
      ctx.restore();
      break;
    case 'edge':
      paintEdge(ctx, painter, room);
      break;
    case 'rope':
      paintRope(ctx, painter);
      break;
    case 'masonry':
      paintMasonry(ctx, painter, room, rand);
      break;
    case 'sprite':
      paintRoomSprite(ctx, painter, room, rand, drawSprite);
      break;
  }
}
