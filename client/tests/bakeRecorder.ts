import { vi } from 'vitest';
import { HEX_HEIGHT, cubeToOffset, getNeighbors, offsetToCube } from '@idle-party-rpg/shared';
import type { MapBaker, BakeRoom } from '../src/ui/MapBaker';

export const WHOLE_MAP = { x: 0, y: 0, halfW: 1e6, halfH: 1e6 };

/** Stands in for an image and answers only when told to. */
export class FakeImage {
  static all: FakeImage[] = [];
  src = '';
  naturalWidth = 256;
  naturalHeight = 256;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode = async (): Promise<void> => {};

  constructor() { FakeImage.all.push(this); }

  static named(part: string): FakeImage {
    const image = FakeImage.all.find(each => each.src.includes(part));
    if (!image) throw new Error(`Nothing asked for ${part}.`);
    return image;
  }

  async arrive(): Promise<void> {
    this.onload?.();
    await Promise.resolve();
    await Promise.resolve();
  }
}

/** Every canvas call and property write, in order, as text. */
export function recordCanvases(): string[] {
  const log: string[] = [];
  const names = new WeakMap<object, string>();
  let count = 0;
  const name = (thing: object, kind: string): string => {
    const known = names.get(thing);
    if (known) return known;
    const fresh = `${kind}#${++count}`;
    names.set(thing, fresh);
    return fresh;
  };
  const show = (value: unknown): string => {
    if (value instanceof FakeImage) return `image ${value.src}`;
    if (value instanceof HTMLCanvasElement) return name(value, 'canvas');
    if (typeof value === 'object' && value !== null) return names.get(value) ?? JSON.stringify(value);
    return typeof value === 'number' ? String(Math.round(value * 1e6) / 1e6) : String(value);
  };
  const recorder = (kind: string, makes: Record<string, string> = {}): object => {
    const held: Record<string, unknown> = {};
    const self: object = new Proxy(held, {
      get(target, prop) {
        if (typeof prop === 'symbol') return undefined;
        if (prop in target) return target[prop];
        return (...args: unknown[]) => {
          const made = makes[prop] ? recorder(makes[prop]) : undefined;
          log.push(`${names.get(self)}.${prop}(${args.map(show).join(', ')})${made ? ` = ${names.get(made)}` : ''}`);
          return made;
        };
      },
      set(target, prop, value) {
        target[prop as string] = value;
        log.push(`${names.get(self)}.${String(prop)} = ${show(value)}`);
        return true;
      },
    });
    name(self, kind);
    return self;
  };

  const contexts = new WeakMap<HTMLCanvasElement, object>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let ctx = contexts.get(this);
    if (!ctx) {
      ctx = recorder('ctx', { createLinearGradient: 'gradient', createRadialGradient: 'gradient', createPattern: 'pattern' });
      contexts.set(this, ctx);
      log.push(`${names.get(ctx)} draws on ${name(this, 'canvas')}`);
    }
    return ctx as never;
  });
  vi.stubGlobal('Path2D', class { constructor() { return recorder('path') as never; } });
  vi.stubGlobal('Image', FakeImage);
  FakeImage.all = [];
  return log;
}

export type RoomSpec = Partial<BakeRoom> & { col: number; row: number };

/** Rooms with their neighbours linked. Those of type water can't be walked into. */
export function linkRooms(specs: readonly RoomSpec[], mapId = 'test_map'): BakeRoom[] {
  const rooms = specs.map((spec, index): BakeRoom => ({
    index, mapId, x: spec.col * 60, y: (spec.row + (spec.col & 1) / 2) * HEX_HEIGHT,
    type: 'plains', zone: 'z', guid: '', color: 0x77aa55, traversable: spec.type !== 'water',
    material: spec.type === 'water' ? 'water' : 'plain', icon: '', variant: 0, neighbors: [], ...spec,
  }));
  const at = new Map(rooms.map(room => [`${room.col},${room.row}`, room]));
  for (const room of rooms) {
    room.neighbors = getNeighbors(offsetToCube(room)).map(cube => {
      const { col, row } = cubeToOffset(cube);
      return at.get(`${col},${row}`) ?? null;
    });
  }
  return rooms;
}

export function bakeAll(baker: MapBaker): void {
  baker.beginTerrain(8192, 1);
  while (!baker.stepTerrain(1000)) { /* run to the end */ }
}

export function patchAll(baker: MapBaker): void {
  while (!baker.stepArt(1000)) { /* run to the end */ }
}
