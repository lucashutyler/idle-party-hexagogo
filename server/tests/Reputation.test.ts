import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { combatRealStepMs, KILL_BEAT_MS } from '@idle-party-rpg/shared';
import type { BossSchedule, CosmeticDefinition, FactionDefinition, HexTile, MonsterDefinition, QuestDefinition, ShopDefinition } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { Reputation } from '../src/game/Reputation.js';
import { ENCOUNTERS, MONSTERS, START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const faction = (id: string, changes: Partial<FactionDefinition> = {}): FactionDefinition => ({
  id, name: `The ${id}`, description: 'Probe.', min: -100, max: 100, killFloor: -30, killCap: 40,
  tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }, { name: 'High', at: 50, cosmeticId: 'early' }], ...changes,
});
const EARLY: CosmeticDefinition = { id: 'early', kind: 'title', name: 'the Early' };
const MOSS: CosmeticDefinition = { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] };
const HIGH = { factionId: 'owls', tier: 2 };
const quest = (id: string, changes: Partial<QuestDefinition> = {}): QuestDefinition =>
  ({ id, name: `Quest ${id}`, description: '', scope: 'party_shared', objectives: [{ kind: 'visit', tileId: 'tile-start' }], rewards: [], ...changes });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('standing earned by a player', () => {
  let factions: Record<string, FactionDefinition>;
  let quests: Record<string, QuestDefinition>;
  let shop: ShopDefinition;
  let content: ReturnType<typeof itemRulesContent>;
  let pm: PlayerManager;
  let session: PlayerSession;

  const items = { lamp: { id: 'lamp', name: 'Lamp', rarity: 'common', value: 1 } } as never;
  const makeContent = () => Object.assign(itemRulesContent({ quests, items }), {
    getFaction: (id: string) => factions[id], getTileById: () => ({ id: 'tile-start', shopId: 'stall', npcId: 'bob' }), getNpc: () => ({ id: 'bob', name: 'Bob', questIds: Object.keys(quests) }), getShop: () => shop,
    getCosmetic: (id: string) => ({ early: EARLY, moss: MOSS })[id], hasCosmetics: () => true, cosmeticList: () => [EARLY, MOSS],
  });
  const earn = (amount: number, source: 'kill' | 'quest' = 'quest', factionId = 'owls') => session.earnReputation([{ factionId, amount }], source);
  const standing = () => session.toSaveData().reputation;
  const journal = () => session.toSaveData().combatLog.map(line => line.text);
  const available = () => session.getState([]).availableQuestIds ?? [];

  beforeEach(async () => {
    factions = { owls: faction('owls', { opposes: [{ factionId: 'rats', percent: 50 }] }), rats: faction('rats') };
    quests = { gated: quest('gated', { requiredReputation: HIGH }) };
    shop = {
      id: 'stall', name: 'Stall', inventory: [{ itemId: 'lamp', price: 1, requiredReputation: HIGH }], cosmetics: [{ cosmeticId: 'moss', price: 1, requiredReputation: HIGH }],
      diceTable: { stakes: [1], dailyStakeLimit: 100, evenPays: 2, sevenPays: 5, requiredReputation: HIGH },
    };
    content = makeContent();
    pm = itemRulesManager(content, ['hero']);
    session = await enterAsKnight(pm, 'hero');
    session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
    session.grantGold(100);
  });

  it('is absent from saves and state until a faction knows the player', () => {
    for (const sent of [session.toSaveData(), session.getState([])]) expect(JSON.stringify(sent)).not.toContain('reputation');
    earn(5, 'kill');
    expect(session.getState([]).character!.reputation).toEqual({ owls: 5, rats: -2 });
  });

  it('writes a journal line for a new tier, and none for plain kills', () => {
    const events = vi.spyOn(session as never, 'noteEvent');
    const before = journal().length;
    earn(3, 'kill');
    expect(journal().slice(before)).toEqual(['You fell to Low with The rats.']);
    earn(60);
    expect(journal().slice(before + 1)).toEqual(['+60 standing with The owls (quest reward)', 'You rose to High with The owls.', '-30 standing with The rats (quest reward)', expect.stringContaining('the Early')]);
    expect(events.mock.calls.map(call => (call as unknown[])[0])).toEqual(['faction_tier_down', 'faction_tier_up']);
  });

  it('says once an hour that fights tipped a standing to and fro, but always for a quest', () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2027-01-01T12:00:00Z'));
    const seesaw = () => { earn(-1, 'kill'); earn(1, 'kill'); };
    const news = () => journal().filter(line => line.includes('with The owls')).length;
    seesaw();
    expect(news()).toBe(2);
    for (let i = 0; i < 5; i++) seesaw();
    expect(news()).toBe(2);
    earn(-1);
    expect(news()).toBe(4);
    vi.setSystemTime(Date.now() + 3_600_000);
    earn(1, 'kill');
    expect(news()).toBe(5);
  });

  it('adds up what moved for the recap, and survives a restart of it', () => {
    session.beginAway();
    earn(20, 'kill');
    earn(40);
    const moved = [
      { factionId: 'owls', name: 'The owls', from: 0, to: 60, tierFrom: 'Mid', tierTo: 'High' }, { factionId: 'rats', name: 'The rats', from: 0, to: -30, tierFrom: 'Mid', tierTo: 'Low' },
    ];
    expect(session.getAwayLedger()!.standings).toEqual(moved);
    const saved = JSON.parse(JSON.stringify(session.toSaveData()));
    saved.awayLedger.standings.push({ factionId: 'x' }, null);
    pm.restoreFromSaveData([saved]);
    expect(pm['sessions'].get('hero')!.getAwayLedger()!.standings).toEqual(moved);
  });

  it('tells the player what ranks open only for places and quests they know', () => {
    const unlocks = () => session.getState([]).factionUnlocks;
    expect(unlocks()).toBeUndefined();
    earn(1);
    expect(unlocks()!.owls).toEqual([{ tier: 2, kind: 'title', name: 'the Early' }]);
    session['codex'].noteShop('stall');
    expect(unlocks()!.owls.slice(1)).toEqual([
      { tier: 2, kind: 'goods', name: 'Lamp', shop: 'Stall' }, { tier: 2, kind: 'goods', name: 'Moss', shop: 'Stall' }, { tier: 2, kind: 'dice', name: 'Stall' },
    ]);
  });

  it('gives a tier\'s title once, and keeps it when standing falls', () => {
    const owned = () => session.toSaveData().cosmetics?.owned;
    earn(49);
    expect(owned()).toBeUndefined();
    earn(1);
    expect(owned()).toEqual(['early']);
    earn(-80);
    earn(80);
    expect(owned()).toEqual(['early']);
  });

  it('gives a title that is newer than the standing on the next change, at the top too', () => {
    factions.owls = faction('owls', { tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50 }] });
    earn(100);
    factions.owls = faction('owls');
    expect(earn(5)).toEqual([]);
    expect(session.toSaveData().cosmetics?.owned).toEqual(['early']);
  });

  it('opens and shuts a quest on both sides of the tier', () => {
    expect(available()).not.toContain('gated');
    expect(session.handleAcceptQuest('gated', 1)).toMatchObject({ success: false, error: 'Needs High with The owls.' });
    earn(49);
    expect(available()).not.toContain('gated');
    earn(1);
    expect(available()).toContain('gated');
    earn(-1);
    expect(available()).not.toContain('gated');
    earn(1);
    expect(session.handleAcceptQuest('gated', 1)).toMatchObject({ success: true });
  });

  it('sees at once that a deploy moved the tier', () => {
    earn(20);
    expect(available()).not.toContain('gated');
    factions.owls = faction('owls', { tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }, { name: 'High', at: 20 }] });
    content.contentEpoch++;
    expect(available()).toContain('gated');
  });

  it('holds back items, cosmetics and the dice table until the tier', () => {
    const tries = () => [session.handleShopBuy('lamp', 1), session.buyCosmetic('moss', 1), session.playDice(1, 'under', 2, () => [6, 6])];
    earn(49);
    expect(JSON.stringify(tries()).match(/Needs High with The owls\./g)).toHaveLength(3);
    expect(session.getGold()).toBeGreaterThanOrEqual(100);
    earn(1);
    expect(JSON.stringify(tries())).not.toContain('Needs High');
    expect(session.toSaveData().cosmetics?.owned).toContain('moss');
    expect(session.toSaveData().character!.inventory.lamp).toBe(1);
  });

  it('holds back a whole shop, but not selling', () => {
    shop = { ...shop, requiredReputation: { factionId: 'owls', tier: 1 }, inventory: [{ itemId: 'lamp', price: 1 }] };
    earn(-1);
    expect(JSON.stringify(session.handleShopBuy('lamp', 1))).toContain('Needs Mid');
    session.addToInventory('lamp', 1);
    expect(session.handleSellItems('lamp', 1)).toBeNull();
    earn(1);
    expect(JSON.stringify(session.handleShopBuy('lamp', 1))).not.toContain('Needs');
  });

  it('holds back the artisan with the whole shop', () => {
    shop = { ...shop, services: [{ recipeId: 'hone', price: 5 }], requiredReputation: HIGH };
    Object.assign(content, { getRecipe: () => ({ id: 'hone', name: 'Hone', durationSeconds: 10, ingredients: [], enhance: { action: 'upgrade', toLevel: 1 } }) });
    earn(49);
    expect(session.handleArtisanOrder('hone', {})).toBe('Needs High with The owls.');
    earn(1);
    expect(JSON.stringify(session.handleArtisanOrder('hone', {}))).not.toContain('Needs');
  });

  it('pays a quest\'s standing as one event, past what kills can reach', () => {
    quests.favour = quest('favour', { rewards: [{ kind: 'reputation', factionId: 'owls', amount: 45 }, { kind: 'reputation', factionId: 'owls', amount: 15 }] });
    expect(session.handleAcceptQuest('favour', 1)).toMatchObject({ success: true });
    session.quests.applyVisit('tile-start', quests);
    expect(session.handleTurnInQuest('favour')).toMatchObject({ success: true });
    expect(standing()).toEqual({ owls: 60, rats: -30 });
    expect(journal()).toContain('+60 standing with The owls (quest reward)');
  });

  it('survives a restart, a faction content lost and a new name', async () => {
    earn(60);
    const saves = pm['store'];
    await pm.saveAll(saves);
    const [saved] = JSON.parse(JSON.stringify(await saves.loadAll()));
    saved.reputation.gone = 7;
    delete factions.rats;
    const again = itemRulesManager(content, ['hero', 'hera']);
    again.restoreFromSaveData([saved]);
    session = again['sessions'].get('hero')!;
    earn(1);
    expect(standing()).toEqual({ owls: 61, rats: -30, gone: 7 });
    expect(again.renamePlayer('hero', 'hera')).toBe('moved');
    expect(again.getSessionByUsername('hera')!.toSaveData().reputation).toEqual({ owls: 61, rats: -30, gone: 7 });
  });

  it('is cleared by a master reset, which leaves the title', () => {
    earn(60);
    pm.masterReset();
    expect(standing()).toBeUndefined();
    expect(available()).not.toContain('gated');
    expect(session.toSaveData().cosmetics?.owned).toEqual(['early']);
  });
});

describe('a saved standing', () => {
  it.each([[undefined], [null], [5], ['x'], [[1]], [{}], [{ a: 'x', b: 1.5, c: null }]])('reads %j as none', (saved) => {
    expect(Reputation.fromSave(saved).toSave()).toBeUndefined();
  });

  it('keeps an odd id as plain data', () => {
    const saved = JSON.parse('{"__proto__": 5, "constructor": 3}');
    expect(JSON.stringify(Reputation.fromSave(saved).toSave())).toContain('"constructor":3');
    expect(Reputation.fromSave({}).standings.constructor).toBeUndefined();
  });
});

describe('standing from a won fight', () => {
  const NOW = Date.parse('2027-01-01T12:00:00Z');
  const HOUR = 3_600_000;
  const iso = (at: number) => new Date(at).toISOString();
  const boss: BossSchedule = {
    id: 'rise', name: 'Rise', description: 'Rises.', tileId: tileId(START.col, START.row), encounterId: 'gnats', schedule: { kind: 'once', startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR) },
  };
  const placements = [3, 4, 5].map(gridPosition => ({ monsterId: 'gnat', gridPosition }));

  async function world({ bosses = [] as BossSchedule[], factions = { owls: faction('owls') } as Record<string, FactionDefinition>, amount = 2 } = {}) {
    const w = await forecastWorld({ defaultEncounter: 'gnats', users: ['alice', 'bob'] });
    const monsters: Record<string, MonsterDefinition> = { ...MONSTERS, gnat: { ...MONSTERS.gnat, ...(bosses.length > 0 && { tier: 'boss' as const }), ...(amount && { reputation: [{ factionId: 'owls', amount }] }) } };
    const encounters = { ...ENCOUNTERS, gnats: { id: 'gnats', name: 'Gnats', type: 'explicit', placements } };
    const map = w.content.getWorld();
    Object.assign(w.content, {
      getWorld: () => ({ ...map, startTile: { col: 0, row: 0 } }),
      getMonster: (id: string) => monsters[id], getAllMonsters: () => monsters, getAllEncounters: () => encounters, getEncounter: (id: string) => encounters[id as 'gnats'],
      getFaction: (id: string) => factions[id], getAllBossSchedules: () => Object.fromEntries(bosses.map(b => [b.id, b])),
    });
    w.contentState.contentEpoch++;
    return w;
  }
  function win(w: ForecastWorld): void {
    const { battleTimer } = w.entry();
    battleTimer.restartBattle();
    for (let i = 0; i < 1000 && !battleTimer.isLive; i++) vi.advanceTimersByTime(10);
    const fight = battleTimer.currentCombat!;
    for (let i = 0; i < 20_000 && !fight.finished; i++) vi.advanceTimersByTime(combatRealStepMs(fight));
    expect(fight.result).toBe('victory');
    vi.advanceTimersByTime(KILL_BEAT_MS);
  }
  const held = (w: ForecastWorld, name: string) => w.pm.getSessionByUsername(name)!.toSaveData().reputation;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('pays every player in the party in full, as one event', async () => {
    const w = await world();
    await joinAlice(w, 'bob', 'Mage');
    const earned = vi.spyOn(w.session, 'earnReputation');
    win(w);
    expect(earned).toHaveBeenCalledTimes(1);
    expect([held(w, 'alice'), held(w, 'bob')]).toEqual([{ owls: 6 }, { owls: 6 }]);
  });

  it('pays nobody for helping with a boss they were already paid for', async () => {
    const w = await world({ bosses: [boss] });
    w.session.claimBoss('rise', NOW - HOUR);
    await joinAlice(w, 'bob', 'Mage');
    win(w);
    expect(w.journal('alice').join()).toContain('helping pays nothing');
    expect([held(w, 'alice'), held(w, 'bob')]).toEqual([undefined, { owls: 6 }]);
  });

  it('changes no save where no monster carries any', async () => {
    const w = await world({ amount: 0 });
    win(w);
    expect(JSON.stringify([w.session.toSaveData(), w.session.getState([])])).not.toContain('reputation');
  });
});
