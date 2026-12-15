import type { BakeRoom } from './MapBaker';

type Ctx = CanvasRenderingContext2D;
type Random = () => number;

export interface District {
  square: boolean;
}

// A settlement has a single landmark. Its streets do not determine movement.
export function planTowns(rooms: BakeRoom[]): Map<BakeRoom, District> {
  const towns = new Map<BakeRoom, District>();
  for (const start of rooms) {
    if (start.type !== 'town' || towns.has(start)) continue;
    const group = new Set([start]);
    for (const room of group) {
      for (const n of room.neighbors) if (n?.type === 'town') group.add(n);
    }
    const blocks = [...group];
    const x = blocks.reduce((sum, r) => sum + r.col, 0) / blocks.length;
    const y = blocks.reduce((sum, r) => sum + r.row, 0) / blocks.length;
    const distance = (r: BakeRoom) => (r.col - x) ** 2 + (r.row - y) ** 2;
    blocks.sort((a, b) => distance(a) - distance(b) || a.row - b.row || a.col - b.col);
    for (const room of blocks) towns.set(room, { square: room === blocks[0] });
  }
  return towns;
}

function cottage(ctx: Ctx, rand: Random): void {
  const roofs = [['#743421','#ca6234','#ffb269'], ['#64332a','#ad4931','#ed9052'], ['#31404e','#566d79','#9eb5b5']];
  const [dark, roof, light] = roofs[Math.floor(rand() * roofs.length)];
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  rect(-8, -3, 19, 14, '#271b1c88');
  rect(-6, -1, 19, 13, '#21151a55');
  rect(-8, -2, 16, 11, '#573529');
  rect(-7, 1, 14, 7, '#dfa96c');
  rect(-2, 2, 4, 7, '#432a26');
  for (const x of [-6, 3]) {
    rect(x, 2, 3, 4, '#80472b');
    rect(x + .5, 2.5, 2, 2.5, '#ffdf82');
  }
  rect(-9, -8, 18, 10, '#39241e');
  rect(-8, -7, 16, 10, '#63392899');
  for (let i = 0; i < 5; i++) {
    const w = 6 + i * .85;
    rect(-w, -10 + i * 2.25, 2*w, 2.5, dark);
    for (let j = -w; j < w - 1; j += 2.7) {
      const y = -10 + i * 2.25 + rand() * .45;
      rect(j, y, 2.5, 1.9, roof);
      rect(j, y, .6, 1.9, light);
      rect(j, y, 2.5, 1.9, rand() < .5 ? '#ffce8733' : '#36141026');
    }
  }
  rect(-7, -10, 14, 1.1, light);
  rect(3, -12, 3, 6, '#493633');
  rect(3, -12, 1.5, 5, '#aa927a');
  rect(2.5, -12, 4, 1.5, '#d3c0a2');
  rect(3.5, -12, 2, .8, '#362323');
}

/** Shared paving with varied building lots, leaving the middle open. */
export function paintTown(ctx: Ctx, district: District, rand: Random): void {
  const disk = (x: number, y: number, r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  ctx.fillStyle = '#846d5b';
  ctx.fillRect(-41, -41, 82, 82);
  const stone = ['#ab927b', '#a48e7c', '#b7a28c', '#a38974', '#98806f'];
  for (let row = -9; row <= 9; row++) {
    for (let col = -8; col <= 7; col++) {
      const x = col * 6 + (row & 1) * 3;
      ctx.fillStyle = stone[Math.floor(rand() * stone.length)];
      ctx.fillRect(x, row * 4, 5.6, 3.6);
      ctx.fillStyle = '#ffe3bd44';
      ctx.fillRect(x, row * 4, 5.4, .7);
    }
  }
  const phase = rand() * Math.PI / 3;
  const lots = Array.from({ length: 5 }, (_, i) => phase + i * Math.PI * 2 / 5);
  for (const a of lots) {
    const x = Math.cos(a)*21, y = Math.sin(a)*21;
    if (rand() < .25) {
      for (let i = 0; i < 9; i++) {
        const u = x + rand()*13-6, v = y + rand()*11-5;
        disk(u, v, 5, '#353b25');
        disk(u-1, v-2, 4, '#657135');
        disk(u-2, v-3, 2, '#abb04c');
      }
    } else {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(.88, .88);
      ctx.rotate((rand()-.5)*.65);
      cottage(ctx, rand);
      ctx.restore();
    }
  }
  for (let i = 0; i < 480; i++) {
    ctx.fillStyle = i % 2 ? '#ffe3b525' : '#251b1745';
    ctx.fillRect(rand()*80-40, rand()*72-36, 1, 1);
  }
  if (district.square) {
    disk(0, 1, 9, '#483727');
    disk(0, 0, 8, '#c7b59a');
    disk(0, 0, 6.5, '#316479');
    disk(0, 1, 5.5, '#62afbd');
    disk(0, 0, 3, '#486174');
    disk(0, -2, 2.8, '#f6edd7');
    disk(0, -4, 1.5, '#defaff');
  }
}
