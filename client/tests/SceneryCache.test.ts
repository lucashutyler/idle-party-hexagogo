import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapSceneryView } from '@idle-party-rpg/shared';
import { SceneryCache } from '../src/network/SceneryCache';
import { viewAddress } from '../src/ui/viewOnly';

function view(mapId: string, rooms = 1): MapSceneryView {
  return { mapId, rooms: Array.from({ length: rooms }, (_, i) => [i, 0, 0]), styles: [{}], placed: [], features: [] };
}

describe('SceneryCache', () => {
  let answers: Record<string, () => Response>;
  let fetched: string[];
  let urls: string[];
  let shown: (MapSceneryView | null)[];
  let cache: SceneryCache;
  const answer = (scenery: MapSceneryView | null) => () => new Response(JSON.stringify({ scenery }));
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    answers = {};
    fetched = [];
    urls = [];
    shown = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      const mapId = url.split('/')[3];
      fetched.push(mapId);
      return (answers[mapId] ?? (() => new Response('', { status: 500 })))();
    }));
    cache = new SceneryCache(scenery => shown.push(scenery));
  });

  afterEach(() => {
    cache.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks as the player in the view on a page that shows one', async () => {
    cache.show('one');
    history.replaceState(null, '', viewAddress('v 1'));
    cache.show('two');
    await settle();
    history.replaceState(null, '', '/');
    expect(urls).toEqual(['/api/maps/one/scenery', '/api/maps/two/scenery?watch=v%201']);
  });

  it('shows a known map at once, then only what changed', async () => {
    answers = { one: answer(view('one')), two: answer(null) };
    cache.show('one');
    await settle();
    cache.show('one');
    cache.show('two');
    await settle();
    shown.length = 0;
    cache.show('one');
    expect(shown).toEqual([view('one')]);
    await settle();
    expect(shown).toHaveLength(1);
    expect(fetched).toEqual(['one', 'two', 'one']);
  });

  it('asks once for a run of finds, and not at all on a map without scenery', async () => {
    answers = { one: answer(view('one')), two: answer(null) };
    cache.show('one');
    await settle();
    answers.one = answer(view('one', 2));
    cache.roomsFound();
    await vi.advanceTimersByTimeAsync(300);
    cache.roomsFound();
    await vi.advanceTimersByTimeAsync(300);
    expect(fetched).toEqual(['one', 'one']);
    expect(shown.at(-1)).toEqual(view('one', 2));

    cache.show('two');
    await settle();
    cache.roomsFound();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetched).toEqual(['one', 'one', 'two']);
  });

  it('asks again after a find on a map that answered 404', async () => {
    answers = { one: () => new Response('{"error":"Not found"}', { status: 404 }) };
    cache.show('one');
    await settle();
    answers.one = answer(view('one'));
    cache.roomsFound();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown.at(-1)).toEqual(view('one'));
  });

  it('retries a failure once after five seconds, then waits for a reason', async () => {
    cache.show('one');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetched).toHaveLength(2);
    answers.one = answer(view('one'));
    cache.retry();
    await settle();
    expect(shown.at(-1)).toEqual(view('one'));
    cache.retry();
    await settle();
    expect(fetched).toHaveLength(3);
  });

  it('keeps what it has when a request fails', async () => {
    answers = { one: answer(view('one')) };
    cache.show('one');
    await settle();
    answers = {};
    cache.roomsFound();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown.at(-1)).toEqual(view('one'));
  });

  it('drops an answer for a map no longer on screen, and never asks twice at a time', async () => {
    const waiting: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { waiting.push(resolve); })));
    cache.show('one');
    cache.worldChanged();
    cache.worldChanged();
    expect(waiting).toHaveLength(1);
    cache.show('two');
    shown.length = 0;
    waiting[0](answer(view('one'))());
    await settle();
    expect(shown).toEqual([]);
    expect(waiting).toHaveLength(2);
    cache.worldChanged();
    waiting[1](answer(view('two'))());
    await settle();
    expect(waiting).toHaveLength(3);
  });

  it('forgets other maps when the world changes', async () => {
    answers = { one: answer(view('one')), two: answer(view('two')) };
    cache.show('one');
    await settle();
    cache.show('two');
    await settle();
    cache.worldChanged();
    await settle();
    shown.length = 0;
    cache.show('one');
    expect(shown).toEqual([null]);
  });
});
