import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientHomeMessage, HomePlanDefinition, ItemDefinition, OwnHome, ServerHomeInvitedMessage, ServerHomeViewMessage, ServerHomesMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { HomeWindow } from '../src/ui/HomeWindow';
import { dismissTop } from '../src/ui/ModalStack';
import { setVisitingFrom } from '../src/ui/visiting';

type HomeMessage = ServerHomesMessage | ServerHomeViewMessage | ServerHomeInvitedMessage;

const PLAN: HomePlanDefinition = { id: 'loft', name: 'The <Loft>', description: 'High up.', kind: 'player', cols: 4, rows: 3, price: 0, blocked: [{ col: 0, row: 0 }] };
const HUT: HomePlanDefinition = { ...PLAN, id: 'hut', name: 'Hut', price: 100, requiredLevel: 5 };
const furniture = (id: string, name: string, width: number, height = 1): ItemDefinition => ({ id, name, rarity: 'common', furnishing: { width, height } });
const DEFS = { table: furniture('table', 'Oak Table', 2), stool: furniture('stool', 'Stool', 1), gem: { id: 'gem', name: 'Gem', rarity: 'common' } as ItemDefinition };
const own = (over: Partial<OwnHome> = {}): OwnHome => ({ plan: PLAN, placed: [], stored: [], visitors: 'friends', inside: [], here: true, roomId: 'r', ...over });
const page = (over: Partial<ServerHomesMessage> = {}): ServerHomesMessage => ({ type: 'homes', plans: [PLAN], homes: [], itemDefinitions: DEFS, ...over });

function stateWith(inventory: Record<string, number> = {}, over: Record<string, unknown> = {}): ServerStateMessage {
  return {
    username: 'me', currentMapId: 'm', party: { col: 1, row: 2 }, character: { level: 1, gold: 50, inventory }, itemDefinitions: DEFS,
    social: { friends: ['Bo'], guildMembers: [{ username: 'Cy' }, { username: 'me' }] }, ...over,
  } as unknown as ServerStateMessage;
}

function open(state = stateWith(), options = {}) {
  const states = new Set<(s: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const homes = new Set<(m: HomeMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: state,
    subscribe: (l: (s: ServerStateMessage) => void) => { l(client.lastState); return on(states)(l); },
    onServerError: on(errors), onHome: on(homes), onConnection: () => () => {},
    sendHome: vi.fn((_message: ClientHomeMessage) => true),
  };
  const win = new HomeWindow(client as unknown as GameClient);
  win.open(options);
  return {
    client, win,
    answer: (message: HomeMessage) => { for (const l of [...homes]) l(message); },
    push: (next: ServerStateMessage) => { client.lastState = next; for (const l of [...states]) l(next); },
    refuse: (message: string, code = 'home_refused') => { for (const l of [...errors]) l(message, code); },
    last: () => client.sendHome.mock.calls.at(-1)![0],
    listening: () => states.size + errors.size + homes.size,
  };
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const press = (name: string, more = '') => $(`[data-home="${name}"]${more}`).click();
const text = () => $('.home-modal').textContent!;
const ghost = () => $('.home-ghost');
const status = () => $('.home-status').textContent!.trim();
/** As from the keyboard: the control has the focus when it is pressed. */
const use = (selector: string) => { $(selector).focus(); $(selector).click(); };
const focused = () => document.activeElement as HTMLElement;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  setVisitingFrom(undefined);
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the homes window', () => {
  it('asks when it opens, says when nothing answers, and lets go of everything when it closes', () => {
    const w = open();
    expect(w.client.sendHome.mock.calls).toEqual([[{ type: 'request_homes' }]]);
    vi.advanceTimersByTime(8000);
    expect(text()).toContain("didn't answer");
    dismissTop();
    expect(w.last()).toEqual({ type: 'leave_home' });
    expect(w.listening()).toBe(0);
    expect($('.home-modal')).toBeNull();
  });

  it('offers a guest no home, only visits', () => {
    setVisitingFrom('Eastwatch');
    const w = open();
    w.answer(page());
    expect(text()).toContain('You can visit the homes here.');
    expect($('[data-home="claim"]')).toBeNull();
    expect(text()).not.toContain('Move in here');
  });

  it('says so when the home moved to a room its owner has not found', () => {
    const w = open();
    w.answer(page({ mine: own({ here: false, roomId: undefined }) }));
    expect(text()).toContain("a room you haven't found yet");
    w.answer(page({ mine: own({ here: false }) }));
    expect(text()).not.toContain("haven't found yet");
  });

  it('invites nobody who is away', () => {
    const w = open(stateWith({}, { social: { friends: ['Bo', 'Di'], guildMembers: [], allPlayers: [{ username: 'Bo', away: true }, { username: 'Di' }] } }));
    w.answer(page({ mine: own() }));
    expect(text()).toContain('Di');
    expect(text()).not.toContain('Bo');
  });

  it('offers homes with what stands in the way, and asks before moving in', async () => {
    const w = open();
    w.answer(page({ plans: [PLAN, HUT] }));
    expect(text()).toContain('You have no home yet');
    expect(text()).toContain('The <Loft>');
    expect(text()).toContain('4 by 3, 11 squares free');
    expect($('[data-plan="hut"]').getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain('Needs level 5');
    press('claim', '[data-plan="hut"]');
    expect($('.confirm-overlay')).toBeNull();
    press('claim', '[data-plan="loft"]');
    [...document.querySelectorAll<HTMLElement>('.confirm-overlay button')].find(b => b.textContent === 'Move in')!.click();
    await vi.runAllTimersAsync();
    expect(w.client.sendHome).toHaveBeenCalledWith({ type: 'claim_home', planId: 'loft', seenPrice: 0 });
  });

  it('places furniture from the bags by a tap on a square', () => {
    const w = open(stateWith({ table: 2, gem: 1 }));
    w.answer(page({ mine: own(), plans: [PLAN, HUT] }));
    expect(document.querySelectorAll('[data-square="1,2"]')).toHaveLength(1);
    expect(text()).toContain('2 in your bags');
    expect(text()).not.toContain('Gem');
    press('pick');
    expect(ghost().style.gridArea.replace(/\s/g, '')).toBe('1/2/span1/span2');
    $('[data-square="1,2"]').click();
    expect(w.last()).toEqual({ type: 'edit_home', op: 'place', itemId: 'table', col: 1, row: 2 });
    expect(ghost()).toBeNull();
  });

  it('moves a piece with the arrows, and never sends one that does not fit', () => {
    const w = open();
    w.answer(page({ mine: own({ placed: [{ itemId: 'table', col: 0, row: 1 }, { itemId: 'stool', col: 2, row: 1 }] }) }));
    $('[data-piece="0,1"]').click();
    expect($('[data-piece="0,1"]').getAttribute('aria-label')).toBe('Oak Table, column 1, row 2');
    press('nudge', '[data-way="right"]');
    expect(ghost().classList.contains('bad')).toBe(true);
    expect($('[data-home="put"]').getAttribute('aria-disabled')).toBe('true');
    const sent = w.client.sendHome.mock.calls.length;
    press('put');
    expect(w.client.sendHome).toHaveBeenCalledTimes(sent);
    press('nudge', '[data-way="down"]');
    press('nudge', '[data-way="down"]');
    press('put');
    expect(w.last()).toEqual({ type: 'edit_home', op: 'move', col: 0, row: 1, toCol: 1, toRow: 2 });
    $('[data-piece="2,1"]').click();
    press('take');
    expect(w.last()).toEqual({ type: 'edit_home', op: 'take', col: 2, row: 1 });
  });

  it('lets go of a piece that is gone, and keeps one through other pushes', () => {
    const w = open(stateWith({ table: 1 }));
    w.answer(page({ mine: own() }));
    press('pick');
    w.push(stateWith({ table: 1, gem: 4 }));
    expect(ghost()).not.toBeNull();
    w.push(stateWith({}));
    expect(ghost()).toBeNull();
    expect(text()).toContain('Nothing left to place');
  });

  it('keeps the furniture of a home that is gone', () => {
    const w = open();
    w.answer(page({ mine: { placed: [], stored: [{ itemId: 'table', quantity: 2 }, { itemId: 'lost', quantity: 1 }], visitors: 'friends', inside: [] } }));
    expect(text()).toContain("isn't there any more");
    expect(text()).toContain('2 stored here');
    expect(text()).toContain("isn't in the game right now");
    expect($('[data-home="pick"]')).toBeNull();
    press('unstore');
    expect(w.last()).toEqual({ type: 'edit_home', op: 'unstore', itemId: 'table' });
  });

  it('sets who may come in, and invites only those the setting lets in', () => {
    const w = open();
    const names = () => [...document.querySelectorAll('.home-invite-name option')].map(o => o.textContent);
    w.answer(page({ mine: own() }));
    expect(names()).toEqual(['Bo']);
    const select = $<HTMLSelectElement>('#home-visitors');
    select.focus();
    select.value = 'known';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(w.last()).toEqual({ type: 'set_home_visitors', visitors: 'known' });
    w.answer(page({ mine: own({ visitors: 'known' }) }));
    expect(names()).toEqual(['Bo', 'Cy']);
    expect(focused()).toBe(select);
    const invite = $<HTMLSelectElement>('#home-invite');
    invite.focus();
    invite.value = 'Cy';
    w.answer(page({ mine: own({ visitors: 'friends' }) }));
    expect(focused()).toBe(invite);
    expect(invite.isConnected).toBe(true);
    $('.home-body').focus();
    vi.advanceTimersByTime(1);
    expect(names()).toEqual(['Bo']);
    expect($<HTMLSelectElement>('#home-visitors').value).toBe('friends');
    w.answer(page({ mine: own({ visitors: 'known' }) }));
    press('invite');
    expect(w.last()).toEqual({ type: 'invite_to_home', username: 'Bo' });
    w.answer(page({ mine: own({ visitors: 'nobody' }) }));
    expect(names()).toEqual([]);
  });

  it('says why nobody can visit a home that no room has', () => {
    const w = open();
    w.answer(page({ mine: own({ here: undefined, roomId: undefined, nowhere: true }) }));
    expect(text()).toContain('No room has this home right now, so nobody can visit.');
    expect($('[data-home="invite"]')).toBeNull();
    expect($('#home-visitors')).not.toBeNull();
    w.answer(page({ mine: own({ here: undefined }) }));
    expect(text()).not.toContain('No room has this home');
    expect($('[data-home="invite"]')).not.toBeNull();
  });

  it('says where a held piece is, whether it fits, and what was done with it', () => {
    const w = open(stateWith({ stool: 1 }));
    const [stool, table] = [{ itemId: 'stool', col: 2, row: 0 }, { itemId: 'table', col: 2, row: 1 }];
    w.answer(page({ mine: own({ placed: [table] }) }));
    press('pick');
    expect(status()).toBe('Stool, column 2, row 1. It fits.');
    expect($('.home-tools').textContent).toContain('It is at column 2, row 1.');
    press('nudge', '[data-way="left"]');
    expect(status()).toBe("Stool, column 1, row 1. It doesn't fit there.");
    expect($('.home-tools').textContent).toContain("It is at column 1, row 1, where it doesn't fit.");
    const before = $('.home-status').textContent;
    $('[data-square="0,0"]').click();
    expect(status()).toBe("Stool, column 1, row 1. It doesn't fit there.");
    expect($('.home-status').textContent).not.toBe(before);
    $('[data-square="2,0"]').click();
    expect(status()).not.toContain('Placed');
    w.push(stateWith({ stool: 1 }));
    expect(status()).not.toContain('Placed');
    w.answer(page({ mine: own({ placed: [table, stool] }) }));
    expect(status()).toBe('Placed Stool, column 3, row 1.');
    $('[data-piece="2,0"]').click();
    $('[data-square="1,0"]').click();
    w.answer(page({ mine: own({ placed: [table, { ...stool, col: 1 }] }) }));
    expect(status()).toBe('Moved Stool, column 2, row 1.');
    $('[data-piece="1,0"]').click();
    press('take');
    w.answer(page({ mine: own({ placed: [table], stored: [{ itemId: 'stool', quantity: 1 }] }) }));
    expect(status()).toBe('Put Stool in your bags.');
    $('[data-piece="2,1"]').click();
    press('take');
    w.refuse('Your bags have no room for another Oak Table.');
    w.answer(page({ mine: own() }));
    expect(status()).not.toContain('Put Oak Table');
  });

  it('keeps the keyboard where the player was when a control goes', async () => {
    const w = open(stateWith({ stool: 2 }));
    w.answer(page({ plans: [PLAN] }));
    use('[data-plan="loft"]');
    [...document.querySelectorAll<HTMLElement>('.confirm-overlay button')].find(b => b.textContent === 'Move in')!.click();
    await vi.advanceTimersByTimeAsync(500);
    $('[data-plan="loft"]').focus();
    w.answer(page({ mine: own() }));
    expect(focused().className).toBe('home-body');

    use('[data-home="pick"]');
    use('[data-home="cancel"]');
    expect(focused().dataset).toMatchObject({ home: 'pick', item: 'stool' });
    use('[data-home="pick"]');
    use('[data-home="put"]');
    expect(focused().dataset).toMatchObject({ home: 'pick', item: 'stool' });
    w.push(stateWith({}));
    expect(focused().className).toBe('home-body');
    w.answer(page({ mine: own({ placed: [{ itemId: 'stool', col: 1, row: 0 }] }) }));
    expect(focused().dataset.piece).toBe('1,0');

    use('[data-piece="1,0"]');
    use('[data-way="right"]');
    expect(focused().dataset.way).toBe('right');
    use('[data-home="put"]');
    expect(focused().dataset.piece).toBe('1,0');
    w.answer(page({ mine: own({ placed: [{ itemId: 'stool', col: 2, row: 0 }] }) }));
    expect(focused().dataset.piece).toBe('2,0');

    use('[data-piece="2,0"]');
    use('[data-home="take"]');
    w.push(stateWith({ stool: 1 }));
    w.answer(page({ mine: own() }));
    expect(focused().dataset).toMatchObject({ home: 'pick', item: 'stool' });
  });

  it('visits a home, reads out what is in it, and says when it is over', () => {
    const w = open();
    w.answer(page({ homes: [{ username: 'Bo', className: 'Mage', level: 4, planName: 'Hut' }] }));
    press('visit');
    expect(w.last()).toEqual({ type: 'visit_home', owner: 'Bo' });
    const view = { owner: 'Bo', plan: PLAN, placed: [{ itemId: 'table', col: 0, row: 1 }, { itemId: 'table', col: 2, row: 1 }], inside: ['Bo', 'Cy'] };
    w.answer({ type: 'home_view', view, itemDefinitions: DEFS });
    expect($('.player-options-title').textContent).toBe("Bo's home");
    expect(text()).toContain('In this home: Oak Table ×2');
    expect(text()).toContain('Here now: Bo, Cy');
    expect($('.home-floor').getAttribute('aria-hidden')).toBe('true');
    expect($('[data-piece]')).toBeNull();
    w.answer({ type: 'home_view', view: null });
    expect(document.body.textContent).toContain('Your visit is over.');
    expect($('.player-options-title').textContent).toBe('Homes');
    expect(w.last()).toEqual({ type: 'request_homes' });
  });

  it('leaves a home and stays open', () => {
    const w = open(stateWith(), { visit: 'Bo' });
    expect(w.last()).toEqual({ type: 'visit_home', owner: 'Bo' });
    w.answer({ type: 'home_view', view: { owner: 'Bo', plan: PLAN, placed: [], inside: [] }, itemDefinitions: {} });
    press('back');
    expect(w.client.sendHome.mock.calls.slice(-2)).toEqual([[{ type: 'leave_home' }], [{ type: 'request_homes' }]]);
    expect($('.home-modal')).not.toBeNull();
  });

  it('asks again in another room, and shows the way home', () => {
    const showRoom = vi.fn();
    const w = open(stateWith(), { showRoom });
    w.answer(page({ mine: own({ here: undefined }) }));
    const asked = w.client.sendHome.mock.calls.length;
    w.push(stateWith());
    expect(w.client.sendHome).toHaveBeenCalledTimes(asked);
    w.push(stateWith({}, { party: { col: 2, row: 2 } }));
    expect(w.last()).toEqual({ type: 'request_homes' });
    press('room');
    expect(showRoom).toHaveBeenCalledWith('r');
    expect($('.home-modal')).toBeNull();
  });

  it('shows its own refusals only', () => {
    const w = open();
    w.answer(page());
    w.refuse('Not yours.', 'guild_refused');
    expect(document.body.textContent).not.toContain('Not yours.');
    w.refuse("You can't visit that home.");
    expect(document.body.textContent).toContain("You can't visit that home.");
  });
});
