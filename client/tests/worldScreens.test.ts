import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayStatus, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { forgetHome, openWorld, rememberHome, rememberedHome, takePass } from '../src/network/worldVisits';
import { ASK_EVERY_MS, ASK_ON_THE_WAY_MS, AwayScreen, awayView } from '../src/screens/AwayScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { placeText } from '../src/ui/playerPlace';
import { playerNameHtml } from '../src/ui/guildTag';
import { bringToFront, dismissTop, release } from '../src/ui/ModalStack';
import { guestOff, installGuestGuard, returnHome, setVisitingFrom, showVisitingBar, watchVisit } from '../src/ui/visiting';

const ANN = { username: 'Ann', worldName: 'Westmarch', homeName: 'Eastmarch' };
const AWAY: AwayStatus = { worldName: 'Westmarch', state: 'away', canAbandon: false, copyFrom: 0 };
const HOME = { homeName: 'East <i>', homeUrl: 'https://east.example', worldName: 'Westmarch' };
const GUEST = { username: 'Ann.east', ...HOME };

let answers: Record<string, { status: number; body?: unknown } | undefined>;
const calls: { url: string; body?: unknown }[] = [];
const $ = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const button = (act: string) => $<HTMLButtonElement>(`[data-act="${act}"]`);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="page"></div>';
  answers = {};
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) as unknown } : {}) });
    const answer = answers[url];
    if (!answer) throw new Error('offline');
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.body ?? {} };
  }));
});
afterEach(() => {
  localStorage.clear();
  setVisitingFrom(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the bar over a window', () => {
  const client = { lastState: null, subscribe: () => () => {}, sendLeaveVisit: vi.fn(() => true) } as unknown as GameClient;

  it('stays usable, also with the keyboard', async () => {
    setVisitingFrom('Eastmarch');
    showVisitingBar(client, HOME);
    const modal = document.createElement('div');
    modal.innerHTML = '<div role="dialog"><button>a</button><button>b</button></div>';
    document.body.append(modal);
    const bar = $('.visiting-bar')!;
    const screen = { left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800 } as DOMRect;
    for (const el of [modal, bar, $('#page')!]) Object.assign(el, { getBoundingClientRect: () => screen, getClientRects: () => [screen] });
    bringToFront(modal, () => release(modal));
    await vi.advanceTimersByTimeAsync(50);
    const [a, b] = modal.querySelectorAll('button');
    const tab = (shiftKey = false) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
    expect(bar.inert).toBeFalsy();
    expect($('#page')!.inert).toBe(true);
    b.focus();
    tab();
    expect(document.activeElement).toBe(bar.querySelector('button'));
    tab();
    expect(document.activeElement).toBe(a);
    release(modal);
  });

  it('asks one question at a time', async () => {
    setVisitingFrom('Eastmarch');
    const first = returnHome(client);
    expect(await returnHome(client)).toBe(false);
    expect(document.querySelectorAll('.confirm-dialog')).toHaveLength(1);
    dismissTop();
    expect(await first).toBe(false);
    void returnHome(client);
    expect(document.querySelectorAll('.confirm-dialog')).toHaveLength(1);
    dismissTop();
  });
});

describe('what the away page says', () => {
  const view = (over: Partial<AwayStatus>, isOnTheWay = false, now = 8 * 60_000) => {
    const { text, buttons } = awayView(ANN, { ...AWAY, ...over }, isOnTheWay, now);
    return [text.join(' '), buttons.map(({ act }) => act)];
  };

  it('offers what fits', () => {
    expect(view({})).toEqual(['Ann is visiting Westmarch.', ['continue', 'recall', 'signOut']]);
    expect(view({ state: 'returning' })).toEqual(['On your way to Eastmarch. This finishes by itself.', []]);
    expect(view({}, true)).toEqual(['On your way to Eastmarch. This finishes by itself.', []]);
    expect(view({ inDungeon: true })).toEqual(['Ann is in a dungeon in Westmarch. Come back when it ends, or leave it there.', ['continue', 'recall', 'force', 'signOut']]);
    expect(view({ silentSince: 0 })[0]).toMatch(/Westmarch hasn't answered since .+\. It's usually back in a few minutes\./);
  });

  it('says how much is lost before giving up on the other world', () => {
    expect(view({ silentSince: 0, canAbandon: true })).toEqual([
      'Ann is visiting Westmarch. Westmarch still isn\'t answering. You can come back with your character as it was 8 minutes ago. Anything after that is lost.', ['abandon', 'wait', 'signOut'],
    ]);
    expect(view({ canAbandon: true }, false, 60_000)[0]).toContain('as it was 1 minute ago');
    expect(view({ canAbandon: true, isAsLeft: true })[0]).toContain('as it was when you left');
  });
});

describe('the away page', () => {
  function show(player = ANN) {
    const on = { home: vi.fn(), signOut: vi.fn() };
    const screen = new AwayScreen('page', on);
    screen.setPlayer(player);
    screen.onActivate();
    return { screen, on };
  }

  it('asks until the character is back, through a time without an answer', async () => {
    const { on } = show();
    await settle();
    expect(calls).toHaveLength(1);
    answers['/api/worlds/away'] = { status: 200, body: { away: AWAY } };
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS);
    expect(button('continue')!.textContent).toBe('Go to Westmarch');
    answers['/api/worlds/away'] = { status: 200, body: { away: null } };
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS);
    expect(on.home).toHaveBeenCalledOnce();
  });

  it('waits before it asks when it doesn\'t know the trip yet', async () => {
    const { on } = show({ ...ANN, worldName: '' });
    answers['/api/worlds/away'] = { status: 200, body: { away: null } };
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS - 1);
    expect($('#page')!.textContent).toContain('Your trip is under way');
    expect(on.home).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(on.home).toHaveBeenCalledOnce();
  });

  it('finds out the names it came without', async () => {
    show({ username: '', worldName: '', homeName: '' });
    answers = {
      '/api/worlds/away': { status: 200, body: { away: AWAY } },
      '/auth/session': { status: 200, body: { authenticated: true, username: 'Ann', away: { worldName: 'Westmarch', homeName: 'Eastmarch' } } },
      '/api/worlds/recall': { status: 200 },
    };
    expect($('#page')!.textContent).toContain('Your trip is under way');
    await vi.advanceTimersByTimeAsync(ASK_EVERY_MS);
    expect($('#page')!.textContent).toContain('Ann is visiting Westmarch.');
    button('recall')!.click();
    await settle();
    expect($('#page')!.textContent).toContain('On your way to Eastmarch.');
  });

  it('comes back, and asks more often on the way', async () => {
    answers = { '/api/worlds/away': { status: 200, body: { away: AWAY } }, '/api/worlds/recall': { status: 200 } };
    show();
    await settle();
    button('recall')!.click();
    await settle();
    expect(calls.find(({ url }) => url.endsWith('recall'))!.body).toEqual({});
    expect($('#page')!.textContent).toContain('On your way to Eastmarch.');
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(ASK_ON_THE_WAY_MS);
    expect(calls).toHaveLength(asked + 1);
  });

  it('leaves a dungeon only when asked to, and shows a refusal', async () => {
    answers = { '/api/worlds/away': { status: 200, body: { away: { ...AWAY, inDungeon: true } } }, '/api/worlds/recall': { status: 409, body: { error: 'Westmarch isn\'t answering.' } } };
    show();
    await settle();
    button('force')!.click();
    await settle();
    expect(calls.find(({ url }) => url.endsWith('recall'))!.body).toEqual({ force: true });
    expect($('.world-screen-note')!.textContent).toBe('Westmarch isn\'t answering.');
  });
});

describe('arriving', () => {
  const arrive = async (pass = 'p1') => {
    const on = { entered: vi.fn(), signIn: vi.fn() };
    const screen = new VisitScreen('page', on);
    await screen.arrive(pass);
    return on;
  };

  it('takes the pass out of the address', () => {
    history.replaceState(null, '', '/visit#secret');
    expect(takePass()).toBe('secret');
    expect(location.hash).toBe('');
  });

  it('says who signs out, and signs in only on a tap', async () => {
    answers = { '/auth/visit': { status: 200, body: GUEST }, '/auth/session': { status: 200, body: { authenticated: true, username: 'Bob' } } };
    const on = await arrive();
    expect(calls.filter(({ url }) => url === '/auth/visit').map(({ body }) => body)).toEqual([{ pass: 'p1', enter: false }]);
    expect($('#page')!.textContent).toContain('Play in Westmarch as Ann.east?');
    expect($('#page')!.textContent).toContain('This signs out Bob on this device.');
    button('enter')!.click();
    await settle();
    expect(calls.at(-1)).toEqual({ url: '/auth/visit', body: { pass: 'p1', enter: true } });
    expect(on.entered).toHaveBeenCalledOnce();
  });

  it('goes straight in with a used pass when this browser is the guest', async () => {
    answers = { '/auth/visit': { status: 410 }, '/auth/session': { status: 200, body: { authenticated: true, username: 'Ann.east', visiting: HOME } } };
    expect((await arrive()).entered).toHaveBeenCalledOnce();
  });

  it('shows the way home with a dead pass', async () => {
    answers = { '/auth/visit': { status: 410 }, '/auth/session': { status: 200, body: { authenticated: false } } };
    rememberHome(HOME);
    await arrive();
    expect($('#page')!.textContent).toContain('This link ran out.');
    expect(button('home')!.textContent).toBe('Go to East <i>');
  });

  it('keeps the pass when the server doesn\'t answer', async () => {
    await arrive();
    answers = { '/auth/visit': { status: 200, body: GUEST }, '/auth/session': { status: 200, body: { authenticated: false } } };
    button('again')!.click();
    await settle();
    expect(button('enter')).not.toBeNull();
  });
});

describe('the way back', () => {
  it('is remembered until an account of this world signs in', () => {
    const screen = new VisitScreen('page', { entered: vi.fn(), signIn: vi.fn() });
    expect(screen.offerWayHome()).toBe(false);
    rememberHome({ ...HOME, homeUrl: '' });
    expect(rememberedHome()).toBeUndefined();
    rememberHome(HOME);
    expect(screen.offerWayHome()).toBe(true);
    expect($('#page')!.textContent).toContain('You were visiting from East <i>.');
    forgetHome();
    expect(rememberedHome()).toBeUndefined();
    localStorage.setItem('visitedFrom', '{"homeName":5}');
    expect(rememberedHome()).toBeUndefined();
  });

  it('opens web addresses only', () => {
    for (const url of [undefined, '', 'javascript:alert(1)', '/play', 'data:text/html,x']) expect(openWorld(url)).toBe(false);
  });

  it('opens them in a browser without URL.canParse', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    const { canParse } = URL;
    Reflect.deleteProperty(URL, 'canParse');
    try {
      expect(openWorld('https://east.example/visit#p')).toBe(true);
      expect(openWorld('nonsense')).toBe(false);
    } finally {
      URL.canParse = canParse;
    }
    expect(assign).toHaveBeenCalledExactlyOnceWith('https://east.example/visit#p');
  });
});

describe('a visit', () => {
  it('shows a bar that says when it ends by itself', () => {
    const client = { lastState: null, subscribe: (l: (s: ServerStateMessage) => void) => { push = l; return () => {}; } };
    let push: (s: ServerStateMessage) => void = () => {};
    showVisitingBar(client as unknown as GameClient, HOME);
    expect($('.visiting-bar-text')!.textContent).toBe('Visiting Westmarch');
    push({ visiting: { homeName: HOME.homeName, endsSoon: true } } as unknown as ServerStateMessage);
    expect($('.visiting-bar-text')!.textContent).toBe('The worlds no longer match. You\'ll return to East <i> within a day.');
  });

  it('goes home when it ended while the page had no connection', async () => {
    const listeners = new Set<(connected: boolean) => void>();
    const client = { onConnection: (l: (connected: boolean) => void) => { listeners.add(l); return () => { listeners.delete(l); }; } };
    const drop = () => { for (const l of [...listeners]) l(false); };
    const onOver = vi.fn();
    watchVisit(client as unknown as GameClient, onOver);
    const tryAgain = async (session?: { status: number; body?: unknown }) => {
      answers['/auth/session'] = session;
      drop();
      await settle();
    };
    await tryAgain();
    await tryAgain({ status: 502, body: {} });
    await tryAgain({ status: 200, body: { authenticated: true, username: 'Ann.east', visiting: HOME } });
    expect(onOver).not.toHaveBeenCalled();
    await tryAgain({ status: 200, body: { authenticated: false } });
    await tryAgain({ status: 200, body: { authenticated: false } });
    expect(onOver).toHaveBeenCalledOnce();
  });

  it('keeps a guest\'s world apart from the name before it', () => {
    $('#page')!.innerHTML = playerNameHtml('Ann.east');
    expect($('#page')!.textContent).toBe('Ann.east');
    expect($('.guest-name-world')!.textContent).toBe('.east');
    expect(playerNameHtml('Ann')).toBe('Ann');
  });

  it('answers a tap on what guests can\'t do, before the screen sees it', () => {
    const uninstall = installGuestGuard();
    const onTap = vi.fn();
    const mount = () => {
      $('#page')!.innerHTML = `<button${guestOff('market')}>Market</button>`;
      $('#page button')!.addEventListener('click', onTap);
      $('#page button')!.click();
    };
    mount();
    expect(onTap).toHaveBeenCalledOnce();
    setVisitingFrom('East "x"');
    mount();
    expect(onTap).toHaveBeenCalledOnce();
    expect($('#page button')!.getAttribute('aria-disabled')).toBe('true');
    expect(document.body.textContent).toContain('The Market is only for players of this world.');
    uninstall();
  });

  it('shows as a place', () => {
    expect(placeText({ visitingWorld: 'Westmarch' })).toBe('Visiting Westmarch');
  });
});
