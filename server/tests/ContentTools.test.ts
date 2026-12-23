import { describe, expect, it } from 'vitest';
import { DEFAULT_MAP_ID } from '@idle-party-rpg/shared';
import type { LoreDefinition, LoreTrigger, WorldTileDefinition } from '@idle-party-rpg/shared';
import { removeBrokenLinks } from '../src/game/BrokenLinks.js';
import { asDeployed, diffSnapshots } from '../src/game/ContentDiff.js';
import { findContentAdvice, findMonsterAdvice, formatContentAdvice } from '../src/game/ContentLint.js';
import { CONTENT_SECTIONS } from '../src/game/ContentSections.js';
import { findContentIssues, findContentProblems } from '../src/game/ContentValidation.js';
import { testTheme } from './testTheme.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { fakeWorldMeta } from './testGrids.js';

const tile = (id: string, col: number, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: DEFAULT_MAP_ID, col, row: 0, type: 'plains', zone: 'isle', name: `Room ${id}`, ...extra });

/** One entry of every kind, all of it linked together and free of problems. */
function makeSnapshot(): ContentSnapshot {
  return structuredClone({
    monsters: [{ id: 'rat', name: 'Rat', hp: 5, damage: 1, level: 1, tier: 'boss', drops: [{ itemId: 'blade', chance: 0.1 }] }],
    items: [{ id: 'blade', name: 'Blade', rarity: 'common', equipSlot: 'mainhand', value: 4, grantedSkillIds: [] }],
    zones: [{ id: 'isle', displayName: 'Isle', levelRange: [1, 2], encounterTable: [{ encounterId: 'rats', weight: 1 }] }],
    encounters: [{ id: 'rats', name: 'Rats', type: 'random', monsterPool: [{ monsterId: 'rat', min: 1, max: 2 }], roomMax: 4 }],
    sets: [{ id: 'kit', name: 'Kit', itemIds: ['blade'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] }],
    shops: [{ id: 'stall', name: 'Stall', inventory: [{ itemId: 'blade', price: 9 }], henchmanIds: ['sam'], cosmetics: [{ cosmeticId: 'moss_dye', price: 5 }] }],
    henchmen: [{ id: 'sam', name: 'Sam', skillIds: [] }],
    tileTypes: [{ id: 'plains', name: 'Plains', color: '#fff', traversable: true }],
    recipes: [{ id: 'forge', name: 'Forge', ingredients: [], result: { itemId: 'blade', quantity: 1 } }],
    npcs: [{ id: 'bob', name: 'Bob', questIds: ['hunt'] }],
    quests: [{ id: 'hunt', name: 'Hunt', description: '', scope: 'solo', objectives: [{ kind: 'visit', tileId: 'b' }], rewards: [{ kind: 'reputation', factionId: 'owls', amount: 1 }] }],
    dungeons: [{ id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'rats', weight: 1 }] }] }],
    skills: [],
    skillSlotSchedules: [{ className: 'Knight', slots: [] }],
    designNotes: [{ id: 'note', title: 'Plan', body: 'text', author: 'boss', createdAt: '', updatedAt: '' }],
    worldEvents: [{
      id: 'moon', name: 'Moon', description: 'Red.', modifiers: { xpPercent: 10 },
      schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 60 },
    }],
    bossSchedules: [{
      id: 'warden', name: 'Warden', description: 'Rises.', tileId: 'b', encounterId: 'rats',
      schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 60 }, rewards: [{ itemId: 'blade', chance: 1 }],
    }],
    mapScenery: [{ id: DEFAULT_MAP_ID, styles: [{ ground: { type: 'plains' } }] }],
    themes: [testTheme()],
    cosmetics: [{ id: 'moss_dye', kind: 'dye', name: 'Moss', colors: ['#446633'] }, { id: 'early', kind: 'title', name: 'the Early' }],
    seasons: [{
      id: 'frost', name: 'Frost', description: 'Climb.', schedule: { kind: 'quarterly' },
      ladders: [{ id: 'all', name: 'All', board: { kind: 'guild_xp' }, rewards: [{ toRank: 1, cosmeticIds: ['early'] }] }],
    }],
    arenas: [{
      id: 'pit', name: 'Pit', description: 'Fight.', teamSize: 3, roundMinutes: 60,
      tournaments: [{ id: 'cup', name: 'Cup', schedule: { kind: 'weekly', days: [6], time: '12:00', durationMinutes: 60 }, maxTeams: 8, roundMinutes: 10, rewards: [{ toPlace: 1, cosmeticIds: ['early'] }] }],
    }],
    factions: [{
      id: 'owls', name: 'Owls', description: 'Hoot.', min: -10, max: 10, killFloor: -5, killCap: 5,
      tiers: [{ name: 'Low', at: -10 }, { name: 'High', at: 5, cosmeticId: 'early' }],
    }],
    homePlans: [{ id: 'loft', name: 'Loft', description: 'High up.', kind: 'player', cols: 4, rows: 3, price: 0 }],
    emotes: [{ id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves.' }],
    gameRules: { mentoring: { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 } },
    cutscenes: [{
      id: 'arrival', name: 'Arrival', cast: [], steps: [{ id: 's1', kind: 'say', text: 'Hi.' }],
      triggers: [{ kind: 'enter_room', roomId: 'b' }, { kind: 'npc_talk', npcId: 'bob' }],
    }],
    lore: [{ id: 'tale', title: 'Tale', text: 'Long ago.', series: 'Tales', order: 1, triggers: [{ kind: 'room', roomId: 'c' }] }],
    world: {
      startTile: { col: 0, row: 0 },
      tiles: [
        tile('a', 0, { shopId: 'stall', npcId: 'bob', dungeonId: 'den', transitions: [{ mapId: DEFAULT_MAP_ID, tileId: 'c' }] }),
        tile('b', 1),
        tile('c', 5, { homePlanIds: ['loft'] }),
      ],
      ...fakeWorldMeta(),
    },
  }) as unknown as ContentSnapshot;
}

describe('diffSnapshots', () => {
  it('finds nothing between equal snapshots, whatever their room ids', () => {
    const after = makeSnapshot();
    const [a, b, c] = after.world.tiles;
    [a.id, b.id, c.id] = ['a2', 'b2', 'c2'];
    a.transitions![0].tileId = 'c2';
    (after.quests![0].objectives[0] as { tileId: string }).tileId = 'b2';
    after.cutscenes![0].triggers[0] = { kind: 'enter_room', roomId: 'b2' };
    after.lore![0].triggers[0] = { kind: 'room', roomId: 'c2' };
    after.bossSchedules![0].tileId = 'b2';
    expect(diffSnapshots(makeSnapshot(), after)).toEqual([]);
    expect(after.world.tiles[0].id).toBe('a2');
  });

  it('notices an added, a removed and a changed entry in every section', () => {
    const make = (): ContentSnapshot => ({ ...makeSnapshot(), skills: [{ id: 's0', name: 'S0' }] as never });
    const before = make();
    const seen = new Set<string>();
    for (const type of CONTENT_SECTIONS) {
      const listOf = (s: ContentSnapshot): Record<string, unknown>[] =>
        (type === 'rooms' ? s.world.tiles : type === 'maps' ? s.world.maps : type === 'world' || type === 'guildWar' ? [s.world] : type === 'gameRules' ? [s.gameRules!.mentoring] : s[type]) as unknown as Record<string, unknown>[];

      if (type === 'mapScenery') before.world.maps.push({ ...before.world.maps[0], id: 'extra' });
      const changed = structuredClone(before);
      if (type === 'world') changed.world.startTile = { col: 1, row: 0 };
      else if (type === 'guildWar') changed.world.guildWar = { lockMinutes: 10 };
      else Object.assign(listOf(changed)[0], type === 'sets' ? { name: 'New name' } : { probe: 'x' });
      expect(diffSnapshots(before, changed), type).toMatchObject([{ type, added: 0, removed: 0, changed: 1 }]);
      seen.add(type);
      if (type === 'world' || type === 'guildWar') continue;
      if (type === 'gameRules') {
        const off = { ...before, gameRules: { mentoring: null } };
        const economy = { ...before, gameRules: { ...before.gameRules, economy: { bagSalePercent: 25 } } };
        expect(diffSnapshots(before, economy)).toMatchObject([{ type, added: 1, removed: 0, changed: 0, entries: [{ id: 'economy', name: 'Economy' }] }]);
        expect(diffSnapshots(off, before)).toMatchObject([{ type, added: 1, removed: 0, changed: 0, entries: [{ id: 'mentoring', name: 'Mentoring' }] }]);
        expect(diffSnapshots(before, off)).toMatchObject([{ type, added: 0, removed: 1, changed: 0 }]);
        continue;
      }

      const added = structuredClone(before);
      listOf(added).push({ ...listOf(before)[0], id: 'extra', className: 'Extra', col: 90, itemIds: [], transitions: undefined });
      expect(diffSnapshots(before, added), type).toMatchObject([{ type, added: 1, removed: 0, changed: 0 }]);
      expect(diffSnapshots(added, before), type).toMatchObject([{ type, added: 0, removed: 1, changed: 0 }]);
    }
    expect(seen.size).toBe(Object.keys(makeSnapshot()).length + 3);
  });

  it('names scenery after its map, and drops scenery of maps a deploy leaves out', () => {
    const live = makeSnapshot();
    const draft = makeSnapshot();
    draft.world.maps[0].name = 'New Isle';
    draft.mapScenery![0].shores = false;
    expect(diffSnapshots(live, asDeployed(draft, live)).find(d => d.type === 'mapScenery')?.entries).toMatchObject([{ id: DEFAULT_MAP_ID, name: 'New Isle' }]);

    live.mapScenery!.push({ id: 'gone', styles: [] });
    delete draft.mapScenery;
    expect(asDeployed(draft, live).mapScenery).toEqual(makeSnapshot().mapScenery);
  });

  it('shows each changed field, names the room a door leads to, and cuts long text around the difference', () => {
    const before = makeSnapshot();
    const after = makeSnapshot();
    before.designNotes![0].body = `${'same '.repeat(100)}old ending`;
    after.designNotes![0].body = `${'same '.repeat(100)}new ending`;
    delete after.items[0].value;
    after.world.tiles[0].transitions![0].tileId = 'b';

    const diff = diffSnapshots(before, after);
    const fieldsOf = (type: string) => diff.find(s => s.type === type)!.entries[0].fields!;
    expect(fieldsOf('items')).toEqual([{ field: 'value', before: '4' }]);
    expect(fieldsOf('rooms')[0].before).toContain('Room c');
    expect(fieldsOf('rooms')[0].after).toContain('Room b');
    const [body] = fieldsOf('designNotes');
    expect(body.after).toMatch(/^….*new ending$/);
    expect(body.before!.length).toBeLessThan(170);
  });

  it('counts a key an old snapshot lacks as what is live, the way a deploy would', () => {
    const live = makeSnapshot();
    const old = makeSnapshot();
    for (const key of ['henchmen', 'skills', 'skillSlotSchedules', 'designNotes', 'worldEvents', 'bossSchedules', 'cutscenes', 'lore', 'themes', 'cosmetics', 'seasons', 'arenas', 'factions', 'homePlans', 'emotes', 'gameRules'] as const) delete old[key];
    old.tileTypes = [];
    expect(diffSnapshots(live, asDeployed(old, live))).toEqual([]);
    old.henchmen = [];
    expect(diffSnapshots(live, asDeployed(old, live))).toMatchObject([{ type: 'henchmen', removed: 1 }]);
  });
});

describe('content problems and broken links', () => {
  function breakLinks(snapshot: ContentSnapshot): void {
    snapshot.monsters[0].drops!.push({ itemId: 'gone', chance: 1 });
    snapshot.items[0].grantedSkillIds = ['gone'];
    snapshot.sets![0].breakpoints[0].bonuses.grantedSkillIds = ['gone'];
    snapshot.shops![0].inventory.push({ itemId: 'gone', price: 1 });
    snapshot.shops![0].henchmanIds!.push('gone');
    snapshot.shops![0].services = [{ recipeId: 'gone', price: 1 }];
    snapshot.npcs![0].questIds!.push('gone');
    snapshot.dungeons![0].floors[0].rewards = [{ itemId: 'gone', chance: 1 }];
    snapshot.dungeons![0].firstClearRewards = [{ itemId: 'gone', chance: 1 }];
    snapshot.bossSchedules![0].rewards!.push({ itemId: 'gone', chance: 1 });
    snapshot.seasons![0].ladders[0].rewards.push({ toRank: 2, cosmeticIds: ['gone'] });
    snapshot.arenas![0].tournaments![0].rewards!.push({ toPlace: 2, cosmeticIds: ['gone'] });
    snapshot.factions![0].tiers[1].cosmeticId = 'gone';
    snapshot.factions![0].opposes = [{ factionId: 'gone', percent: 5 }];
    snapshot.monsters[0].reputation = [{ factionId: 'gone', amount: 1 }];
    snapshot.quests![0].rewards.push({ kind: 'reputation', factionId: 'gone', amount: 1 });
    snapshot.zones[0].encounterTable.push({ encounterId: 'gone', weight: 1 });
    Object.assign(snapshot.world.tiles[1], { homePlanIds: ['gone'], shopId: 'gone', npcId: 'gone', dungeonId: 'gone', transitions: [{ mapId: DEFAULT_MAP_ID, tileId: 'gone' }] });
  }

  it('starts from a clean snapshot', () => {
    expect(findContentProblems(makeSnapshot())).toEqual([]);
    expect(removeBrokenLinks(makeSnapshot())).toBe(0);
  });

  it('names the entry of each problem, and clears every one it calls fixable', () => {
    const snapshot = makeSnapshot();
    breakLinks(snapshot);
    const issues = findContentIssues(snapshot);
    expect(issues.map(i => i.message)).toEqual(findContentProblems(snapshot));
    expect(issues.every(i => i.fixable)).toBe(true);
    expect(new Set(issues.map(i => `${i.type} ${i.id}`))).toEqual(new Set([
      'zones isle', 'rooms b', 'monsters rat', 'dungeons den', 'shops stall', 'npcs bob', 'sets kit', 'items blade', 'bossSchedules warden', 'seasons frost', 'arenas pit', 'factions owls', 'quests hunt',
    ]));

    expect(removeBrokenLinks(snapshot)).toBe(issues.length);
    expect(findContentProblems(snapshot)).toEqual([]);
    expect(snapshot.world.tiles[1]).toEqual(tile('b', 1));
    expect(snapshot.monsters[0].drops).toEqual([{ itemId: 'blade', chance: 0.1 }]);
  });

  it('can clear one entry and leave the rest', () => {
    const snapshot = makeSnapshot();
    breakLinks(snapshot);
    expect(removeBrokenLinks(snapshot, { type: 'monsters', id: 'rat' })).toBe(2);
    expect(findContentIssues(snapshot).some(i => i.type === 'monsters')).toBe(false);
    expect(findContentIssues(snapshot).some(i => i.type === 'shops')).toBe(true);
  });

  it('leaves gates, prerequisites and a table with no working entry for a person to decide', () => {
    const snapshot = makeSnapshot();
    snapshot.world.tiles[1].requiredItemId = 'gone';
    snapshot.world.tiles[1].entryRequirements = { requiredItemId: 'gone', requiredQuestIds: ['gone'] };
    snapshot.quests![0].prerequisiteQuestIds = ['gone'];
    snapshot.zones[0].encounterTable = [{ encounterId: 'gone', weight: 1 }];
    const before = findContentIssues(snapshot);
    expect(before).toHaveLength(5);
    expect(before.some(i => i.fixable)).toBe(false);
    expect(removeBrokenLinks(snapshot)).toBe(0);
  });

  it('never strips skills or henchmen a snapshot without that list says nothing about', () => {
    const snapshot = makeSnapshot();
    snapshot.items[0].grantedSkillIds = ['live_skill'];
    snapshot.shops![0].henchmanIds = ['live_henchman'];
    delete snapshot.skills;
    delete snapshot.henchmen;
    expect(removeBrokenLinks(snapshot)).toBe(0);
    expect(findContentIssues(snapshot).some(i => i.fixable)).toBe(false);
  });
});

describe('content advice', () => {
  const rules = async (snapshot: ContentSnapshot) => Object.fromEntries((await findContentAdvice(snapshot)).map(a => [a.rule, a.ids]));

  it('is empty when everything is used', async () => {
    expect(await findContentAdvice(makeSnapshot())).toEqual([]);
    expect(findMonsterAdvice(makeSnapshot())).toEqual([]);
  });

  it('points out a dungeon whose floor grid can\'t be used', async () => {
    const snapshot = makeSnapshot();
    snapshot.dungeons![0].floors[0].gridShape = { cols: 9, rows: 3 };
    expect(await rules(snapshot)).toEqual({ 'dungeon-grid-unusable': [snapshot.dungeons![0].id] });
  });

  it('points out an encounter with monster counts no fight can use', async () => {
    const snapshot = makeSnapshot();
    const [encounter] = snapshot.encounters!;
    Object.assign(encounter, { type: 'random', monsterPool: [{ monsterId: snapshot.monsters[0].id, min: 1, max: 1e17 }] });
    expect(await rules(snapshot)).toEqual({ 'encounter-count-unusable': [encounter.id] });
  });

  it('points out a shop whose price is below what the item sells back for', async () => {
    const snapshot = makeSnapshot();
    const [stall] = snapshot.shops!;
    snapshot.items[0].value = 100;
    stall.inventory = [{ itemId: snapshot.items[0].id, price: 50 }];
    expect((await rules(snapshot))['shop-price-below-value']).toEqual(['stall']);
    snapshot.gameRules = { economy: { bagSalePercent: 25 } };
    expect(await rules(snapshot)).not.toHaveProperty('shop-price-below-value');
    snapshot.shops!.push({ id: 'other', name: 'Other', inventory: [], buybackPercent: 60 });
    expect((await rules(snapshot))['shop-price-below-value']).toEqual(['stall']);
  });

  it('names what nothing uses, what has no price and what drops nothing', async () => {
    const snapshot = makeSnapshot();
    delete snapshot.items[0].value;
    snapshot.monsters[0].drops = [];
    snapshot.monsters.push({ id: 'wall', name: 'Wall', passive: true } as never);
    snapshot.items.push({ id: 'relic', name: 'Relic', rarity: 'common', teachesRecipeId: 'other' });
    snapshot.encounters!.push({ id: 'spare', name: 'Spare', type: 'random', monsterPool: [], roomMax: 1 } as never);
    snapshot.recipes!.push({ id: 'secret', name: 'Secret', ingredients: [], mustLearn: true } as never);
    snapshot.zones.push({ id: 'void', displayName: 'Void', levelRange: [1, 1], encounterTable: [] });
    snapshot.shops![0].henchmanIds = [];
    for (const field of ['shopId', 'npcId', 'dungeonId'] as const) delete snapshot.world.tiles[0][field];
    delete snapshot.world.tiles[0].transitions;
    expect(await rules(snapshot)).toEqual({
      'gear-no-value': ['blade'],
      'monster-no-drops': ['rat'],
      'item-no-source': ['relic'],
      'encounter-unused': ['spare'],
      'monster-unused': ['wall'],
      'shop-unplaced': ['stall'],
      'npc-unplaced': ['bob'],
      'dungeon-unplaced': ['den'],
      'zone-empty': ['void'],
      'quest-unoffered': ['hunt'],
      'henchman-unhired': ['sam'],
      'recipe-untaught': ['secret'],
      'room-cut-off': ['c'],
      'home-cut-off': ['c'],
      'cutscene-unreachable': ['arrival'],
      'lore-unreachable': ['tale'],
      'cosmetic-unsold': ['moss_dye'],
    });
    expect(findContentProblems(snapshot).filter(p => !p.includes('relic') && !p.includes('secret'))).toEqual([]);
  });

  it('counts what a guild room pays as a way to find lore', async () => {
    const snapshot = makeSnapshot();
    snapshot.items.push({ id: 'banner', name: 'Banner', rarity: 'common' });
    snapshot.lore = [{ id: 'won', title: 'Won', text: 'x', triggers: [{ kind: 'item', itemId: 'banner' }] }];
    expect((await rules(snapshot))['lore-unreachable']).toEqual(['won']);
    Object.assign(snapshot.world.tiles[1], { defendable: { items: [{ itemId: 'banner', quantity: 1 }] } });
    expect((await rules(snapshot))['lore-unreachable']).toBeUndefined();
  });

  it('points out a lore page that hangs on a fight, a shop or a dungeon no player can reach', async () => {
    const snapshot = makeSnapshot();
    snapshot.monsters.push({ ...snapshot.monsters[0], id: 'ghost', name: 'Ghost', drops: [{ itemId: 'dropped', chance: 1 }] });
    snapshot.encounters!.push({ id: 'spare', name: 'Spare', type: 'random', monsterPool: [{ monsterId: 'ghost', min: 1, max: 1 }], roomMax: 1 } as never);
    snapshot.shops!.push({ id: 'shut', name: 'Shut', inventory: [{ itemId: 'sold', price: 1 }] });
    snapshot.dungeons!.push({ ...snapshot.dungeons![0], id: 'sealed', name: 'Sealed', firstClearRewards: [{ itemId: 'buried', chance: 1 }] });
    for (const id of ['dropped', 'sold', 'buried']) snapshot.items.push({ id, name: id, rarity: 'common' });
    const on = (id: string, trigger: LoreTrigger): LoreDefinition => ({ id, title: id, text: 'x', triggers: [trigger] });
    snapshot.lore = [
      on('met', { kind: 'monster', monsterId: 'ghost' }), on('drop', { kind: 'item', itemId: 'dropped' }), on('buy', { kind: 'item', itemId: 'sold' }), on('dig', { kind: 'item', itemId: 'buried' }),
      on('fine', { kind: 'monster', monsterId: snapshot.monsters[0].id }), { ...on('either', { kind: 'item', itemId: 'sold' }), triggers: [{ kind: 'item', itemId: 'sold' }, { kind: 'room', roomId: 'b' }] },
    ];
    expect(await rules(snapshot)).toEqual({ 'encounter-unused': ['spare'], 'shop-unplaced': ['shut'], 'dungeon-unplaced': ['sealed'], 'lore-unreachable': ['met', 'drop', 'buy', 'dig'] });
    snapshot.zones[0].encounterTable.push({ encounterId: 'spare', weight: 1 });
    Object.assign(snapshot.world.tiles[1], { shopId: 'shut', dungeonId: 'sealed' });
    expect(await rules(snapshot)).toEqual({});
  });

  it('counts an item harvested in a reachable room as a way to find lore', async () => {
    const snapshot = makeSnapshot();
    const [first] = snapshot.world.tiles;
    snapshot.items.push({ id: 'ore', name: 'Ore', rarity: 'common' });
    snapshot.lore = [{ id: 'dug', title: 'Dug', text: 'x', triggers: [{ kind: 'item', itemId: 'ore' }] }];
    const node = { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }] };
    const unreachable = async () => (await rules(snapshot))['lore-unreachable'];
    const type = { id: 'quarry', name: 'Quarry', icon: '', color: '#888888', traversable: true, harvest: node };
    snapshot.tileTypes = [...(snapshot.tileTypes ?? []), type];
    expect(await unreachable()).toEqual(['dug']);
    first.harvest = node;
    expect(await unreachable()).toBeUndefined();
    first.type = 'quarry';
    first.harvest = 'none';
    expect(await unreachable()).toEqual(['dug']);
    delete first.harvest;
    expect(await unreachable()).toBeUndefined();
  });

  it('points out cutscenes with no trigger, and more than two on one moment', async () => {
    const snapshot = makeSnapshot();
    const [scene] = snapshot.cutscenes!;
    const moment = { kind: 'dungeon_floor' as const, dungeonId: 'den', floor: 1 };
    snapshot.cutscenes = [
      { ...scene, id: 'idle', triggers: [] },
      { ...scene, id: 'one', triggers: [moment, moment, moment] },
      { ...scene, id: 'two', triggers: [{ floor: 1, dungeonId: 'den', kind: 'dungeon_floor' }] },
    ];
    expect(await rules(snapshot)).toEqual({ 'cutscene-no-trigger': ['idle'] });
    snapshot.cutscenes.push({ ...scene, id: 'three', triggers: [moment] });
    expect(await rules(snapshot)).toEqual({ 'cutscene-no-trigger': ['idle'], 'cutscene-crowded': ['one', 'two', 'three'] });
  });

  it('points out lore nobody can find, but not a page with one way left, nor a damaged one', async () => {
    const snapshot = makeSnapshot();
    const page = (id: string, ...triggers: LoreTrigger[]): LoreDefinition => ({ id, title: id, text: 'Long ago.', triggers });
    snapshot.monsters.push({ id: 'ghost', name: 'Ghost', passive: true } as never);
    snapshot.items.push({ id: 'dust', name: 'Dust', rarity: 'common', value: 1 });
    const dead: LoreTrigger[] = [{ kind: 'monster', monsterId: 'ghost' }, { kind: 'item', itemId: 'dust' }];
    snapshot.lore = [
      page('never', ...dead), page('still', ...dead, { kind: 'quest', questId: 'hunt' }),
      page('den', { kind: 'dungeon', dungeonId: 'den' }), page('rat', { kind: 'monster', monsterId: 'rat', kills: 5 }), { id: 'damaged' } as never,
    ];
    expect((await rules(snapshot))['lore-unreachable']).toEqual(['never']);
  });

  it('points out two lore pages in one place of a series', async () => {
    const snapshot = makeSnapshot();
    const [page] = snapshot.lore!;
    snapshot.lore = [page, { ...page, id: 'twin' }, { ...page, id: 'other', series: 'Others' }, { ...page, id: 'later', order: 2 }, { ...page, id: 'loose', order: undefined }];
    expect(await rules(snapshot)).toEqual({ 'lore-same-order': ['tale', 'twin'] });
  });

  it('groups monsters with no level or tier, and caps the ids it lists', () => {
    const snapshot = makeSnapshot();
    snapshot.monsters = Array.from({ length: 25 }, (_, i) => ({ id: `m${i}`, name: 'M', hp: 5, damage: 1 })) as never;
    const [level] = findMonsterAdvice(snapshot);
    expect(level).toMatchObject({ rule: 'monster-no-level', type: 'monsters' });
    expect(level.ids).toHaveLength(25);
    expect(formatContentAdvice(level)).toMatch(/\(25\): m0, .*m19, … \(\+5 more\)\.$/);
  });
});
