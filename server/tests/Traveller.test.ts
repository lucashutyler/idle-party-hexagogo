import { describe, expect, it } from 'vitest';
import { DISPLAY_EQUIP_SLOTS, MAX_ELIXIR_MINUTES, MAX_GOLD, RECALL_COOLDOWN_MS, harvestRoomKey, harvestTypeKey, parseItemKey, runeKey } from '@idle-party-rpg/shared';
import type { MailboxEntry, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { MailboxSystem } from '../src/game/social/MailboxSystem.js';
import { KNOWN_FIELDS, RoomPlaces, layOverGuest, layOverHome, mailOf, packDeparture, packReturn, readTraveller, withoutResetFields } from '../src/worlds/traveller.js';
import type { Reception, Traveller } from '../src/worlds/traveller.js';

const NOW = Date.UTC(2026, 5, 10, 12);
const MINUTE = 60_000;
const VISIT = '3f2b8c1e-0d4a-4c6b-9e7f-1a2b3c4d5e6f';
const NEXT_VISIT = '4f2b8c1e-0d4a-4c6b-9e7f-1a2b3c4d5e6f';
const GATE = { mapId: 'overworld', col: 5, row: 5 };

const COLUMNS = { cave: 1, mine: 2, attic: 3 };
/** Every world has the same rooms under its own ids. */
function world(prefix: string, rooms: (keyof typeof COLUMNS)[] = ['cave', 'mine', 'attic']): Reception & { id: (room: keyof typeof COLUMNS) => string } {
  const id = (room: keyof typeof COLUMNS) => `${prefix}-${room}`;
  const tiles = rooms.map(room => ({ id: id(room), mapId: 'overworld', col: COLUMNS[room], row: 0 }) as WorldTileDefinition);
  return {
    id,
    places: new RoomPlaces(tiles),
    now: NOW,
    content: {
      getTileById: (tileId: string) => tiles.find(tile => tile.id === tileId),
      getTileType: (type: string) => (type === 'forest' ? { id: 'forest' } : undefined),
      getItem: (itemId: string) => (itemId === 'brew' ? { id: 'brew', elixir: { durationMinutes: 30 } } : undefined),
      getAllBossSchedules: () => ({ giant: { id: 'giant' } }),
    } as never,
  };
}
const home = world('home');
const host = world('host');

const rune = (where: { id: typeof home.id }, room: keyof typeof COLUMNS) => runeKey('stone', where.id(room))!;

function character(over: Partial<NonNullable<PlayerSaveData['character']>> = {}): NonNullable<PlayerSaveData['character']> {
  return {
    className: 'Knight', level: 12, xp: 34, gold: 567,
    inventory: { 'vest~u2': 1, ore: 140, [rune(home, 'cave')]: 2 },
    equipment: { ...Object.fromEntries(DISPLAY_EQUIP_SLOTS.map(slot => [slot, null])), chest: 'plate~u1' },
    skillLoadout: { unlockedSkills: ['bash'], equippedSkills: ['bash', null], actionOrder: ['bash'] },
    craftLevel: 4, craftXp: 5, ...over,
  };
}

/** Typed so a new field fails to compile until this test fills it too. */
const EVERYTHING: Required<PlayerSaveData> = {
  username: 'Ann', battleCount: 9, combatLog: [{ text: 'hi', type: 'battle', timestamp: 1 }] as never, unlockedKeys: ['home-cave'], unenteredRoomIds: ['home-attic'],
  position: { col: 5, row: 5 }, mapId: 'overworld', target: { col: 1, row: 0 }, movementQueue: [{ col: 1, row: 0 }], route: { destinationId: 'home-mine', doors: [] },
  character: character({ skillPoints: 3, stats: { str: 1 }, priorityStat: 'str' }),
  friends: ['Bob'], outgoingFriendRequests: [{ from: 'Ann' }] as never, blockedUsers: { Cy: 'all', 'Eve.west': 'dm', 'Moe.north': 'all' }, blocksBrought: ['Fay'], guildId: 'g', guildMotdSeen: 'g:1',
  contacts: { privacy: { directMessages: 'everyone', friendRequests: 'everyone', shareLocation: false } } as never,
  partyId: 'p', partyRole: 'owner', partyGridPosition: 4, chatHistory: [{ id: 'c' }] as never, chatSendChannel: 'world', chatDmTarget: 'Bob', chatSeenAt: 2,
  mailbox: [{ id: 'old' }] as never, claimedGiftIds: ['gift'],
  craftQueue: { activeStartedAtMs: NOW - 5, jobs: [{ recipeId: 'carve', destinationTileId: 'home-mine' }, { recipeId: 'polish', targetKey: rune(home, 'attic') }, { recipeId: 'fit', targetKey: 'vest', commission: { id: 'x', owner: 'Bob' } }] },
  potionBelt: ['tonic'], activeElixir: { itemId: 'brew', expiresAtMs: NOW + 10 * MINUTE },
  loadouts: [{ id: 'l', name: 'War', equipment: { chest: 'plate' }, equippedSkills: ['bash'] }], knownRecipeIds: ['carve'],
  cosmetics: { owned: ['moss'], dye: 'moss' } as never, victoryPose: 'flex', dice: { day: Math.floor(NOW / 86_400_000), staked: 20 }, reputation: { dwarves: 5 },
  boundRoomId: 'home-cave', recallReadyAt: NOW + MINUTE, harvestReadyAt: { [harvestRoomKey('home-mine')]: NOW + 2 * MINUTE, [harvestTypeKey('forest')]: NOW + 3 * MINUTE },
  bossClaims: { giant: NOW - 9 }, bossNotices: { n: { at: 1 } }, weekStats: { week: 1 } as never, foundWaypointIds: ['home-cave'],
  activeQuests: [{ questId: 'q' }] as never, completedQuests: [{ questId: 'done', completedAt: 'then' }] as never, weeklyCompletions: { weekly: 'then' },
  dungeonRun: { dungeonId: 'd' } as never, clearedDungeons: ['d'], monsterKills: { rat: 3 }, codex: { rooms: {} } as never,
  cutscenes: { reached: { intro: { at: 1, watched: true } } }, combatPrefs: { autoRetreatBelowPct: 40 }, autoRetreatNotified: true,
  awayLedger: { since: 1 } as never, pendingRecap: { since: 2 } as never, partyHenchmen: [{ instanceId: 'h' }] as never, partyAutoRun: true,
  partyInvites: [{ id: 'i' }] as never, partyJoinRequest: { id: 'r' } as never, partyHeading: { id: 'b' } as never, partyAutoAccept: 'friends' as never, mentor: true,
  innNotice: { text: 'hey' } as never, home: { planId: 'hut' } as never, notifications: [{ id: 'n' }] as never, notificationPreferences: { a: {} } as never,
  pushSubscriptions: [{ endpoint: 'e' }] as never, lastVisitId: 'before',
};

/** As it is after JSON, which is how it arrives. */
const sent = (traveller: Traveller): Traveller => readTraveller(JSON.parse(JSON.stringify(traveller)))!;
const depart = (save: PlayerSaveData, visitId = VISIT) => sent(packDeparture(save, { visitId, places: home.places, homeWorldId: 'east', hostWorldId: 'west' }));
const arrive = (traveller: Traveller, earlier: PlayerSaveData | null = null, at = host) => layOverGuest(earlier, traveller, { ...at, username: 'Ann.east', room: GATE });
const goHome = (guest: PlayerSaveData, mail: MailboxEntry[] = [], from = host, visitId = VISIT) => sent(packReturn(guest, mail, { visitId, places: from.places }));

const pick = <K extends keyof PlayerSaveData>(save: PlayerSaveData, keys: readonly K[]) => Object.fromEntries(keys.map(key => [key, save[key]]));
const TRAVELS = ['potionBelt', 'loadouts', 'knownRecipeIds', 'combatPrefs', 'cosmetics', 'victoryPose', 'mentor', 'cutscenes', 'monsterKills', 'clearedDungeons', 'activeElixir', 'dice', 'bossClaims', 'recallReadyAt'] as const;
const STAYS = [
  'username', 'position', 'mapId', 'completedQuests', 'weeklyCompletions', 'battleCount', 'combatLog', 'unlockedKeys', 'unenteredRoomIds', 'foundWaypointIds', 'reputation', 'codex',
  'blockedUsers', 'blocksBrought', 'contacts', 'partyAutoAccept', 'partyAutoRun', 'chatHistory', 'chatSendChannel', 'chatDmTarget', 'chatSeenAt', 'notifications', 'notificationPreferences',
  'bossNotices', 'weekStats', 'autoRetreatNotified', 'awayLedger', 'pendingRecap', 'friends', 'outgoingFriendRequests', 'guildId', 'guildMotdSeen', 'mailbox', 'claimedGiftIds',
  'boundRoomId', 'activeQuests', 'partyHenchmen', 'innNotice', 'home', 'pushSubscriptions',
] as const;
const EMPTIED = ['route', 'partyId', 'partyRole', 'partyGridPosition', 'partyInvites', 'partyJoinRequest', 'partyHeading', 'dungeonRun'] as const;

describe('a visit there and back with every field filled', () => {
  const guest = arrive(depart(EVERYTHING));
  const back = layOverHome(EVERYTHING, goHome(guest), home);

  it('covers every saved field in these lists', () => {
    const covered = [...TRAVELS, ...STAYS, ...EMPTIED, 'character', 'craftQueue', 'harvestReadyAt', 'target', 'movementQueue', 'lastVisitId'];
    expect(covered.sort()).toEqual(Object.keys(EVERYTHING).sort());
  });

  it('brings the character to the host, with its rooms under the host\'s ids', () => {
    expect(pick(guest, TRAVELS)).toEqual(pick(EVERYTHING, TRAVELS));
    expect(guest.character).toEqual(character({ inventory: { 'vest~u2': 1, ore: 140, [rune(host, 'cave')]: 2 } }));
    expect(guest.craftQueue).toEqual({ activeStartedAtMs: NOW - 5, jobs: [{ recipeId: 'carve', destinationTileId: 'host-mine' }, { recipeId: 'polish', targetKey: rune(host, 'attic') }] });
    expect(guest.harvestReadyAt).toEqual({ [harvestRoomKey('host-mine')]: NOW + 2 * MINUTE, [harvestTypeKey('forest')]: NOW + 3 * MINUTE });
    expect(pick(guest, ['completedQuests', 'weeklyCompletions'])).toEqual(pick(EVERYTHING, ['completedQuests', 'weeklyCompletions']));
  });

  it('leaves everything of home\'s own at home', () => {
    expect(guest).toMatchObject({ username: 'Ann.east', position: { col: 5, row: 5 }, mapId: 'overworld', battleCount: 0, unlockedKeys: [], unenteredRoomIds: [], target: null, movementQueue: [] });
    for (const field of ['friends', 'guildId', 'mailbox', 'claimedGiftIds', 'home', 'partyHenchmen', 'activeQuests', 'boundRoomId', 'pushSubscriptions', 'notifications', 'reputation', 'lastVisitId', ...EMPTIED] as const) {
      expect(guest[field], field).toBeUndefined();
    }
    expect(JSON.stringify(guest)).not.toContain('home-');
  });

  it('gives home the same character back, and nothing else changes there', () => {
    expect(pick(back, [...TRAVELS, ...STAYS, 'harvestReadyAt'])).toEqual(pick(EVERYTHING, [...TRAVELS, ...STAYS, 'harvestReadyAt']));
    expect(back.character).toEqual(character());
    expect(back.craftQueue!.jobs).toEqual(EVERYTHING.craftQueue.jobs.slice(0, 2));
    expect(JSON.stringify(back)).not.toContain('host-');
    expect(back.lastVisitId).toBe(VISIT);
    expect(pick(back, ['target', 'movementQueue', ...EMPTIED])).toEqual({ ...pick({} as PlayerSaveData, EMPTIED), target: null, movementQueue: [] });
  });

  it('gives the same when it lands twice', () => {
    expect(layOverHome(back, goHome(guest), home)).toEqual(back);
  });
});

describe('what a guest finds and leaves', () => {
  it('keeps the host\'s own from earlier visits and empties the rest', () => {
    const first = { ...arrive(depart(EVERYTHING)), battleCount: 5, reputation: { elves: 2 }, unlockedKeys: ['host-cave'], friends: ['Zed'], partyHenchmen: [{}] as never, activeQuests: [{}] as never, partyId: 'p' };
    const second = arrive(depart({ ...EVERYTHING, character: character({ inventory: { ore: 1 } }), activeElixir: undefined }, NEXT_VISIT), first);
    expect(second).toMatchObject({ battleCount: 5, reputation: { elves: 2 }, unlockedKeys: ['host-cave'], character: { inventory: { ore: 1 } } });
    expect(pick(second, ['friends', 'partyHenchmen', 'activeQuests', 'partyId', 'activeElixir'])).toEqual({});
  });

  it('brings home what was used up and gained', () => {
    const guest = arrive(depart(EVERYTHING));
    guest.character = { ...guest.character!, gold: 1, inventory: { [rune(host, 'cave')]: 1, prize: 3 }, equipment: { ...guest.character!.equipment, chest: null } };
    guest.potionBelt = undefined;
    guest.completedQuests = [];
    const back = layOverHome(EVERYTHING, goHome(guest), home);
    expect(back.character).toMatchObject({ gold: 1, inventory: { [rune(home, 'cave')]: 1, prize: 3 }, equipment: { chest: null } });
    expect(back.potionBelt).toBeUndefined();
    expect(back.completedQuests).toEqual(EVERYTHING.completedQuests);
  });

  it('keeps the later of two harvest waits', () => {
    const guest = arrive(depart(EVERYTHING));
    guest.harvestReadyAt = { [harvestRoomKey('host-mine')]: NOW + MINUTE, [harvestRoomKey('host-cave')]: NOW + 9 * MINUTE };
    expect(layOverHome(EVERYTHING, goHome(guest), home).harvestReadyAt).toEqual({ ...EVERYTHING.harvestReadyAt, [harvestRoomKey('home-cave')]: NOW + 9 * MINUTE });
  });

  it('translates blocked names and lets the stronger block win', () => {
    const { blockedUsers, contacts } = arrive(depart(EVERYTHING), { ...arrive(depart(EVERYTHING)), blockedUsers: { Eve: 'all', 'Cy.east': 'dm', Pat: 'dm' }, blocksBrought: ['Cy.east'], contacts: { privacy: { shareLocation: true } } as never });
    expect(blockedUsers).toEqual({ Eve: 'all', 'Cy.east': 'all', Pat: 'dm', 'Moe.north': 'all' });
    expect(contacts).toEqual({ privacy: EVERYTHING.contacts.privacy });
  });

  it('drops a block lifted at home since, and keeps the ones made here', () => {
    const before = arrive(depart(EVERYTHING));
    expect(before.blocksBrought).toEqual(['Cy.east', 'Eve', 'Moe.north']);
    const kept = { ...before, blockedUsers: { ...before.blockedUsers, 'Fay.east': 'all' as const } };
    const again = arrive(depart({ ...EVERYTHING, blockedUsers: { 'Eve.west': 'dm' } }), kept);
    expect(again.blockedUsers).toEqual({ Eve: 'dm', 'Fay.east': 'all' });
    expect(again.blocksBrought).toEqual(['Eve']);
  });

  it('gives mail the same ids each time and home\'s rooms', () => {
    const mail = [{ id: 'm1', fromUsername: 'x', itemId: rune(host, 'cave'), quantity: 2, sentAt: 1 }, { id: 'm2', fromUsername: 'x', gold: 5, goldReason: 'market', sentAt: 1 }] as unknown as MailboxEntry[];
    const letters = mailOf(goHome(arrive(depart(EVERYTHING)), mail), home.places);
    expect(letters).toEqual([{ ...mail[0], id: `${VISIT}:m1`, itemId: rune(home, 'cave'), returned: true }, { ...mail[1], id: `${VISIT}:m2`, returned: true }]);
  });

  it('gives mail that never runs out or goes back to someone at home with the sender\'s name', () => {
    const mail: MailboxEntry[] = [{ id: 'm1', fromUsername: 'Bo', gold: 5, sentAt: 1, expiresAt: 2, staffGiftId: 's' }];
    const letters = mailOf(goHome(arrive(depart(EVERYTHING)), mail), home.places);
    expect(letters).toEqual([{ id: `${VISIT}:m1`, fromUsername: 'Bo', gold: 5, sentAt: 1, returned: true }]);
    const boxes = new MailboxSystem();
    boxes.mergeEntries('Ann', letters);
    expect(boxes.expired(NOW, 0)).toEqual([]);
  });
});

describe('rooms only one world has', () => {
  const smaller = world('host', ['cave']);
  const withRunes = { ...EVERYTHING, character: character({ inventory: { [rune(home, 'mine')]: 2, [rune(home, 'attic')]: 1 } }) };
  const runesIn = (save: PlayerSaveData) => Object.entries(save.character!.inventory!).map(([key, count]) => [parseItemKey(key)?.baseId, count]);

  it('leave runes and jobs in place, each to its own missing room, and drop the wait', () => {
    const guest = arrive(depart(withRunes), null, smaller);
    expect(runesIn(guest)).toEqual([['stone', 2], ['stone', 1]]);
    expect(guest.craftQueue!.jobs).toHaveLength(2);
    expect(guest.harvestReadyAt).toEqual({ [harvestTypeKey('forest')]: NOW + 3 * MINUTE });
    for (const key of Object.keys(guest.character!.inventory!)) expect(smaller.places.addressOf(parseItemKey(key)!.destinationTileId!)).toBeNull();
    const landed = layOverHome(withRunes, goHome(guest, [], smaller), home);
    expect(runesIn(landed)).toEqual([['stone', 2], ['stone', 1]]);
    expect(layOverHome(landed, goHome(guest, [], smaller), home).character).toEqual(landed.character);
  });
});

describe('worlds of different versions', () => {
  const without = (...names: string[]) => {
    const traveller = goHome(arrive(depart(EVERYTHING)));
    const save = { ...traveller.save, character: { ...traveller.save.character } } as Record<string, unknown> & { character: Record<string, unknown> };
    for (const name of names) {
      if (name.startsWith('character.')) delete save.character[name.slice(10)];
      else delete save[name];
    }
    return { traveller, save };
  };

  it('leave a field the sender does not know as home has it', () => {
    const { traveller, save } = without('dice', 'character.craftXp');
    const fields = traveller.fields.filter(name => name !== 'dice' && name !== 'character.craftXp');
    const back = layOverHome(EVERYTHING, { ...traveller, save, fields }, home);
    expect([back.dice, back.character!.craftXp]).toEqual([EVERYTHING.dice, 5]);
  });

  it('clear a field the sender knows and left out', () => {
    const { traveller, save } = without('dice', 'victoryPose');
    expect(pick(layOverHome(EVERYTHING, { ...traveller, save }, home), ['dice', 'victoryPose'])).toEqual({});
  });

  it('take nothing from the payload that the table does not send', () => {
    const { traveller, save } = without();
    const back = layOverHome(EVERYTHING, { ...traveller, save: { ...save, username: 'Eve', friends: ['Eve'], guildId: 'x', home: {}, later: 1, completedQuests: [] } }, home);
    expect(pick(back, STAYS)).toEqual(pick(EVERYTHING, STAYS));
    expect(back).not.toHaveProperty('later');
  });

  it('name every field once', () => {
    expect(new Set(KNOWN_FIELDS).size).toBe(KNOWN_FIELDS.length);
    expect(KNOWN_FIELDS).toEqual(expect.arrayContaining([...Object.keys(EVERYTHING).filter(field => field !== 'character'), 'character.gold']));
  });
});

describe('reading a traveller', () => {
  type Edit = (raw: any) => void;
  const readEdited = (edit: Edit) => {
    const value = JSON.parse(JSON.stringify(depart(EVERYTHING)));
    edit(value);
    return readTraveller(value);
  };

  it.each<[string, Edit]>([
    ['no visit id', r => { r.visitId = '../x'; }],
    ['no field list', r => { delete r.fields; }],
    ['a field list without the bag', r => { r.fields = r.fields.filter((f: string) => f !== 'character.inventory'); }],
    ['a malformed room', r => { r.rooms[0] = { mapId: 'overworld', col: 'x', row: 0 }; }],
    ['no character', r => { delete r.save.character; }],
    ['an unknown class', r => { r.save.character.className = 'Wizardess'; }],
    ['a level that is text', r => { r.save.character.level = '5'; }],
    ['a level of null', r => { r.save.character.level = null; }],
    ['no gold', r => { delete r.save.character.gold; }],
    ['a count that is no number', r => { r.save.character.inventory.ore = null; }],
    ['a bag that is a list', r => { r.save.character.inventory = []; }],
    ['worn gear that is a number', r => { r.save.character.equipment.chest = 5; }],
    ['no craft queue', r => { delete r.save.craftQueue; }],
    ['a job without a recipe', r => { r.save.craftQueue.jobs[0] = {}; }],
    ['a job with a malformed item', r => { r.save.craftQueue.jobs[0].targetKey = 5; }],
    ['mail without a count', r => { r.mail = [{ id: 'm', fromUsername: 'x', itemId: 'ore' }]; }],
    ['mail with half an item', r => { r.mail = [{ id: 'm', fromUsername: 'x', itemId: 'ore', quantity: 0.5 }]; }],
  ])('refuses %s', (_what, edit) => {
    expect(readEdited(edit)).toBeNull();
  });

  it('refuses what is no traveller at all', () => {
    for (const value of [null, undefined, 5, 'x', [], {}]) expect(readTraveller(value)).toBeNull();
  });

  it('keeps counts over a full stack and ids no content knows', () => {
    const traveller = readEdited((r) => { r.save.character.inventory = { unheard_of: 5_000 }; r.save.craftQueue.jobs = [{ recipeId: 'gone' }]; })!;
    const guest = arrive(traveller);
    expect(guest.character!.inventory).toEqual({ unheard_of: 5_000 });
    expect(guest.craftQueue!.jobs).toEqual([{ recipeId: 'gone' }]);
  });

  it('brings numbers into range instead of refusing them', () => {
    const traveller = readEdited((r) => { Object.assign(r.save.character, { level: 0, xp: -4, gold: MAX_GOLD + 5.5, inventory: { ore: 2.9, dust: 0 } }); })!;
    expect(arrive(traveller).character).toMatchObject({ level: 1, xp: 0, gold: MAX_GOLD, inventory: { ore: 2 } });
  });

  it('puts gear worn in a slot that is no more into the bag', () => {
    const traveller = readEdited((r) => { r.save.character.equipment.tail = 'ore'; })!;
    const { inventory, equipment } = arrive(traveller).character!;
    expect(inventory!.ore).toBe(141);
    expect(equipment).not.toHaveProperty('tail');
  });

  it('shortens waits that are too long and never drops the rest for them', () => {
    const far = NOW + 400 * 24 * 60 * MINUTE;
    const traveller = readEdited((r) => {
      Object.assign(r.save, { activeElixir: { itemId: 'brew', expiresAtMs: far }, recallReadyAt: far });
      r.save.craftQueue.activeStartedAtMs = far;
    })!;
    const guest = arrive(traveller);
    expect(guest.activeElixir).toEqual({ itemId: 'brew', expiresAtMs: NOW + 30 * MINUTE });
    expect(guest.recallReadyAt).toBe(NOW + RECALL_COOLDOWN_MS);
    expect(guest.craftQueue!.activeStartedAtMs).toBe(NOW);
    const unknown = arrive(readEdited((r) => { r.save.activeElixir = { itemId: 'gone', expiresAtMs: far }; })!);
    expect(unknown.activeElixir!.expiresAtMs).toBe(NOW + MAX_ELIXIR_MINUTES * MINUTE);
  });

  it('puts malformed settings back to their defaults', () => {
    const traveller = readEdited((r) => { Object.assign(r.save, { potionBelt: 5, loadouts: 'x', knownRecipeIds: {}, combatPrefs: 5, cosmetics: 5, cutscenes: 5, monsterKills: 5, dice: 5, bossClaims: 5, harvestReadyAt: 5, victoryPose: {}, mentor: 'yes' }); })!;
    const guest = arrive(traveller);
    expect(guest.loadouts).toEqual([]);
    expect(guest.character!.inventory).toHaveProperty('ore', 140);
    expect(pick(guest, ['potionBelt', 'knownRecipeIds', 'cosmetics', 'dice', 'bossClaims', 'harvestReadyAt', 'victoryPose', 'mentor'])).toEqual({});
  });
});

describe('packing', () => {
  it('changes nothing in the save it reads', () => {
    const before = structuredClone(EVERYTHING);
    const traveller = packDeparture(EVERYTHING, { visitId: VISIT, places: home.places, homeWorldId: 'east', hostWorldId: 'west' });
    (traveller.save.character.inventory as Record<string, number>).ore = 0;
    expect(EVERYTHING).toEqual(before);
  });

  it('refuses a player without a character', () => {
    expect(() => depart({ ...EVERYTHING, character: undefined })).toThrow('without a character');
  });

  it('takes a save out of its party without touching the rest', () => {
    const save = withoutResetFields(EVERYTHING);
    expect(pick(save, [...TRAVELS, ...STAYS, 'craftQueue', 'harvestReadyAt', 'lastVisitId'])).toEqual(pick(EVERYTHING, [...TRAVELS, ...STAYS, 'craftQueue', 'harvestReadyAt', 'lastVisitId']));
    expect(pick(save, ['target', 'movementQueue', ...EMPTIED])).toEqual({ target: null, movementQueue: [] });
    expect(save.character).toEqual(character());
  });
});
