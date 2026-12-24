import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOLD_FLOWS, MAX_GOLD, goldTakenOut, OUTCOME_ALL, OUTCOME_MIN_CHARACTERS } from '@idle-party-rpg/shared';
import type { GoldReason, HexTile, ItemDefinition, QuestDefinition, RecipeDefinition, ShopDefinition, SkillDefinition } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { createOutcomeSources } from '../src/analytics/analyticsSources.js';
import { GameOutcomeRecorder } from '../src/analytics/GameOutcomeRecorder.js';
import type { OutcomeSources } from '../src/analytics/GameOutcomeRecorder.js';
import type { LiveCharacter, LiveGame } from '../src/analytics/LiveReport.js';
import { JsonOutcomeStore } from '../src/analytics/OutcomeStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const NOW = Date.UTC(2026, 11, 21, 12);
let dir: string;

beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'gold-')); });
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const ITEMS: Record<string, ItemDefinition> = {
  pebble: { id: 'pebble', name: 'Pebble', rarity: 'common', value: 3 },
  vest: { id: 'vest', name: 'Vest', rarity: 'common', equipSlot: 'chest', material: 'leather' },
};
const RECIPES: Record<string, RecipeDefinition> = {
  drill: { id: 'drill', name: 'Drill', classRestriction: ['Knight'], durationSeconds: 10, ingredients: [], enhance: { action: 'open_socket' } },
};
const SHOPS: Record<string, ShopDefinition> = {
  smithy: { id: 'smithy', name: 'Smithy', inventory: [{ itemId: 'pebble', price: 20 }], services: [{ recipeId: 'drill', price: 30 }] },
};
const QUESTS: Record<string, QuestDefinition> = {
  q: { id: 'q', name: 'Q', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'pebble', count: 1 }], rewards: [{ kind: 'gold', amount: 70 }] },
};

type GoldEvent = [string, GoldReason, number];

function goldSink(events: GoldEvent[]): GameOutcomeSink {
  const nothing = (): void => {};
  return {
    fight: nothing, fightXp: nothing, rewardXp: nothing, item: nothing, skill: nothing, marketSale: nothing, marketListing: nothing,
    event: (names, event, count = 1) => { if (event in GOLD_FLOWS && count > 0) for (const name of names) events.push([name, event as GoldReason, count]); },
  };
}

async function town(sink?: GameOutcomeSink): Promise<{ pm: PlayerManager; ann: PlayerSession; kit: PlayerSession }> {
  const content = Object.assign(itemRulesContent({ items: ITEMS, recipes: RECIPES, shops: SHOPS, quests: QUESTS }), {
    getTileById: (id: string) => ({ id, shopId: 'smithy', npcId: 'elder' }),
    getAllTileTypes: () => ({}),
    getNpc: () => ({ id: 'elder', name: 'Elder', questIds: ['q'] }),
  });
  const pm = itemRulesManager(content, ['ann', 'kit']);
  const ann = await enterAsKnight(pm, 'ann', { pebble: 9, vest: 1 });
  const kit = await enterAsKnight(pm, 'kit');
  ann.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
  pm.friends.sendRequest('ann', 'kit');
  pm.friends.acceptRequest('kit', 'ann');
  if (sink) pm.setOutcomeSink(sink);
  return { pm, ann, kit };
}

/** Each way gold moves in town, in one go. Returns the purses after every step. */
async function spree(sink?: GameOutcomeSink): Promise<number[][]> {
  const { pm, ann, kit } = await town(sink);
  const purses: number[][] = [];
  const record = (): void => { purses.push([ann.getGold(), kit.getGold()]); };
  const step = (refusal: unknown): void => {
    expect(refusal).toBeNull();
    record();
  };
  ann.grantGold(200, 'gold_gifts');
  record();
  step(ann.handleSellItems('pebble', 2));
  step(ann.handleSellMany([{ itemId: 'pebble', quantity: 1 }]));
  step(ann.handleShopBuy('pebble'));
  step(ann.handleArtisanOrder('drill', { targetKey: 'vest' }, 0));
  expect(ann.handleCraftCancel(0, 1)).toBe(true);
  record();
  step(pm.requestCommission('ann', 'kit', 'drill', { targetKey: 'vest' }, 25, 0));
  step(pm.withdrawCommission('ann', pm.commissions.all()[0].id));
  step(pm.requestCommission('ann', 'kit', 'drill', { targetKey: 'vest' }, 25, 0));
  step(pm.respondCommission('kit', pm.commissions.all()[0].id, true, 0));
  kit.processCraftCompletions(10_000);
  record();
  ann.grantRewardGold(15);
  record();
  expect(ann.handleAcceptQuest('q', 1).success).toBe(true);
  expect(ann.handleTurnInQuest('q').success).toBe(true);
  record();
  expect(ann.handleShopBuy('nothing')).not.toBeNull();
  expect(ann.deductGold(MAX_GOLD, 'gold_spent')).toBe(false);
  record();
  ann.grantGold(MAX_GOLD, 'gold_gifts');
  record();
  return purses;
}

describe('gold reasons', () => {
  it('add up to exactly what every purse gained and lost', async () => {
    const events: GoldEvent[] = [];
    const purses = await spree(goldSink(events));
    const net = (name: string): number => events.filter(([who]) => who === name)
      .reduce((sum, [, reason, count]) => sum + (GOLD_FLOWS[reason] === 'out' || GOLD_FLOWS[reason] === 'passed_out' ? -count : count), 0);
    expect([net('ann'), net('kit')]).toEqual(purses.at(-1));
    expect(purses.at(-1)).toEqual([MAX_GOLD, 25]);
    expect(events.slice(0, -1)).toEqual([
      ['ann', 'gold_gifts', 200], ['ann', 'gold_sold', 6], ['ann', 'gold_sold', 3], ['ann', 'gold_spent', 20],
      ['ann', 'gold_artisans', 30], ['ann', 'gold_refunds', 30],
      ['ann', 'gold_tips_offered', 25], ['ann', 'gold_tips_returned', 25],
      ['ann', 'gold_tips_offered', 25], ['kit', 'gold_tips_earned', 25], ['ann', 'gold_dungeons', 15], ['ann', 'gold_quests', 70],
    ]);
  });

  it('change no purse, whether they are counted, fail to count or nobody listens', async () => {
    const without = await spree();
    expect(await spree(goldSink([]))).toEqual(without);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = await recorder({ isLeftOut: () => { throw new Error('boom'); } });
    expect(await spree(broken)).toEqual(without);
  });
});

let online: { username: string; partySize: number }[] = [];
let live: LiveGame = { characters: [], parties: [], skills: [] };

async function recorder(over: Partial<OutcomeSources> = {}, now = () => NOW): Promise<GameOutcomeRecorder> {
  const outcomes = new GameOutcomeRecorder(new JsonOutcomeStore(dir), {
    isLeftOut: name => name.startsWith('staff'),
    labels: () => ({ zone: () => undefined, encounter: () => undefined, dungeon: () => undefined, room: () => undefined, item: () => undefined }),
    holdings: () => new Map(),
    goldHeld: () => ({ purses: 0, banks: 0, mail: 0, trades: 0, tips: 0 }),
    live: () => live,
    online: () => online,
    ...over,
  }, now);
  await outcomes.load();
  return outcomes;
}

const character = (over: Partial<LiveCharacter> = {}): LiveCharacter =>
  ({ className: 'Knight', level: 3, gold: 0, partied: false, equippedSkills: [], availableSkills: [], ...over });
const skill = (id: string, over: Partial<SkillDefinition> = {}): SkillDefinition =>
  ({ id, name: id, className: 'Knight', type: 'passive', unlockLevel: 1, ...over }) as SkillDefinition;

describe('gold in the report', () => {
  it('keeps tips and guild banks out of what was made and spent', async () => {
    const outcomes = await recorder();
    outcomes.event(['ann'], 'gold_fights', 100);
    outcomes.event(['ann'], 'gold_artisans', 30);
    outcomes.event(['ann'], 'gold_refunds', 10);
    outcomes.event(['ann'], 'gold_tips_offered', 500);
    outcomes.event(['kit'], 'gold_tips_earned', 500);
    outcomes.event(['ann'], 'gold_banked', 700);
    outcomes.event(['kit'], 'gold_unbanked', 600);
    outcomes.event(['staff_sam'], 'gold_gifts', 999);
    expect((await outcomes.report(7)).gold.daily.at(-1)).toEqual({ day: '2026-12-21', made: 100, spent: 30, refunded: 10 });
  });

  it('shows how gold is spread, only with enough characters', async () => {
    live = { characters: [...[1, 2, 3, 4, 90].map(gold => character({ gold })), character({ gold: 5, level: 7 })], parties: [], skills: [] };
    const { purses } = (await (await recorder()).report(7)).gold;
    expect(purses.map(p => [p.band, p.players])).toEqual([[OUTCOME_ALL, 6], ['2-4', 5], ['5-9', 1]]);
    expect(purses[1]).toMatchObject({ total: 100, topShare: 0.9, percentiles: { p10: 1, p25: 2, median: 3, p75: 4, p90: 90 } });
    expect(purses[2]).toMatchObject({ total: 5, topShare: null, percentiles: null });
  });
});

describe('all the gold there is', () => {
  it('finds it wherever it is, and stays the same while it only changes hands', async () => {
    const { pm, ann, kit } = await town();
    const accounts = { findByUsername: () => ({}) } as unknown as AccountStore;
    const held = (isLeftOut = (_name: string) => false) => createOutcomeSources(accounts, () => pm, () => ({}) as ContentStore).goldHeld(isLeftOut);
    const all = (): number => Object.values(held()).reduce((sum, gold) => sum + gold, 0);
    ann.grantGold(1000, 'gold_gifts');
    kit.grantGold(100, 'gold_gifts');
    expect(pm.requestCommission('ann', 'kit', 'drill', { targetKey: 'vest' }, 25, 0)).toBeNull();
    expect(pm.sendGift('ann', 'kit', null, 0, 40)).toBeNull();
    expect(pm.proposeTrade('ann', 'kit', [], 60)).toBeNull();
    expect(held()).toEqual({ purses: 975, banks: 0, mail: 40, trades: 60, tips: 25 });
    expect(all()).toBe(1100);
    expect(held(name => name === 'ann')).toEqual({ purses: 100, banks: 0, mail: 40, trades: 0, tips: 0 });
  });

  it('counts a guild bank, and gold that waits outside a full one, unless the whole guild is left out', () => {
    const guild = (members: string[], gold: number, waiting?: number) => ({
      members: members.map(username => ({ username })), bank: { gold }, ...(waiting ? { warRewards: [{ itemId: 'gem', amount: 9 }, { itemId: null, amount: waiting }] } : {}),
    });
    const pm = {
      getAllSessions: () => [], mailboxes: { getAllUsernames: () => [] }, trades: { getAllTrades: () => [] }, commissions: { all: () => [] }, away: { all: () => [] },
      guilds: { getAll: () => [guild(['ann', 'staff_sam'], 500, 70), guild(['staff_sam'], 9000), { members: [{ username: 'bob' }] }] },
    } as unknown as PlayerManager;
    const sources = createOutcomeSources({} as AccountStore, () => pm, () => ({}) as ContentStore);
    expect(sources.goldHeld(name => name.startsWith('staff')).banks).toBe(570);
  });

  it('gives the share costs take back out', () => {
    expect(goldTakenOut({ made: 200, spent: 150, refunded: 30 })).toBe(0.6);
    expect(goldTakenOut({ made: 200, spent: 10, refunded: 30 })).toBe(0);
    expect(goldTakenOut({ made: 0, spent: 10, refunded: 0 })).toBeNull();
  });
});

describe('skills in the report', () => {
  it('compares who equips a skill with who could, and flags one nobody uses', async () => {
    const four = Array.from({ length: OUTCOME_MIN_CHARACTERS - 1 }, () => character({ availableSkills: ['guard', 'shout'], equippedSkills: ['guard'] }));
    live = {
      characters: [...four, character({ level: 9, availableSkills: ['guard', 'shout', 'rare'] })],
      parties: [], skills: [skill('guard'), skill('shout'), skill('rare'), skill('swing', { type: 'attack' })],
    };
    const outcomes = await recorder();
    outcomes.skill('ann', 'guard', 'equips');
    outcomes.skill('ann', 'guard', 'unequips');
    outcomes.skill('ann', 'guard', 'equips');
    outcomes.skill('staff_sam', 'guard', 'equips');
    const { skills } = await outcomes.report(7);
    expect(skills.map(s => s.id)).toEqual(['guard', 'rare', 'shout']);
    expect(skills[0]).toMatchObject({ available: 5, equipped: 4, medianLevel: 3, equips: 2, unequips: 1, ignored: false });
    expect(skills[1]).toMatchObject({ available: 1, equipped: 0, medianLevel: null, ignored: false });
    expect(skills[2]).toMatchObject({ available: 5, equipped: 0, ignored: true });
  });
});

describe('parties in the report', () => {
  it('counts sizes, class mixes and hires', async () => {
    live = {
      characters: [character({ partied: true }), character({ partied: true }), character()],
      parties: [{ classes: ['Mage', 'Knight'], hires: ['Bo', 'Bo'] }, { classes: ['Knight', 'Mage'], hires: [] }, { classes: ['Knight'], hires: ['Bo'] }],
      skills: [],
    };
    const { groups } = await (await recorder()).report(7);
    expect(groups).toMatchObject({ characters: 3, partied: 2, parties: 3, withHires: 2 });
    expect(groups.averageSize).toBeCloseTo(5 / 3);
    expect(groups.sizes.slice(0, 2).map(s => s.count)).toEqual([1, 2]);
    expect(groups.combos).toEqual([{ id: 'Knight + Mage', label: 'Knight + Mage', count: 2 }]);
    expect(groups.hires).toEqual([{ id: 'Bo', label: 'Bo', count: 2 }]);
  });

  it('counts minutes online by party size, and each player once a day', async () => {
    const outcomes = await recorder();
    online = [{ username: 'ann', partySize: 3 }, { username: 'bob', partySize: 1 }, { username: 'staff_sam', partySize: 3 }];
    outcomes.sampleParties();
    outcomes.sampleParties();
    online = [{ username: 'bob', partySize: 3 }];
    outcomes.sampleParties();
    const today = (await outcomes.report(7)).groups.daily.at(-1)!;
    expect(today).toMatchObject({ players: 2, partied: 2, minutes: 5, partiedMinutes: 3 });
    expect(today.averageSize).toBeCloseTo((3 * 3 + 2) / 5);
  });

  it('never throws from a sample', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const outcomes = await recorder({ online: () => { throw new Error('boom'); } });
    expect(() => outcomes.sampleParties()).not.toThrow();
  });
});

describe('reading the live game', () => {
  const session = (username: string) => ({
    username, getClassName: () => 'Knight', getLevel: () => 4, getGold: () => 12, getPartyId: () => (username === 'cat' ? 'p2' : 'p1'),
    getSkillLoadout: () => ({ unlockedSkills: ['guard'], equippedSkills: ['guard', null] }), getGrantedSkillIds: () => ['worn'],
  });
  const names = ['ann', 'bob', 'cat', 'staff_sam'];
  const parties: Record<string, string[]> = { p1: ['ann', 'bob'], p2: ['cat', 'staff_sam'] };
  const pm = {
    getOnlinePlayers: () => ['ann'],
    getAllSessions: () => names.map(session),
    getSessionByUsername: session,
    getPartySize: (name: string) => (name === 'cat' ? 1 : 2),
    parties: {
      getParty: (id: string) => ({ members: parties[id].map(username => ({ username })) }),
      getHenchmen: () => [{ henchmanId: 'bo' }],
    },
  } as unknown as PlayerManager;
  const accounts = { findByUsername: (name: string) => ({ lastActiveAt: new Date(name === 'cat' ? NOW : NOW - 9e9).toISOString() }) } as unknown as AccountStore;
  const content = { getHenchman: () => ({ name: 'Bo' }), getAllSkills: () => ({ guard: skill('guard') }) } as unknown as ContentStore;
  const sources = createOutcomeSources(accounts, () => pm, () => content);
  const isStaff = (name: string) => name.startsWith('staff');

  it('takes characters who were here in the range, and leaves out parties with staff', () => {
    const { characters, parties: groups } = sources.live(isStaff, NOW - 1000);
    expect(characters).toHaveLength(2);
    expect(characters[0]).toEqual({ className: 'Knight', level: 4, gold: 12, partied: true, equippedSkills: ['guard'], availableSkills: ['guard', 'worn'] });
    expect(groups).toEqual([{ classes: ['Knight', 'Knight'], hires: ['Bo'] }]);
  });

  it('lists who is connected with their party size', () => {
    expect(sources.online()).toEqual([{ username: 'ann', partySize: 2 }]);
  });
});
