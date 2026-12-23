import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldPlacesReport } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { NewPlayersTab } from '../src/admin/tabs/NewPlayersTab';
import { unnamedControls } from './accessibleNames';

const OPEN: WorldPlacesReport = { taken: 640, characters: 1870, cap: 1000, full: false, settings: { playerCap: 1000, activeDays: 30 }, inviteOnly: false };
let report: WorldPlacesReport;
let emails: string[];
let sent: { method: string; url: string; body: unknown }[];
let root: HTMLElement;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const q = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;

async function open(isSuperAdmin = true): Promise<void> {
  new NewPlayersTab().render(root, { me: { isSuperAdmin } } as unknown as AdminContext);
  await settle();
}

beforeEach(() => {
  report = structuredClone(OPEN);
  emails = ['<b>@x.test'];
  sent = [];
  root = document.body.appendChild(document.createElement('div'));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method) sent.push({ method: init.method, url, body });
    if (init?.method === 'POST') emails.push(body.email);
    if (init?.method === 'PUT') report = { ...report, settings: body, cap: body.playerCap, full: true };
    return { ok: true, status: 200, json: async () => (url.includes('invite-list') ? { inviteOnly: false, emails } : report) };
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('New players tab', () => {
  it('shows how full the world is and who is on the list', async () => {
    await open();
    expect(q('[data-places]').textContent).toContain('640 of 1,000 places taken');
    expect(q('[data-places]').textContent).toContain('1,870 characters in all; 1,230 weren\'t here in the last 30 days');
    expect(q<HTMLProgressElement>('progress').value).toBe(640);
    expect(q('[data-invites-why]').textContent).toContain('Anyone can start playing while there is room');
    expect(q('table').textContent).toContain('<b>@x.test');
    expect(unnamedControls()).toEqual([]);
  });

  it('saves a limit, keeping what is typed in the invite field', async () => {
    await open();
    q<HTMLInputElement>('#invite-email-input').value = 'half@typed';
    q<HTMLInputElement>('[name="playerCap"]').value = '600';
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(sent).toEqual([{ method: 'PUT', url: '/api/admin/world-places', body: { playerCap: 600, activeDays: 30 } }]);
    expect(q('[data-places]').textContent).toContain('640 of 600 places taken');
    expect(q('[data-invites-why]').textContent).toContain('The world is full');
    expect(q('[data-limit] [role="status"]').textContent).toBe('Saved.');
    expect(q<HTMLInputElement>('#invite-email-input').value).toBe('half@typed');
  });

  it('takes an empty limit as none, and refuses one out of range without asking the server', async () => {
    await open();
    q<HTMLInputElement>('[name="playerCap"]').value = '0';
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(q('[role="alert"]').textContent).toContain('whole number');
    q<HTMLInputElement>('[name="activeDays"]').value = '';
    q<HTMLInputElement>('[name="playerCap"]').value = '';
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(q('[role="alert"]').textContent).toContain('days');
    expect(sent).toEqual([]);
    q<HTMLInputElement>('[name="activeDays"]').value = '7';
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(sent[0].body).toEqual({ playerCap: null, activeDays: 7 });
    expect(q('[data-places]').textContent).toContain('no limit');
    expect(root.querySelector('progress')).toBeNull();
  });

  it.each([['playerCap', 'most players'], ['activeDays', 'number of days']])('refuses text that is not a number in %s instead of reading it as empty', async (name, problem) => {
    await open();
    const input = q<HTMLInputElement>(`[name="${name}"]`);
    input.value = '';
    Object.defineProperty(input, 'validity', { value: { badInput: true } });
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(q('[role="alert"]').textContent).toContain(problem);
    expect(q('[data-limit] [role="status"]').textContent).toBe('');
    expect(sent).toEqual([]);
  });

  it('only shows the limit to a plain admin, who can still invite', async () => {
    await open(false);
    expect(q<HTMLInputElement>('[name="playerCap"]').disabled).toBe(true);
    expect(root.querySelector('[data-limit] button')).toBeNull();
    q<HTMLInputElement>('#invite-email-input').value = 'pal@x.test';
    q('#invite-add-btn').click();
    await settle();
    expect(q('table').textContent).toContain('pal@x.test');
  });

  it('says what the list is for on an invite-only server', async () => {
    report = { ...OPEN, inviteOnly: true, full: true };
    await open();
    expect(q('[data-invites-why]').textContent).toContain('invite-only');
  });
});
