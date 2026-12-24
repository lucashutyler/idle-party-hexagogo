import { describe, expect, it } from 'vitest';
import type {
  DungeonDefinition,
  NpcDefinition,
  ServerStateMessage,
  ShopSummary,
  WorldMapMeta,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import {
  HIRE_DETAIL,
  QUEST_AVAILABLE_DETAIL,
  QUEST_MAIN_DETAIL,
  QUEST_READY_DETAIL,
  ROOM_ICONS,
  UNKNOWN_DOOR_TEXT,
  actionLabel,
  actionShortLabel,
  compactActions,
  getRoomActions,
  lockTravel,
  questMarks,
  questPipClass,
} from '../src/ui/RoomActions';
import type { QuestMarks, RoomActionLookups } from '../src/ui/RoomActions';

const NPCS: Record<string, NpcDefinition> = {
  mira: { id: 'mira', name: 'Mira', emoji: '🧙', greeting: 'Hi', questIds: ['q1', 'q2'] },
};
const SHOPS: Record<string, ShopSummary> = {
  store: { id: 'store', name: 'General Store', sellsItems: true, hiresHenchmen: false },
  guild: { id: 'guild', name: 'Mercenary Guild', sellsItems: false, hiresHenchmen: true },
  both: { id: 'both', name: 'Outfitters', sellsItems: true, hiresHenchmen: true },
};
const DUNGEONS: Record<string, DungeonDefinition> = {
  caves: { id: 'caves', name: 'Crystal Caves', floors: [] },
};
const TILES: Record<string, WorldTileDefinition> = {
  gate: { id: 'gate', mapId: 'forest', col: 1, row: 1, type: 'plains', zone: 'wood', name: 'Darkwood Gate' },
  nameless: { id: 'nameless', mapId: 'sewers', col: 2, row: 2, type: 'plains', zone: 'sewer', name: '' },
};
const MAPS: WorldMapMeta[] = [
  { id: 'forest', name: 'Darkwood', startTile: { col: 0, row: 0 } },
  { id: 'sewers', name: 'The Sewers', startTile: { col: 0, row: 0 } },
];

function marks(ready: string[] = [], available: string[] = [], main: string[] = []): QuestMarks {
  return { ready: new Set(ready), available: new Set(available), main: new Set(main) };
}

const lookups: RoomActionLookups = {
  getNpc: id => NPCS[id],
  getShop: id => SHOPS[id],
  getDungeon: id => DUNGEONS[id],
  getTileByGuid: id => TILES[id],
  getMaps: () => MAPS,
};

describe('getRoomActions', () => {
  it('returns nothing for an empty room', () => {
    expect(getRoomActions({}, lookups)).toEqual([]);
  });

  it('orders actions npc, shop, dungeon, then one per exit', () => {
    const actions = getRoomActions({
      transitions: [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }],
      dungeonId: 'caves',
      shopId: 'store',
      npcId: 'mira',
    }, lookups);
    expect(actions.map(a => a.kind)).toEqual(['npc', 'shop', 'dungeon', 'travel', 'travel']);
    expect(actions.map(a => a.targetId)).toEqual(['mira', 'store', 'caves', 'gate', 'nameless']);
  });

  it('skips npc, shop and dungeon ids that no longer resolve', () => {
    const actions = getRoomActions({ npcId: 'ghost', shopId: 'gone', dungeonId: 'collapsed' }, lookups);
    expect(actions).toEqual([]);
  });

  it('uses the npc portrait emoji and name', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups);
    expect(npc).toEqual({ kind: 'npc', icon: '🧙', name: 'Mira', targetId: 'mira' });
  });

  it('flags an npc whose quest is ready to turn in', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks(['q2']));
    expect(npc.detail).toBe(QUEST_READY_DETAIL);
    expect(npc.questReady).toBe(true);
    expect(questPipClass(npc)).toBe('quest-ready-pip');
  });

  it('flags an npc with a quest the player can take now', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks([], ['q1']));
    expect(npc.detail).toBe(QUEST_AVAILABLE_DETAIL);
    expect(npc.questAvailable).toBe(true);
    expect(npc.questReady).toBeUndefined();
    expect(questPipClass(npc)).toBe('quest-available-pip');
  });

  it('shows a ready turn-in over a new quest at the same npc', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks(['q2'], ['q1']));
    expect(npc.detail).toBe(QUEST_READY_DETAIL);
    expect(npc.questReady).toBe(true);
    expect(npc.questAvailable).toBeUndefined();
    expect(questPipClass(npc)).toBe('quest-ready-pip');
  });

  it('ignores ready and available quests the npc does not offer', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks(['other'], ['elsewhere']));
    expect(npc.detail).toBeUndefined();
    expect(npc.questReady).toBeUndefined();
    expect(npc.questAvailable).toBeUndefined();
    expect(questPipClass(npc)).toBe('');
  });

  it('marks a shop that sells items with a coin', () => {
    const [shop] = getRoomActions({ shopId: 'store' }, lookups);
    expect(shop).toEqual({ kind: 'shop', icon: ROOM_ICONS.shop, name: 'General Store', targetId: 'store' });
  });

  it('marks a hire-only shop with a handshake', () => {
    const [shop] = getRoomActions({ shopId: 'guild' }, lookups);
    expect(shop.icon).toBe(ROOM_ICONS.hire);
    expect(shop.detail).toBeUndefined();
  });

  it('notes henchmen for hire on a shop that also sells items', () => {
    const [shop] = getRoomActions({ shopId: 'both' }, lookups);
    expect(shop.icon).toBe(ROOM_ICONS.shop);
    expect(shop.detail).toBe(HIRE_DETAIL);
  });

  it('names a dungeon with the key glyph', () => {
    const [dungeon] = getRoomActions({ dungeonId: 'caves' }, lookups);
    expect(dungeon).toEqual({ kind: 'dungeon', icon: ROOM_ICONS.dungeon, name: 'Crystal Caves', targetId: 'caves' });
  });

  it('names an exit after its destination room, then its map, then a generic passage', () => {
    const actions = getRoomActions({
      transitions: [
        { mapId: 'forest', tileId: 'gate' },
        { mapId: 'sewers', tileId: 'nameless' },
        { mapId: 'nowhere', tileId: 'missing' },
      ],
    }, lookups);
    expect(actions.map(a => a.name)).toEqual(['Darkwood Gate', 'The Sewers', 'a passage']);
    expect(actions.every(a => a.icon === ROOM_ICONS.travel)).toBe(true);
  });

  it('gives an exit the level of the monsters behind it, when the world knows it', () => {
    const transitions = [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }];
    const withLevels: RoomActionLookups = {
      ...lookups,
      getRoomLevels: def => (def.id === 'gate' ? [16, 16] : def.id === 'nameless' ? [3, 5] : undefined),
    };
    expect(getRoomActions({ transitions }, withLevels).map(a => a.detail)).toEqual(['Lv 16', 'Lv 3–5']);
    expect(getRoomActions({ transitions }, { ...lookups, getRoomLevels: () => undefined }).map(a => a.detail)).toEqual([undefined, undefined]);
    expect(getRoomActions({ transitions }, lookups).every(a => a.detail === undefined)).toBe(true);
  });

  it('marks an exit whose monsters are far above the party', () => {
    const transitions = [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }];
    const withLevels: RoomActionLookups = {
      ...lookups,
      getRoomLevels: def => (def.id === 'gate' ? [16, 16] : [3, 5]),
      isLevelDanger: ([min]) => min > 10,
    };
    expect(getRoomActions({ transitions }, withLevels).map(a => a.danger)).toEqual([true, undefined]);
    expect(getRoomActions({ transitions }, { ...withLevels, isLevelDanger: undefined }).map(a => a.danger)).toEqual([undefined, undefined]);
  });
});

describe('main-story pips', () => {
  it('gives an npc with a main-story quest to hand out a gold star over the green mark', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks([], ['q1'], ['q1']));
    expect(npc).toMatchObject({ questAvailable: true, questMain: true, detail: QUEST_MAIN_DETAIL });
    expect(questPipClass(npc)).toBe('quest-main-pip');

    const [side] = getRoomActions({ npcId: 'mira' }, lookups, marks([], ['q1'], ['q2']));
    expect(side.questMain).toBeUndefined();
    expect(questPipClass(side)).toBe('quest-available-pip');
  });

  it('still shows a turn-in first', () => {
    const [npc] = getRoomActions({ npcId: 'mira' }, lookups, marks(['q2'], ['q1'], ['q1']));
    expect(npc.questReady).toBe(true);
    expect(questPipClass(npc)).toBe('quest-ready-pip');
  });

  it('counts the main quests and every step of the guide as main', () => {
    const state = {
      availableQuestIds: ['m1', 'side'],
      questGuide: { steps: [{ questId: 'lead', name: 'Lead', status: 'available' }], mainQuestIds: ['m1'] },
    } as unknown as ServerStateMessage;
    expect([...questMarks(state).main].sort()).toEqual(['lead', 'm1']);
    expect(questMarks(null).main.size).toBe(0);
  });
});

describe('waypoints', () => {
  const none = { getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined, getTileByGuid: () => undefined, getMaps: () => [] };

  it('offers one only in a room with a usable waypoint', () => {
    const [action, ...rest] = getRoomActions({ waypoint: { cost: 0 } }, none);
    expect(rest).toEqual([]);
    expect(action).toMatchObject({ kind: 'waypoint', name: 'Waypoint' });
    expect([actionLabel(action), actionShortLabel(action)]).toEqual(['Travel by waypoint', 'Waypoint']);
    expect(getRoomActions({ waypoint: { cost: -1 } }, none)).toEqual([]);
    expect(getRoomActions({}, none)).toEqual([]);
  });
});

it('offers a look around instead of homes in a guild hall, once there is something to see', () => {
  const inHall = { ...lookups, getTileTypeDef: () => ({ guildHall: true }) };
  expect(getRoomActions({ type: 'hall', homePlanIds: ['oak'] }, inHall)).toEqual([]);
  const [look] = getRoomActions({ type: 'hall', homePlanIds: ['oak'] }, { ...inHall, hasHallFloor: () => true });
  expect([look.kind, actionLabel(look), actionShortLabel(look)]).toEqual(['hall', 'Look around', 'Look']);
});

it('offers homes only in a room that has some', () => {
  expect(getRoomActions({ homePlanIds: ['loft'] }, lookups)).toMatchObject([{ kind: 'homes', icon: '🏠', name: 'Homes' }]);
  expect(getRoomActions({ homePlanIds: [] }, lookups)).toEqual([]);
});

it('a world gate goes by one name everywhere', () => {
  const lookups = { getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined, getTileByGuid: () => undefined, getMaps: () => [] };
  const [gate] = getRoomActions({ worldGate: true }, lookups);
  expect(gate).toMatchObject({ kind: 'gate', icon: '🌐' });
  expect([actionLabel(gate), actionShortLabel(gate)]).toEqual(['World gate', 'Gate']);
});

describe('inns', () => {
  const lookups = { getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined, getTileByGuid: () => undefined, getMaps: () => [] };

  it('go by their name, else "Inn", and a malformed one is none', () => {
    const [named] = getRoomActions({ inn: { open: true, name: 'The Lantern' } }, lookups);
    expect(named).toMatchObject({ kind: 'inn', icon: '🛏️', name: 'The Lantern' });
    expect([actionLabel(named), actionShortLabel(named)]).toEqual(['The Lantern', 'Inn']);
    expect(getRoomActions({ inn: { open: true } }, lookups)).toMatchObject([{ name: 'Inn' }]);
    expect(getRoomActions({ inn: { open: false } as never }, lookups)).toEqual([]);
  });
});

describe('actionLabel', () => {
  it('phrases each kind as something to do', () => {
    const actions = getRoomActions({
      npcId: 'mira',
      shopId: 'store',
      dungeonId: 'caves',
      transitions: [{ mapId: 'forest', tileId: 'gate' }],
    }, lookups);
    expect(actions.map(actionLabel)).toEqual([
      'Talk to Mira',
      'General Store',
      'Enter Crystal Caves',
      'Travel to Darkwood Gate',
    ]);
  });
});

describe('exits to rooms the player has not found', () => {
  const room = { transitions: [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }] };

  it('hide the name when the lookups know what is found', () => {
    const actions = getRoomActions(room, { ...lookups, isRoomFound: id => id === 'nameless' });
    expect(actions.map(({ name }) => name)).toEqual([UNKNOWN_DOOR_TEXT, 'The Sewers']);
    expect(actions.map(actionLabel)).toEqual(["Travel to a room you haven't found", 'Travel to The Sewers']);
  });

  it('keep the name without that lookup, as in the party\'s own room', () => {
    expect(getRoomActions(room, lookups).map(({ name }) => name)).toEqual(['Darkwood Gate', 'The Sewers']);
  });
});

describe('compactActions', () => {
  const kinds = (actions: ReturnType<typeof getRoomActions>) => compactActions(actions).shown.map(({ kind, targetId }) => targetId || kind);

  it('shows three, counts the rest and makes one of several exits, an open one first', () => {
    const transitions = [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }];
    const exits = lockTravel(getRoomActions({ transitions }, lookups), { transitions }, link => link.tileId === 'gate');
    expect(kinds(exits)).toEqual(['nameless']);
    expect(compactActions(exits).more).toBe(0);
    const full = getRoomActions({ npcId: 'mira', shopId: 'store', dungeonId: 'caves', waypoint: { cost: 0 }, transitions }, lookups);
    expect(kinds(full)).toEqual(['mira', 'store', 'caves']);
    expect(compactActions(full).more).toBe(2);
    expect(compactActions([])).toEqual({ shown: [], more: 0 });
  });
});

describe('lockTravel', () => {
  const room = {
    npcId: 'mira',
    shopId: 'store',
    transitions: [{ mapId: 'forest', tileId: 'gate' }, { mapId: 'sewers', tileId: 'nameless' }],
  };

  it('marks only the travel actions whose exit is locked, leaving everything else as it was', () => {
    const actions = getRoomActions(room, lookups);
    const checked: string[] = [];
    const locked = lockTravel(actions, room, link => { checked.push(link.tileId); return link.tileId === 'nameless'; });
    expect(checked).toEqual(['gate', 'nameless']);
    expect(locked.map(a => [a.targetId, a.locked ?? false])).toEqual([
      ['mira', false], ['store', false], ['gate', false], ['nameless', true],
    ]);
    expect(locked[0]).toBe(actions[0]);
    expect(actions[3].locked).toBeUndefined();
  });

  it('passes the flag through the labels and keeps the name', () => {
    const [travel] = lockTravel(getRoomActions({ transitions: room.transitions.slice(0, 1) }, lookups), room, () => true);
    expect(travel).toEqual({ kind: 'travel', icon: ROOM_ICONS.travel, name: 'Darkwood Gate', targetId: 'gate', locked: true });
    expect(actionLabel(travel)).toBe('Travel to Darkwood Gate');
  });

  it('leaves a room without exits alone', () => {
    const actions = getRoomActions({ npcId: 'mira' }, lookups);
    expect(lockTravel(actions, {}, () => true)).toBe(actions);
  });
});

describe('questMarks', () => {
  it('collects quests ready to turn in and quests available to accept', () => {
    const state = {
      activeQuests: [
        { questId: 'a', status: 'ready', progress: [], acceptedAt: '' },
        { questId: 'b', status: 'in_progress', progress: [], acceptedAt: '' },
        { questId: 'c', status: 'ready', progress: [], acceptedAt: '' },
      ],
      availableQuestIds: ['d', 'e'],
    } as unknown as ServerStateMessage;
    const { ready, available } = questMarks(state);
    expect([...ready].sort()).toEqual(['a', 'c']);
    expect([...available]).toEqual(['d', 'e']);
  });

  it('is empty without a state or quest fields', () => {
    expect(questMarks().ready.size).toBe(0);
    expect(questMarks(null).available.size).toBe(0);
    expect(questMarks({} as ServerStateMessage).available.size).toBe(0);
  });
});

describe('questPipClass', () => {
  it('marks only npcs with quest news', () => {
    expect(questPipClass({ kind: 'shop', icon: '🪙', name: 'Store', targetId: 's' })).toBe('');
  });
});
