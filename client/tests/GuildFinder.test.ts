import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_GUILD_MEMBERS } from '@idle-party-rpg/shared';
import type { GuildListQuery, GuildListing, ServerGuildListMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { openGuildFinder } from '../src/ui/GuildFinder';
import { dismissTop } from '../src/ui/ModalStack';

const listing = (id: string, over: Partial<GuildListing> = {}): GuildListing =>
  ({ id, name: id, leaderUsername: 'Lead', members: 5, online: 1, activeThisWeek: 2, averageLevel: 9, ...over });

function open(social: Record<string, unknown> = {}) {
  const states = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const lists = new Set<(message: ServerGuildListMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: { social } as unknown as ServerStateMessage,
    subscribe: on(states),
    onServerError: on(errors),
    onGuildList: on(lists),
    sendRequestGuildList: vi.fn((_query: GuildListQuery) => true),
    sendApplyGuild: vi.fn(() => true),
    sendWithdrawGuildApplication: vi.fn(() => true),
    sendAcceptGuildInvite: vi.fn(() => true),
  };
  openGuildFinder(client as unknown as GameClient);
  return {
    client,
    asked: () => client.sendRequestGuildList.mock.lastCall![0],
    answer: (guilds: GuildListing[], total = guilds.length, query = client.sendRequestGuildList.mock.lastCall![0]) => { for (const l of [...lists]) l({ type: 'guild_list', query, guilds, total }); },
    push: (next: Record<string, unknown>) => {
      client.lastState = { social: next } as unknown as ServerStateMessage;
      for (const l of [...states]) l(client.lastState);
    },
    refuse: (message: string) => { for (const l of [...errors]) l(message, 'guild_refused'); },
    listening: () => states.size + errors.size + lists.size,
  };
}

const button = (action: string, id = 'g1') => document.querySelector<HTMLButtonElement>(`[data-finder="${action}"][data-guild-id="${id}"]`);
const body = () => document.querySelector('.guild-finder-body')!;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('guild finder', () => {
  it('lists guilds, escaped, and marks a full one', () => {
    const t = open();
    t.answer([listing('g1', { name: '<b>Lan', tag: 'LAN', focus: 'dungeons' }), listing('g2', { members: MAX_GUILD_MEMBERS })]);
    expect(body().querySelector('b')).toBeNull();
    expect(body().textContent).toContain('[LAN]');
    expect(body().textContent).toContain('Dungeons');
    expect(button('apply')).not.toBeNull();
    expect(button('apply', 'g2')).toBeNull();
    expect(body().textContent).toContain('Full');
  });

  it('shows a guild\'s level only when it has one', () => {
    const t = open();
    t.answer([listing('g1', { guildLevel: 4 }), listing('g2')]);
    const [one, two] = [...document.querySelectorAll('.guild-finder-row')].map(row => row.textContent);
    expect(one).toContain('Guild level 4 · Average member level 9');
    expect(two).not.toContain('Guild level');
  });

  it('waits out typing, and ignores the answer to an older search', () => {
    const t = open();
    const first = t.asked();
    const input = document.querySelector<HTMLInputElement>('[name="search"]')!;
    for (const text of ['r', 'ra']) {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    vi.advanceTimersByTime(300);
    expect(t.client.sendRequestGuildList).toHaveBeenCalledTimes(2);
    expect(t.asked().search).toBe('ra');
    t.answer([listing('old')], 1, first);
    expect(body().textContent).toContain('Loading');
    t.answer([]);
    expect(body().textContent).toContain('No guild fits');
  });

  it('filters at once and adds pages without repeats', () => {
    const t = open();
    const size = document.querySelector<HTMLSelectElement>('[name="size"]')!;
    size.value = 'small';
    size.dispatchEvent(new Event('change', { bubbles: true }));
    expect(t.asked()).toMatchObject({ size: 'small', page: 0 });
    t.answer([listing('g1'), listing('g2')], 3);
    document.querySelector<HTMLElement>('.guild-finder-more')!.click();
    expect(t.asked().page).toBe(1);
    t.answer([listing('g2'), listing('g3')], 3);
    expect(document.querySelectorAll('.guild-finder-row')).toHaveLength(3);
    expect(document.querySelector('.guild-finder-more')).toBeNull();
  });

  it('applies, can try again after a refusal, and can withdraw', () => {
    const t = open();
    t.answer([listing('g1')]);
    button('apply')!.click();
    expect(t.client.sendApplyGuild).toHaveBeenCalledWith('g1');
    expect(button('apply')!.disabled).toBe(true);
    t.refuse('That guild is full.');
    expect(button('apply')!.disabled).toBe(false);
    t.push({ ownGuildApplications: [{ guildId: 'g1', guildName: 'g1' }] });
    button('withdraw')!.click();
    expect(t.client.sendWithdrawGuildApplication).toHaveBeenCalledWith('g1');
  });

  it('offers a waiting invite instead of an application', () => {
    const t = open({ guildInvites: [{ guildId: 'g1' }] });
    t.answer([listing('g1')]);
    button('accept')!.click();
    expect(t.client.sendAcceptGuildInvite).toHaveBeenCalledWith('g1');
  });

  it('offers another try when the list can\'t be had, and closes once in a guild', () => {
    const t = open();
    t.refuse('Wait a few seconds, then try again.');
    document.querySelector<HTMLElement>('.guild-log-retry')!.click();
    expect(t.client.sendRequestGuildList).toHaveBeenCalledTimes(2);
    t.push({ guild: { id: 'g1' } });
    expect(document.querySelector('.guild-finder-modal')).toBeNull();
    expect(t.listening()).toBe(0);
  });
});
