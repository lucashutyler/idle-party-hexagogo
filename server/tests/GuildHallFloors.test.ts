import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildHallFloor, HomeEdit, HomePlanDefinition, ItemDefinition, ServerGuildHallFloorMessage } from '@idle-party-rpg/shared';
import { DEFAULT_GUILD_PERMISSIONS, GUILD_BANK_SLOTS, MAX_HOME_PIECES, MIN_GUILD_LEVEL } from '@idle-party-rpg/shared';
import { piecesIn } from '../src/game/HomeKeeping.js';
import { CANT_LOOK_AROUND, HALL_EDIT_LIMIT, TOO_MANY_HALL_EDITS } from '../src/game/social/GuildHallFloors.js';
import type { GuildData } from '../src/game/social/GuildStore.js';
import { GUILD_BANK_NOT_EMPTY, GUILD_HALL_NOT_EMPTY, RANK_REFUSALS } from '../src/game/social/GuildSystem.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { setupRouteWorld } from './partyRouteFixture.js';

const plan = (id: string, changes: Partial<HomePlanDefinition> = {}): HomePlanDefinition => ({ id, name: `The ${id}`, description: 'A floor.', kind: 'guild', cols: 4, rows: 3, price: 0, ...changes });
const furniture = (id: string, width: number, height: number): ItemDefinition => ({ id, name: `Probe ${id}`, rarity: 'common', furnishing: { width, height } });

/** ann leads the Ashes, with abe as a member. bea leads the Birches. The camp is a hall. */
async function hallWorld() {
  const w = await setupRouteWorld(['ann', 'abe', 'bea'], { halls: ['camp'] });
  const found = (leader: string, name: string, ...members: string[]): GuildData => {
    const made = w.pm.guilds.createGuild(leader, name, MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    w.sessions[leader].setGuildId(made.id);
    for (const member of members) {
      w.pm.inviteToGuild(leader, member);
      expect(w.pm.acceptGuildInvite(member, made.id)).toBeNull();
    }
    return w.pm.guilds.getGuild(made.id)!;
  };
  const ashes = found('ann', 'Ashes', 'abe');
  const birches = found('bea', 'Birches');
  const plans: Record<string, HomePlanDefinition> = { oak: plan('oak'), marble: plan('marble', { cols: 3, rows: 3, price: 300 }), loft: plan('loft', { kind: 'player' }) };
  const items: Record<string, ItemDefinition> = { stool: furniture('stool', 1, 1), table: furniture('table', 2, 1), bed: furniture('bed', 2, 2), gem: { id: 'gem', name: 'Gem', rarity: 'common' } };
  Object.assign(w.content, { contentEpoch: 1, getHomePlan: (id: string) => plans[id], getItem: (id: string) => items[id], getAllItems: () => items });
  const deploy = () => { (w.content as { contentEpoch: number }).contentEpoch++; };
  for (const tile of w.content.getWorld().tiles) if (tile.id === 'room-camp') tile.homePlanIds = ['oak', 'marble', 'loft'];
  const push = vi.spyOn(w.pm as never as { pushToPlayer: (name: string, message: ServerGuildHallFloorMessage) => void }, 'pushToPlayer');
  const sent = (name: string) => push.mock.calls.flatMap(([to, message]) => (to === name && message.type === 'guild_hall_floor' ? [message] : []));
  const seen = (name: string): GuildHallFloor | null | undefined => sent(name).at(-1)?.hall;
  const stock = (guild: GuildData, held: Record<string, number>, gold = 0) => {
    guild.bank = { rev: 1, gold, items: Object.entries(held).map(([itemId, quantity]) => ({ itemId, quantity })), log: [] };
  };
  const inBank = (guild: GuildData, id: string) => guild.bank?.items.find(({ itemId }) => itemId === id)?.quantity ?? 0;
  const floors = w.pm.hallFloors;
  const id = ashes.info.id;
  const edit = (name: string, change: HomeEdit) => floors.edit(name, id, change);
  return { ...w, ashes, birches, plans, items, deploy, sent, seen, stock, inBank, floors, id, edit };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('laying a floor', () => {
  it('needs the rank, the hall, the right kind of plan and the price that was shown', async () => {
    const w = await hallWorld();
    expect(w.floors.lay('ann', w.id, 'oak', 0)).toContain("isn't here");
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    expect(w.floors.lay('abe', w.id, 'oak', 0)).toBe(RANK_REFUSALS.hall);
    expect(w.floors.lay('ann', w.birches.info.id, 'oak', 0)).toBeTruthy();
    expect(w.floors.lay('ann', w.id, 'loft', 0)).toContain("isn't here");
    expect(w.floors.lay('ann', w.id, 'marble', 299)).toContain('price has changed');
    expect(w.floors.lay('ann', w.id, 'oak', 0)).toBeNull();
    expect(w.floors.lay('ann', w.id, 'oak', 0)).toContain('already has');
    expect(w.ashes.hall).toEqual({ planId: 'oak', placed: [], stored: [] });
    expect(w.birches.hall).toBeUndefined();
    expect(w.ashes.log!.at(-1)).toMatchObject({ kind: 'hall', actor: 'ann', detail: 'The oak' });
    expect(w.ashes.log!.at(-1)).not.toHaveProperty('gold');
  });

  it('is paid by the bank, within what the member may take in a day', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    w.stock(w.ashes, {}, 299);
    expect(w.floors.lay('ann', w.id, 'marble', 300)).toBe('The guild bank needs 1 more gold.');
    w.stock(w.ashes, {}, 1_000);
    w.ashes.info.permissions = { officer: [], member: ['hall'], recruit: [] };
    w.ashes.info.bankLimits = { officer: { items: 0, gold: 0 }, member: { items: 0, gold: 200 }, recruit: { items: 0, gold: 0 } };
    expect(w.floors.lay('abe', w.id, 'marble', 300)).toContain('200 more gold today');
    w.ashes.info.bankLimits.member.gold = 400;
    const purse = w.sessions.abe.getGold();
    expect(w.floors.lay('abe', w.id, 'marble', 300)).toBeNull();
    expect(w.ashes.bank!.gold).toBe(700);
    expect(w.sessions.abe.getGold()).toBe(purse);
    expect(w.ashes.bank!.log).toMatchObject([{ kind: 'to_hall', actor: 'abe', amount: 300 }]);
    expect(w.ashes.log!.at(-1)).toMatchObject({ kind: 'hall', gold: 300 });
    expect(w.pm.guildBanks.leftToday(w.ashes, 'abe').gold).toBe(100);
  });

  it('needs the level of the guild, which is 1 in a world without guild levels', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.plans.oak.requiredLevel = 2;
    w.deploy();
    expect(w.floors.lay('ann', w.id, 'oak', 0)).toContain('needs level 2');
  });
});

describe('furnishing', () => {
  it('takes pieces from the bank and gives them back, from anywhere, outside the daily limit', async () => {
    const w = await hallWorld();
    w.stock(w.ashes, { table: 2, gem: 1 });
    expect(w.edit('ann', { op: 'place', itemId: 'table', col: 0, row: 0 })).toContain('no floor');
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    w.placeParty('ann', 'home');
    w.ashes.info.permissions = { officer: [], member: ['hall'], recruit: [] };
    w.ashes.info.bankLimits = { officer: { items: 0, gold: 0 }, member: { items: 0, gold: 0 }, recruit: { items: 0, gold: 0 } };
    expect(w.edit('abe', { op: 'place', itemId: 'table', col: 0, row: 0 })).toBeNull();
    expect(w.inBank(w.ashes, 'table')).toBe(1);
    expect(w.edit('abe', { op: 'place', itemId: 'table', col: 1, row: 0 })).toContain("doesn't fit");
    expect(w.edit('abe', { op: 'place', itemId: 'gem', col: 3, row: 0 })).toContain("isn't furniture");
    expect(w.edit('abe', { op: 'place', itemId: 'bed', col: 0, row: 1 })).toContain("isn't in the guild bank");
    expect(w.edit('ann', { op: 'move', col: 0, row: 0, toCol: 2, toRow: 2 })).toBeNull();
    expect(w.edit('ann', { op: 'take', col: 2, row: 2 })).toBeNull();
    expect(w.inBank(w.ashes, 'table')).toBe(2);
    expect(w.ashes.bank!.log.map(({ kind, actor }) => [kind, actor])).toEqual([['to_hall', 'abe'], ['from_hall', 'ann']]);
    expect(w.sessions.abe.getInventoryCount('table')).toBe(0);
    expect(w.edit('bea', { op: 'place', itemId: 'table', col: 0, row: 0 })).toBeTruthy();
  });

  it('stays in the hall while the bank is full', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    w.stock(w.ashes, { stool: 1 });
    expect(w.edit('ann', { op: 'place', itemId: 'stool', col: 0, row: 0 })).toBeNull();
    w.stock(w.ashes, Object.fromEntries(Array.from({ length: GUILD_BANK_SLOTS }, (_, i) => [`junk${i}`, 1])));
    expect(w.edit('ann', { op: 'take', col: 0, row: 0 })).toContain('full');
    expect(w.ashes.hall!.placed).toHaveLength(1);
  });

  it('is stored when the floor goes, and a piece the game no longer has can still go to the bank', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    w.stock(w.ashes, { stool: 1, bed: 1 });
    w.edit('ann', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    w.edit('ann', { op: 'place', itemId: 'bed', col: 1, row: 0 });
    w.floors.open('ann', w.id);
    w.plans.oak.kind = 'player';
    delete w.items.bed;
    w.deploy();
    w.floors.repaint();
    expect(w.seen('ann')).toMatchObject({ placed: [], furnish: { laid: true, stored: [{ itemId: 'stool', quantity: 1 }, { itemId: 'bed', quantity: 1 }] } });
    expect(w.seen('ann')).not.toHaveProperty('plan');
    expect(w.edit('ann', { op: 'unstore', itemId: 'bed' })).toBeNull();
    expect(w.inBank(w.ashes, 'bed')).toBe(1);
    w.ashes.hall!.stored = [{ itemId: 'stool', quantity: MAX_HOME_PIECES + 1 }];
    expect(w.floors.lay('ann', w.id, 'marble', 300)).toContain('already stores');
  });

  it('has a limit of changes in a minute', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    for (let i = 0; i < HALL_EDIT_LIMIT.limit; i++) w.edit('ann', { op: 'take', col: 0, row: 0 });
    expect(w.edit('ann', { op: 'take', col: 0, row: 0 })).toBe(TOO_MANY_HALL_EDITS);
  });

  it('never makes or loses a piece, whatever is tried', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.stock(w.ashes, { stool: 6, table: 4, bed: 2 }, 50_000);
    const total = () => ['stool', 'table', 'bed'].reduce((sum, id) => sum + w.inBank(w.ashes, id), 0) + (w.ashes.hall ? piecesIn(w.ashes.hall) : 0);
    let seed = 321;
    const pick = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(seed / 65_536) % n; };
    for (let i = 0; i < 500; i++) {
      const spot = { col: pick(5), row: pick(4) };
      const itemId = ['stool', 'table', 'bed'][pick(3)];
      switch (pick(7)) {
        case 0: w.floors.lay('ann', w.id, ['oak', 'marble'][pick(2)], [0, 300][pick(2)]); break;
        case 1: w.edit('ann', { op: 'take', ...spot }); break;
        case 2: w.edit('ann', { op: 'move', ...spot, toCol: pick(5), toRow: pick(4) }); break;
        case 3: w.edit('ann', { op: 'unstore', itemId }); break;
        case 4: w.plans.oak.cols = 3 + pick(2); w.deploy(); break;
        default: w.edit('ann', { op: 'place', itemId, ...spot });
      }
      // The limit on changes only needs the clock. The game itself runs now and then: every fight of nine minutes is slow.
      if (i % 10 === 0) vi.advanceTimersByTime(1_100);
      else vi.setSystemTime(Date.now() + 1_100);
      expect(total()).toBe(12);
    }
  });
});

describe('looking around', () => {
  it('shows the floor to whoever is in that hall, and the bank only to members who may furnish it', async () => {
    const w = await hallWorld();
    w.stock(w.ashes, { stool: 2, gem: 3 }, 40);
    expect(w.floors.open('ann', w.id)).toBe(CANT_LOOK_AROUND);
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    w.placeParty('bea', 'camp');
    expect(w.pm.buildWholeState('ann')!.guildHall).toMatchObject({ floor: true });
    expect(w.pm.buildWholeState('abe')!.guildHall).not.toHaveProperty('floor');
    expect(w.floors.open('abe', w.id)).toBe(CANT_LOOK_AROUND);
    w.floors.open('ann', w.id);
    expect(w.seen('ann')).toMatchObject({ guildName: 'Ashes', placed: [], furnish: { plans: [{ id: 'oak' }, { id: 'marble' }], bank: [{ itemId: 'stool', quantity: 2 }], bankGold: 40, goldLeft: null, guildLevel: 1 } });
    w.floors.lay('ann', w.id, 'oak', 0);
    w.edit('ann', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    expect(w.pm.buildWholeState('abe')!.guildHall).toMatchObject({ floor: true });
    expect(w.pm.buildWholeState('abe')!.social!.guildHallFurnish).toBeUndefined();
    expect(w.pm.buildWholeState('ann')!.social!.guildHallFurnish).toBe(true);
    expect(w.floors.open('abe', w.id)).toBeNull();
    expect(w.seen('abe')).toEqual({ guildId: w.id, guildName: 'Ashes', plan: { id: 'oak', name: 'The oak', cols: 4, rows: 3 }, placed: [{ itemId: 'stool', col: 0, row: 0 }] });
    expect(w.floors.open('bea', w.id)).toBe(CANT_LOOK_AROUND);
    expect(JSON.stringify(w.sent('bea'))).not.toContain('Ashes');
  });

  it('follows changes, sends nothing twice, and ends when the player leaves the hall', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.placeParty('abe', 'camp');
    w.stock(w.ashes, { stool: 1 });
    w.floors.lay('ann', w.id, 'oak', 0);
    w.floors.open('abe', w.id);
    const before = w.sent('abe').length;
    w.floors.repaint();
    expect(w.sent('abe')).toHaveLength(before);
    w.edit('ann', { op: 'place', itemId: 'stool', col: 3, row: 2 });
    expect(w.seen('abe')!.placed).toEqual([{ itemId: 'stool', col: 3, row: 2 }]);
    w.placeParty('abe', 'home');
    w.floors.repaint();
    expect(w.seen('abe')).toBeNull();
    const after = w.sent('abe').length;
    w.edit('ann', { op: 'take', col: 3, row: 2 });
    expect(w.sent('abe')).toHaveLength(after);
  });

  it('takes the tools away with the rank, and follows a rename', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    w.ashes.info.permissions = { officer: [], member: ['hall'], recruit: [] };
    expect(w.floors.open('abe', w.id)).toBeNull();
    expect(w.seen('abe')).toHaveProperty('furnish');
    w.ashes.info.permissions.member = [];
    w.floors.repaint();
    expect(w.seen('abe')).toBeNull();
    w.floors.open('ann', w.id);
    w.floors.rename('ann', 'anna');
    expect(JSON.stringify([...(w.floors as never as { viewers: Map<string, unknown> }).viewers.keys()])).toBe('["anna"]');
  });
});

describe('the guild', () => {
  it('stays open until its last member has emptied the hall', async () => {
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.stock(w.ashes, { stool: 1 });
    w.floors.lay('ann', w.id, 'oak', 0);
    w.edit('ann', { op: 'place', itemId: 'stool', col: 0, row: 0 });
    expect(w.pm.leaveGuild('abe')).toBeNull();
    expect(w.pm.leaveGuild('ann')).toBe(GUILD_HALL_NOT_EMPTY);
    w.edit('ann', { op: 'take', col: 0, row: 0 });
    expect(w.pm.leaveGuild('ann')).toBe(GUILD_BANK_NOT_EMPTY);
    w.stock(w.ashes, {});
    expect(w.pm.leaveGuild('ann')).toBeNull();
  });

  it('lets officers furnish the hall by default, and loses the floor in a master reset', async () => {
    expect(DEFAULT_GUILD_PERMISSIONS.officer).toContain('hall');
    expect(DEFAULT_GUILD_PERMISSIONS.member).not.toContain('hall');
    const w = await hallWorld();
    w.placeParty('ann', 'camp');
    w.floors.lay('ann', w.id, 'oak', 0);
    w.pm.guildBanks.emptyAll();
    expect(w.ashes.hall).toBeUndefined();
  });
});

describe('messages', () => {
  it('are checked for shape', () => {
    const edit = { type: 'edit_guild_hall', guildId: 'g', op: 'place', itemId: 'stool', col: 0, row: 0 };
    expect(clientMessageProblem(edit)).toBeNull();
    expect(clientMessageProblem({ ...edit, guildId: undefined })).not.toBeNull();
    expect(clientMessageProblem({ ...edit, col: 99 })).not.toBeNull();
    expect(clientMessageProblem({ type: 'request_guild_hall_floor', guildId: 'g' })).toBeNull();
    expect(clientMessageProblem({ type: 'lay_guild_hall_floor', guildId: 'g', planId: 'oak', seenPrice: 0 })).toBeNull();
    expect(clientMessageProblem({ type: 'lay_guild_hall_floor', guildId: 'g', planId: 'oak' })).not.toBeNull();
    expect(clientMessageProblem({ type: 'leave_guild_hall_floor' })).toBeNull();
  });
});
