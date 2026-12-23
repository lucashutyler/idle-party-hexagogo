import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, EmoteDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { WorldCache } from '../src/network/WorldCache';
import { normalizeChatMessage } from '../src/ui/chatModel';
import { EMOTE_COOLDOWN_MS, EMOTE_REFUSAL_MS, EmotePanel } from '../src/ui/EmotePanel';
import { EMOTE_BUBBLE_MS, onLiveEmote, showEmoteBubble } from '../src/ui/emoteMotion';
import { dismissTop } from '../src/ui/ModalStack';
import { setReducedMotionOverride } from '../src/ui/motion';
import { ROOM_NOTICE_MS, RoomView } from '../src/ui/RoomView';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import { unnamedControls } from './accessibleNames';

const emotes = (count: number): EmoteDefinition[] =>
  Array.from({ length: count }, (_, i) => ({ id: `e${i}`, name: `Emote ${i}`, icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves.' }));

function setup(list: EmoteDefinition[]) {
  const errors: ((message: string, code?: string) => void)[] = [];
  const sendUseEmote = vi.fn(() => true);
  const notify = vi.fn();
  const make = () => new EmotePanel({
    gameClient: { sendUseEmote, onServerError: (l: never) => { errors.push(l); return () => {}; } } as unknown as GameClient,
    emotes: () => list, notify, buttonClass: 'x',
  });
  const panel = make();
  document.body.append(panel.button, panel.el);
  return { panel, make, notify, sendUseEmote, items: () => [...panel.el.querySelectorAll<HTMLElement>('[role="menuitem"]')], fail: (code: string) => errors.forEach(l => l('No.', code)) };
}

const key = (name: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => {
  while (dismissTop());
  setReducedMotionOverride(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('EmotePanel', () => {
  it('is a menu that arrow keys walk, four to a row', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const t = setup(emotes(10));
    t.panel.open();
    const at = () => t.items().indexOf(document.activeElement as HTMLElement);
    const walk = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'Home'].map(name => { key(name); return at(); });
    expect(walk).toEqual([4, 8, 9, 0, 9, 5, 0]);
    expect(t.items().filter(el => el.tabIndex === 0)).toHaveLength(1);
    expect(t.panel.el.hasAttribute('data-ring')).toBe(false);
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('is a ring of eight on a big screen, with the rest behind More', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const t = setup(emotes(10));
    t.panel.open();
    expect(t.panel.el.hasAttribute('data-ring')).toBe(true);
    expect(t.items()).toHaveLength(9);
    t.items()[8].click();
    expect(t.items()).toHaveLength(10);
    expect(t.panel.el.hasAttribute('data-ring')).toBe(false);
    expect(document.activeElement).toBe(t.items()[0]);
    const few = setup(emotes(3));
    few.panel.open();
    expect(few.panel.el.hasAttribute('data-ring')).toBe(false);
  });

  it('closes when the last emote goes, and tells only the panel that asked of a refusal', () => {
    const list = emotes(2);
    const t = setup(list);
    const other = t.make();
    t.panel.open();
    t.items()[1].click();
    t.fail('emote_refused');
    t.fail('chat_refused');
    expect(t.notify.mock.calls).toEqual([['No.']]);
    expect(other.isOpen).toBe(false);
    vi.advanceTimersByTime(EMOTE_COOLDOWN_MS);
    expect(t.panel.isOpen).toBe(false);
    t.panel.open();
    expect(t.items()[0].hasAttribute('aria-disabled')).toBe(false);
    list.length = 0;
    t.panel.refresh();
    expect([t.panel.isOpen, t.panel.button.hidden]).toEqual([false, true]);
  });
});

it('takes "too fast" for its own only right after an emote', () => {
  const t = setup(emotes(2));
  t.panel.open();
  t.items()[0].click();
  t.fail('rate_limited');
  expect(t.notify).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(EMOTE_REFUSAL_MS);
  t.fail('rate_limited');
  expect(t.notify).toHaveBeenCalledTimes(1);
  t.fail('emote_refused');
  expect(t.notify, 'that one is always about an emote').toHaveBeenCalledTimes(2);
});

describe('emotes as they happen', () => {
  it('keeps one bubble a player and at most so many, the newest', () => {
    setReducedMotionOverride(true);
    const host = document.body;
    const [wave] = emotes(1);
    for (const name of ['a', 'b', 'c', 'a', 'd', '<e>']) showEmoteBubble(host, name, wave, { named: true, most: 4 });
    expect([...host.querySelectorAll('.emote-bubble-name')].map(el => el.textContent)).toEqual(['c', 'a', 'd', '<e>']);
    vi.advanceTimersByTime(EMOTE_BUBBLE_MS);
    expect(host.querySelector('.emote-bubble')).toBeNull();
  });

  it('follows chat lines that carry a known emote', () => {
    let say: (message: ChatMessage) => void = () => {};
    const play = vi.fn();
    const [wave] = emotes(1);
    onLiveEmote({ onChat: (l) => { say = l; return () => {}; } }, { getEmote: id => (id === wave.id ? wave : undefined) }, play);
    const line = { id: 'm', channelType: 'tile', channelId: 'r', senderUsername: 'mira', text: 'waves.', timestamp: 1, kind: 'action' } as ChatMessage;
    say(line);
    say({ ...line, emoteId: 'gone' });
    say({ ...line, emoteId: wave.id });
    expect(play.mock.calls).toEqual([['mira', wave]]);
    expect(normalizeChatMessage({ ...line, emoteId: wave.id })?.emoteId).toBe(wave.id);
    expect(normalizeChatMessage({ ...line, emoteId: wave.id, removed: 'staff' })?.emoteId).toBeUndefined();
  });

  it('stands by the player on the card of the party\'s room, where the button is', () => {
    const t = setup(emotes(2));
    const view = new RoomView(document.body, () => {});
    view.emotePanel = t.panel;
    const info = { mapId: 'm', tileId: 'r', col: 1, row: 1, tileType: 'Plains', zoneName: 'Z', roomName: 'R', zoneId: 'z', isTraversable: true, isUnlocked: true, isSameZone: true, isCurrentTile: true, playersHere: [{ username: 'mira', partyId: 'p' }], partyMemberUsernames: [] } as TileClickInfo;
    view.show(info);
    expect(document.querySelector('.room-view')!.contains(t.panel.button)).toBe(true);
    view.showEmote('mira', emotes(1)[0]);
    view.showEmote('nobody', emotes(1)[0]);
    expect(document.querySelectorAll('.room-party-member[data-username="mira"] > .emote-bubble')).toHaveLength(1);
    view.showEmote('me', emotes(1)[0], true);
    expect(t.panel.button.querySelector('.emote-bubble')).not.toBeNull();
    t.panel.open();
    dismissTop();
    expect([t.panel.isOpen, view.isOpen]).toEqual([false, true]);
    t.panel.open();
    document.querySelector('.room-view')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    dismissTop();
    expect([t.panel.isOpen, view.isOpen]).toEqual([false, true]);
    t.panel.open();
    view.hide();
    expect(t.panel.isOpen).toBe(false);
    view.show(info);
    const notice = () => document.querySelector('.room-view [role="status"]')?.textContent;
    expect([notice(), view.showNotice('Wait <b>.'), notice()]).toEqual(['', true, 'Wait <b>.']);
    vi.advanceTimersByTime(ROOM_NOTICE_MS - 1);
    expect(view.showNotice('Again.')).toBe(true);
    vi.advanceTimersByTime(ROOM_NOTICE_MS - 1);
    expect(notice()).toBe('Again.');
    vi.advanceTimersByTime(1);
    expect(notice()).toBe('');
    view.hide();
    expect(view.showNotice('Late.'), 'the map says it once the card is gone').toBe(false);
    view.show({ ...info, isCurrentTile: false });
    expect(view.showNotice('Elsewhere.')).toBe(false);
    expect(document.querySelector('.room-view')!.contains(t.panel.button)).toBe(false);
    view.showEmote('mira', emotes(1)[0]);
    expect(document.querySelector('.room-view .emote-bubble')).toBeNull();
  });
});

describe('the list of emotes', () => {
  const load = async (answer: () => Response) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      (url === '/api/emotes' ? answer() : new Response(JSON.stringify(url === '/api/world' ? { startTile: { col: 0, row: 0 }, tiles: [] } : {})))));
  };

  it('is kept when it can\'t be read again, and never stops the world from loading', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cache = new WorldCache();
    const [later, first] = emotes(2);
    const pose: EmoteDefinition = { ...first, id: 'flex', uses: ['victory'] };
    await load(() => { throw new TypeError('offline'); });
    await cache.loadWorld();
    expect(cache.getEmotes('emote')).toEqual([]);
    await load(() => new Response(JSON.stringify({ emotes: { a: { ...later, order: 2 }, b: { ...first, order: 1 }, c: pose } })));
    await cache.loadWorld();
    expect(cache.getEmotes('emote').map(e => e.id)).toEqual([first.id, later.id]);
    expect(cache.getEmotes('victory')).toEqual([pose]);
    await load(() => new Response('', { status: 500 }));
    await cache.loadWorld();
    expect(cache.getEmote('flex')).toEqual(pose);
  });
});
