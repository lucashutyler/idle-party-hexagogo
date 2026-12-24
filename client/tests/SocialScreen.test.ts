import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerLook, PlayerPlace, ServerStateMessage } from '@idle-party-rpg/shared';
import { SocialScreen } from '../src/screens/SocialScreen';
import { dismissTop } from '../src/ui/ModalStack';
import { dismissMapToast } from '../src/ui/MapToast';
import { installGuestGuard, setVisitingFrom } from '../src/ui/visiting';
import * as openHallFloorModule from '../src/ui/openHallFloor';
import * as openHomesModule from '../src/ui/openHomes';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { unnamedControls } from './accessibleNames';

type StateListener = (state: ServerStateMessage) => void;
type SocialPatch = Record<string, unknown>;

function makeState(inviters: string[], social: SocialPatch = {}, top: SocialPatch = {}): ServerStateMessage {
  return {
    username: 'alice',
    party: { col: 0, row: 0 },
    otherPlayers: [],
    character: { inventory: {}, level: 30 },
    itemDefinitions: {},
    social: {
      party: {
        id: 'p0',
        members: [{ username: 'alice', role: 'owner', gridPosition: 4 }],
        henchmen: [],
      },
      pendingInvites: inviters.map(name => ({ partyId: `party_${name}`, inviterUsername: name, sameRoom: true })),
      outgoingPartyInvites: [],
      onlinePlayers: ['alice'],
      ...social,
    },
    ...top,
  } as unknown as ServerStateMessage;
}

const partyOfThree = {
  party: {
    id: 'p0',
    members: [
      { username: 'alice', role: 'owner', gridPosition: 4 },
      { username: 'bob', role: 'member', gridPosition: 2 },
      { username: 'carol', role: 'leader', gridPosition: 6 },
    ],
    henchmen: [],
  },
};

function setup() {
  document.body.innerHTML = '<div id="social"></div>';
  const listeners = new Set<StateListener>();
  let lastState: ServerStateMessage | null = null;
  const sends: Record<string, ReturnType<typeof vi.fn>> = {};
  let serverError: (message: string, code?: string) => void = () => {};
  let profileListener: (profile: unknown) => void = () => {};
  let scoresListener: (message: unknown) => void = () => {};
  let placesListener: (places: ReadonlyMap<string, PlayerPlace>) => void = () => {};

  const gameClient = new Proxy({
    get lastState() { return lastState; },
    subscribe: (l: StateListener) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onResume: () => () => {},
    onServerError: (l: typeof serverError) => { serverError = l; return () => {}; },
    onReportResult: () => {},
    onPlayerLocations: (l: typeof placesListener) => { placesListener = l; return () => {}; },
    requestPlayerLocations: vi.fn(() => true),
    onPlayerProfile: (l: (profile: unknown) => void) => { profileListener = l; return () => {}; },
    onGuildList: () => () => {},
    onDungeonRecords: () => () => {}, onSeason: () => () => {}, sendRequestSeason: () => true,
    onFriendInvites: () => () => {},
    onConnection: () => () => {},
    onGuildLeaderboard: (l: (message: unknown) => void) => { scoresListener = l; return () => {}; },
  }, {
    get(target, prop: string) {
      if (prop in target) return target[prop as keyof typeof target];
      if (prop.startsWith('send')) return (sends[prop] ??= vi.fn());
      return undefined;
    },
  }) as unknown as GameClient;

  const worldCache = {
    hasArenas: () => false,
    hasGuildHall: () => false,
    getSkillContent: () => ({ skills: {} }),
    getTileOn: () => ({ zone: 'zone_key' }),
    getSlotSchedule: () => [],
    foundDungeons: () => [{ id: 'vault', name: 'The <b>Vault', floors: [] }],
    getDungeon: (id: string) => id === 'vault' ? { id, name: 'The <b>Vault', floors: [] } : undefined,
  } as unknown as WorldCache;
  const screen = new SocialScreen('social', gameClient, worldCache);

  const pushState = (state: ServerStateMessage) => {
    lastState = state;
    for (const l of listeners) l(lastState);
  };
  const push = (inviters: string[], social: SocialPatch = {}, top: SocialPatch = {}) =>
    pushState(makeState(inviters, social, top));
  const acceptBtn = (inviter: string) =>
    document.querySelector(`.social-accept-invite[data-party-id="party_${inviter}"]`) as HTMLButtonElement | null;
  const send = (name: string) => (sends[name] ??= vi.fn());
  const tab = (id: string) => document.querySelector(`[data-seg="${id}"]`) as HTMLButtonElement;
  const badge = (id: string) => tab(id).querySelector('.ui-segment-badge')?.textContent ?? null;
  const panel = () => document.querySelector('.social-panel') as HTMLElement;

  const places = (byName: Record<string, PlayerPlace>) => placesListener(new Map(Object.entries(byName)));
  return { screen, gameClient, places, push, acceptBtn, send, tab, badge, panel, listeners, profile: (p: unknown) => profileListener(p), scores: (m: unknown) => scoresListener(m), serverError: (message: string, code?: string) => serverError(message, code) };
}

function press(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
}

describe('SocialScreen guild hall', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('shows the hall the player has found, before the map was ever opened, and says when there is none yet', () => {
    const t = setup();
    const showRoom = vi.fn();
    const openRoom = vi.fn();
    t.screen.setShowRoom(showRoom, openRoom);
    const social = { guild: { id: 'g', name: 'Guild', leaderUsername: 'bob' }, guildMembers: [{ username: 'alice', role: 'member' }] };
    const button = () => document.querySelector<HTMLElement>('[data-guild-tool="hall"]');
    t.push([], social);
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    expect(button()).toBeNull();
    Object.assign((t.screen as unknown as { worldCache: object }).worldCache, {
      hasGuildHall: () => true, foundGuildHall: (unlocked: string[], mapId: string) => (unlocked.includes('hall') && mapId === 'isle' ? { id: 'hall' } : undefined),
    });
    t.push([], social, { unlocked: [], currentMapId: 'isle' });
    button()!.click();
    expect(openRoom).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('haven\'t found a guild hall yet');
    t.push([], social, { unlocked: ['hall'], currentMapId: 'isle' });
    button()!.click();
    expect(openRoom).toHaveBeenCalledWith('hall');
  });
});

describe('SocialScreen guild events', () => {
  afterEach(() => { sessionStorage.clear(); document.body.innerHTML = ''; });

  it('name a dungeon only once the player has found it', () => {
    const t = setup();
    const cave = { id: 'cave', name: 'Secret Cave' };
    Object.assign((t.screen as unknown as { worldCache: object }).worldCache, {
      getDungeon: (id: string) => (id === 'cave' ? cave : undefined),
      foundDungeons: (unlocked: string[]) => (unlocked.includes('entrance') ? [cave] : []),
    });
    const event = (id: string, dungeonId: string) => ({ id, title: id, dungeonId, startsAt: Date.now() + 60_000, createdBy: 'bob', replies: [] });
    const social = { guild: { id: 'g', name: 'Guild', leaderUsername: 'bob' }, guildMembers: [{ username: 'alice', role: 'member' }], guildEvents: [event('raid', 'cave'), event('old', 'deleted')] };
    t.push([], social, { unlocked: [] });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    const planned = () => [...document.querySelectorAll('.guild-event')].map(el => el.querySelectorAll('.social-user-sub')[1].textContent);
    expect(planned()).toEqual(['Planned by bob · a dungeon you haven\'t found', 'Planned by bob']);
    t.push([], social, { unlocked: ['entrance'] });
    expect(planned()).toEqual(['Planned by bob · Secret Cave', 'Planned by bob']);
  });
});

describe('SocialScreen gift refusals', () => {
  afterEach(() => {
    dismissMapToast();
    document.body.innerHTML = '';
  });

  it('shows the reason a gift was refused', () => {
    const t = setup();

    t.serverError('That player can\'t receive gifts', 'gift_refused');

    expect(document.querySelector('.map-toast')?.textContent).toBe('That player can\'t receive gifts');
  });

  it('shows the reason a party action was refused', () => {
    const t = setup();

    t.serverError('That party is in a dungeon right now.', 'party_refused');

    expect(document.querySelector('.map-toast')?.textContent).toBe('That party is in a dungeon right now.');
  });

  it.each([
    ['guild_refused', 'They already have an invite to your guild.'],
    ['friend_refused', 'You\'ve sent a lot of friend requests. Try again in a few minutes.'],
  ])('shows the reason for a %s', (code, message) => {
    const t = setup();

    t.serverError(message, code);

    expect(document.querySelector('.map-toast')?.textContent).toBe(message);
  });

  it('leaves other server errors alone', () => {
    const t = setup();

    t.serverError('Invalid message format');

    expect(document.querySelector('.map-toast')).toBeNull();
  });

  it('says why an item a quest needs was kept back', () => {
    const t = setup();

    t.serverError('Test Key is needed for a quest.', 'item_protected');

    expect(document.querySelector('.map-toast')?.textContent).toBe('Test Key is needed for a quest.');
  });
});

describe('SocialScreen pickers and quest items', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const pickerIds = () => [...document.querySelectorAll<HTMLElement>('.trade-picker-row .trade-qty-inc, .trade-picker-row .gift-qty-inc')]
    .map(btn => btn.dataset.itemId);
  const bag = { character: { inventory: { test_key: 1, test_pebble: 3 }, level: 30, questKeptItemIds: ['test_key'] } };

  it('leaves them out of the gift picker', () => {
    const t = setup();
    t.push([], {}, bag);
    t.screen.onActivate();
    t.screen.openGiftModal('bob');
    expect(pickerIds()).toEqual(['test_pebble']);
    t.screen.dismissGiftModal();
  });

  it('leaves them out of the trade picker', () => {
    const t = setup();
    t.push([], { proposedTrades: [] }, bag);
    t.screen.openTradeModal('bob');
    expect(pickerIds()).toEqual(['test_pebble']);
    t.screen.dismissTradeModal();
  });
});

function stubSheetViewport(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {} }));
}

async function answerConfirm(ok: boolean): Promise<void> {
  const button = document.querySelector(ok ? '.confirm-ok' : '.confirm-cancel') as HTMLButtonElement;
  button.click();
  await Promise.resolve();
  await Promise.resolve();
}

describe('SocialScreen segments', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('reaches every sub-view from its segments and saves the choice', () => {
    const t = setup();
    expect(t.tab('party').getAttribute('aria-selected')).toBe('true');
    expect([...document.querySelectorAll('[data-seg]')].map(b => b.getAttribute('data-seg'))).toEqual(['party', 'people', 'guild']);

    for (const id of ['people', 'guild']) {
      t.tab(id).click();
      expect(t.tab(id).getAttribute('aria-selected')).toBe('true');
      expect(sessionStorage.getItem('socialSubTab')).toBe(id);
    }
    t.screen.onDeactivate();
  });

  it('opens People on Friends from the old Friends and Ranks views and notification targets', () => {
    const t = setup();
    t.screen.setSubTab('friends');
    expect(sessionStorage.getItem('socialSubTab')).toBe('people');
    expect(sessionStorage.getItem('socialPeopleFilter')).toBe('friends');

    t.screen.setSubTab('party');
    t.screen.setSubTab('ranks');
    expect(sessionStorage.getItem('socialSubTab')).toBe('people');
    expect(sessionStorage.getItem('socialPeopleFilter')).toBe('all');

    sessionStorage.setItem('socialSubTab', 'users');
    const reloaded = setup();
    expect(reloaded.tab('people').getAttribute('aria-selected')).toBe('true');
  });

  it('ignores unknown sub-views', () => {
    const t = setup();
    t.screen.setSubTab('nonsense');
    expect(t.tab('party').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps badge counts live on the matching segments', () => {
    const t = setup();
    t.push(['bob']);
    t.screen.onActivate();
    expect(t.badge('party')).toBe('1');
    expect(t.badge('people')).toBeNull();

    t.push(['bob', 'carol'], { incomingFriendRequests: [{ fromUsername: 'dave' }], joinRequests: [{ requesterUsername: 'erin', partyId: 'p0', targetUsername: 'alice', timestamp: 1, expiresAt: 2 }] });
    expect(t.badge('party')).toBe('3');
    expect(t.badge('people')).toBe('1');

    t.push([], { pendingInvites: [{ partyId: 'party_bob', inviterUsername: 'bob', accepted: true }] });
    expect(t.badge('party')).toBeNull();
    expect(t.badge('people')).toBeNull();
    t.screen.onDeactivate();
  });
});

describe('SocialScreen windows', () => {
  it('closes the homes and guild hall windows when another screen opens', () => {
    const [homes, hall] = [vi.spyOn(openHomesModule, 'closeHomes'), vi.spyOn(openHallFloorModule, 'closeHallFloor')];
    const t = setup();
    t.screen.onActivate();
    t.screen.onDeactivate();
    expect(homes).toHaveBeenCalled();
    expect(hall).toHaveBeenCalled();
  });
});

describe('SocialScreen party panel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
  });

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointercancel'));
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('holds a structural rebuild while an invite button is pressed', () => {
    const t = setup();
    t.push(['bob']);
    t.screen.onActivate();
    const btn = t.acceptBtn('bob')!;

    press(btn);
    t.push(['bob', 'carol']);
    expect(t.acceptBtn('bob')).toBe(btn);
    expect(t.acceptBtn('carol')).toBeNull();

    btn.click();
    expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_bob');

    vi.advanceTimersByTime(0);
    expect(t.acceptBtn('carol')).not.toBeNull();
    t.screen.onDeactivate();
  });

  it('rebuilds immediately when nothing is pressed', () => {
    const t = setup();
    t.push(['bob']);
    t.screen.onActivate();

    t.push(['bob', 'carol']);
    expect(t.acceptBtn('carol')).not.toBeNull();
    t.screen.onDeactivate();
  });

  it('shows empty grid spots without any text', () => {
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    const cells = [...document.querySelectorAll('.social-party-cell')];
    expect(cells).toHaveLength(9);
    expect(cells.filter(c => !c.classList.contains('occupied')).every(c => c.textContent === '')).toBe(true);
    expect(t.panel().textContent).not.toContain('Empty');
    t.screen.onDeactivate();
  });

  it('listens for document touchmove only during a drag', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    const touchmoveAdds = () => add.mock.calls.filter(c => c[0] === 'touchmove').length;
    const touchmoveRemoves = () => remove.mock.calls.filter(c => c[0] === 'touchmove').length;
    expect(touchmoveAdds()).toBe(0);

    const selfCell = document.querySelector('.social-party-cell[data-pos="4"]') as HTMLElement;
    selfCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(touchmoveAdds()).toBe(1);
    expect(document.querySelector('.party-drag-ghost')).not.toBeNull();

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(touchmoveRemoves()).toBe(1);
    expect(document.querySelector('.party-drag-ghost')).toBeNull();
    t.screen.onDeactivate();
    add.mockRestore();
    remove.mockRestore();
  });

  it('does not start a drag from another player\'s cell', () => {
    const t = setup();
    t.push([], partyOfThree);
    t.screen.onActivate();
    const bobCell = document.querySelector('.social-party-cell[data-pos="2"]') as HTMLElement;
    bobCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(document.querySelector('.party-drag-ghost')).toBeNull();
    t.screen.onDeactivate();
  });

  it('moves to a tapped empty spot, and a refused move puts the grid back', () => {
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    const empty = document.querySelector('.social-party-cell[data-pos="0"]') as HTMLElement;
    empty.click();
    expect(t.send('sendSetPartyGridPosition')).toHaveBeenCalledWith(0, undefined);

    vi.advanceTimersByTime(400);
    expect(document.querySelector('.social-party-cell[data-pos="0"]')!.classList.contains('occupied')).toBe(true);

    vi.advanceTimersByTime(2000);
    expect(document.querySelector('.social-party-cell[data-pos="0"]')!.classList.contains('occupied')).toBe(false);
    expect(document.querySelector('.social-party-cell[data-pos="4"]')!.classList.contains('occupied')).toBe(true);
    t.screen.onDeactivate();
  });

  it('keeps the panel live when a move never reports its animation ending', () => {
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    (document.querySelector('.social-party-cell[data-pos="0"]') as HTMLElement).click();
    vi.advanceTimersByTime(400);

    t.push(['bob']);
    expect(t.acceptBtn('bob')).not.toBeNull();
    t.screen.onDeactivate();
  });
});

describe('SocialScreen confirmations', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it.each([
    ['.social-kick-btn[data-username="bob"]', 'sendKickPartyMember', ['bob']],
    ['.social-transfer-btn[data-username="bob"]', 'sendTransferPartyOwnership', ['bob']],
    ['.social-party-leave-btn', 'sendLeaveParty', []],
  ])('%s asks first and only then sends', async (selector, sendName, args) => {
    const t = setup();
    t.push([], partyOfThree);
    t.screen.onActivate();

    (document.querySelector(selector) as HTMLButtonElement).click();
    expect(t.send(sendName)).not.toHaveBeenCalled();
    await answerConfirm(false);
    expect(t.send(sendName)).not.toHaveBeenCalled();

    (document.querySelector(selector) as HTMLButtonElement).click();
    await answerConfirm(true);
    expect(t.send(sendName)).toHaveBeenCalledWith(...args);
    t.screen.onDeactivate();
  });

  describe('while the party is in a dungeon', () => {
    const inDungeon = { dungeon: { dungeonId: 'pit', name: 'Pit', floor: 1, totalFloors: 2, isBossFloor: false } };
    const RUN_ENDS = 'Your party\'s dungeon run will end for everyone in it.';
    const confirmBody = () => document.querySelector('.confirm-body')!.textContent;

    it.each([
      ['.social-kick-btn[data-username="bob"]', 'sendKickPartyMember', ['bob']],
      ['.social-party-leave-btn', 'sendLeaveParty', []],
    ])('%s warns that the run ends for everyone', async (selector, sendName, args) => {
      const t = setup();
      t.push([], partyOfThree, inDungeon);
      t.screen.onActivate();

      (document.querySelector(selector) as HTMLButtonElement).click();
      expect(confirmBody()).toContain(RUN_ENDS);
      expect(t.send(sendName)).not.toHaveBeenCalled();
      await answerConfirm(true);
      expect(t.send(sendName)).toHaveBeenCalledWith(...args);
      t.screen.onDeactivate();
    });

    it.each([
      ['.social-kick-btn[data-username="bob"]'],
      ['.social-party-leave-btn'],
    ])('%s says that every pot goes with a roguelike run', (selector) => {
      const t = setup();
      t.push([], partyOfThree, { dungeon: { ...inDungeon.dungeon, roguelike: { boons: [], pot: { gold: 1240, itemCount: 6 } } } });
      t.screen.onActivate();
      (document.querySelector(selector) as HTMLButtonElement).click();
      expect(confirmBody()).toContain(`${RUN_ENDS} Everyone in it loses their pot. Yours holds 1,240 gold and 6 items.`);
      t.screen.onDeactivate();
    });

    it('asks before accepting an invite, with the same warning', async () => {
      const t = setup();
      t.push(['dave'], partyOfThree, inDungeon);
      t.screen.onActivate();

      t.acceptBtn('dave')!.click();
      expect(confirmBody()).toContain(RUN_ENDS);
      expect(t.send('sendAcceptPartyInvite')).not.toHaveBeenCalled();
      await answerConfirm(false);
      expect(t.send('sendAcceptPartyInvite')).not.toHaveBeenCalled();

      t.acceptBtn('dave')!.click();
      await answerConfirm(true);
      expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_dave');
      t.screen.onDeactivate();
    });

    it('says nothing of an empty pot to a lone player', () => {
      const t = setup();
      t.push(['dave'], {}, { dungeon: { ...inDungeon.dungeon, roguelike: { boons: [], pot: { gold: 0, itemCount: 0 } } } });
      t.screen.onActivate();
      t.acceptBtn('dave')!.click();
      expect(confirmBody()).toBe('You will leave your current party. Your dungeon run will end.');
      t.screen.onDeactivate();
    });

    it('asks a lone player too', async () => {
      const t = setup();
      t.push(['dave'], {}, inDungeon);
      t.screen.onActivate();

      t.acceptBtn('dave')!.click();
      expect(confirmBody()).toBe('You will leave your current party. Your dungeon run will end.');
      expect(t.send('sendAcceptPartyInvite')).not.toHaveBeenCalled();
      await answerConfirm(true);
      expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_dave');
      t.screen.onDeactivate();
    });

  });

  describe('outside a dungeon', () => {
    it('accepts an invite in one tap from a solo party with no hires', () => {
      const t = setup();
      t.push(['dave']);
      t.screen.onActivate();

      t.acceptBtn('dave')!.click();

      expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_dave');
      expect(document.querySelector('.confirm-ok')).toBeNull();
      t.screen.onDeactivate();
    });

    it.each([
      ['with other players, as the owner', partyOfThree, 'You will leave your party, and another member becomes its owner.'],
      ['with other players, as a member', {
        party: { id: 'p0', members: [{ username: 'bob', role: 'owner', gridPosition: 2 }, { username: 'alice', role: 'member', gridPosition: 4 }], henchmen: [] },
      }, 'You will leave bob\'s party.'],
      ['with hires', {
        party: { id: 'p0', members: [{ username: 'alice', role: 'owner', gridPosition: 4 }], henchmen: [{ instanceId: 'h1', henchmanId: 'hm', gridPosition: 0, mapId: 'm' }] },
      }, 'You will leave your current party. Your hired fighters will leave.'],
    ])('asks before accepting %s, the way the invite card does', async (_label, social, body) => {
      const t = setup();
      t.push(['dave'], social);
      t.screen.onActivate();

      t.acceptBtn('dave')!.click();
      expect(document.querySelector('.confirm-title')!.textContent).toBe('Join dave\'s party?');
      expect(document.querySelector('.confirm-body')!.textContent).toBe(body);
      expect(t.send('sendAcceptPartyInvite')).not.toHaveBeenCalled();
      await answerConfirm(true);
      expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_dave');
      t.screen.onDeactivate();
    });

    it.each([
      ['.social-kick-btn[data-username="bob"]', 'sendKickPartyMember'],
      ['.social-party-leave-btn', 'sendLeaveParty'],
    ])('%s still asks, without mentioning a run', async (selector, sendName) => {
      const t = setup();
      t.push([], partyOfThree);
      t.screen.onActivate();

      (document.querySelector(selector) as HTMLButtonElement).click();
      expect(document.querySelector('.confirm-ok')).not.toBeNull();
      expect(document.body.textContent).not.toContain('dungeon run');
      await answerConfirm(false);
      expect(t.send(sendName)).not.toHaveBeenCalled();
      t.screen.onDeactivate();
    });
  });

  it('asks before leaving a guild', async () => {
    const t = setup();
    t.push([], { guild: { id: 'g', name: 'Guild', leaderUsername: 'alice' }, guildMembers: [{ username: 'alice', role: 'leader' }] });
    t.screen.setSubTab('guild');
    t.screen.onActivate();

    (document.querySelector('.social-guild-leave-btn') as HTMLButtonElement).click();
    expect(t.send('sendLeaveGuild')).not.toHaveBeenCalled();
    await answerConfirm(true);
    expect(t.send('sendLeaveGuild')).toHaveBeenCalled();
    t.screen.onDeactivate();
  });
});

describe('SocialScreen guild creation', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  const typeName = (name: string) => {
    const input = document.querySelector('.social-guild-name-input') as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const createBtn = () => document.querySelector('.social-guild-create-btn') as HTMLButtonElement;

  it('disables Create below the level floor and says why', () => {
    const t = setup();
    t.push([], { guild: null }, { character: { inventory: {}, level: 3 } });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    typeName('Name');
    expect(createBtn().disabled).toBe(true);
    expect(t.panel().textContent).toContain('You are level 3');
    t.screen.onDeactivate();
  });

  it('enables Create at level 5', () => {
    const t = setup();
    t.push([], { guild: null }, { character: { inventory: {}, level: 5 } });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    typeName('Name');
    expect(createBtn().disabled).toBe(false);
    t.screen.onDeactivate();
  });

  it('enables Create once a name is typed at the required level', () => {
    const t = setup();
    t.push([], { guild: null });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    expect(createBtn().disabled).toBe(true);
    typeName('Name');
    expect(createBtn().disabled).toBe(false);
    createBtn().click();
    expect(t.send('sendCreateGuild')).toHaveBeenCalledWith('Name');
    t.screen.onDeactivate();
  });
});

describe('SocialScreen party hub', () => {
  const owner = { id: 'p', members: [{ username: 'alice', role: 'owner', gridPosition: 4 }] };
  const bobHere = { otherPlayers: [{ username: 'bob', col: 0, row: 0 }] };
  const click = (selector: string) => (document.querySelector(selector) as HTMLButtonElement).click();

  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('says under a plain member that they can\'t move the party', () => {
    const t = setup();
    t.push([], partyOfThree);
    t.screen.onActivate();
    const row = (name: string) => document.querySelector(`.social-party-roster .social-user-row[data-username="${name}"]`)!;
    const note = (name: string) => row(name).querySelector('.social-user-note')?.textContent ?? null;

    expect(document.querySelector('.party-role-help')?.textContent).toContain('Only the owner can demote leaders');
    expect(note('bob')).toBe('Can\'t move the party');
    expect(row('bob').querySelector('.social-promote-btn')).not.toBeNull();
    expect(note('carol')).toBeNull();
    expect(note('alice')).toBeNull();
  });

  it('tells a lone player how to grow the party, and sends them to People', () => {
    const t = setup();
    t.push([], { party: { ...owner, henchmen: [] } }, bobHere);
    t.screen.onActivate();

    expect(document.querySelector('.party-hero-title')!.textContent).toBe('Adventuring alone');
    expect(document.querySelector('.party-hero')!.textContent).toContain('Invite anyone, from anywhere');
    expect(document.querySelector('.party-seat-count')!.textContent).toBe('1/5');
    expect(t.panel().textContent).toContain('Invites out 0/1');

    click('.party-hero-find');
    expect(t.tab('people').getAttribute('aria-selected')).toBe('true');
    expect(sessionStorage.getItem('socialPeopleFilter')).toBe('here');
    t.screen.onDeactivate();
  });

  it('says where each invite is from, and that a far one means travel', () => {
    const t = setup();
    t.push([], {
      pendingInvites: [
        { partyId: 'party_bob', inviterUsername: 'bob', roomName: 'Camp', zoneName: 'Test Vale', sameMap: true },
        { partyId: 'party_carol', inviterUsername: 'carol', sameMap: false },
        { partyId: 'party_dave', inviterUsername: 'dave', sameMap: true, sameRoom: true },
      ],
    });
    t.screen.onActivate();

    const subs = [...document.querySelectorAll('.party-need-invite .party-need-sub')].map(el => el.textContent);
    expect(subs).toEqual(['In Camp, Test Vale', 'On another map', 'In your room']);
    expect(t.acceptBtn('bob')!.textContent).toBe('Travel');
    expect(t.acceptBtn('dave')!.textContent).toBe('Join');
  });

  it('asks before setting off to a party elsewhere, and says what the trip means', async () => {
    const t = setup();
    t.push([], { pendingInvites: [{ partyId: 'party_bob', inviterUsername: 'bob', roomName: 'Camp', zoneName: 'Vale', sameMap: true }] });
    t.screen.onActivate();

    t.acceptBtn('bob')!.click();
    expect(document.querySelector('.confirm-title')!.textContent).toBe('Travel to bob\'s party?');
    expect(document.querySelector('.confirm-body')!.textContent).toContain('bob\'s party is in Camp, Vale. Your party sets off now, and you join them when you reach their room.');
    expect(t.send('sendAcceptPartyInvite')).not.toHaveBeenCalled();
    await answerConfirm(true);
    expect(t.send('sendAcceptPartyInvite')).toHaveBeenCalledWith('party_bob');
    t.screen.onDeactivate();
  });

  it('shows the trip under way, with Stop', () => {
    const t = setup();
    t.push([], { pendingInvites: [{ partyId: 'party_bob', inviterUsername: 'bob', accepted: true, roomName: 'Camp', sameMap: true }] });
    t.screen.onActivate();

    expect(document.querySelector('.party-need-trip')!.textContent).toContain('On your way to bob\'s party');
    click('.social-trip-stop');
    expect(t.send('sendStopPartyTrip')).toHaveBeenCalled();
  });

  it('lets an owner answer requests to join, and anyone withdraw their own', () => {
    const t = setup();
    t.push([], {
      party: { ...owner, henchmen: [] },
      joinRequests: [{ requesterUsername: 'bob', partyId: 'p', targetUsername: 'alice', timestamp: 1, expiresAt: 2 }],
      outgoingJoinRequest: { requesterUsername: 'alice', partyId: 'p_carol', targetUsername: 'carol', timestamp: 1, expiresAt: 2, sameMap: false },
    });
    t.screen.onActivate();

    click('.social-request-accept[data-username="bob"]');
    expect(t.send('sendAnswerPartyJoinRequest')).toHaveBeenCalledWith('bob', true);
    click('.social-request-decline[data-username="bob"]');
    expect(t.send('sendAnswerPartyJoinRequest')).toHaveBeenCalledWith('bob', false);
    expect(document.querySelector('.party-need-asked')!.textContent).toContain('You asked to join carol\'s party');
    click('.social-request-withdraw');
    expect(t.send('sendWithdrawPartyJoinRequest')).toHaveBeenCalled();
  });

  it('lists the party\'s invites out with Take back for owners and leaders only', () => {
    const t = setup();
    const out = [{ partyId: 'p0', inviterUsername: 'carol', targetUsername: 'dave', timestamp: 1, accepted: true }];
    t.push([], { ...partyOfThree, partyOutgoingInvites: out });
    t.screen.onActivate();

    expect(t.panel().textContent).toContain('Invites out 1/3');
    expect(document.querySelector('.social-user-row[data-username="dave"]')!.textContent).toContain('On the way');
    click('.social-revoke-invite[data-username="dave"]');
    expect(t.send('sendRevokePartyInvite')).toHaveBeenCalledWith('dave');

    t.push([], { party: { ...partyOfThree.party, members: partyOfThree.party.members.map(m => (m.username === 'alice' ? { ...m, role: 'member' } : m)) }, partyOutgoingInvites: out });
    expect(document.querySelector('.social-revoke-invite')).toBeNull();
  });

  it('toggles auto-accept rules and drops a listed player', () => {
    const t = setup();
    t.push([], { partyAutoAccept: { invites: { users: ['bob'] }, requests: {} } });
    t.screen.onActivate();

    click('.party-rule-chip[data-kind="invites"][data-scope="friends"]');
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: ['bob'], friends: true }, requests: {} });
    click('.party-rule-chip[data-kind="requests"][data-scope="everyone"]');
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: ['bob'] }, requests: { everyone: true } });
    click('.party-rule-user-remove[data-username="bob"]');
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: [] }, requests: {} });
  });

  it('keeps keyboard focus on the same grid cell across a repaint', () => {
    const t = setup();
    t.push([], { party: { ...owner, henchmen: [] } });
    t.screen.onActivate();
    (document.querySelector('.social-party-cell[data-pos="1"]') as HTMLElement).focus();

    t.push([], { party: { id: 'p', members: [{ username: 'alice', role: 'owner', gridPosition: 1 }], henchmen: [] } });
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute('data-pos')).toBe('1');
    expect(active.classList.contains('self')).toBe(true);
  });
});

describe('SocialScreen people', () => {
  const owner = { id: 'p', members: [{ username: 'alice', role: 'owner', gridPosition: 4 }], henchmen: [] };
  const allPlayers = [
    { username: 'low', className: 'Knight', level: 5 },
    { username: 'top', className: 'Mage', level: 50 },
    { username: 'alice', className: 'Knight', level: 30 },
    { username: 'pal', className: 'Bard', level: 20 },
  ];
  const open = (t: ReturnType<typeof setup>, filter: string) => {
    t.screen.setSubTab('people');
    t.screen.onActivate();
    (document.querySelector(`.social-people-filter[data-filter="${filter}"]`) as HTMLButtonElement).click();
  };
  const names = () => [...document.querySelectorAll('.social-people-list .social-user-row')].map(r => r.getAttribute('data-username'));
  const invite = (name: string) => document.querySelector(`.social-user-row[data-username="${name}"] .social-action-btn`) as HTMLButtonElement;

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('lists who is here, online first, each with one Invite', () => {
    const t = setup();
    t.push([], { party: owner, allPlayers, onlinePlayers: ['alice', 'pal'] }, { otherPlayers: [{ username: 'low', col: 0, row: 0 }, { username: 'pal', col: 0, row: 0 }, { username: 'top', col: 3, row: 3 }] });
    open(t, 'here');

    expect(names()).toEqual(['pal', 'low']);
    invite('pal').click();
    expect(t.send('sendInviteParty')).toHaveBeenCalledWith('pal');
    expect(document.querySelector('.social-people-filter[data-filter="here"]')!.textContent).toBe('Here 2');
  });

  it('paints Invited only from what the server says went out', () => {
    const t = setup();
    t.push([], { party: owner, allPlayers }, { otherPlayers: [{ username: 'pal', col: 0, row: 0 }] });
    open(t, 'here');

    invite('pal').click();
    expect(invite('pal').disabled).toBe(false);

    t.push([], { party: owner, allPlayers, partyOutgoingInvites: [{ partyId: 'p', inviterUsername: 'alice', targetUsername: 'pal', timestamp: 1 }] }, { otherPlayers: [{ username: 'pal', col: 0, row: 0 }] });
    expect(invite('pal').disabled).toBe(true);
    expect(invite('pal').textContent).toBe('Invited');
  });

  it('turns Invite off with a reason when the party is full or its invites are all out', () => {
    const t = setup();
    const henchmen = [0, 1, 2, 3].map(i => ({ instanceId: `h${i}`, gridPosition: i }));
    t.push([], { party: { ...owner, henchmen }, allPlayers }, { otherPlayers: [{ username: 'pal', col: 0, row: 0 }] });
    open(t, 'here');
    expect(invite('pal').disabled).toBe(true);
    expect(invite('pal').title).toContain('Your party is full (5/5)');

    t.push([], { party: owner, allPlayers, partyOutgoingInvites: [{ partyId: 'p', inviterUsername: 'alice', targetUsername: 'top', timestamp: 1 }] }, { otherPlayers: [{ username: 'pal', col: 0, row: 0 }] });
    expect(invite('pal').title).toContain('one invite out at a time');
  });

  it('offers a plain member Ask to join, behind a confirm', async () => {
    const t = setup();
    t.push([], { ...partyOfThree, allPlayers, onlinePlayers: ['alice', 'top'] });
    open(t, 'online');

    expect(invite('top').textContent).toBe('Invite');
    t.push([], { party: { ...partyOfThree.party, members: partyOfThree.party.members.map(m => (m.username === 'alice' ? { ...m, role: 'member' } : m)) }, allPlayers, onlinePlayers: ['alice', 'top'] });
    expect(invite('top').textContent).toBe('Ask to join');
    invite('top').click();
    expect(document.querySelector('.confirm-title')!.textContent).toBe('Ask to join top\'s party?');
    await answerConfirm(true);
    expect(t.send('sendRequestPartyJoin')).toHaveBeenCalledWith('top');
  });

  it('keeps friend requests on top, and adds friends from Friends', () => {
    const t = setup();
    t.push([], { party: owner, allPlayers, friends: ['top'], onlinePlayers: ['alice', 'top'], incomingFriendRequests: [{ fromUsername: 'low' }], outgoingFriendRequests: [], blockedUsers: {} });
    open(t, 'friends');

    expect(t.panel().textContent).toContain('Friend requests');
    (document.querySelector('[data-action="accept_friend_request"]') as HTMLButtonElement).click();
    expect(t.send('sendAcceptFriendRequest')).toHaveBeenCalledWith('low');

    const input = document.querySelector('[data-search="people"]') as HTMLInputElement;
    input.value = 'pa';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(names()).toEqual(['pal']);
    (document.querySelector('[data-action="add_friend"][data-username="pal"]') as HTMLButtonElement).click();
    expect(t.send('sendFriendRequest')).toHaveBeenCalledWith('pal');

    input.value = 'zzz';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(t.panel().textContent).toContain('No players match');
  });

  it('only walks status dots when someone came or went', () => {
    const t = setup();
    t.push([], { party: owner, allPlayers });
    open(t, 'all');
    t.push([], { party: owner, allPlayers, onlinePlayers: ['alice'] });
    const walk = vi.spyOn(t.panel(), 'querySelectorAll');

    t.push([], { party: owner, allPlayers, onlinePlayers: ['alice'] });
    expect(walk).not.toHaveBeenCalledWith('[data-username]');

    t.push([], { party: owner, allPlayers, onlinePlayers: ['alice', 'pal'] });
    expect(walk).toHaveBeenCalledWith('[data-username]');
    expect(document.querySelector('.social-user-row[data-username="pal"] .social-status-dot')!.classList.contains('online')).toBe(true);
    walk.mockRestore();
  });

  it('opens the leaderboard from its trophy button', () => {
    const t = setup();
    t.push([], { party: owner, allPlayers });
    open(t, 'all');

    (document.querySelector('.social-leaderboard-btn') as HTMLButtonElement).click();
    expect(document.querySelector('.leaderboard-modal')).not.toBeNull();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.leaderboard-modal')).toBeNull();
  });
});

describe('SocialScreen guild creation', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  const reason = () => document.querySelector('.social-guild-reason') as HTMLElement;
  const create = () => document.querySelector('.social-guild-create-btn') as HTMLButtonElement;
  const typeName = (name: string) => {
    const input = document.querySelector('.social-guild-name-input') as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('asks an eligible player for a name, then gets out of the way', () => {
    const t = setup();
    t.push([], {}, { character: { level: 34 } });
    t.screen.onActivate();
    t.screen.setSubTab('guild');

    expect(create().disabled).toBe(true);
    expect(reason().textContent).toBe('Pick a name to start your guild.');
    typeName('Hexers');
    expect(create().disabled).toBe(false);
    expect(reason().hidden).toBe(true);
  });

  it('gives the level reason to a player below the limit, name or not', () => {
    const t = setup();
    t.push([], {}, { character: { level: 3 } });
    t.screen.onActivate();
    t.screen.setSubTab('guild');

    expect(reason().textContent).toBe('Starting a guild needs level 5. You are level 3.');
    typeName('Hexers');
    expect(create().disabled).toBe(true);
    expect(reason().hidden).toBe(false);
  });

  it('follows the player\'s level without leaving the name field', () => {
    const t = setup();
    t.push([], {}, { character: { level: 3 } });
    t.screen.onActivate();
    t.screen.setSubTab('guild');
    const field = document.querySelector('.social-guild-name-input') as HTMLInputElement;
    field.focus();
    typeName('Hexers');

    t.push([], {}, { character: { level: 4 } });
    expect(reason().textContent).toBe('Starting a guild needs level 5. You are level 4.');
    expect(create().disabled).toBe(true);

    t.push([], {}, { character: { level: 5 } });
    expect(create().disabled).toBe(false);
    expect(reason().hidden).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Hexers');
  });
});

describe('SocialScreen guild alliance', () => {
  const guildWith = (role: string, over: object) => ({ guild: { id: 'g1', name: 'Lanterns', leaderUsername: role === 'leader' ? 'alice' : 'bob', createdAt: 1 }, guildMembers: [{ username: 'alice', role }], ...over });
  const owls = { guildId: 'g2', name: 'Owls', tag: 'OWL', leaderUsername: 'olga', memberCount: 1 };

  it('shows every member the ally, and says it changes nothing for guild rooms where there are any', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], guildWith('member', {}));
    t.screen.setSubTab('guild');
    expect(document.querySelector('.guild-ally')).toBeNull();
    t.push([], guildWith('member', { guildAlliance: { ...owls, id: 'a1', since: 1 } }));
    const card = document.querySelector('.guild-ally')!.textContent!;
    expect(card).toContain('Owls [OWL]');
    expect(card).toContain('Leader: olga');
    expect(card).toContain('1 member, allied since');
    expect(card).not.toContain('guild rooms');
    t.push([], guildWith('member', { guildAlliance: { ...owls, id: 'a1', since: 1 }, guildWarRev: 0 }));
    expect(document.querySelector('.guild-ally')!.textContent).toContain('an alliance has no effect on guild rooms');
  });

  it('counts the offers waiting on the leader and opens the window', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], guildWith('leader', { guildAllianceOffers: [{ ...owls, createdAt: Date.now() }] }));
    t.screen.setSubTab('guild');
    expect(t.badge('guild')).toBe('1');
    expect(document.querySelector('.guild-ally')!.textContent).toContain('Owls offers your guild an alliance.');
    document.querySelector<HTMLElement>('[data-guild-tool="alliance"]')!.click();
    expect(document.querySelector('.guild-alliance-form')).not.toBeNull();
  });
});

describe('SocialScreen guild applications', () => {
  afterEach(() => {
    while (dismissTop());
    document.body.innerHTML = '';
    sessionStorage.clear();
  });
  const member = { guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1 }, guildMembers: [{ username: 'alice', role: 'leader' }, { username: 'bob', role: 'member' }] };

  it('shows a new title and badge on an open member list, and takes them off again', () => {
    const t = setup();
    const push = (look?: PlayerLook): void => t.push([], { ...member, allPlayers: [{ username: 'bob', ...(look && { look }) }] });
    push();
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    const worn = (): (string | null | undefined)[] => ['.look-title', '.look-badge'].map(part => document.querySelector(`.social-guild-members [data-username="bob"] ${part}`)?.textContent);
    expect(worn()).toEqual([undefined, undefined]);
    push({ title: 'the Early', badge: { id: 'medal', emoji: '🏅', name: 'Medal' } });
    expect(worn()).toEqual(['the Early', '🏅']);
    push();
    expect(worn()).toEqual([undefined, undefined]);
  });

  it('counts open applications and answers them', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], { ...member, guildApplications: [{ username: 'Quill', createdAt: 1 }] });
    t.screen.setSubTab('guild');
    expect(t.badge('guild')).toBe('1');
    const btn = (accept: string) => document.querySelector<HTMLButtonElement>(`.social-guild-application-btn[data-accept="${accept}"]`)!;
    btn('0').click();
    expect(t.send('sendAnswerGuildApplication')).toHaveBeenCalledWith('Quill', false);
    btn('1').click();
    expect(t.send('sendAnswerGuildApplication')).toHaveBeenLastCalledWith('Quill', true);
    t.push([], member);
    expect(btn('1')).toBeNull();
  });

  it('lets an application be answered again after a refusal left it open', () => {
    const t = setup();
    const waiting = { ...member, guildApplications: [{ username: 'Quill', createdAt: 1 }] };
    t.screen.onActivate();
    t.push([], waiting);
    t.screen.setSubTab('guild');
    const accept = () => document.querySelector<HTMLButtonElement>('.social-guild-application-btn[data-accept="1"]')!;
    t.send('sendAnswerGuildApplication').mockReturnValue(true);
    accept().click();
    expect(accept().disabled).toBe(true);
    t.push([], waiting);
    expect(accept().disabled).toBe(false);
  });

  it('shows a guildless player their own applications, to withdraw, and keeps the typed name', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], { guild: null });
    t.screen.setSubTab('guild');
    const name = document.querySelector<HTMLInputElement>('.social-guild-name-input')!;
    name.value = 'Half';
    t.push([], { guild: null, ownGuildApplications: [{ guildId: 'g2', guildName: '<i>Ravens' }] });
    expect(document.querySelector<HTMLInputElement>('.social-guild-name-input')!.value).toBe('Half');
    expect(t.panel().querySelector('i')).toBeNull();
    document.querySelector<HTMLButtonElement>('.social-guild-withdraw-btn')!.click();
    expect(t.send('sendWithdrawGuildApplication')).toHaveBeenCalledWith('g2');
  });

  it('shows and names what the player on a profile wears', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], { guild: null, allPlayers: [{ username: 'bob' }] });
    const bob = { username: 'bob', level: 1, className: 'Knight', equipment: {}, itemDefinitions: {}, equippedSkills: [], partyMembers: [], guildName: null };
    t.screen['showPlayerProfile']('bob');
    t.profile({ ...bob, look: { dye: ['#446633'], companion: { id: 'fox', emoji: '🦊' }, title: 'the Early' }, wornNames: { dye: 'Moss', companion: 'Fox' } });
    const body = document.querySelector('.player-profile-body')!;
    expect(body.querySelector('.profile-portrait[data-dye] .look-companion')).not.toBeNull();
    expect(body.querySelector('.look-title')!.textContent).toBe('the Early');
    expect(body.querySelector('.look-worn')!.textContent).toBe('Dye: Moss · Companion: Fox');
    dismissTop();
    t.screen['showPlayerProfile']('bob');
    t.profile({
      ...bob, equipment: { ring: 'rime_ring' },
      setDefinitions: { rime: { id: 'rime', name: 'Rime', itemIds: ['rime_ring'], breakpoints: [{ piecesRequired: 1, bonuses: {}, look: { effect: 'frost', color: '#8fd8ff', name: 'Hoar & Rime' } }] } },
    });
    expect(document.querySelector('.profile-portrait')!.firstElementChild!.getAttribute('data-effect')).toBe('frost');
    expect(document.querySelector('.player-profile-body .look-worn')!.textContent).toBe('Set look: Hoar & Rime');
    dismissTop();
    t.screen['showPlayerProfile']('bob');
    t.profile(bob);
    expect(document.querySelector('.player-profile-body')!.querySelector('[data-dye], .look-companion, .look-title, .look-worn, .set-look')).toBeNull();
    dismissTop();
  });

  it('applies from a profile, and lets the player try again after a refusal', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], { guild: null, allPlayers: [{ username: 'bob' }] });
    t.screen['showPlayerProfile']('bob');
    t.profile({ username: 'bob', level: 1, className: 'Knight', equipment: {}, itemDefinitions: {}, equippedSkills: [], partyMembers: [], guildName: 'Lanterns', guildApply: { guildId: 'g1' } });
    const apply = document.querySelector<HTMLButtonElement>('.profile-apply-btn')!;
    t.send('sendApplyGuild').mockReturnValue(true);
    apply.click();
    expect(t.send('sendApplyGuild')).toHaveBeenCalledWith('g1');
    expect(apply.disabled).toBe(true);
    const followers = t.listeners.size;
    t.push([], { guild: null, ownGuildApplications: [{ guildId: 'g1', guildName: 'Lanterns' }] });
    expect(apply.textContent).toBe('Application sent');
    dismissTop();
    document.querySelector<HTMLElement>('.profile-close-btn')?.click();
    expect(t.listeners.size).toBe(followers - 1);
  });
});

describe('SocialScreen and other worlds', () => {
  const popup = () => Object.fromEntries([...document.querySelectorAll<HTMLButtonElement>('.user-popup-item')]
    .map(item => [item.querySelector('.user-popup-item-label')!.textContent, item.disabled ? item.querySelector('.user-popup-note')!.textContent : 'on']));
  const profileOf = (username: string) => ({ username, level: 1, className: 'Knight', equipment: {}, itemDefinitions: {}, equippedSkills: [], partyMembers: [], guildName: 'Lanterns', guildApply: { guildId: 'g1' } });
  afterEach(() => {
    while (dismissTop());
    setVisitingFrom(undefined);
    document.body.innerHTML = '';
  });

  it('offers for a player who is away only what can wait', () => {
    const t = setup();
    t.screen.onActivate();
    t.push([], { guild: { id: 'g', name: 'Guild', leaderUsername: 'alice' }, guildMembers: [{ username: 'alice', role: 'leader' }], allPlayers: [{ username: 'bob', away: true }] });
    t.screen.showUserPopup('bob', document.body);
    expect(popup()).toMatchObject({ 'Trade': 'Away', 'Add Friend': 'Away', 'Invite to Guild': 'Away', 'Send Gift': 'on', 'Block': 'on' });
  });

  it('lets a guest apply to no guild', () => {
    const t = setup();
    t.screen.onActivate();
    setVisitingFrom('Eastmarch');
    const uninstall = installGuestGuard();
    t.push([], { guild: null, allPlayers: [{ username: 'bob' }] });
    t.screen['showPlayerProfile']('bob');
    t.profile(profileOf('bob'));
    const apply = document.querySelector<HTMLButtonElement>('.profile-apply-btn')!;
    apply.click();
    uninstall();
    expect(t.send('sendApplyGuild')).not.toHaveBeenCalled();
    expect(apply.textContent).toBe('Apply to this guild');
    expect(document.querySelector('.map-toast')!.textContent).toContain('Guild business waits for you in Eastmarch.');
    dismissMapToast();
  });
});

describe('SocialScreen guild invites and members', () => {
  const lanterns = { guildId: 'g1', guildName: 'Lanterns', inviterUsername: 'Testy' };
  const ravens = { guildId: 'g2', guildName: 'Ravens', inviterUsername: 'Quill' };
  const ledBy = (leader: string) => ({
    guild: { id: 'g1', name: 'Lanterns', leaderUsername: leader, createdAt: 1 },
    guildMembers: ['alice', 'bob', 'carol'].map(username => ({ username, joinedAt: 1, role: username === leader ? 'leader' : 'member' })),
  });
  const inviteRow = (guildId: string) => document.querySelector(`.social-user-row[data-guild-id="${guildId}"]`) as HTMLElement | null;
  const removeBtn = (username: string) => document.querySelector(`.social-guild-remove-btn[data-username="${username}"]`) as HTMLButtonElement | null;
  const anchor = () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    return el;
  };
  const popupItem = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.user-popup-item')].find(b => b.querySelector('.user-popup-item-label')?.textContent === text) ?? null;

  afterEach(() => {
    vi.unstubAllGlobals();
    while (dismissTop());
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('lists a guildless player\'s invites with Accept and Decline', () => {
    const t = setup();
    t.push([], { guild: null, guildInvites: [lanterns, ravens] });
    t.screen.setSubTab('guild');
    t.screen.onActivate();

    expect(inviteRow('g1')?.textContent).toContain('Lanterns');
    expect(inviteRow('g1')?.textContent).toContain('Invited by Testy');
    expect(inviteRow('g2')?.textContent).toContain('Ravens');
    expect(t.panel().querySelector('.social-guild-create')).not.toBeNull();

    (inviteRow('g1')!.querySelector('.social-guild-accept-invite') as HTMLButtonElement).click();
    expect(t.send('sendAcceptGuildInvite')).toHaveBeenCalledWith('g1');
    (inviteRow('g2')!.querySelector('.social-guild-decline-invite') as HTMLButtonElement).click();
    expect(t.send('sendDeclineGuildInvite')).toHaveBeenCalledWith('g2');
    t.screen.onDeactivate();
  });

  it('shows an invite that arrives while the panel is open', () => {
    const t = setup();
    t.push([], { guild: null });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    expect(inviteRow('g1')).toBeNull();

    t.push([], { guild: null, guildInvites: [lanterns] });

    expect(inviteRow('g1')).not.toBeNull();
    t.screen.onDeactivate();
  });

  it('keeps a guild name being typed, and its focus, while invites come and go', () => {
    const t = setup();
    t.push([], { guild: null });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    const field = document.querySelector('.social-guild-name-input') as HTMLInputElement;
    field.focus();
    field.value = 'Hexers';
    field.dispatchEvent(new Event('input', { bubbles: true }));

    t.push([], { guild: null, guildInvites: [lanterns] });
    expect(inviteRow('g1')).not.toBeNull();
    expect(document.activeElement).toBe(field);

    t.push([], { guild: null, guildInvites: [] });
    expect(inviteRow('g1')).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Hexers');
    t.screen.onDeactivate();
  });

  it('counts invites on the Guild segment', () => {
    const t = setup();
    t.push([], { guild: null, guildInvites: [lanterns, ravens] });
    t.screen.onActivate();
    expect(t.badge('guild')).toBe('2');

    t.push([], { guild: null, guildInvites: [] });
    expect(t.badge('guild')).toBeNull();
    t.screen.onDeactivate();
  });

  it('gives the leader a Remove button on every other member, and asks first', async () => {
    const t = setup();
    t.push([], ledBy('alice'));
    t.screen.setSubTab('guild');
    t.screen.onActivate();

    expect(removeBtn('alice')).toBeNull();
    expect(removeBtn('carol')).not.toBeNull();
    removeBtn('bob')!.click();
    expect(document.querySelector('.confirm-dialog, .confirm-ok')).not.toBeNull();
    expect(document.body.textContent).toContain('Remove bob from Lanterns?');
    expect(t.send('sendKickGuildMember')).not.toHaveBeenCalled();

    await answerConfirm(true);
    expect(t.send('sendKickGuildMember')).toHaveBeenCalledWith('bob');
    t.screen.onDeactivate();
  });

  it('lets an officer act on lower ranks only, in the list and the popup', () => {
    stubSheetViewport(false);
    const t = setup();
    t.push([], {
      guild: { id: 'g1', name: 'Lanterns', leaderUsername: 'bob', createdAt: 1 },
      guildMembers: [['bob', 'leader'], ['alice', 'officer'], ['carol', 'officer'], ['dora', 'member']].map(([username, role]) => ({ username, role, joinedAt: 1 })),
    });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    expect([...document.querySelectorAll<HTMLElement>('.social-guild-remove-btn')].map(b => b.dataset.username)).toEqual(['dora']);
    expect([...document.querySelectorAll<HTMLElement>('.social-guild-rank-btn')].map(b => b.dataset.username)).toEqual(['dora']);

    t.screen.showUserPopup('carol', anchor());
    expect(popupItem('Remove from Guild')).toBeNull();
    t.screen.showUserPopup('dora', anchor());
    expect(popupItem('Change Guild Rank')).not.toBeNull();
    expect(popupItem('Remove from Guild')).not.toBeNull();
    t.screen.onDeactivate();
  });

  it('says why a rank that can\'t invite has no Invite to Guild', () => {
    stubSheetViewport(false);
    const t = setup();
    const social = ledBy('bob');
    t.push([], { ...social, guild: { ...social.guild, permissions: { officer: [], member: [], recruit: [] } } });
    t.screen.showUserPopup('dora', anchor());
    expect(popupItem('Invite to Guild')!.disabled || popupItem('Invite to Guild')!.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('starts a guild with a tag only when the tag fits', () => {
    const t = setup();
    t.push([], { guild: null });
    t.screen.setSubTab('guild');
    t.screen.onActivate();
    const type = (selector: string, value: string) => {
      const input = document.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const create = document.querySelector<HTMLButtonElement>('.social-guild-create-btn')!;
    type('.social-guild-name-input', 'Lanterns');
    type('.social-guild-tag-input', 'l');
    expect(create.disabled).toBe(true);
    type('.social-guild-tag-input', 'lan');
    create.click();
    expect(t.send('sendCreateGuild')).toHaveBeenCalledWith('Lanterns', 'lan');
    t.screen.onDeactivate();
  });

  it('sends nothing when the leader cancels a removal', async () => {
    const t = setup();
    t.push([], ledBy('alice'));
    t.screen.setSubTab('guild');
    t.screen.onActivate();

    removeBtn('bob')!.click();
    await answerConfirm(false);

    expect(t.send('sendKickGuildMember')).not.toHaveBeenCalled();
    t.screen.onDeactivate();
  });

  it('gives members who aren\'t the leader no Remove buttons', () => {
    const t = setup();
    t.push([], ledBy('bob'));
    t.screen.setSubTab('guild');
    t.screen.onActivate();

    expect(document.querySelectorAll('.social-guild-remove-btn')).toHaveLength(0);
    t.screen.onDeactivate();
  });

  it('offers Invite to Guild in the popup, and says Invited to Guild while one is open', () => {
    stubSheetViewport(false);
    const t = setup();
    t.push([], { ...ledBy('alice'), guildMembers: [{ username: 'alice', joinedAt: 1, role: 'leader' }] });
    t.screen.showUserPopup('dora', anchor());
    popupItem('Invite to Guild')!.click();
    expect(t.send('sendInviteGuild')).toHaveBeenCalledWith('dora');

    t.push([], { ...ledBy('alice'), guildMembers: [{ username: 'alice', joinedAt: 1, role: 'leader' }], outgoingGuildInvites: ['dora'] });
    t.screen.showUserPopup('dora', anchor());
    const invited = popupItem('Invited to Guild');
    expect(invited?.disabled).toBe(true);
    expect(invited?.querySelector('.user-popup-note')?.textContent).toBe('Waiting for their answer');
    expect(popupItem('Invite to Guild')).toBeNull();
  });
});

describe('Leaderboard', () => {
  const players = Array.from({ length: 250 }, (_, i) => ({
    username: `p${String(i).padStart(3, '0')}`,
    className: 'Knight',
    level: 1000 - i,
  }));
  const open = (self: string, list = players, top: SocialPatch = {}) => {
    const t = setup();
    t.push([], { allPlayers: list, party: { id: 'p', members: [{ username: self, role: 'owner', gridPosition: 4 }], henchmen: [] } }, { username: self, ...top });
    t.screen.openLeaderboard();
    return t;
  };
  const rows = () => [...document.querySelectorAll<HTMLElement>('.social-rank-row')];
  const rowNames = () => rows().map(r => r.getAttribute('data-username'));

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    while (dismissTop());
    vi.useRealTimers();
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('renders a first window, and the player\'s own row even when the window ends above it', () => {
    open('p200');
    expect(rows()).toHaveLength(101);
    const self = rows()[100];
    expect(self.getAttribute('data-username')).toBe('p200');
    expect(self.classList.contains('self')).toBe(true);
    expect(self.querySelector('.social-rank-num')!.textContent).toBe('201');
    expect(document.querySelector('.social-user-count')!.textContent).toBe('250 players');
    expect(document.querySelector('.social-rank-you')!.textContent).toBe('You: #201');
  });

  it('shows guild scores on their own tab, with the player\'s guild marked', () => {
    const t = setup();
    t.push([], { guild: { id: 'g2', name: 'Ravens' }, allPlayers: players });
    t.send('sendRequestGuildLeaderboard').mockReturnValue(true);
    t.screen.openLeaderboard();
    t.tab('guilds').click();
    const row = (guildId: string, name: string, xp: number, xpRank: number | null, clears = 0, clearsRank: number | null = null) => ({ guildId, name, xp, xpRank, clears, clearsRank });
    t.scores({
      type: 'guild_leaderboard',
      current: { weekStart: 0, rows: [row('g2', 'Ravens', 5, 2), row('g1', '<b>Lan', 9, 1, 1, 1)] },
      last: { weekStart: 0, rows: [row('g3', 'Moths', 7, 1)] },
    });
    const pane = document.querySelector<HTMLElement>('.leaderboard-guilds')!;
    const names = () => [...pane.querySelectorAll('.social-rank-row .social-user-name')].map(e => e.textContent);
    expect(names()).toEqual(['<b>Lan', 'Ravens']);
    expect(pane.querySelector('.self')!.textContent).toContain('Your guild');
    expect(pane.querySelector('.guild-winners')!.textContent).toContain('Moths');
    pane.querySelector<HTMLElement>('[data-order="clears"]')!.click();
    expect(names()).toEqual(['<b>Lan']);
    pane.querySelector<HTMLElement>('[data-week="last"]')!.click();
    expect(names()).toEqual([]);
    expect(document.querySelector<HTMLElement>('.leaderboard-body')!.hidden).toBe(true);
  });

  it('grows the window on request until everyone is listed', () => {
    open('p000');
    const more = document.querySelector('.social-rank-more') as HTMLButtonElement;
    expect(more.hidden).toBe(false);
    expect(more.textContent).toContain('150');

    more.click();
    expect(rows()).toHaveLength(200);
    more.click();
    expect(rows()).toHaveLength(250);
    expect(more.hidden).toBe(true);
  });

  it('rewrites only the rows a level change touches', () => {
    const t = open('p000');
    const before = rows();
    const changed = players.map(p => (p.username === 'p003' ? { ...p, level: 1 } : p));
    t.push([], { allPlayers: changed, party: { id: 'p', members: [{ username: 'p000', role: 'owner', gridPosition: 4 }], henchmen: [] } }, { username: 'p000' });

    const after = rows();
    expect(after).toHaveLength(100);
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[3]).not.toBe(before[3]);
    expect(after[3].getAttribute('data-username')).toBe('p004');
    expect(after[3].querySelector('.social-rank-num')!.textContent).toBe('4');
  });

  it('closes through Back, and starts from the top again when reopened', () => {
    const t = open('p000');
    (document.querySelector('.social-rank-more') as HTMLButtonElement).click();
    expect(dismissTop()).toBe(true);
    expect(rows()).toHaveLength(0);
    t.screen.openLeaderboard();
    expect(rows()).toHaveLength(100);
  });

  const few = [
    { username: 'low', className: 'Knight', level: 5 },
    { username: 'top', className: 'Mage', level: 50 },
    { username: 'alice', className: 'Knight', level: 30 },
    { username: 'pal', className: 'Bard', level: 20 },
  ];

  it('numbers ranks by level and points to the player\'s own row', () => {
    open('alice', few);
    expect(rowNames()).toEqual(['top', 'alice', 'pal', 'low']);
    expect([...document.querySelectorAll('.social-rank-num')].map(n => n.textContent)).toEqual(['1', '2', '3', '4']);
    expect(document.querySelector('.social-rank-you')!.textContent).toBe('You: #2');
  });

  it('debounces search and keeps real rank numbers when filtered', () => {
    open('alice', few);
    const input = document.querySelector('.leaderboard-body .social-search') as HTMLInputElement;
    input.value = 'pal';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rowNames()).toHaveLength(4);

    vi.advanceTimersByTime(200);
    expect(rowNames()).toEqual(['pal']);
    expect(document.querySelector('.social-rank-num')!.textContent).toBe('3');
    expect((document.querySelector('.social-rank-you') as HTMLElement).hidden).toBe(true);
  });

  it('filters by zone using the raw zone key, not the display name', () => {
    open('alice', few, {
      zoneName: 'Display Name',
      currentMapId: 'm',
      otherPlayers: [
        { username: 'pal', col: 9, row: 9, zone: 'zone_key' },
        { username: 'low', col: 9, row: 9, zone: 'elsewhere' },
      ],
    });
    (document.querySelector('.leaderboard-modal .social-filter-btn[data-filter="zone"]') as HTMLButtonElement).click();
    expect(rowNames()).toEqual(['pal']);
  });
});

describe('user popup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    while (dismissTop());
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  const anchor = () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    return el;
  };
  const item = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.user-popup-item')].find(b => b.textContent?.startsWith(text)) ?? null;

  it('opens as a bottom sheet on phones, with no inline placement', () => {
    stubSheetViewport(true);
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    const popup = document.querySelector('.user-popup-menu') as HTMLElement;
    expect(popup.classList.contains('user-popup-sheet')).toBe(true);
    expect(popup.style.top).toBe('');
    expect(document.querySelector('.user-popup-overlay-sheet')).not.toBeNull();
  });

  it('opens at the anchor on desktop', () => {
    stubSheetViewport(false);
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    const popup = document.querySelector('.user-popup-menu') as HTMLElement;
    expect(popup.classList.contains('user-popup-sheet')).toBe(false);
    expect(popup.style.top).not.toBe('');
  });

  it.each([
    ['not a leader', { party: { id: 'p', members: [{ username: 'alice', role: 'member', gridPosition: 4 }], henchmen: [] } }, 'Only the party owner or a leader'],
    ['every invite out', { partyOutgoingInvites: [{ partyId: 'p0', inviterUsername: 'alice', targetUsername: 'carol', timestamp: 1 }] }, 'one invite out at a time'],
    ['party full', {
      party: {
        id: 'p',
        members: [{ username: 'alice', role: 'owner', gridPosition: 4 }],
        henchmen: [0, 1, 2, 3].map(i => ({ instanceId: `h${i}`, gridPosition: i })),
      },
    }, 'Your party is full (5/5)'],
  ])('shows the reason invites are off: %s', (_label, social, reason) => {
    const t = setup();
    t.push([], social);
    t.screen.showUserPopup('bob', anchor());
    const invite = item('Invite') ?? item('Invited');
    expect(invite?.disabled).toBe(true);
    expect(invite?.querySelector('.user-popup-note')?.textContent).toContain(reason);
    expect(invite?.getAttribute('title')).toBeNull();
  });

  it('closes the anchored menu when a rotation calls for the sheet, and re-clamps it otherwise', () => {
    const t = setup();
    t.push([]);
    const media = (sheet: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: sheet }) as unknown as MediaQueryList);

    media(false);
    t.screen.showUserPopup('bob', anchor());
    const menu = document.querySelector('.user-popup-menu') as HTMLElement;
    menu.style.left = '9000px';
    menu.getBoundingClientRect = () => ({ left: 9000, top: 20, width: 290, height: 300 }) as DOMRect;
    window.dispatchEvent(new Event('resize'));
    expect(parseInt(menu.style.left, 10)).toBeLessThan(window.innerWidth);

    media(true);
    window.dispatchEvent(new Event('resize'));
    expect(document.querySelector('.user-popup-menu')).toBeNull();
    vi.restoreAllMocks();
  });

  it('enables the invite when the player shares the room', () => {
    const t = setup();
    t.push([], {}, { otherPlayers: [{ username: 'bob', col: 0, row: 0 }] });
    t.screen.showUserPopup('bob', anchor());
    expect(item('Invite to Party')!.querySelector('.user-popup-note')).toBeNull();
    item('Invite to Party')!.click();
    expect(t.send('sendInviteParty')).toHaveBeenCalledWith('bob');
    expect(document.querySelector('.user-popup-menu')).toBeNull();
  });

  it('enables the invite for anyone in another room, and says what happens', () => {
    const t = setup();
    t.push([], {}, { otherPlayers: [{ username: 'bob', col: 5, row: 5 }] });
    t.screen.showUserPopup('bob', anchor());
    const invite = item('Invite to Party')!;
    expect(invite.disabled).toBe(false);
    expect(invite.querySelector('.user-popup-note')?.textContent).toBe('They travel to your room to join');

    invite.click();
    expect(t.send('sendInviteParty')).toHaveBeenCalledWith('bob');
  });

  it('offers to take back an invite still waiting', () => {
    const t = setup();
    t.push([], { partyOutgoingInvites: [{ partyId: 'p0', inviterUsername: 'alice', targetUsername: 'bob', timestamp: 1 }] });
    t.screen.showUserPopup('bob', anchor());
    item('Take Back Invite')!.click();
    expect(t.send('sendRevokePartyInvite')).toHaveBeenCalledWith('bob');
  });

  it('offers to ask to join their party, or to withdraw the request', async () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    item('Ask to Join Their Party')!.click();
    await answerConfirm(true);
    expect(t.send('sendRequestPartyJoin')).toHaveBeenCalledWith('bob');

    t.push([], { outgoingJoinRequest: { requesterUsername: 'alice', partyId: 'p_bob', targetUsername: 'bob', timestamp: 1, expiresAt: 2 } });
    t.screen.showUserPopup('bob', anchor());
    item('Withdraw Request to Join')!.click();
    expect(t.send('sendWithdrawPartyJoinRequest')).toHaveBeenCalled();
  });

  it('turns auto-accept on and off for one player', () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    item('Always Join Their Invites')!.click();
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: ['bob'] }, requests: {} });

    t.push([], { partyAutoAccept: { invites: { users: ['bob'] }, requests: {} } });
    t.screen.showUserPopup('bob', anchor());
    item('✓ Always Join Their Invites')!.click();
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: [] }, requests: {} });
    t.screen.showUserPopup('bob', anchor());
    item('Always Let Them Join')!.click();
    expect(t.send('sendSetPartyAutoAccept')).toHaveBeenLastCalledWith({ invites: { users: ['bob'] }, requests: { users: ['bob'] } });
  });

  it('closes through Back and Escape, the X and the backdrop', () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.user-popup-menu')).toBeNull();
    expect(document.querySelector('.user-popup-overlay')).toBeNull();
    expect(dismissTop()).toBe(false);

    t.screen.showUserPopup('bob', anchor());
    (document.querySelector('.user-popup-close') as HTMLButtonElement).click();
    expect(document.querySelector('.user-popup-menu')).toBeNull();

    t.screen.showUserPopup('bob', anchor());
    (document.querySelector('.user-popup-overlay') as HTMLElement).click();
    expect(document.querySelector('.user-popup-menu')).toBeNull();
  });

  it('confirms Block, but not Unblock', async () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    item('Block')!.click();
    expect(document.querySelector('.user-popup-menu')).toBeNull();
    expect(t.send('sendBlockUser')).not.toHaveBeenCalled();
    await answerConfirm(true);
    expect(t.send('sendBlockUser')).toHaveBeenCalledWith('bob', 'all');

    t.push([], { blockedUsers: { bob: 'all' } });
    t.screen.showUserPopup('bob', anchor());
    item('Unblock')!.click();
    expect(t.send('sendUnblockUser')).toHaveBeenCalledWith('bob');
  });

  it('does not call a player named after an Object.prototype member blocked', () => {
    const t = setup();
    t.push([], { blockedUsers: {} });
    t.screen.showUserPopup('constructor', anchor());
    expect(item('Block')).not.toBeNull();
    expect(item('Unblock')).toBeNull();
    expect(document.querySelector('.user-popup-menu')?.textContent).not.toContain('Blocked');
  });

  it('confirms removing a friend', async () => {
    const t = setup();
    t.push([], { friends: ['bob'] });
    t.screen.showUserPopup('bob', anchor());
    item('Remove Friend')!.click();
    expect(t.send('sendRemoveFriend')).not.toHaveBeenCalled();
    await answerConfirm(true);
    expect(t.send('sendRemoveFriend')).toHaveBeenCalledWith('bob');
  });

  it('opens the running trade instead of disabling Trade', () => {
    const t = setup();
    t.push([], {
      proposedTrades: [{
        id: 'trade_1',
        status: 'pending',
        initiator: { username: 'bob', items: [] },
        target: { username: 'alice', items: [] },
        lastUpdatedBy: 'bob',
        nonce: 'n',
      }],
    });
    t.screen.showUserPopup('bob', anchor());
    const trade = item('Open Trade')!;
    expect(trade.querySelector('.user-popup-note')?.textContent).toBe('Already in progress');
    trade.click();
    expect(document.querySelector('.trade-modal')).not.toBeNull();
    expect(document.querySelector('.trade-modal-title')?.textContent).toBe('Trade with bob');
  });

  it('closes the gift modal through Back and Escape', () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('bob', anchor());
    item('Send Gift')!.click();
    expect(document.querySelector('.trade-modal')).not.toBeNull();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.trade-modal')).toBeNull();
  });

  it('closes the profile through Back and Escape', () => {
    const t = setup();
    t.push([]);
    (t.screen as unknown as { renderPlayerProfileModal(p: unknown): void }).renderPlayerProfileModal({
      username: 'bob',
      className: 'Knight',
      level: 3,
      equipment: {},
      itemDefinitions: {},
      setDefinitions: {},
      skillLoadout: { equippedSkills: [] },
      partyMembers: [],
    });
    expect(document.querySelector('.player-profile-overlay')).not.toBeNull();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.player-profile-overlay')).toBeNull();
  });

  it('names the gems, enchant and salvage of a profile\'s item, which the viewer may never have owned', () => {
    const key = 'boots~sruby~eflame';
    const def = (id: string, name: string, extra = {}) => ({ id, name, rarity: 'common', ...extra });
    const t = setup();
    t.push([]);
    (t.screen as unknown as { renderPlayerProfileModal(p: unknown): void }).renderPlayerProfileModal({
      username: 'bob', className: 'Knight', level: 3, equipment: { foot: key }, setDefinitions: {}, skillLoadout: { equippedSkills: [] }, partyMembers: [],
      itemDefinitions: {
        [key]: def(key, 'Lava Boots', { equipSlot: 'foot', salvage: [{ itemId: 'scrap', quantity: 1 }], variant: { baseId: 'boots', upgrade: 0, sockets: ['ruby'], enchantId: 'flame' } }),
        ruby: def('ruby', 'Bright Ruby'), flame: def('flame', 'Flame Rune'), scrap: def('scrap', 'Metal Scrap'),
      },
    });
    document.querySelector<HTMLElement>(`.profile-slot-square[data-item-id="${key}"]`)!.click();
    const popup = document.querySelector('.profile-item-popup-overlay')!.textContent;
    for (const line of ['Sockets: Bright Ruby', 'Enchant: Flame Rune', 'Metal Scrap']) expect(popup).toContain(line);
    dismissTop();
    dismissTop();
  });

  it('lists a profile\'s Attack as always on, on content that has one', () => {
    const skills = { knight_attack: { id: 'knight_attack', name: 'Attack', description: '', className: 'Knight', type: 'attack', unlockLevel: 1, sortOrder: 0, charge: 3.6, recovery: 0 } };
    const t = setup();
    t.push([]);
    const screen = t.screen as unknown as { worldCache: { getSkillContent: () => unknown }; renderPlayerProfileModal(p: unknown): void };
    screen.worldCache.getSkillContent = () => ({ skills });
    screen.renderPlayerProfileModal({
      username: 'bob', className: 'Knight', level: 3, equipment: {}, itemDefinitions: {}, setDefinitions: {}, skillLoadout: { equippedSkills: [] }, partyMembers: [],
    });
    const row = document.querySelector('.profile-skill-slot.attack')!;
    expect(row.textContent).toContain('Always on');
    expect(row.textContent).toContain('Charge 3.6s');
    dismissTop();
  });

  it('shows the self popup with no actions', () => {
    const t = setup();
    t.push([]);
    t.screen.showUserPopup('alice', anchor());
    const popup = document.querySelector('.user-popup-self')!;
    expect(popup.querySelector('.user-popup-item')).toBeNull();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.user-popup-self')).toBeNull();
  });
});

describe('SocialScreen finding people', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  const everyone = ['bob', 'cara', 'dan'].map(username => ({ username, className: 'Mage', level: 3 }));
  const names = () => [...document.querySelectorAll<HTMLElement>('.social-user-row')].map(r => r.dataset.username);
  function open(filter: string, social: SocialPatch = {}) {
    const t = setup();
    t.push([], { allPlayers: everyone, onlinePlayers: ['alice', 'cara'], friends: ['bob'], ...social });
    t.screen.onActivate();
    t.screen.setSubTab('people');
    (document.querySelector(`.social-people-filter[data-filter="${filter}"]`) as HTMLButtonElement).click();
    return t;
  }

  it('lists recent party members latest first, without those in the party now', () => {
    open('recent', { recentPartyMembers: ['dan', 'bob', 'cara'], party: { id: 'p0', members: [{ username: 'alice', role: 'owner', gridPosition: 4 }, { username: 'bob', role: 'member', gridPosition: 2 }], henchmen: [] } });
    expect(names()).toEqual(['dan', 'cara']);
  });

  it('lists and tags players who want a party', () => {
    open('wants', { allPlayers: everyone.map(p => (p.username === 'bob' ? p : { ...p, wantsParty: true })) });
    expect(names()).toEqual(['cara']);
    expect(document.querySelector('.social-user-row')!.textContent).toContain('Wants a party');
  });

  const mentoring = { on: false, minLevel: 30, newcomerMaxLevel: 10, xpPercent: 15 };
  const filters = () => [...document.querySelectorAll<HTMLElement>('.social-people-filter')].map(b => b.dataset.filter);

  it('lists and badges mentors, and falls back to Online once mentoring is off', () => {
    const allPlayers = everyone.map(p => (p.username === 'dan' ? p : { ...p, mentor: true }));
    const t = open('all', { allPlayers, mentoring });
    (document.querySelector('.social-people-filter[data-filter="mentors"]') as HTMLButtonElement).click();
    expect(names()).toEqual(['cara', 'bob']);
    expect(document.querySelector('.social-user-row .mentor-tag')!.textContent).toBe('Mentor');
    expect(filters().indexOf('mentors')).toBe(filters().indexOf('wants') + 1);
    t.push([], { allPlayers, mentoring, onlinePlayers: ['alice'] }, { character: { inventory: {}, level: 10 } });
    expect(filters().slice(0, 2)).toEqual(['here', 'mentors']);
    t.push([], { allPlayers: everyone, onlinePlayers: ['alice', 'dan'] });
    expect(filters()).not.toContain('mentors');
    expect(names()).toEqual(['dan']);
    expect(document.querySelector('.mentor-tag')).toBeNull();
  });

  it('asks for places only while a tab shows them, and drops them on leaving', () => {
    const t = setup();
    const ask = t.gameClient.requestPlayerLocations as unknown as ReturnType<typeof vi.fn>;
    t.push([], { allPlayers: everyone, onlinePlayers: [], friends: ['bob'] });
    t.screen.onActivate();
    expect(ask).not.toHaveBeenCalled();
    t.screen.setSubTab('friends');
    expect(ask).toHaveBeenCalledTimes(1);
    t.places({ bob: { zoneName: 'Vale', roomName: '<Mill>' } });
    expect(document.querySelector('[data-username="bob"] .social-user-note')!.textContent).toBe('📍 <Mill>, Vale');
    t.screen.onDeactivate();
    t.screen.onActivate();
    expect(document.querySelector('.social-user-note')).toBeNull();
  });
});

describe('SocialScreen inn notice', () => {
  const notice = (over = {}) => ({ innNotice: { aims: ['level', 'newcomers'], postedAt: Date.now(), expiresAt: Date.now() + 2 * 86_400_000, ...over } });
  const line = () => document.querySelector('[aria-label="Your inn notice"]');
  afterEach(() => { document.body.innerHTML = ''; });

  it('shows the player\'s own notice with a way to take it down, and nothing without one', () => {
    const t = setup();
    t.push([]);
    t.screen.setSubTab('party');
    t.screen.onActivate();
    expect(line()).toBeNull();
    t.push([], {}, notice());
    expect(line()!.textContent).toMatch(/on the inn board until.*Leveling, New players welcome/s);
    line()!.querySelector('button')!.click();
    expect(t.send('sendRemoveInnNotice')).toHaveBeenCalledTimes(1);
    t.push([], {}, notice({ expiresAt: Date.now() - 1 }));
    expect(line()).toBeNull();
  });
});

describe('SocialScreen mentoring', () => {
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    document.body.innerHTML = '';
  });

  const mentoring = { on: false, minLevel: 30, newcomerMaxLevel: 10, xpPercent: 15 };
  const chip = () => document.querySelector<HTMLButtonElement>('.party-mentor-chip')!;
  const note = () => document.getElementById(chip().getAttribute('aria-describedby')!)!.textContent;
  const bonus = () => document.querySelector('.party-hero-bonus')?.textContent ?? null;
  const self = (level: number) => ({ character: { inventory: {}, level } });
  function open(social: SocialPatch, level = 30) {
    const t = setup();
    t.push([], social, self(level));
    t.screen.setSubTab('party');
    t.screen.onActivate();
    return t;
  }

  it('shows nothing while the world has no mentoring', () => {
    open({});
    expect(chip()).toBeNull();
    expect(bonus()).toBeNull();
  });

  it('turns the offer on and off', () => {
    const t = open({ mentoring });
    expect(chip().getAttribute('aria-pressed')).toBe('false');
    expect(note()).toContain('level 10 or lower, you both earn 15% more XP against monsters up to 5 levels above them');
    chip().click();
    expect(t.send('sendSetMentor')).toHaveBeenLastCalledWith(true);
    t.push([], { mentoring: { ...mentoring, on: true } });
    expect(chip().getAttribute('aria-pressed')).toBe('true');
    chip().click();
    expect(t.send('sendSetMentor')).toHaveBeenLastCalledWith(false);
    expect(t.send('sendSetPartyAutoAccept')).not.toHaveBeenCalled();
  });

  it('keeps focus on the offer when it turns on', () => {
    const t = open({ mentoring });
    chip().focus();
    chip().click();
    const before = chip();
    t.push([], { mentoring: { ...mentoring, on: true } });
    expect(chip()).not.toBe(before);
    expect(document.activeElement).toBe(chip());
  });

  it('says why below the level, and still lets an old offer be taken back', () => {
    const t = open({ mentoring }, 29);
    expect(chip().disabled).toBe(true);
    expect(note()).toMatch(/^You can mentor from level 30\./);
    t.push([], { mentoring }, self(30));
    expect(chip().disabled).toBe(false);
    t.push([], { mentoring: { ...mentoring, on: true } }, self(4));
    expect(chip().disabled).toBe(false);
    expect(note()).toMatch(/^You are a mentor again from level 30\. Until you pass level 10, you and a mentor/);
  });

  it('tells the players who earn the bonus how far it goes', () => {
    const roster = (bob: number, carol: number, mentor = true) => [
      { username: 'alice', level: 30, ...(mentor ? { mentor } : {}) }, { username: 'bob', level: bob }, { username: 'carol', level: carol },
    ];
    const party = { ...partyOfThree, mentoring };
    const t = open({ ...party, allPlayers: roster(4, 7) });
    expect(bonus()).toBe('Mentor bonus: +15% XP against monsters up to level 12.');
    expect(document.querySelectorAll('.social-party-roster .mentor-tag')).toHaveLength(1);
    t.push([], { ...party, allPlayers: roster(4, 11) });
    expect(bonus()).toBe('Mentor bonus: +15% XP against monsters up to level 9.');
    t.push([], { ...party, allPlayers: roster(11, 11) });
    expect(bonus()).toBeNull();
    t.push([], { ...party, allPlayers: roster(4, 7, false) });
    expect(bonus()).toBeNull();
    const byBob = [{ username: 'alice', level: 20 }, { username: 'bob', level: 30, mentor: true }, { username: 'carol', level: 4 }];
    t.push([], { ...party, allPlayers: byBob }, self(20));
    expect(bonus()).toBeNull();
    t.push([], { ...party, allPlayers: byBob }, self(4));
    expect(bonus()).toBe('Mentor bonus: +15% XP against monsters up to level 9.');
  });

  it('badges a mentor in their popup and profile', () => {
    const t = open({ mentoring, allPlayers: [{ username: 'bob', level: 30, mentor: true }], onlinePlayers: ['bob'] });
    const anchor = document.body.appendChild(document.createElement('button'));
    t.screen.showUserPopup('bob', anchor);
    expect(document.querySelector('.user-popup-menu .mentor-tag')).not.toBeNull();
    dismissTop();
    const profile = { username: 'bob', level: 30, className: 'Knight', equipment: {}, itemDefinitions: {}, equippedSkills: [], partyMembers: [], guildName: null };
    t.screen['showPlayerProfile']('bob');
    t.profile({ ...profile, mentor: true });
    expect(document.querySelector('.profile-class')!.textContent).toBe('Knight Mentor');
  });
});

describe('Party screen for screen readers', () => {
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    document.body.innerHTML = '';
  });

  it.each(['party', 'people', 'guild'])('names every control on %s', (tab) => {
    const t = setup();
    t.push(['dave'], { ...partyOfThree, friends: ['bob'], incomingFriendRequests: ['erin'] });
    t.screen.setSubTab(tab);
    expect(document.querySelectorAll('button').length).toBeGreaterThan(1);
    expect(unnamedControls()).toEqual([]);
    t.screen.onDeactivate();
  });
});

describe('SocialScreen invite a friend', () => {
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    document.body.innerHTML = '';
    sessionStorage.clear();
  });
  const openButton = () => document.querySelector<HTMLButtonElement>('.friend-invites-open');
  beforeEach(() => { sessionStorage.clear(); });

  it('is offered on the Party tab, to plain members too, and on an empty friends list', () => {
    const t = setup();
    t.push([], { party: { id: 'p0', members: [{ username: 'bob', role: 'owner', gridPosition: 1 }, { username: 'alice', role: 'member', gridPosition: 4 }], henchmen: [] } });
    t.screen.onActivate();
    openButton()!.click();
    expect(document.querySelector('.friend-invites-modal')).not.toBeNull();
    expect(t.send('sendRequestFriendInvites')).toHaveBeenCalledOnce();

    t.screen.setSubTab('friends');
    expect(openButton()).not.toBeNull();
    t.push([], { friends: ['bob'] });
    expect(openButton()).toBeNull();
    t.screen.onDeactivate();
  });

  it.each([
    ['tutorial', 'Finish the tutorial'], ['inviter_online', 'is away'], ['seat', 'party is full'], ['free', 'after this dungeon'], ['answer', 'You asked to join'],
  ])('tells the new player what they wait for: %s', (waitingFor, words) => {
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    expect(document.querySelector('.party-need-friend')).toBeNull();
    t.push([], { friendInviteWait: { username: '<i>Bob', waitingFor } });
    const card = document.querySelector('.party-need-friend')!;
    expect(card.textContent).toContain(words);
    expect(card.textContent).toContain('<i>Bob');
    t.push([]);
    expect(document.querySelector('.party-need-friend')).toBeNull();
    t.screen.onDeactivate();
  });

  it('names the quest that ends the tutorial', () => {
    const t = setup();
    t.push([], { friendInviteWait: { username: 'bob', waitingFor: 'tutorial', quest: '<i>First Steps' } });
    t.screen.onActivate();
    expect(document.querySelector('.party-need-friend')!.textContent).toContain('Finish the quest "<i>First Steps" to join');
    t.screen.onDeactivate();
  });

  it('keeps a friend who came by a link out of the invite count, and doesn\'t say they asked', () => {
    const t = setup();
    const invite = { partyId: 'p0', inviterUsername: 'alice', targetUsername: 'carol', timestamp: 1, requested: true, byLink: true };
    t.push([], { partyOutgoingInvites: [invite], pendingInvites: [{ ...invite, partyId: 'p9', inviterUsername: 'bob', targetUsername: 'alice' }] });
    t.screen.onActivate();
    const text = document.body.textContent!;
    expect(text).toContain('Invites out 0/1');
    expect(text).toContain('Came by an invite link');
    expect(text).toContain('bob invited you');
    expect(text).not.toContain('said yes to your request');
    t.screen.onDeactivate();
  });

  it('offers the dungeon finder to who leads a party with room', () => {
    const t = setup();
    t.push([]);
    t.screen.onActivate();
    expect(document.querySelector('.party-finder-look')).not.toBeNull();
    const members = [{ username: 'alice', role: 'member', gridPosition: 4 }, { username: 'bob', role: 'owner', gridPosition: 1 }];
    t.push([], { party: { id: 'p', members, henchmen: [] } });
    expect(document.querySelector('.party-finder-look')).toBeNull();
    t.screen.onDeactivate();
  });

  it('keeps focus on the finder\'s button when a group is offered', () => {
    const t = setup();
    t.push([], {}, { dungeonFinder: { step: 'queued', dungeonIds: ['vault'], since: Date.now() } });
    t.screen.onActivate();
    const open = () => document.querySelector<HTMLButtonElement>('.party-finder-open')!;
    open().focus();
    t.push([], {}, { dungeonFinder: { step: 'offer', groupId: 'g', dungeonId: 'vault', expiresAt: Date.now() + 45_000, seats: [], accepted: 0 } });
    expect(open().textContent).toBe('Answer');
    expect(document.activeElement).toBe(open());
    t.screen.onDeactivate();
  });

  it('shows what the dungeon finder is doing, and leaves the group\'s invite to it', () => {
    const t = setup();
    t.push([], {}, { dungeonFinder: { step: 'queued', dungeonIds: ['vault'], since: Date.now() } });
    t.screen.onActivate();
    expect(document.querySelector('.party-finder-look')).toBeNull();
    const card = () => document.querySelector('.party-need')!;
    expect(card().textContent).toContain('Looking for a group');
    expect(card().textContent).toContain('The <b>Vault');
    expect(card().querySelector('.party-finder-open')!.textContent).toBe('Show');

    const invite = { partyId: 'p9', inviterUsername: 'bob', targetUsername: 'alice', timestamp: 1, finder: true, accepted: true };
    const members = [{ username: 'alice', here: false, ready: false }, { username: 'bob', here: true, ready: false }];
    t.push([], { pendingInvites: [invite] }, { dungeonFinder: { step: 'gathering', groupId: 'g', dungeonId: 'vault', roomId: 'r', expiresAt: Date.now() + 60_000, members } });
    expect(document.querySelectorAll('.party-need')).toHaveLength(1);
    expect(card().textContent).toContain('1 of 2 at the entrance');

    t.push([], { pendingInvites: [{ ...invite, accepted: false }] }, { dungeonFinder: { step: 'gathering', groupId: 'g', dungeonId: 'vault', roomId: 'r', expiresAt: Date.now() + 60_000, members } });
    expect(card().textContent).toContain('You stopped on the way');
    expect(card().querySelector('.party-finder-open')!.textContent, 'nothing was asked').toBe('Show');
    t.push([], {}, { dungeonFinder: { step: 'ready', groupId: 'g', dungeonId: 'vault', roomId: 'r', expiresAt: Date.now() + 60_000, members } });
    expect(card().querySelector('.party-finder-open')!.textContent).toBe('Answer');

    t.push([], { pendingInvites: [invite] });
    expect(document.querySelectorAll('.party-need'), 'the trip shows as usual once the group is gone').toHaveLength(1);
    expect(card().textContent).not.toContain('at the entrance');
    t.screen.onDeactivate();
  });

  it('shows a request to join once', () => {
    const t = setup();
    t.push([], { friendInviteWait: { username: 'bob', waitingFor: 'answer' }, outgoingJoinRequest: { targetUsername: 'bob' } });
    t.screen.onActivate();
    expect(document.querySelectorAll('.party-need')).toHaveLength(1);
    expect(document.querySelector('.social-request-withdraw')).not.toBeNull();
    t.screen.onDeactivate();
  });
});
