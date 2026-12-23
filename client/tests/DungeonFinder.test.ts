import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientSocialState, DungeonDefinition, DungeonFinderState, DungeonGroupMember, PartyInvite, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE, type GameClient } from '../src/network/GameClient';
import { DungeonFinderCard, showDungeonGroup } from '../src/ui/DungeonFinderCard';
import { openDungeonFinder } from '../src/ui/DungeonFinderWindow';
import { finderEndedText, finderLine, groupErrand } from '../src/ui/dungeonFinderText';
import { setCutsceneShowing } from '../src/ui/stageGate';
import { unnamedControls } from './accessibleNames';

const NOW = 1_000_000_000;
const VAULT = { id: 'vault', name: 'The <b>Vault', floors: [], entryRequirements: { minLevel: 5, maxPartySize: 3 } } as DungeonDefinition;
const DUNGEONS = [VAULT, ...['a', 'b', 'c'].map(id => ({ id, name: `Dungeon ${id}`, floors: [] }) as DungeonDefinition),
  { id: 'solo', name: 'Alone', floors: [], entryRequirements: { maxPartySize: 1 } } as DungeonDefinition];

const queued = (over: object = {}): DungeonFinderState => ({ step: 'queued', dungeonIds: ['vault'], since: NOW, ...over });
const offer = (over: object = {}): DungeonFinderState => ({
  step: 'offer', groupId: 'g1', dungeonId: 'vault', expiresAt: NOW + 45_000, leftMs: 45_000, accepted: 1,
  seats: [{ className: 'Knight', level: 12 }, { className: 'Priest', level: 9 }], ...over,
});
const member = (username: string, over: Partial<DungeonGroupMember> = {}): DungeonGroupMember => ({ username, here: true, ready: false, ...over });
const group = (step: 'gathering' | 'ready', members: DungeonGroupMember[], over: object = {}) => ({
  step, groupId: 'g1', dungeonId: 'vault', roomId: 'room', expiresAt: NOW + 60_000, members, ...over,
}) as DungeonFinderState & { step: 'gathering' | 'ready' };

const ME = { username: 'alice', role: 'owner', gridPosition: 4 };
const BOB = { username: 'bob', role: 'member', gridPosition: 1 };

function stateWith(dungeonFinder?: DungeonFinderState, social: object = {}, top: object = {}): ServerStateMessage {
  return {
    username: 'alice',
    unlocked: [],
    party: { col: 0, row: 0, path: [] },
    dungeonFinder,
    social: { party: { id: 'p', members: [ME], henchmen: [] }, pendingInvites: [], ...social } as unknown as ClientSocialState,
    ...top,
  } as unknown as ServerStateMessage;
}

function setup(opensItself = true) {
  document.body.innerHTML = '<button id="dungeon-finder-line" hidden></button>';
  const listeners = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string) => void>();
  let connection: (connected: boolean) => void = () => {};
  let lastState: ServerStateMessage | null = null;
  const send = {
    sendAnswerDungeonOffer: vi.fn(() => true),
    sendReadyDungeonGroup: vi.fn(() => true),
    sendLeaveDungeonFinder: vi.fn(() => true),
    sendJoinDungeonFinder: vi.fn(() => true),
    sendAcceptPartyInvite: vi.fn(() => true),
  };
  const client = {
    get lastState() { return lastState; },
    subscribe: (l: (state: ServerStateMessage) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onServerError: (l: (message: string) => void) => { errors.add(l); return () => { errors.delete(l); }; },
    onConnection: (l: (connected: boolean) => void) => { connection = l; return () => {}; },
    ...send,
  } as unknown as GameClient;
  const options = {
    opensItself, getDungeon: (id: string) => DUNGEONS.find(d => d.id === id), openChoice: vi.fn(), goToRoom: vi.fn(), showBattle: vi.fn(),
  };
  const card = new DungeonFinderCard(client, options);
  const push = (state: ServerStateMessage) => { lastState = state; for (const l of [...listeners]) l(state); };
  return {
    card, client, options, send, push,
    fail: (message: string) => { for (const l of [...errors]) l(message); },
    connect: (connected: boolean) => connection(connected),
    choose: (dungeonId?: string) => openDungeonFinder(client, { foundDungeons: () => DUNGEONS }, dungeonId),
    listenerCount: () => listeners.size + errors.size,
  };
}

const line = () => document.getElementById('dungeon-finder-line')!;
const modal = () => document.querySelector<HTMLElement>('.finder-modal');
const button = (action: string) => document.querySelector<HTMLButtonElement>(`.finder-actions [data-finder="${action}"]`);
const toast = () => [...document.querySelectorAll('.toast')].map(el => el.textContent).join('|');

let t: ReturnType<typeof setup>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  t?.card.destroy();
  setCutsceneShowing(false);
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('the dungeon finder line', () => {
  it('shows only while the finder has something, with the time in line', () => {
    t = setup();
    t.push(stateWith());
    expect(line().hidden).toBe(true);
    expect(showDungeonGroup()).toBe(false);
    t.push(stateWith(queued({ dungeonIds: ['vault', 'a'] })));
    expect(line().hidden).toBe(false);
    expect(line().textContent).toContain('The <b>Vault, Dungeon a');
    expect(line().querySelector('.finder-line-time')!.textContent).toBe('< 1 min');
    vi.advanceTimersByTime(180_000);
    expect(line().querySelector('.finder-line-time')!.textContent).toBe('3 min');
    line().click();
    expect(t.options.openChoice).toHaveBeenCalled();
    expect(modal()).toBeNull();
    t.push(stateWith());
    expect(line().hidden).toBe(true);
    expect(toast()).toContain('no longer looking');
  });

  it('lets go of everything when the game is left', () => {
    t = setup();
    t.push(stateWith(offer()));
    t.card.destroy();
    expect(modal()).toBeNull();
    expect(line().hidden).toBe(true);
    expect(t.listenerCount()).toBe(0);
    expect(showDungeonGroup()).toBe(false);
  });
});

describe('a group the finder offers', () => {
  it('opens by itself once, and closing it is no answer', () => {
    t = setup();
    t.push(stateWith(offer()));
    expect(modal()!.textContent).toContain('Level 12');
    expect(modal()!.textContent).toContain('1 of 2 said yes');
    expect(unnamedControls(document.body)).toEqual([]);
    modal()!.querySelector<HTMLElement>('.player-options-close')!.click();
    t.push(stateWith(offer({ accepted: 2 })));
    vi.advanceTimersByTime(3000);
    expect(modal()).toBeNull();
    expect(t.send.sendAnswerDungeonOffer).not.toHaveBeenCalled();
    expect(line().dataset.urgent).toBe('true');
    line().click();
    expect(modal()).not.toBeNull();
    t.push(stateWith(offer({ groupId: 'g2' })));
    button('decline')!.click();
    expect(t.send.sendAnswerDungeonOffer).toHaveBeenCalledWith('g2', false);
  });

  it('sends one answer and waits for the server', () => {
    t = setup();
    t.push(stateWith(offer()));
    button('accept')!.click();
    expect(t.send.sendAnswerDungeonOffer).toHaveBeenCalledWith('g1', true);
    expect(button('accept')!.disabled).toBe(true);
    expect(button('decline')!.disabled).toBe(true);
    t.fail('That group is gone.');
    expect(button('accept')!.disabled).toBe(false);
    t.push(stateWith(offer({ answered: true, accepted: 2 })));
    expect(button('accept')!.disabled).toBe(true);
    expect(button('decline')!.disabled).toBe(false);
  });

  it('says so when an answer can\'t be sent, and waits for the connection', () => {
    t = setup();
    t.push(stateWith(offer()));
    t.send.sendAnswerDungeonOffer.mockReturnValueOnce(false);
    button('accept')!.click();
    expect(toast()).toContain(OFFLINE_NOTICE);
    expect(button('accept')!.disabled).toBe(false);
    t.connect(false);
    expect(button('accept')!.disabled).toBe(true);
    t.connect(true);
    expect(button('accept')!.disabled).toBe(false);
  });

  it('counts down from what the server says is left, whatever the clock here says', () => {
    t = setup();
    t.push(stateWith(offer({ expiresAt: NOW - 999_999, leftMs: 30_000 })));
    expect(modal()!.querySelector('.finder-time')!.textContent).toBe('Answer within 30 seconds.');
    vi.advanceTimersByTime(29_000);
    expect(modal()!.querySelector('.finder-time')!.textContent).toBe('Answer within 1 second.');
    vi.advanceTimersByTime(5000);
    expect(modal()!.querySelector('.finder-time')!.textContent).toBe('Time is up.');
  });

  it('warns about hired fighters only when there are some', () => {
    t = setup();
    t.push(stateWith(offer()));
    expect(modal()!.textContent).not.toContain('hired fighters');
    t.push(stateWith(offer(), { party: { id: 'p', members: [ME], henchmen: [{ id: 'h' }] } }));
    expect(modal()!.textContent).toContain('Your hired fighters leave');
  });

  it('waits for a cutscene and for a question that is open', () => {
    t = setup();
    setCutsceneShowing(true);
    t.push(stateWith(offer()));
    expect(modal()).toBeNull();
    setCutsceneShowing(false);
    const question = document.body.appendChild(document.createElement('div'));
    question.className = 'confirm-overlay';
    vi.advanceTimersByTime(2000);
    expect(modal()).toBeNull();
    question.remove();
    vi.advanceTimersByTime(1000);
    expect(modal()).not.toBeNull();
  });

  it('gives the server\'s reason for an end, once', () => {
    t = setup();
    t.push(stateWith(offer({ answered: true })));
    t.push(stateWith(queued(), {}, { dungeonFinderNote: 'Someone turned the group down.' }));
    expect(toast()).toBe('Someone turned the group down.');
    const gone = stateWith(undefined, {}, { dungeonFinderNote: 'Bob went offline.' });
    t.push(gone);
    expect(toast()).toBe('Bob went offline.');
    document.querySelectorAll('.toast').forEach(el => el.remove());
    t.push({ ...gone });
    expect(toast()).toBe('');
  });

  it('tells a player who comes back why the search ended', () => {
    t = setup();
    t.push(stateWith(undefined, {}, { dungeonFinderNote: 'You left the game for a minute.' }));
    expect(toast()).toBe('You left the game for a minute.');
  });

  it('closes with a word when the group falls through', () => {
    t = setup();
    t.push(stateWith(offer({ answered: true })));
    line().click();
    t.push(stateWith(queued()));
    expect(modal()).toBeNull();
    expect(toast()).toContain('You keep your place in line');
  });

  it('never opens by itself for staff who view a player', () => {
    t = setup(false);
    t.push(stateWith(offer()));
    vi.advanceTimersByTime(3000);
    expect(modal()).toBeNull();
    expect(line().hidden).toBe(false);
    line().click();
    expect(modal()).not.toBeNull();
  });
});

describe('a group on its way', () => {
  const invite = (over: Partial<PartyInvite> = {}) => [{ partyId: 'host', inviterUsername: 'bob', targetUsername: 'alice', timestamp: 1, finder: true, ...over }];

  it('knows what each member can do', () => {
    const away = group('gathering', [member('alice', { here: false }), member('bob')]);
    const here = group('gathering', [member('alice'), member('bob')]);
    const both = { party: { id: 'p', members: [ME, BOB] } };
    const asMember = { party: { id: 'p', members: [{ ...ME, role: 'member' }, { ...BOB, role: 'owner' }] } };
    const cases = [
      [away, { pendingInvites: invite({ accepted: true }) }, 'travelling'],
      [here, { pendingInvites: invite({ accepted: true }) }, 'waiting'],
      [away, { pendingInvites: invite() }, 'set_off'],
      [away, { pendingInvites: invite({ tripBlocked: 'Locked.' }) }, 'blocked'],
      [away, both, 'go'],
      [away, asMember, 'leader'],
      [here, both, 'ask'],
      [here, asMember, 'waiting'],
      [here, {}, 'waiting'],
    ] as const;
    for (const [finder, social, errand] of cases) expect(groupErrand(stateWith(finder, social), finder)).toBe(errand);
    expect(groupErrand(stateWith(away, both, { party: { col: 0, row: 0, path: [{ col: 1, row: 0 }] } }), away)).toBe('travelling');
  });

  it('offers the way on when the trip stopped', () => {
    t = setup();
    const away = group('gathering', [member('alice', { here: false }), member('bob')]);
    t.push(stateWith(away, { pendingInvites: invite() }));
    expect(modal()).toBeNull();
    expect(line().textContent).toContain('You stopped on the way');
    line().click();
    button('set_off')!.click();
    expect(t.send.sendAcceptPartyInvite).toHaveBeenCalledWith('host');

    t.push(stateWith(away, { pendingInvites: invite({ tripBlocked: 'The <i>gate is shut.' }) }));
    expect(modal()!.textContent).toContain('The <i>gate is shut.');
    expect(button('set_off')).toBeNull();

    t.push(stateWith(away));
    button('go')!.click();
    expect(t.options.goToRoom).toHaveBeenCalledWith('room');
    expect(modal()).toBeNull();
  });

  it('shows why the dungeon won\'t take the group instead of asking them to wait', () => {
    t = setup();
    const stuck = group('gathering', [member('alice'), member('bob')], { problem: 'bob must be <b>level 5.' });
    t.push(stateWith(stuck, { party: { id: 'p', members: [{ ...ME, role: 'member' }, { ...BOB, role: 'owner' }] } }));
    expect(line().textContent).toContain('won\'t let you in');
    line().click();
    expect(modal()!.textContent).toContain('bob must be <b>level 5.');
    expect(modal()!.textContent).not.toContain('Once everyone is here');
  });

  it('counts long waits by the server\'s clock too', () => {
    t = setup();
    t.push(stateWith(group('gathering', [member('alice'), member('bob', { here: false })], { expiresAt: NOW - 999_999, leftMs: 20 * 60_000 })));
    line().click();
    expect(modal()!.querySelector('.finder-time')!.textContent).toBe('The group waits for 20 min more.');
    t.push(stateWith(queued({ since: NOW - 999_999_999, waitedMs: 120_000 })));
    expect(line().querySelector('.finder-line-time')!.textContent).toBe('2 min');
  });

  it('asks before it ends the group', async () => {
    t = setup();
    t.push(stateWith(group('gathering', [member('alice'), member('bob', { here: false })])));
    line().click();
    button('leave')!.click();
    expect(t.send.sendLeaveDungeonFinder).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.confirm-overlay .confirm-ok, .confirm-overlay [data-confirm="ok"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.send.sendLeaveDungeonFinder).toHaveBeenCalledTimes(1);
  });

  it('asks each time whether the player is ready, and goes to the battle when the run starts', () => {
    t = setup();
    const asking = (over = {}, me = {}) => group('ready', [member('alice', me), member('bob', { ready: true })], over);
    t.push(stateWith(asking()));
    expect(modal()!.textContent).toContain('Are you ready?');
    button('ready')!.click();
    expect(t.send.sendReadyDungeonGroup).toHaveBeenCalledWith('g1', true);
    t.push(stateWith(asking({}, { ready: true })));
    button('not_ready')!.click();
    expect(t.send.sendReadyDungeonGroup).toHaveBeenLastCalledWith('g1', false);
    t.push(stateWith(asking()));
    button('later')!.click();
    expect(modal()).toBeNull();

    t.push(stateWith(group('gathering', [member('alice', { missed: true }), member('bob')], {}), { party: { id: 'p', members: [ME, BOB] } }));
    line().click();
    expect(modal()!.textContent).toContain('Wasn\'t ready');
    button('ask')!.click();
    expect(t.send.sendReadyDungeonGroup).toHaveBeenLastCalledWith('g1', true);
    modal()!.querySelector<HTMLElement>('.player-options-close')!.click();

    t.push(stateWith(asking({ expiresAt: NOW + 120_000 })));
    expect(modal()).not.toBeNull();
    t.push(stateWith(undefined, {}, { dungeon: { dungeonId: 'vault' } }));
    expect(modal()).toBeNull();
    expect(t.options.showBattle).toHaveBeenCalledTimes(1);
    expect(toast()).toBe('');
  });

  it('names the step in words', () => {
    const waiting = group('ready', [member('alice', { ready: true }), member('bob')]);
    expect(finderLine(stateWith(waiting), waiting, () => 'X')).toEqual({ title: 'Waiting for the others', sub: '1 of 2 ready · X', isUrgent: false });
    expect(finderEndedText(waiting, undefined)).toBe('The run didn\'t start.');
    expect(finderEndedText(group('gathering', []), undefined)).toBe('Your dungeon group is over.');
    expect(finderEndedText(undefined, queued())).toBeNull();
    expect(finderEndedText(group('gathering', []), waiting)).toBeNull();
  });
});

describe('choosing dungeons', () => {
  const box = (id: string) => modal()!.querySelector<HTMLInputElement>(`input[value="${id}"]`)!;
  const pick = (id: string) => { box(id).checked = !box(id).checked; box(id).dispatchEvent(new Event('change', { bubbles: true })); };

  it('takes up to three that a group can enter', () => {
    t = setup();
    t.push(stateWith());
    t.choose();
    expect(modal()!.querySelectorAll('input')).toHaveLength(4);
    expect(modal()!.textContent).toContain('The <b>Vault');
    expect(modal()!.textContent).toContain('Level 5+');
    expect(modal()!.textContent).toContain('Keep the game open');
    expect(modal()!.textContent).toContain('The usual size is 3 players');
    expect(unnamedControls(document.body)).toEqual([]);
    expect(button('join')!.disabled).toBe(true);
    for (const id of ['vault', 'a', 'b']) pick(id);
    expect(box('c').disabled).toBe(true);
    pick('b');
    expect(box('c').disabled).toBe(false);
    modal()!.querySelector('select')!.value = '3';
    button('join')!.click();
    expect(t.send.sendJoinDungeonFinder).toHaveBeenCalledWith(['vault', 'a'], 3);
    expect(button('join')!.disabled).toBe(true);
    t.fail('Pick another.');
    expect(button('join')!.disabled).toBe(false);
    button('join')!.click();
    t.push(stateWith(queued()));
    expect(modal()).toBeNull();
  });

  it('starts from the dungeon the player stands at', () => {
    t = setup();
    t.push(stateWith());
    t.choose('a');
    expect(box('a').checked).toBe(true);
    button('join')!.click();
    expect(t.send.sendJoinDungeonFinder).toHaveBeenCalledWith(['a'], undefined);
    vi.advanceTimersByTime(5000);
    expect(button('join')!.disabled).toBe(false);
  });

  it('adds the dungeon the player stands at to a search under way', () => {
    t = setup();
    t.push(stateWith(queued({ waitedMs: 0 })));
    t.choose('a');
    expect([box('vault').checked, box('a').checked]).toEqual([true, true]);
    t.push(stateWith(queued({ waitedMs: 60_000 })));
    expect(modal(), 'a passing minute is no change').not.toBeNull();
    button('join')!.click();
    expect(t.send.sendJoinDungeonFinder).toHaveBeenCalledWith(['vault', 'a'], undefined);
  });

  it('says why the dungeon the player stands at is left out when three are chosen', () => {
    t = setup();
    t.push(stateWith(queued({ dungeonIds: ['a', 'b', 'c'] })));
    t.choose('vault');
    expect(box('vault').checked).toBe(false);
    expect(modal()!.textContent).toContain('Untick one to look for The <b>Vault.');
    modal()!.querySelector<HTMLElement>('.player-options-close')!.click();
    t.choose('a');
    expect(modal()!.textContent).not.toContain('Untick one');
  });

  it('changes or stops a search under way', () => {
    t = setup();
    t.push(stateWith(queued({ minSize: 2 })));
    t.choose();
    expect(modal()!.querySelector('select')!.value).toBe('2');
    button('join')!.click();
    expect(t.send.sendJoinDungeonFinder).not.toHaveBeenCalled();
    expect(modal()).toBeNull();
    t.choose();
    button('stop')!.click();
    expect(t.send.sendLeaveDungeonFinder).toHaveBeenCalled();
    t.push(stateWith());
    expect(modal()).toBeNull();
  });

  it('lets a plain member stop but not choose', () => {
    t = setup();
    t.push(stateWith(queued(), { party: { id: 'p', members: [{ ...ME, role: 'member' }, { ...BOB, role: 'owner' }] } }));
    t.choose();
    expect(modal()!.querySelector('fieldset')!.disabled).toBe(true);
    expect(button('join')).toBeNull();
    expect(button('stop')).not.toBeNull();
  });
});
