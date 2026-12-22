import { beforeEach, describe, expect, it } from 'vitest';
import type { ClassName, DungeonDefinition, DungeonEntryRequirements } from '@idle-party-rpg/shared';
import { DECLINE_WAIT_MS, DungeonFinder, GATHER_MS, NOT_ASKED_READY, NOT_IN_FINDER, OFFER_MS, OFFER_OVER, QUEUE_OFFLINE_MS, READY_MS, RECHECK_MS } from '../src/game/social/DungeonFinder.js';
import type { FinderGathering, FinderWorld } from '../src/game/social/DungeonFinder.js';
import { FULL_GROUP_WAIT_MS, groupAround, wantedSize } from '../src/game/social/finderMatch.js';
import type { FinderCandidate, FinderMatch } from '../src/game/social/finderMatch.js';

const dungeon = (entryRequirements?: DungeonEntryRequirements, id = 'crypt'): DungeonDefinition =>
  ({ id, name: `The ${id}`, floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [] }], ...(entryRequirements ? { entryRequirements } : {}) });

const CLASSES: Record<string, ClassName> = { K: 'Knight', A: 'Archer', P: 'Priest', M: 'Mage', B: 'Bard' };

/** "K1 A2" is one party of a Knight called K1 and an Archer called A2. */
function candidate(names: string, since: number, over: Partial<FinderCandidate> = {}): FinderCandidate {
  return { id: names, since, players: names.split(' ').map(username => ({ username, className: CLASSES[username[0]], level: 5 })), rooms: ['gate'], ...over };
}

const LONG_AGO = -FULL_GROUP_WAIT_MS - 1_000;
const nobodyBlocked = (): boolean => false;
function findGroup(rules: DungeonDefinition, line: FinderCandidate[], isBlocked: (a: string, b: string) => boolean, now: number, budget = { steps: Infinity }): FinderMatch | null {
  for (const [i, anchor] of line.entries()) {
    const found = groupAround(rules, anchor, line.slice(i + 1), isBlocked, now, budget);
    if (found) return found;
  }
  return null;
}
const idsOf = (rules: DungeonEntryRequirements | undefined, candidates: FinderCandidate[], isBlocked: (a: string, b: string) => boolean = nobodyBlocked): string[] | undefined =>
  findGroup(dungeon(rules), candidates, isBlocked, 0)?.candidates.map(c => c.id);

describe('who the finder puts together', () => {
  it('offers a full group at once, and a smaller one only after a minute', () => {
    const four = ['K1', 'A1', 'P1', 'M1'].map((name, i) => candidate(name, i - 10));
    expect(idsOf(undefined, four)).toBeUndefined();
    expect(idsOf(undefined, [...four, candidate('B1', 0)])).toHaveLength(5);
    expect(idsOf(undefined, [candidate('K1', LONG_AGO), ...four.slice(1)])).toHaveLength(4);
  });

  it('counts a full group by the dungeon\'s own limit', () => {
    expect(idsOf({ maxPartySize: 2 }, [candidate('K1', -5), candidate('K2', 0)])).toEqual(['K1', 'K2']);
  });

  it('takes a class the group lacks before a longer wait, and the longer wait among the rest', () => {
    const waiting = [candidate('K1', -50), candidate('K2', -40), candidate('P1', -30), candidate('P2', -20), candidate('M1', -10)];
    expect(idsOf({ maxPartySize: 3 }, waiting)).toEqual(['K1', 'P1', 'M1']);
    expect(idsOf({ maxPartySize: 2 }, waiting)).toEqual(['K1', 'P1']);
    expect(idsOf({ maxPartySize: 2 }, waiting.slice(0, 2))).toEqual(['K1', 'K2']);
  });

  it('keeps friends together and fits parties into the seats', () => {
    expect(idsOf(undefined, [candidate('K1', -4), candidate('A1 A2', -3), candidate('P1 P2 P3', -2), candidate('M1 M2', -1)])).toEqual(['K1', 'A1 A2', 'M1 M2']);
  });

  it('waits for the size each one asked for', () => {
    const picky = candidate('K1', LONG_AGO, { minSize: 4 });
    const others = ['A1', 'P1'].map(name => candidate(name, LONG_AGO + 1, { minSize: 2 }));
    expect(idsOf(undefined, [picky, ...others])).toEqual(['A1', 'P1']);
    expect(idsOf(undefined, [picky, ...others, candidate('M1', LONG_AGO + 2)])).toHaveLength(4);
    expect(idsOf({ minPartySize: 3 }, others)).toBeUndefined();
  });

  it.each<[string, DungeonEntryRequirements, string[], string[] | undefined]>([
    ['at most two classes', { maxPartySize: 3, maxDistinctClasses: 2 }, ['K1', 'P1', 'M1', 'K2'], ['K1', 'P1', 'K2']],
    ['one class only, from the next in line', { maxPartySize: 2, maxDistinctClasses: 1 }, ['K1', 'P1', 'P2'], ['P1', 'P2']],
    ['one of each, never met', { minDistinctClasses: 5 }, ['K1', 'A1', 'P1', 'M1', 'M2'], undefined],
    ['one of each, met', { minDistinctClasses: 5 }, ['K1', 'K2', 'A1', 'P1', 'M1', 'B1'], ['K1', 'A1', 'P1', 'M1', 'B1']],
  ])('follows the dungeon\'s class rules: %s', (_, rules, names, expected) => {
    expect(idsOf(rules, names.map((name, i) => candidate(name, i - 10)))).toEqual(expected);
  });

  it('never puts a blocked pair together', () => {
    const waiting = ['K1', 'P1', 'M1'].map((name, i) => candidate(name, i - 10));
    expect(idsOf({ maxPartySize: 2 }, waiting, (a, b) => [a, b].sort().join() === 'K1,P1')).toEqual(['K1', 'M1']);
  });

  it('needs an entrance everyone can reach', () => {
    const rooms = (...names: string[]) => ({ rooms: names });
    const found = findGroup(dungeon({ maxPartySize: 3 }), [candidate('K1', 1, rooms('gate', 'well')), candidate('P1', 2, rooms('gate')), candidate('M1', 3, rooms('well')), candidate('A1', 4, rooms('well', 'gate'))], nobodyBlocked, 5);
    expect(found?.candidates.map(c => c.id)).toEqual(['K1', 'P1', 'A1']);
    expect(found?.roomId).toBe('gate');
  });

  it.each([[undefined, undefined, 3], [undefined, { minPartySize: 4 }, 4], [2, undefined, 2], [2, { minPartySize: 4 }, 4], [5, { maxPartySize: 3 }, 3], [undefined, { minPartySize: 1 }, 2]] as const)(
    'reads a wanted size of %s under %o as %s', (minSize, rules, size) => expect(wantedSize(dungeon(rules), minSize)).toBe(size));

  it('doesn\'t search for classes nobody waiting has', () => {
    const line = Array.from({ length: 300 }, (_, i) => candidate(`${'KAPM'[i % 4]}${i}`, LONG_AGO + i));
    const budget = { steps: 0 };
    expect(findGroup(dungeon({ minDistinctClasses: 5 }), line, nobodyBlocked, 0, budget)).toBeNull();
    expect(-budget.steps).toBeLessThan(300 * 20);
  });
});

/** Parties as plain lists; everyone starts online, on screen and at the entrance unless told otherwise. */
class FakeWorld implements FinderWorld {
  now = 1_000_000;
  dungeons: Record<string, DungeonDefinition> = { crypt: dungeon({ maxPartySize: 3 }), den: dungeon({ maxPartySize: 2 }, 'den') };
  parties = new Map<string, string[]>();
  offline = new Set<string>();
  hidden = new Set<string>();
  blocks = new Set<string>();
  inDungeon = new Map<string, string>();
  invites = new Map<string, string>();
  away = new Set<string>();
  lost = new Map<string, string>();
  unfound = new Set<string>();
  rooms = new Map<string, string[]>();
  sent: string[] = [];
  told: string[] = [];
  notices: string[] = [];
  gathered: FinderGathering[] = [];
  refuseEntry: string | null = null;
  finder = new DungeonFinder(this, () => this.now);

  add(...members: string[]): void { this.parties.set(`party-${members[0]}`, members); }
  join(name: string, partyId: string): void {
    this.quit(name);
    this.parties.get(partyId)!.push(name);
    this.invites.delete(name);
  }
  quit(name: string): void {
    for (const [id, members] of [...this.parties]) {
      if (!members.includes(name)) continue;
      this.parties.set(id, members.filter(m => m !== name));
      if (this.parties.get(id)!.length === 0) this.parties.delete(id);
    }
  }
  pass(ms: number): void { this.now += ms; this.finder.tick(); }
  /** Joins the line; the next tick matches it. */
  look(name: string, dungeonIds: string[], minSize?: number): string | null {
    const refused = this.finder.join(name, dungeonIds, minSize);
    this.finder.tick();
    return refused;
  }
  step(name: string): string | undefined { return this.finder.stateOf(name)?.step; }
  groupIdOf(name: string): string {
    const state = this.finder.stateOf(name);
    if (!state || state.step === 'queued') throw new Error(`${name} has no group`);
    return state.groupId;
  }
  answer(accept: boolean, ...names: string[]): void { for (const name of names) expect(this.finder.answer(name, this.groupIdOf(name), accept)).toBeNull(); }
  ready(...names: string[]): void { for (const name of names) expect(this.finder.setReady(name, this.groupIdOf(name), true)).toBeNull(); }

  dungeon(id: string) { return this.dungeons[id]; }
  partyOf(name: string) {
    const found = [...this.parties].find(([, members]) => members.includes(name));
    return found ? { id: found[0], members: found[1] } : null;
  }
  membersOf(id: string) { return this.parties.get(id) ?? []; }
  player(username: string) { return { username, className: CLASSES[username[0]], level: 5 }; }
  isOnline(name: string) { return !this.offline.has(name); }
  isPresent(name: string) { return this.isOnline(name) && !this.hidden.has(name); }
  isBlocked(a: string, b: string) { return this.blocks.has([a, b].sort().join()); }
  canLead(name: string) { return this.partyOf(name)?.members[0] === name; }
  isInDungeon(id: string) { return this.inDungeon.has(id); }
  isAtEntrance(id: string) { return !this.away.has(id); }
  isAtRoom(name: string) { return !this.away.has(this.partyOf(name)?.id ?? ''); }
  hasFoundEntrance(name: string) { return !this.unfound.has(name); }
  entrancesFor(name: string): string[] | string {
    return this.lost.get(name) ?? this.rooms.get(name) ?? ['gate'];
  }
  hasInvite(name: string, id: string) { return this.invites.get(name) === id; }
  gather(gathering: FinderGathering) {
    this.gathered.push(gathering);
    for (const guest of gathering.guests) this.invites.set(guest, gathering.hostPartyId);
  }
  withdrawInvite(name: string) { this.invites.delete(name); }
  leaveParty(name: string) { this.quit(name); this.add(name); }
  entryProblem() { return this.refuseEntry; }
  enter(id: string, dungeonId: string) {
    if (this.refuseEntry) return this.refuseEntry;
    this.inDungeon.set(id, dungeonId);
    return null;
  }
  tell(name: string, line: string) { this.told.push(`${name}: ${line}`); }
  notify(name: string, key: string) { this.notices.push(`${name} ${key}`); }
  clearNotices(name: string) { this.notices = this.notices.filter(n => !n.startsWith(`${name} `)); }
  changed(name: string) { this.sent.push(`${name}: ${this.finder.stateOf(name)?.step} ${this.finder.noteFor(name)}`); }
}

describe('the dungeon finder', () => {
  let w: FakeWorld;
  const party = 'party-K1';

  beforeEach(() => {
    w = new FakeWorld();
    for (const name of ['K1', 'P1', 'M1', 'B1']) w.add(name);
  });

  function offerThree(): void {
    for (const name of ['K1', 'P1', 'M1']) expect(w.look(name, ['crypt'])).toBeNull();
  }
  function gatherThree(): void {
    offerThree();
    w.answer(true, 'K1', 'P1', 'M1');
  }
  /** All three in one party at the entrance, being asked. */
  function askThree(): void {
    gatherThree();
    for (const name of ['P1', 'M1']) w.join(name, party);
    w.pass(1_000);
    expect(w.step('K1')).toBe('ready');
  }

  it('offers a group without names, then names everyone once all have said yes', () => {
    offerThree();
    const offered = w.finder.stateOf('K1');
    expect(offered).toMatchObject({ step: 'offer', dungeonId: 'crypt', accepted: 0, seats: [{ className: 'Knight', level: 5 }, { className: 'Priest' }, { className: 'Mage' }] });
    expect(JSON.stringify(offered)).not.toMatch(/P1|M1/);
    expect(w.notices).toContain('P1 dungeon_group_found');

    w.answer(true, 'K1', 'P1');
    expect(w.finder.stateOf('K1')).toMatchObject({ accepted: 2, answered: true });
    expect(w.finder.stateOf('M1')).not.toHaveProperty('answered');
    expect(w.gathered).toEqual([]);

    w.answer(true, 'M1');
    expect(w.gathered).toEqual([expect.objectContaining({ hostPartyId: party, guests: ['P1', 'M1'], roomId: 'gate' })]);
    expect(w.finder.stateOf('P1')).toMatchObject({ step: 'gathering', members: [{ username: 'K1' }, { username: 'P1' }, { username: 'M1' }] });
    expect(w.notices).toEqual([]);
  });

  it('refuses parties that can\'t go, with a reason', () => {
    w.add('A1', 'A2');
    expect(w.look('A2', ['crypt'])).toBe('Only owners and leaders can look for a dungeon group.');
    expect(w.look('A1', ['den'])).toBe('Your party is already full for The den.');
    expect(w.look('A1', ['nowhere'])).toBe('That dungeon isn\'t there any more.');
    w.dungeons.solo = dungeon({ maxPartySize: 1 }, 'solo');
    expect(w.look('K1', ['solo'])).toBe('The solo is for one player at a time.');
    w.dungeons.same = dungeon({ minDistinctClasses: 5 }, 'same');
    expect(w.look('A1', ['same'])).toContain('classes don\'t fit');
    w.lost.set('A2', 'A2 hasn\'t found the entrance to that dungeon yet.');
    expect(w.look('A1', ['crypt'])).toBe('A2 hasn\'t found the entrance to that dungeon yet.');
    w.offline.add('A2');
    expect(w.look('A1', ['crypt'])).toContain('A2 is offline');
    w.inDungeon.set(party, 'x');
    expect(w.look('K1', ['crypt'])).toContain('inside a dungeon');
    expect(w.look('P1', [])).toBe('Pick a dungeon first.');
    expect(w.finder.leave('P1')).toBe(NOT_IN_FINDER);
  });

  it('keeps the others\' place in line after a no, and makes who said no wait', () => {
    offerThree();
    const since = 1_000_000;
    w.now += 5_000;
    w.answer(false, 'P1');
    expect(w.finder.stateOf('P1')).toBeUndefined();
    expect(w.finder.stateOf('K1')).toMatchObject({ step: 'queued', since });
    expect(w.look('P1', ['crypt'])).toBe('You turned down or left a group just now. Try again in 2 minutes.');
    expect(w.told).not.toContainEqual(expect.stringMatching(/^(K1|M1):.*P1/));

    expect(w.look('B1', ['crypt'])).toBeNull();
    expect(w.step('K1')).toBe('offer');
    w.pass(DECLINE_WAIT_MS);
    expect(w.look('P1', ['crypt'])).toBeNull();
  });

  it('makes a third no within the hour wait ten minutes', () => {
    for (const name of ['K1', 'M1']) w.look(name, ['crypt']);
    for (let i = 0; i < 3; i++) {
      expect(w.look('P1', ['crypt'])).toBeNull();
      w.answer(false, 'P1');
      if (i < 2) w.pass(DECLINE_WAIT_MS);
    }
    expect(w.look('P1', ['crypt'])).toContain('10 minutes');
    w.pass(10 * 60_000);
    expect(w.look('P1', ['crypt'])).toBeNull();
  });

  it('sends the time left without counting it as a change', () => {
    offerThree();
    const before = JSON.stringify(w.finder.stateOf('K1'));
    w.now += 5_000;
    expect(JSON.stringify(w.finder.stateOf('K1'))).toBe(before);
    expect(w.finder.viewFor('K1')).toMatchObject({ step: 'offer', leftMs: OFFER_MS - 5_000 });
    expect(w.finder.viewFor('B1')).toBeUndefined();
    w.answer(true, 'K1', 'P1', 'M1');
    w.now += 5_000;
    expect(w.finder.viewFor('K1'), 'whole minutes, so that most pushes stay the same').toMatchObject({ step: 'gathering', leftMs: GATHER_MS });
    w.look('B1', ['crypt']);
    w.now += 119_000;
    expect(w.finder.viewFor('B1')).toMatchObject({ step: 'queued', waitedMs: 60_000 });
  });

  it('drops whoever doesn\'t answer in time', () => {
    offerThree();
    w.answer(true, 'K1', 'M1');
    w.pass(OFFER_MS - 1);
    expect(w.step('K1')).toBe('offer');
    const groupId = w.groupIdOf('K1');
    w.pass(1);
    expect([w.step('K1'), w.step('P1'), w.step('M1')]).toEqual(['queued', undefined, 'queued']);
    expect(w.finder.answer('P1', groupId, true)).toBe(OFFER_OVER);
    expect(w.look('P1', ['crypt'])).toContain('turned down');
    expect(w.notices).toEqual([]);
  });

  it('counts walking out during an offer as a no', () => {
    offerThree();
    w.join('P1', 'party-B1');
    w.pass(1_000);
    w.quit('P1');
    w.add('P1');
    expect(w.step('K1')).toBe('queued');
    expect(w.look('P1', ['crypt'])).toContain('turned down');
  });

  it('takes a party out of the line when it changes, enters a dungeon or goes offline for a minute', () => {
    w.look('K1', ['crypt']);
    w.join('A9', party);
    w.pass(1);
    expect(w.step('K1')).toBeUndefined();

    w.look('P1', ['crypt']);
    w.inDungeon.set('party-P1', 'x');
    w.pass(1);
    expect(w.step('P1')).toBeUndefined();

    w.look('M1', ['crypt']);
    w.offline.add('M1');
    w.pass(1);
    w.pass(QUEUE_OFFLINE_MS - 1);
    expect(w.step('M1')).toBe('queued');
    w.pass(1);
    expect(w.step('M1')).toBeUndefined();
  });

  it('looks again at who can still get there before it offers', () => {
    w.look('K1', ['crypt']);
    w.look('P1', ['crypt']);
    w.lost.set('P1', 'P1 can\'t get there.');
    w.look('M1', ['crypt']);
    expect([w.step('K1'), w.step('P1'), w.step('M1')]).toEqual(['queued', undefined, 'queued']);
  });

  it('calls the group off without blame when it no longer fits at the last yes', () => {
    offerThree();
    w.answer(true, 'K1', 'P1');
    w.blocks.add('K1,P1');
    const groupId = w.groupIdOf('M1');
    w.finder.answer('M1', groupId, true);
    expect(w.gathered).toEqual([]);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual(['queued', 'queued', 'queued']);
  });

  it('makes the biggest party the host', () => {
    w.add('A1', 'A2');
    w.look('K1', ['crypt']);
    w.look('A1', ['crypt']);
    w.answer(true, 'K1', 'A1', 'A2');
    expect(w.gathered[0]).toMatchObject({ hostPartyId: 'party-A1', guests: ['K1'] });
  });

  it('asks once all have arrived, and starts when every one is ready', () => {
    gatherThree();
    w.join('P1', party);
    w.pass(1_000);
    expect(w.step('K1')).toBe('gathering');
    expect(w.finder.enterInstead(party, 'crypt')).toBe('Wait for your whole group. Not in your party yet: M1.');
    w.away.add(party);
    w.join('M1', party);
    w.pass(1_000);
    expect(w.step('K1')).toBe('gathering');
    w.away.clear();
    w.pass(1_000);
    expect(w.notices).toContain('M1 dungeon_group_ready');
    w.ready('K1', 'P1');
    expect(w.inDungeon.size).toBe(0);
    w.ready('M1');
    expect(w.inDungeon.get(party)).toBe('crypt');
    expect(w.finder.stateOf('K1')).toBeUndefined();

    w.inDungeon.clear();
    expect(w.finder.enterInstead(party, 'crypt')).toBeUndefined();
  });

  it.each(['offline', 'hidden'] as const)('doesn\'t start for a player who pressed Ready and is %s', kind => {
    askThree();
    w.ready('P1');
    w[kind].add('P1');
    w.ready('K1', 'M1');
    expect(w.inDungeon.size).toBe(0);
    expect(w.finder.stateOf('K1')).toMatchObject({ members: [{ ready: true }, { username: 'P1', ready: false }, { ready: true }] });
    w[kind].clear();
    w.pass(1_000);
    expect(w.inDungeon.size).toBe(1);
  });

  it('names who wasn\'t ready, and asks again only when an owner or leader does', () => {
    askThree();
    w.ready('K1', 'M1');
    w.pass(READY_MS);
    expect(w.finder.stateOf('K1')).toMatchObject({ step: 'gathering', members: [{ username: 'K1' }, { username: 'P1', missed: true }, { username: 'M1' }] });
    w.pass(1_000);
    const groupId = w.groupIdOf('P1');
    expect(w.finder.setReady('P1', groupId, true)).toBe(NOT_ASKED_READY);
    expect(w.finder.setReady('K1', groupId, true)).toBeNull();
    expect(w.step('P1')).toBe('ready');
    w.ready('P1', 'M1');
    expect(w.inDungeon.size).toBe(1);
  });

  it('takes a Ready back', () => {
    askThree();
    w.ready('K1', 'P1');
    w.finder.setReady('K1', w.groupIdOf('K1'), false);
    w.ready('M1');
    expect(w.inDungeon.size).toBe(0);
  });

  it('says so when the dungeon turns the ready group away, and lets it try again', () => {
    askThree();
    w.refuseEntry = 'No ticket.';
    w.ready('K1', 'P1', 'M1');
    expect(w.told).toContain('P1: No ticket.');
    expect(w.step('K1')).toBe('gathering');
    w.refuseEntry = null;
    expect(w.finder.enterInstead(party, 'crypt')).toBeNull();
    w.ready('K1', 'P1', 'M1');
    expect(w.inDungeon.size).toBe(1);
  });

  it('still needs everyone ready after the half hour is up', () => {
    gatherThree();
    w.join('P1', party);
    w.pass(GATHER_MS);
    expect(w.finder.stateOf('K1')).toBeUndefined();
    expect(w.invites.has('M1')).toBe(false);

    w.offline.add('P1');
    expect(w.finder.enterInstead(party, 'crypt')).toBeNull();
    w.ready('K1');
    expect(w.inDungeon.size).toBe(0);
    w.offline.clear();
    w.ready('P1');
    expect(w.inDungeon.get(party)).toBe('crypt');
  });

  it('still needs everyone ready after one of them leaves, until no stranger is left', () => {
    askThree();
    expect(w.finder.leave('M1')).toBeNull();
    expect(w.partyOf('M1')!.members).toEqual(['M1']);
    expect(w.finder.stateOf('K1')).toBeUndefined();
    expect(w.finder.enterInstead(party, 'crypt')).toBeNull();
    expect(w.step('P1')).toBe('ready');

    w.quit('P1');
    w.pass(1);
    expect(w.finder.enterInstead(party, 'crypt')).toBeUndefined();
  });

  it('still needs Ready among strangers whose host left, and not between two who came together', () => {
    askThree();
    w.quit('K1');
    w.pass(1);
    expect(w.finder.enterInstead(party, 'crypt')).toBeNull();

    const other = new FakeWorld();
    other.add('K1', 'K2');
    other.add('P1', 'P2');
    other.dungeons.crypt = dungeon({ maxPartySize: 4 });
    other.look('K1', ['crypt']);
    other.look('P1', ['crypt']);
    other.answer(true, 'K1', 'K2', 'P1', 'P2');
    for (const name of ['P1', 'P2']) other.join(name, party);
    other.pass(1);
    for (const name of ['K1', 'K2']) other.quit(name);
    other.pass(1);
    expect(other.finder.enterInstead(party, 'crypt')).toBeUndefined();
  });

  it('needs Ready from a friend added by hand too, and says nothing about other dungeons', () => {
    askThree();
    w.join('A1', party);
    w.ready('K1', 'P1', 'M1');
    expect(w.inDungeon.size).toBe(0);
    expect(w.finder.enterInstead(party, 'den')).toBeUndefined();
    w.ready('A1');
    expect(w.inDungeon.size).toBe(1);
  });

  it('remembers who was a stranger when the party looks for more', () => {
    gatherThree();
    w.join('P1', party);
    w.pass(GATHER_MS);
    expect(w.look('K1', ['crypt'])).toBeNull();
    w.pass(1);
    expect(w.look('B1', ['crypt'])).toBeNull();
    w.answer(true, 'K1', 'P1', 'B1');
    w.finder.leave('B1');
    expect(w.finder.enterInstead(party, 'crypt')).toBeNull();
  });

  it('ends for everyone when the host leaves, stopping those on their way', () => {
    gatherThree();
    expect(w.finder.leave('K1')).toBeNull();
    expect(w.invites.size).toBe(0);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual([undefined, undefined, undefined]);
    expect(w.told).toContain('P1: K1 left the dungeon group.');
  });

  it('holds seats for those on their way, and follows them to the entrance', () => {
    gatherThree();
    expect(w.finder.seatsHeld(party)).toBe(2);
    expect(w.finder.seatsHeld(party, 'P1')).toBe(1);
    expect(w.finder.meetingRoom('P1', party)).toBe('gate');
    expect(w.finder.meetingRoom('B1', party)).toBeUndefined();
  });

  it('leaves a player whose connection is gone out of a group, without blame, until they are back', () => {
    w.look('K1', ['crypt']);
    w.look('P1', ['crypt']);
    w.offline.add('P1');
    expect(w.look('M1', ['crypt'])).toBeNull();
    w.pass(5_000);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual(['queued', 'queued', 'queued']);
    w.offline.clear();
    w.pass(1_000);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual(['offer', 'offer', 'offer']);

    w.answer(true, 'K1', 'M1');
    w.offline.add('P1');
    w.pass(OFFER_MS);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual(['queued', undefined, 'queued']);
    w.offline.clear();
    expect(w.look('P1', ['crypt'])).toBeNull();
  });

  it('makes whoever leaves a group wait as after a no, and nobody else', () => {
    gatherThree();
    expect(w.finder.leave('P1')).toBeNull();
    expect(w.look('P1', ['crypt'])).toBe('You turned down or left a group just now. Try again in 2 minutes.');
    for (const name of ['K1', 'M1']) expect(w.look(name, ['crypt'])).toBeNull();
  });

  it.each<[string, () => void, string[]]>([
    ['a guest gives up the invite', () => w.invites.delete('P1'), ['P1']],
    ['a guest who came leaves the party', () => { w.join('P1', party); w.pass(1_000); w.quit('P1'); w.add('P1'); }, ['P1']],
    ['the host joins another party', () => { w.quit('K1'); w.add('B2', 'K1'); w.invites.clear(); }, ['K1']],
    ['the host leaves a party with a guest in it, which ends the other invite', () => { w.join('P1', party); w.pass(1_000); w.quit('K1'); w.add('B2', 'K1'); w.invites.clear(); }, ['K1']],
    ['the host kicks a guest', () => { w.join('P1', party); w.pass(1_000); w.quit('P1'); w.add('P1'); w.finder.noteRemoved('K1', 'P1', party); }, ['K1']],
    ['the host takes an invite back', () => { w.invites.delete('P1'); w.finder.noteRemoved('K1', 'P1', party); }, ['K1']],
    ['the host goes into another dungeon', () => { w.inDungeon.set(party, 'den'); w.finder.noteEntered('K1', party); w.inDungeon.clear(); }, ['K1']],
    ['one of them blocks another', () => { w.blocks.add('K1,P1'); w.invites.delete('P1'); }, []],
    ['the game can\'t bring them together', () => w.finder.callOff(party, 'Sorry.'), []],
  ])('blames only who ended the group: %s', (_, act, blamed) => {
    gatherThree();
    act();
    w.pass(1_000);
    expect(['K1', 'P1', 'M1'].map(name => w.step(name))).toEqual([undefined, undefined, undefined]);
    const waits = ['K1', 'P1', 'M1'].filter(name => w['finder']['declineWait'](name) > 0);
    expect(waits).toEqual(blamed);
  });

  it('lets a host send away who missed the Ready question', () => {
    askThree();
    w.ready('K1', 'M1');
    w.pass(READY_MS);
    w.quit('P1');
    w.add('P1');
    w.finder.noteRemoved('K1', 'P1', party);
    expect(w.look('B1', ['crypt'])).toBeNull();
    expect(w.look('K1', ['crypt'])).toBeNull();
  });

  it.each<[string, () => void, string[]]>([
    ['a member leaves', () => { w.quit('K2'); w.add('K2'); }, ['K2']],
    ['a friend joins', () => w.join('A9', party), []],
    ['the owner kicks a member', () => { w.quit('K2'); w.add('K2'); w.finder.noteRemoved('K1', 'K2', party); }, ['K1']],
  ])('blames only who ended a party\'s offer: %s', (_, act, blamed) => {
    w.quit('K1');
    w.add('K1', 'K2');
    w.look('K1', ['crypt']);
    w.look('P1', ['crypt']);
    w.answer(true, 'K1', 'K2');
    act();
    w.pass(1_000);
    expect(w.step('P1')).toBe('queued');
    expect(['K1', 'K2', 'P1'].filter(name => w['finder']['declineWait'](name) > 0)).toEqual(blamed);
  });

  it('notices an entrance found, or lost, while waiting', () => {
    w.dungeons.crypt = dungeon({ maxPartySize: 2 });
    w.rooms.set('K1', ['well']);
    w.look('K1', ['crypt']);
    w.look('P1', ['crypt']);
    w.rooms.set('K1', ['well', 'gate']);
    w.pass(RECHECK_MS - 1);
    expect(w.step('K1')).toBe('queued');
    w.pass(1);
    expect(w.step('K1')).toBe('offer');

    w.look('M1', ['crypt']);
    w.lost.set('M1', 'M1 is too strong.');
    w.pass(RECHECK_MS);
    expect(w.step('M1')).toBeUndefined();
    expect(w.told).toContain('M1: You stopped looking for a dungeon group. M1 is too strong.');
  });

  it('refuses the asker first, and never says more about a dungeon someone hasn\'t found', () => {
    w.add('A1', 'A2');
    w.lost.set('A1', 'A1 must be at least level 50 to enter.');
    w.unfound.add('A2');
    expect(w.look('A1', ['crypt'])).toBe('A2 hasn\'t found the entrance to that dungeon yet.');
    w.canLead = () => true;
    expect(w.look('A2', ['crypt'])).toBe('A2 hasn\'t found the entrance to that dungeon yet.');
    w.unfound.add('A1');
    expect(w.look('A2', ['crypt'])).toBe('A2 hasn\'t found the entrance to that dungeon yet.');
  });

  it('does a little at a time when many wait, and still gets to everyone', () => {
    w.dungeons.crypt = dungeon({ maxPartySize: 5, minDistinctClasses: 4 });
    // Two classes can never be together, so a search from any of the first ones runs to its limit.
    let checks = 0;
    w.isBlocked = (a, b) => ++checks < 0 || [a[0], b[0]].sort().join() === 'A,M' || [a[0], b[0]].sort().join() === 'B,M';
    const join = (name: string) => { w.add(name); expect(w.finder.join(name, ['crypt'], 2)).toBeNull(); };
    for (let i = 0; i < 300; i++) join(`${'MKP'[i % 3]}x${i}`);
    for (const name of ['Aa', 'Ba', 'Ka', 'Pa', 'Kb']) join(name);
    w.now += FULL_GROUP_WAIT_MS;
    let most = 0;
    let ticks = 0;
    for (; ticks < 300 && w.step('Aa') !== 'offer'; ticks++) {
      checks = 0;
      w.pass(1);
      most = Math.max(most, checks);
    }
    expect(w.step('Aa')).toBe('offer');
    expect(ticks).toBeGreaterThan(1);
    expect(most, 'about 300,000 for the whole line').toBeLessThan(60_000);
  });

  it('leaves the matching of a join to the next tick', () => {
    for (const name of ['K1', 'P1', 'M1']) expect(w.finder.join(name, ['crypt'])).toBeNull();
    expect(w.step('K1')).toBe('queued');
    w.finder.tick();
    expect(w.step('K1')).toBe('offer');
  });

  it('says on the group why the dungeon won\'t take it, and asks once it will', () => {
    gatherThree();
    w.refuseEntry = 'P1 must be at most level 4 to enter.';
    for (const name of ['P1', 'M1']) w.join(name, party);
    w.pass(1_000);
    w.pass(1_000);
    expect(w.finder.stateOf('M1')).toMatchObject({ step: 'gathering', problem: w.refuseEntry });
    expect(w.told.filter(line => line === `M1: ${w.refuseEntry}`)).toHaveLength(1);
    w.away.add(party);
    w.pass(1_000);
    expect(w.finder.stateOf('M1')).not.toHaveProperty('problem');
    w.away.clear();
    w.pass(1_000);
    expect(w.finder.stateOf('M1')).toHaveProperty('problem');
    w.refuseEntry = null;
    w.pass(1_000);
    expect(w.finder.stateOf('M1')).toMatchObject({ step: 'ready' });
    expect(w.finder.stateOf('M1')).not.toHaveProperty('problem');
  });

  it('sends the reason with the change, once, and keeps it for a player who is away', () => {
    offerThree();
    w.sent = [];
    w.answer(false, 'P1');
    expect(w.sent).toContain('K1: queued Someone turned the group down. You keep your place in line.');
    expect(w.sent).toContain('P1: undefined You turned the group down and stopped looking.');
    expect(w.finder.noteFor('K1')).toBeUndefined();

    w.offline.add('K1');
    w.pass(1_000);
    w.pass(QUEUE_OFFLINE_MS);
    w.pass(1_000);
    expect(w.finder.noteFor('K1')).toContain('You left the game for a minute');
    w.offline.clear();
    w.pass(1_000);
    expect(w.finder.noteFor('K1')).toBeUndefined();
  });

  it('changes what a party looks for without losing its place', () => {
    w.look('K1', ['crypt']);
    w.now += 9_000;
    expect(w.look('K1', ['den'], 2)).toBeNull();
    expect(w.finder.stateOf('K1')).toEqual({ step: 'queued', dungeonIds: ['den'], minSize: 2, since: 1_000_000 });
  });

  it('offers a smaller group once someone has waited a minute, with nothing else changing', () => {
    w.look('K1', ['crypt'], 2);
    w.look('P1', ['crypt'], 2);
    w.pass(FULL_GROUP_WAIT_MS - 1);
    expect(w.step('K1')).toBe('queued');
    w.pass(1);
    expect(w.step('K1')).toBe('offer');
  });
});
