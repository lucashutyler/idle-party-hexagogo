import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildPerkView, ServerGuildProgressMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { openGuildManage } from '../src/ui/GuildManageWindow';
import { openGuildProgress } from '../src/ui/GuildProgressWindow';
import { dismissTop } from '../src/ui/ModalStack';

const perk = (id: string, over: Partial<GuildPerkView> = {}): GuildPerkView =>
  ({ id, name: `Perk ${id}`, description: 'More room.', level: 2, cost: 1, effect: { kind: 'bank_slots', amount: 10 }, ...over });
const PROGRESS: ServerGuildProgressMessage = {
  type: 'guild_progress', guildId: 'g1', level: 2, xp: 150, from: 100, next: 300, points: 2, earnedToday: 20, memberDailyCap: 200,
  perks: [perk('a'), perk('b', { level: 3, needs: ['Needs guild level 3', 'Needs Perk a'] }), perk('c', { owned: true })],
};

function fakeClient(username = 'alice') {
  const states = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const replies = new Set<(message: ServerGuildProgressMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const stateWith = (social: object = {}) => ({ username, social: { guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1 }, guildMembers: [], guildLevel: 2, ...social } }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(),
    subscribe: on(states),
    onServerError: on(errors),
    onGuildProgress: on(replies),
    sendRequestGuildProgress: vi.fn(() => true),
    sendBuyGuildPerk: vi.fn(() => true),
  };
  return {
    client,
    game: client as unknown as GameClient,
    push: (social: object) => { client.lastState = stateWith(social); for (const l of [...states]) l(client.lastState); },
    refuse: (message: string) => { for (const l of [...errors]) l(message, 'guild_refused'); },
    answer: (over: Partial<ServerGuildProgressMessage> = {}) => { for (const l of [...replies]) l({ ...PROGRESS, ...over }); },
    listening: () => states.size + errors.size + replies.size,
  };
}

const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';
const buyButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.guild-perk-buy')];
const buy = async (): Promise<void> => {
  buyButtons()[0]!.click();
  document.querySelector<HTMLElement>('.confirm-ok')!.click();
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the level and perks window', () => {
  it('shows how far the next level is, and each perk\'s state', () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    expect(text('.guild-log-body')).toContain('Loading');
    t.answer({ guildId: 'other', level: 9 });
    expect(text('.guild-log-body')).toContain('Loading');
    t.answer();
    expect(text('.guild-level')).toContain('50 / 200 XP. 150 more for level 3.');
    expect(document.querySelector<HTMLElement>('.guild-achievement-bar span')!.style.width).toBe('25%');
    expect([...document.querySelectorAll('.guild-perk-state')].map(el => el.textContent)).toEqual(['Buy for 1 point', 'Owned', 'Costs 1 point · Needs guild level 3 · Needs Perk a']);
    expect(document.body.textContent).not.toMatch(/guild XP/i);
    t.answer({ next: null, earnedToday: 200, perks: [perk('a', { cost: 5, needs: ['Needs 5 points'] })] });
    expect(text('.guild-level')).toContain('highest level');
    expect(text('.guild-level')).toContain('all 200 XP');
    expect(text('.guild-perk-state')).toBe('Needs 5 points');
  });

  it('escapes what content says', () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    t.answer({ perks: [perk('a', { name: '<img>', description: '<img>', icon: '<b>' })] });
    expect(document.querySelector('.guild-perk img, .guild-perk b')).toBeNull();
  });

  it('buys once after a yes, and says so when it worked', async () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    t.answer();
    buyButtons()[0]!.click();
    document.querySelector<HTMLElement>('.confirm-cancel')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.client.sendBuyGuildPerk).not.toHaveBeenCalled();
    await buy();
    expect(t.client.sendBuyGuildPerk).toHaveBeenCalledWith('g1', 'a', 1);
    expect(buyButtons()[0]!.disabled).toBe(true);
    t.answer({ points: 1, perks: [perk('a', { owned: true })] });
    expect(text('.guild-perk-news')).toBe('Your guild now has Perk a.');
    expect(buyButtons()).toHaveLength(0);
  });

  it('sends the cost that was agreed to, not one that came in meanwhile', async () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    t.answer();
    buyButtons()[0]!.click();
    t.answer({ perks: [perk('a', { cost: 2 })] });
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.client.sendBuyGuildPerk).toHaveBeenCalledWith('g1', 'a', 1);
  });

  it('shows a refusal, which the answer after it leaves standing, and no answer at all', async () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    t.answer();
    await buy();
    t.refuse('That perk is gone.');
    t.answer();
    expect(text('.guild-bank-problem')).toBe('That perk is gone.');
    expect(text('.guild-perk-news')).toBe('');
    await buy();
    expect(text('.guild-bank-problem')).toBe('');
    vi.advanceTimersByTime(8000);
    expect(text('.guild-bank-problem')).toContain('No answer');
    expect(buyButtons()[0]!.disabled).toBe(false);
  });

  it('has no buy buttons for a member, nor for a leader who stepped down', () => {
    const t = fakeClient('bob');
    openGuildProgress(t.game);
    t.answer();
    expect(buyButtons()).toHaveLength(0);
    expect(text('.guild-perk-state')).toContain('Ready to buy');
    expect(text('.guild-log-body')).toContain('Your guild leader chooses the perks.');
    t.push({ guild: { id: 'g1', leaderUsername: 'bob' } });
    expect(buyButtons()).toHaveLength(1);
  });

  it('can try again, asks anew only when the level changes, and closes without a guild or levels', () => {
    const t = fakeClient();
    openGuildProgress(t.game);
    t.refuse('Wait a few seconds, then try again.');
    document.querySelector<HTMLElement>('.guild-log-retry')!.click();
    t.answer();
    t.push({});
    expect(t.client.sendRequestGuildProgress).toHaveBeenCalledTimes(2);
    t.push({ guildLevel: 3 });
    expect(t.client.sendRequestGuildProgress).toHaveBeenCalledTimes(3);
    t.push({ guildLevel: undefined });
    expect(document.querySelector('.guild-log-modal')).toBeNull();
    expect(t.listening()).toBe(0);
  });
});

describe('manage guild', () => {
  it('lists the leader\'s settings, follows the tag, and closes for someone who no longer leads', () => {
    const t = fakeClient();
    openGuildManage(t.game);
    expect([...document.querySelectorAll('.ui-row-title')].map(el => el.textContent)).toEqual(['Edit guild page', 'Set a tag', 'Rank settings', 'Bank limits', 'Guild finder', 'Alliance']);
    t.push({ guild: { id: 'g1', leaderUsername: 'alice', tag: 'LAN' } });
    expect(text('[data-manage="tag"]')).toContain('Change tag');
    document.querySelector<HTMLElement>('[data-manage="ranks"]')!.click();
    expect(document.querySelector('.guild-form')!.getAttribute('aria-label')).toBe('Rank settings');
    dismissTop();
    t.push({ guild: { id: 'g1', leaderUsername: 'bob' } });
    expect(document.querySelector('[data-manage]')).toBeNull();
    expect(t.listening()).toBe(0);
  });

  it('opens for the leader only', () => {
    openGuildManage(fakeClient('bob').game);
    expect(document.querySelector('[data-manage]')).toBeNull();
  });
});
