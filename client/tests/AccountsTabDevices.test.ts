import { afterEach, expect, it, vi } from 'vitest';
import type { SharedDeviceGroup } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { closeAllModals } from '../src/admin/components/Modal';
import { AccountsTab } from '../src/admin/tabs/AccountsTab';

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const account = (name: string) => ({ email: `${name}@x`, username: name, className: 'Knight', level: 2, createdAt: '2026-12-01T00:00:00Z', lastActiveAt: null, sessionHistory: [] });

afterEach(() => {
  closeAllModals();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('shows who invited an account and whom it invited', () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ groups: [], duplicates: {} }) })));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const accounts = [{ ...account('ann'), invitedBy: null }, { ...account('bob'), invitedBy: 'ann' }, { ...account('cat'), username: null, invitedBy: 'ann' }];
  new AccountsTab().render(container, { accounts, rerenderTab: () => {} } as unknown as AdminContext);
  const details = (email: string) => {
    closeAllModals();
    container.querySelector<HTMLElement>(`.account-detail-link[data-email="${email}"]`)!.click();
    return document.querySelector('.admin-detail-list')!.textContent;
  };
  expect(details('ann@x')).toContain('Invitedbob, cat@x');
  expect(details('ann@x')).not.toContain('Invited by');
  expect(details('bob@x')).toContain('Invited byann');
});

it('shows a player in another world as away, without what needs them here', () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ groups: [], duplicates: {} }) })));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const accounts = [{ ...account('ann'), away: true }, { ...account('bob'), away: false }];
  new AccountsTab().render(container, { accounts, isSuperAdmin: true, rerenderTab: () => {} } as unknown as AdminContext);
  const [ann, bob] = [...container.querySelectorAll('tbody tr')];
  expect(ann.textContent).toContain('In another world');
  expect(ann.textContent).toContain('Knight');
  expect(ann.querySelector('select')).toBeNull();
  expect(bob.textContent).not.toContain('In another world');
  expect(bob.querySelector('select')).not.toBeNull();
});

it('shows the current group after a save is refused because the group changed', async () => {
  let groups: SharedDeviceGroup[] = [{ emails: ['ann@x', 'bob@x'], review: null }];
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') return { ok: false, status: 409, json: async () => ({ error: 'Changed' }) };
    return { ok: true, status: 200, json: async () => (url.endsWith('/shared-devices') ? { groups } : { duplicates: {} }) };
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const tab = new AccountsTab();
  const ctx = { accounts: ['ann', 'bob', 'cat'].map(account), rerenderTab: () => tab.render(container, ctx) } as unknown as AdminContext;
  tab.render(container, ctx);
  await settle();
  const open = () => container.querySelector<HTMLElement>('.account-detail-link[data-email="ann@x"]')!.click();
  open();
  groups = [{ emails: ['ann@x', 'bob@x', 'cat@x'], review: null }];
  document.querySelector<HTMLElement>('[data-device-status="allowed"]')!.click();
  await settle();
  await settle();
  closeAllModals();
  open();
  expect(document.querySelector('.device-review')!.textContent).toContain('cat@x');
});
