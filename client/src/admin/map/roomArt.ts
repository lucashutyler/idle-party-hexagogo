import { HEX_SIZE, getHexCorners } from '@idle-party-rpg/shared';
import type { ManagedAssetKind } from '@idle-party-rpg/shared';
import { fetchAdmin } from '../api';

type ArtUrls = ReadonlyMap<string, string>;

const LIST_MAX_AGE_MS = 60_000;
const SPRITE_SIDE = 160;

const lists = new Map<ManagedAssetKind, { at: number; urls: Promise<ArtUrls> }>();

/** The address of every stored picture of one kind, by id. It changes when a picture is replaced. */
export function artUrls(kind: ManagedAssetKind): Promise<ArtUrls> {
  const kept = lists.get(kind);
  if (kept && Date.now() - kept.at < LIST_MAX_AGE_MS) return kept.urls;
  const urls = fetchAdmin<{ assets: { id: string; url: string }[] }>(`/api/admin/assets/${kind}`)
    .then(({ assets }) => new Map(assets.map(({ id, url }) => [id, url])));
  const entry = { at: Date.now(), urls };
  lists.set(kind, entry);
  urls.catch(() => { if (lists.get(kind) === entry) lists.delete(kind); });
  return urls;
}

export function forgetArtUrls(kind: ManagedAssetKind): void {
  lists.delete(kind);
}

/** Hex-shaped pictures for the map editor, loaded as rooms come into view. */
export class RoomArt {
  private rooms: ArtUrls = new Map();
  private types: ArtUrls = new Map();
  private readonly sprites = new Map<string, HTMLCanvasElement | null>();

  constructor(private readonly onReady: () => void) {}

  async refresh(): Promise<void> {
    const [rooms, types] = await Promise.allSettled([artUrls('tile'), artUrls('tile-type')]);
    if (rooms.status === 'fulfilled') this.rooms = rooms.value;
    if (types.status === 'fulfilled') this.types = types.value;
    this.onReady();
  }

  /** The room's own picture, else its type's, as players see it. Null while loading or without one. */
  spriteOf(roomId: string | undefined, type: string): HTMLCanvasElement | null {
    const own = roomId === undefined ? undefined : this.rooms.get(roomId);
    return this.load(own) ?? this.load(this.types.get(type));
  }

  private load(url: string | undefined): HTMLCanvasElement | null {
    if (!url) return null;
    const kept = this.sprites.get(url);
    if (kept !== undefined) return kept;
    this.sprites.set(url, null);
    const image = new Image();
    image.onload = () => {
      this.sprites.set(url, cutHex(image));
      this.onReady();
    };
    image.src = url;
    return null;
  }
}

function cutHex(image: HTMLImageElement): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SPRITE_SIDE;
  const c = canvas.getContext('2d');
  if (!c) return null;
  const half = SPRITE_SIDE / 2;
  const scale = half / HEX_SIZE;
  c.beginPath();
  for (const corner of getHexCorners()) c.lineTo(half + corner.x * scale, half + corner.y * scale);
  c.closePath();
  c.clip();
  c.imageSmoothingQuality = 'high';
  c.drawImage(image, 0, 0, SPRITE_SIDE, SPRITE_SIDE);
  return canvas;
}
