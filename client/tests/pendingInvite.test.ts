import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRIEND_INVITE_TTL_MS, VIEW_PARAM } from '@idle-party-rpg/shared';
import { captureInviteCode, forgetInviteCode, openedInvite, openedInviteAnswer, pendingInviteCode } from '../src/network/pendingInvite';

const CODE = 'abcdefghijklmnopqrstuv';

describe('an opened invite link', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { history.replaceState(null, '', '/'); });

  it('is kept, and only its code leaves the address', () => {
    history.replaceState(null, '', `/?invite=${CODE}&locale=en`);
    expect(captureInviteCode()).toBe(true);
    expect(window.location.search).toBe('?locale=en');
    expect(pendingInviteCode()).toBe(CODE);
  });

  it('survives a later visit without one, until it is forgotten', () => {
    history.replaceState(null, '', `/?invite=${CODE}`);
    captureInviteCode();
    expect(captureInviteCode()).toBe(true);
    expect(pendingInviteCode()).toBe(CODE);
    forgetInviteCode();
    expect(pendingInviteCode()).toBeUndefined();
    expect(captureInviteCode()).toBe(false);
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

  describe('once looked up', () => {
    const VALID = { valid: true, inviter: 'alice', inviteOnly: false } as const;
    const GONE = { valid: false, inviteOnly: false } as const;
    beforeEach(() => {
      history.replaceState(null, '', `/?invite=${CODE}`);
      captureInviteCode();
    });

    it.each([
      ['open', VALID, true], ['gone', GONE, false], ['not answered', null, true],
    ])('on the sign-in screen, %s: shows it and keeps only a code that may still work', async (_, answer, kept) => {
      expect(await openedInvite(async () => answer)).toEqual(answer);
      expect(pendingInviteCode()).toBe(kept ? CODE : undefined);
    });

    it.each([
      ['somebody else\'s', VALID, /^You already play\. Find alice under/, false],
      ['their own', { ...VALID, inviter: 'me' }, /^This is your own/, false],
      ['a dead one', GONE, /used or has run out/, false],
      ['one not answered', null, null, true],
    ])('for somebody who already plays, %s', async (_, answer, says, kept) => {
      const text = await openedInviteAnswer(() => 'me', async () => answer);
      if (says) expect(text).toMatch(says);
      else expect(text).toBeNull();
      expect(pendingInviteCode()).toBe(kept ? CODE : undefined);
    });

    it('is neither read, kept nor dropped while viewing another player', async () => {
      const lookUp = vi.fn(async () => GONE);
      history.replaceState(null, '', `/?${VIEW_PARAM}=v1&invite=${'z'.repeat(22)}`);
      captureInviteCode();
      expect(await openedInvite(lookUp)).toBeNull();
      expect(await openedInviteAnswer(() => 'me', lookUp)).toBeNull();
      expect(lookUp).not.toHaveBeenCalled();
      history.replaceState(null, '', '/');
      expect(pendingInviteCode()).toBe(CODE);
    });
  });

  it('asks nobody without a link', async () => {
    const lookUp = vi.fn(async () => null);
    expect(await openedInvite(lookUp)).toBeNull();
    expect(await openedInviteAnswer(() => 'me', lookUp)).toBeNull();
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('ignores damaged storage', () => {
    localStorage.setItem('friendInvite', '{nope');
    expect(pendingInviteCode()).toBeUndefined();
  });
});
