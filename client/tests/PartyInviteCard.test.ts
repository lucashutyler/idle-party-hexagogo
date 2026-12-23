import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PartyInvite, ServerStateMessage } from '@idle-party-rpg/shared';
import { PartyInviteCard } from '../src/ui/PartyInviteCard';
import { LEADER_PROMPTS_STORAGE_KEY } from '../src/ui/PartyPrompts';
import type { GameClient } from '../src/network/GameClient';

type StateListener = (state: ServerStateMessage) => void;
type Patch = Record<string, unknown>;

function invite(inviter: string, timestamp: number, extra: Partial<PartyInvite> = {}): PartyInvite {
  return { partyId: `party_${inviter}`, inviterUsername: inviter, targetUsername: 'alice', timestamp, ...extra };
}

const solo = { id: 'p_alice', members: [{ username: 'alice', role: 'owner', gridPosition: 4 }], henchmen: [] };

function makeState(invites: PartyInvite[], social: Patch = {}, top: Patch = {}): ServerStateMessage {
  return {
    username: 'alice',
    social: { party: solo, pendingInvites: invites, notifications: [], ...social },
    ...top,
  } as unknown as ServerStateMessage;
}

function setup(initial?: ServerStateMessage) {
  document.body.innerHTML = '';
  const listeners = new Set<StateListener>();
  let lastState: ServerStateMessage | null = initial ?? null;
  const sendAcceptPartyInvite = vi.fn();
  const sendDeclinePartyInvite = vi.fn();
  const sendPromotePartyLeader = vi.fn();
  const sendStopPartyTrip = vi.fn();
  const sendAnswerPartyJoinRequest = vi.fn();
  const gameClient = {
    get lastState() { return lastState; },
    subscribe: (l: StateListener, opts?: { replay?: boolean }) => {
      listeners.add(l);
      if (opts?.replay && lastState) l(lastState);
      return () => { listeners.delete(l); };
    },
    sendAcceptPartyInvite,
    sendDeclinePartyInvite,
    sendPromotePartyLeader,
    sendStopPartyTrip,
    sendAnswerPartyJoinRequest,
  } as unknown as GameClient;
  const openParty = vi.fn();
  const card = new PartyInviteCard(gameClient, openParty, vi.fn());
  document.body.appendChild(card.root);

  const push = (invites: PartyInvite[], social: Patch = {}, top: Patch = {}) => {
    lastState = makeState(invites, social, top);
    for (const l of listeners) l(lastState);
  };
  const cards = () => [...document.querySelectorAll<HTMLElement>('.party-invite-list .party-invite-card')];
  const inviters = () => cards().map(c => c.querySelector('strong')!.textContent);
  const button = (inviter: string, cls: string) =>
    document.querySelector<HTMLButtonElement>(`.party-invite-card[data-card="invite:party_${inviter}"] .${cls}`);

  return { push, cards, inviters, button, openParty, sendAcceptPartyInvite, sendDeclinePartyInvite, sendStopPartyTrip, sendAnswerPartyJoinRequest };
}

function press(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
}

async function answerConfirm(ok: boolean): Promise<void> {
  (document.querySelector(ok ? '.confirm-ok' : '.confirm-cancel') as HTMLButtonElement).click();
  await Promise.resolve();
  await Promise.resolve();
}

describe('PartyInviteCard', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointercancel'));
    document.body.innerHTML = '';
  });

  it('shows one card per invite, newest first, at most two and then how many more', () => {
    const t = setup();
    t.push([invite('bob', 1)]);
    expect(t.inviters()).toEqual(['bob']);
    expect(document.querySelector('.party-invite-more')).toBeNull();

    t.push([invite('bob', 1), invite('carol', 3), invite('dave', 2), invite('erin', 0)]);
    expect(t.inviters()).toEqual(['carol', 'dave']);
    const more = document.querySelector('.party-invite-more') as HTMLButtonElement;
    expect(more.textContent).toBe('+2 more');

    more.click();
    expect(t.openParty).toHaveBeenCalledOnce();
  });

  it('paints from the last state when it mounts', () => {
    const t = setup(makeState([invite('bob', 1)]));
    expect(t.inviters()).toEqual(['bob']);
  });

  it('says where the inviting party is, when the invite says', () => {
    const t = setup();
    t.push([
      invite('bob', 3, { roomName: 'Camp', zoneName: 'Test Vale', sameMap: true }),
      invite('carol', 2, { sameMap: false }),
    ]);
    const where = () => t.cards().map(c => c.querySelector('.party-invite-where')?.textContent ?? null);
    expect(where()).toEqual(['In Camp, Test Vale', 'On another map']);
    expect(t.cards()[0].textContent).toContain('bob invited you to their party');

    t.push([invite('dave', 1)]);
    expect(where()).toEqual([null]);
  });

  it('follows a moving party on its card without building the card again', () => {
    const t = setup();
    const at = (roomName: string) => ({ roomName, zoneName: 'Test Vale', sameMap: true });
    t.push([invite('bob', 1, at('Lane'))]);
    const bob = t.cards()[0];
    expect(bob.classList.contains('party-invite-card-enter')).toBe(true);

    t.push([invite('bob', 1, at('Bend'))]);
    expect(t.cards()[0]).toBe(bob);
    expect(bob.querySelector('.party-invite-where')?.textContent).toBe('In Bend, Test Vale');

    t.push([invite('carol', 2), invite('bob', 1, at('Camp'))]);
    const [carolCard, bobCard] = t.cards();
    expect(carolCard.classList.contains('party-invite-card-enter')).toBe(true);
    expect(bobCard.classList.contains('party-invite-card-enter')).toBe(false);
    expect(bobCard.querySelector('.party-invite-where')?.textContent).toBe('In Camp, Test Vale');
  });

  it('joins at once from a solo party with no hires in the same room', () => {
    const t = setup();
    t.push([invite('bob', 1, { sameRoom: true })]);

    expect(t.button('bob', 'party-invite-join')!.textContent).toBe('Join');
    t.button('bob', 'party-invite-join')!.click();

    expect(t.sendAcceptPartyInvite).toHaveBeenCalledWith('party_bob');
    expect(document.querySelector('.confirm-ok')).toBeNull();
  });

  it('asks before travelling to a party in another room', async () => {
    const t = setup();
    t.push([invite('bob', 1, { roomName: 'Camp', zoneName: 'Vale', sameMap: true })]);

    expect(t.button('bob', 'party-invite-join')!.textContent).toBe('Travel');
    t.button('bob', 'party-invite-join')!.click();
    expect(document.querySelector('.confirm-title')?.textContent).toBe('Travel to bob\'s party?');
    expect(document.querySelector('.confirm-body')?.textContent).toContain('in Camp, Vale');
    await answerConfirm(true);
    expect(t.sendAcceptPartyInvite).toHaveBeenCalledWith('party_bob');
  });

  it('says up front why a party can\'t be reached, with Travel off, and opens it again once it can', () => {
    const t = setup();
    const blocked = 'You can\'t travel there yet. Level 5 is required to enter this room.';
    t.push([invite('bob', 1, { roomName: 'Camp', zoneName: 'Vale', sameMap: true, tripBlocked: blocked })]);

    expect(t.cards()[0].querySelector('.party-invite-blocked')?.textContent).toContain(blocked);
    expect(t.button('bob', 'party-invite-join')!.disabled).toBe(true);
    t.button('bob', 'party-invite-join')!.click();
    expect(document.querySelector('.confirm-title')).toBeNull();
    expect(t.sendAcceptPartyInvite).not.toHaveBeenCalled();
    expect(t.button('bob', 'party-invite-decline')!.disabled).toBe(false);

    t.push([invite('bob', 1, { roomName: 'Camp', zoneName: 'Vale', sameMap: true })]);
    expect(t.cards()[0].querySelector('.party-invite-blocked')).toBeNull();
    expect(t.button('bob', 'party-invite-join')!.disabled).toBe(false);
  });

  it('leads with the trip under way, which Stop ends', () => {
    const t = setup();
    t.push([invite('carol', 5), invite('bob', 1, { accepted: true })]);

    expect(t.cards()[0].classList.contains('party-trip-card')).toBe(true);
    expect(t.cards()[0].textContent).toContain('On your way to bob\'s party');
    (document.querySelector('.party-trip-stop') as HTMLButtonElement).click();
    expect(t.sendStopPartyTrip).toHaveBeenCalled();
  });

  it('shows a request to join with Accept and Decline', () => {
    const t = setup();
    t.push([], { joinRequests: [{ requesterUsername: 'dave', partyId: 'p_alice', targetUsername: 'alice', timestamp: 3, expiresAt: 4 }] });

    expect(t.cards()[0].textContent).toContain('dave asked to join your party');
    (document.querySelector('.party-request-card .party-invite-join') as HTMLButtonElement).click();
    expect(t.sendAnswerPartyJoinRequest).toHaveBeenCalledWith('dave', true);
    (document.querySelector('.party-request-card .party-invite-decline') as HTMLButtonElement).click();
    expect(t.sendAnswerPartyJoinRequest).toHaveBeenCalledWith('dave', false);
  });

  it.each([
    ['in a dungeon', {}, { dungeon: { dungeonId: 'pit', name: 'Pit', floor: 1, totalFloors: 2, isBossFloor: false } }, 'Your dungeon run will end.'],
    ['with a pot', {}, { dungeon: { dungeonId: 'pit', name: 'Pit', floor: 1, totalFloors: 2, isBossFloor: false, roguelike: { boons: [], pot: { gold: 1240, itemCount: 6 } } } },
      'Your dungeon run will end. You lose your pot: 1,240 gold and 6 items.'],
    ['with other players', {
      party: { id: 'p_carol', members: [{ username: 'carol', role: 'owner', gridPosition: 4 }, { username: 'alice', role: 'member', gridPosition: 1 }], henchmen: [] },
    }, {}, 'You will leave carol\'s party.'],
    ['with hires', { party: { ...solo, henchmen: [{ instanceId: 'h1', henchmanId: 'hm', gridPosition: 0, mapId: 'm' }] } }, {}, 'Your hired fighters will leave.'],
  ])('asks before joining %s', async (_label, social, top, line) => {
    const t = setup();
    t.push([invite('bob', 1, { sameRoom: true })], social, top);

    t.button('bob', 'party-invite-join')!.click();
    expect(document.querySelector('.confirm-title')?.textContent).toBe('Join bob\'s party?');
    expect(document.querySelector('.confirm-body')?.textContent).toContain(line);
    expect(t.sendAcceptPartyInvite).not.toHaveBeenCalled();
    await answerConfirm(false);
    expect(t.sendAcceptPartyInvite).not.toHaveBeenCalled();

    t.button('bob', 'party-invite-join')!.click();
    await answerConfirm(true);
    expect(t.sendAcceptPartyInvite).toHaveBeenCalledWith('party_bob');
  });

  it('declines', () => {
    const t = setup();
    t.push([invite('bob', 1)]);

    t.button('bob', 'party-invite-decline')!.click();

    expect(t.sendDeclinePartyInvite).toHaveBeenCalledWith('party_bob');
    expect(t.sendAcceptPartyInvite).not.toHaveBeenCalled();
  });

  it('puts off only the invite Later was pressed on, until that invite ends', () => {
    const t = setup();
    t.push([invite('bob', 2), invite('carol', 1)]);

    t.button('bob', 'party-invite-later')!.click();
    expect(t.inviters()).toEqual(['carol']);
    t.push([invite('bob', 2), invite('carol', 1)]);
    expect(t.inviters()).toEqual(['carol']);

    t.push([invite('carol', 1)]);
    t.push([invite('bob', 5), invite('carol', 1)]);
    expect(t.inviters()).toEqual(['bob', 'carol']);
  });

  it('takes a card down when its invite leaves the state', () => {
    const t = setup();
    t.push([invite('bob', 1)]);
    expect(t.cards()).toHaveLength(1);

    t.push([]);
    expect(t.cards()).toHaveLength(0);
    expect(document.querySelector('.party-invite-list')!.innerHTML).toBe('');
  });

  it('holds a repaint while a card button is pressed, so the tap still lands', () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.push([invite('bob', 1, { sameRoom: true })]);
      const join = t.button('bob', 'party-invite-join')!;

      press(join);
      t.push([invite('carol', 2), invite('bob', 1, { sameRoom: true })]);
      expect(t.button('bob', 'party-invite-join')).toBe(join);
      expect(t.inviters()).toEqual(['bob']);

      join.click();
      expect(t.sendAcceptPartyInvite).toHaveBeenCalledWith('party_bob');
      vi.advanceTimersByTime(0);
      expect(t.inviters()).toEqual(['carol', 'bob']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no leader prompt in a solo party', () => {
    setup(makeState([]));
    expect(document.querySelector('.party-prompt-card')).toBeNull();
    expect(localStorage.getItem(LEADER_PROMPTS_STORAGE_KEY)).toBeNull();
  });
});
