import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientGuildHallFloorMessage, GuildHallFloor, GuildHallFurnishing, HomePlanDefinition, ItemDefinition, ServerGuildHallFloorMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { HallFloorWindow, layProblem } from '../src/ui/HallFloorWindow';
import { dismissTop } from '../src/ui/ModalStack';

const OAK: HomePlanDefinition = { id: 'oak', name: 'Oak <Boards>', description: 'Swept.', kind: 'guild', cols: 4, rows: 3, price: 0, blocked: [{ col: 0, row: 0 }] };
const MARBLE: HomePlanDefinition = { ...OAK, id: 'marble', name: 'Marble', price: 500, requiredLevel: 3 };
const furniture = (id: string, name: string, width: number): ItemDefinition => ({ id, name, rarity: 'common', furnishing: { width, height: 1 } });
const DEFS = { table: furniture('table', 'Oak Table', 2), stool: furniture('stool', 'Stool', 1) };
const tools = (over: Partial<GuildHallFurnishing> = {}): GuildHallFurnishing => ({ stored: [], bank: [], plans: [], bankGold: 0, goldLeft: null, guildLevel: 1, ...over });
const hall = (over: Partial<GuildHallFloor> = {}): GuildHallFloor => ({ guildId: 'g', guildName: 'Owls', plan: OAK, placed: [], ...over });

function open(state: unknown = {}) {
  const sets = { state: new Set<(s: ServerStateMessage) => void>(), error: new Set<(m: string, c?: string) => void>(), floor: new Set<(m: ServerGuildHallFloorMessage) => void>() };
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: state, subscribe: on(sets.state), onServerError: on(sets.error), onGuildHallFloor: on(sets.floor), onConnection: () => () => {},
    sendGuildHallFloor: vi.fn((_message: ClientGuildHallFloorMessage) => true),
  };
  new HallFloorWindow(client as unknown as GameClient, 'g').open();
  return {
    client,
    answer: (value: GuildHallFloor | null) => { for (const l of [...sets.floor]) l({ type: 'guild_hall_floor', hall: value, itemDefinitions: DEFS }); },
    refuse: (message: string, code: string) => { for (const l of [...sets.error]) l(message, code); },
    last: () => client.sendGuildHallFloor.mock.calls.at(-1)![0],
    listening: () => Object.values(sets).reduce((sum, set) => sum + set.size, 0),
  };
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const press = (name: string, more = '') => $(`[data-home="${name}"]${more}`).click();
const text = () => $('.home-modal').textContent!;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the guild hall window', () => {
  it('asks when it opens and lets go of everything when it closes', () => {
    const w = open();
    expect(w.last()).toEqual({ type: 'request_guild_hall_floor', guildId: 'g' });
    vi.advanceTimersByTime(8000);
    expect(text()).toContain("didn't answer");
    dismissTop();
    expect(w.last()).toEqual({ type: 'leave_guild_hall_floor' });
    expect(w.listening()).toBe(0);
  });

  it('only shows and reads out the floor to those who may not furnish it', () => {
    const w = open();
    w.answer(hall({ placed: [{ itemId: 'table', col: 0, row: 1 }, { itemId: 'table', col: 2, row: 1 }], styleId: 'embers' }));
    expect($('.player-options-title').textContent).toBe("Owls's hall");
    expect(text()).toContain('In this hall: Oak Table ×2');
    expect($('.home-floor').getAttribute('aria-hidden')).toBe('true');
    expect($('.home-floor.styled img').getAttribute('src')).toContain('embers');
    expect(document.querySelector('[data-home], [data-piece]')).toBeNull();
  });

  it('places furniture from the bank and puts it back there', () => {
    const w = open({ guildHall: { guildId: 'g' } });
    w.answer(hall({ placed: [{ itemId: 'stool', col: 3, row: 2 }], furnish: tools({ laid: true, bank: [{ itemId: 'table', quantity: 2 }], stored: [{ itemId: 'lost', quantity: 1 }] }) }));
    expect(text()).toContain('2 in the guild bank');
    press('pick');
    $('[data-square="1,2"]').click();
    expect(w.last()).toEqual({ type: 'edit_guild_hall', guildId: 'g', op: 'place', itemId: 'table', col: 1, row: 2 });
    $('[data-piece="3,2"]').click();
    expect($('[data-home="take"]').textContent).toBe('To bank');
    press('take');
    expect(w.last()).toEqual({ type: 'edit_guild_hall', guildId: 'g', op: 'take', col: 3, row: 2 });
    press('unstore', '[data-item="lost"]');
    expect(w.last()).toEqual({ type: 'edit_guild_hall', guildId: 'g', op: 'unstore', itemId: 'lost' });
  });

  it('offers floors with what stands in the way, and asks before the bank pays', async () => {
    const w = open({ guildHall: { guildId: 'g' } });
    w.answer(hall({ plan: undefined, furnish: tools({ plans: [OAK, MARBLE], bankGold: 20 }) }));
    expect(text()).toContain('There is no floor here yet');
    expect(text()).toContain('It holds 20 gold');
    expect($('[data-plan="marble"]').getAttribute('aria-disabled')).toBe('true');
    press('claim', '[data-plan="marble"]');
    expect($('.confirm-overlay')).toBeNull();
    press('claim', '[data-plan="oak"]');
    [...document.querySelectorAll<HTMLElement>('.confirm-overlay button')].find(b => b.textContent === 'Lay it')!.click();
    await vi.runAllTimersAsync();
    expect(w.last()).toEqual({ type: 'lay_guild_hall_floor', guildId: 'g', planId: 'oak', seenPrice: 0 });
    expect(layProblem(MARBLE, tools({ guildLevel: 2, bankGold: 900 }))).toBe('Needs guild level 3');
    expect(layProblem(MARBLE, tools({ guildLevel: 3, bankGold: 20 }))).toBe('The guild bank needs 480 more gold');
    expect(layProblem(MARBLE, tools({ guildLevel: 3, bankGold: 900, goldLeft: 100 }))).toContain('100 more gold from the bank today');
    expect(layProblem(MARBLE, tools({ guildLevel: 3, bankGold: 900, goldLeft: 500 }))).toBeNull();
  });

  it('says what was done and keeps the focus in the window', () => {
    const w = open({ guildHall: { guildId: 'g' } });
    const use = (selector: string) => { $(selector).focus(); $(selector).click(); };
    const focused = () => document.activeElement as HTMLElement;
    w.answer(hall({ plan: undefined, furnish: tools({ plans: [OAK] }) }));
    $('[data-plan="oak"]').focus();
    const stool = { itemId: 'stool', col: 3, row: 2 };
    w.answer(hall({ placed: [stool], furnish: tools({ laid: true, plans: [OAK] }) }));
    expect(focused().className).toBe('home-body');
    use('[data-piece="3,2"]');
    expect($('.home-status').textContent).toBe('Stool, column 4, row 3. It fits.');
    use('[data-home="take"]');
    w.answer(hall({ furnish: tools({ laid: true, bank: [{ itemId: 'stool', quantity: 1 }] }) }));
    expect($('.home-status').textContent).toBe('Put Stool in the guild bank.');
    expect(focused().dataset).toMatchObject({ home: 'pick', item: 'stool' });
    use('[data-home="pick"]');
    use('[data-home="put"]');
    w.answer(hall({ placed: [{ ...stool, col: 1, row: 0 }], furnish: tools({ laid: true }) }));
    expect($('.home-status').textContent).toBe('Placed Stool, column 2, row 1.');
    expect(focused().dataset.piece).toBe('1,0');
    w.answer(hall({ furnish: tools({ laid: true, stored: [{ itemId: 'stool', quantity: 2 }] }) }));
    use('[data-home="unstore"]');
    w.refuse('The guild bank is full.', 'hall_refused');
    use('[data-home="unstore"]');
    w.answer(hall({ furnish: tools({ laid: true, bank: [{ itemId: 'stool', quantity: 2 }] }) }));
    expect($('.home-status').textContent).toBe('Put Stool in the guild bank.');
    expect(focused().dataset).toMatchObject({ home: 'pick', item: 'stool' });
  });

  it('says so when the floor is gone, and where to lay another', () => {
    const w = open();
    w.answer(hall({ plan: undefined, furnish: tools({ laid: true, stored: [{ itemId: 'stool', quantity: 1 }] }) }));
    expect(text()).toContain("isn't in the game any more");
    expect(text()).toContain('Go to your guild hall');
    expect($('[data-home="pick"]')).toBeNull();
    expect($('[data-home="unstore"]')).not.toBeNull();
  });

  it('closes when the player can no longer look, and shows its own refusals only', () => {
    const w = open();
    w.refuse('Not yours.', 'guild_refused');
    expect(document.body.textContent).not.toContain('Not yours.');
    w.answer(hall());
    w.refuse('Too much.', 'hall_refused');
    expect(document.body.textContent).toContain('Too much.');
    w.answer(null);
    expect($('.home-modal')).toBeNull();
    expect(document.body.textContent).toContain("can't look around");
  });
});
