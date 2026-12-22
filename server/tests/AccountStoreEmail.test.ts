import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountStore } from '../src/auth/AccountStore.js';

describe('AccountStore email state', () => {
  let store: AccountStore;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    store = new AccountStore();
    vi.spyOn(store, 'save').mockResolvedValue();
    await store.createAccount('Bob@example.test');
    await store.setUsername('bob@example.test', 'bob');
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('gives an account one random mail id that outlives a rename', async () => {
    const account = store.findByUsername('bob')!;
    const id = await store.mailIdFor(account);
    await store.setUsername('bob@example.test', 'robert');
    expect(await store.mailIdFor(account)).toBe(id);
    expect(id).toMatch(/^[\w-]{36}$/);
    expect(store.findByMailId(id)).toBe(account);
    expect(store.findByMailId('undefined')).toBeNull();
  });

  it.each(['__proto__', 'constructor', 'hasOwnProperty'])('has no account named %s, and changes nothing for one', async email => {
    expect(store.findByEmail(email)).toBeNull();
    expect(await store.setThemeAuthor(email, true)).toBe(false);
    await store.setRole(email, 'superadmin');
    await store.setDeactivated(email, true);
    expect(({} as Record<string, unknown>).themeAuthor).toBeUndefined();
    expect(({} as Record<string, unknown>).role).toBeUndefined();
    expect(store.findByEmail('bob@example.test')).not.toHaveProperty('role');
    expect(store.getAllAccounts()).toHaveLength(1);
  });

  it('notes and clears a problem, and never stops sign-in for it', async () => {
    expect(await store.setEmailProblem('BOB@example.test', 'bounce')).toBe(true);
    expect(store.findByEmail('bob@example.test')).toMatchObject({ emailProblem: { kind: 'bounce' } });
    expect(store.isDeactivated('bob@example.test')).toBe(false);
    await store.clearEmailProblem('bob@example.test');
    expect(store.findByEmail('bob@example.test')).not.toHaveProperty('emailProblem');
    expect(await store.setEmailProblem('nobody@example.test', 'bounce')).toBe(false);
  });
});
