import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientGuildHall, GuildHallStyles, GuildLevelRules, ServerStateMessage } from '@idle-party-rpg/shared';
import { mountGuildLevelsForm } from '../src/admin/components/GuildLevelsForm';
import type { GameClient } from '../src/network/GameClient';
import { openGuildHallLook } from '../src/ui/GuildHallLookWindow';
import { openGuildManage } from '../src/ui/GuildManageWindow';
import { guildLogText } from '../src/ui/GuildWindows';
import { GuildHallToasts, HALL_ENTERED_TEXT, partyHallStyle } from '../src/ui/guildHall';
import { dismissTop } from '../src/ui/ModalStack';
import { RoomView } from '../src/ui/RoomView';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import { worldStatus } from '../src/ui/worldEffects';
import { xpGaugeLines } from '../src/ui/XpGaugeText';
import { unnamedControls } from './accessibleNames';

const HALL: ClientGuildHall = { guildId: 'g1', name: 'Lanterns <b>', tag: 'LAN', level: 3, style: { id: 'moon', name: 'Moonlit' }, achievements: [] };
const STYLES: GuildHallStyles = { owned: [{ id: 'moon', name: 'Moonlit <b>' }, { id: 'ember', name: 'Embers' }], chosen: 'moon' };

function fakeClient(guildHallStyles: GuildHallStyles | undefined = STYLES, username = 'alice') {
  const states = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const stateWith = (social: object = {}, top: object = {}) => ({
    username, social: { guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1 }, guildMembers: [{ username: 'alice' }], guildHallStyles, ...social }, ...top,
  }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(),
    subscribe: on(states),
    onServerError: on(errors),
    sendSetGuildHallStyle: vi.fn(() => true),
  };
  return {
    client,
    game: client as unknown as GameClient,
    push: (social: object, top: object = {}) => { client.lastState = stateWith(social, top); for (const l of [...states]) l(client.lastState); },
    refuse: (message: string) => { for (const l of [...errors]) l(message, 'guild_refused'); },
    listening: () => states.size + errors.size,
  };
}

const look = (id: string) => document.querySelector<HTMLButtonElement>(`[data-look="${id}"]`)!;
const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the leader\'s list of looks', () => {
  it('names each look in text and marks the one in use', () => {
    const t = fakeClient();
    openGuildHallLook(t.game);
    expect([...document.querySelectorAll('.guild-look-name')].map(el => el.textContent)).toEqual(['The usual look', 'Moonlit <b>', 'Embers']);
    expect(['', 'moon', 'ember'].map(id => look(id).getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('changes it with a tap, once the server says so', () => {
    const t = fakeClient();
    openGuildHallLook(t.game);
    look('moon').click();
    expect(t.client.sendSetGuildHallStyle).not.toHaveBeenCalled();
    look('ember').click();
    look('').click();
    expect(t.client.sendSetGuildHallStyle.mock.calls).toEqual([['g1', 'ember']]);
    expect(look('ember').getAttribute('aria-pressed')).toBe('false');
    t.push({ guildHallStyles: { ...STYLES, chosen: 'ember' } });
    expect(look('ember').getAttribute('aria-pressed')).toBe('true');
    expect(text('.guild-perk-news')).toContain('has changed');
    look('').click();
    expect(t.client.sendSetGuildHallStyle).toHaveBeenLastCalledWith('g1', null);
    t.push({ guildHallStyles: { owned: STYLES.owned } });
    expect(look('').getAttribute('aria-pressed')).toBe('true');
  });

  it('says why it didn\'t change, also when no answer comes', () => {
    vi.useFakeTimers();
    const t = fakeClient();
    openGuildHallLook(t.game);
    look('ember').click();
    t.refuse('Your guild doesn\'t have that look.');
    expect(text('.guild-bank-problem')).toContain('doesn\'t have');
    look('ember').click();
    vi.advanceTimersByTime(8000);
    expect(text('.guild-bank-problem')).toContain('No answer');
    expect(look('ember').disabled).toBe(false);
  });

  it('points a guild without looks to its perks, and closes for a leader no more', () => {
    const t = fakeClient({ owned: [] });
    openGuildHallLook(t.game);
    expect(text('.guild-log-body')).toContain('Level and perks');
    t.push({ guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'bob', createdAt: 1 }, guildMembers: [{ username: 'alice', role: 'member' }] });
    expect(document.querySelector('.guild-look')).toBeNull();
    expect(t.listening()).toBe(0);
  });

  it('is offered under Manage guild only in a world that has looks', () => {
    openGuildManage(fakeClient().game);
    expect(document.querySelector('[data-manage="hall"]')).not.toBeNull();
    dismissTop();
    const none = fakeClient();
    delete none.client.lastState.social!.guildHallStyles;
    openGuildManage(none.game);
    expect(document.querySelector('[data-manage="hall"]')).toBeNull();
  });
});

describe('standing in a hall', () => {
  const info = (isCurrentTile: boolean): TileClickInfo => ({
    mapId: 'here', tileId: 'room-1', col: 3, row: 4, tileType: 'Hall', zoneName: 'Hatchetmill', roomName: 'Great Hall', zoneId: 'hatchetmill',
    isTraversable: true, isUnlocked: true, isSameZone: true, isCurrentTile, playersHere: [], partyMemberUsernames: [],
  });

  it('shows whose hall it is, its look first behind the card, and that fights pay nothing', () => {
    const view = new RoomView(document.body, () => {});
    view.roomId = 'room-1';
    view.guildHall = HALL;
    view.show(info(true));
    expect(text('.room-view-hall-name')).toContain('Lanterns <b>\'s hall');
    expect(text('.room-view-hall')).toContain('Guild level 3');
    expect(text('.room-view-hall')).not.toContain('achievements');
    expect(text('.room-view-hall')).toContain('fights here pay nothing');
    const background = document.querySelector<HTMLElement>('.room-view-bg')!.style.backgroundImage;
    expect(background.indexOf('/guild-hall-artwork/moon.png')).toBeGreaterThanOrEqual(0);
    expect(background.indexOf('/guild-hall-artwork/moon.png')).toBeLessThan(background.indexOf('room-1'));
    view.guildHall = null;
    view.show(info(true));
    expect(document.querySelector('.room-view-hall')).toBeNull();
    view.remoteHall = true;
    view.show(info(false));
    expect(text('.room-view-info')).toContain('Guild hall. Training');
  });

  it('reminds the player once for each visit', () => {
    const t = fakeClient();
    new GuildHallToasts(t.game);
    const toasts = () => [...document.querySelectorAll('.arrival-toast')].filter(el => el.textContent!.includes(HALL_ENTERED_TEXT)).length;
    t.push({}, { guildHall: HALL });
    expect(toasts()).toBe(1);
    document.querySelector('.arrival-toast')!.remove();
    t.push({}, { guildHall: { ...HALL, level: 4 } });
    expect(toasts()).toBe(0);
    t.push({});
    t.push({}, { guildHall: HALL });
    expect(toasts()).toBe(1);
  });

  it('says so on the battle screen and the XP gauge', () => {
    const cache = { getTileOn: () => undefined, getTileTypeDef: () => undefined };
    const state = { guildHall: HALL, party: { col: 0, row: 0 }, currentMapId: 'm' } as unknown as ServerStateMessage;
    expect(worldStatus(state, cache)!.title).toContain('Training');
    expect(worldStatus({ ...state, guildHall: undefined }, cache)).toBeNull();
    expect(xpGaugeLines({ basis: 'steady', noXp: true }, { level: 5, xp: 0, xpForNextLevel: 10 }, false, null, true).rate).toBe('0 XP/hr: training pays nothing');
  });
});

it('knows the look of a hall from outside only for a party its own guild leads', () => {
  const state = (owner: string) => ({ social: { party: { members: [{ username: owner, role: 'owner' }] }, guildMembers: [{ username: 'alice' }], guildHallStyles: STYLES } }) as unknown as ServerStateMessage;
  expect(partyHallStyle(state('alice'))).toBe('moon');
  expect(partyHallStyle(state('bob'))).toBeUndefined();
  expect(partyHallStyle(null)).toBeUndefined();
});

it('puts a changed look in the guild log', () => {
  expect(guildLogText({ at: 1, kind: 'hall_style', actor: 'alice', detail: 'Moonlit' })).toBe('alice changed the look of the guild hall: Moonlit.');
  expect(guildLogText({ at: 1, kind: 'hall_style', actor: 'alice' })).toContain('usual look');
  expect(guildLogText({ at: 1, kind: 'hall', actor: 'alice', detail: 'Oak', gold: 1500 })).toBe('alice laid a floor in the guild hall: Oak, for 1,500 gold from the bank.');
  expect(guildLogText({ at: 1, kind: 'hall', actor: 'alice', detail: 'Oak' })).toBe('alice laid a floor in the guild hall: Oak.');
});

describe('the World Manager form', () => {
  const RULES: GuildLevelRules = {
    killXp: { trash: 1 }, clearXp: 5, memberDailyCap: 100, levels: [{ xp: 100 }],
    perks: [{ id: 'moon', name: 'Moonlit', description: 'Silver.', level: 1, cost: 1, effect: { kind: 'hall_style' } }, { id: 'bank', name: 'Shelves', description: 'More.', level: 1, cost: 0, effect: { kind: 'bank_slots', amount: 5 } }],
  };

  it('has a picture instead of an amount for a look, and saves it without one', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const save = vi.fn(() => Promise.resolve());
    mountGuildLevelsForm(host, { rules: RULES, readOnly: false, save });
    const [moon, bank] = [...host.querySelectorAll<HTMLElement>('.gl-perk')];
    const shown = (perk: HTMLElement) => [!perk.querySelector<HTMLElement>('.gl-amount-field')!.hidden, !perk.querySelector<HTMLElement>('.gl-art')!.hidden];
    expect([shown(moon), shown(bank)]).toEqual([[false, true], [true, false]]);
    expect(moon.querySelector<HTMLImageElement>('[data-artwork-preview]')!.src).toContain('/guild-hall-artwork/moon.png');
    // happy-dom ignores `selected` on a third option; the browser test covers how the form opens.
    for (const perk of [moon, bank]) {
      const effect = perk.querySelector<HTMLSelectElement>('.gl-effect')!;
      effect.value = 'hall_style';
      effect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    expect(shown(bank)).toEqual([false, true]);
    host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(text('#gl-error')).toBe('');
    expect(save).toHaveBeenCalledWith({ ...RULES, perks: [RULES.perks[0], { ...RULES.perks[1], effect: { kind: 'hall_style' } }] });
  });
});
