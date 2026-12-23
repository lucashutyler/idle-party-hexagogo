import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GiftBatchView, GiftPreview, PlayerInspection } from '@idle-party-rpg/shared';
import { emptyAudienceForm, toAudience } from '../src/admin/components/AudiencePicker';
import { inspectionHtml } from '../src/admin/components/PlayerInspector';
import type { AdminContext } from '../src/admin/AdminContext';
import { BroadcastTab, broadcastHistoryHtml, broadcastPreviewHtml } from '../src/admin/tabs/BroadcastTab';
import { GiftsTab, giftHistoryHtml, giftPreviewHtml } from '../src/admin/tabs/GiftsTab';

const EVIL = '<img src=x>';
const reach = { previewId: 'p', expiresAt: 1, audienceLabel: EVIL, count: 2, sample: [EVIL], unknownNames: [EVIL], unreachableNames: [EVIL] };

describe('audience form', () => {
  it('starts on nobody and builds only what was filled in', () => {
    const form = emptyAudienceForm();
    expect(toAudience(form)).toEqual({ kind: 'players', usernames: [] });
    expect(toAudience({ ...form, names: 'Anna, Bert\nCleo' })).toEqual({ kind: 'players', usernames: ['Anna', 'Bert', 'Cleo'] });
    expect(toAudience({ ...form, kind: 'filter', names: 'Anna', minLevel: '5', guildId: 'g1' })).toEqual({ kind: 'filter', minLevel: 5, guildId: 'g1' });
    expect(toAudience({ ...form, kind: 'everyone', minLevel: '5' })).toEqual({ kind: 'everyone' });
  });
});

describe('gift preview and history', () => {
  const preview = (extra: Partial<GiftPreview> = {}): GiftPreview => ({ ...reach, contents: { itemId: 'gem', quantity: 2, gold: 50, message: EVIL }, itemName: EVIL, ...extra });
  const sendButton = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector<HTMLButtonElement>('#gift-send-btn')!;
  };

  it('escapes names, labels and the message', () => {
    expect(giftPreviewHtml(preview(), false)).not.toContain('<img');
    const gift: GiftBatchView = { id: 'a', by: EVIL, createdAt: 1, audienceLabel: EVIL, contents: { gold: 1, message: EVIL }, status: 'sending', recipientCount: 2 };
    const html = giftHistoryHtml([gift], true);
    expect(html).not.toContain('<img');
    expect(html).toContain('data-continue="a"');
    expect(giftHistoryHtml([{ ...gift, status: 'sent', sentCount: 2 }], true)).not.toContain('data-continue');
  });

  it('holds the send button until the words are typed, and when nobody would get it', () => {
    expect(sendButton(giftPreviewHtml(preview(), false)).disabled).toBe(false);
    expect(sendButton(giftPreviewHtml(preview({ confirmation: 'SEND' }), false)).disabled).toBe(true);
    expect(document.querySelector('#gift-confirmation')).not.toBeNull();
    expect(sendButton(giftPreviewHtml(preview({ count: 0 }), false)).disabled).toBe(true);
  });
});

describe('broadcast preview and history', () => {
  it('escapes the text', () => {
    expect(broadcastPreviewHtml({ ...reach, text: EVIL, critical: true, channels: ['email'], optedIn: { email: 1 } }, false)).not.toContain('<img');
    expect(broadcastHistoryHtml([{ id: 'a', by: EVIL, createdAt: 1, audienceLabel: EVIL, text: EVIL, critical: false, channels: [], recipientCount: 1 }], true)).not.toContain('<img');
  });
});

describe('a preview that comes back after the form changed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['gifts', () => new GiftsTab(), '#gift-gold', '#gift-preview-btn', '#gift-send-btn', { ...reach, contents: { gold: 5 } }],
    ['broadcasts', () => new BroadcastTab(), '#broadcast-text', '#broadcast-preview-btn', '#broadcast-send-btn', { ...reach, text: '5', critical: false, channels: [], optedIn: {} }],
  ] as const)('is dropped in %s, and kept when nothing changed', async (_name, newTab, field, previewBtn, sendBtn, reply) => {
    let answerPreview = () => {};
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const ok = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (String(url).endsWith('/preview')) return new Promise<Response>(resolve => { answerPreview = () => resolve(ok(reply)); });
      return Promise.resolve(ok({ guilds: [], zones: [], items: [], channels: [], gifts: [], sets: [], broadcasts: [] }));
    }));
    document.body.innerHTML = '<div id="admin-content"></div>';
    const root = document.querySelector<HTMLElement>('#admin-content')!;
    const tab = newTab();
    const ctx = { rerenderTab: () => tab.render(root, ctx) } as unknown as AdminContext;
    const type = (value: string) => {
      const input = root.querySelector<HTMLInputElement>(field)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    tab.render(root, ctx);
    await vi.waitFor(() => expect(root.textContent).toContain('Nothing has been sent yet.'));

    type('5');
    root.querySelector<HTMLButtonElement>(previewBtn)!.click();
    type('6');
    answerPreview();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>(previewBtn)!.disabled).toBe(false));
    expect(root.querySelector(sendBtn)).toBeNull();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('Preview it again');

    root.querySelector<HTMLButtonElement>(previewBtn)!.click();
    answerPreview();
    await vi.waitFor(() => expect(root.querySelector(sendBtn)).not.toBeNull());
  });
});

describe('the channels of a broadcast', () => {
  it('are the ones the server has set up, and no others are asked for', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.body) {
        asked.push(String(init.body));
        return new Response('{"error":"No."}', { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ guilds: [], zones: [], items: [], channels: ['email', 'discord'], broadcasts: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    document.body.innerHTML = '<div id="admin-content"></div>';
    const root = document.querySelector<HTMLElement>('#admin-content')!;
    const tab = new BroadcastTab();
    const ctx = { rerenderTab: () => tab.render(root, ctx) } as unknown as AdminContext;
    tab.render(root, ctx);
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>('[data-channel]')];
    expect(root.textContent).not.toContain('Also send to players');
    await vi.waitFor(() => expect(boxes().map(box => box.dataset.channel)).toEqual(['email', 'discord']));
    expect(root.textContent).toContain('Also send to players');
    boxes()[1].click();
    root.querySelector<HTMLButtonElement>('#broadcast-preview-btn')!.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe('No.'));
    expect(asked).toHaveLength(1);
    expect(JSON.parse(asked[0]).channels).toEqual(['discord']);
    vi.unstubAllGlobals();
  });
});

describe('player inspector', () => {
  it('escapes content names and player names', () => {
    const ref = { id: 'x', name: EVIL };
    const player: PlayerInspection = {
      username: 'Anna', takenAt: 1, source: 'live', isOnline: true,
      character: { className: 'Knight', level: 1, xp: 0, gold: 5, craftLevel: 1, craftXp: 0 },
      equipment: [{ ...ref, slot: 'head' }], inventory: [{ ...ref, quantity: 1 }],
      skills: { equipped: [ref, null], priority: [ref] }, loadouts: [{ name: EVIL, equipment: [{ ...ref, slot: 'head' }], skills: [null] }],
      consumables: { belt: [ref], elixir: { ...ref, expiresAt: 1 } },
      position: { mapId: 'm', col: 0, row: 0, roomName: EVIL, zoneName: EVIL, roomsFound: 1 },
      party: { role: 'owner', members: [EVIL], henchmen: [ref], autoRun: false },
      guild: { ...ref, tag: 'LAN', rank: 'Member' },
      quests: { active: [{ ...ref, status: 'ready', progress: [1], acceptedAt: '' }], completed: [{ ...ref, completedAt: '2026-01-01' }] },
      crafting: [{ ...ref, targetItem: ref }], mailbox: [{ from: EVIL, item: ref, quantity: 1, gold: 5, sentAt: 1, staff: false }],
      codex: { monsters: 0, encounters: 0, items: 0, shops: 0, dungeons: 0 }, monsterKills: [{ ...ref, kills: 1 }],
      dungeon: { run: { ...ref, floor: 1 }, cleared: [ref] }, preferences: { autoRetreatBelowPct: 0 }, battleCount: 1,
    };
    const html = inspectionHtml(player);
    expect(html).not.toContain('<img');
    expect(html).toContain('Export JSON');
  });
});
