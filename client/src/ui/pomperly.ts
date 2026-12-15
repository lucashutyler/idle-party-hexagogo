import type { BakeRoom } from './MapBaker';

export const POMPERLY_ATLAS = '/pomperly-buildings.webp';

export function isRoof(type: string): boolean {
  return type === 'pm_tile_slate_roof' || type === 'pm_tile_lilac_roof';
}

// Three-colour the triangular lattice. Adjacent houses never share an
// elevation, even when the rooms arrive in a different order.
export function buildingIndex(room: BakeRoom): number {
  const r = room.row - Math.floor(room.col / 2);
  const group = ((room.col - r) % 3 + 3) % 3;
  if (room.type === 'pm_tile_lilac_roof') return 6 + group;
  return group + (room.variant === 1 ? 3 : 0);
}

type Ctx = CanvasRenderingContext2D;

export function paintBuilding(ctx: Ctx, room: BakeRoom, image: HTMLImageElement, rand: () => number): void {
  const index = buildingIndex(room);
  const palace = index >= 6;
  const size = palace ? 61 : 55 + rand() * 5;
  const cell = image.naturalWidth / 3;
  ctx.fillStyle = palace ? '#55366782' : '#35364a91';
  ctx.fillRect(-41, -41, 82, 82);
  if (!palace && rand() < .6) {
    const x = rand() < .5 ? -21 : 21;
    for (let i = 0; i < 6; i++) {
      const y = rand() * 27 - 10;
      ctx.fillStyle = '#3a4e2e';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#899344';
      ctx.beginPath();
      ctx.arc(x - 1, y - 2, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.save();
  ctx.translate((rand() - .5) * 4, 0);
  ctx.fillStyle = '#2116248c';
  ctx.beginPath();
  ctx.ellipse(1, size * .3, size * .46, size * .17, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.drawImage(image, (index % 3) * cell, Math.floor(index / 3) * cell, cell, cell,
    -size / 2, -size / 2, size, size);
  ctx.restore();
}

export function wallType(type: string): boolean {
  return type === 'pm_tile_crypt_wall' || type === 'pm_tile_drain_wall';
}

// Stagger the joints in world space, keeping the masonry continuous
// through each block. Only street-facing sections get an arch.
export function paintWall(ctx: Ctx, room: BakeRoom, rand: () => number): void {
  const crypt = room.type === 'pm_tile_crypt_wall';
  const colors = crypt ? ['#463c42', '#51454b', '#5c4e50', '#635657']
    : ['#424639', '#504f41', '#605a49', '#525344'];
  ctx.fillStyle = '#282423';
  ctx.fillRect(-41, -41, 82, 82);
  const ox = room.x % 18, oy = room.y % 16;
  for (let j = -6; j <= 7; j++) {
    for (let i = -4; i <= 4; i++) {
      const x = i * 18 - ox + (j & 1) * 9;
      const y = j * 8 - oy;
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
      ctx.fillRect(x, y, 17.4, 7.3);
      ctx.fillStyle = '#e2ce9e36';
      ctx.fillRect(x, y, 17, 1);
      ctx.fillStyle = '#17142166';
      ctx.fillRect(x, y + 6, 17, 1.3);
    }
  }
  room.neighbors.forEach((n, d) => {
    if (n && wallType(n.type)) return;
    ctx.save();
    ctx.rotate((1 - 2*d) * Math.PI / 6);
    ctx.fillStyle = '#17131888';
    ctx.fillRect(28, -24, 8, 48);
    ctx.fillStyle = '#94816a';
    ctx.fillRect(29, -23, 3, 46);
    ctx.restore();
  });
}

export function hasArch(room: BakeRoom): boolean {
  return room.neighbors.some(n => n?.traversable) && room.variant === 0;
}

export function onAvenue(room: BakeRoom): boolean {
  return room.type === 'pm_tile_processional' || (room.type === 'pm_tile_limestone'
    && room.neighbors[2]?.type === 'pm_tile_processional'
    && room.neighbors[5]?.type === 'pm_tile_processional');
}

export function paintAvenue(ctx: Ctx): void {
  ctx.fillStyle = '#734566';
  ctx.fillRect(-10, -36, 20, 72);
  ctx.fillStyle = '#af70a2';
  ctx.fillRect(-7, -36, 14, 72);
  ctx.fillStyle = '#f0c563';
  for (const x of [-9, 7.5]) ctx.fillRect(x, -36, 1.5, 72);
  for (const y of [-22, 0, 22]) {
    ctx.beginPath();
    ctx.moveTo(0, y - 6);
    ctx.lineTo(3, y);
    ctx.lineTo(0, y + 6);
    ctx.lineTo(-3, y);
    ctx.fill();
  }
}
