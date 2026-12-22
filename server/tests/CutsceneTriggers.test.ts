import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CutsceneDefinition, CutsceneTrigger, QuestDefinition } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { codexContent, codexManager, codexWorld, fakeSocket, memoryPlayerStore } from './codexFixture.js';
import type { CodexWorld } from './codexFixture.js';
import { HOUR, deployScenes, scene } from './cutsceneFixture.js';
import { wrapGrids } from './testGrids.js';

const NOW = new Date('2026-06-01T12:00:00Z').getTime();

async function setup(scenes: CutsceneDefinition[], opts: { edit?: (world: CodexWorld) => void; names?: string[]; classless?: boolean } = {}) {
  const world = codexWorld();
  opts.edit?.(world);
  const content = codexContent(world);
  const deploy = (...next: CutsceneDefinition[]) => deployScenes(content, () => { content.contentEpoch++; }, ...next);
  deploy(...scenes);
  const names = opts.names ?? ['alice'];
  const { pm, grid, hex } = codexManager(content, names, memoryPlayerStore());
  const sockets = Object.fromEntries(names.map(name => [name, fakeSocket()]));
  for (const name of names) {
    const session = await pm.login(sockets[name], name);
    if (opts.classless) continue;
    session.setClass('Knight');
    pm.applyClassChange(name);
  }
  const alice = pm.getSessionByUsername('alice')!;
  const go = (roomId: string, name = 'alice') => {
    const partyId = pm.getSessionByUsername(name)!.getPartyId()!;
    pm.partyBattles.relocateParty(partyId, hex(roomId), pm.partyBattles.getMapId(partyId)!);
    fight(pm, name);
  };
  const restore = (data: PlayerSaveData) => PlayerSession.fromSaveData(JSON.parse(JSON.stringify(data)), wrapGrids(grid), content);
  return { pm, world, content, deploy, alice, hex, go, restore, sockets };
}

function fight(pm: PlayerManager, name = 'alice'): void {
  pm.partyBattles.restartBattle(pm.getSessionByUsername(name)!.getPartyId()!);
}

const reached = (session: PlayerSession) => Object.keys(session.toSaveData().cutscenes?.reached ?? {});
const waiting = (session: PlayerSession) => session.toSaveData().cutscenes?.pending ?? [];
const next = (session: PlayerSession) => session.getState([]).cutscenes?.next;
const lines = (session: PlayerSession) => session.toSaveData().combatLog.map(line => line.text).filter(text => text.startsWith('New cutscene'));
const watch = (session: PlayerSession) => { const showing = next(session)!; session.ackCutscene(showing.id, showing.at); };
const only = (trigger: CutsceneTrigger, extra: Partial<CutsceneDefinition> = {}) => scene('it', [trigger], extra);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('choosing a class', () => {
  const opening = [scene('any', [{ kind: 'class_chosen' }]), scene('knight', [{ kind: 'class_chosen', className: 'Knight' }]), scene('mage', [{ kind: 'class_chosen', className: 'Mage' }])];

  it('plays the scenes for every class and for that class', async () => {
    const { alice } = await setup(opening);
    expect(waiting(alice)).toEqual(['any', 'knight']);
  });

  it('counts when staff choose it, and not when they change it', async () => {
    const { alice } = await setup(opening, { classless: true });
    alice.forceSetClass('Mage');
    expect(waiting(alice)).toEqual(['any', 'mage']);
    alice.forceSetClass('Knight');
    expect(waiting(alice)).toEqual(['any', 'mage']);
  });

  it('keeps the opening when the first fight brings more scenes than fit', async () => {
    const { alice } = await setup([
      scene('meet', [{ kind: 'meet_monster', monsterId: 'goblin' }]),
      scene('room', [{ kind: 'enter_room', roomId: 'field' }]),
      scene('zone', [{ kind: 'enter_zone', zoneId: 'meadow' }]),
      scene('map', [{ kind: 'enter_map', mapId: 'overworld' }]),
      scene('intro', [{ kind: 'class_chosen' }]),
    ]);
    expect(waiting(alice)).toEqual(['intro', 'map', 'zone']);
    expect(reached(alice)).toEqual(['intro', 'map', 'zone', 'room', 'meet']);
    expect(lines(alice)).toEqual(['New cutscene in your Codex: The room scene.', 'New cutscene in your Codex: The meet scene.']);
  });
});

describe('places', () => {
  it('fires on the first arrival, not when a room is found', async () => {
    const { alice, go } = await setup([only({ kind: 'enter_room', roomId: 'mill' })]);
    expect(alice.isTileIdUnlocked('mill')).toBe(true);
    expect(reached(alice)).toEqual([]);
    go('mill');
    expect(waiting(alice)).toEqual(['it']);
  });

  it('gives one moment for a hundred fights in one room, also to a scene that repeats', async () => {
    const { alice, pm, go } = await setup([only({ kind: 'enter_room', roomId: 'mill' }, { repeat: { everyMinutes: 60 } })]);
    const moments = vi.spyOn(alice, 'cutsceneMoment');
    go('mill');
    watch(alice);
    for (let i = 0; i < 100; i++) {
      vi.setSystemTime(NOW + i * HOUR);
      fight(pm);
    }
    expect(moments.mock.calls.filter(([kind]) => kind === 'enter_room')).toHaveLength(1);
    expect(waiting(alice)).toEqual([]);
    go('field');
    go('mill');
    expect(waiting(alice)).toEqual(['it']);
  });

  it('gives nobody a scene for the room, zone or map they stand in when it is deployed', async () => {
    const { alice, pm, deploy, go } = await setup([]);
    const repeat = { repeat: { everyMinutes: 60 } };
    deploy(scene('room', [{ kind: 'enter_room', roomId: 'field' }], repeat), scene('zone', [{ kind: 'enter_zone', zoneId: 'meadow' }], repeat),
      scene('map', [{ kind: 'enter_map', mapId: 'overworld' }], repeat), scene('once', [{ kind: 'enter_zone', zoneId: 'meadow' }]));
    fight(pm);
    go('mill');
    expect(reached(alice)).toEqual([]);
  });

  it('does not take a renamed zone for an arrival', async () => {
    const { alice, deploy, pm, hex, go } = await setup([]);
    deploy(only({ kind: 'enter_zone', zoneId: 'newmeadow' }, { repeat: { everyMinutes: 60 } }));
    for (const id of ['field', 'mill']) (hex(id) as { zone: string }).zone = 'newmeadow';
    fight(pm);
    go('mill');
    expect(reached(alice)).toEqual([]);
  });

  it('plays a zone\'s first scene once, whichever of its rooms comes first', async () => {
    const { alice, go } = await setup([only({ kind: 'enter_zone', zoneId: 'pines' })]);
    go('mill');
    expect(reached(alice)).toEqual([]);
    go('ridge');
    expect(waiting(alice)).toEqual(['it']);
  });

  it('gives every member theirs, offline ones too, and an ack is only the acker\'s', async () => {
    const { pm, alice, go, sockets } = await setup([only({ kind: 'enter_room', roomId: 'mill' })], { names: ['alice', 'bob'] });
    pm.friends.sendRequest('alice', 'bob');
    pm.friends.acceptRequest('bob', 'alice');
    expect(pm.inviteToParty('alice', 'bob') ?? pm.acceptPartyInvite('bob', alice.getPartyId()!)).toBeNull();
    const bob = pm.getSessionByUsername('bob')!;
    pm.removeConnection(sockets.bob);
    go('mill');
    expect([waiting(alice), waiting(bob)]).toEqual([['it'], ['it']]);
    watch(alice);
    expect([waiting(alice), waiting(bob)]).toEqual([[], ['it']]);
  });
});

describe('older saves', () => {
  const older = (session: PlayerSession, extra: Partial<PlayerSaveData> = {}): PlayerSaveData => {
    const { unenteredRoomIds: _unentered, cutscenes: _cutscenes, ...rest } = session.toSaveData();
    return { ...rest, ...extra };
  };
  const stand = (session: PlayerSession, roomId: string, zoneId = 'meadow') => session.enterPlace({ roomId, zoneId, mapId: 'overworld' });

  it('round-trips the rooms never entered, and drops ids that are not found rooms', async () => {
    const { alice, restore } = await setup([]);
    const save = alice.toSaveData();
    expect(save.unenteredRoomIds).toEqual(expect.arrayContaining(['mill']));
    expect(save.unenteredRoomIds).not.toContain('field');
    expect(restore(save).toSaveData().unenteredRoomIds).toEqual(save.unenteredRoomIds);
    expect(restore({ ...save, unenteredRoomIds: ['mill', 'ghost', 5 as never] }).toSaveData().unenteredRoomIds).toEqual(['mill']);
    expect(restore({ ...save, unenteredRoomIds: [] }).toSaveData().unenteredRoomIds).toEqual([]);
  });

  it('works out once which found rooms were never won in, on every map but the current room', async () => {
    const { alice, restore } = await setup([]);
    const restored = restore(older(alice, { unlockedKeys: ['field', 'mill', 'gate'] }));
    // field borders only found rooms; mill still has the unfound den beside it.
    expect(restored.toSaveData().unenteredRoomIds).toEqual(['mill']);
    expect(restore(older(alice, { unlockedKeys: ['field', 'mill', 'gate'], position: { col: 1, row: 0 } })).toSaveData().unenteredRoomIds).toEqual([]);
  });

  it('still gives a veteran the scene of a zone they only saw the edge of', async () => {
    const { alice, restore, deploy } = await setup([], { edit: world => { world.tiles.find(t => t.id === 'mill')!.zone = 'pines'; world.tiles.find(t => t.id === 'den')!.zone = 'pines'; } });
    deploy(scene('new', [{ kind: 'enter_zone', zoneId: 'pines' }]), scene('home', [{ kind: 'enter_zone', zoneId: 'meadow' }]));
    const veteran = restore(older(alice, { unlockedKeys: ['field', 'mill', 'gate'] }));
    stand(veteran, 'gate');
    expect(reached(veteran)).toEqual([]);
    stand(veteran, 'mill', 'pines');
    expect(reached(veteran)).toEqual(['new']);
  });

  it('gives a veteran nothing for monsters, items, dungeons and quests on record', async () => {
    const { alice, restore, deploy } = await setup([]);
    alice.addToInventory('rope', 1);
    alice.markDungeonCleared('damp_cave');
    alice.recordKills([{ id: 'goblin', name: 'Goblin' }]);
    const veteran = restore(older(alice, { completedQuests: [{ questId: 'delivery', completedAt: '2026-01-01T00:00:00.000Z' } as never] }));
    deploy(
      scene('meet', [{ kind: 'meet_monster', monsterId: 'goblin' }]), scene('kill', [{ kind: 'kill_monster', monsterId: 'goblin' }]),
      scene('item', [{ kind: 'get_item', itemId: 'rope' }]), scene('floor1', [{ kind: 'dungeon_floor', dungeonId: 'damp_cave', floor: 1 }]),
      scene('floor2', [{ kind: 'dungeon_floor', dungeonId: 'damp_cave', floor: 2 }]), scene('quest', [{ kind: 'quest_accepted', questId: 'delivery' }]),
    );
    veteran.getCurrentTile = alice.getCurrentTile;
    veteran.noteCodexFight([{ id: 'goblin', name: 'Goblin' }], { kind: 'room' });
    veteran.recordKills([{ id: 'goblin', name: 'Goblin' }]);
    veteran.addToInventory('rope', 1);
    veteran.noteDungeonFloor('damp_cave', 1);
    veteran.noteDungeonFloor('damp_cave', 2);
    veteran.handleAcceptQuest('delivery', 1);
    expect(reached(veteran)).toEqual([]);
  });
});

describe('people, quests and items', () => {
  it('plays an NPC\'s scene only for the one in the room', async () => {
    const { alice, pm, go } = await setup([only({ kind: 'npc_talk', npcId: 'miller' })]);
    expect(pm.handleNpcTalked('alice', 'stranger')).toBe(false);
    go('mill');
    expect(pm.handleNpcTalked('alice', 'miller')).toBe(false);
    go('field');
    expect(pm.handleNpcTalked('alice', 'miller')).toBe(true);
    expect(pm.handleNpcTalked('alice', 'miller')).toBe(false);
    expect(waiting(alice)).toEqual(['it']);
  });

  const questScenes = [
    scene('done', [{ kind: 'quest_turned_in', questId: 'delivery' }]), scene('ready', [{ kind: 'quest_ready', questId: 'delivery' }]),
    scene('taken', [{ kind: 'quest_accepted', questId: 'delivery' }]), scene('sword', [{ kind: 'get_item', itemId: 'sword' }]),
  ];
  const change = (extra: Partial<QuestDefinition>) => (world: CodexWorld) => {
    world.quests.delivery = { ...world.quests.delivery, ...extra };
  };

  it('tells a quest in order, also when it is ready at once', async () => {
    const { alice } = await setup(questScenes, { edit: change({ objectives: [{ kind: 'visit', tileId: 'field' }] }) });
    expect(alice.handleAcceptQuest('delivery', 1)).toEqual({ success: true });
    expect(waiting(alice)).toEqual(['taken', 'ready']);
    watch(alice);
    watch(alice);
    expect(alice.handleTurnInQuest('delivery')).toEqual({ success: true });
    expect(waiting(alice)).toEqual(['sword', 'done']);
  });

  it('names the scene in the very state that finishes a quest', async () => {
    const { alice } = await setup([questScenes[1]], { edit: change({ objectives: [{ kind: 'collect', itemId: 'rope', count: 1 }] }) });
    alice.addToInventory('rope', 1);
    alice.handleAcceptQuest('delivery', 1);
    expect(waiting(alice)).toEqual([]);
    const state = alice.getState([]);
    expect(state.cutscenes?.next?.id).toBe('ready');
    expect(state.character!.codexVersion).toBe(alice.getState([]).character!.codexVersion);
  });

  it('pays the same with and without scenes', async () => {
    const pay = async (scenes: CutsceneDefinition[]) => {
      const { alice } = await setup(scenes, {
        edit: change({ objectives: [{ kind: 'visit', tileId: 'field' }], rewards: [{ kind: 'xp', amount: 100_000 }, { kind: 'gold', amount: 3 }, { kind: 'item', itemId: 'sword', quantity: 1 }] }),
      });
      alice.handleAcceptQuest('delivery', 1);
      alice.handleTurnInQuest('delivery');
      return { session: alice, character: alice.toSaveData().character };
    };
    const plain = await pay([]);
    const told = await pay([...questScenes, scene('level', [{ kind: 'reach_level', level: 2 }])]);
    expect(told.character).toEqual(plain.character);
    expect(plain.character!.level).toBeGreaterThan(2);
    expect(reached(told.session)).toEqual(expect.arrayContaining(['level', 'sword', 'done']));
    expect(plain.session.toSaveData().cutscenes).toBeUndefined();
  });

  it('plays the scene of every level crossed', async () => {
    const { alice } = await setup([scene('three', [{ kind: 'reach_level', level: 3 }]), scene('two', [{ kind: 'reach_level', level: 2 }]), scene('far', [{ kind: 'reach_level', level: 900 }])]);
    alice.grantXp(100_000);
    expect(waiting(alice)).toEqual(['two', 'three']);
  });

  it.each<[string, (session: PlayerSession) => void]>([
    ['a gift or trade', s => s.addToInventory('rope', 1)],
    ['a shop or quest', s => s.addOneToInventory('rope')],
    ['a dungeon reward', s => s.grantRewardItem('rope')],
  ])('plays an item\'s scene when it comes from %s', async (_from, give) => {
    const { alice } = await setup([only({ kind: 'get_item', itemId: 'rope' })]);
    give(alice);
    expect(waiting(alice)).toEqual(['it']);
    watch(alice);
    give(alice);
    expect(waiting(alice)).toEqual([]);
  });
});

describe('monsters', () => {
  it('plays the meeting at the fight\'s start and the kill at the win', async () => {
    const { alice } = await setup([scene('kill', [{ kind: 'kill_monster', monsterId: 'wolf' }]), scene('meet', [{ kind: 'meet_monster', monsterId: 'wolf' }])]);
    alice.noteCodexFight([{ id: 'wolf', name: 'Wolf' }, { id: 'wolf', name: 'Wolf' }], { kind: 'room' });
    expect(waiting(alice)).toEqual(['meet']);
    alice.recordKills([{ id: 'wolf', name: 'Wolf' }]);
    expect(waiting(alice)).toEqual(['meet', 'kill']);
  });

  const WOLF = [{ id: 'wolf', name: 'Wolf' }];
  const repeat = { repeat: { everyMinutes: 60 } };
  const elsewhere: CutsceneTrigger = { kind: 'enter_room', roomId: 'mill' };

  it('never repeats a scene for a player who keeps fighting the same monster', async () => {
    const { alice, deploy } = await setup([]);
    const fightWolf = () => {
      alice.noteCodexFight(WOLF, { kind: 'room' });
      alice.recordKills(WOLF);
    };
    fightWolf();
    deploy(scene('meet', [{ kind: 'meet_monster', monsterId: 'wolf' }, elsewhere], repeat), scene('kill', [{ kind: 'kill_monster', monsterId: 'wolf' }, elsewhere], repeat));
    for (let hour = 0; hour < 8; hour++) {
      vi.setSystemTime(NOW + hour * HOUR);
      fightWolf();
    }
    expect(reached(alice)).toEqual([]);
  });

  it('still brings a repeating scene back for the first win, once', async () => {
    const { alice, go } = await setup([scene('it', [{ kind: 'kill_monster', monsterId: 'wolf' }, elsewhere], repeat)]);
    go('mill');
    watch(alice);
    vi.setSystemTime(NOW + HOUR);
    alice.recordKills(WOLF);
    expect(waiting(alice)).toEqual(['it']);
    watch(alice);
    vi.setSystemTime(NOW + 2 * HOUR);
    alice.recordKills(WOLF);
    expect(waiting(alice)).toEqual([]);
  });
});

describe('the scenes waiting', () => {
  it('repeats for a player who is there, never for one who is away', async () => {
    const { alice, go } = await setup([only({ kind: 'enter_room', roomId: 'mill' }, { repeat: { everyMinutes: 60 } })]);
    go('mill');
    watch(alice);
    vi.setSystemTime(NOW + HOUR);
    go('field');
    alice.beginAway();
    go('mill');
    expect(waiting(alice)).toEqual([]);
    go('field');
    alice.endAway();
    go('mill');
    expect(waiting(alice)).toEqual(['it']);
  });

  it('lets the next one play once a scene ran with nobody there', async () => {
    const { alice, pm, sockets } = await setup([scene('three', [{ kind: 'reach_level', level: 3 }]), scene('two', [{ kind: 'reach_level', level: 2 }])]);
    alice.grantXp(100_000);
    const { id, at } = next(alice)!;
    expect(id).toBe('two');
    expect(pm.handleLeaveCutscene('alice', 'two', at - 1)).toBe(false);
    expect(pm.handleLeaveCutscene('alice', 'two', at)).toBe(true);
    expect(pm.handleLeaveCutscene('alice', 'two', at)).toBe(false);
    expect(next(alice)?.id).toBe('three');
    expect(alice.buildCodex().cutscenes!.map(entry => entry.watched)).toEqual([false, false]);
    expect(lines(alice)).toEqual(['New cutscene in your Codex: The two scene.']);
    expect(sockets.alice.send.mock.calls.filter(([data]) => String(data).includes('cutscene_watched'))).toEqual([]);
    expect(pm.handleAckCutscene('alice', 'two', at)).toBe(true);
  });

  it('writes to the journal instead when scenes don\'t play on their own', async () => {
    const { alice, pm, go } = await setup([only({ kind: 'enter_room', roomId: 'mill' }, { repeat: { everyMinutes: 60 } })]);
    pm.handleSetCutsceneAutoplay('alice', false);
    expect(alice.getState([]).cutscenes).toEqual({ autoPlay: false });
    for (const hour of [0, 1, 2]) {
      vi.setSystemTime(NOW + hour * HOUR);
      go('mill');
      go('field');
    }
    expect(waiting(alice)).toEqual([]);
    expect(lines(alice)).toEqual(['New cutscene in your Codex: The it scene.']);
    expect(alice.toSaveData().combatLog.find(line => line.text.startsWith('New cutscene'))!.codex).toEqual({ kind: 'cutscene', id: 'it' });
  });

  it('says so when one waited too long or the queue is emptied', async () => {
    const { alice, go } = await setup([only({ kind: 'enter_room', roomId: 'mill' }), scene('level', [{ kind: 'reach_level', level: 2 }])]);
    go('mill');
    vi.setSystemTime(NOW + 8 * 24 * HOUR);
    expect(next(alice)).toBeUndefined();
    expect(lines(alice)).toEqual(['New cutscene in your Codex: The it scene.']);
    alice.grantXp(100_000);
    alice.setCutsceneAutoplay(false);
    expect(lines(alice)).toEqual(['New cutscene in your Codex: The it scene.', 'New cutscene in your Codex: The level scene.']);
  });

  it('survives a restart with the room the player stands in', async () => {
    const { alice, go, restore } = await setup([only({ kind: 'enter_room', roomId: 'mill' }, { repeat: { everyMinutes: 60 } })]);
    go('mill');
    const save = { ...alice.toSaveData(), position: { col: 1, row: 0 } };
    const restored = restore(save);
    expect(next(restored)).toEqual(next(alice));
    watch(restored);
    vi.setSystemTime(NOW + HOUR);
    restored.enterPlace({ roomId: 'mill', zoneId: 'meadow', mapId: 'overworld' });
    expect(waiting(restored)).toEqual([]);
  });

  it('after a master reset plays again what can happen again, and keeps the rest in the Codex', async () => {
    const { alice, pm, go } = await setup([
      scene('intro', [{ kind: 'class_chosen' }]), scene('quest', [{ kind: 'quest_accepted', questId: 'delivery' }]),
      scene('mixed', [{ kind: 'quest_accepted', questId: 'delivery' }, { kind: 'enter_room', roomId: 'mill' }]),
      scene('mill', [{ kind: 'enter_room', roomId: 'mill' }]),
    ]);
    alice.handleAcceptQuest('delivery', 1);
    go('mill');
    watch(alice);
    pm.masterReset();
    expect(reached(alice)).toEqual(['intro', 'quest']);
    expect(waiting(alice)).toEqual(['quest']);
    expect(alice.buildCodex().cutscenes!.map(entry => entry.id).sort()).toEqual(['intro', 'quest']);
    go('mill');
    expect(waiting(alice)).toEqual(['quest', 'mixed', 'mill']);
  });
});

describe('what the player is told', () => {
  it('never tells an unreached scene from one that does not exist', async () => {
    const secret = scene('secret', [{ kind: 'get_item', itemId: 'crown' }]);
    const { alice, pm, deploy, go } = await setup([secret, only({ kind: 'enter_room', roomId: 'mill' })]);
    go('mill');
    const answer = (id: string) => ({ ...pm.buildCutscene('alice', id)!, cutsceneId: '' });
    expect(answer('secret')).toEqual({ type: 'cutscene', cutsceneId: '', scene: null });
    expect(answer('nothing')).toEqual(answer('secret'));
    expect(answer('__proto__')).toEqual(answer('secret'));

    const script = pm.buildCutscene('alice', 'it')!.scene!;
    expect(Object.keys(script).sort()).toEqual(['cast', 'id', 'name', 'steps']);
    const seen = JSON.stringify([pm.buildWholeState('alice'), alice.buildCodex(), script]);
    expect(seen).not.toContain('secret');
    expect(seen).not.toContain('enter_room');
    expect(alice.buildCodex().cutscenes).toEqual([{ id: 'it', name: 'The it scene', at: NOW, watched: false }]);

    deploy(secret);
    expect(answer('it')).toEqual(answer('secret'));
    expect(alice.getState([]).cutscenes).toBeUndefined();
    expect(alice.buildCodex()).not.toHaveProperty('cutscenes');
  });

  it('answers nobody without a session', async () => {
    const { pm } = await setup([]);
    expect(pm.buildCutscene('stranger', 'it')).toBeNull();
  });

  it('tells every tab a scene was watched, once, and moves the Codex marker', async () => {
    const { alice, pm, go, sockets } = await setup([only({ kind: 'enter_room', roomId: 'mill' })]);
    const marker = () => alice.getState([]).character!.codexVersion;
    const before = marker();
    go('mill');
    const { at } = next(alice)!;
    const queued = marker();
    expect(queued).not.toBe(before);
    const second = fakeSocket();
    await pm.login(second, 'alice');
    const told = (ws = sockets.alice) => ws.send.mock.calls.map(([data]) => JSON.parse(data as string)).filter(msg => msg.type === 'cutscene_watched');

    expect(pm.handleAckCutscene('alice', 'it', at - 1)).toBe(false);
    expect(told()).toEqual([]);
    expect(pm.handleAckCutscene('alice', 'it', at)).toBe(true);
    expect(pm.handleAckCutscene('alice', 'it', at)).toBe(false);
    expect([told(), told(second)]).toEqual(Array(2).fill([{ type: 'cutscene_watched', cutsceneId: 'it', at }]));
    expect(pm.handleAckCutscene('alice', 'it', at, second as never)).toBe(false);
    expect([told().length, told(second).length]).toEqual([1, 2]);
    expect(marker()).not.toBe(queued);
  });
});
