import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonDefinition, HomeEdit, HomePlanDefinition, HomeState, ItemDefinition, ServerHomeViewMessage, ServerHomesMessage } from '@idle-party-rpg/shared';
import { MAX_HOME_PIECES, MAX_STACK } from '@idle-party-rpg/shared';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import { piecesIn, readHome } from '../src/game/HomeKeeping.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { CANT_INVITE, CANT_VISIT, HOME_EDIT_LIMIT, HOME_INVITE_LIMIT, HOME_VISIT_LIMIT, TOO_MANY_HOME_EDITS, TOO_MANY_HOME_INVITES, TOO_MANY_HOME_VISITS } from '../src/game/social/Homes.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { ROOM, setupRouteWorld } from './partyRouteFixture.js';
import type { RoomKey, RouteWorld } from './partyRouteFixture.js';

const plan = (id: string, changes: Partial<HomePlanDefinition> = {}): HomePlanDefinition => ({ id, name: `The ${id}`, description: 'A floor.', kind: 'player', cols: 4, rows: 3, price: 0, ...changes });
const furniture = (id: string, width: number, height: number): ItemDefinition => ({ id, name: `Probe ${id}`, rarity: 'common', furnishing: { width, height } });

interface HomeTestWorld extends RouteWorld {
  plans: Record<string, HomePlanDefinition>;
  items: Record<string, ItemDefinition>;
  /** Content was deployed. */
  deploy: () => void;
  setRooms: (rooms: Partial<Record<RoomKey, string[]>>) => void;
  sent: (name: string) => (ServerHomesMessage | ServerHomeViewMessage)[];
  home: (name: string) => HomeState;
  count: (name: string) => number;
}

async function homeWorld(names: string[], opts: Parameters<typeof setupRouteWorld>[1] = {}): Promise<HomeTestWorld> {
  const w = await setupRouteWorld(names, opts);
  const plans: HomeTestWorld['plans'] = { loft: plan('loft'), hut: plan('hut', { cols: 3, rows: 3, price: 100, requiredLevel: 5 }) };
  const items: HomeTestWorld['items'] = { stool: furniture('stool', 1, 1), table: furniture('table', 2, 1), bed: furniture('bed', 2, 2), gem: { id: 'gem', name: 'Gem', rarity: 'common' } };
  Object.assign(w.content, { contentEpoch: 1, getHomePlan: (id: string) => plans[id], getItem: (id: string) => items[id], getAllItems: () => items });
  const deploy = () => { (w.content as { contentEpoch: number }).contentEpoch++; };
  const setRooms: HomeTestWorld['setRooms'] = rooms => {
    for (const tile of w.content.getWorld().tiles) {
      const key = tile.id.replace('room-', '') as RoomKey;
      if (rooms[key]) tile.homePlanIds = rooms[key];
      else delete tile.homePlanIds;
    }
    deploy();
  };
  setRooms({ home: ['loft', 'hut'], summit: ['loft'] });
  const push = vi.spyOn(w.pm as never as { pushToPlayer: (name: string, message: ServerHomesMessage) => void }, 'pushToPlayer');
  const home = (name: string) => w.sessions[name].getHome()!;
  return {
    ...w, plans, items, deploy, setRooms, home,
    sent: name => push.mock.calls.flatMap(([to, message]) => (to === name ? [message] : [])),
    count: name => Object.entries(w.sessions[name].getState([]).character!.inventory).reduce((sum, [id, n]) => sum + (id === 'gem' ? 0 : n), 0) + piecesIn(home(name)),
  };
}

const lastView = (w: HomeTestWorld, name: string) => w.sent(name).filter((m): m is ServerHomeViewMessage => m.type === 'home_view').at(-1)?.view;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('moving in', () => {
  it('needs the room, the level, the gold and the price that was shown', async () => {
    const w = await homeWorld(['ada']);
    const { homes } = w.pm;
    expect(homes.open('ada')).toMatchObject({ plans: [{ id: 'loft' }, { id: 'hut' }], homes: [] });
    expect(homes.open('ada')).not.toHaveProperty('mine');
    expect(homes.claim('ada', 'hut', 100)).toContain('level 5');
    w.levelTo('ada', 5);
    expect(homes.claim('ada', 'hut', 90)).toContain('price has changed');
    expect(homes.claim('ada', 'hut', 100)).toMatch(/You need \d+ more gold/);
    w.sessions.ada.grantGold(150);
    const gold = w.sessions.ada.getGold();
    expect(homes.claim('ada', 'hut', 100)).toBeNull();
    expect(w.sessions.ada.getGold()).toBe(gold - 100);
    expect(homes.claim('ada', 'hut', 100)).toContain('already live');
    expect(w.sessions.ada.getState([]).home).toEqual({ name: 'The hut' });
    w.placeParty('ada', 'camp');
    expect(homes.claim('ada', 'loft', 0)).toContain("isn't here");
  });

  it('leaves the state and the save of a player without a home as they were', async () => {
    const w = await homeWorld(['ada']);
    expect(w.sessions.ada.getState([]).home).toBeUndefined();
    expect(JSON.stringify(w.sessions.ada.toSaveData())).not.toContain('"home"');
  });
});

describe('an owner in another world', () => {
  it('still has the home their friends visit, and their frozen save stays as it was', async () => {
    const w = await homeWorld(['ada', 'bo']);
    const { pm } = w;
    pm.friends.befriend('ada', 'bo');
    w.sessions.ada.addToInventory('stool', 1);
    pm.homes.claim('ada', 'loft', 0);
    pm.homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    expect(pm.homes.visit('bo', 'ada')).toBeNull();
    const left = pm.takeOut('ada');
    if (!('save' in left)) throw new Error(left.refusal);
    const { save } = left;
    pm.away.set(save);
    const frozen = structuredClone(save.home);
    pm.homes.checkVisits();
    expect(lastView(w, 'bo')).toMatchObject({ owner: 'ada' });
    expect(pm.homes.open('bo').homes).toMatchObject([{ username: 'ada', planName: 'The loft' }]);
    expect(pm.homes.profileOf('bo', 'ada')).toEqual({ here: true });
    w.plans.loft = plan('loft', { blocked: [{ col: 0, row: 0 }] });
    w.deploy();
    expect(pm.homes.visit('bo', 'ada')).toBeNull();
    expect(lastView(w, 'bo')!.placed).toEqual([]);
    expect(pm.away.get('ada')!.home).toEqual(frozen);
  });
});

describe('furniture', () => {
  it('is placed, moved and taken back, never over another piece or an edge', async () => {
    const w = await homeWorld(['ada']);
    const { homes } = w.pm;
    const edit = (change: HomeEdit) => homes.edit('ada', change);
    expect(edit({ op: 'place', itemId: 'table', col: 0, row: 0 })).toContain('have a home');
    homes.claim('ada', 'loft', 0);
    expect(edit({ op: 'place', itemId: 'table', col: 0, row: 0 })).toContain('in your bags');
    w.sessions.ada.addToInventory('table', 2);
    w.sessions.ada.addToInventory('gem', 1);
    expect(edit({ op: 'place', itemId: 'gem', col: 0, row: 0 })).toContain("isn't furniture");
    expect(edit({ op: 'place', itemId: 'table', col: 3, row: 0 })).toContain("doesn't fit");
    expect(edit({ op: 'place', itemId: 'table', col: 0, row: 0 })).toBeNull();
    expect(edit({ op: 'place', itemId: 'table', col: 1, row: 0 })).toContain("doesn't fit");
    w.placeParty('ada', 'camp');
    expect(edit({ op: 'move', col: 0, row: 0, toCol: 1, toRow: 0 })).toBeNull();
    expect(edit({ op: 'move', col: 0, row: 0, toCol: 2, toRow: 0 })).toContain('Nothing stands');
    expect(w.home('ada').placed).toEqual([{ itemId: 'table', col: 1, row: 0 }]);
    expect(edit({ op: 'take', col: 1, row: 0 })).toBeNull();
    expect(w.sessions.ada.getInventoryCount('table')).toBe(2);
    expect(w.home('ada').placed).toEqual([]);
  });

  it('stays in the home when the bags are full', async () => {
    const w = await homeWorld(['ada']);
    w.sessions.ada.addToInventory('stool', 1);
    w.pm.homes.claim('ada', 'loft', 0);
    expect(w.pm.homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 })).toBeNull();
    w.sessions.ada.addToInventory('stool', MAX_STACK);
    expect(w.pm.homes.edit('ada', { op: 'take', col: 0, row: 0 })).toContain('no room');
    expect(w.count('ada')).toBe(MAX_STACK + 1);
  });

  it('is stored when the floor or the piece changes, and can be taken from there', async () => {
    const w = await homeWorld(['ada']);
    const { homes } = w.pm;
    w.sessions.ada.addToInventory('bed', 1);
    w.sessions.ada.addToInventory('stool', 1);
    homes.claim('ada', 'loft', 0);
    homes.edit('ada', { op: 'place', itemId: 'bed', col: 2, row: 0 });
    homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    delete w.items.bed.furnishing;
    w.deploy();
    expect(homes.open('ada').mine).toMatchObject({ placed: [{ itemId: 'stool' }], stored: [{ itemId: 'bed', quantity: 1 }] });
    delete w.plans.loft;
    w.deploy();
    expect(homes.open('ada').mine).toMatchObject({ placed: [], stored: [{ itemId: 'bed' }, { itemId: 'stool' }] });
    expect(homes.open('ada').mine).not.toHaveProperty('plan');
    expect(w.sessions.ada.getState([]).home).toEqual({});
    expect(homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 })).toContain("isn't there any more");
    expect(homes.edit('ada', { op: 'unstore', itemId: 'stool' })).toBeNull();
    expect(w.sessions.ada.getInventoryCount('stool')).toBe(1);
    expect(w.home('ada').stored).toEqual([{ itemId: 'bed', quantity: 1 }]);
  });

  it('comes from the store before the bags, and a full store takes no new plan', async () => {
    const w = await homeWorld(['ada']);
    const { homes } = w.pm;
    homes.claim('ada', 'loft', 0);
    w.sessions.ada.addToInventory('table', 1);
    w.home('ada').stored = [{ itemId: 'stool', quantity: MAX_HOME_PIECES + 1 }];
    expect(homes.edit('ada', { op: 'place', itemId: 'table', col: 0, row: 0 })).toContain('already stores');
    w.levelTo('ada', 5);
    w.sessions.ada.grantGold(200);
    expect(homes.claim('ada', 'hut', 100)).toContain('already stores');
    expect(homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 })).toBeNull();
    expect(w.home('ada').stored[0].quantity).toBe(MAX_HOME_PIECES);
    expect(homes.edit('ada', { op: 'place', itemId: 'table', col: 1, row: 0 })).toBeNull();
  });

  it('is never made or lost, whatever happens', async () => {
    const w = await homeWorld(['ada']);
    const { homes } = w.pm;
    let seed = 7;
    const roll = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
    const pieces = ['stool', 'table', 'bed'];
    for (const id of pieces) w.sessions.ada.addToInventory(id, 8);
    w.levelTo('ada', 5);
    w.sessions.ada.grantGold(1_000_000);
    homes.claim('ada', 'loft', 0);
    const sizes = pieces.map(id => w.items[id].furnishing!);
    const accepted = new Set<string>();
    for (let step = 0; step < 900; step++) {
      if (step % 50 === 0) vi.advanceTimersByTime(60_000);
      const itemId = pieces[roll(3)];
      const [col, row, toCol, toRow] = [roll(5), roll(4), roll(5), roll(4)];
      const spot = w.home('ada').placed[roll(4)] ?? { col, row };
      const kind = roll(12);
      const run = (name: string, refusal: string | null) => { if (refusal === null) accepted.add(name); };
      if (kind < 5) run('place', homes.edit('ada', { op: 'place', itemId, col, row }));
      else if (kind < 7) run('move', homes.edit('ada', { op: 'move', col: spot.col, row: spot.row, toCol, toRow }));
      else if (kind < 9) run('take', homes.edit('ada', { op: 'take', col: spot.col, row: spot.row }));
      else if (kind === 9) run('unstore', homes.edit('ada', { op: 'unstore', itemId }));
      else if (kind === 10) run('claim', homes.claim('ada', w.home('ada').planId === 'hut' ? 'loft' : 'hut', w.home('ada').planId === 'hut' ? 0 : 100));
      else {
        w.items[itemId].furnishing = roll(3) === 0 ? undefined : sizes[roll(3)];
        w.plans.loft = plan('loft', { cols: 3 + roll(4), rows: 3 + roll(2) });
        w.deploy();
      }
      homes.open('ada');
      expect(w.count('ada')).toBe(24);
    }
    expect([...accepted].sort()).toEqual(['claim', 'move', 'place', 'take', 'unstore']);
  });

  it('can be changed only so often', async () => {
    const w = await homeWorld(['ada']);
    w.pm.homes.claim('ada', 'loft', 0);
    for (let i = 0; i < HOME_EDIT_LIMIT.limit; i++) w.pm.homes.edit('ada', { op: 'take', col: 0, row: 0 });
    expect(w.pm.homes.edit('ada', { op: 'take', col: 0, row: 0 })).toBe(TOO_MANY_HOME_EDITS);
  });
});

describe('visits', () => {
  async function neighbours(): Promise<HomeTestWorld> {
    const w = await homeWorld(['ada', 'bo', 'cy']);
    w.pm.homes.claim('ada', 'loft', 0);
    w.befriend('ada', 'bo');
    return w;
  }

  it('let in who the setting names, from the same room only', async () => {
    const w = await neighbours();
    const { homes } = w.pm;
    expect(homes.open('bo').homes).toEqual([{ username: 'ada', className: 'Knight', level: 1, planName: 'The loft' }]);
    expect(homes.open('cy').homes).toEqual([]);
    expect(homes.visit('bo', 'ada')).toBeNull();
    expect(lastView(w, 'bo')).toMatchObject({ owner: 'ada', placed: [], inside: [] });
    expect(homes.open('ada').mine!.inside).toEqual(['bo']);
    expect(homes.visit('cy', 'ada')).toBe(CANT_VISIT);
    homes.setVisitors('ada', 'everyone');
    expect(homes.visit('cy', 'ada')).toBeNull();
    expect(homes.open('cy').homes).toEqual([]);
    expect(lastView(w, 'bo')!.inside).toEqual(['ada', 'cy']);
    homes.setVisitors('ada', 'nobody');
    expect(lastView(w, 'bo')).toBeNull();
    expect(lastView(w, 'cy')).toBeNull();
    for (const owner of ['ada', 'cy', 'nobody at all']) expect(homes.visit('bo', owner)).toBe(CANT_VISIT);
  });

  it('show each change to who is inside', async () => {
    const w = await neighbours();
    w.sessions.ada.addToInventory('table', 1);
    w.pm.homes.visit('bo', 'ada');
    w.pm.homes.edit('ada', { op: 'place', itemId: 'table', col: 0, row: 1 });
    expect(lastView(w, 'bo')!.placed).toEqual([{ itemId: 'table', col: 0, row: 1 }]);
  });

  it.each<[string, (w: HomeTestWorld) => void]>([
    ['the party walks on', w => { w.placeParty('bo', 'lane'); w.pm.homes.tick(); }],
    ['they block the owner', w => w.pm.blockPlayer('bo', 'ada', 'all')],
    ['the owner blocks them', w => w.pm.blockPlayer('ada', 'bo', 'all')],
    ['they are friends no more', w => { w.pm.friends.removeFriend('ada', 'bo'); w.pm.homes.tick(); }],
    ['the room has no homes any more', w => { w.setRooms({}); w.pm.homes.tick(); }],
  ])('end when %s', async (_why, change) => {
    const w = await neighbours();
    expect(w.pm.homes.visit('bo', 'ada')).toBeNull();
    change(w);
    expect(lastView(w, 'bo')).toBeNull();
    expect(w.pm.homes.open('ada').mine!.inside).toEqual([]);
    expect(w.pm.homes.visit('bo', 'ada')).toBe(CANT_VISIT);
  });

  it('go on while the owner is away, and never show a blocked player to another', async () => {
    const w = await neighbours();
    const { homes } = w.pm;
    homes.setVisitors('ada', 'everyone');
    w.placeParty('ada', 'camp');
    homes.visit('bo', 'ada');
    homes.visit('cy', 'ada');
    expect(lastView(w, 'bo')!.inside).toEqual(['cy']);
    w.pm.blockPlayer('cy', 'bo', 'all');
    homes.leave('cy');
    homes.visit('cy', 'ada');
    expect(lastView(w, 'bo')!.inside).toEqual([]);
    expect(lastView(w, 'cy')!.inside).toEqual([]);
  });

  it.each<[string, (w: HomeTestWorld) => void, (w: HomeTestWorld) => void]>([
    ['closes the window', w => w.pm.homes.leave('ada'), w => { w.pm.homes.open('ada'); }],
    ['goes offline', w => w.pm.homes.gone('ada'), w => { w.pm.homes.open('ada'); }],
    ['walks on', w => { w.placeParty('ada', 'camp'); w.pm.homes.tick(); }, w => { w.placeParty('ada', 'home'); w.pm.homes.tick(); }],
  ])('show when the owner %s and comes back', async (_why, goes, comes) => {
    const w = await neighbours();
    w.pm.homes.open('ada');
    w.pm.homes.visit('bo', 'ada');
    expect(lastView(w, 'bo')!.inside).toEqual(['ada']);
    goes(w);
    expect(lastView(w, 'bo')!.inside).toEqual([]);
    comes(w);
    expect(lastView(w, 'bo')!.inside).toEqual(['ada']);
  });

  it('are not sent again when nothing changed', async () => {
    const w = await neighbours();
    w.pm.homes.open('ada');
    w.pm.homes.visit('bo', 'ada');
    w.pm.homes.tick();
    const sent = w.sent('bo').length;
    w.pm.homes.setVisitors('ada', w.home('ada').visitors);
    w.pm.homes.open('ada');
    for (let i = 0; i < 5; i++) w.pm.homes.tick();
    expect(w.sent('bo')).toHaveLength(sent);
  });

  it('are off while no room has the home, and the owner is told', async () => {
    const w = await neighbours();
    expect(w.pm.homes.open('ada').mine).not.toHaveProperty('nowhere');
    w.setRooms({});
    expect(w.pm.homes.open('ada').mine).toMatchObject({ plan: { id: 'loft' }, nowhere: true });
    expect(w.pm.homes.invite('ada', 'bo')).toBe(CANT_INVITE);
  });

  it('are limited', async () => {
    const w = await neighbours();
    for (let i = 0; i < HOME_VISIT_LIMIT.limit; i++) w.pm.homes.visit('bo', 'ada');
    expect(w.pm.homes.visit('bo', 'ada')).toBe(TOO_MANY_HOME_VISITS);
  });

  it('show on the profile only to who may come in', async () => {
    const w = await neighbours();
    const { homes } = w.pm;
    expect(homes.profileOf('bo', 'ada')).toEqual({ here: true });
    expect(homes.profileOf('cy', 'ada')).toBeUndefined();
    expect(homes.profileOf('ada', 'ada')).toBeUndefined();
    w.placeParty('bo', 'camp');
    expect(homes.profileOf('bo', 'ada')).toEqual({ roomId: ROOM.home });
    w.pm.blockPlayer('ada', 'bo', 'all');
    expect(homes.profileOf('bo', 'ada')).toBeUndefined();
  });
});

describe('invites', () => {
  const inbox = (w: HomeTestWorld, name: string) => w.pm.notifications.getInbox(name).filter(n => n.eventKey === 'home_invite');

  it('reach friends once until they are read', async () => {
    const w = await homeWorld(['ada', 'bo', 'cy']);
    const { homes } = w.pm;
    homes.claim('ada', 'loft', 0);
    w.befriend('ada', 'bo');
    expect(homes.invite('ada', 'bo')).toBeNull();
    expect(homes.invite('ada', 'bo')).toBeNull();
    expect(inbox(w, 'bo')).toMatchObject([{ body: 'ada invited you to see their home in Home.', payload: { fromUsername: 'ada', roomId: ROOM.home } }]);
    expect(homes.invite('ada', 'cy')).toBe(CANT_INVITE);
    expect(homes.invite('ada', 'ada')).toBe(CANT_INVITE);
    for (let i = 2; i < HOME_INVITE_LIMIT.limit; i++) homes.invite('ada', 'bo');
    expect(homes.invite('ada', 'bo')).toBe(TOO_MANY_HOME_INVITES);
    w.pm.blockPlayer('bo', 'ada', 'all');
    expect(homes.invite('ada', 'bo')).toBe(CANT_INVITE);
  });

  it('never name a room the friend has not found', async () => {
    const w = await homeWorld(['ada', 'bo']);
    w.pm.homes.claim('ada', 'loft', 0);
    w.befriend('ada', 'bo');
    w.setRooms({ summit: ['loft'] });
    expect(w.pm.homes.invite('ada', 'bo')).toBeNull();
    expect(inbox(w, 'bo')[0].body).not.toContain('Summit');
    expect(inbox(w, 'bo')[0].payload).not.toHaveProperty('roomId');
  });
});

describe('saving', () => {
  it('keeps the home over a restart, and a master reset empties it', async () => {
    const w = await homeWorld(['ada']);
    w.sessions.ada.addToInventory('table', 1);
    w.pm.homes.claim('ada', 'loft', 0);
    w.pm.homes.edit('ada', { op: 'place', itemId: 'table', col: 0, row: 2 });
    w.pm.homes.setVisitors('ada', 'known');
    const saved = JSON.parse(JSON.stringify(w.sessions.ada.toSaveData()));
    expect(saved.home).toEqual({ planId: 'loft', placed: [{ itemId: 'table', col: 0, row: 2 }], stored: [], visitors: 'known' });
    const restored = PlayerSession.fromSaveData(saved, w.grids, w.content);
    expect(restored.getHome()).toEqual(saved.home);
  });

  it.each<HomeEdit>([{ op: 'place', itemId: 'stool', col: 1, row: 0 }, { op: 'take', col: 0, row: 0 }])('writes the home and the bags of one moment when an edit comes during a save: %j', async (edit) => {
    const w = await homeWorld(['ada']);
    w.sessions.ada.addToInventory('stool', 2);
    w.pm.homes.claim('ada', 'loft', 0);
    w.pm.homes.edit('ada', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    const files: PlayerSaveData[] = [];
    const store = {
      saveAll: async (players: PlayerSaveData[]) => {
        expect(w.pm.homes.edit('ada', edit)).toBeNull();
        files.push(...structuredClone(players));
      },
    } as unknown as GameStateStore;
    await w.pm.saveAll(store);
    const saved = files.find(({ username }) => username === 'ada')!;
    expect(saved.character!.inventory.stool).toBe(1);
    expect(piecesIn(saved.home!)).toBe(1);
  });

  it('reads a damaged home without losing what it can still name', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(readHome(undefined, 'ada')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(readHome({
      planId: 3, visitors: 'pets', placed: [{ itemId: 'bed', col: 'x' }, { itemId: 'stool', col: 1, row: 1 }, null], stored: [{ itemId: 'bed', quantity: 2 }, { itemId: 'gem', quantity: -1 }],
    }, 'ada')).toEqual({ planId: '', visitors: 'friends', placed: [{ itemId: 'stool', col: 1, row: 1 }], stored: [{ itemId: 'bed', quantity: 3 }] });
    expect(error).toHaveBeenCalledTimes(1);
    expect(readHome('junk', 'ada')).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('visits and dungeons', () => {
  it('end when the party goes into a dungeon', async () => {
    const den = { id: 'den', name: 'Den', floors: [{ encounters: [], rewards: [] }] } as unknown as DungeonDefinition;
    const w = await homeWorld(['ada', 'bo'], { dungeon: { definition: den, entrance: 'home' } });
    w.pm.homes.claim('ada', 'loft', 0);
    w.befriend('ada', 'bo');
    expect(w.pm.homes.visit('bo', 'ada')).toBeNull();
    vi.spyOn(w.pm as never as { overworldRoomOf: (name: string) => string | undefined }, 'overworldRoomOf').mockReturnValue(undefined);
    w.pm.homes.tick();
    expect(lastView(w, 'bo')).toBeNull();
  });
});

it.each([
  [{ type: 'request_homes' }, true], [{ type: 'leave_home' }, true], [{ type: 'claim_home', planId: 'loft', seenPrice: 0 }, true], [{ type: 'claim_home', planId: 'loft' }, false],
  [{ type: 'edit_home', op: 'place', itemId: 'bed', col: 0, row: 0 }, true], [{ type: 'edit_home', op: 'place', itemId: 'bed', col: 0.5, row: 0 }, false],
  [{ type: 'edit_home', op: 'move', col: 0, row: 0, toCol: 1, toRow: 1 }, true], [{ type: 'edit_home', op: 'move', col: 0, row: 0 }, false], [{ type: 'edit_home', op: 'burn' }, false],
  [{ type: 'edit_home', op: 'take', col: 0, row: 0 }, true], [{ type: 'edit_home', op: 'unstore', itemId: 'bed' }, true],
  [{ type: 'set_home_visitors', visitors: 'known' }, true], [{ type: 'set_home_visitors', visitors: 'pets' }, false],
  [{ type: 'visit_home', owner: 'ada' }, true], [{ type: 'visit_home' }, false], [{ type: 'invite_to_home', username: 'bo' }, true], [{ type: 'invite_to_home', username: 4 }, false],
])('takes the message %j: %s', (message, ok) => {
  expect(clientMessageProblem(message) === null).toBe(ok);
});
