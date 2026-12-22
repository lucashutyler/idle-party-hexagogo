import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GiftCodeSetView } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { giftCodeListHtml, mostGivenText } from '../src/admin/components/GiftCodes';
import { GiftsTab } from '../src/admin/tabs/GiftsTab';
import { dismissTop } from '../src/ui/ModalStack';
import { initNavigation } from '../src/ui/navigate';
import { openRedeemCode } from '../src/ui/RedeemCodeWindow';
import { unnamedControls } from './accessibleNames';

const EVIL = '<img src=x>';
const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  initNavigation(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('redeem a code window', () => {
  const request = vi.fn();
  const redeem = (code: string) => {
    $<HTMLInputElement>('.redeem-code').value = code;
    $<HTMLFormElement>('.redeem-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  };
  const error = () => $('.redeem-error').textContent;

  beforeEach(() => {
    request.mockReset();
    vi.stubGlobal('fetch', request);
  });

  it('sends the code once, says what came and leads to the mailbox', async () => {
    const switchTo = vi.fn();
    const setSubTab = vi.fn();
    initNavigation({ getScreen: () => ({ setSubTab }) as never, switchTo, getActiveScreenId: () => 'settings', setActiveTab: () => {}, closeTransient: () => {} });
    request.mockResolvedValue(answer(200, { contents: { itemId: 'gem', quantity: 2, gold: 1500 }, itemName: EVIL }));
    openRedeemCode();
    expect(unnamedControls()).toEqual([]);
    redeem('summer');
    redeem('summer');
    await vi.waitFor(() => expect($('.redeem-done').textContent).toBe(`Sent to your mailbox: ${EVIL} ×2 and 1,500 gold.`));
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ code: 'summer' });
    expect(document.querySelector('.redeem-modal img')).toBeNull();
    expect($<HTMLInputElement>('.redeem-code').value).toBe('');
    expect(document.activeElement).toBe($('.redeem-mailbox'));

    $('.redeem-mailbox').click();
    expect(document.querySelector('.redeem-modal')).toBeNull();
    expect(switchTo).toHaveBeenCalledWith('items');
    expect(setSubTab).toHaveBeenCalledWith('gear');
  });

  it('says why not, keeps what was typed and lets the player try again', async () => {
    openRedeemCode();
    redeem(' - ');
    expect(error()).toBe('Type a code first.');
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(answer(409, { error: 'That code has been used up.' }));
    redeem('summer');
    await vi.waitFor(() => expect(error()).toBe('That code has been used up.'));
    expect($<HTMLInputElement>('.redeem-code').value).toBe('summer');
    expect($('.redeem-code').getAttribute('aria-invalid')).toBe('true');
    expect($('.redeem-error').getAttribute('role')).toBe('alert');

    request.mockRejectedValueOnce(new TypeError('offline'));
    redeem('summer');
    await vi.waitFor(() => expect(error()).toContain('Check your connection'));
    request.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    redeem('summer');
    await vi.waitFor(() => expect(error()).toContain('didn\'t go through'));
    request.mockResolvedValueOnce(answer(401, { error: 'Not authenticated' }));
    redeem('summer');
    await vi.waitFor(() => expect(error()).toContain('signed out'));
    expect($<HTMLElement>('.redeem-mailbox').hidden).toBe(true);
  });
});

describe('gift codes in the World Manager', () => {
  const set = (over: Partial<GiftCodeSetView> = {}): GiftCodeSetView => ({
    id: 'a', label: EVIL, by: EVIL, createdAt: 1, contents: { itemId: 'gem', quantity: 2, message: EVIL }, itemName: EVIL,
    codes: ['ONE', 'TWO'], usesPerCode: 1, expiresAt: 2, status: 'on', uses: [{ username: EVIL, code: 'ONE', at: 1 }], ...over,
  });

  it('escapes what it lists, and only offers to turn off what still works', () => {
    const html = giftCodeListHtml([set()], true, false);
    expect(html).not.toContain('<img');
    expect(html).toContain('1 of 2');
    expect(html).toContain('data-codes-off="a"');
    for (const status of ['off', 'ended'] as const) expect(giftCodeListHtml([set({ status })], true, false)).not.toContain('data-codes-off');
  });

  it('says the most that could be given out', () => {
    const contents = { itemId: 'gem', quantity: 2, gold: 1000 };
    expect(mostGivenText({ label: 'x', kind: 'batch', count: 500, contents, expiresAt: 1 }, 'Gem')).toBe('Up to 500 × Gem x2 and 1,000 gold. That is 1,000 Gem and 500,000 gold at most.');
    expect(mostGivenText({ label: 'x', kind: 'shared', uses: 0, contents, expiresAt: 1 })).toBe('');
    expect(mostGivenText({ label: 'x', kind: 'shared', uses: 5, contents: {}, expiresAt: 1 })).toBe('');
  });

  it('asks first, sends the form, and shows and turns off the new code', async () => {
    let sets: GiftCodeSetView[] = [];
    const posted: { url: string; body: object }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted.push({ url, body: JSON.parse(String(init.body)) });
        sets = [set({ label: 'Party', codes: ['SUMMER'], usesPerCode: 5, uses: [], status: url.endsWith('/off') ? 'off' : 'on' })];
        return answer(200, { set: sets[0] });
      }
      return answer(200, { guilds: [], zones: [], items: [{ id: 'gem', name: 'Gem', rarity: 'common' }], gifts: [], sets });
    }));
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    document.body.innerHTML = '<div id="admin-content"></div>';
    const root = $('#admin-content');
    const tab = new GiftsTab();
    const ctx = { rerenderTab: () => tab.render(root, ctx) } as unknown as AdminContext;
    const type = (selector: string, value: string) => {
      const field = $<HTMLInputElement>(selector);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    tab.render(root, ctx);
    await vi.waitFor(() => expect(root.textContent).toContain('No codes yet.'));
    await vi.waitFor(() => expect(root.querySelector('#gift-code-item [value="gem"]')).not.toBeNull());

    type('[data-gift-code="label"]', 'Party');
    type('[data-gift-code="code"]', 'summer');
    type('[data-gift-code="uses"]', '5');
    type('#gift-code-gold', '10');
    $('#gift-code-make').click();
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('50 gold at most'));
    expect(posted).toEqual([]);

    ask.mockReturnValue(true);
    $('#gift-code-make').click();
    await vi.waitFor(() => expect(root.textContent).toContain('Made SUMMER.'));
    expect(posted[0]).toMatchObject({ url: '/api/admin/gift-codes', body: { label: 'Party', kind: 'shared', code: 'summer', uses: 5, contents: { gold: 10 }, expiresAt: expect.any(Number) } });
    expect(posted[0].body).not.toHaveProperty('startsAt');

    await vi.waitFor(() => expect(root.querySelector('[data-codes-off]')).not.toBeNull());
    $('[data-codes-off]').click();
    await vi.waitFor(() => expect(root.textContent).toContain('Turned off'));
    expect(posted[1].url).toBe('/api/admin/gift-codes/a/off');
  });
});
