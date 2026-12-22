import { describe, expect, it } from 'vitest';
import { DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { RoomKey, TravelOptions, TravelWorld } from './routeTravelFixture.js';

type Costs = Partial<Record<RoomKey, number>>;

function author(t: TravelWorld, costs: Costs): void {
  for (const [key, cost] of Object.entries(costs) as [RoomKey, number][]) {
    t.world.tiles.find(room => room.id === ROOM[key])!.waypoint = { cost };
  }
  t.bump();
}

async function waypointWorld(usernames: string[], costs: Costs = { w0: 0, e1: 30, b0: 50 }, opts: TravelOptions = {}): Promise<TravelWorld> {
  const t = await setupTravel(usernames, { monster: STURDY, dungeonAt: 'w1', ...opts });
  author(t, costs);
  return t;
}

/** Walks a party through rooms the way travel does, so each is found and stood in. */
function visit(t: TravelWorld, username: string, ...rooms: RoomKey[]): void {
  for (const room of rooms) {
    t.placeParty(username, room);
    t.timerOf(username).restartBattle();
  }
}

function together(t: TravelWorld): void {
  t.befriend('ann', 'bo');
  t.join('ann', 'bo');
}

const listed = (t: TravelWorld, username: string) => t.sessions[username].getState([]).waypoints;
const gold = (t: TravelWorld, username: string) => t.sessions[username].getGold();

function refused(t: TravelWorld, username: string, room: RoomKey, message: RegExp): void {
  const from = t.roomOf(username);
  const held = gold(t, username);
  expect(t.pm.handleUseWaypoint(username, ROOM[room])).toEqual({ success: false, error: expect.stringMatching(message) });
  expect(t.roomOf(username)).toBe(from);
  expect(gold(t, username)).toBe(held);
}

describe('finding waypoints', () => {
  it('needs standing in the room: seeing it is not enough', async () => {
    const t = await waypointWorld(['ann']);
    t.reveal('ann', 'e1');
    expect(t.sessions.ann.hasFoundWaypoint(ROOM.e1)).toBe(false);
    visit(t, 'ann', 'e1');
    expect(t.sessions.ann.hasFoundWaypoint(ROOM.e1)).toBe(true);
    expect(t.logOf('ann').filter(line => line.startsWith('Waypoint found: Room e1'))).toHaveLength(1);
    visit(t, 'ann', 'w1', 'e1');
    expect(t.logOf('ann').filter(line => line.startsWith('Waypoint found: Room e1'))).toHaveLength(1);
  });

  it('survives a save, ignores junk, and is empty in old saves', async () => {
    const t = await waypointWorld(['ann']);
    visit(t, 'ann', 'e1');
    const save = t.sessions.ann.toSaveData();
    expect(save.foundWaypointIds).toContain(ROOM.e1);

    const pm = t.restart(['ann'], { ann: { ...save, foundWaypointIds: [ROOM.e1, 7] as never } });
    const { sockets } = await setupTravel(['x']);
    const restored = await pm.login(sockets.x, 'ann');
    expect(restored.hasFoundWaypoint(ROOM.e1)).toBe(true);
    expect(restored.toSaveData().foundWaypointIds!.every(id => typeof id === 'string')).toBe(true);

    const old = await t.restart(['ann'], { ann: { ...save, foundWaypointIds: undefined } }).login(sockets.x, 'ann');
    expect(old.hasFoundWaypoint(ROOM.e1)).toBe(false);
  });

  it('leaves a world without waypoints as it was', async () => {
    const t = await waypointWorld(['ann'], {});
    visit(t, 'ann', 'e1');
    expect(listed(t, 'ann')).toBeUndefined();
    expect(t.sessions.ann.toSaveData().foundWaypointIds).toBeUndefined();
    refused(t, 'ann', 'w0', /stand at a waypoint/);
  });
});

describe('the list of waypoints', () => {
  it('holds visited ones only, and only while the party stands at one', async () => {
    const t = await waypointWorld(['ann']);
    visit(t, 'ann', 'w0', 'e1');
    expect(listed(t, 'ann')).toEqual([{ roomId: ROOM.w0, cost: 0 }]);
    t.reveal('ann', 'b0');
    expect(listed(t, 'ann')).toHaveLength(1);
    visit(t, 'ann', 'w1');
    expect(listed(t, 'ann')).toBeUndefined();
  });

  it('says who has not been there and when the room is gated', async () => {
    const t = await waypointWorld(['ann', 'bo'], { w0: 0, e1: 30 }, { gates: { e1: { minLevel: 5 } } });
    t.levelTo('ann', 5);
    visit(t, 'ann', 'e1', 'w0');
    together(t);
    expect(listed(t, 'ann')).toEqual([{ roomId: ROOM.e1, cost: 30, waitingOn: ['bo'], locked: true }]);
    expect(listed(t, 'bo')).toEqual([]);
  });

  it('is gone inside a dungeon', async () => {
    const t = await waypointWorld(['ann'], { w1: 0, e1: 0 });
    visit(t, 'ann', 'e1', 'w1');
    expect(listed(t, 'ann')).toHaveLength(1);
    expect(t.pm.partyBattles.enterDungeon(t.partyOf('ann'), DUNGEON.id)).toMatchObject({ success: true });
    expect(listed(t, 'ann')).toBeUndefined();
    refused(t, 'ann', 'e1', /dungeon/i);
  });
});

describe('traveling by waypoint', () => {
  it('takes the whole party for one payment by the one who sends it', async () => {
    const t = await waypointWorld(['ann', 'bo']);
    together(t);
    visit(t, 'ann', 'b0', 'w0');
    t.sessions.ann.grantGold(80, 'gold_gifts');
    t.sessions.bo.grantGold(80, 'gold_gifts');
    const before = [gold(t, 'ann'), gold(t, 'bo')];

    expect(t.pm.handleUseWaypoint('ann', ROOM.b0)).toEqual({ success: true });
    expect([t.roomOf('ann'), t.roomOf('bo')]).toEqual([ROOM.b0, ROOM.b0]);
    expect([gold(t, 'ann'), gold(t, 'bo')]).toEqual([before[0] - 50, before[1]]);
    expect(t.logOf('bo')).toContain('Your party traveled by waypoint to Room b0.');
    refused(t, 'ann', 'b0', /already there/);
  });

  it('is free at cost 0', async () => {
    const t = await waypointWorld(['ann']);
    visit(t, 'ann', 'w0', 'e1');
    const held = gold(t, 'ann');
    expect(t.pm.handleUseWaypoint('ann', ROOM.w0)).toEqual({ success: true });
    expect(gold(t, 'ann')).toBe(held);
  });

  it('is refused without the gold', async () => {
    const t = await waypointWorld(['ann'], { w0: 0, e1: 1_000 });
    visit(t, 'ann', 'e1', 'w0');
    refused(t, 'ann', 'e1', /need 1,000 gold/);
  });

  it('is refused to a plain member', async () => {
    const t = await waypointWorld(['ann', 'bo']);
    together(t);
    visit(t, 'ann', 'e1', 'w0');
    t.sessions.bo.grantGold(100, 'gold_gifts');
    refused(t, 'bo', 'e1', /owner or a leader/);
  });

  it('is refused away from a waypoint, to a plain room, and to one not visited', async () => {
    const t = await waypointWorld(['ann']);
    t.sessions.ann.grantGold(100, 'gold_gifts');
    visit(t, 'ann', 'w0');
    t.reveal('ann', 'e1', 'w2');
    refused(t, 'ann', 'e1', /haven't visited/);
    refused(t, 'ann', 'w2', /no waypoint there/);
    visit(t, 'ann', 'e1', 'w1');
    refused(t, 'ann', 'w0', /stand at a waypoint/);
  });

  it('waits until every member has visited it', async () => {
    const t = await waypointWorld(['ann', 'bo']);
    visit(t, 'ann', 'e1', 'w0');
    together(t);
    t.reveal('bo', 'e1');
    t.sessions.ann.grantGold(100, 'gold_gifts');
    refused(t, 'ann', 'e1', /^bo hasn't visited/);
  });

  it('keeps the gate of the room', async () => {
    const t = await waypointWorld(['ann'], undefined, { gates: { e1: { minLevel: 5 } } });
    visit(t, 'ann', 'e1', 'w0');
    t.sessions.ann.grantGold(100, 'gold_gifts');
    refused(t, 'ann', 'e1', /level 5/i);
  });

  it('ignores a waypoint with a cost no trip could charge', async () => {
    const t = await waypointWorld(['ann'], { w0: 0, e1: -5 });
    visit(t, 'ann', 'e1', 'w0');
    expect(listed(t, 'ann')).toEqual([]);
    refused(t, 'ann', 'e1', /no waypoint there/);
  });
});
