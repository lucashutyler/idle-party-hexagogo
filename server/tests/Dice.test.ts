import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_GOLD } from '@idle-party-rpg/shared';
import type { DiceTable, HexTile, ShopDefinition } from '@idle-party-rpg/shared';
import { DiceLedger, rollDice } from '../src/game/DiceLedger.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { WsRateLimiter } from '../src/ws/WsRateLimiter.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const TABLE: DiceTable = { stakes: [10, 40], dailyStakeLimit: 100, evenPays: 2, sevenPays: 5 };
const NOON = Date.UTC(2030, 0, 5, 12);
const DAY = 24 * 60 * 60_000;

let shop: ShopDefinition;
let pm: PlayerManager;
let session: PlayerSession;

const content = () => Object.assign(itemRulesContent(), { getTileById: () => ({ id: 'tile-start', shopId: 'stall' }), getShop: () => shop });
const openTable = (table?: DiceTable, id = 'stall') => { shop = { id, name: 'Stall', inventory: [], diceTable: table }; };
const play = (stake: number, bet: string, dice: [number, number] = [1, 1], seenPays = 2) => session.playDice(stake, bet, seenPays, () => dice);
const staked = () => session.getState([]).diceStakedToday;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  openTable(TABLE);
  pm = itemRulesManager(content() as never, ['hero', 'zelda']);
  session = await enterAsKnight(pm, 'hero');
  session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
  session.grantGold(500 - session.getGold(), 'gold_gifts');
});
afterEach(() => { vi.useRealTimers(); });

describe('rolling the dice', () => {
  it('takes the stake, and pays a win in the same step', () => {
    const events = vi.spyOn(session as never, 'noteEvent');
    expect(play(10, 'under', [6, 6])).toEqual({ type: 'dice_result', dice: [6, 6], bet: 'under', stake: 10, paid: 0 });
    expect(session.getGold()).toBe(490);
    expect(play(10, 'under', [1, 2])).toMatchObject({ paid: 20 });
    expect(play(10, 'seven', [3, 4], 5)).toMatchObject({ paid: 50 });
    expect(session.getGold()).toBe(540);
    expect(staked()).toBe(30);
    expect(events.mock.calls).toEqual([
      ['gold_dice_staked', 10], ['gold_dice_staked', 10], ['gold_dice_won', 20], ['gold_dice_staked', 10], ['gold_dice_won', 50],
    ]);
    expect(session.getState([]).combatLog.at(-1)!.text).toBe('Dice: 3 and 4. You staked 10 gold on Exactly 7 and got 50 back.');
  });

  it.each([
    ['a stake the table lacks', 11, 'under', 2], ['no stake', 0, 'under', 2], ['a negative stake', -10, 'under', 2],
    ['a bet that is none', 10, 'toString', 2], ['a payout that went down', 10, 'under', 2.2],
  ])('refuses %s before it rolls', (_what, stake, bet, seen) => {
    const roll = vi.fn(() => [1, 1] as [number, number]);
    expect(session.playDice(stake, bet, seen, roll)).toEqual(expect.any(String));
    expect(roll).not.toHaveBeenCalled();
    expect([session.getGold(), staked()]).toEqual([500, undefined]);
  });

  it('refuses without a table, with a table that breaks a rule, and away from the shop', () => {
    openTable();
    expect(play(10, 'under')).toBe('No dice table here');
    openTable({ ...TABLE, evenPays: 3 });
    expect(play(10, 'under')).toBe('No dice table here');
    openTable(TABLE);
    session.getCurrentTile = () => undefined;
    expect(play(10, 'under')).toBe('No dice table here');
    expect(session.getGold()).toBe(500);
  });

  it('refuses without the gold, and when a win would not fit in the purse', () => {
    session.deductGold(495, 'gold_spent');
    expect(play(10, 'under')).toBe('Not enough gold');
    session.grantGold(MAX_GOLD, 'gold_gifts');
    expect(play(10, 'under')).toContain('no room for a win');
    expect(session.getGold()).toBe(MAX_GOLD);
    session.deductGold(10, 'gold_spent');
    expect(play(10, 'under')).toMatchObject({ paid: 20 });
    expect(session.getGold()).toBe(MAX_GOLD);
  });

  it('rolls every face of both dice', () => {
    const rolls = Array.from({ length: 2_000 }, () => rollDice());
    for (const die of [0, 1]) expect([...new Set(rolls.map(roll => roll[die]))].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('checks the message and slows down a flood of them', () => {
    expect(clientMessageProblem({ type: 'play_dice', stake: 10, bet: 'under', seenPays: 2 })).toBeNull();
    expect(clientMessageProblem({ type: 'play_dice', stake: 10, bet: 'under' })).not.toBeNull();
    expect(clientMessageProblem({ type: 'play_dice', stake: '10', bet: 'under', seenPays: 2 })).not.toBeNull();
    const limiter = new WsRateLimiter(() => NOON);
    expect(Array.from({ length: 11 }, () => limiter.takeOfType('hero', 'play_dice')).filter(Boolean)).toHaveLength(10);
  });
});

describe('the daily limit', () => {
  const useUp = () => { for (const stake of [40, 40, 10]) expect(play(stake, 'over')).toMatchObject({ paid: 0 }); };

  it('counts every table together, and a win gives none of it back', () => {
    useUp();
    openTable(TABLE, 'other');
    expect(play(40, 'over')).toContain('still stake today');
    expect(play(10, 'under')).toMatchObject({ paid: 20 });
    expect(play(10, 'over')).toContain('still stake today');
    expect(staked()).toBe(100);
  });

  it('starts again at midnight UTC', () => {
    useUp();
    vi.setSystemTime(Date.UTC(2030, 0, 5, 23, 59, 59));
    expect(play(40, 'over')).toEqual(expect.any(String));
    vi.setSystemTime(Date.UTC(2030, 0, 6));
    expect(staked()).toBeUndefined();
    expect(session.toSaveData()).toMatchObject({ dice: undefined });
    expect(play(40, 'over')).toMatchObject({ paid: 0 });
    expect(staked()).toBe(40);
  });

  it('survives a restart, together with the gold', async () => {
    useUp();
    const saves = pm['store'];
    await pm.saveAll(saves);
    const again = itemRulesManager(content() as never, ['hero']);
    again.restoreFromSaveData(JSON.parse(JSON.stringify(await saves.loadAll())));
    session = again['sessions'].get('hero')!;
    session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
    expect([session.getGold(), staked()]).toEqual([410, 90]);
    expect(play(40, 'over')).toContain('still stake today');
  });

  it('survives a new name and a master reset', () => {
    useUp();
    pm.renamePlayer('hero', 'zelda');
    expect(pm.getSessionByUsername('zelda')!.toSaveData().dice).toMatchObject({ staked: 90 });
    pm.masterReset();
    expect(pm.getSessionByUsername('zelda')!.toSaveData().dice).toMatchObject({ staked: 90 });
  });

  it('is told only where there is a table', () => {
    useUp();
    openTable();
    expect(JSON.parse(JSON.stringify(session.getState([])))).not.toHaveProperty('diceStakedToday');
  });

  it.each([undefined, null, 5, [], {}, { day: 'x', staked: 5 }, { day: 1, staked: -5 }, { day: 1, staked: 1.5 }])('reads %j in a save as none', (saved) => {
    expect(DiceLedger.fromSave(saved).stakedToday(DAY)).toBe(0);
  });
});
