import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildEventInfo, GuildInfo, ItemDefinition, ServerGuildAchievementsMessage, ServerGuildBankMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { DEFAULT_GUILD_BANK_LIMITS } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { bagRows, bankLeftText, bankLogText, openGuildBank, openGuildBankLimits } from '../src/ui/GuildBankWindow';
import { guildAchievementsHtml, openGuildAchievements } from '../src/ui/GuildAchievementsWindow';
import { canCancelGuildEvent, defaultEventStart, guildEventHtml, localDateTimeValue, openGuildEventForm, unansweredGuildEvents } from '../src/ui/guildEvents';
import { dismissTop } from '../src/ui/ModalStack';

const item = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: `Test ${id}`, rarity: 'common', value: 1, ...extra });
const DEFS = { gem: item('gem'), ring: item('ring', { rarity: 'epic', equipSlot: 'ring' }), key: item('key') };
const GUILD: GuildInfo = { id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1 };
const EVENT: GuildEventInfo = { id: 'e1', title: 'Raid <night>', startsAt: 5_000, createdBy: 'bob', replies: [{ username: 'bob', answer: 'going' }] };

function fakeClient() {
  const listeners = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const banks = new Set<(message: ServerGuildBankMessage) => void>();
  const achievements = new Set<(message: ServerGuildAchievementsMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const stateWith = (social: object = {}) => ({
    username: 'alice',
    itemDefinitions: DEFS,
    character: { gold: 500, inventory: { gem: 7, ring: 1, key: 1 }, equipment: {}, questKeptItemIds: ['key'], loadouts: [] },
    social: { guild: GUILD, guildMembers: [{ username: 'alice', role: 'leader', joinedAt: 1 }], ...social },
  }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(),
    subscribe: on(listeners),
    onServerError: on(errors),
    onGuildBank: on(banks),
    onGuildAchievements: on(achievements),
    sendRequestGuildBank: vi.fn(() => true),
    sendGuildBankDeposit: vi.fn(() => true),
    sendGuildBankWithdraw: vi.fn(() => true),
    sendSetGuildBankLimits: vi.fn(() => true),
    sendRequestGuildAchievements: vi.fn(() => true),
    sendCreateGuildEvent: vi.fn(() => true),
  };
  return {
    client,
    game: client as unknown as GameClient,
    push: (social: object) => { client.lastState = stateWith(social); for (const l of [...listeners]) l(client.lastState); },
    refuse: (message: string) => { for (const l of [...errors]) l(message, 'guild_refused'); },
    bank: (over: Partial<ServerGuildBankMessage> = {}) => {
      for (const l of [...banks]) l({ type: 'guild_bank', guildId: 'g1', rev: 0, gold: 40, items: [{ itemId: 'gem', quantity: 9 }], itemDefinitions: DEFS, left: { items: 5, gold: 500 }, ...over });
    },
    listening: () => listeners.size + errors.size + banks.size + achievements.size,
  };
}

const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const type = (value: string) => {
  one<HTMLInputElement>('.guild-form [name="amount"]').value = value;
  one('.guild-form form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
};
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  expect(document.querySelector('form[role]')).toBeNull();
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('guild bank window', () => {
  it('takes an amount from the bank, once, and shows what the server says is left', async () => {
    const t = fakeClient();
    openGuildBank(t.game);
    expect(t.client.sendRequestGuildBank).toHaveBeenCalledWith('g1', false);
    t.bank();
    expect(one('.guild-log-body').textContent).toContain('Today you can still take 5 items and 500 gold.');
    one('.guild-bank-move[data-item-id="gem"]').click();
    type('6');
    expect(one('.guild-form-error').textContent).toBe('Type a whole number from 1 to 5.');
    type('5');
    await settled();
    expect(t.client.sendGuildBankWithdraw).toHaveBeenCalledWith('g1', 'gem', 5);
    expect(one<HTMLButtonElement>('.guild-bank-move[data-item-id="gem"]').disabled).toBe(true);
    t.bank({ rev: 1, items: [{ itemId: 'gem', quantity: 4 }], left: { items: 0, gold: 500 } });
    expect(one('.guild-bank-row:not(.guild-bank-gold)').textContent).toContain('×4');
  });

  it('puts in from the bags, leaves quest items out and warns about good gear', async () => {
    const t = fakeClient();
    openGuildBank(t.game);
    t.bank();
    one('[data-bank-tab="bags"]').click();
    expect(one('.guild-bank-move[data-item-id="key"]')).toBeNull();
    one('.guild-bank-move[data-item-id="ring"]').click();
    expect(one('.guild-form .confirm-note').textContent).toContain('Epic.');
    expect(one('.guild-form .confirm-note').dataset.danger).toBe('1');
    type('1');
    await settled();
    expect(t.client.sendGuildBankDeposit).toHaveBeenCalledWith('g1', 'ring', 1);
    t.refuse('No.');
    one('.guild-bank-move[data-gold]').click();
    type('500');
    await settled();
    expect(t.client.sendGuildBankDeposit).toHaveBeenLastCalledWith('g1', null, 500);
  });

  it('asks again when someone else changes the bank, and closes when the guild is gone', async () => {
    const t = fakeClient();
    openGuildBank(t.game);
    t.bank();
    t.push({ guildBankRev: 2 });
    t.push({ guildBankRev: 3 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.client.sendRequestGuildBank).toHaveBeenCalledTimes(2);
    t.push({ guild: null });
    expect(one('.guild-bank-modal')).toBeNull();
    expect(t.listening()).toBe(0);
  });

  it('shows why it could not load', () => {
    const t = fakeClient();
    openGuildBank(t.game);
    t.refuse('Wait a moment.');
    expect(one('.guild-log-body').textContent).toContain('Wait a moment.');
    one('.guild-log-retry').click();
    expect(t.client.sendRequestGuildBank).toHaveBeenCalledTimes(2);
  });

  it('asks for the history when it is opened', async () => {
    const t = fakeClient();
    openGuildBank(t.game);
    t.bank();
    one('[data-bank-tab="log"]').click();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.client.sendRequestGuildBank).toHaveBeenLastCalledWith('g1', true);
    t.bank({ log: [{ at: 1, kind: 'withdraw', actor: 'bob', itemId: 'gem', itemName: '<b>Gem', amount: 2 }] });
    expect(one('.guild-log-body').textContent).toContain('bob took <b>Gem ×2.');
  });

  it('offers another try when the history is refused', async () => {
    const t = fakeClient();
    openGuildBank(t.game);
    t.bank();
    one('[data-bank-tab="log"]').click();
    await vi.advanceTimersByTimeAsync(2_000);
    t.refuse('Wait a moment.');
    expect(one('.guild-log-body').textContent).toContain('Wait a moment.');
    one('.guild-log-retry').click();
    expect(t.client.sendRequestGuildBank).toHaveBeenLastCalledWith('g1', true);
  });

  it('words limits and entries', () => {
    expect(bankLeftText({ items: null, gold: null })).toBe('You can take as much as you like.');
    expect(bankLeftText({ items: 0, gold: 0 })).toBe('You can\'t take anything more today.');
    expect(bankLeftText({ items: 1, gold: null })).toBe('Today you can still take 1 item and any amount of gold.');
    expect(bankLogText({ at: 1, kind: 'deposit', actor: 'bob', amount: 5 })).toBe('bob put in 5 gold.');
    expect(bankLogText({ at: 1, kind: 'to_hall', actor: 'bob', amount: 500 })).toBe('bob spent 500 gold on the guild hall.');
    expect(bankLogText({ at: 1, kind: 'to_hall', actor: 'bob', itemId: 'rug', itemName: 'Rug', amount: 1 })).toMatch(/^bob put .*Rug.* in the guild hall\.$/);
    expect(bankLogText({ at: 1, kind: 'from_hall', actor: 'bob', itemId: 'rug', itemName: 'Rug', amount: 1 })).toBe('bob moved Rug ×1 back from the guild hall.');
    expect(bagRows(fakeClient().client.lastState).map(r => r.itemId)).toEqual(['gem', 'ring']);
  });

  it('sends every limit, with an empty field as none', () => {
    const t = fakeClient();
    openGuildBankLimits(t.game);
    const save = () => one('.guild-form form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    one<HTMLInputElement>('[name="member-items"]').value = 'lots';
    save();
    expect(one('.guild-form-error').textContent).toContain('whole numbers');
    one<HTMLInputElement>('[name="member-items"]').value = '';
    save();
    const limits = { ...DEFAULT_GUILD_BANK_LIMITS, member: { items: null, gold: 500 } };
    expect(t.client.sendSetGuildBankLimits).toHaveBeenCalledWith(limits);
    t.push({ guild: { ...GUILD, bankLimits: limits } });
    expect(one('.guild-form')).toBeNull();
  });
});

describe('guild achievements window', () => {
  it('shows progress, and the day one was earned', () => {
    const t = fakeClient();
    openGuildAchievements(t.game);
    expect(t.client.sendRequestGuildAchievements).toHaveBeenCalled();
    document.body.innerHTML = guildAchievementsHtml([{ id: 'kills_1000', progress: 1_500, goal: 1_000, earnedAt: 86_400_000 }, { id: 'kills_10000', progress: 1_500, goal: 10_000 }, { id: 'dungeons_all', progress: 0, goal: 0 }]);
    const rows = [...document.querySelectorAll('.guild-achievement')].map(r => r.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Earned');
    expect(rows[1]).toContain('1,500 / 10,000');
  });
});

describe('guild events', () => {
  it('escape the name and mark the player\'s own answer', () => {
    document.body.innerHTML = guildEventHtml(EVENT, { self: 'bob', canCancel: false, now: 1 });
    expect(one('.guild-event-title').textContent).toBe('Raid <night>');
    expect(one('[data-answer="going"]').getAttribute('aria-pressed')).toBe('true');
    expect(one('.guild-event-cancel')).toBeNull();
    expect(one('.guild-event-replies').textContent).toBe('Going (1): bob');
  });

  it('count as waiting until they are answered or begin', () => {
    const social = { guildEvents: [EVENT] } as never;
    expect(unansweredGuildEvents(social, 'alice', 1)).toBe(1);
    expect(unansweredGuildEvents(social, 'bob', 1)).toBe(0);
    expect(unansweredGuildEvents(social, 'alice', 5_000)).toBe(0);
  });

  it('can be cancelled by the planner and by those above them', () => {
    const members = [{ username: 'bob', role: 'officer' as const, joinedAt: 1 }];
    expect(canCancelGuildEvent(GUILD, 'recruit', 'bob', members, EVENT)).toBe(true);
    expect(canCancelGuildEvent(GUILD, 'officer', 'oz', members, EVENT)).toBe(false);
    expect(canCancelGuildEvent(GUILD, 'officer', 'oz', [], EVENT)).toBe(true);
    expect(canCancelGuildEvent(GUILD, 'leader', 'alice', members, EVENT)).toBe(true);
    expect(canCancelGuildEvent(GUILD, 'member', 'mo', [], EVENT)).toBe(false);
  });

  it('start by default at a full hour that leaves time for the reminder', () => {
    const at = (hour: number, minute: number): number => new Date(2027, 0, 2, hour, minute).getTime();
    expect(defaultEventStart(at(20, 30))).toBe(at(21, 0));
    expect(defaultEventStart(at(20, 56))).toBe(at(22, 0));
  });

  it('are planned in local time and the form closes once the guild shows it', () => {
    const t = fakeClient();
    openGuildEventForm(t.game, [{ id: 'crypt', name: 'Crypt' }]);
    const startsAt = new Date(2027, 0, 2, 20, 30).getTime();
    one<HTMLInputElement>('[name="title"]').value = ' Raid ';
    one<HTMLInputElement>('[name="startsAt"]').value = localDateTimeValue(startsAt);
    one<HTMLSelectElement>('[name="dungeonId"]').value = 'crypt';
    one('.guild-form form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(t.client.sendCreateGuildEvent).toHaveBeenCalledWith('Raid', startsAt, 'crypt');
    t.push({ guildEvents: [{ ...EVENT, title: 'Raid', startsAt, createdBy: 'alice' }] });
    expect(one('.guild-form')).toBeNull();
  });
});
