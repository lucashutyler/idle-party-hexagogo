import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FRIEND_INVITE_TTL_MS } from '@idle-party-rpg/shared';
import { captureInviteCode, forgetInviteCode, pendingInviteCode } from '../src/network/pendingInvite';

const CODE = 'abcdefghijklmnopqrstuv';

describe('an opened invite link', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { history.replaceState(null, '', '/'); });

  it('is kept, and only its code leaves the address', () => {
    history.replaceState(null, '', `/?invite=${CODE}&locale=en`);
    captureInviteCode();
    expect(window.location.search).toBe('?locale=en');
    expect(pendingInviteCode()).toBe(CODE);
  });

  it('survives a later visit without one, until it is forgotten', () => {
    history.replaceState(null, '', `/?invite=${CODE}`);
    captureInviteCode();
    captureInviteCode();
    expect(pendingInviteCode()).toBe(CODE);
    forgetInviteCode();
    expect(pendingInviteCode()).toBeUndefined();
  });

  it('is dropped after 14 days', () => {
    history.replaceState(null, '', `/?invite=${CODE}`);
    captureInviteCode(1000);
    expect(pendingInviteCode(1000 + FRIEND_INVITE_TTL_MS - 1)).toBe(CODE);
    expect(pendingInviteCode(1000 + FRIEND_INVITE_TTL_MS)).toBeUndefined();
    expect(localStorage.getItem('friendInvite')).toBeNull();
  });

  it.each(['', 'x'.repeat(101)])('ignores a code no server would take', (code) => {
    history.replaceState(null, '', `/?invite=${code}`);
    captureInviteCode();
    expect(window.location.search).toBe('');
    expect(pendingInviteCode()).toBeUndefined();
  });

  it('ignores damaged storage', () => {
    localStorage.setItem('friendInvite', '{nope');
    expect(pendingInviteCode()).toBeUndefined();
  });
});
