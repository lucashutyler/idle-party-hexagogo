import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PlayerBarredError } from '../src/game/PlayerManager.js';
import { departureBody } from '../src/worlds/GuestStays.js';
import { RoomPlaces, packDeparture } from '../src/worlds/traveller.js';
import { START, TwoWorlds } from './visitFixture.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let two: TwoWorlds;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What Ada does in West. */
function playAbroad({ west }: TwoWorlds): void {
  const guest = west.pm.getSessionByUsername('Ada.east');
  if (!guest) return;
  guest.addToInventory('gem', 3);
  guest.deductGold(100, 'gold_shops' as never);
  west.pm.mailboxes.mergeEntries('Ada.east', [{ id: 'm1', fromUsername: 'Cy', itemId: 'gem', quantity: 2, sentAt: 1 }]);
}
const PLAYED = { gems: START.gems + 5, gold: START.gold - 100 };

async function goAbroad(world: TwoWorlds): Promise<string | null> {
  const refusal = await world.east.visits.trips.leave('Ada', 'west');
  await world.settle();
  return refusal;
}

describe('a whole trip', () => {
  beforeEach(async () => { two = await new TwoWorlds().start(); });

  it('goes there and back with one character all the way', async () => {
    const ws = await two.east.connect('Ada');
    expect(await goAbroad(two)).toBeNull();
    expect(two.copies()).toEqual(['west']);
    expect(two.adas()).toEqual(START);
    expect(vi.mocked(ws.send).mock.calls.map(([text]) => JSON.parse(text as string) as { type: string; url?: string }).find(msg => msg.type === 'world_travel')?.url).toMatch(/^https:\/\/west\.test\/visit#/);
    expect(ws.close).toHaveBeenCalledWith(4011, expect.any(String));
    await expect(two.east.connect('Ada')).rejects.toThrow(PlayerBarredError);
    expect(two.east.visits.trips.status('Ada')).toMatchObject({ worldName: 'Westmarch', state: 'away', canAbandon: false });

    playAbroad(two);
    expect(await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' })).toBeNull();
    await two.settle();
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
    expect(two.east.visits.trips.status('Ada')).toBeNull();
    await two.runOn(3);
    expect(await two.copiesAfterRestart()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('keeps both ends through a restart in the middle', async () => {
    await goAbroad(two);
    playAbroad(two);
    expect(await two.copiesAfterRestart()).toEqual(['west']);
    expect(two.adas()).toEqual(PLAYED);
    expect(await two.east.visits.trips.recall('Ada')).toBeNull();
    await two.settle();
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('brings mail along and hands it over once', async () => {
    await goAbroad(two);
    two.west.pm.mailboxes.mergeEntries('Ada.east', [{ id: 'm1', fromUsername: 'Cy', itemId: 'gem', quantity: 4, sentAt: two.clock.now }] as never);
    await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' });
    await two.settle();
    expect(two.adas()).toEqual({ gems: START.gems + 4, gold: START.gold });
    expect(two.west.mail('Ada.east')).toEqual([]);
  });

  it('makes a player wait a minute before the next trip', async () => {
    await goAbroad(two);
    await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' });
    await two.settle();
    expect(await goAbroad(two)).toMatch(/just travelled/);
    two.pass(MINUTE);
    expect(await goAbroad(two)).toBeNull();
    expect(two.copies()).toEqual(['west']);
  });
});

/** Every way through a trip, with a stop at each place where either process could lose power. */
async function trip(world: TwoWorlds): Promise<void> {
  await world.east.visits.trips.leave('Ada', 'west');
  await world.settle();
  playAbroad(world);
  if (!world.west.isDown) await world.west.visits.guests.sendHome('Ada.east', { reason: 'player' }).catch(() => {});
  await world.settle();
}

/** After everything has settled: one Ada at home, whole, with either all or nothing of what she did abroad. */
async function expectWhole(world: TwoWorlds, at: string): Promise<void> {
  if (world.copies().includes('west')) {
    await world.east.visits.trips.recall('Ada');
    await world.runOn(3);
  }
  expect(world.copies(), at).toEqual(['east']);
  expect([START, PLAYED], at).toContainEqual(world.adas());
  expect(world.east.visits.records.away.filter(visit => visit.state !== 'home' || visit.closing), at).toEqual([]);
  expect(world.west.visits.records.guests.filter(visit => visit.state !== 'ended'), at).toEqual([]);
  const before = world.adas();
  expect(await world.copiesAfterRestart(), at).toEqual(['east']);
  expect(world.adas(), at).toEqual(before);
}

/** Whoever is in the game is there by the records, and a second copy is one home has written off. */
function expectOneThatCounts(world: TwoWorlds, at: string): void {
  const { east, west } = world;
  const isIn = { east: !east.isDown && world.copies().includes('east'), west: !west.isDown && world.copies().includes('west') };
  if (isIn.east) expect(east.visits.isBarred('Ada'), at).toBe(false);
  if (isIn.west) expect(west.visits.isBarred('Ada.east'), at).toBe(false);
  if (isIn.east && isIn.west) expect(east.visits.records.away[0], at).toMatchObject({ state: 'home', closing: true });
}

describe('a server that stops', () => {
  it('leaves one whole character, wherever it stops', async () => {
    const calm = await new TwoWorlds().start();
    await trip(calm);
    expect(calm.adas()).toEqual(PLAYED);
    const places = calm.stop.log.length;
    expect(places).toBeGreaterThan(40);

    const ends = new Map<number, number>();
    for (let at = 1; at <= places; at++) {
      const world = await new TwoWorlds().start();
      world.stop.at = at;
      await trip(world).catch(() => {});
      await world.runOn(20);
      await expectWhole(world, `stop ${at}: ${world.stop.log[at - 1]}`);
      ends.set(world.adas().gems, (ends.get(world.adas().gems) ?? 0) + 1);
    }
    expect([...ends.keys()].sort()).toEqual([START.gems, PLAYED.gems]);
  }, 240_000);

  it('leaves one whole character when it stops again while it recovers', async () => {
    const calm = await new TwoWorlds().start();
    await trip(calm);
    for (let first = 1; first <= calm.stop.log.length; first += 3) {
      for (let second = first + 1; second <= first + 25; second += 2) {
        const world = await new TwoWorlds().start();
        world.stop.at = first;
        await trip(world).catch(() => {});
        world.stop.at = second;
        await world.runOn(20);
        await expectWhole(world, `stops ${first} and ${second}: ${world.stop.log[first - 1]}, ${world.stop.log[second - 1]}`);
      }
    }
  }, 240_000);

  it('never runs two copies that both count while it recovers', async () => {
    const calm = await new TwoWorlds().start();
    await trip(calm);
    for (let at = 1; at <= calm.stop.log.length; at++) {
      const world = await new TwoWorlds().start();
      world.stop.at = at;
      await trip(world).catch(() => {});
      for (let i = 0; i < 8; i++) {
        expectOneThatCounts(world, `stop ${at}: ${world.stop.log[at - 1]}`);
        await world.runOn(1);
      }
    }
  }, 240_000);

  it('loses no call for good, whether it is lost on the way there or back', async () => {
    for (const side of ['east', 'west'] as const) for (const lost of ['there', 'back'] as const) for (const call of ['GET /status', 'PUT /visits/id', 'POST /visits/id/return', 'DELETE /visits/id']) {
      const world = await new TwoWorlds().start();
      let left = 2;
      world[side].losesCall = asked => (asked === call && left-- > 0 ? lost : undefined);
      await trip(world);
      expectOneThatCounts(world, `${side} ${call} lost on the way ${lost}`);
      await world.runOn(20);
      await expectWhole(world, `${side} ${call} lost on the way ${lost}`);
    }
  }, 60_000);
});

describe('a world that falls silent', () => {
  beforeEach(async () => { two = await new TwoWorlds().start(); });

  it('may be given up on after ten minutes, with the latest copy home has', async () => {
    await goAbroad(two);
    playAbroad(two);
    await two.runOn(12);
    two.west.isDown = true;
    const { runOn } = two;
    const tickHome = async (minutes: number) => { for (let i = 0; i < minutes; i++) { two.pass(MINUTE); await two.east.visits.tick(); await two.settle(); } };
    await tickHome(2);
    expect(await two.east.visits.trips.abandon('Ada')).toMatch(/may still answer/);
    await tickHome(10);
    expect(two.east.visits.trips.status('Ada')).toMatchObject({ canAbandon: true });
    expect(await two.east.visits.trips.abandon('Ada')).toBeNull();
    expect(two.east.pm.getSessionByUsername('Ada')).toBeDefined();
    expect(two.east.gold('Ada')).toBe(PLAYED.gold);
    expect(await goAbroad(two)).toMatch(/Still closing/);

    await runOn.call(two, 3);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('keeps a guest playing when home is silent', async () => {
    await goAbroad(two);
    two.east.isDown = true;
    expect(await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' })).toBe('Eastwatch isn\'t answering. You can keep playing here.');
    expect(two.west.pm.getSessionByUsername('Ada.east')).toBeDefined();
  });

  it('sends the character again to a home restored from before the landing', async () => {
    await goAbroad(two);
    playAbroad(two);
    const backup = { players: structuredClone(two.east.disk.players), visits: structuredClone(two.east.visitFiles), travellers: new Map(two.east.travellers) };
    await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' });
    await two.settle();
    two.east.disk.players = backup.players;
    two.east.visitFiles = backup.visits;
    await two.east.reboot();
    expect(two.copies()).toEqual([]);
    await two.runOn(25);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('brings the player home from a world that lost its records', async () => {
    await goAbroad(two);
    playAbroad(two);
    await two.runOn(12);
    two.west.visitFiles = { away: [], guests: [], refused: [], differsSince: {} };
    await two.west.reboot();
    expect(two.copies()).toEqual([]);
    await two.runOn(20);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });
});

describe('who may leave', () => {
  beforeEach(async () => { two = await new TwoWorlds().start(); });

  it('names every reason why not, and moves nobody', async () => {
    const { east, west } = two;
    west.hashes.items = 'other';
    expect(await goAbroad(two)).toMatch(/don't match yet/);
    expect((await east.visits.trips.worldsFor('Ada'))[0]).toMatchObject({ id: 'west', name: 'Westmarch', closed: expect.stringMatching(/don't match yet/) });
    west.hashes.items = 'same';
    delete east.rooms['tile-start'].worldGate;
    expect(await goAbroad(two)).toMatch(/from a world gate/);
    east.rooms['tile-start'].worldGate = true;
    expect(await east.visits.trips.leave('Ada', 'nowhere')).toMatch(/isn't linked/);
    west.isDown = true;
    expect(await goAbroad(two)).toBe('Not answering');
    west.isDown = false;
    west.guestLimit = 0;
    await west.reboot();
    expect(await goAbroad(two)).toBe('Full');
    east.suspended.add('Ada');
    west.guestLimit = 5;
    await west.reboot();
    expect(await goAbroad(two)).toMatch(/didn't work/);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(START);
    expect(west.visits.records.guests).toEqual([]);
  });

  it('turns away a guest staff refused, until they are allowed again', async () => {
    await goAbroad(two);
    playAbroad(two);
    expect(await two.west.visits.sendGuestHome('Ada.east', { refuse: true })).toEqual({});
    await two.settle();
    expect(two.adas()).toEqual(PLAYED);
    two.pass(2 * MINUTE);
    expect(await goAbroad(two)).toMatch(/didn't let you in/);
    expect(two.copies()).toEqual(['east']);
    await two.west.visits.allowGuest('Ada.east');
    two.pass(2 * MINUTE);
    await two.runOn(1);
    two.pass(MINUTE);
    expect(await goAbroad(two)).toBeNull();
  });
});

describe('visits that end by themselves', () => {
  beforeEach(async () => {
    two = await new TwoWorlds().start();
    await goAbroad(two);
    playAbroad(two);
  });

  it('sends a guest home who has not played for 7 days', async () => {
    two.pass(6 * DAY);
    await two.runOn(2);
    expect(two.copies()).toEqual(['west']);
    two.pass(DAY);
    await two.runOn(3);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
    expect(two.east.pm.notifications.getInbox('Ada').map(entry => entry.eventKey)).toContain('visit_ended');
  });

  it('sends guests home a day after the worlds stopped matching', async () => {
    two.west.hashes.items = 'other';
    await two.runOn(3);
    expect(two.west.visits.visitingState('Ada.east')).toEqual({ homeName: 'Eastwatch', endsSoon: true });
    two.pass(DAY);
    await two.runOn(3);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('fetches a suspended player and keeps them out of the game', async () => {
    two.east.suspended.add('Ada');
    await two.east.visits.trips.callBack('Ada');
    await two.settle();
    await two.runOn(3);
    expect(two.copies()).toEqual([]);
    expect(two.east.disk.players.get('Ada')?.character).toMatchObject({ gold: PLAYED.gold, inventory: { gem: PLAYED.gems - 2 } });
    two.east.suspended.delete('Ada');
    await two.east.connect('Ada');
    expect(two.adas()).toEqual(PLAYED);
  });

  it('ends every visit before a master reset, at both ends', async () => {
    const reset = vi.fn(() => 1);
    await two.west.visits.resetWith(reset);
    expect(reset).toHaveBeenCalledOnce();
    expect(two.west.pm.getSessionByUsername('Ada.east')).toBeUndefined();
    expect(two.west.disk.players.has('Ada.east')).toBe(false);
    await two.runOn(3);
    expect(two.adas()).toEqual(PLAYED);

    two.pass(2 * MINUTE);
    expect(await goAbroad(two)).toBeNull();
    await two.east.visits.resetWith(() => two.east.pm.masterReset());
    await two.runOn(3);
    expect(two.copies()).toEqual(['east']);
    expect(two.east.visits.records.hasOpen).toBe(false);
    expect(two.west.visits.records.hasOpen).toBe(false);
  });

  it('resets nothing when one visit can\'t be ended for certain', async () => {
    const reset = vi.fn(() => 1);
    two.east.disk.failAt = name => name === 'visits';
    await expect(two.east.visits.resetWith(reset)).rejects.toThrow();
    expect(reset).not.toHaveBeenCalled();
    two.east.disk.failAt = () => false;
    expect(two.copies()).toEqual(['west']);
    await two.east.visits.trips.recall('Ada');
    await two.settle();
    expect(two.adas()).toEqual(PLAYED);
  });

  it('fetches a suspended player although the call back was never written', async () => {
    two.east.suspended.add('Ada');
    two.east.disk.failAt = name => name === 'visits';
    await expect(two.east.visits.trips.callBack('Ada')).rejects.toThrow();
    two.east.disk.failAt = () => false;
    await two.east.reboot();
    await two.runOn(3);
    expect(two.copies()).toEqual([]);
    expect(two.east.visits.records.hasOpen).toBe(false);
    expect(two.east.disk.players.get('Ada')?.character).toMatchObject({ gold: PLAYED.gold });
  });

  it('keeps sending a refused guest home until home answers, dungeon or not', async () => {
    two.west.losesCall = () => 'there';
    expect(await two.west.visits.sendGuestHome('ada.EAST', { refuse: true })).toEqual({ note: expect.stringMatching(/^Eastwatch isn't answering, so Ada\.east is still here\. They are refused/) });
    expect(two.west.visits.records.refused).toEqual(['Ada.east']);
    await two.runOn(2);
    expect(two.copies()).toEqual(['west']);
    two.west.losesCall = () => undefined;
    vi.spyOn(two.west.pm, 'isInDungeon').mockReturnValue(true);
    await two.runOn(2);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('leaves a guest here when staff allow them again before home answers', async () => {
    two.west.losesCall = () => 'there';
    await two.west.visits.sendGuestHome('Ada.east', { refuse: true });
    await two.west.visits.allowGuest('ada.east');
    two.west.losesCall = () => undefined;
    await two.runOn(3);
    expect(two.copies()).toEqual(['west']);
  });

  it('opens no visit again that a reset ends while staff call the player back', async () => {
    const reset = two.east.visits.resetWith(() => two.east.pm.masterReset());
    const early = two.east.visits.trips.callBack('Ada');
    expect(await early).toMatch(/restarting/);
    await reset;
    expect(two.east.visits.isBarred('Ada')).toBe(false);
    await two.runOn(3);
    expect(two.east.visits.records.hasOpen).toBe(false);
    expect(await two.copiesAfterRestart()).toEqual(['east']);
    expect(two.adas().gold).toBe(0);
  });

  it('never opens a finished visit again, at either end', async () => {
    const [away] = two.east.visits.records.away;
    const [guest] = two.west.visits.records.guests;
    await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' });
    await two.settle();
    await expect(two.east.visits.records.putAway({ ...away, callBack: true })).rejects.toThrow(/is over/);
    await expect(two.west.visits.records.putGuest({ ...guest })).rejects.toThrow(/is over/);
    expect([two.east.visits.records.hasOpen, two.west.visits.records.hasOpen]).toEqual([false, false]);
  });

  it('costs an away player only the last minutes when a reset fails', async () => {
    await two.runOn(12);
    two.pass(MINUTE);
    expect(await two.west.visits.trips.leave('Cy', 'east')).toBeNull();
    await two.settle();
    const reset = vi.fn(() => 1);
    two.east.disk.failAt = name => name === 'traveller return';
    await expect(two.east.visits.resetWith(reset)).rejects.toThrow(/could not be sent home/);
    expect(two.copies()).toEqual(['west']);

    two.east.disk.failAt = () => false;
    vi.spyOn(two.east.visits.guests, 'deleteSaves').mockRejectedValue(new Error('disk'));
    await expect(two.east.visits.resetWith(reset)).rejects.toThrow('disk');
    expect(reset).not.toHaveBeenCalled();
    await two.runOn(3);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
  });

  it('leaves nothing from abroad after a master reset at home', async () => {
    await two.runOn(12);
    expect(two.east.visits.records.away[0].checkpointAt).toBeDefined();
    await two.east.visits.resetWith(() => two.east.pm.masterReset());
    await two.runOn(3);
    expect(await two.copiesAfterRestart()).toEqual(['east']);
    expect(two.adas()).toEqual({ gems: 0, gold: 0 });
  });

  it('goes on without a character that is lost at the host', async () => {
    await two.runOn(12);
    two.west.losesCall = call => (call.startsWith('POST') ? 'there' : undefined);
    await two.west.visits.resetWith(() => two.west.pm.masterReset());
    two.west.travellers.clear();
    two.west.losesCall = () => undefined;
    await two.runOn(20);
    expect(two.copies()).toEqual(['east']);
    expect(two.adas()).toEqual(PLAYED);
    expect(two.west.visits.records.hasOpen).toBe(false);
  });

  it('stays shut when it stops during a reset, which finishes first', async () => {
    const reset = vi.fn(() => 1);
    const running = two.west.visits.resetWith(reset);
    await two.west.visits.stop();
    expect(reset).toHaveBeenCalledOnce();
    await running;
    expect(await two.west.visits.trips.leave('Cy', 'east')).toMatch(/restarting/);
  });

  it('starts nothing new while it shuts down', async () => {
    await two.west.visits.stop();
    expect(await two.west.visits.guests.sendHome('Ada.east', { reason: 'player' })).toMatch(/restarting/);
    expect(await two.east.visits.trips.recall('Ada')).toMatch(/isn't answering/);
    await two.east.visits.stop();
    expect(await two.east.visits.trips.leave('Bo', 'west')).toMatch(/restarting/);
  });
});

describe('calls that overlap', () => {
  beforeEach(async () => { two = await new TwoWorlds().start(); });

  it('let no guest in whose visit home has written off, whichever call comes first', async () => {
    const { east, west } = two;
    const save = (await east.pm.readSaveData('Ada'))!.data;
    const gate = east.pm.placeInWorld('Ada')!;
    for (const order of ['DELETE first', 'PUT first', 'PUT first, behind other calls']) {
      const id = randomUUID();
      const traveller = packDeparture(save, { visitId: id, places: new RoomPlaces(Object.values(east.rooms)), homeWorldId: 'east', hostWorldId: 'west' });
      const put = () => west.visits.answer(east.link, 'PUT', `/visits/${id}`, departureBody({ name: 'Ada', room: gate, hashes: east.hashes as never, traveller }));
      const drop = (which = id) => west.visits.answer(east.link, 'DELETE', `/visits/${which}`, undefined);
      const calls = order === 'DELETE first' ? [drop(), put()] : order === 'PUT first' ? [put(), drop()] : [...Array.from({ length: 5 }, () => drop(randomUUID())), put(), drop()];
      const answers = await Promise.all(calls);
      await two.settle();
      expect(answers, order).toContainEqual({ state: 'ended' });
      expect(west.pm.getSessionByUsername('Ada.east'), order).toBeUndefined();
      expect(west.visits.records.guestById(id), order).toMatchObject({ state: 'ended' });
    }
  });

  it('keep a player in the game whom a broken step could not take out', async () => {
    const { east } = two;
    const ws = await east.connect('Ada');
    for (const [system, step] of [[east.pm.dungeonFinder, 'leave'], [east.pm.homes, 'leave'], [east.pm.hallFloors, 'leave']] as const) {
      const broken = vi.spyOn(system as Record<string, () => unknown>, step).mockImplementationOnce(() => { throw new Error('broken'); });
      expect(await goAbroad(two), step).toMatch(/didn't work/);
      expect(broken, step).toHaveBeenCalled();
      broken.mockRestore();
      expect(east.visits.isBarred('Ada'), step).toBe(false);
      expect(two.copies(), step).toEqual(['east']);
      expect(two.adas(), step).toEqual(START);
    }
    expect(ws.close).not.toHaveBeenCalled();
    expect(await goAbroad(two)).toBeNull();
    expect(two.adas()).toEqual(START);
  });
});
