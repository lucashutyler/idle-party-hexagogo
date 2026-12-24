import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminContext } from '../src/admin/AdminContext';
import { WorldsTab, awayStatusText, linkStatusText } from '../src/admin/tabs/WorldsTab';
import type { WorldLinkView, WorldsOverview } from '../src/admin/tabs/WorldsTab';

const LINK: WorldLinkView = { id: 'west', name: 'West <b>', url: 'https://west.example', state: 'open', playersOnline: 3, guests: 1 };
const VIEW: WorldsOverview = {
  self: { id: 'east', name: 'Eastmarch' }, guestLimit: 100, links: [LINK], refused: ['Cy.west'], damagedFiles: [],
  guests: [{ id: '1', name: 'Bea.west', worldId: 'west', state: 'here', startedAt: 1, lastConnectedAt: 2 }],
  away: [
    { id: '2', name: 'Ann', worldId: 'west', state: 'away', startedAt: 1, closing: false, canEnd: false },
    { id: '3', name: 'Dan', worldId: 'gone', state: 'away', startedAt: 1, closing: false, canEnd: true },
  ],
};

const sent: { url: string; body: unknown }[] = [];
let tab: WorldsTab;
async function show(view: WorldsOverview, answer: { ok: boolean; body: unknown } = { ok: true, body: { success: true } }): Promise<HTMLElement> {
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => view };
    sent.push({ url, body: JSON.parse(String(init.body)) as unknown });
    return { ok: answer.ok, status: answer.ok ? 200 : 409, json: async () => answer.body };
  }));
  const page = document.body.appendChild(document.createElement('div'));
  tab = new WorldsTab();
  tab.render(page, {} as AdminContext);
  await vi.waitFor(() => expect(page.textContent).not.toContain('Loading...'));
  return page;
}
const press = (page: HTMLElement, act: string, name: string) => page.querySelector<HTMLButtonElement>(`[data-act="${act}"][data-name="${name}"]`)!.click();

afterEach(() => {
  tab?.cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('the Worlds page', () => {
  it('says why a link is open or closed', () => {
    expect(linkStatusText(LINK)).toBe('Open');
    expect(linkStatusText({ ...LINK, full: true })).toContain('no room for more guests');
    expect(linkStatusText({ ...LINK, state: 'other_content', differing: ['Items', 'Shops'] })).toBe('Closed: Items and Shops differ');
    expect(linkStatusText({ ...LINK, state: 'other_content', differing: ['Items'] })).toBe('Closed: Items differs');
    expect(linkStatusText({ ...LINK, state: 'other_game', gameVersion: '2026.1.1.1' })).toBe('Closed: West <b> runs game update 2026.1.1.1');
    expect(linkStatusText({ ...LINK, silentSince: 5 })).toMatch(/^Not answering since /);
  });

  it('tells a stuck visit from a finished one', () => {
    const visit = VIEW.away[0];
    expect(awayStatusText(visit)).toBe('Away, no copy since they left');
    expect(awayStatusText({ ...visit, callBack: true, checkpointAt: 5 })).toMatch(/^Called back, last copy /);
    expect(awayStatusText({ ...visit, state: 'home', closing: true })).toContain('hasn\'t confirmed yet');
  });

  it('sends guests home, allows them again and calls players back', async () => {
    const page = await show(VIEW);
    vi.stubGlobal('confirm', vi.fn(() => true));
    expect(page.textContent).toContain('West <b>');
    press(page, 'send-home', 'Bea.west');
    press(page, 'refuse', 'Bea.west');
    press(page, 'allow', 'Cy.west');
    press(page, 'call-back', 'Ann');
    press(page, 'end', 'Dan');
    await vi.waitFor(() => expect(sent).toHaveLength(5));
    expect(sent.map(({ url, body }) => [url.replace('/api/admin/worlds/', ''), body])).toEqual([
      ['guests/send-home', { name: 'Bea.west' }], ['guests/send-home', { name: 'Bea.west', refuse: true }], ['guests/allow', { name: 'Cy.west' }],
      ['away/call-back', { name: 'Ann' }], ['away/end', { name: 'Dan' }],
    ]);
    expect(page.querySelector('[data-act="end"][data-name="Ann"]')).toBeNull();
  });

  it('asks before what can\'t be undone, and shows a refusal', async () => {
    const page = await show(VIEW, { ok: false, body: { error: 'Bea.west isn\'t a guest here.' } });
    vi.stubGlobal('confirm', vi.fn(() => false));
    press(page, 'end', 'Dan');
    press(page, 'refuse', 'Bea.west');
    expect(sent).toEqual([]);
    press(page, 'send-home', 'Bea.west');
    await vi.waitFor(() => expect(page.querySelector('.worlds-notice')!.textContent).toBe('Bea.west isn\'t a guest here.'));
  });

  it('shows what is wrong with the settings and with stored characters', async () => {
    const page = await show({ ...VIEW, links: [], self: null, guests: [], away: [], refused: [], problem: 'WORLD_ID must be 1 to 8.', damagedFiles: ['x.json'] });
    expect(page.textContent).toContain('Links are off. WORLD_ID must be 1 to 8.');
    expect(page.textContent).toContain('x.json');
    expect(page.textContent).toContain('Nobody is away.');
  });
});
