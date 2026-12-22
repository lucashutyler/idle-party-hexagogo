import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FRIEND_INVITE_CODE, FRIEND_INVITE_SLOTS, FRIEND_INVITE_TTL_MS } from '@idle-party-rpg/shared';
import type { Account } from '../src/auth/AccountStore.js';
import { FriendInvites, INVITE_LINKS_USED_UP, INVITE_LINK_NOT_FOUND } from '../src/game/social/FriendInvites.js';
import { JsonFriendInviteStore } from '../src/game/social/FriendInviteStore.js';
import type { FriendInvite, FriendInviteStore } from '../src/game/social/FriendInviteStore.js';

const ANN = 'ann@example.test';
const newcomer = (name: string) => ({ email: `${name}@example.test`, username: null });

describe('friend invite links', () => {
  let now: number;
  let saved: FriendInvite[];
  let store: FriendInviteStore & { save: ReturnType<typeof vi.fn> };
  let accounts: Record<string, Account>;
  let invites: FriendInvites;

  const makeService = () => new FriendInvites({
    store, now: () => now, appUrl: 'https://game.example.test//',
    accounts: { findByEmail: email => accounts[email.toLowerCase()] ?? null },
  });
  const links = (email = ANN) => invites.view(email).links;
  const makeLink = async (email = ANN) => {
    expect(await invites.create(email)).toBeNull();
    const { id, url } = links(email).at(-1)!;
    return { id, code: new URL(url).searchParams.get('invite')! };
  };

  beforeEach(() => {
    now = 1_000_000;
    saved = [];
    store = { load: async () => structuredClone(saved), save: vi.fn(async (list: readonly FriendInvite[]) => { saved = structuredClone([...list]); }) };
    accounts = {
      [ANN]: { email: ANN, username: 'Ann' } as Account,
      'bob@example.test': { email: 'bob@example.test', username: 'Bob' } as Account,
    };
    invites = makeService();
  });

  it('makes a link for the game\'s own address with a code nobody can guess', async () => {
    await invites.create(ANN);
    const [link] = links();
    expect(link.url).toMatch(/^https:\/\/game\.example\.test\/\?invite=/);
    expect(new URL(link.url).searchParams.get('invite')).toMatch(FRIEND_INVITE_CODE);
    expect(link.expiresAt - link.createdAt).toBe(FRIEND_INVITE_TTL_MS);
  });

  it('stops at the last slot, even for requests at the same moment, and frees one when a link is taken back or runs out', async () => {
    const answers = await Promise.all(Array.from({ length: FRIEND_INVITE_SLOTS + 2 }, () => invites.create(ANN)));
    expect(answers.filter(a => a === INVITE_LINKS_USED_UP)).toHaveLength(2);
    expect(invites.view(ANN).left).toBe(0);
    expect(invites.view('bob@example.test').left).toBe(FRIEND_INVITE_SLOTS);
    expect(await invites.revoke(ANN, links()[0].id)).toBeNull();
    expect(invites.view(ANN).left).toBe(1);
    now += FRIEND_INVITE_TTL_MS;
    expect(invites.view(ANN)).toMatchObject({ links: [], left: FRIEND_INVITE_SLOTS });
  });

  it('keeps a used slot used', async () => {
    const { code } = await makeLink();
    await invites.redeem(code, newcomer('cat'));
    now += FRIEND_INVITE_TTL_MS * 5;
    expect(invites.view(ANN)).toMatchObject({ links: [], used: [{ usedAt: 1_000_000 }], left: FRIEND_INVITE_SLOTS - 1 });
  });

  it('takes back only the player\'s own unused link', async () => {
    const open = await makeLink();
    expect(await invites.revoke('bob@example.test', open.id)).toBe(INVITE_LINK_NOT_FOUND);
    expect(invites.lookup(open.code)?.username).toBe('Ann');
    expect(await invites.revoke(ANN, open.id)).toBeNull();
    expect(invites.lookup(open.code)).toBeNull();
    const used = await makeLink();
    await invites.redeem(used.code, newcomer('cat'));
    expect(await invites.revoke(ANN, used.id)).toBe(INVITE_LINK_NOT_FOUND);
  });

  it('lets one new player in, and the same one again until they have a name', async () => {
    const { code } = await makeLink();
    const results = await Promise.all([invites.redeem(code, newcomer('cat')), invites.redeem(code, newcomer('dan'))]);
    expect(results).toEqual([true, false]);
    expect(invites.lookup(code)).toBeNull();
    expect(invites.admits(code, { email: 'CAT@example.test', username: null })).toBe(true);
    expect(invites.admits(code, { email: 'cat@example.test', username: 'Cat' })).toBe(false);
    expect(invites.admits(code, newcomer('dan'))).toBe(false);
    now += FRIEND_INVITE_TTL_MS;
    expect(invites.admits(code, newcomer('cat'))).toBe(false);
  });

  it('refuses a player with a name, a second link and an unknown code', async () => {
    const first = await makeLink();
    const second = await makeLink();
    expect(await invites.redeem(first.code, { email: 'bob@example.test', username: 'Bob' })).toBe(false);
    expect(await invites.redeem(first.code, newcomer('cat'))).toBe(true);
    expect(await invites.redeem(second.code, newcomer('cat'))).toBe(false);
    expect(invites.admits('nope', newcomer('dan'))).toBe(false);
    expect(invites.lookup(second.code)?.username).toBe('Ann');
  });

  it('closes the links of a suspended inviter', async () => {
    const { code } = await makeLink();
    accounts[ANN].deactivated = true;
    expect(invites.lookup(code)).toBeNull();
    expect(invites.admits(code, newcomer('cat'))).toBe(false);
  });

  it('leaves the link open when the step before the save or the save itself fails', async () => {
    const { code } = await makeLink();
    await expect(invites.redeem(code, newcomer('cat'), async () => { throw new Error('list'); })).rejects.toThrow('list');
    expect(invites.lookup(code)?.username).toBe('Ann');
    store.save.mockRejectedValueOnce(new Error('disk'));
    await expect(invites.redeem(code, newcomer('cat'))).rejects.toThrow('disk');
    expect(invites.lookup(code)?.username).toBe('Ann');
    store.save.mockRejectedValueOnce(new Error('disk'));
    await expect(invites.create(ANN)).rejects.toThrow('disk');
    expect(links()).toHaveLength(1);
  });

  it('comes back after a restart, with who came by it', async () => {
    const { code } = await makeLink();
    await invites.redeem(code, newcomer('cat'));
    await makeLink();
    invites = makeService();
    await invites.load();
    expect(links()).toHaveLength(1);
    expect(invites.unsettled()).toHaveLength(1);
    expect([...invites.inviterEmails()]).toEqual([['cat@example.test', ANN]]);
    invites.settle(invites.unsettled()[0]);
    await invites.flush();
    expect(invites.unsettled()).toEqual([]);
    expect(saved.find(i => i.inviteeEmail)!.settledAt).toBe(now);
  });

  it('moves a damaged file aside and starts empty', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Files set aside are named by the millisecond.
    vi.spyOn(Date, 'now').mockImplementation(() => ++now);
    const dir = await mkdtemp(path.join(tmpdir(), 'friend-invites-'));
    try {
      const file = path.join(dir, 'invites.json');
      const onDisk = new JsonFriendInviteStore(file);
      expect(await onDisk.load()).toEqual([]);
      for (const damaged of ['{"half', '[{"id":1}]']) {
        await writeFile(file, damaged);
        expect(await onDisk.load()).toEqual([]);
        expect(await readdir(dir)).not.toContain('invites.json');
      }
      expect(await readdir(dir)).toHaveLength(2);
      const invite: FriendInvite = { id: 'i', code: 'c', inviterEmail: ANN, createdAt: 1, expiresAt: 2 };
      await onDisk.save([invite]);
      expect(await onDisk.load()).toEqual([invite]);
    } finally {
      await rm(dir, { recursive: true, force: true });
      vi.restoreAllMocks();
    }
  });
});
