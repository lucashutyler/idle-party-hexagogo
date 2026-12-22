import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomArt, artUrls, forgetArtUrls } from '../src/admin/map/roomArt';
import { TileTypesTab } from '../src/admin/tabs/TileTypesTab';
import type { AdminContext } from '../src/admin/AdminContext';

let stored: Record<string, { id: string; url: string }[]>;
let images: { src: string; onload?: () => void }[];
const fetched = vi.fn();

beforeEach(() => {
  stored = {
    'tile-type': [{ id: 'plains', url: '/tile-type-artwork/plains.png?v=1' }],
    tile: [{ id: 'room-1', url: '/tile-artwork/room-1.png?v=1' }],
  };
  images = [];
  forgetArtUrls('tile');
  forgetArtUrls('tile-type');
  fetched.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    fetched(url);
    const assets = stored[url.split('/').pop()!];
    return { ok: !!assets, status: assets ? 200 : 500, json: async () => (assets ? { assets } : { error: 'No' }) };
  }));
  vi.stubGlobal('Image', class { src = ''; onload?: () => void; constructor() { images.push(this); } });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: () => () => undefined, set: () => true }) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('RoomArt', () => {
  it('shows a room\'s own picture, else its type\'s, and asks for nothing that is not stored', async () => {
    const ready = vi.fn();
    const art = new RoomArt(ready);
    await art.refresh();
    expect(art.spriteOf('room-1', 'plains')).toBeNull();
    expect(art.spriteOf('room-2', 'plains')).toBeNull();
    expect(art.spriteOf('room-3', 'swamp')).toBeNull();
    expect(images.map(image => image.src)).toEqual(['/tile-artwork/room-1.png?v=1', '/tile-type-artwork/plains.png?v=1']);

    images[1].onload!();
    const typePicture = art.spriteOf('room-2', 'plains');
    expect(typePicture).toBeInstanceOf(HTMLCanvasElement);
    expect(art.spriteOf('room-1', 'plains')).toBe(typePicture);

    images[0].onload!();
    expect(art.spriteOf('room-1', 'plains')).not.toBe(typePicture);
    expect(ready).toHaveBeenCalledTimes(3);
    expect(images).toHaveLength(2);
  });

  it('still draws type pictures when the list of room pictures fails', async () => {
    delete stored.tile;
    const art = new RoomArt(() => undefined);
    await art.refresh();
    art.spriteOf('room-1', 'plains');
    expect(images.map(image => image.src)).toEqual(['/tile-type-artwork/plains.png?v=1']);
  });

  it('keeps the list for a while, and asks again after an upload or a failure', async () => {
    await artUrls('tile-type');
    await artUrls('tile-type');
    expect(fetched).toHaveBeenCalledTimes(1);
    forgetArtUrls('tile-type');
    await artUrls('tile-type');
    expect(fetched).toHaveBeenCalledTimes(2);
    delete stored.tile;
    await expect(artUrls('tile')).rejects.toThrow();
    stored.tile = [];
    await expect(artUrls('tile')).resolves.toEqual(new Map());
  });
});

describe('TileTypesTab', () => {
  it('shows the stored picture of each tile type, and the colour where there is none', async () => {
    const container = document.body.appendChild(document.createElement('div'));
    const type = (id: string) => ({ id, name: id, icon: '🌾', color: '#0f0', traversable: true });
    new TileTypesTab().render(container, {
      getDisplayContent: () => ({ tileTypes: { plains: type('plains'), swamp: type('swamp') }, items: {}, quests: {}, monsters: {} }),
      isReadOnly: () => false,
    } as unknown as AdminContext);
    await vi.waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1));
    const box = (id: string) => container.querySelector<HTMLElement>(`[data-art-type="${id}"]`)!;
    expect(box('plains').querySelector('img')!.getAttribute('src')).toBe('/tile-type-artwork/plains.png?v=1');
    expect(box('plains').classList.contains('has-art')).toBe(true);
    expect(box('swamp').querySelector('img')).toBeNull();

    box('plains').querySelector('img')!.dispatchEvent(new Event('error'));
    expect(box('plains').querySelector('img')).toBeNull();
    expect(box('plains').classList.contains('has-art')).toBe(false);
  });
});
