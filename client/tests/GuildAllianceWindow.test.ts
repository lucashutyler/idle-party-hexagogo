import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { offerTimeLeftText } from '../src/ui/guildAlliance';
import { openGuildAlliance } from '../src/ui/GuildAllianceWindow';
import { openGuildManage } from '../src/ui/GuildManageWindow';
import { dismissTop } from '../src/ui/ModalStack';

const HOUR = 60 * 60 * 1000;
const guild = (guildId: string, name: string, over: object = {}) => ({ guildId, name, tag: 'OWL', leaderUsername: 'olga', memberCount: 3, createdAt: Date.now(), ...over });
const ally = (over: object = {}) => ({ ...guild('g2', 'Owls'), id: 'a1', since: Date.now(), ...over });

function fakeClient(social: object = {}, username = 'alice') {
  const states = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const stateWith = (over: object) => ({ username, social: { guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1 }, guildMembers: [], ...over } }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(social),
    subscribe: on(states),
    onServerError: on(errors),
    sendOfferGuildAlliance: vi.fn(() => true),
    sendAnswerGuildAlliance: vi.fn(() => true),
    sendWithdrawGuildAlliance: vi.fn(() => true),
    sendEndGuildAlliance: vi.fn(() => true),
  };
  return {
    client,
    game: client as unknown as GameClient,
    push: (over: object) => { client.lastState = stateWith(over); for (const l of [...states]) l(client.lastState); },
    refuse: (message: string, code = 'guild_refused') => { for (const l of [...errors]) l(message, code); },
    listening: () => states.size + errors.size,
  };
}

const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() ?? '';
const news = () => text('.guild-perk-news');
const problem = () => text('.guild-bank-problem');
const button = (action: string) => document.querySelector<HTMLButtonElement>(`[data-alliance-action="${action}"]`)!;
const form = () => document.querySelector<HTMLFormElement>('.guild-alliance-form')!;
const offerTo = (target: string): void => {
  form().querySelector('input')!.value = target;
  form().dispatchEvent(new Event('submit', { cancelable: true }));
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the alliance window', () => {
  it('sends one offer at a time and says where it went', () => {
    const t = fakeClient();
    openGuildAlliance(t.game);
    offerTo('  ');
    expect(problem()).toBe('Type the other guild\'s name or tag.');
    offerTo(' [OWL] ');
    offerTo('Ravens');
    expect(t.client.sendOfferGuildAlliance.mock.calls).toEqual([['[OWL]']]);
    expect(form().querySelector('button')!.disabled).toBe(true);
    t.push({});
    expect(news()).toBe('');
    t.push({ ownGuildAllianceOffers: [guild('g2', 'Owls')] });
    expect(news()).toBe('Your offer went to Owls. Their leader has 7 days to answer.');
    expect(form().querySelector('input')!.value).toBe('');
    expect(problem()).toBe('');
  });

  it('keeps the typed name when the offer is refused, lost or never sent', () => {
    const t = fakeClient();
    openGuildAlliance(t.game);
    t.refuse('Something else was refused.');
    expect(problem()).toBe('');
    offerTo('Owls');
    t.refuse('That guild can\'t be asked.');
    expect(problem()).toBe('That guild can\'t be asked.');
    expect(form().querySelector('input')!.value).toBe('Owls');
    offerTo('Owls');
    vi.advanceTimersByTime(8000);
    expect(problem()).toContain('No answer');
    offerTo('Owls');
    t.refuse('You\'re only looking.', 'view_only');
    expect(problem()).toBe('You\'re only looking.');
    t.client.sendOfferGuildAlliance.mockReturnValue(false);
    offerTo('Owls');
    expect(problem()).not.toBe('');
    expect(form().querySelector('button')!.disabled).toBe(false);
  });

  it('declines, withdraws and accepts', () => {
    const waiting = { guildAllianceOffers: [guild('g2', 'Owls'), guild('g3', '<i>Ravens')], ownGuildAllianceOffers: [guild('g4', 'Bats')] };
    const t = fakeClient(waiting);
    openGuildAlliance(t.game);
    expect(document.querySelector('.guild-alliance-in i')).toBeNull();
    button('decline').click();
    button('accept').click();
    expect(t.client.sendAnswerGuildAlliance.mock.calls).toEqual([['g2', false]]);
    t.push({ ...waiting, guildAllianceOffers: [guild('g3', 'Ravens')] });
    expect(news()).toBe('You declined the offer from Owls.');
    button('withdraw').click();
    expect(t.client.sendWithdrawGuildAlliance).toHaveBeenCalledWith('g4');
    t.push({ guildAllianceOffers: [guild('g3', 'Ravens')] });
    expect(news()).toBe('You withdrew your offer to Bats.');
    button('accept').click();
    expect(t.client.sendAnswerGuildAlliance).toHaveBeenLastCalledWith('g3', true);
    t.push({ guildAlliance: ally({ name: 'Ravens' }) });
    expect(news()).toBe('Your guild is now allied with Ravens.');
    expect(form().hidden).toBe(true);
  });

  it('leaves out the leader and size of an asked guild that keeps them to itself', () => {
    openGuildAlliance(fakeClient({ ownGuildAllianceOffers: [guild('g2', 'Owls', { leaderUsername: undefined, memberCount: undefined })] }).game);
    const row = text('.guild-alliance-out .guild-event');
    expect(row).toContain('Owls');
    expect(row).not.toMatch(/Leader|undefined|member/);
  });

  it('says so when the other leader accepts or ends it', () => {
    const t = fakeClient({ ownGuildAllianceOffers: [guild('g2', 'Owls')] });
    openGuildAlliance(t.game);
    t.push({ guildAlliance: ally() });
    expect(news()).toBe('Your guild is now allied with Owls.');
    t.push({});
    expect(news()).toBe('The alliance has ended.');
  });

  it('says the guilds are allied when the other leader accepted just before the withdrawal', () => {
    const t = fakeClient({ ownGuildAllianceOffers: [guild('g2', 'Owls')] });
    openGuildAlliance(t.game);
    button('withdraw').click();
    t.push({ guildAlliance: ally() });
    expect(news()).toBe('Your guild is now allied with Owls.');
  });

  it('asks before ending, and keeps focus in the window', async () => {
    const t = fakeClient({ guildAlliance: ally() });
    openGuildAlliance(t.game);
    const end = () => document.querySelector<HTMLButtonElement>('.guild-alliance-end')!;
    end().focus();
    end().click();
    expect(t.client.sendEndGuildAlliance).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.client.sendEndGuildAlliance).toHaveBeenCalledWith('a1');
    t.push({});
    expect(news()).toBe('Your guild is no longer allied with Owls.');
    expect(form().hidden).toBe(false);
    expect(document.querySelector('.guild-log-modal')!.contains(document.activeElement)).toBe(true);
  });

  it('is for the leader only, and closes when that ends', () => {
    openGuildAlliance(fakeClient({}, 'bob').game);
    expect(document.querySelector('.guild-alliance-form')).toBeNull();
    const t = fakeClient();
    openGuildAlliance(t.game);
    t.push({ guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'bob', createdAt: 1 } });
    expect(document.querySelector('.guild-alliance-form')).toBeNull();
    expect(t.listening()).toBe(0);
  });

  it('is in Manage guild, with the offers waiting', () => {
    const t = fakeClient({ guildAllianceOffers: [guild('g2', 'Owls')] });
    openGuildManage(t.game);
    expect(text('[data-manage="alliance"] .ui-row-title')).toBe('Alliance (1 offer)');
    t.push({});
    expect(text('[data-manage="alliance"] .ui-row-title')).toBe('Alliance');
    document.querySelector<HTMLElement>('[data-manage="alliance"]')!.click();
    expect(form()).not.toBeNull();
  });
});

describe('how long an offer stays open', () => {
  it('counts days, then hours', () => {
    const left = (hours: number) => offerTimeLeftText(0, 7 * 24 * HOUR - hours * HOUR);
    expect([left(168), left(47), left(33), left(24), left(23.5), left(1), left(0.5)]).toEqual([
      'Open for 7 more days', 'Open for 2 more days', 'Open for 1 more day', 'Open for 1 more day', 'Open for 23 more hours', 'Open for 1 more hour', 'Open for less than an hour',
    ]);
  });
});
