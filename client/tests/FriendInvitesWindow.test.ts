import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerFriendInvitesMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { openFriendInvites } from '../src/ui/FriendInvitesWindow';
import { dismissMapToast } from '../src/ui/MapToast';
import { dismissTop } from '../src/ui/ModalStack';
import { unnamedControls } from './accessibleNames';

const DAY = 24 * 60 * 60_000;
const link = (id: string, over = {}) => ({ id, url: `https://play.example.test/?invite=${id}`, createdAt: 1, expiresAt: Date.now() + 5 * DAY - 1000, ...over });

function open(sent = true) {
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const invites = new Set<(m: ServerFriendInvitesMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const connections = new Set<(connected: boolean) => void>();
  const states = new Set<(state: ServerStateMessage) => void>();
  const client = {
    lastState: { social: { friends: [] } } as unknown as ServerStateMessage,
    onFriendInvites: on(invites), onServerError: on(errors), onConnection: on(connections), subscribe: on(states),
    sendRequestFriendInvites: vi.fn(() => sent),
    sendCreateFriendInvite: vi.fn(() => sent),
    sendRevokeFriendInvite: vi.fn((_id: string) => sent),
  };
  openFriendInvites(client as unknown as GameClient);
  return {
    client,
    answer: (over: Partial<ServerFriendInvitesMessage> = {}) => { for (const l of [...invites]) l({ type: 'friend_invites', links: [], used: [], left: 5, ...over }); },
    refuse: (message: string, code: string) => { for (const l of [...errors]) l(message, code); },
    connection: (connected: boolean) => { for (const l of [...connections]) l(connected); },
    friends: (friends: string[]) => { for (const l of [...states]) l({ social: { friends } } as unknown as ServerStateMessage); },
    listening: () => invites.size + errors.size + connections.size + states.size,
  };
}

const button = (action: string, id?: string) => document.querySelector<HTMLButtonElement>(`[data-invite="${action}"]${id ? `[data-id="${id}"]` : ''}`);
const text = () => document.querySelector('.friend-invites-body')!.textContent!;
const toast = () => document.querySelector('.toast, [class*="toast"]')?.textContent ?? '';
const sending = () => button('make')!.getAttribute('aria-disabled') === 'true';
const status = () => document.querySelector('.friend-invites-status')!;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function browser(over: { share?: unknown; clipboard?: unknown }): void {
  for (const [key, value] of Object.entries({ share: undefined, clipboard: undefined, ...over })) {
    Object.defineProperty(navigator, key, { value, configurable: true });
  }
}

afterEach(() => {
  while (dismissTop());
  dismissMapToast();
  document.body.innerHTML = '';
  for (const key of ['share', 'clipboard']) Reflect.deleteProperty(navigator, key);
});

describe('invite a friend window', () => {
  it('makes one link per tap and lists the newest first', () => {
    const t = open();
    expect(text()).toContain('Loading');
    t.answer();
    expect(text()).toContain('5 of 5 invites left');
    button('make')!.click();
    expect(t.client.sendCreateFriendInvite).toHaveBeenCalledOnce();
    button('make')!.click();
    expect(t.client.sendCreateFriendInvite).toHaveBeenCalledOnce();
    expect(sending()).toBe(true);
    t.answer({ links: [link('old'), link('new', { createdAt: 2 })], left: 3 });
    expect(sending()).toBe(false);
    expect([...document.querySelectorAll<HTMLInputElement>('.friend-invite-url')].map(i => i.value)).toEqual([link('new').url, link('old').url]);
    expect(text()).toContain('Runs out in 5 days');
    expect(unnamedControls()).toEqual([]);
  });

  it('says that links still work while the world is full, but not to somebody who can\'t make one', () => {
    const t = open();
    t.answer();
    expect(text()).not.toContain('full');
    t.answer({ worldFull: true });
    expect(text()).toContain('The world is full. Your links still work.');
    t.answer({ worldFull: true, blocked: 'Finish the tutorial first.' });
    expect(text()).not.toContain('full');
  });

  it('keeps the keyboard in the window and says what happened', async () => {
    browser({});
    const t = open();
    t.answer({ links: [link('old')] });
    button('make')!.focus();
    button('make')!.click();
    expect(document.activeElement).toBe(button('make'));
    expect(status().getAttribute('role')).toBe('status');
    t.answer({ links: [link('old'), link('new', { createdAt: 2 })], left: 3 });
    expect(document.activeElement).toBe(button('copy', 'new'));
    expect(status().textContent).toContain('Link made');

    t.answer({ links: [link('old'), link('new', { createdAt: 2 })], used: [{ usedAt: 1 }], left: 2 });
    expect(document.activeElement).toBe(button('copy', 'new'));

    button('revoke', 'new')!.focus();
    button('revoke', 'new')!.click();
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await settle();
    t.answer({ links: [link('old')], left: 4 });
    expect(document.activeElement).toBe(button('make'));
    expect(status().textContent).toContain('taken back');
  });

  it('leaves the focus where the player moved it meanwhile', () => {
    const t = open();
    t.answer();
    button('make')!.click();
    const close = document.querySelector<HTMLElement>('.player-options-close')!;
    close.focus();
    t.answer({ links: [link('a')], left: 4 });
    expect(document.activeElement).toBe(close);
  });

  it('tells links apart by number', () => {
    const t = open();
    t.answer({ links: [link('a'), link('b')] });
    const names = [...document.querySelectorAll('.friend-invite-link [aria-label]')].map(el => el.getAttribute('aria-label'));
    expect(names).toEqual(expect.arrayContaining(['Invite link 1', 'Copy link 1', 'Take back link 2']));
    expect(new Set(names).size).toBe(names.length);
  });

  it('says why no link can be made', () => {
    const t = open();
    t.answer({ blocked: 'Finish the tutorial to invite friends.' });
    expect(button('make')).toBeNull();
    expect(text()).toContain('Finish the tutorial');
    t.answer({ left: 0, links: [link('a')] });
    expect(button('make')).toBeNull();
    expect(text()).toContain('Take back a link nobody has used');
    t.answer({ left: 0, used: [{ usedAt: 1 }] });
    expect(text()).toContain('All 5 of your invites have been used');
  });

  it('shows who joined, escaped, also before they have a name', () => {
    const t = open();
    t.answer({ used: [{ username: '<b>Bob', usedAt: 2 }, { usedAt: 1 }] });
    expect(document.querySelector('.friend-invites-body b')).toBeNull();
    expect(text()).toContain('<b>Bob');
    expect(text()).toContain('still picking a name');
  });

  it('shares where the browser can, and copies when sharing fails', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    browser({ share, clipboard: { writeText } });
    const t = open();
    t.answer({ links: [link('a')] });
    button('share', 'a')!.click();
    await settle();
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: link('a').url }));
    expect(writeText).not.toHaveBeenCalled();

    share.mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' }));
    button('share', 'a')!.click();
    await settle();
    expect(writeText).not.toHaveBeenCalled();

    share.mockRejectedValue(new Error('no'));
    button('share', 'a')!.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(link('a').url);
  });

  it('selects the address when the browser won\'t copy', async () => {
    browser({});
    const t = open();
    t.answer({ links: [link('a')] });
    expect(button('share')).toBeNull();
    button('copy', 'a')!.click();
    await settle();
    const field = document.querySelector<HTMLInputElement>('.friend-invite-url')!;
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd).toBe(field.value.length);
    expect(toast()).toContain('copy it from there');
  });

  it('asks before taking a link back', async () => {
    const t = open();
    t.answer({ links: [link('a')] });
    button('revoke', 'a')!.click();
    document.querySelector<HTMLElement>('.confirm-cancel')!.click();
    await settle();
    expect(t.client.sendRevokeFriendInvite).not.toHaveBeenCalled();
    button('revoke', 'a')!.click();
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await settle();
    expect(t.client.sendRevokeFriendInvite).toHaveBeenCalledWith('a');
  });

  it('offers another try when it can\'t load, and frees the button after a refusal', () => {
    const t = open();
    t.refuse('Too fast.', 'rate_limited');
    expect(text()).toContain('Too fast.');
    document.querySelector<HTMLElement>('.guild-log-retry')!.click();
    expect(t.client.sendRequestFriendInvites).toHaveBeenCalledTimes(2);
    t.answer();
    button('make')!.click();
    t.refuse('Wait a bit.', 'friend_refused');
    expect(sending()).toBe(false);
  });

  it('asks again after a reconnect and when the friends list changes, and lets go on close', () => {
    const t = open();
    t.answer();
    button('make')!.click();
    t.connection(false);
    expect(sending()).toBe(false);
    t.connection(true);
    t.friends(['bob']);
    t.friends(['bob']);
    expect(t.client.sendRequestFriendInvites).toHaveBeenCalledTimes(3);
    document.querySelector<HTMLElement>('.player-options-close')!.click();
    expect(t.listening()).toBe(0);
  });
});
