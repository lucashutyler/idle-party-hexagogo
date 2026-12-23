import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatLineReactions, ChatMessage, ChatReactionChange, EmoteDefinition, MessageRequest, RemovedChatLine, ServerErrorCode, ServerStateMessage } from '@idle-party-rpg/shared';
import { ChatPopout } from '../src/ui/ChatPopout';
import { ChatStrip } from '../src/ui/ChatStrip';
import type { ChatPreview } from '../src/ui/chatModel';
import { setReducedMotionOverride } from '../src/ui/motion';
import { chatFocusTracker } from '../src/network/ChatFocusTracker';
import { bringToFront, dismissTop, release } from '../src/ui/ModalStack';
import { CHAT_ROW_CAP } from '../src/ui/chatModel';
import { OFFLINE_NOTICE, type GameClient } from '../src/network/GameClient';

type ChatListener = (msg: ChatMessage) => void;
type SyncListener = (messages: ChatMessage[], full: boolean) => void;
type StateListener = (state: ServerStateMessage) => void;
type ConnectionListener = (connected: boolean) => void;
type ErrorListener = (message: string, code?: ServerErrorCode, detail?: { sendLimited?: boolean }) => void;

interface MediaOverrides {
  column?: boolean;
  coarse?: boolean;
  fine?: boolean;
}

function message(id: string, sender: string, text = `hello from ${sender}`, over: Partial<ChatMessage> = {}): ChatMessage {
  return { id, channelType: 'zone', channelId: 'z1', senderUsername: sender, text, timestamp: Date.now(), ...over };
}

function stateWith(over: Record<string, unknown> = {}): ServerStateMessage {
  return {
    username: 'me',
    currentMapId: 'map1',
    zone: 'raw_zone',
    party: { col: 1, row: 2 },
    social: {
      party: { id: 'p1', members: [{ username: 'me' }] },
      guild: null,
      allPlayers: [{ username: 'Mira', className: 'Knight' }],
      blockedUsers: {},
      chatPreferences: { sendChannel: 'global', dmTarget: '' },
    },
    ...over,
  } as unknown as ServerStateMessage;
}

function mockMedia({ column = false, coarse = false, fine = true }: MediaOverrides): void {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query.includes('min-width: 860px') ? column : query.includes('coarse') ? coarse : query.includes('fine') ? fine : false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList);
}

describe('ChatPopout over a navigation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    delete document.body.dataset.chatOpen;
    delete document.body.dataset.chatLayout;
    localStorage.clear();
  });

  it('closes a chat that covers the screen and leaves the sheet and column alone', () => {
    mockMedia({ column: false });
    localStorage.setItem('chatPopoutMobileLayout', 'full');
    const full = setup();
    full.chat.open();
    full.chat.closeIfCovering();
    expect(full.chat.isVisible()).toBe(false);

    localStorage.setItem('chatPopoutMobileLayout', 'sheet');
    const sheet = setup();
    sheet.chat.open();
    sheet.chat.closeIfCovering();
    expect(sheet.chat.isVisible()).toBe(true);

    mockMedia({ column: true });
    localStorage.setItem('chatPopoutMobileLayout', 'full');
    const column = setup();
    column.chat.open();
    column.chat.closeIfCovering();
    expect(column.chat.isVisible()).toBe(true);
    expect(column.chat.isLandscapeColumn()).toBe(false);
  });

  it('treats the column as a phone panel only in short landscape', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('max-height: 500px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList);
    const t = setup();
    expect(t.chat.isLandscapeColumn()).toBe(false);
    t.chat.open();
    expect(t.chat.isLandscapeColumn()).toBe(true);
  });

  it('treats the column as a phone panel on a phone wide enough for the rail', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('max-height: 500px') || query.includes('min-width: 860px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList);
    const t = setup();
    t.chat.open();
    expect(t.chat.isLandscapeColumn()).toBe(true);
  });
});

const ROOM_EMOTES: EmoteDefinition[] = [
  { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves.' },
  { id: 'cheer', name: 'Cheer <b>', icon: '🎉', motion: 'cheer', uses: ['emote'], line: 'cheers.' },
];

function setup(initialState: ServerStateMessage | null = stateWith(), emotes: EmoteDefinition[] = []) {
  document.body.innerHTML = '<div id="screen-container"></div><div id="chat-popout-root"></div>';
  const chatListeners = new Set<ChatListener>();
  const syncListeners = new Set<SyncListener>();
  const stateListeners = new Set<StateListener>();
  const connectionListeners = new Set<ConnectionListener>();
  const errorListeners = new Set<ErrorListener>();
  const seenListeners = new Set<(seenAt: number) => void>();
  const removedListeners = new Set<(lines: RemovedChatLine[]) => void>();
  const reactionListeners = new Set<(change: ChatReactionChange) => void>();
  const syncReactionListeners = new Set<(lines: ChatLineReactions[]) => void>();
  const requestListeners = new Set<(requests: MessageRequest[], full: boolean) => void>();

  const gameClient = {
    lastState: initialState,
    onChat: (l: ChatListener) => { chatListeners.add(l); return () => chatListeners.delete(l); },
    onSyncChat: (l: SyncListener) => { syncListeners.add(l); return () => syncListeners.delete(l); },
    onChatRemoved: (l: (lines: RemovedChatLine[]) => void) => { removedListeners.add(l); return () => removedListeners.delete(l); },
    sendDeleteGuildMessage: vi.fn(() => true),
    onChatReaction: (l: (change: ChatReactionChange) => void) => { reactionListeners.add(l); return () => reactionListeners.delete(l); },
    onSyncReactions: (l: (lines: ChatLineReactions[]) => void) => { syncReactionListeners.add(l); return () => syncReactionListeners.delete(l); },
    onMessageRequests: (l: (requests: MessageRequest[], full: boolean) => void) => { requestListeners.add(l); return () => requestListeners.delete(l); },
    sendReactChat: vi.fn(() => true),
    sendUseEmote: vi.fn(() => true),
    sendAnswerMessageRequest: vi.fn(() => true),
    sendBlockUser: vi.fn(() => true),
    sendReportPlayer: vi.fn(),
    onChatSeen: (l: (seenAt: number) => void) => { seenListeners.add(l); return () => seenListeners.delete(l); },
    subscribe: (l: StateListener, opts?: { replay?: boolean }) => {
      stateListeners.add(l);
      if (opts?.replay && gameClient.lastState) l(gameClient.lastState);
      return () => stateListeners.delete(l);
    },
    onResume: () => () => {},
    onConnection: (l: ConnectionListener) => { connectionListeners.add(l); return () => connectionListeners.delete(l); },
    onServerError: (l: ErrorListener) => { errorListeners.add(l); return () => errorListeners.delete(l); },
    sendSyncChat: vi.fn(),
    sendChat: vi.fn(() => true),
    sendSetChatPreferences: vi.fn(),
    sendSetChatSeen: vi.fn((_seenAt: number) => true),
  };

  const chat = new ChatPopout(gameClient as unknown as GameClient, { getEmotes: () => emotes });
  const onUserClick = vi.fn();
  chat.setOnUserClick(onUserClick);

  const takeDown = (lines: RemovedChatLine[]) => { for (const l of removedListeners) l(lines); };
  const reacted = (change: ChatReactionChange) => { for (const l of reactionListeners) l(change); };
  const syncReactions = (lines: ChatLineReactions[]) => { for (const l of syncReactionListeners) l(lines); };
  const requests = (list: MessageRequest[], full = true) => { for (const l of requestListeners) l(list, full); };
  const receive = (msg: ChatMessage) => { for (const l of chatListeners) l(msg); };
  const sync = (messages: ChatMessage[]) => { for (const l of syncListeners) l(messages, true); };
  const pushState = (state: ServerStateMessage) => {
    gameClient.lastState = state;
    for (const l of stateListeners) l(state);
  };
  const connect = () => { for (const l of connectionListeners) l(true); };
  const seenElsewhere = (seenAt: number) => { for (const l of seenListeners) l(seenAt); };
  const serverError = (text: string, code?: ServerErrorCode, detail?: { sendLimited?: boolean }) => {
    for (const l of errorListeners) l(text, code, detail);
  };
  const senderBtn = (user: string) => document.querySelector(`.chat-msg-sender-btn[data-user="${user}"]`) as HTMLButtonElement | null;
  const texts = () => [...document.querySelectorAll('.chat-msg-text')].map(el => el.textContent);
  const tab = (id: string) => document.querySelector(`.chat-tab[data-tab="${id}"]`) as HTMLButtonElement;
  const input = () => document.querySelector('.chat-popout-input') as HTMLInputElement;
  const select = () => document.querySelector('.chat-popout-channel') as HTMLSelectElement;
  const dmTarget = () => document.querySelector('.chat-popout-dm-target') as HTMLInputElement;
  const clickSend = () => (document.querySelector('.chat-popout-send') as HTMLElement).click();
  const status = () => document.querySelector('.chat-status') as HTMLElement;
  const pill = () => document.querySelector('.chat-new-pill') as HTMLElement;
  const timeline = () => document.querySelector('.chat-popout-timeline') as HTMLElement;

  return {
    chat, gameClient, takeDown, reacted, syncReactions, requests, receive, sync, pushState, connect, seenElsewhere, serverError, senderBtn, texts,
    onUserClick, tab, input, select, dmTarget, clickSend, status, pill, timeline,
  };
}

function press(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
}

function setLayoutBox(el: HTMLElement, box: { scrollHeight: number; clientHeight: number; scrollTop: number }): void {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: box.scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: box.clientHeight });
  el.scrollTop = box.scrollTop;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  mockMedia({});
});

afterEach(() => {
  document.dispatchEvent(new PointerEvent('pointercancel'));
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.body.dataset.chatOpen;
  delete document.body.dataset.chatLayout;
  delete document.body.dataset.chatTyping;
  while (dismissTop()) { /* drain the module-level stack between tests */ }
});

describe('ChatPopout timeline', () => {
  it('holds an incoming-message rebuild while a sender name is pressed', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    const bob = t.senderBtn('bob')!;

    press(bob);
    t.receive(message('m2', 'carol'));
    expect(t.senderBtn('bob')).toBe(bob);
    expect(t.senderBtn('carol')).toBeNull();

    bob.click();
    expect(t.onUserClick).toHaveBeenCalledWith('bob', bob);

    vi.advanceTimersByTime(0);
    expect(t.senderBtn('carol')).not.toBeNull();
  });

  it('holds a sync rebuild the same way', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    const bob = t.senderBtn('bob')!;

    press(bob);
    t.sync([message('m2', 'carol')]);
    expect(t.senderBtn('bob')).toBe(bob);

    document.dispatchEvent(new PointerEvent('pointercancel'));
    expect(t.texts()).toEqual(['hello from bob', 'hello from carol']);
  });

  it('does not lose an out-of-order rebuild to a later append during a press', () => {
    const t = setup();
    t.chat.open();
    const now = Date.now();
    t.receive(message('m2', 'bob', 'second', { timestamp: now }));
    const bob = t.senderBtn('bob')!;

    press(bob);
    t.sync([message('m1', 'carol', 'first', { timestamp: now - 1000 })]);
    t.receive(message('m3', 'dan', 'third', { timestamp: now + 1000 }));
    document.dispatchEvent(new PointerEvent('pointercancel'));

    expect(t.texts()).toEqual(['first', 'second', 'third']);
  });

  it('keeps timeline nodes when a duplicate message arrives', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    const bob = t.senderBtn('bob');

    t.receive(message('m1', 'bob'));
    expect(t.senderBtn('bob')).toBe(bob);
  });

  it('appends without rebuilding earlier rows', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    const bob = t.senderBtn('bob');

    t.receive(message('m2', 'carol'));
    expect(t.senderBtn('bob')).toBe(bob);
    expect(t.senderBtn('carol')).not.toBeNull();
  });

  it('shows messages that arrived while closed when reopened', () => {
    const t = setup();
    t.chat.open();
    t.chat.close();
    t.receive(message('m1', 'bob'));
    expect(t.senderBtn('bob')).toBeNull();

    t.chat.open();
    expect(t.senderBtn('bob')).not.toBeNull();
  });

  it('caps rows in the DOM', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m0', 'bob'));
    for (let i = 1; i <= 205; i++) t.receive(message(`m${i}`, 'bob', `line ${i}`));
    expect(document.querySelectorAll('.chat-msg')).toHaveLength(200);
    expect(t.texts().at(-1)).toBe('line 205');
  });

  it('hides blocked senders, and brings them back when unblocked', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'grief'));
    t.receive(message('m2', 'bob'));

    const blocked = stateWith();
    blocked.social!.blockedUsers = { grief: 'all' };
    t.pushState(blocked);
    expect(t.senderBtn('grief')).toBeNull();
    expect(t.senderBtn('bob')).not.toBeNull();

    t.pushState(stateWith());
    expect(t.senderBtn('grief')).not.toBeNull();
  });

  it('treats a message with a non-string channelId as ordinary text', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob', 'still here', { channelType: 'global', channelId: 42 as unknown as string }));
    expect(t.texts()).toEqual(['still here']);
  });

  it('shows who a sent DM went to in the All view', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'me', 'hi', { channelType: 'dm', channelId: 'Mira' }));
    expect(document.querySelector('.chat-msg-dm-to')).not.toBeNull();
    expect(t.senderBtn('Mira')).not.toBeNull();
  });

  it('leaves server rows without a popup or channel switch', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'Server', 'welcome', { channelType: 'server', channelId: 'server' }));
    expect(document.querySelector('.chat-msg-server button')).toBeNull();
  });

  it('applies a filter immediately and persists it', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    (document.querySelector('.chat-filter[data-ch="zone"]') as HTMLElement).click();
    expect(t.texts()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('chatPopoutFilters')!).zone).toBe(false);
    expect(document.querySelector('.chat-empty')).not.toBeNull();
  });
});

describe('ChatPopout scrollback', () => {
  it('holds position while scrolled up and counts what is waiting', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));

    t.receive(message('m2', 'carol'));
    t.receive(message('m3', 'dan'));
    expect(t.senderBtn('carol')).toBeNull();
    expect(t.timeline().scrollTop).toBe(100);
    expect(t.pill().hidden).toBe(false);
    expect(t.pill().textContent).toBe('↓ 2 new');

    t.pill().click();
    expect(t.pill().hidden).toBe(true);
    expect(t.senderBtn('dan')).not.toBeNull();
  });

  it('catches up when scrolled back to the bottom by hand', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));
    t.receive(message('m2', 'carol'));

    t.timeline().scrollTop = 800;
    t.timeline().dispatchEvent(new Event('scroll'));
    expect(t.senderBtn('carol')).not.toBeNull();
    expect(t.pill().hidden).toBe(true);
  });

  it.each(['Enter', 'Send'])('returns to live chat on %s before the server replies', action => {
    mockMedia({ column: action === 'Enter', coarse: action === 'Send', fine: action === 'Enter' });
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    vi.advanceTimersByTime(32);
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));
    t.receive(message('m2', 'carol'));
    t.input().value = 'mine';
    if (action === 'Enter') t.input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    else t.clickSend();
    vi.advanceTimersByTime(32);
    expect(t.timeline().scrollTop).toBeGreaterThanOrEqual(800);
    expect(t.senderBtn('carol')).not.toBeNull();
    expect(t.pill().hidden).toBe(true);
    t.receive(message('m3', 'me', 'mine', { channelType: 'global', channelId: '' }));
    Object.defineProperty(t.timeline(), 'scrollHeight', { configurable: true, value: 1500 });
    vi.advanceTimersByTime(32);
    expect(t.timeline().scrollTop).toBeGreaterThanOrEqual(1300);
  });

  it('keeps the reading position when sending fails', () => {
    const t = setup();
    t.chat.open();
    vi.advanceTimersByTime(32);
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));
    t.gameClient.sendChat.mockReturnValue(false);
    t.input().value = 'mine';
    t.clickSend();
    vi.advanceTimersByTime(32);
    expect(t.timeline().scrollTop).toBe(100);
  });

  it.each([
    ['returns to live chat for my own message', 'me', 800],
    ['holds position for another player\'s message', 'carol', 100],
  ])('%s when it arrives out of order', (_name, sender, minTop) => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob', 'hi', { timestamp: Date.now() }));
    vi.advanceTimersByTime(32);
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));
    t.receive(message('m2', sender, 'late', { timestamp: Date.now() - 1000 }));
    vi.advanceTimersByTime(32);
    if (sender === 'me') expect(t.timeline().scrollTop).toBeGreaterThanOrEqual(minTop);
    else expect(t.timeline().scrollTop).toBe(minTop);
  });

  it('jumps to the bottom for my own message', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));

    t.receive(message('m2', 'me', 'mine'));
    expect(t.senderBtn('me')).not.toBeNull();
    expect(t.pill().hidden).toBe(true);
  });
});

describe('ChatPopout unread and preview', () => {
  function withPreview() {
    const t = setup();
    const previews: ChatPreview[] = [];
    const counts: number[] = [];
    t.chat.setOnPreviewChange(p => previews.push(p));
    t.chat.setOnUnreadChange(c => counts.push(c));
    return { ...t, previews, counts };
  }

  it('seeds last-seen on first run, so old backlog does not count', () => {
    const t = withPreview();
    t.sync([message('old', 'bob', 'old', { timestamp: Date.now() + 60_000 })]);
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(0);
    expect(t.previews.at(-1)?.message?.text).toBe('old');
  });

  it('counts messages after last-seen, including synced ones', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    t.sync([message('m1', 'bob', 'a', { timestamp: 500 }), message('m2', 'bob', 'b', { timestamp: 2000 })]);
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);
  });

  it('clears on open and remembers across a reload', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    t.receive(message('m1', 'bob', 'a', { timestamp: 2000 }));
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);

    t.chat.open();
    expect(t.counts.at(-1)).toBe(0);
    expect(localStorage.getItem('chatLastSeenAt')).toBe('2000');
  });

  it('repaints the preview at most once a second', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    vi.advanceTimersByTime(1000);
    t.previews.length = 0;
    for (let i = 0; i < 5; i++) t.receive(message(`m${i}`, 'bob', `t${i}`, { timestamp: 2000 + i }));
    expect(t.previews.length).toBeLessThanOrEqual(1);
    vi.advanceTimersByTime(1000);
    expect(t.previews.length).toBeLessThanOrEqual(2);
    expect(t.previews.at(-1)?.count).toBe(5);
  });

  it('shows my own message after a server line', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    t.receive(message('s1', 'Server', 'a new player joined', { channelType: 'server', channelId: 'server', timestamp: 2000 }));
    vi.advanceTimersByTime(1000);
    t.receive(message('m1', 'me', 'welcome!', { channelType: 'global', channelId: '', timestamp: 3000 }));
    vi.advanceTimersByTime(1000);
    expect(t.previews.at(-1)).toMatchObject({ count: 0, own: true, unread: false });
    expect(t.previews.at(-1)?.message?.text).toBe('welcome!');
  });

  it('keeps an unread line from another player over later server lines', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    t.receive(message('m1', 'bob', 'anyone around?', { timestamp: 2000 }));
    t.receive(message('s1', 'Server', 'a new player joined', { channelType: 'server', channelId: 'server', timestamp: 3000 }));
    vi.advanceTimersByTime(1000);
    expect(t.previews.at(-1)).toMatchObject({ count: 1, unread: true });
    expect(t.previews.at(-1)?.message?.text).toBe('anyone around?');
  });

  it('reports nothing unread while chat is open', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview();
    t.receive(message('m1', 'bob', 'hi me', { timestamp: 2000 }));
    vi.advanceTimersByTime(1000);
    expect(t.previews.at(-1)).toMatchObject({ unread: true, mention: true });

    t.chat.open();
    expect(t.previews.at(-1)).toMatchObject({ count: 0, unread: false, mention: false });
  });

  it('asks for the backlog at boot and again on reconnect', () => {
    const t = setup();
    expect(t.gameClient.sendSyncChat).toHaveBeenCalledTimes(1);
    t.receive(message('m1', 'bob'));
    t.connect();
    expect(t.gameClient.sendSyncChat).toHaveBeenLastCalledWith('m1');
  });
});

describe('ChatPopout read point across devices', () => {
  function withPreview(initialState: ServerStateMessage = stateWith()) {
    const t = setup(initialState);
    const previews: ChatPreview[] = [];
    const counts: number[] = [];
    t.chat.setOnPreviewChange(p => previews.push(p));
    t.chat.setOnUnreadChange(c => counts.push(c));
    return { ...t, previews, counts, sent: t.gameClient.sendSetChatSeen };
  }

  it('takes the read point another device left', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview(stateWith({ chatSeenAt: 3000 }));
    t.sync([message('m1', 'bob', 'read elsewhere', { timestamp: 2000 }), message('m2', 'bob', 'new', { timestamp: 4000 })]);
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);
    expect(localStorage.getItem('chatLastSeenAt')).toBe('3000');
    expect(t.sent).not.toHaveBeenCalled();
  });

  it('counts what the account has not read on a device used for the first time', () => {
    const t = withPreview(stateWith({ chatSeenAt: 2000 }));
    t.sync([message('m1', 'bob', 'read', { timestamp: 1000 }), message('m2', 'bob', 'unread', { timestamp: 3000 })]);
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);
  });

  it('clears the count when another device reads', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview(stateWith({ chatSeenAt: 1000 }));
    t.receive(message('m1', 'bob', 'hi', { timestamp: 2000, channelType: 'dm', channelId: 'me' }));
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);

    t.seenElsewhere(2000);
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(0);
    expect(t.previews.at(-1)).toMatchObject({ unread: false });
  });

  it('waits after a reconnect for the read point before counting the backlog', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview(stateWith({ chatSeenAt: 1000 }));
    vi.advanceTimersByTime(1000);
    t.connect();
    t.sync([
      message('m1', 'bob', 'read on the phone', { timestamp: 2000, channelType: 'dm', channelId: 'me' }),
      message('m2', 'bob', 'new', { timestamp: 3000 }),
    ]);
    vi.advanceTimersByTime(1000);
    expect(t.previews.some(p => p.unread && p.message?.text === 'read on the phone')).toBe(false);
    expect(t.counts.at(-1)).toBe(0);

    t.pushState(stateWith({ chatSeenAt: 2000 }));
    vi.advanceTimersByTime(1000);
    expect(t.counts.at(-1)).toBe(1);
    expect(t.previews.at(-1)?.message?.text).toBe('new');
  });

  it('tells the server how far it has read, at most every two seconds and at once on close', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview(stateWith({ chatSeenAt: 1000 }));
    t.chat.open();
    t.receive(message('m1', 'bob', 'a', { timestamp: 2000 }));
    expect(t.sent).toHaveBeenLastCalledWith(2000);

    t.receive(message('m2', 'bob', 'b', { timestamp: 3000 }));
    expect(t.sent).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(t.sent).toHaveBeenLastCalledWith(3000);

    t.receive(message('m3', 'bob', 'c', { timestamp: 4000 }));
    t.chat.close();
    expect(t.sent).toHaveBeenCalledTimes(3);
    expect(t.sent).toHaveBeenLastCalledWith(4000);
  });

  it('sends only what the server does not already hold', () => {
    localStorage.setItem('chatLastSeenAt', '3000');
    const t = withPreview(stateWith({ chatSeenAt: 3000 }));
    expect(t.sent).not.toHaveBeenCalled();

    t.pushState(stateWith({ chatSeenAt: 2000 }));
    expect(t.sent).toHaveBeenLastCalledWith(3000);
  });

  it('sends nothing on a first run until the backlog seeds the read point', () => {
    const t = withPreview(stateWith({ chatSeenAt: 0 }));
    expect(t.sent).not.toHaveBeenCalled();
    t.sync([message('m1', 'bob', 'old', { timestamp: 5000 })]);
    expect(t.sent).toHaveBeenLastCalledWith(5000);
  });

  it('tries again after a send the socket dropped', () => {
    localStorage.setItem('chatLastSeenAt', '1000');
    const t = withPreview(stateWith({ chatSeenAt: 1000 }));
    t.sent.mockReturnValueOnce(false);
    t.chat.open();
    t.receive(message('m1', 'bob', 'a', { timestamp: 2000 }));
    expect(t.sent).toHaveBeenCalledTimes(1);

    t.connect();
    t.pushState(stateWith({ chatSeenAt: 1000 }));
    expect(t.sent).toHaveBeenCalledTimes(2);
    expect(t.sent).toHaveBeenLastCalledWith(2000);
  });
});

describe('ChatStrip', () => {
  function strip() {
    document.body.innerHTML = `
      <div id="chat-strip-slot">
        <button class="chat-strip-open">
          <span class="chat-strip-open-icon"></span>
          <span class="chat-strip-open-label">Chat</span>
        </button>
      </div>`;
    const onOpen = vi.fn();
    const slot = document.getElementById('chat-strip-slot')!;
    return { strip: new ChatStrip(slot, onOpen), slot, onOpen };
  }

  function line(msg: ChatMessage | null, over: Partial<ChatPreview> = {}): ChatPreview {
    return { count: 0, message: msg, unread: false, own: false, mention: false, latestAt: msg?.timestamp ?? 0, ...over };
  }

  function unreadFrom(id: string, sender: string, timestamp: number): ChatPreview {
    return line(message(id, sender, `from ${sender}`, { timestamp }), { count: 1, unread: true });
  }

  const arriving = (slot: HTMLElement) => slot.querySelector('.chat-strip-arrive') !== null;

  afterEach(() => setReducedMotionOverride(null));

  it('paints the sender and escaped text', () => {
    const { strip: s, slot } = strip();
    s.render(line(message('m1', 'bob', '<b>hi</b>'), { count: 1, unread: true }));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('bob');
    expect(slot.querySelector('.chat-strip-text')?.textContent).toBe('<b>hi</b>');
    expect(slot.querySelector('b')).toBeNull();
    expect(slot.classList.contains('has-preview')).toBe(true);
  });

  it('dims a server line', () => {
    const { strip: s, slot } = strip();
    s.render(line(message('m1', 'Server', 'welcome', { channelType: 'server' })));
    expect(slot.querySelector('.chat-strip-dim')).not.toBeNull();
  });

  it('labels your own line "You" and does not dim it', () => {
    const { strip: s, slot } = strip();
    s.render(line(message('m1', 'me', 'hello all', { channelType: 'global' }), { own: true }));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('You');
    expect(slot.querySelector('.chat-strip-text')?.textContent).toBe('hello all');
    expect(slot.querySelector('.chat-strip-dim')).toBeNull();
    expect(slot.classList.contains('has-unread')).toBe(false);
  });

  it('marks the strip while its line is unread, in the line\'s channel colour, and gold for a mention', () => {
    const { strip: s, slot } = strip();
    s.render(unreadFrom('m1', 'bob', 1000));
    expect(slot.classList.contains('has-unread')).toBe(true);
    expect(slot.classList.contains('has-mention')).toBe(false);
    expect(slot.dataset.ch).toBe('zone');

    s.render(line(message('m2', 'bob', 'hi me', { timestamp: 2000 }), { count: 1, unread: true, mention: true }));
    expect(slot.classList.contains('has-mention')).toBe(true);

    s.render(line(message('m2', 'bob', 'hi me', { timestamp: 2000 })));
    expect(slot.classList.contains('has-unread')).toBe(false);
    expect(slot.classList.contains('has-mention')).toBe(false);

    s.render(line(null));
    expect(slot.dataset.ch).toBeUndefined();
  });

  it('plays the arrival cue once for each new unread line, never for the first line painted', () => {
    const { strip: s, slot } = strip();
    s.render(line(null));
    s.render(unreadFrom('m1', 'bob', 1000));
    expect(arriving(slot)).toBe(false);

    s.render(unreadFrom('m2', 'carol', 2000));
    expect(arriving(slot)).toBe(true);
    s.render(unreadFrom('m2', 'carol', 2000));
    expect(arriving(slot)).toBe(false);

    s.render(unreadFrom('m1', 'bob', 1000));
    expect(arriving(slot)).toBe(false);
    s.render(unreadFrom('m3', 'dan', 3000));
    expect(arriving(slot)).toBe(true);
  });

  it('plays no arrival cue for your own line or a server line', () => {
    const { strip: s, slot } = strip();
    s.render(line(message('m1', 'Server', 'welcome', { channelType: 'server', timestamp: 1000 })));
    s.render(line(message('m2', 'me', 'hi', { timestamp: 2000 }), { own: true }));
    expect(arriving(slot)).toBe(false);
    s.render(line(message('m3', 'Server', 'a new player joined', { channelType: 'server', timestamp: 3000 })));
    expect(arriving(slot)).toBe(false);

    s.render(unreadFrom('m4', 'bob', 4000));
    expect(arriving(slot)).toBe(true);
  });

  it('plays no arrival cue for an older line a block or unblock brings back', () => {
    const { strip: s, slot } = strip();
    const dm = message('d1', 'Grief', 'psst', { channelType: 'dm', timestamp: 10 });
    s.render(line(dm, { count: 2, unread: true, latestAt: 50 }));
    s.render(line(message('m1', 'bob', 'hi', { timestamp: 50 }), { count: 1, unread: true }));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('bob');
    expect(arriving(slot)).toBe(false);

    s.render(line(dm, { count: 2, unread: true, latestAt: 50 }));
    expect(arriving(slot)).toBe(false);
    s.render(unreadFrom('m2', 'carol', 60));
    expect(arriving(slot)).toBe(true);
  });

  it('plays no arrival cue for a line older than the newest one the log already held', () => {
    const { strip: s, slot } = strip();
    s.render(unreadFrom('m1', 'bob', 1000));
    s.render(line(message('m1', 'bob', 'from bob', { timestamp: 1000 }), { count: 2, unread: true, latestAt: 3000 }));
    s.render(unreadFrom('m2', 'carol', 2000));
    expect(arriving(slot)).toBe(false);
  });

  it('drops the arrival cue once it has played or been cut short, so showing the strip again does not replay it', () => {
    const { strip: s, slot } = strip();
    s.render(unreadFrom('m1', 'bob', 1000));
    s.render(unreadFrom('m2', 'carol', 2000));
    slot.querySelector('.chat-strip-line')!.dispatchEvent(new Event('animationend'));
    expect(arriving(slot)).toBe(false);

    s.render(unreadFrom('m3', 'dan', 3000));
    slot.querySelector('.chat-strip-line')!.dispatchEvent(new Event('animationcancel'));
    expect(arriving(slot)).toBe(false);

    s.render(unreadFrom('m3', 'dan', 3000));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('dan');
    expect(arriving(slot)).toBe(false);
  });

  it('plays no arrival cue with reduced motion', () => {
    setReducedMotionOverride(true);
    const { strip: s, slot } = strip();
    s.render(unreadFrom('m1', 'bob', 1000));
    s.render(unreadFrom('m2', 'carol', 2000));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('carol');
    expect(arriving(slot)).toBe(false);
  });

  it('falls back to a label with nothing to show', () => {
    const { strip: s, slot } = strip();
    s.render(line(null));
    expect(slot.querySelector('.chat-strip-open-label')?.textContent).toBe('Chat');
    expect(slot.classList.contains('has-preview')).toBe(false);
  });

  it('opens on a swipe up but not on a sideways drag', () => {
    const { slot, onOpen } = strip();
    const button = slot.querySelector('.chat-strip-open')!;
    const pointer = (type: string, x: number, y: number) => button.dispatchEvent(
      new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }),
    );
    pointer('pointerdown', 100, 100);
    pointer('pointerup', 200, 80);
    expect(onOpen).not.toHaveBeenCalled();

    pointer('pointerdown', 100, 100);
    pointer('pointerup', 100, 50);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('keeps a held paint, arrival cue included, until the press is over', () => {
    const { strip: s, slot } = strip();
    s.render(unreadFrom('m1', 'bob', 1000));
    press(slot.querySelector('.chat-strip-open')!);
    s.render(unreadFrom('m2', 'carol', 2000));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('bob');

    document.dispatchEvent(new PointerEvent('pointercancel'));
    expect(slot.querySelector('.chat-strip-sender')?.textContent).toBe('carol');
    expect(arriving(slot)).toBe(true);
  });
});

describe('chat.css', () => {
  const css = readFileSync(resolve(__dirname, '../src/styles/chat.css'), 'utf8');

  it('runs nothing forever, and drops the arrival cue for reduced motion', () => {
    expect(css).not.toMatch(/\binfinite\b/);
    const reduced = css.slice(css.indexOf(':root[data-motion="reduced"]'));
    expect(reduced).toMatch(/\.chat-strip-arrive[^{]*\{\s*animation: none;/);
    expect(reduced).toMatch(/\.chat-peek-in\s*\{\s*animation: none;/);
  });
});

describe('ChatPopout tabs and DMs', () => {
  function withFullMembership() {
    return stateWith({
      social: {
        party: { id: 'p1', members: [{ username: 'me' }, { username: 'Mira' }] },
        guild: { id: 'guild-id' },
        allPlayers: [{ username: 'Mira', className: 'Knight' }],
        blockedUsers: {},
        chatPreferences: { sendChannel: 'global', dmTarget: '' },
      },
    });
  }

  it('omits Party and Guild when solo and guildless, from tabs and the channel list', () => {
    const t = setup();
    expect(t.tab('party').hidden).toBe(true);
    expect(t.tab('guild').hidden).toBe(true);
    expect([...t.select().options].map(o => o.value)).toEqual(['global', 'zone', 'tile', 'dm']);
  });

  it('locks the channel on Party and Guild tabs', () => {
    const t = setup(withFullMembership());
    t.chat.open();
    t.tab('party').click();
    expect(t.select().disabled).toBe(true);
    expect(t.select().value).toBe('party');

    t.tab('all').click();
    expect(t.select().disabled).toBe(false);
  });

  it('falls back to All when the party is gone', () => {
    const t = setup(withFullMembership());
    t.chat.open();
    t.tab('party').click();
    t.pushState(stateWith());
    expect(t.tab('all').classList.contains('active')).toBe(true);
  });

  it('marks tabs with unread dots until they are viewed', () => {
    const t = setup(withFullMembership());
    t.chat.open();
    t.tab('guild').click();
    t.receive(message('m1', 'Mira', 'in party', { channelType: 'party' }));
    expect(t.tab('party').classList.contains('has-unread')).toBe(true);
    t.tab('party').click();
    expect(t.tab('party').classList.contains('has-unread')).toBe(false);
  });

  it('lists threads, opens one, and reports exactly that thread as in focus', () => {
    const t = setup();
    const focus = vi.spyOn(chatFocusTracker, 'setActiveThread');
    const clear = vi.spyOn(chatFocusTracker, 'clearActiveThread');
    t.chat.open();
    t.receive(message('m1', 'Mira', 'psst', { channelType: 'dm', channelId: 'me', timestamp: Date.now() + 1000 }));
    expect(t.tab('dm').classList.contains('has-unread')).toBe(true);

    t.tab('dm').click();
    expect(focus).not.toHaveBeenCalled();
    const row = document.querySelector('.chat-thread') as HTMLElement;
    expect(row.dataset.thread).toBe('Mira');

    row.click();
    expect(focus).toHaveBeenLastCalledWith('dm', 'Mira');
    expect(t.tab('dm').classList.contains('has-unread')).toBe(false);
    expect(t.texts()).toEqual(['psst']);

    t.tab('all').click();
    expect(clear).toHaveBeenCalled();
    expect(focus).toHaveBeenCalledOnce();
  });

  it('does not report a DM picked in the composer on All, since no thread is on screen', () => {
    const t = setup();
    const focus = vi.spyOn(chatFocusTracker, 'setActiveThread');
    t.chat.open();
    t.select().value = 'dm';
    t.select().dispatchEvent(new Event('change'));
    t.dmTarget().value = 'Mira';
    t.dmTarget().dispatchEvent(new Event('input'));
    expect(focus).not.toHaveBeenCalled();
  });

  it('clears focus on close', () => {
    const t = setup();
    const clear = vi.spyOn(chatFocusTracker, 'clearActiveThread');
    t.chat.openDm('Mira');
    t.chat.close();
    expect(clear).toHaveBeenCalled();
  });

  it('openDm opens on the thread with the canonical name', () => {
    const t = setup();
    const focus = vi.spyOn(chatFocusTracker, 'setActiveThread');
    t.chat.openDm('mira');
    expect(t.chat.isVisible()).toBe(true);
    expect(focus).toHaveBeenLastCalledWith('dm', 'Mira');
    expect(document.querySelector('.chat-thread-name')?.textContent).toBe('Mira');
  });

  it('a sender click in the thread bar passes a real anchor', () => {
    const t = setup();
    t.chat.openDm('Mira');
    const name = document.querySelector('.chat-thread-name') as HTMLElement;
    name.click();
    expect(t.onUserClick).toHaveBeenCalledWith('Mira', name);
  });

  it('a channel tag switches the send channel; a DM tag opens that thread', () => {
    const t = setup();
    const focus = vi.spyOn(chatFocusTracker, 'setActiveThread');
    t.chat.open();
    t.receive(message('m1', 'bob', 'z', { channelType: 'tile', channelId: '' }));
    (document.querySelector('.chat-msg-tag-btn') as HTMLElement).click();
    expect(t.select().value).toBe('tile');

    t.receive(message('m2', 'me', 'd', { channelType: 'dm', channelId: 'Mira' }));
    const tags = document.querySelectorAll<HTMLElement>('.chat-msg-tag-btn');
    tags[tags.length - 1].click();
    expect(focus).toHaveBeenLastCalledWith('dm', 'Mira');
  });
});

describe('ChatPopout sending', () => {
  const unsent = () => document.querySelector('.chat-unsent') as HTMLElement;

  function choose(t: ReturnType<typeof setup>, channel: string): void {
    t.select().value = channel;
    t.select().dispatchEvent(new Event('change'));
  }

  it('sends the raw zone key from the current room', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'zone');
    t.input().value = 'hi zone';
    t.clickSend();
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('zone', 'raw_zone', 'hi zone');
    expect(t.input().value).toBe('');
  });

  it('sends the guild id on the guild channel', () => {
    const inGuild = stateWith();
    inGuild.social!.guild = { id: 'guild-id', name: 'G', leaderUsername: 'x', createdAt: 0 };
    const t = setup(inGuild);
    t.chat.open();
    t.tab('guild').click();
    t.input().value = 'hi guild';
    t.clickSend();
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('guild', 'guild-id', 'hi guild');
  });

  it('keeps the text and says why when the socket is down', () => {
    const t = setup();
    t.gameClient.sendChat.mockReturnValue(false);
    t.chat.open();
    t.input().value = 'lost?';
    t.clickSend();
    expect(t.input().value).toBe('lost?');
    expect(t.status().hidden).toBe(false);
    expect(t.status().textContent).toContain('Not connected');
  });

  it('asks for a name on an empty DM, keeping the text', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'dm');
    t.input().value = 'hello?';
    t.clickSend();
    expect(t.gameClient.sendChat).not.toHaveBeenCalled();
    expect(t.input().value).toBe('hello?');
    expect(t.status().hidden).toBe(false);
  });

  it('restores the text when the server does not know the DM target', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'dm');
    t.dmTarget().value = 'Nobody';
    t.input().value = 'are you there';
    t.clickSend();
    expect(t.input().value).toBe('');

    t.serverError('User not found', 'chat_refused');
    expect(t.input().value).toBe('are you there');
    expect(t.status().textContent).toContain('Nobody');
  });

  it('stays in a DM thread when a send there was refused for going too fast', () => {
    const t = setup();
    t.chat.openDm('Mira');
    t.input().value = 'slow down';
    t.clickSend();

    t.serverError('You\'re sending messages too fast. Wait a few seconds.', 'chat_refused', { sendLimited: true });

    expect(t.input().value).toBe('slow down');
    expect(t.status().textContent).toBe('You\'re sending messages too fast. Wait a few seconds.');
    expect(document.querySelector('.chat-thread-name')?.textContent).toBe('Mira');
    expect(t.gameClient.sendChat).toHaveBeenLastCalledWith('dm', 'Mira', 'slow down');
  });

  it('sends text without direction controls, so a later refusal puts back the send it answers', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'meet \u{2066}Mira\u{2069} here\u{202E}';
    t.clickSend();
    t.receive(message('m1', 'me', 'meet Mira here', { channelType: 'global', channelId: '' }));
    t.input().value = 'one more';
    t.clickSend();

    t.serverError('You\'re sending messages too fast. Wait a few seconds.', 'chat_refused', { sendLimited: true });

    expect(t.input().value).toBe('one more');
    expect(unsent().hidden).toBe(true);
    expect(t.gameClient.sendChat).toHaveBeenNthCalledWith(1, 'global', '', 'meet Mira here');
  });

  it('sends nothing for a message made only of direction controls', () => {
    const t = setup();
    t.chat.open();
    t.input().value = '\u{202A}\u{202E}\u{2066}\u{2069}';
    t.clickSend();
    expect(t.gameClient.sendChat).not.toHaveBeenCalled();
  });

  it('puts a refused channel send back and says why', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'hi zone';
    t.clickSend();
    expect(t.input().value).toBe('');

    t.serverError('You aren\'t in that zone', 'chat_refused');
    expect(t.input().value).toBe('hi zone');
    expect(t.status().textContent).toBe('You aren\'t in that zone');
  });

  it('pairs a refusal with the send it answers when a later send is in flight', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'first';
    t.clickSend();
    t.input().value = 'second';
    t.clickSend();

    t.serverError('You aren\'t in that zone', 'chat_refused');
    expect(t.input().value).toBe('first');

    t.receive(message('m1', 'me', 'second'));
    t.input().value = '';
    t.serverError('You aren\'t in that zone', 'chat_refused');
    expect(t.input().value).toBe('');
  });

  it('keeps both texts when two sends in a row are refused', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'first';
    t.clickSend();
    t.input().value = 'second';
    t.clickSend();

    t.serverError('You aren\'t in that zone', 'chat_refused');
    t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(t.input().value).toBe('first');
    expect(unsent().hidden).toBe(false);
    expect(unsent().textContent).toContain('second');
    expect(unsent().textContent).not.toContain('first');
  });

  it('keeps every refused text when several are refused in a row', () => {
    const t = setup();
    t.chat.open();
    for (const text of ['first', 'second', 'third']) {
      t.input().value = text;
      t.clickSend();
    }

    for (let i = 0; i < 3; i++) t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(t.input().value).toBe('first');
    expect(unsent().textContent).toContain('second');
    expect(unsent().textContent).toContain('third');
  });

  it('leaves what was typed since alone and keeps the refused text until dismissed', () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.chat.open();
      t.input().value = 'refused';
      t.clickSend();
      t.input().value = 'typed since';

      t.serverError('You aren\'t in that zone', 'chat_refused');
      expect(t.input().value).toBe('typed since');
      expect(t.status().textContent).toBe('You aren\'t in that zone');
      expect(unsent().textContent).toContain('refused');

      t.input().dispatchEvent(new Event('input'));
      t.clickSend();
      vi.advanceTimersByTime(60_000);
      expect(unsent().hidden).toBe(false);
      expect(unsent().textContent).toContain('refused');

      (unsent().querySelector('.chat-unsent-dismiss') as HTMLElement).click();
      expect(unsent().hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a refused text through a failed send and a status message', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'refused';
    t.clickSend();
    t.input().value = 'typed since';
    t.serverError('You aren\'t in that zone', 'chat_refused');

    t.gameClient.sendChat.mockReturnValueOnce(false);
    t.clickSend();

    expect(t.status().textContent).toContain('Not connected');
    expect(unsent().textContent).toContain('refused');
  });

  it('keeps a held text when a later send comes back into the composer', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'dm');
    t.dmTarget().value = 'Nobody';
    t.input().value = 'a private note';
    t.clickSend();
    choose(t, 'global');
    t.input().value = 'hello all';
    t.clickSend();

    t.serverError('User not found', 'chat_refused');
    t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(t.input().value).toBe('hello all');
    expect(unsent().textContent).toContain('a private note');
  });

  it('shows a refused text as text, not markup', () => {
    const t = setup();
    t.chat.open();
    t.input().value = '<img src=x onerror=alert(1)>';
    t.clickSend();
    t.input().value = 'typed since';

    t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(unsent().querySelector('img')).toBeNull();
    expect(unsent().textContent).toContain('<img src=x');
  });

  it('never carries a refused DM into a composer for another audience', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'dm');
    t.dmTarget().value = 'Nobody';
    t.input().value = 'a private note';
    t.clickSend();
    choose(t, 'global');

    t.serverError('User not found', 'chat_refused');
    expect(t.input().value).toBe('');
    expect(unsent().textContent).toContain('a private note');

    t.input().value = 'selling swords';
    t.clickSend();
    expect(t.gameClient.sendChat).toHaveBeenLastCalledWith('global', '', 'selling swords');
  });

  it('never carries a refused DM into a composer addressed to someone else', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'dm');
    t.dmTarget().value = 'Nobody';
    t.input().value = 'a private note';
    t.clickSend();
    t.dmTarget().value = 'Mira';

    t.serverError('User not found', 'chat_refused');

    expect(t.input().value).toBe('');
    expect(unsent().textContent).toContain('a private note');
  });

  it('never makes the composer longer than a message can be', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'x'.repeat(500);
    t.clickSend();
    t.input().value = 'y'.repeat(100);

    t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(t.input().value.length).toBe(100);
  });

  it('puts back a send refused well after it went out', () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.chat.open();
      t.input().value = 'slow network';
      t.clickSend();

      vi.advanceTimersByTime(20_000);
      t.serverError('You aren\'t in that zone', 'chat_refused');

      expect(t.input().value).toBe('slow network');
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets unanswered sends when the connection changes', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'lost with the socket';
    t.clickSend();

    t.connect();
    t.serverError('You aren\'t in that zone', 'chat_refused');

    expect(t.input().value).toBe('');
  });

  it('ignores unrelated server errors', () => {
    const t = setup();
    t.chat.open();
    t.input().value = 'hi';
    t.clickSend();
    t.serverError('Only owners and leaders can move');
    t.serverError('User not found');
    expect(t.input().value).toBe('');
    expect(t.status().hidden).toBe(true);
  });

  it('moves a new DM from the thread list into its thread', () => {
    const t = setup();
    t.chat.open();
    t.tab('dm').click();
    t.dmTarget().value = 'mira';
    t.input().value = 'hello';
    t.clickSend();
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('dm', 'Mira', 'hello');
    expect(document.querySelector('.chat-thread-name')?.textContent).toBe('Mira');
  });

  it('restores the send channel from saved preferences once', () => {
    const saved = stateWith();
    saved.social!.chatPreferences = { sendChannel: 'dm', dmTarget: 'Mira' };
    const t = setup(saved);
    expect(t.select().value).toBe('dm');
    expect(t.dmTarget().value).toBe('Mira');

    choose(t, 'global');
    t.pushState(saved);
    expect(t.select().value).toBe('global');
  });

  it('falls back to Global when the saved channel is not available', () => {
    const saved = stateWith();
    saved.social!.chatPreferences = { sendChannel: 'guild', dmTarget: '' };
    const t = setup(saved);
    expect(t.select().value).toBe('global');
  });

  it('saves a channel change', () => {
    const t = setup();
    t.chat.open();
    choose(t, 'tile');
    expect(t.gameClient.sendSetChatPreferences).toHaveBeenCalledWith('tile', '');
  });

  it('keeps the composer node across messages and state pushes', () => {
    const t = setup();
    t.chat.open();
    const input = t.input();
    input.value = 'half typed';
    t.receive(message('m1', 'bob'));
    t.pushState(stateWith());
    expect(t.input()).toBe(input);
    expect(input.value).toBe('half typed');
  });

  it('limits the message length and asks for a send key', () => {
    const t = setup();
    expect(t.input().maxLength).toBe(500);
    expect(t.input().getAttribute('enterkeyhint')).toBe('send');
  });
});

describe('ChatPopout layouts', () => {
  it('is a sheet on phones, without focusing the input', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    expect(document.body.dataset.chatLayout).toBe('sheet');
    expect(document.activeElement).not.toBe(t.input());
  });

  it('is a column on desktop, focused, and open by default', () => {
    mockMedia({ column: true, fine: true });
    const t = setup();
    expect(t.chat.wasOpen()).toBe(true);
    t.chat.open();
    expect(document.body.dataset.chatLayout).toBe('column');
    expect(document.activeElement).toBe(t.input());
  });

  it('stays closed by default on phones', () => {
    mockMedia({ coarse: true, fine: false });
    expect(setup().chat.wasOpen()).toBe(false);
  });

  it('remembers being closed on desktop', () => {
    mockMedia({ column: true });
    const t = setup();
    t.chat.open();
    t.chat.close();
    expect(localStorage.getItem('chatPopoutOpen')).toBe('0');
    expect(t.chat.wasOpen()).toBe(false);
  });

  it('expands to full and persists it', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    (document.querySelector('.chat-popout-layout-btn') as HTMLElement).click();
    expect(document.body.dataset.chatLayout).toBe('full');
    expect(localStorage.getItem('chatPopoutMobileLayout')).toBe('full');
    expect(document.getElementById('chat-popout-root')!.style.zIndex).not.toBe('');
  });

  it('raises the phone dialog over the nav, and gives the docked column no z-index', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    expect(document.getElementById('chat-popout-root')!.style.zIndex).not.toBe('');
    t.chat.close();
    expect(document.getElementById('chat-popout-root')!.style.zIndex).toBe('');
  });

  it('closes the phone dialog from a tap on the scrim, but not from inside it', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    document.querySelector('.chat-popout-timeline')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(t.chat.isVisible()).toBe(true);
    document.getElementById('chat-popout-root')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(t.chat.isVisible()).toBe(false);
  });

  it('never reopens a phone dialog on its own at boot', () => {
    mockMedia({ coarse: true, fine: false });
    localStorage.setItem('chatPopoutOpen', '1');
    const t = setup();
    expect(t.chat.wasOpen()).toBe(false);
  });

  it('closes on Back or Escape through the stack, as a sheet', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    const onClose = vi.fn();
    t.chat.setOnClose(onClose);
    t.chat.open();
    expect(dismissTop()).toBe(true);
    expect(t.chat.isVisible()).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.body.dataset.chatOpen).toBeUndefined();
    expect(document.body.dataset.chatLayout).toBeUndefined();
  });

  it('leaves the desktop column off the dismiss stack', () => {
    mockMedia({ column: true });
    const t = setup();
    t.chat.open();
    expect(dismissTop()).toBe(false);
    expect(t.chat.isVisible()).toBe(true);
  });

  it('closes the filter popover before the sheet', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    const toggle = document.querySelector('.chat-filter-toggle') as HTMLElement;
    const pop = document.querySelector('.chat-filter-pop') as HTMLElement;
    toggle.click();
    expect(pop.hidden).toBe(false);
    dismissTop();
    expect(pop.hidden).toBe(true);
    expect(t.chat.isVisible()).toBe(true);
  });

  it('closes on a swipe down over the tab row', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    const row = document.querySelector('.chat-tabs-row')!;
    const pointer = (type: string, y: number) => row.dispatchEvent(
      new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: y, bubbles: true }),
    );
    pointer('pointerdown', 100);
    pointer('pointerup', 160);
    expect(t.chat.isVisible()).toBe(false);
  });
});

describe('ChatPopout keyboard', () => {
  function typingSetup() {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    return { ...t, screen: document.getElementById('screen-container')! };
  }

  it('pins the screen and marks typing when the input takes focus on a touch device', () => {
    const t = typingSetup();
    Object.defineProperty(t.screen, 'offsetHeight', { configurable: true, value: 417 });
    t.input().focus();
    expect(document.body.dataset.chatTyping).toBe('1');
    expect(t.screen.style.height).toBe('417px');
    expect(document.getElementById('chat-popout-root')!.style.zIndex).not.toBe('');
  });

  it('does nothing on a fine pointer', () => {
    mockMedia({ fine: true });
    const t = setup();
    t.chat.open();
    t.input().focus();
    expect(document.body.dataset.chatTyping).toBeUndefined();
  });

  it('does not treat the channel select as typing', () => {
    const t = typingSetup();
    t.select().focus();
    expect(document.body.dataset.chatTyping).toBeUndefined();
  });

  it('restores on blur, after a tap has had time to land', () => {
    const t = typingSetup();
    t.input().focus();
    t.input().blur();
    expect(document.body.dataset.chatTyping).toBe('1');
    vi.advanceTimersByTime(200);
    expect(document.body.dataset.chatTyping).toBeUndefined();
    expect(t.screen.style.height).toBe('');
    expect(document.getElementById('chat-popout-root')!.style.zIndex).not.toBe('');
  });

  it('stays typing when focus moves within the composer', () => {
    const t = typingSetup();
    t.select().value = 'dm';
    t.select().dispatchEvent(new Event('change'));
    t.input().focus();
    t.dmTarget().focus();
    vi.advanceTimersByTime(200);
    expect(document.body.dataset.chatTyping).toBe('1');
  });

  it('restores when closed mid-typing', () => {
    const t = typingSetup();
    t.input().focus();
    t.chat.close();
    expect(document.body.dataset.chatTyping).toBeUndefined();
    expect(t.screen.style.height).toBe('');
  });

  it('send keeps focus on the input', () => {
    const t = typingSetup();
    t.input().focus();
    t.input().value = 'hello';
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    document.querySelector('.chat-popout-send')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    t.clickSend();
    expect(document.activeElement).toBe(t.input());
    expect(document.body.dataset.chatTyping).toBe('1');
  });

  it('notices the keyboard going away while the input keeps focus', () => {
    const viewport = new EventTarget() as EventTarget & { height: number };
    viewport.height = 800;
    vi.stubGlobal('visualViewport', viewport);
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    try {
      const t = typingSetup();
      t.input().focus();
      viewport.height = 450;
      viewport.dispatchEvent(new Event('resize'));
      expect(document.body.dataset.chatTyping).toBe('1');

      viewport.height = 800;
      viewport.dispatchEvent(new Event('resize'));
      expect(document.body.dataset.chatTyping).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      if (original) Object.defineProperty(window, 'visualViewport', original);
      else delete (window as unknown as Record<string, unknown>).visualViewport;
    }
  });
});

describe('ChatPopout and overlays opened since', () => {
  function popup(onClose: () => void): HTMLElement {
    const el = document.createElement('div');
    document.body.appendChild(el);
    bringToFront(el, () => { release(el); onClose(); }, { holdFocus: false });
    return el;
  }

  it('leaving typing keeps a popup opened meanwhile above the sheet', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    t.input().focus();
    let popupOpen = true;
    popup(() => { popupOpen = false; });
    t.input().blur();
    vi.advanceTimersByTime(200);
    expect(document.body.dataset.chatTyping).toBeUndefined();

    expect(dismissTop()).toBe(true);
    expect(popupOpen).toBe(false);
    expect(t.chat.isVisible()).toBe(true);
    expect(dismissTop()).toBe(true);
    expect(t.chat.isVisible()).toBe(false);
  });

  it('leaving typing in the full layout stays under that popup', () => {
    mockMedia({ coarse: true, fine: false });
    localStorage.setItem('chatPopoutMobileLayout', 'full');
    const t = setup();
    t.chat.open();
    t.input().focus();
    let popupOpen = true;
    const el = popup(() => { popupOpen = false; });
    t.input().blur();
    vi.advanceTimersByTime(200);

    const root = document.getElementById('chat-popout-root')!;
    expect(parseInt(root.style.zIndex, 10)).toBeLessThan(parseInt(el.style.zIndex, 10));
    dismissTop();
    expect(popupOpen).toBe(false);
    expect(t.chat.isVisible()).toBe(true);
  });

  it('crossing from the column to the sheet keeps a popup on top', () => {
    const queries: { matches: boolean; change?: () => void }[] = [];
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const entry: { matches: boolean; change?: () => void } = { matches: query.includes('860px') };
      queries.push(entry);
      return {
        get matches() { return entry.matches; },
        addEventListener: (_: string, fn: () => void) => { entry.change = fn; },
        removeEventListener: () => {},
      } as unknown as MediaQueryList;
    });
    const t = setup();
    t.chat.open();
    expect(document.body.dataset.chatLayout).toBe('column');
    let popupOpen = true;
    popup(() => { popupOpen = false; });

    const column = queries.find(q => q.change)!;
    column.matches = false;
    column.change!();
    expect(document.body.dataset.chatLayout).toBe('sheet');

    dismissTop();
    expect(popupOpen).toBe(false);
    expect(t.chat.isVisible()).toBe(true);
    dismissTop();
    expect(t.chat.isVisible()).toBe(false);
  });

  it('expanding is the player acting on chat, so it comes up over the popup', () => {
    mockMedia({ coarse: true, fine: false });
    const t = setup();
    t.chat.open();
    const el = popup(() => {});
    (document.querySelector('.chat-popout-layout-btn') as HTMLElement).click();
    const root = document.getElementById('chat-popout-root')!;
    expect(parseInt(root.style.zIndex, 10)).toBeGreaterThan(parseInt(el.style.zIndex, 10));
  });
});

describe('ChatPopout when the party or guild being typed to goes away', () => {
  const unsent = () => document.querySelector('.chat-unsent') as HTMLElement;
  const pressEnter = (t: ReturnType<typeof setup>) => t.input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

  function member(over: { party?: unknown; guild?: unknown } = {}): ServerStateMessage {
    const base = stateWith();
    return { ...base, social: { ...base.social!, ...over } } as ServerStateMessage;
  }
  const inGuild = (id = 'guild-id') => member({ guild: { id, name: 'G', leaderUsername: 'boss', createdAt: 0 } });
  const inParty = (id = 'p1', others = ['bob']) => member({ party: { id, members: [{ username: 'me' }, ...others.map(username => ({ username }))] } });

  function expectHeld(t: ReturnType<typeof setup>, text: string, status: string): void {
    expect(t.gameClient.sendChat).not.toHaveBeenCalled();
    expect(t.input().value).toBe('');
    expect(unsent().hidden).toBe(false);
    expect(unsent().textContent).toContain(text);
    expect(t.status().hidden).toBe(false);
    expect(t.status().textContent).toBe(status);
  }

  it('holds guild text instead of sending it to Global once the player is removed from the guild', () => {
    const t = setup(inGuild());
    t.chat.open();
    t.tab('guild').click();
    t.input().value = 'guild only: raid plan';

    t.pushState(stateWith());
    pressEnter(t);
    t.clickSend();

    expect(t.tab('all').classList.contains('active')).toBe(true);
    expectHeld(t, 'guild only: raid plan', 'You\'re no longer in that guild. Your message wasn\'t sent.');
  });

  it('holds party text instead of sending it to Global once the player is removed from the party', () => {
    const t = setup(inParty());
    t.chat.open();
    t.tab('party').click();
    t.input().value = 'one sec, equipping the key';

    t.pushState(stateWith());
    pressEnter(t);

    expect(t.tab('all').classList.contains('active')).toBe(true);
    expectHeld(t, 'one sec, equipping the key', 'You\'re no longer in that party. Your message wasn\'t sent.');
  });

  it.each([
    ['guild', inGuild(), 'You\'re no longer in that guild. Your message wasn\'t sent.'],
    ['party', inParty(), 'You\'re no longer in that party. Your message wasn\'t sent.'],
  ])('holds text on All once the %s picked in the channel list goes away', (channel, before, status) => {
    const t = setup(before);
    t.chat.open();
    t.select().value = channel;
    t.select().dispatchEvent(new Event('change'));
    t.input().value = 'for us only';

    t.pushState(stateWith());
    pressEnter(t);

    expect(t.select().value).toBe('global');
    expectHeld(t, 'for us only', status);
  });

  it('holds party text when the player moves to another party, which would reach other people', () => {
    const t = setup(inParty('p1', ['bob']));
    t.chat.open();
    t.tab('party').click();
    t.input().value = 'bob, you hold the gate';

    t.pushState(inParty('p2', ['carol']));
    pressEnter(t);

    expect(t.tab('party').classList.contains('active')).toBe(true);
    expectHeld(t, 'bob, you hold the gate', 'You\'re no longer in that party. Your message wasn\'t sent.');

    t.input().value = 'hi carol';
    pressEnter(t);
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('party', '', 'hi carol');
  });

  it('holds guild text when the guild changes under it', () => {
    const t = setup(inGuild('g1'));
    t.chat.open();
    t.tab('guild').click();
    t.input().value = 'old friends only';

    t.pushState(inGuild('g2'));
    pressEnter(t);

    expectHeld(t, 'old friends only', 'You\'re no longer in that guild. Your message wasn\'t sent.');
  });

  it('holds the text while Send is held down, as the push lands', () => {
    const t = setup(inGuild());
    t.chat.open();
    t.tab('guild').click();
    t.input().value = 'mid-tap';

    press(document.querySelector('.chat-popout-send')!);
    t.pushState(stateWith());
    t.clickSend();
    vi.advanceTimersByTime(0);

    expectHeld(t, 'mid-tap', 'You\'re no longer in that guild. Your message wasn\'t sent.');
  });

  it('keeps the text where the change leaves its audience alone', () => {
    const t = setup(member({ party: { id: 'p1', members: [{ username: 'me' }, { username: 'bob' }] }, guild: { id: 'guild-id' } }));
    t.chat.open();
    t.input().value = 'hello world';
    t.pushState(stateWith());
    expect(t.input().value).toBe('hello world');
    expect(unsent().hidden).toBe(true);
    pressEnter(t);
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('global', '', 'hello world');

    const party = setup(inParty('p1', ['bob']));
    party.chat.open();
    party.tab('party').click();
    party.input().value = 'welcome';
    party.pushState(inParty('p1', ['bob', 'carol']));
    expect(party.input().value).toBe('welcome');
    pressEnter(party);
    expect(party.gameClient.sendChat).toHaveBeenCalledWith('party', '', 'welcome');
  });

  it('keeps a DM addressed to its player through party and guild changes', () => {
    const t = setup(member({ party: { id: 'p1', members: [{ username: 'me' }, { username: 'bob' }] }, guild: { id: 'guild-id' } }));
    t.chat.openDm('Mira');
    t.input().value = 'just us';
    t.pushState(stateWith());
    expect(t.input().value).toBe('just us');
    pressEnter(t);
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('dm', 'Mira', 'just us');
  });

  it('holds alliance text once the alliance ends, on either tab, and goes back to Guild', () => {
    const allied = (id?: string) => member({ guild: { id: 'g1', name: 'G', leaderUsername: 'boss', createdAt: 0 }, ...(id ? { guildAlliance: { id } } : {}) });
    for (const tab of ['guild', 'all']) {
      const t = setup(allied('a1'));
      t.chat.open();
      t.tab(tab).click();
      t.select().value = 'alliance';
      t.select().dispatchEvent(new Event('change'));
      t.input().value = 'for both guilds';

      t.pushState(allied());
      pressEnter(t);

      expect(t.tab(tab).classList.contains('active')).toBe(true);
      expect(t.select().value).toBe(tab === 'guild' ? 'guild' : 'global');
      expectHeld(t, 'for both guilds', 'You\'re no longer in that alliance. Your message wasn\'t sent.');
    }
  });

  it('holds alliance text while Send is held down as the alliance ends, rather than sending it to the guild', () => {
    const allied = (over: object) => member({ guild: { id: 'g1' }, ...over });
    const t = setup(allied({ guildAlliance: { id: 'a1' } }));
    t.chat.open();
    t.tab('guild').click();
    t.select().value = 'alliance';
    t.select().dispatchEvent(new Event('change'));
    t.input().value = 'mid-tap';
    press(document.querySelector('.chat-popout-send')!);
    t.pushState(allied({}));
    t.clickSend();
    vi.advanceTimersByTime(0);
    expectHeld(t, 'mid-tap', 'You\'re no longer in that alliance. Your message wasn\'t sent.');
  });

  it('says nothing when the composer was empty', () => {
    const t = setup(inGuild());
    t.chat.open();
    t.tab('guild').click();
    t.pushState(stateWith());
    expect(unsent().hidden).toBe(true);
    expect(t.status().hidden).toBe(true);
  });

  it('keeps a refused guild line off the composer while the channel list has yet to catch up with the removal', () => {
    const t = setup(inGuild());
    t.chat.open();
    t.select().value = 'guild';
    t.select().dispatchEvent(new Event('change'));
    t.input().value = 'raid at nine';
    pressEnter(t);
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('guild', 'guild-id', 'raid at nine');

    press(t.input());
    t.pushState(stateWith());
    t.serverError('You aren\'t in that guild', 'chat_refused');
    t.input().click();
    vi.advanceTimersByTime(0);
    pressEnter(t);

    expect(t.gameClient.sendChat).toHaveBeenCalledOnce();
    expect(t.select().value).toBe('global');
    expect(t.input().value).toBe('');
    expect(unsent().textContent).toContain('raid at nine');
  });

  it('keeps a refused party line off the composer once the player is in another party', () => {
    const t = setup(inParty('p1', ['bob']));
    t.chat.open();
    t.tab('party').click();
    t.input().value = 'bob, wait for me';
    pressEnter(t);

    t.pushState(inParty('p2', ['carol']));
    t.serverError('You\'re sending messages too fast. Wait a few seconds.', 'chat_refused', { sendLimited: true });
    pressEnter(t);

    expect(t.gameClient.sendChat).toHaveBeenCalledOnce();
    expect(t.input().value).toBe('');
    expect(unsent().textContent).toContain('bob, wait for me');
  });

  it('still puts a refused party line back while the party is the same', () => {
    const t = setup(inParty('p1', ['bob']));
    t.chat.open();
    t.tab('party').click();
    t.input().value = 'again';
    pressEnter(t);

    t.pushState(inParty('p1', ['bob', 'carol']));
    t.serverError('You\'re sending messages too fast. Wait a few seconds.', 'chat_refused', { sendLimited: true });

    expect(t.input().value).toBe('again');
    expect(unsent().hidden).toBe(true);
  });
});

describe('ChatPopout state-driven view changes', () => {
  it('holds the rebuild while a row is pressed when the party goes away', () => {
    const t = setup(stateWith({ social: { ...stateWith().social, party: { id: 'p1', members: [{ username: 'me' }, { username: 'bob' }] } } }));
    t.chat.open();
    t.tab('party').click();
    t.receive(message('p1', 'bob', 'party line', { channelType: 'party', channelId: 'p1' }));
    const bob = t.senderBtn('bob')!;

    press(bob);
    t.pushState(stateWith());
    expect(t.tab('all').classList.contains('active')).toBe(true);
    expect(t.senderBtn('bob')).toBe(bob);

    bob.click();
    expect(t.onUserClick).toHaveBeenCalledWith('bob', bob);
    vi.advanceTimersByTime(0);
    expect(document.querySelector('.chat-popout-timeline')!.contains(bob)).toBe(false);
  });

  it('holds the rebuild while a row is pressed when a DM comes back rejected', () => {
    const t = setup();
    t.chat.openDm('Mira');
    t.receive(message('d1', 'Mira', 'hi', { channelType: 'dm', channelId: 'me' }));
    t.input().value = 'hello';
    t.clickSend();
    const mira = t.senderBtn('Mira')!;

    press(mira);
    t.serverError('User not found', 'chat_refused');
    expect(t.senderBtn('Mira')).toBe(mira);
    expect(t.status().hidden).toBe(false);

    mira.click();
    vi.advanceTimersByTime(0);
    expect((document.querySelector('.chat-threads') as HTMLElement).hidden).toBe(false);
  });
});

describe('ChatPopout rows held while scrolled up', () => {
  function scrolledUp() {
    const t = setup();
    t.chat.open();
    t.receive(message('m0', 'bob'));
    setLayoutBox(t.timeline(), { scrollHeight: 1000, clientHeight: 200, scrollTop: 100 });
    t.timeline().dispatchEvent(new Event('scroll'));
    return t;
  }

  it('stops holding messages past the cap, keeps counting, and rebuilds on return', () => {
    const t = scrolledUp();
    for (let i = 0; i < CHAT_ROW_CAP + 5; i++) t.receive(message(`m${i + 1}`, 'carol', `line ${i}`));

    expect((t.chat as unknown as { unrenderedRows: unknown[] }).unrenderedRows).toHaveLength(0);
    expect(t.pill().textContent).toBe('↓ 99+ new');
    expect(t.texts()).toHaveLength(1);

    t.pill().click();
    expect(t.pill().hidden).toBe(true);
    expect(t.texts()).toHaveLength(CHAT_ROW_CAP);
    expect(t.texts()[CHAT_ROW_CAP - 1]).toBe(`line ${CHAT_ROW_CAP + 4}`);
  });
});

describe('ChatPopout guild moderation', () => {
  const guildState = (role: string, over: Record<string, unknown> = {}) => stateWith({
    social: {
      party: { id: 'p1', members: [{ username: 'me' }] },
      guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'Lead', createdAt: 1 },
      guildMembers: [{ username: 'Lead', role: 'leader' }, { username: 'me', role }, { username: 'Otto', role: 'officer' }, { username: 'Mira', role: 'member' }],
      allPlayers: [],
      blockedUsers: {},
      chatPreferences: { sendChannel: 'global', dmTarget: '' },
      ...over,
    },
  });
  const line = (id: string, sender: string, over: Partial<ChatMessage> = {}) => message(id, sender, `from ${sender}`, { channelType: 'guild', channelId: 'g1', ...over });
  const toggle = () => document.querySelector<HTMLElement>('.chat-moderate-toggle')!;
  const bar = () => document.querySelector<HTMLElement>('.chat-moderate-bar')!;
  const removable = () => [...document.querySelectorAll<HTMLElement>('.chat-msg-remove')].map(b => b.dataset.messageId);

  function onGuildTab(role: string) {
    const t = setup(guildState(role));
    t.sync([line('a', 'Lead'), line('b', 'Otto'), line('c', 'Mira'), line('d', 'me'), line('e', 'Gone'), line('m', 'Mira', { kind: 'motd' })]);
    t.chat.open();
    t.tab('guild').click();
    return t;
  }

  it('offers removal only for lines the rank reaches, and only while moderating', () => {
    onGuildTab('officer');
    expect(bar().hidden).toBe(false);
    expect(removable()).toEqual([]);
    toggle().click();
    expect(removable()).toEqual(['c', 'd', 'e']);
    toggle().click();
    expect(removable()).toEqual([]);
  });

  it('asks first, then sends', async () => {
    const t = onGuildTab('officer');
    toggle().click();
    document.querySelector<HTMLElement>('.chat-msg-remove')!.click();
    expect(t.gameClient.sendDeleteGuildMessage).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.gameClient.sendDeleteGuildMessage).toHaveBeenCalledWith('c');
  });

  it('picks Guild or Alliance on the Guild tab, starting at Guild, and leaves the choice on All alone', () => {
    const t = setup(guildState('member', { guildAlliance: { id: 'a1', name: 'Owls' } }));
    const options = () => [...t.select().options].map(o => o.value);
    t.chat.open();
    t.tab('guild').click();
    expect([options(), t.select().value, t.select().disabled]).toEqual([['guild', 'alliance'], 'guild', false]);
    t.select().value = 'alliance';
    t.select().dispatchEvent(new Event('change'));
    expect(t.select().dataset.ch).toBe('alliance');
    t.input().value = 'hello allies';
    t.clickSend();
    expect(t.gameClient.sendChat).toHaveBeenCalledWith('alliance', 'a1', 'hello allies');
    expect(t.gameClient.sendSetChatPreferences).not.toHaveBeenCalled();

    t.tab('all').click();
    expect(options()).toEqual(['global', 'zone', 'tile', 'guild', 'alliance', 'dm']);
    expect(t.select().value).toBe('global');
  });

  it('puts alliance lines and their dot on the Guild tab, and a tap on the label answers there', () => {
    const t = setup(guildState('member', { guildAlliance: { id: 'a1', name: 'Owls' } }));
    t.chat.open();
    t.tab('dm').click();
    t.receive(line('x', 'Owlet', { channelType: 'alliance', channelId: 'a1' }));
    vi.advanceTimersByTime(100);
    expect(t.tab('guild').classList.contains('has-unread')).toBe(true);
    t.tab('guild').click();
    expect(t.texts()).toEqual(['from Owlet']);
    expect(t.chat.isShowingChannel('alliance')).toBe(true);
    document.querySelector<HTMLElement>('.chat-msg-tag-btn[data-channel="alliance"]')!.click();
    expect(t.select().value).toBe('alliance');
  });

  it('offers removal of an alliance line only from the player\'s own guild, in the alliance they are in now', () => {
    const t = setup(guildState('officer', { guildAlliance: { id: 'a1', name: 'Owls' } }));
    const allied = (id: string, sender: string, senderGuildId = 'g1', channelId = 'a1') => line(id, sender, { channelType: 'alliance', channelId, senderGuildId });
    t.sync([allied('a', 'Mira'), allied('b', 'Owlet', 'g2'), allied('c', 'Lead'), allied('d', 'Mira', 'g1', 'a0'), allied('e', 'Gone')]);
    t.chat.open();
    t.tab('guild').click();
    toggle().click();
    expect(removable()).toEqual(['a', 'e']);
    document.querySelector<HTMLElement>('.chat-msg-remove')!.click();
    expect(document.querySelector('.confirm-dialog')!.textContent).toContain('Everyone in both guilds will see');
  });

  it('has no bar for a rank that can\'t moderate, and drops it on a demotion', () => {
    onGuildTab('member');
    expect(bar().hidden).toBe(true);
    const t = onGuildTab('officer');
    toggle().click();
    t.pushState(guildState('member'));
    expect(bar().hidden).toBe(true);
    expect(removable()).toEqual([]);
  });

  it('shows the notice in place of a line that was taken down', () => {
    const t = onGuildTab('member');
    t.takeDown([{ id: 'c', by: 'officer' }]);
    expect(t.texts()).toContain('Message removed by an officer');
    expect(t.texts().filter(text => text === 'from Mira')).toHaveLength(1);
  });

  it('tells a muted member until the mute ends, on guild chat only', () => {
    const t = setup(guildState('member', { guildMutes: [{ username: 'me', until: Date.now() + 60_000 }] }));
    const note = () => document.querySelector<HTMLElement>('.chat-muted-note')!;
    t.chat.open();
    expect(note().hidden).toBe(true);
    t.tab('guild').click();
    expect(note().textContent).toBe('You can post in guild chat again in 1 min.');
    vi.advanceTimersByTime(61_000);
    expect(note().hidden).toBe(true);
  });

  it('tells a muted member on alliance chat too', () => {
    const t = setup(guildState('member', { guildAlliance: { id: 'a1' }, guildMutes: [{ username: 'me', until: null }] }));
    t.chat.open();
    t.select().value = 'alliance';
    t.select().dispatchEvent(new Event('change'));
    expect(document.querySelector<HTMLElement>('.chat-muted-note')!.hidden).toBe(false);
    expect(document.querySelector('.chat-muted-note')!.textContent).toContain('guild or alliance chat');
  });
});

describe('ChatPopout reactions', () => {
  const chips = () => [...document.querySelectorAll<HTMLButtonElement>('.chat-reaction')];
  const bar = () => document.querySelector('.chat-react-bar') as HTMLElement;
  const react = (id: string, username: string, on = true): ChatReactionChange => ({ messageId: id, emoji: '👍', username, on });

  it('patches the chips of one line without rebuilding the others', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    t.receive(message('m2', 'carol'));
    vi.advanceTimersByTime(100);
    const rows = [...document.querySelectorAll('.chat-msg')];
    t.reacted(react('m1', 'carol'));
    vi.advanceTimersByTime(100);
    expect(rows.every(row => row.isConnected)).toBe(true);
    expect(chips().map(c => [c.dataset.messageId, c.textContent!.trim(), c.getAttribute('aria-pressed')])).toEqual([['m1', '👍 1', 'false']]);
    t.reacted(react('m1', 'carol', false));
    vi.advanceTimersByTime(100);
    expect(chips()).toEqual([]);
  });

  it('adds with the bar and takes back with the chip', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob', '<b>hi</b>'));
    vi.advanceTimersByTime(100);
    (document.querySelector('.chat-msg-react') as HTMLElement).click();
    expect(bar().hidden).toBe(false);
    expect(bar().querySelector('b')).toBeNull();
    (bar().querySelector('[data-emoji="❤️"]') as HTMLElement).click();
    expect(t.gameClient.sendReactChat).toHaveBeenCalledWith('m1', '❤️', true);
    expect(bar().hidden).toBe(true);
    t.reacted({ messageId: 'm1', emoji: '❤️', username: 'me', on: true });
    vi.advanceTimersByTime(100);
    chips()[0].click();
    expect(t.gameClient.sendReactChat).toHaveBeenLastCalledWith('m1', '❤️', false);
  });

  it('opens the bar from the text of a line on a touch screen', () => {
    const t = setup();
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query.includes('coarse'), addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    t.chat.open();
    t.receive(message('m1', 'bob'));
    vi.advanceTimersByTime(100);
    (document.querySelector('.chat-msg-text') as HTMLElement).click();
    expect(bar().hidden).toBe(false);
  });

  it('closes the bar and drops the chips when the line is removed', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob', 'hi', { reactions: [{ emoji: '👍', by: ['carol'] }] }));
    vi.advanceTimersByTime(100);
    (document.querySelector('.chat-msg-react') as HTMLElement).click();
    t.takeDown([{ id: 'm1', by: 'officer' }]);
    vi.advanceTimersByTime(100);
    expect(bar().hidden).toBe(true);
    expect(chips()).toEqual([]);
    expect(document.querySelector('.chat-msg-react')).toBeNull();
  });

  it('hides the reactions of a player the viewer blocked', () => {
    const state = stateWith();
    (state.social as unknown as Record<string, unknown>).blockedUsers = { carol: 'all' };
    const t = setup(state);
    t.chat.open();
    t.receive(message('m1', 'bob', 'hi', { reactions: [{ emoji: '👍', by: ['carol'] }, { emoji: '🎉', by: ['carol', 'dan'] }] }));
    vi.advanceTimersByTime(100);
    expect(chips().map(c => c.textContent!.trim())).toEqual(['🎉 1']);
  });

  it('takes the server\'s reactions on a sync, and says why one was refused without losing a pending line', () => {
    const t = setup();
    t.chat.open();
    t.receive(message('m1', 'bob'));
    vi.advanceTimersByTime(100);
    t.syncReactions([{ id: 'm1', reactions: [{ emoji: '😂', by: ['dan'] }] }, { id: 'gone', reactions: [] }]);
    vi.advanceTimersByTime(100);
    expect(chips()).toHaveLength(1);
    t.serverError('Too fast', 'reaction_refused');
    expect(t.status().textContent).toContain('Too fast');
  });
});

describe('ChatPopout message requests', () => {
  const request = (from: string, ...texts: string[]): MessageRequest =>
    ({ username: from, messages: texts.map((text, i) => message(`${from}${i}`, from, text, { channelType: 'dm', channelId: 'me' })) });
  const row = () => document.querySelector('.chat-requests-row') as HTMLElement | null;
  const cards = () => [...document.querySelectorAll<HTMLElement>('.chat-request')];
  const act = (from: string, action: string) => (document.querySelector(`[data-request-action="${action}"][data-username="${from}"]`) as HTMLElement).click();
  const openRequests = (t: ReturnType<typeof setup>) => { t.chat.open(); t.tab('dm').click(); row()!.click(); };

  it('lists them behind one row in DMs, with the text escaped and no composer', () => {
    const t = setup();
    t.requests([request('bob', '<img src=x>', 'again')]);
    openRequests(t);
    expect(cards()).toHaveLength(1);
    expect(cards()[0].querySelector('img')).toBeNull();
    expect(cards()[0].querySelectorAll('.chat-request-line')).toHaveLength(2);
    expect((document.querySelector('.chat-popout-composer') as HTMLElement).hidden).toBe(true);
    (document.querySelector('.chat-thread-back') as HTMLElement).click();
    expect(row()).not.toBeNull();
    expect((document.querySelector('.chat-popout-composer') as HTMLElement).hidden).toBe(false);
  });

  it('shows only a dot, until they are looked at, across a reload', () => {
    const previews: ChatPreview[] = [];
    const unread = vi.fn();
    const t = setup();
    t.chat.setOnPreviewChange(p => previews.push(p));
    t.chat.setOnUnreadChange(unread);
    const waiting = request('bob', 'hi');
    t.requests([waiting]);
    vi.advanceTimersByTime(1000);
    expect(previews.at(-1)!.request).toBe(true);
    expect(unread.mock.calls.every(([count]) => count === 0)).toBe(true);
    openRequests(t);
    expect(t.tab('dm').classList.contains('has-unread')).toBe(false);
    const again = setup();
    again.requests([waiting]);
    expect(again.tab('dm').classList.contains('has-unread')).toBe(false);
  });

  it('answers in one tap: accept opens the conversation, decline and block stay', () => {
    const t = setup();
    t.requests([request('bob', 'hi'), request('carol', 'hi'), request('dan', 'hi')]);
    openRequests(t);
    act('carol', 'decline');
    expect(t.gameClient.sendAnswerMessageRequest).toHaveBeenLastCalledWith('carol', false);
    act('dan', 'block');
    expect(t.gameClient.sendBlockUser).toHaveBeenCalledWith('dan', 'all');
    t.requests([{ username: 'carol', messages: [] }, { username: 'dan', messages: [] }], false);
    expect(cards()).toHaveLength(1);
    act('bob', 'accept');
    expect(t.gameClient.sendAnswerMessageRequest).toHaveBeenLastCalledWith('bob', true);
    expect((document.querySelector('.chat-thread-bar') as HTMLElement).textContent).toContain('bob');
  });

  it('stays put when nothing could be sent', () => {
    const t = setup();
    t.gameClient.sendAnswerMessageRequest.mockReturnValue(false);
    t.requests([request('bob', 'hi')]);
    openRequests(t);
    act('bob', 'accept');
    expect(cards()).toHaveLength(1);
    expect(t.status().textContent).toContain('Not connected');
  });
});

describe('emotes in chat', () => {
  const button = () => document.querySelector<HTMLButtonElement>('.chat-emote-btn')!;
  const panel = () => document.querySelector<HTMLElement>('.emote-panel')!;
  const choice = (id: string) => panel().querySelector<HTMLButtonElement>(`[data-emote="${id}"]`)!;
  const setChannel = (t: ReturnType<typeof setup>, channel: string) => {
    t.select().value = channel;
    t.select().dispatchEvent(new Event('change', { bubbles: true }));
  };
  const inRoom = (emotes = ROOM_EMOTES) => {
    const t = setup(undefined, emotes);
    t.chat.open();
    setChannel(t, 'tile');
    return t;
  };

  it('offers them on the room channel only, and only where there are any', () => {
    const t = inRoom();
    expect(button().hidden).toBe(false);
    button().click();
    expect(panel().hidden).toBe(false);
    setChannel(t, 'global');
    expect([button().hidden, panel().hidden]).toEqual([true, true]);
    t.chat.close();
    inRoom([]);
    expect(button().hidden).toBe(true);
  });

  it('sends one, waits a second, closes and gives focus back', () => {
    const t = inRoom();
    button().click();
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(choice('wave'));
    expect(choice('cheer').textContent).toContain('Cheer <b>');
    choice('wave').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(choice('cheer'));
    choice('cheer').click();
    choice('wave').click();
    expect(t.gameClient.sendUseEmote.mock.calls).toEqual([['cheer']]);
    expect(choice('wave').getAttribute('aria-disabled')).toBe('true');
    vi.advanceTimersByTime(1000);
    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(button());
  });

  it('closes on Escape without closing chat', () => {
    inRoom();
    button().click();
    dismissTop();
    expect(panel().hidden).toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(document.body.dataset.chatOpen).toBe('1');
  });

  it('says why one was not sent', () => {
    const t = inRoom();
    button().click();
    t.gameClient.sendUseEmote.mockReturnValueOnce(false);
    choice('wave').click();
    expect(t.status().textContent).toBe(OFFLINE_NOTICE);
    choice('wave').click();
    t.serverError('One at a time.', 'emote_refused');
    expect(t.status().textContent).toBe('One at a time.');
  });

  it('writes the line without a colon', () => {
    const t = inRoom();
    t.receive({ id: 'e1', channelType: 'tile', channelId: 'r', senderUsername: 'mira', text: 'waves.', timestamp: Date.now(), kind: 'action', emoteId: 'wave' });
    expect(t.timeline().textContent!.replace(/\s+/g, ' ')).toContain('mira waves.');
  });
});
