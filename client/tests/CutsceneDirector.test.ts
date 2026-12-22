import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CutsceneScript, CutsceneShowing, ServerStateMessage } from '@idle-party-rpg/shared';
import type { CutsceneEnd } from '../src/cutscene/CutsceneOverlay';
import { cutsceneKey } from '../src/network/CutsceneAcks';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { CUTSCENE_QUIET_MS, CUTSCENE_RETRY_MS, CutsceneDirector, REPLAY_REPLY_MS } from '../src/ui/CutsceneDirector';
import { bringToFront, release } from '../src/ui/ModalStack';
import { cutsceneShowing } from '../src/ui/stageGate';
import { showToast } from '../src/ui/Toast';
import { SCENE } from './cutsceneFixture';

const FIRST: CutsceneShowing = { id: 'quiet', at: 100 };
const SOON = CUTSCENE_QUIET_MS + 500;

function fakeClient() {
  const listeners = {
    state: new Set<(state: ServerStateMessage) => void>(),
    scene: new Set<(message: { cutsceneId: string; scene: CutsceneScript | null }) => void>(),
    watched: new Set<(showing: CutsceneShowing) => void>(),
    connection: new Set<(connected: boolean) => void>(),
    world: new Set<() => void>(),
  };
  const on = <T>(set: Set<T>) => (cb: T) => {
    set.add(cb);
    return () => { set.delete(cb); };
  };
  const acked = new Set<string>();
  const client = {
    lastState: null as ServerStateMessage | null,
    lastRecap: null as unknown,
    subscribe: on(listeners.state),
    onCutscene: on(listeners.scene),
    onCutsceneWatched: on(listeners.watched),
    onConnection: on(listeners.connection),
    onWorldUpdate: on(listeners.world),
    sendRequestCutscene: vi.fn((_id: string) => true),
    ackCutscene: vi.fn((showing: CutsceneShowing) => { acked.add(cutsceneKey(showing)); }),
    leaveCutscene: vi.fn(),
    isCutsceneAcked: (showing: CutsceneShowing) => acked.has(cutsceneKey(showing)),
    push(next?: CutsceneShowing, extra: Record<string, unknown> = {}) {
      client.lastState = { username: 'Wren', social: {}, ...(next ? { cutscenes: { next } } : {}), ...extra } as unknown as ServerStateMessage;
      for (const cb of listeners.state) cb(client.lastState);
    },
    reply(cutsceneId = 'quiet', scene: CutsceneScript | null = SCENE) {
      for (const cb of listeners.scene) cb({ cutsceneId, scene });
    },
    watchedElsewhere(showing: CutsceneShowing) { for (const cb of listeners.watched) cb(showing); },
    reconnect() { for (const cb of listeners.connection) cb(true); },
    worldUpdate() { for (const cb of listeners.world) cb(); },
    listenerCount: () => Object.values(listeners).reduce((sum, set) => sum + set.size, 0),
  };
  return client;
}

describe('CutsceneDirector', () => {
  let client: ReturnType<typeof fakeClient>;
  let director: CutsceneDirector;
  let resultPending = false;
  let loads = 0;
  let failLoads = 0;
  let close: ((end: CutsceneEnd) => void) | null = null;
  const opened: string[] = [];
  const setNotice = vi.fn();

  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  function build(): void {
    director = new CutsceneDirector(client as unknown as GameClient, { getNpc: () => undefined } as unknown as WorldCache, {
      resultPending: () => resultPending,
      loadStage: async () => {
        loads++;
        if (failLoads-- > 0) throw new Error('offline');
        return {
          prepare: async () => {},
          open: (script, _viewer, onClose) => {
            opened.push(script.name);
            const end = (reason: CutsceneEnd): void => {
              close = null;
              onClose(reason);
            };
            close = end;
            return { close: end, setNotice } as never;
          },
        };
      },
    });
  }

  async function arrive(next = FIRST): Promise<void> {
    client.push(next);
    client.reply(next.id);
    await wait(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    document.body.removeAttribute('data-chat-open');
    client = fakeClient();
    resultPending = false;
    loads = 0;
    failLoads = 0;
    close = null;
    opened.length = 0;
    setNotice.mockClear();
    build();
  });
  afterEach(() => {
    director.destroy();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    for (const name of Object.keys(document.body.dataset)) delete document.body.dataset[name];
  });

  it('asks once, waits for a quiet moment, plays, and tells the server once', async () => {
    client.push(FIRST);
    client.push(FIRST);
    expect(client.sendRequestCutscene.mock.calls).toEqual([['quiet']]);
    client.reply();
    await wait(CUTSCENE_QUIET_MS - 300);
    expect(opened).toEqual([]);
    await wait(800);
    expect(opened).toEqual(['The Quiet Harbor']);
    expect(cutsceneShowing()).toBe(true);
    close!('watched');
    expect(cutsceneShowing()).toBe(false);
    expect(client.ackCutscene.mock.calls).toEqual([[FIRST]]);
    client.push(FIRST);
    await wait(CUTSCENE_RETRY_MS * 2);
    expect(client.sendRequestCutscene).toHaveBeenCalledTimes(1);
    expect(opened).toHaveLength(1);
  });

  it('loads nothing for a player without a scene', async () => {
    client.push();
    await wait(CUTSCENE_RETRY_MS);
    expect(client.sendRequestCutscene).not.toHaveBeenCalled();
    expect(loads).toBe(0);
  });

  const field = (value: string): HTMLInputElement => {
    const input = document.body.appendChild(document.createElement('input'));
    input.value = value;
    input.focus();
    return input;
  };
  const press = (type: string) => document.dispatchEvent(new Event(type, { bubbles: true }));
  const blockers: Record<string, () => () => void> = {
    'the away recap': () => { client.lastRecap = {}; return () => { client.lastRecap = null; }; },
    'a dungeon result': () => { resultPending = true; return () => { resultPending = false; }; },
    'the splash': () => {
      const el = document.body.appendChild(document.createElement('div'));
      el.id = 'splash';
      return () => el.remove();
    },
    'an open window': () => {
      const el = document.body.appendChild(document.createElement('div'));
      bringToFront(el, () => {});
      return () => { release(el); el.remove(); };
    },
    'chat over the game': () => {
      Object.assign(document.body.dataset, { chatOpen: '1', chatLayout: 'full' });
      return () => { delete document.body.dataset.chatOpen; };
    },
    'typing in chat': () => { document.body.dataset.chatTyping = '1'; return () => { delete document.body.dataset.chatTyping; }; },
    'a field with text': () => { const input = field('hel'); return () => input.remove(); },
    'a held finger': () => { press('pointerdown'); return () => press('pointerup'); },
    'a hidden tab': () => {
      const spy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      return () => spy.mockRestore();
    },
  };

  it.each(Object.keys(blockers))('waits out %s, then for quiet again', async (name) => {
    const clear = blockers[name]();
    await arrive();
    await wait(20_000);
    expect(opened).toEqual([]);
    clear();
    await wait(CUTSCENE_QUIET_MS - 500);
    expect(opened).toEqual([]);
    await wait(1000);
    expect(opened).toHaveLength(1);
  });

  it('plays beside the chat column with its empty field focused', async () => {
    Object.assign(document.body.dataset, { chatOpen: '1', chatLayout: 'column' });
    field('');
    await arrive();
    await wait(SOON);
    expect(opened).toHaveLength(1);
  });

  it('starts the quiet time again at every key', async () => {
    await arrive();
    for (let i = 0; i < 5; i++) {
      await wait(1000);
      press('keydown');
    }
    expect(opened).toEqual([]);
    await wait(SOON);
    expect(opened).toHaveLength(1);
  });

  it('gives up a scene that went away while waiting', async () => {
    await arrive();
    client.push();
    await wait(SOON);
    expect(opened).toEqual([]);
  });

  it('tries a failed load again, no more than once a minute', async () => {
    failLoads = 1;
    await arrive();
    await wait(SOON);
    client.push(FIRST);
    await wait(SOON);
    expect(loads).toBe(1);
    await wait(CUTSCENE_RETRY_MS);
    client.push(FIRST);
    await wait(SOON);
    expect(opened).toHaveLength(1);
    expect(client.sendRequestCutscene).toHaveBeenCalledTimes(1);
  });

  it('asks again after a lost connection', () => {
    client.push(FIRST);
    client.reconnect();
    expect(client.sendRequestCutscene).toHaveBeenCalledTimes(2);
  });

  it('fetches a changed scene again', async () => {
    await arrive();
    client.worldUpdate();
    expect(client.sendRequestCutscene).toHaveBeenCalledTimes(2);
    client.reply('quiet', { ...SCENE, name: 'Changed' });
    await wait(SOON);
    expect(opened).toEqual(['Changed']);
  });

  it('leaves out a scene that is gone', async () => {
    client.push(FIRST);
    client.reply('quiet', null);
    client.push(FIRST);
    await wait(SOON);
    expect(opened).toEqual([]);
    expect(client.sendRequestCutscene).toHaveBeenCalledTimes(1);
  });

  it('plays a repeating scene again for its next showing', async () => {
    await arrive();
    await wait(SOON);
    close!('skipped');
    await arrive({ ...FIRST, at: 200 });
    await wait(SOON);
    expect(opened).toHaveLength(2);
  });

  it('counts a scene nobody was there for as unwatched, and does not start it again', async () => {
    await arrive();
    await wait(SOON);
    close!('left');
    client.push(FIRST);
    await wait(SOON);
    expect(client.ackCutscene).not.toHaveBeenCalled();
    expect(client.leaveCutscene.mock.calls).toEqual([[FIRST], [FIRST]]);
    expect(cutsceneShowing()).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it('goes on to the next scene after one nobody was there for', async () => {
    await arrive();
    await wait(SOON);
    close!('left');
    await arrive({ id: 'second', at: 101 });
    await wait(SOON);
    expect(opened).toHaveLength(2);
    expect(client.leaveCutscene).toHaveBeenCalledTimes(1);
  });

  const touch = (type: string, ...targets: EventTarget[]) => document.dispatchEvent(Object.assign(new Event(type), { touches: targets.map(target => ({ target })) }));

  it('waits for a scrolling finger, whose pointer was cancelled', async () => {
    await arrive();
    press('pointerdown');
    touch('touchstart', document.body);
    press('pointercancel');
    for (let i = 0; i < 10; i++) {
      touch('touchmove', document.body);
      await wait(1000);
    }
    await wait(10_000);
    expect(opened).toEqual([]);
    touch('touchend');
    await wait(CUTSCENE_QUIET_MS - 500);
    expect(opened).toEqual([]);
    await wait(1000);
    expect(opened).toHaveLength(1);
  });

  it('does not wait forever for a finger whose element left the page', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    await arrive();
    touch('touchstart', el);
    el.remove();
    await wait(SOON);
    expect(opened).toHaveLength(1);
  });

  it('closes only for the same showing finished in another tab', async () => {
    await arrive();
    await wait(SOON);
    client.push();
    client.watchedElsewhere({ ...FIRST, at: 1 });
    expect(close).not.toBeNull();
    client.watchedElsewhere(FIRST);
    expect(close).toBeNull();
    expect(client.ackCutscene).not.toHaveBeenCalled();
  });

  it('holds toasts back until it ends', async () => {
    await arrive();
    await wait(SOON);
    showToast({ kind: 'notif', text: 'Held' });
    expect(document.querySelector('.toast')).toBeNull();
    close!('watched');
    expect(document.querySelector('.toast')!.textContent).toBe('Held');
  });

  it('names a party invite that comes in meanwhile, but not one from before', async () => {
    const invite = (partyId: string) => ({ partyId, partyName: partyId, fromUsername: 'Bob' });
    const social = (...ids: string[]) => ({ social: { pendingInvites: ids.map(invite) } });
    client.push(FIRST, social('old'));
    client.reply();
    await wait(SOON);
    client.push(FIRST, social('old'));
    expect(setNotice).toHaveBeenLastCalledWith(null);
    client.push(FIRST, social('old', 'new'));
    expect(setNotice).toHaveBeenLastCalledWith('Party invite');
    client.push(FIRST, { social: { ...social('old', 'new').social, dungeonFinder: { step: 'offer', groupId: 'g', dungeonId: 'd', expiresAt: 0, seats: [], accepted: 0 } } });
    expect(setNotice).toHaveBeenLastCalledWith('Your dungeon group is waiting for you');
  });

  it('comes off the screen unwatched when it is destroyed', async () => {
    await arrive();
    await wait(SOON);
    director.destroy();
    expect(close).toBeNull();
    expect(cutsceneShowing()).toBe(false);
    expect(client.ackCutscene).not.toHaveBeenCalled();
    expect(client.listenerCount()).toBe(0);
  });

  describe('from the Codex', () => {
    it('plays at once over an open window, and does not count again', async () => {
      const el = document.body.appendChild(document.createElement('div'));
      bringToFront(el, () => {});
      director.watch(FIRST, true);
      client.reply();
      await wait(0);
      expect(opened).toHaveLength(1);
      client.watchedElsewhere(FIRST);
      close!('watched');
      expect(client.ackCutscene).not.toHaveBeenCalled();
      release(el);
    });

    it('counts one that was never watched', async () => {
      director.watch(FIRST, false);
      client.reply();
      await wait(0);
      close!('skipped');
      expect(client.ackCutscene).toHaveBeenCalledWith(FIRST);
    });

    it('counts the showing that is also waiting to play', async () => {
      client.push(FIRST);
      director.watch(FIRST, true);
      client.reply();
      await wait(0);
      close!('watched');
      expect(client.ackCutscene).toHaveBeenCalledWith(FIRST);
      await wait(SOON);
      expect(opened).toHaveLength(1);
    });

    it('says when there is no connection, no answer or no scene', async () => {
      const toasts = () => document.querySelectorAll('.toast').length;
      client.sendRequestCutscene.mockReturnValueOnce(false);
      director.watch(FIRST, true);
      expect(toasts()).toBe(1);
      document.querySelector('.toast')!.remove();
      director.watch(FIRST, true);
      await wait(REPLAY_REPLY_MS);
      expect(document.body.textContent).toContain('couldn\'t be loaded');
      director.watch(FIRST, true);
      client.reply('quiet', null);
      await wait(0);
      expect(document.body.textContent).toContain('no longer available');
      expect(opened).toEqual([]);
    });
  });
});
