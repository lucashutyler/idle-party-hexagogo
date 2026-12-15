import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from '../MapBaker';

type Ctx = CanvasRenderingContext2D;
export type Feature = [sprite: string, column: number, row: number, size: number];
type Style = [texture: string, tint: string, path?: string];
interface Landscape {
  sheet: string;
  sprites: string;
  base: Style;
  terrain: Record<string, Style>;
  features: Feature[];
  door: string | ((room: BakeRoom) => string);
  glow?: Record<string, string>;
  accents?: Record<string, [sprite: string, size: number]>;
}
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
const key = (room: BakeRoom) => room.type.split('_tile_').pop()!;

function route(ctx: Ctx, room: BakeRoom, color: string, rand: () => number): void {
  const deck = color === 'deck';
  // Clip a single surface at forks so each arm shares the same boards.
  for (const width of [22, 20]) {
    ctx.fillStyle = width === 22 ? '#201b2866' : deck ? '#693e29' : color;
    ctx.beginPath();
    ctx.arc(0, 0, width, 0, Math.PI * 2);
    for (const n of room.neighbors) {
      if (!n?.traversable) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      ctx.rect(0, -width, dy / 2 + 1, width * 2);
      ctx.restore();
    }
    ctx.fill();
  }
  if (deck) {
    ctx.save();
    ctx.clip();
    for (let y = Math.floor((room.y - 40) / 8) * 8; y < room.y + 40; y += 8) {
      const offset = y % 16 ? 24 : 0;
      for (let x = Math.floor((room.x - 40 - offset) / 48) * 48 + offset; x < room.x + 40; x += 48) {
        ctx.fillStyle = (x + y) % 3 ? '#ce915b' : '#dea66e';
        ctx.fillRect(x - room.x, y - room.y, 47, 7);
        ctx.fillStyle = '#ffe6a576';
        ctx.fillRect(x - room.x, y - room.y, 47, 1);
        ctx.fillStyle = '#523628';
        ctx.fillRect(x - room.x + 3, y - room.y + 3, 1.5, 1.5);
      }
    }
    ctx.restore();
  } else {
    for (let i = 0; i < 85; i++) {
      const a = rand() * 2 * Math.PI, r = Math.sqrt(rand()) * 29;
      ctx.fillStyle = i % 2 ? '#fffce458' : '#3a2b283d';
      ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, 1 + rand() * 4, .6 + rand());
    }
  }
}

function surfaceDetail(ctx: Ctx, kind: string, rand: () => number): void {
  if (kind === 'glacier' || kind === 'lake_ice') {
    ctx.save();
    ctx.translate(rand() * 24 - 12, rand() * 24 - 12);
    ctx.rotate(rand() * Math.PI);
    ctx.fillStyle = '#24559b58';
    ctx.beginPath();
    ctx.moveTo(-24, 1);
    ctx.lineTo(2, -3);
    ctx.lineTo(7, 2);
    ctx.lineTo(18, 0);
    ctx.lineTo(6, 5);
    ctx.lineTo(0, 0);
    ctx.fill();
    ctx.strokeStyle = '#efffff94';
    ctx.stroke();
    ctx.restore();
  } else if (['mirage_water', 'dusk_sea', 'breakers', 'harbour', 'trench_dark'].includes(kind)) {
    ctx.fillStyle = kind === 'breakers' ? '#ffffff91' : '#c8ffff52';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(rand() * 44 - 28, rand() * 48 - 24, 3 + rand() * 15, .6 + rand());
    }
  } else if (kind === 'scalding_water' || kind === 'tide_pool' || kind === 'soda_lake') {
    ctx.strokeStyle = '#f2fffeb0';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(rand() * 44 - 22, rand() * 44 - 22, 3 + rand() * 6, 2, 0, 0, Math.PI * 1.7);
      ctx.stroke();
    }
  }
}

export function landscape(spec: Landscape) {
  const names = spec.sprites.split(' ');
  const positions = spec.features.map(([name, col, row, size]) => ({
    name, x: col * dx, y: row * dy, size,
  })).sort((a, b) => a.y - b.y);
  const style = (room: BakeRoom) => spec.terrain[key(room)] ?? spec.base;
  return {
    sheet: '/' + spec.sheet + '.webp',
    ground: (room: BakeRoom) => style(room)[0],
    paint(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement, rand: () => number) {
      const [, tint, path] = style(room);
      const kind = key(room);
      ctx.fillStyle = tint;
      ctx.fillRect(-41, -41, 82, 82);
      surfaceDetail(ctx, kind, rand);
      if (room.traversable) route(ctx, room, path ?? spec.base[2] ?? '#d6ac73', rand);
      if (kind === 'cave_stair' || kind === 'rope_ladder' || kind === 'oath_steps') {
        for (let i = -2; i <= 2; i++) {
          ctx.fillStyle = '#33425f';
          ctx.fillRect(-13, i * 6, 26, 6);
          ctx.fillStyle = '#c7d9db';
          ctx.fillRect(-13, i * 6, 26, 3);
        }
      }
      const cell = atlas.naturalWidth / 4;
      const draw = (name: string, x: number, y: number, size: number) => {
        const index = names.indexOf(name);
        if (index < 0) return;
        const glow = spec.glow?.[name];
        if (glow) {
          const halo = ctx.createRadialGradient(x, y, 0, x, y, size * .75);
          halo.addColorStop(0, glow);
          halo.addColorStop(1, 'transparent');
          ctx.fillStyle = halo;
          ctx.fillRect(x - size, y - size, size * 2, size * 2);
        }
        if (name === 'palms' || name === 'pavilion') {
          // A low sandbar anchors the grove and pavilion in the mirage.
          ctx.fillStyle = '#f4da9f';
          ctx.beginPath();
          ctx.ellipse(x, y + size * .36, size * .44, size * .14, -.08, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#21152562';
        ctx.beginPath();
        ctx.ellipse(x + 1, y + size * .28, size * .35, size * .11, -.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
          x - size / 2, y - size / 2, size, size);
      };
      for (const p of positions) {
        const x = p.x - room.x, y = p.y - room.y;
        if (Math.max(Math.abs(x), Math.abs(y)) <= p.size * .75 + HEX_SIZE) draw(p.name, x, y, p.size);
      }
      const accent = spec.accents?.[kind];
      if (accent) draw(accent[0], room.traversable ? 12 : 0, -6, accent[1]);
      if (kind === 'dungeon') draw(typeof spec.door === 'string' ? spec.door : spec.door(room), 0, 0, 64);
    },
  };
}
