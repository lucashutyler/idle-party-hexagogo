import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoreDefinition, LoreTrigger, QuestDefinition } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { codexContent, codexManager, codexWorld, fakeSocket } from './codexFixture.js';
import type { CodexWorld } from './codexFixture.js';
import { wrapGrids } from './testGrids.js';

const page = (id: string, ...triggers: LoreTrigger[]): LoreDefinition => ({ id, title: `The ${id} page`, text: `All about ${id}.`, triggers });

async function setup(pages: LoreDefinition[], edit: (world: CodexWorld) => void = () => {}) {
  const world = codexWorld();
  edit(world);
  const content = codexContent(world);
  const deploy = (...next: LoreDefinition[]) => {
    Object.assign(content, { getAllLore: () => Object.fromEntries(next.map(entry => [entry.id, entry])) });
    content.contentEpoch++;
  };
  deploy(...pages);
  const { pm, grid, hex } = codexManager(content, ['alice']);
  const alice = await pm.login(fakeSocket(), 'alice');
  alice.setClass('Knight');
  pm.applyClassChange('alice');
  const restore = (data: PlayerSaveData) => PlayerSession.fromSaveData(JSON.parse(JSON.stringify(data)), wrapGrids(grid), content);
  return { pm, alice, hex, deploy, restore };
}

const found = (session: PlayerSession) => (session.buildCodex().lore ?? []).map(entry => entry.id);
const lines = (session: PlayerSession) => session.toSaveData().combatLog.filter(line => line.codex?.kind === 'lore');
const kill = (session: PlayerSession, id: string, times = 1) => session.recordKills(Array.from({ length: times }, () => ({ id, name: id })) as never);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z') });
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('finding a page by playing', () => {
  it('happens when a room is found, before standing in it', async () => {
    const { alice, hex } = await setup([page('far', { kind: 'room', roomId: 'ridge' })]);
    expect(found(alice)).toEqual([]);
    alice.forceUnlockTileArea(hex('ridge'));
    expect(found(alice)).toEqual(['far']);
    expect(lines(alice)).toMatchObject([{ text: 'New in your Codex: The far page.', type: 'codex', codex: { kind: 'lore', id: 'far' } }]);
  });

  it('happens for the neighbours a won fight uncovers', async () => {
    const { alice, hex } = await setup([page('den', { kind: 'room', roomId: 'den' })]);
    expect(found(alice)).toEqual([]);
    alice.handleVictory({ xp: 0, gold: 0, items: [] }, hex('mill'));
    expect(found(alice)).toEqual(['den']);
    expect(lines(alice)).toHaveLength(1);
  });

  it('happens on meeting a monster, or on the kill that reaches the number', async () => {
    const { alice } = await setup([page('met', { kind: 'monster', monsterId: 'toad' }), page('slain', { kind: 'monster', monsterId: 'toad', kills: 3 })]);
    alice.noteCodexFight([{ id: 'toad', name: 'Toad' }], { encounterId: 'toads' } as never);
    expect(found(alice)).toEqual(['met']);
    kill(alice, 'toad', 2);
    expect(found(alice)).toEqual(['met']);
    kill(alice, 'toad');
    expect(found(alice)).toEqual(['met', 'slain']);
    kill(alice, 'toad', 5);
    expect(lines(alice).map(line => line.codex?.id)).toEqual(['met', 'slain']);
  });

  it('happens when an item reaches the bags', async () => {
    const { alice } = await setup([page('gem', { kind: 'item', itemId: 'gem' })]);
    alice.addToInventory('gem', 1);
    alice.addToInventory('gem', 1);
    expect(found(alice)).toEqual(['gem']);
    expect(lines(alice)).toHaveLength(1);
  });

  it('happens on turning a quest in, not on finishing its tasks', async () => {
    const quest: QuestDefinition = { id: 'delivery', name: 'Mill Delivery', description: '', scope: 'solo', objectives: [{ kind: 'visit', tileId: 'field' }], rewards: [] };
    const { alice } = await setup([page('done', { kind: 'quest', questId: 'delivery' })], world => { world.quests.delivery = quest; });
    expect(alice.handleAcceptQuest('delivery', 1)).toMatchObject({ success: true });
    expect(alice.quests.getProgress('delivery')?.status).toBe('ready');
    expect(found(alice)).toEqual([]);
    expect(alice.handleTurnInQuest('delivery')).toMatchObject({ success: true });
    expect(found(alice)).toEqual(['done']);
    expect(lines(alice)).toHaveLength(1);
  });

  it('happens on clearing a dungeon, once for a page with several ways', async () => {
    const { alice } = await setup([page('cave', { kind: 'dungeon', dungeonId: 'damp_cave' }, { kind: 'item', itemId: 'gem' })]);
    alice.markDungeonCleared('damp_cave');
    expect(found(alice)).toEqual(['cave']);
    alice.addToInventory('gem', 1);
    expect(found(alice)).toEqual(['cave']);
    expect(lines(alice)).toHaveLength(1);
  });

  it('moves the Codex marker and joins the recent list', async () => {
    const { alice } = await setup([page('slain', { kind: 'monster', monsterId: 'toad', kills: 1 })]);
    const before = alice.getState([]).character?.codexVersion;
    kill(alice, 'toad');
    expect(alice.getState([]).character?.codexVersion).not.toBe(before);
    expect(alice.buildCodex().recent[0]).toEqual({ kind: 'lore', id: 'slain' });
  });
});

describe('the first thing done after a content edit', () => {
  const quest: QuestDefinition = {
    id: 'delivery', name: 'Mill Delivery', description: '', scope: 'solo', objectives: [{ kind: 'visit', tileId: 'field' }], rewards: [{ kind: 'item', itemId: 'gem', quantity: 1 }],
  };

  it.each<[string, LoreTrigger[], (session: PlayerSession, hex: Awaited<ReturnType<typeof setup>>['hex']) => unknown]>([
    ['a kill', [{ kind: 'monster', monsterId: 'toad', kills: 1 }], alice => kill(alice, 'toad')],
    ['a kill of two kinds', [{ kind: 'monster', monsterId: 'toad', kills: 1 }, { kind: 'monster', monsterId: 'wisp', kills: 1 }],
      alice => alice.recordKills([{ id: 'toad', name: 'Toad' }, { id: 'wisp', name: 'Wisp' }] as never)],
    ['meeting two monsters', [{ kind: 'monster', monsterId: 'toad' }, { kind: 'monster', monsterId: 'wisp' }],
      alice => alice.noteCodexFight([{ id: 'toad', name: 'Toad' }, { id: 'wisp', name: 'Wisp' }], { encounterId: 'toads' } as never)],
    ['an item', [{ kind: 'item', itemId: 'gem' }], alice => alice.addToInventory('gem', 1)],
    ['a dungeon', [{ kind: 'dungeon', dungeonId: 'damp_cave' }], alice => alice.markDungeonCleared('damp_cave')],
    ['a room a fight uncovers', [{ kind: 'room', roomId: 'den' }], (alice, hex) => alice.handleVictory({ xp: 0, gold: 0, items: [] }, hex('mill'))],
    ['a room a deploy moves them to', [{ kind: 'room', roomId: 'ridge' }], (alice, hex) => alice.forceUnlockTileArea(hex('ridge'))],
    ['a quest that gives an item', [{ kind: 'item', itemId: 'gem' }, { kind: 'quest', questId: 'delivery' }], alice => alice.handleTurnInQuest('delivery')],
  ])('still gets its line: %s', async (_name, triggers, act) => {
    const pages = triggers.map((trigger, i) => page(`p${i}`, trigger));
    const { alice, hex, deploy } = await setup(pages, world => { world.quests.delivery = quest; });
    alice.handleAcceptQuest('delivery', 1);
    expect(found(alice)).toEqual([]);
    deploy(...pages);
    act(alice, hex);
    expect(lines(alice).map(line => line.codex?.id).sort()).toEqual(pages.map(entry => entry.id));
    expect(found(alice).sort()).toEqual(pages.map(entry => entry.id));
  });

  it('adds what was earned before the edit without one', async () => {
    const { alice, deploy } = await setup([]);
    kill(alice, 'toad');
    deploy(page('old', { kind: 'monster', monsterId: 'toad', kills: 1 }), page('new', { kind: 'monster', monsterId: 'toad', kills: 2 }));
    kill(alice, 'toad');
    expect(found(alice)).toEqual(['old', 'new']);
    expect(lines(alice).map(line => line.codex?.id)).toEqual(['new']);
  });
});

describe('what a player did before the page was there', () => {
  it('counts as soon as the page is live, without a line', async () => {
    const { alice, deploy } = await setup([]);
    kill(alice, 'toad', 4);
    alice.addToInventory('gem', 1);
    alice.markDungeonCleared('damp_cave');
    deploy(
      page('slain', { kind: 'monster', monsterId: 'toad', kills: 4 }), page('more', { kind: 'monster', monsterId: 'toad', kills: 5 }), page('gem', { kind: 'item', itemId: 'gem' }),
      page('cave', { kind: 'dungeon', dungeonId: 'damp_cave' }), page('home', { kind: 'room', roomId: 'field' }), page('far', { kind: 'room', roomId: 'ridge' }),
    );
    expect(found(alice)).toEqual(['slain', 'gem', 'cave', 'home']);
    expect(lines(alice)).toEqual([]);
    expect(alice.buildCodex().recent.some(ref => ref.kind === 'lore')).toBe(false);
  });

  it('counts for a player restored from a save, and for one starting out', async () => {
    const { alice, deploy, restore } = await setup([]);
    kill(alice, 'toad');
    const data = alice.toSaveData();
    deploy(page('slain', { kind: 'monster', monsterId: 'toad', kills: 1 }));
    const restored = restore(data);
    expect(restored.toSaveData().codex?.lore).toEqual(['slain']);
    expect(lines(restored)).toEqual([]);
    const { alice: fresh } = await setup([page('home', { kind: 'room', roomId: 'field' })]);
    expect(fresh.toSaveData().codex?.lore).toEqual(['home']);
    expect(lines(fresh)).toEqual([]);
  });
});

describe('a found page', () => {
  const slain = page('slain', { kind: 'monster', monsterId: 'toad', kills: 1 });

  it('survives a save, stays when its triggers change, and comes back after a deletion', async () => {
    const { alice, deploy, restore } = await setup([slain]);
    kill(alice, 'toad');
    const again = restore(alice.toSaveData());
    expect(found(again)).toEqual(['slain']);
    deploy(page('slain', { kind: 'room', roomId: 'ridge' }));
    expect(found(again)).toEqual(['slain']);
    deploy();
    expect(found(again)).toEqual([]);
    expect(again.lorePage('slain')).toBeNull();
    expect(restore(again.toSaveData()).toSaveData().codex?.lore).toEqual(['slain']);
    deploy(slain);
    expect(found(again)).toEqual(['slain']);
  });

  it('is forgotten by a master reset, apart from what still holds', async () => {
    const { alice, hex } = await setup([slain, page('home', { kind: 'room', roomId: 'field' })]);
    kill(alice, 'toad');
    expect(found(alice)).toEqual(['home', 'slain']);
    alice.resetForMasterReset(hex('field'));
    expect(found(alice)).toEqual(['home']);
  });

  it('drops junk from a save', async () => {
    const { alice, restore } = await setup([slain]);
    const data = alice.toSaveData();
    expect(found(restore({ ...data, codex: { lore: ['slain', 'slain', 5, null, ''] } as never }))).toEqual(['slain']);
    expect(found(restore({ ...data, codex: { lore: 'slain' } as never }))).toEqual([]);
  });

  it('is skipped while it is damaged', async () => {
    const { alice, deploy } = await setup([slain]);
    kill(alice, 'toad');
    deploy({ id: 'slain', title: 'Half a page' } as LoreDefinition, { id: 'other', triggers: [null] } as never);
    expect(found(alice)).toEqual([]);
    expect(alice.lorePage('slain')).toBeNull();
  });
});

describe('asking for a page', () => {
  it('sends the text of a found one, and answers an unfound and an unknown one alike', async () => {
    const { pm, alice } = await setup([page('slain', { kind: 'monster', monsterId: 'toad', kills: 1 }), page('far', { kind: 'room', roomId: 'ridge' })]);
    kill(alice, 'toad');
    expect(pm.buildLorePage('alice', 'slain')).toEqual({ type: 'lore_page', loreId: 'slain', page: { id: 'slain', title: 'The slain page', text: 'All about slain.' } });
    const { loreId: _far, ...unfound } = pm.buildLorePage('alice', 'far')!;
    const { loreId: _none, ...unknown } = pm.buildLorePage('alice', 'nowhere')!;
    expect(unfound).toEqual({ type: 'lore_page', page: null });
    expect(unknown).toEqual(unfound);
    expect(pm.buildLorePage('nobody', 'slain')).toBeNull();
  });
});
