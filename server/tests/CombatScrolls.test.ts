import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMBAT_SCROLL_REFUSAL_TEXT, KILL_BEAT_MS } from '@idle-party-rpg/shared';
import type { DungeonDefinition, ItemDefinition, PartyCombatant, QuestDefinition, SkillDefinition } from '@idle-party-rpg/shared';
import { START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { FakeWs, ForecastWorld, WorldOptions } from './forecastFixture.js';

const SLOW: SkillDefinition = {
  id: 'slow', name: 'Slow Blow', description: '', className: 'Knight', type: 'active', unlockLevel: 1, sortOrder: 0, cooldown: 60, activeEffects: [{ kind: 'damage_percent', damagePercent: 1 }],
};
const ITEMS: Record<string, ItemDefinition> = {
  haste: { id: 'haste', name: 'Haste Scroll', rarity: 'common', combatScroll: { kind: 'reset_skill' } },
  clean: { id: 'clean', name: 'Clean Scroll', rarity: 'common', combatScroll: { kind: 'remove_dot' } },
  hymn: { id: 'hymn', name: 'Hymn', rarity: 'common', classRestriction: ['Bard'], combatScroll: { kind: 'remove_dot' } },
  pelt: { id: 'pelt', name: 'Pelt', rarity: 'common' },
};
const AT_START = `${START.col},${START.row}`;
const DEN: DungeonDefinition = { id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'ogres', weight: 1 }] }] };

async function scrollWorld(opts: WorldOptions = { defaultEncounter: 'warlord_court' }) {
  const w = await forecastWorld(opts);
  Object.assign(w.content, { getItem: (id: string) => ITEMS[id], getAllItems: () => ITEMS, itemTable: () => ITEMS });
  w.contentState.contentEpoch++;
  for (const id of Object.keys(ITEMS)) w.session.addToInventory(id, 3);
  w.entry().battleTimer.restartBattle();
  settle(w);
  return w;
}
type World = ForecastWorld;

/** Into a live fight, past its first step, with a charging skill and a poison on everyone. */
function settle(w: World): void {
  const timer = w.entry().battleTimer;
  for (let i = 0; i < 1000 && !(timer.isLive && timer.currentCombat!.tickCount > 0); i++) vi.advanceTimersByTime(20);
  for (const p of timer.currentCombat!.players) {
    p.equippedSkills = [SLOW];
    p.skillCooldowns.slow = 50_000;
    p.dots = [{ sourceUsername: 'x', name: 'venom', label: 'Venom', damagePerTick: 1, ticksRemaining: 50, damageType: 'nature' }];
  }
}

const fighter = (w: World, name = 'alice'): PartyCombatant => w.entry().battleTimer.currentCombat!.players.find(p => p.username === name)!;
const count = (w: World, itemId: string, name = 'alice') => w.pm.getSessionByUsername(name)!.getInventoryCount(itemId);

function read(w: World, itemId: string, { by = 'alice', on = by, battleId = w.entry().battleTimer.battleId, skillId = 'slow' as string | undefined } = {}) {
  return w.pm.handleUseCombatScroll(by, { type: 'use_combat_scroll', battleId, itemId, targetPos: fighter(w, on)?.gridPosition ?? 4, skillId });
}

function refused(w: World, itemId: string, message: string, opts: Parameters<typeof read>[2] = {}): void {
  const by = opts.by ?? 'alice';
  const held = count(w, itemId, by);
  expect(read(w, itemId, opts)).toEqual({ type: 'error', message, code: expect.stringMatching(/item_use_refused|item_protected/) });
  expect(count(w, itemId, by)).toBe(held);
}

const combatOf = (ws: FakeWs) => ws.send.mock.calls.map(([payload]) => JSON.parse(String(payload))).filter(m => m.type === 'combat');

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('using a combat scroll', () => {
  it('helps an ally, takes one copy, and tells the whole party at once', async () => {
    const w = await scrollWorld();
    const bob = await joinAlice(w, 'bob', 'Mage');
    w.entry().battleTimer.restartBattle();
    settle(w);
    bob.send.mockClear();
    w.ws.send.mockClear();
    const noted = vi.spyOn(w.session as unknown as { noteItem: (itemId: string, outcome: string) => void }, 'noteItem');

    expect(read(w, 'haste', { on: 'bob' })).toBeNull();
    expect(fighter(w, 'bob').skillCooldowns.slow).toBe(0);
    expect(fighter(w).skillCooldowns.slow).toBe(50_000);
    expect(count(w, 'haste')).toBe(2);
    expect(noted.mock.calls).toEqual([['haste', 'used']]);
    for (const ws of [bob, w.ws]) {
      const [message] = combatOf(ws);
      expect(message.events).toContainEqual(expect.objectContaining({ kind: 'skill_ready', skillId: 'slow' }));
      expect(message.log).toContain("alice reads a Haste Scroll: bob's Slow Blow is ready!");
      expect(message.snapshot.units.filter((u: { scrollUsed?: true }) => u.scrollUsed)).toHaveLength(1);
    }
    refused(w, 'clean', COMBAT_SCROLL_REFUSAL_TEXT.used);
    expect(w.pm.partyBattles.buildCombatResync(w.partyId)!.snapshot!.units.find(u => u.scrollUsed)).toMatchObject({ name: 'alice' });
  });

  it('gives a player alone one scroll in each fight', async () => {
    const w = await scrollWorld();
    expect(read(w, 'clean')).toBeNull();
    expect(fighter(w).dots).toEqual([]);
    refused(w, 'clean', COMBAT_SCROLL_REFUSAL_TEXT.used);
    w.entry().battleTimer.restartBattle();
    settle(w);
    expect(read(w, 'clean')).toBeNull();
    expect(count(w, 'clean')).toBe(1);
    expect(w.session.toSaveData().character!.inventory.clean).toBe(1);
  });

  it('works on any dungeon floor and against a timed boss, not in an ordinary room', async () => {
    const w = await scrollWorld({ dungeon: { def: DEN, at: AT_START } });
    refused(w, 'clean', COMBAT_SCROLL_REFUSAL_TEXT.easy_fight);
    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    settle(w);
    expect(read(w, 'clean')).toBeNull();
    expect(w.pm.partyBattles.leaveDungeon(w.partyId)).toBe(true);
    settle(w);
    refused(w, 'clean', COMBAT_SCROLL_REFUSAL_TEXT.easy_fight);
    w.pm.partyBattles.setBossLookup(() => ({ schedule: { id: 'b', name: 'B', tileId: tileId(START.col, START.row), encounterId: 'ogres' }, startsAt: 1, endsAt: 2 }) as never);
    expect(w.pm.partyBattles.getBattleState(w.partyId)).not.toHaveProperty('timedBoss');
    w.entry().battleTimer.restartBattle();
    settle(w);
    expect(w.pm.partyBattles.getBattleState(w.partyId)!.timedBoss).toBe(true);
    expect(read(w, 'clean')).toBeNull();
  });

  it('is refused, with the scroll kept, once the fight is decided or replaced', async () => {
    const w = await scrollWorld();
    const old = w.entry().battleTimer.battleId;
    w.entry().battleTimer.restartBattle();
    settle(w);
    refused(w, 'haste', COMBAT_SCROLL_REFUSAL_TEXT.over, { battleId: old });
    const combat = w.entry().battleTimer.currentCombat!;
    for (const m of combat.monsters) m.currentHp = 0;
    for (let i = 0; i < 100 && !combat.finished; i++) vi.advanceTimersByTime(10);
    expect(combat.result).toBe('victory');
    refused(w, 'haste', COMBAT_SCROLL_REFUSAL_TEXT.over);
    vi.advanceTimersByTime(KILL_BEAT_MS);
    refused(w, 'haste', COMBAT_SCROLL_REFUSAL_TEXT.over);
  });

  it('is refused to someone who joined during the fight', async () => {
    const w = await scrollWorld();
    await joinAlice(w, 'bob', 'Mage');
    w.pm.getSessionByUsername('bob')!.addToInventory('clean', 1);
    if (fighter(w, 'bob')) return expect.unreachable('bob should wait for the next fight');
    refused(w, 'clean', COMBAT_SCROLL_REFUSAL_TEXT.not_in_fight, { by: 'bob', on: 'alice' });
  });

  it('checks the item: held, a scroll, the class, and not needed for a quest', async () => {
    const w = await scrollWorld();
    refused(w, 'pelt', 'Pelt is not a combat scroll.');
    refused(w, 'hymn', 'Only Bard can use Hymn.');
    for (const itemId of ['nothing', '__proto__', 'constructor']) expect(read(w, itemId)).toMatchObject({ message: "You don't have that scroll." });
    const quest = { id: 'q', name: 'Q', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'clean', count: 1 }], rewards: [] } as QuestDefinition;
    Object.assign(w.content, { getAllQuests: () => ({ q: quest }), getQuestCatalog: () => ({ q: quest }), getQuest: () => quest, getNpcQuestIds: () => ['q'] });
    w.contentState.contentEpoch++;
    refused(w, 'clean', 'Clean Scroll is needed for a quest.');
    w.session.removeFromInventory('haste', 3);
    refused(w, 'haste', "You don't have that scroll.");
    expect(w.pm.handleUseCombatScroll('nobody', { type: 'use_combat_scroll', battleId: 1, itemId: 'haste', targetPos: 4 })).toMatchObject({ message: COMBAT_SCROLL_REFUSAL_TEXT.not_in_fight });
  });
});

it('sends the same combat messages as ever in a fight without scrolls', async () => {
  const w = await scrollWorld();
  w.ws.send.mockClear();
  vi.advanceTimersByTime(5000);
  expect(combatOf(w.ws).length).toBeGreaterThan(3);
  expect(JSON.stringify(combatOf(w.ws))).not.toMatch(/scrollUsed|skill_ready/);
});
