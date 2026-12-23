import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GAME_VERSION, GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, MAX_GUILD_ROOMS } from '@idle-party-rpg/shared';
import type { CutsceneDefinition, DungeonDefinition, DungeonReward, MapSceneryDefinition, DefendableRoom, LoreDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { compareVersions, currentNeeds, laterNeeds, needsProblem } from '../src/game/ContentNeeds.js';
import { preserveTileGuids } from '../src/game/TileGuids.js';
import type { ContentBundle } from '../src/game/ContentBundle.js';
import { testTheme } from './testTheme.js';
import type { ContentSnapshot, ContentVersion } from '../src/game/VersionStore.js';
import { testScenery, withTestMap } from './sceneryFixture.js';
import { GUILD_LEVELS } from './guildLevelsFixture.js';

let createBundle: typeof import('../src/game/ContentBundle.js').createBundle;
let packBundle: typeof import('../src/game/ContentBundle.js').packBundle;
let unpackBundle: typeof import('../src/game/ContentBundle.js').unpackBundle;
let seed: ContentSnapshot;
let tmpDir: string;
const originalCwd = process.cwd();

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bundle-'));
  process.chdir(tmpDir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ createBundle, packBundle, unpackBundle } = await import('../src/game/ContentBundle.js'));
  const { ContentStore } = await import('../src/game/ContentStore.js');
  const store = new ContentStore();
  await store.load();
  seed = withTestMap(store.toSnapshot());
  seed.quests = [{
    id: 'first', name: 'First', description: 'Go', scope: 'solo', objectives: [{ kind: 'kill', monsterId: seed.monsters[0].id, count: 1 }, { kind: 'visit', tileId: seed.world.tiles[0].id }],
    rewards: [{ kind: 'gold', amount: 5 }],
  }];
  seed.cutscenes = [scene()];
  seed.lore = [page()];
  seed.themes = [testTheme()];
  seed.emotes = [{ id: 'flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'] }];
  seed.cosmetics = [{ id: 'moss_dye', kind: 'dye', name: 'Moss', colors: ['#446633'] }];
  seed.mapScenery = [testScenery()];
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

const VERSION: ContentVersion = { id: 'v1', name: 'Winter', status: 'published', isActive: true, createdAt: '', createdFrom: null, publishedAt: null };
const SHA = 'a'.repeat(64);

function bundle(edit: (bundle: ContentBundle, content: ContentSnapshot) => void = () => {}): ContentBundle {
  const made = structuredClone(createBundle(VERSION, seed, [], 'Test'));
  edit(made, made.content);
  return made;
}

const unpack = async (edit?: Parameters<typeof bundle>[0]) => unpackBundle(await packBundle(bundle(edit)));
const refusal = (edit: Parameters<typeof bundle>[0]) => expect(unpack(edit)).rejects;

const manyFields = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, 0]));
const dungeonPaying = (c: ContentSnapshot, reward: Partial<DungeonReward>): DungeonDefinition => ({
  id: 'crypt', name: 'Crypt', floors: [], firstClearRewards: [{ itemId: c.items[0].id, chance: 1, ...reward }],
});

describe('version numbers', () => {
  it('compares part by part, as numbers', () => {
    expect(compareVersions('2026.1.2.10', '2026.1.2.9')).toBe(1);
    expect(compareVersions('2026.01.02.3', '2026.1.2.3')).toBe(0);
    expect(compareVersions('2026.1.2', '2026.1.2.1')).toBe(-1);
    expect(compareVersions('2027.1.1.1', '2026.12.31.99')).toBe(1);
    expect(laterNeeds({ gameVersion: '1.10', schemaVersion: '1.2' }, { gameVersion: '1.9', schemaVersion: '1.3' })).toEqual({ gameVersion: '1.10', schemaVersion: '1.3' });
  });

  it('refuses a server that is older in either number', () => {
    const server = { gameVersion: '2026.1.2.9', schemaVersion: '2026.1.1.1' };
    expect(needsProblem(undefined, server)).toBeNull();
    expect(needsProblem({ ...server, gameVersion: '2026.1.2.8' }, server)).toBeNull();
    expect(needsProblem({ ...server, gameVersion: '2026.1.2.10' }, server)).toBe('This version was made for game update 2026.1.2.10. This server runs 2026.1.2.9. Update the game first.');
    expect(needsProblem({ ...server, schemaVersion: '2026.1.1.2' }, server)).toContain('Update the game first.');
    expect(needsProblem({ ...server, gameVersion: 'soon' }, server)).toContain('Bring it over again');
    expect(needsProblem(currentNeeds())).toBeNull();
  });
});

const scene = (): CutsceneDefinition => ({
  id: 'arrival', name: 'Arrival', triggers: [{ kind: 'enter_room', roomId: seed.world.tiles[0].id }], cast: [{ id: 'you', name: 'You', portrait: { kind: 'player' } }],
  steps: [
    { id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'room-bg', id: seed.world.tiles[0].id } }] },
    { id: 's2', kind: 'enter', actorId: 'you', at: 'left' },
    { id: 's3', kind: 'say', actorId: 'you', text: 'Is 3 < 4? Yes.' },
  ],
});

const page = (): LoreDefinition => ({
  id: 'harbor_1', title: 'The Harbor', text: 'Is 3 < 4? Yes.', series: 'Harbor', order: 1, icon: '🔔', triggers: [{ kind: 'room', roomId: seed.world.tiles[0].id }],
});

describe('lore', () => {
  const importing = (edit: (p: LoreDefinition) => void) => unpack((_b, c) => edit(c.lore![0]));

  it('refuses tags, unsafe ids and what the game itself refuses', async () => {
    await expect(importing(p => { p.title = '<img src=x>'; })).rejects.toThrow('HTML tag');
    await expect(importing(p => { p.text = 'Hi <b>you</b>'; })).rejects.toThrow('HTML tag');
    await expect(importing(p => { p.triggers = [{ kind: 'item', itemId: '" onclick="x' }]; })).rejects.toThrow('itemId');
    await expect(importing(p => { p.triggers = []; })).rejects.toThrow('triggers');
  });

  it('follows a room to its id on this server', () => {
    const tiles = structuredClone(seed.world.tiles);
    const lore = [page()];
    preserveTileGuids(tiles.map((t, i) => (i === 0 ? { ...t, id: 'here' } : t)), tiles, [], [], lore);
    expect(lore[0].triggers).toEqual([{ kind: 'room', roomId: 'here' }]);
  });
});

describe('themes', () => {
  it('travel whole, and one that could not be read or holds more than colours is refused', async () => {
    expect((await unpack()).content.themes).toEqual([testTheme()]);
    await refusal((_b, c) => { c.themes![0].colors.panel = 'url(https://x.test)'; }).toThrow('colors.panel must be a colour');
    await refusal((_b, c) => { c.themes![0].colors.panel = '#ffffff'; }).toThrow('too light');
    await refusal((_b, c) => { c.themes = Array.from({ length: 61 }, (_, i) => testTheme({ id: `t${i}` })); }).toThrow('Themes');
  });
});

describe('emotes', () => {
  it('come through whole, and are checked like any other content', async () => {
    expect((await unpack()).content.emotes).toEqual(seed.emotes);
    await refusal((_b, c) => { Object.assign(c.emotes![0], { motion: 'explode' }); }).toThrow('flex');
  });
});

describe('cosmetics', () => {
  it('travel whole, and one the game would refuse is refused', async () => {
    expect((await unpack()).content.cosmetics).toEqual(seed.cosmetics);
    await refusal((_b, c) => { c.cosmetics![0].colors = ['url(https://x.test)']; }).toThrow('moss_dye');
    await refusal((_b, c) => { Object.assign(c.cosmetics![0], { kind: 'hat' }); }).toThrow('moss_dye');
  });
});

describe('set looks', () => {
  const look = { effect: 'frost' as const, color: '#8fd8ff', name: 'Rime' };
  const looking = (changes: object) => (_b: ContentBundle, c: ContentSnapshot) => {
    c.sets = [{ id: 'rime', name: 'Rime', itemIds: [c.items[0].id], breakpoints: [{ piecesRequired: 1, bonuses: {}, look: { ...look, ...changes } }] }];
  };

  it('travel whole, without a field this server doesn\'t know, and a wrong one is refused', async () => {
    for (const extra of [{}, { flatHp: 5 }]) {
      const { content, warnings } = await unpack(looking(extra));
      expect(content.sets![0].breakpoints[0].look).toEqual(look);
      expect(JSON.stringify(warnings).includes('look.flatHp')).toBe('flatHp' in extra);
    }
    await refusal(looking({ color: 'url(https://x.test)' })).toThrow('look');
    await refusal(looking({ color2: 'red' })).toThrow('look');
    await refusal(looking({ effect: 'lasers' })).toThrow('look');
  });
});

describe('shop prices', () => {
  it('travel with their percents and with lines that have no price of their own', async () => {
    const shop = { id: 'stall', name: 'Stall', inventory: [{ itemId: 'blade' }, { itemId: 'blade', price: 9 }], markupPercent: 400, buybackPercent: 40 };
    expect((await unpack((_b, c) => { c.shops = [shop]; })).content.shops).toEqual([shop]);
    await refusal((_b, c) => { c.shops = [{ ...shop, markupPercent: 'lots' as never }]; }).toThrow('markupPercent');
  });
});

describe('game rules', () => {
  const mentoring = { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 };
  const importing = (gameRules: unknown, gameVersion?: string) => unpack((b, c) => {
    Object.assign(c, { gameRules });
    if (gameVersion) b.gameVersion = gameVersion;
  });
  const KEEPS = expect.stringContaining('keeps the ones that are live');

  it('travel with the sections that are off, so an import can turn one off', async () => {
    const on = await importing({ mentoring, economy: { bagSalePercent: 25 }, guildLevels: GUILD_LEVELS, soloHelp: { archerPercent: 10 } });
    expect(on.content.gameRules).toEqual({ mentoring, economy: { bagSalePercent: 25 }, guildLevels: GUILD_LEVELS, soloHelp: { archerPercent: 10 } });
    expect(on.warnings).not.toContainEqual(KEEPS);
    const off = await importing({ mentoring: null, economy: null, guildLevels: null, soloHelp: null });
    expect(off.content.gameRules).toEqual({ mentoring: null, economy: null, guildLevels: null, soloHelp: null });
    expect(off.warnings).not.toContainEqual(KEEPS);
  });

  it('from a build without the economy, keep the live economy and say so', async () => {
    const { content, warnings } = await importing({ mentoring });
    expect(content.gameRules).not.toHaveProperty('economy');
    expect(warnings).toContainEqual(KEEPS);
  });

  it('missing from an older file, keep the live ones and say so', async () => {
    const { content, warnings } = await importing(undefined);
    expect(content).not.toHaveProperty('gameRules');
    expect(warnings).toContainEqual(KEEPS);
  });

  it('are refused when one is wrong', async () => {
    await expect(importing([])).rejects.toThrow('Game rules: not an object');
    await expect(importing({ mentoring: 3 })).rejects.toThrow('Game rules, Mentoring');
    await expect(importing({ mentoring: { ...mentoring, xpPercent: 99 } })).rejects.toThrow('xpPercent must be a whole number from 1 to 25');
    await expect(importing({ mentoring, guildLevels: { ...GUILD_LEVELS, levels: [] } })).rejects.toThrow('Game rules, Guild levels');
    await expect(importing({ mentoring, guildLevels: { ...GUILD_LEVELS, perks: [{ ...GUILD_LEVELS.perks[0], name: '<b>Bank</b>' }] } })).rejects.toThrow('HTML tag');
    await expect(importing({ mentoring, taxes: { percent: 1 } }, '2999.1.1.1')).rejects.toThrow('gameRules.taxes');
  });
});

describe('cutscenes', () => {
  const importing = (edit: (s: CutsceneDefinition) => void) => unpack((_b, c) => edit(c.cutscenes![0]));

  it('refuses tags, unsafe ids and what the game itself refuses', async () => {
    await expect(importing(s => { s.name = '<img src=x>'; })).rejects.toThrow('HTML tag');
    await expect(importing(s => { (s.steps[2] as { text: string }).text = 'Hi <b>you</b>'; })).rejects.toThrow('HTML tag');
    await expect(importing(s => { s.triggers = [{ kind: 'npc_talk', npcId: '" onclick="x' }]; })).rejects.toThrow('npcId');
    await expect(importing(s => { s.steps = []; })).rejects.toThrow('steps');
  });

  it('follow a room to its id on this server, pictures included', () => {
    const tiles = structuredClone(seed.world.tiles);
    const cutscenes = [scene()];
    preserveTileGuids(tiles.map((t, i) => (i === 0 ? { ...t, id: 'here' } : t)), tiles, [], cutscenes);
    expect(cutscenes[0].triggers).toEqual([{ kind: 'enter_room', roomId: 'here' }]);
    expect(cutscenes[0].steps[0]).toMatchObject({ layers: [{ art: { kind: 'room-bg', id: 'here' } }] });
  });
});

describe('guild rooms', () => {
  const importing = (defendable: unknown) => unpack((_b, c) => { c.world.tiles[0].defendable = defendable as DefendableRoom; });
  const settings = (guildWar: unknown) => unpack((_b, c) => { c.world.guildWar = guildWar as ContentSnapshot['world']['guildWar']; });

  it('come over with their reward and every setting', async () => {
    const defendable = (c: ContentSnapshot): DefendableRoom => ({ gold: 500, items: [{ itemId: c.items[0].id, quantity: 495, chance: 0.5 }, { itemId: c.items[1].id, quantity: 1 }], to: 'defenders' });
    const { content, warnings } = await unpack((_b, c) => {
      c.world.tiles[0].defendable = defendable(c);
      c.world.guildWar = { ...GUILD_WAR_DEFAULTS };
    });
    expect(content.world.tiles[0].defendable).toEqual(defendable(seed));
    expect(content.world.guildWar).toEqual(GUILD_WAR_DEFAULTS);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['endless gold', { gold: 1e12, to: 'bank' }, 'defendable.gold'],
    ['part of a coin', { gold: 0.5, to: 'bank' }, 'defendable.gold'],
    ['a million stacks to mail', { items: [{ itemId: 'a', quantity: 99e6 }], to: 'defenders' }, 'items.0.quantity'],
    ['a list without end', { items: Array(6).fill({ itemId: 'a', quantity: 1 }), to: 'bank' }, 'defendable.items'],
    ['a chance above certain', { items: [{ itemId: 'a', quantity: 1, chance: 2 }], to: 'bank' }, 'items.0.chance'],
    ['markup in an item', { items: [{ itemId: '<b>', quantity: 1 }], to: 'bank' }, 'items.0.itemId'],
    ['nobody to pay', { gold: 1 }, 'defendable.to'],
    ['a mark that is no reward', true, 'defendable'],
  ])('refuse %s', async (_what, defendable, message) => {
    await expect(importing(defendable)).rejects.toThrow(message);
  });

  it('refuse a setting outside the game\'s own bounds, each one', async () => {
    for (const key of GUILD_WAR_SETTING_KEYS) {
      const info = GUILD_WAR_SETTING_INFO[key];
      const wrong = info.kind === 'number' ? [info.min - 1, info.max + 1, '5', ...(info.whole ? [info.min + 0.5] : [])] : info.kind === 'time' ? ['24:00', '20:00\n', 20] : ['yes', 1];
      for (const value of wrong) await expect(settings({ [key]: value }), `${key}: ${value}`).rejects.toThrow(key);
    }
    await expect(settings([])).rejects.toThrow('guildWar');
  });

  it('drop a setting this game doesn\'t have, and say so', async () => {
    const { content, warnings } = await settings({ lockMinutes: 5, rounds: 1e9 });
    expect(content.world.guildWar).toEqual({ lockMinutes: 5 });
    expect(warnings.join()).toContain('world.guildWar.rounds (1)');
  });

  it('refuse a world with more of them than the battle can look at', async () => {
    const world = (count: number) => unpack((_b, c) => {
      const [tile] = c.world.tiles;
      c.world.tiles.push(...Array.from({ length: count }, (_, i) => ({ ...tile, id: `g${i}`, col: 5000 + i, defendable: { gold: 1, to: 'bank' as const } })));
    });
    await expect(world(MAX_GUILD_ROOMS)).resolves.toMatchObject({ warnings: [] });
    await expect(world(MAX_GUILD_ROOMS + 1)).rejects.toThrow('201 guild rooms');
  });
});

describe('map scenery', () => {
  const importing = (edit: (s: MapSceneryDefinition) => void) => unpack((_b, c) => edit(c.mapScenery![0]));

  it.each([
    ['a tag in a tile type', s => { s.styles[0].where = { types: ['<img src=x>'] }; }, 'may only hold'],
    ['a quote in a ground type', s => { s.styles[0].ground = { type: '" onclick="x' }; }, 'styles.0.ground.type'],
    ['a path in a type an arm avoids', s => { s.styles[0].paint = [{ kind: 'path', look: 'trail', bands: [[20, '#fff']], joins: { notTypes: ['a/../b'], grow: 0 } }]; }, 'joins.notTypes.0'],
    ['a tag in the usual ground', s => { s.usualGround = '<b>'; }, 'usualGround'],
    ['a tag in a tinted type', s => { s.tints = [{ types: ['<b>'], color: '#fff8' }]; }, 'tints.0.types.0'],
    ['an unsafe map id', s => { s.id = 'x"y'; }, 'may only hold'],
    ['a reserved map id', s => { s.id = 'constructor'; }, 'id must be'],
    ['a sheet outside its folder', s => { s.sheet!.art = '../secret'; }, 'sheet.art'],
    ['a color that ends the style', s => { s.styles[0].ground!.wash = 'red;background:url(x)'; }, 'a color'],
    ['a pattern without end', s => { s.styles[0].paint = [{ kind: 'bars', count: 1e9, step: 2, length: 1, width: 1, colors: ['#fff'] }]; }, 'count'],
    ['a field no game update knows', s => { Object.assign(s, { sparkle: 1 }); }, 'sparkle is not a field'],
    ['more pictures than a map may have', s => { s.features = Array.from({ length: 201 }, (_, i) => ({ id: `f${i}`, sprite: 'tower', at: [i % 20, 2], size: 20 })); }, 'features'],
    ['no styles', s => { Object.assign(s, { styles: null }); }, 'styles is missing'],
  ] as [string, (s: MapSceneryDefinition) => void, string][])('refuses %s', async (_what, edit, message) => {
    await expect(importing(edit)).rejects.toThrow(message);
  });

  it('refuses two entries for one map, and more entries than there can be maps', async () => {
    await refusal((_b, c) => { c.mapScenery!.push(testScenery()); }).toThrow('is there twice');
    await refusal((_b, c) => { c.mapScenery = Array.from({ length: 501 }, (_, i) => ({ id: `m${i}`, styles: [] })); }).toThrow('the most is 500');
  });

  it('takes an old version without it, and says what a deploy does', async () => {
    const { content, warnings } = await unpack((_b, c) => { delete c.mapScenery; });
    expect(content).not.toHaveProperty('mapScenery');
    expect(warnings.join()).toContain('Map scenery');
  });
});

describe('tile type looks', () => {
  const importing = (look: unknown) => (_b: ContentBundle, c: ContentSnapshot) => { c.tileTypes!.find(t => t.id === 'test_road')!.look = look as TileTypeLook; };

  it('come over as they are, an empty one too', async () => {
    for (const look of [{}, { as: 'field', ground: 'test_marsh', wash: '#e6d9bc78' }] as TileTypeLook[]) {
      expect((await unpack(importing(look))).content.tileTypes!.find(t => t.id === 'test_road')!.look).toEqual(look);
    }
  });

  it('are refused with what the game itself refuses, and with unsafe ids', async () => {
    await refusal(importing({ as: 'field', sparkle: 1 })).toThrow('look.sparkle is not a field here');
    await refusal(importing({ as: 'field', ground: 'test_road' })).toThrow('look.ground must be another tile type');
    await refusal(importing({ as: 'field', ground: '<b>marsh' })).toThrow(/ground/);
    await refusal(importing({ as: 'field', shore: { types: ['<b>marsh'] } })).toThrow(/types/);
  });
});

describe('round trip', () => {
  it('brings back every section exactly', async () => {
    const unpacked = await unpack(b => { b.artwork = [{ kind: 'item', id: 'sword', sha256: SHA, bytes: 10 }]; });
    expect(unpacked).toMatchObject({ name: 'Winter', needs: currentNeeds(), warnings: [], artwork: [{ kind: 'item', id: 'sword' }] });
    expect(unpacked.content).toEqual(JSON.parse(JSON.stringify(createBundle(VERSION, seed, [], '').content)));
  });

  it('accepts room ids made from a place', async () => {
    const { content } = await unpack((_b, c) => { c.world.tiles[0].id = 'cave:2,4'; });
    expect(content.world.tiles[0].id).toBe('cave:2,4');
  });

  it('leaves email addresses out of design notes', () => {
    const note = { id: 'n', title: 'T', body: 'B', author: 'someone@example.com', createdAt: '', updatedAt: '' };
    expect(createBundle(VERSION, { ...seed, designNotes: [note] }, [], '').content.designNotes![0].author).toBe('staff');
  });

  it('says it needs the later of the server and the version', () => {
    const needs = { gameVersion: '2999.1.1.1', schemaVersion: '1.1' };
    expect(createBundle({ ...VERSION, needs }, seed, [], '')).toMatchObject({ gameVersion: '2999.1.1.1', schemaVersion: currentNeeds().schemaVersion });
    expect(bundle()).toMatchObject({ gameVersion: GAME_VERSION });
  });
});

describe('what an import refuses', () => {
  it('files that are something else, too large, or a bomb', async () => {
    await expect(unpackBundle(Buffer.from('hello'))).rejects.toThrow('not an exported version');
    await expect(unpackBundle(gzipSync('{oops'))).rejects.toThrow('not an exported version');
    await expect(unpackBundle(gzipSync('null'))).rejects.toThrow('not an exported version');
    await expect(unpackBundle(Buffer.alloc(16 * 1024 * 1024 + 1))).rejects.toThrow('16 MB');
    await expect(unpackBundle(gzipSync(Buffer.alloc(65 * 1024 * 1024)))).rejects.toThrow('too much data');
    await expect(unpackBundle(gzipSync(`{${'"a":0,'.repeat(1000)}"a":0}`))).rejects.toThrow('too much data');
    await expect(unpackBundle(gzipSync(`${'['.repeat(101)}${']'.repeat(101)}`))).rejects.toThrow('too much data');
    await expect(unpackBundle(gzipSync(JSON.stringify(['\\",{['.repeat(2000), Array(2000).fill(0)])))).rejects.toThrow('not an exported version');
    await expect(unpackBundle(gzipSync(`[${'[],'.repeat(2_000_000)}[]]`))).rejects.toThrow('too much data');
  });

  it('another format, and fields or sections from a newer update', async () => {
    await refusal(b => { Object.assign(b, { format: 'x' }); }).toThrow('not an exported version');
    await refusal(b => { Object.assign(b, { formatVersion: 2 }); }).toThrow('Update the game first');
    await refusal(b => { b.gameVersion = 'latest'; }).toThrow('gameVersion');
    await refusal((_b, c) => { Object.assign(c, { pets: [] }); }).toThrow('"pets"');
    await refusal((b, c) => { b.gameVersion = '2999.1.1.1'; Object.assign(c.items[0], { sparkle: 1 }); }).toThrow('items.sparkle (1)');
  });

  it.each([
    ['map scenery', (c: ContentSnapshot) => c.mapScenery![0], /Map scenery, "test_map": sparkle is not a field here\./],
    ['a lore page', (c: ContentSnapshot) => c.lore![0], /Lore[^,]*, "[^"]+": the page has unknown field\(s\): sparkle\.(?!\.)/],
    ['a theme', (c: ContentSnapshot) => c.themes![0], /Themes, "moss": Unknown field 'sparkle'\.(?!\.)/],
    ['an emote', (c: ContentSnapshot) => c.emotes![0], /Emotes, "flex":[^.]*sparkle[^.]*\.(?!\.)/],
    ['a cosmetic', (c: ContentSnapshot) => c.cosmetics![0], /Cosmetics, "moss_dye":[^.]*sparkle[^.]*\.(?!\.)/],
    ['a cutscene', (c: ContentSnapshot) => c.cutscenes![0], /Cutscenes, "arrival": the scene has unknown field\(s\): sparkle\.(?!\.)/],
  ])('a new field in %s, blaming the content only when the update is no newer', async (_what, entryOf, message) => {
    const from = (gameVersion: string) => unpack((b, c) => { b.gameVersion = gameVersion; Object.assign(entryOf(c), { sparkle: 1 }); }).catch((err: Error) => err.message);
    expect(await from(GAME_VERSION)).toMatch(message);
    expect(await from(GAME_VERSION)).not.toContain('Update the game');
    expect(await from('2999.1.1.1')).toMatch(message);
    expect(await from('2999.1.1.1')).toMatch(/It was made with a newer game update\. Update the game first\.$/);
  });

  it('missing or wrongly shaped sections', async () => {
    await refusal((_b, c) => { delete (c as Partial<ContentSnapshot>).items; }).toThrow('Items are missing');
    await refusal((_b, c) => { Object.assign(c, { items: {} }); }).toThrow('Items: not a list');
    await refusal((_b, c) => { Object.assign(c, { world: null }); }).toThrow('can\'t be brought in');
    await refusal((_b, c) => { Object.assign(c, { items: [null] }); }).toThrow('Items, entry 1');
  });

  it.each([
    ['a reserved id', (c: ContentSnapshot) => { c.items[0].id = 'constructor'; }, 'reserved'],
    ['a prototype id', (c: ContentSnapshot) => { c.items[0].id = '__proto__'; }, 'may only hold'],
    ['a path in an id', (c: ContentSnapshot) => { c.items[0].id = 'a/../b'; }, 'may only hold'],
    ['markup in an id', (c: ContentSnapshot) => { c.zones[0].id = 'x"onclick=1'; }, 'may only hold'],
    ['an id used twice', (c: ContentSnapshot) => { c.items[1].id = c.items[0].id; }, 'is there twice'],
    ['markup in a name', (c: ContentSnapshot) => { c.monsters[0].name = '<img src=x onerror=alert(1)>'; }, 'HTML tag'],
    ['text that hides', (c: ContentSnapshot) => { c.monsters[0].name = 'Rat\u202eevil'; }, 'hidden characters'],
    ['text for a number', (c: ContentSnapshot) => { Object.assign(c.monsters[0], { hp: '<b>1' }); }, 'hp'],
    ['an unknown choice', (c: ContentSnapshot) => { Object.assign(c.items[0], { rarity: 'x" onload="' }); }, 'rarity'],
    ['a script as a portrait', (c: ContentSnapshot) => { c.npcs![0].artworkUrl = 'javascript:alert(1)'; }, 'https address'],
    ['a color that ends the style', (c: ContentSnapshot) => { c.tileTypes![0].color = 'red;background:url(x)'; }, 'not a color'],
    ['a quest goal of an unknown kind', (c: ContentSnapshot) => { Object.assign(c.quests![0].objectives[0], { kind: 'constructor' }); }, 'kind must be one of'],
    ['a wrong value inside a goal', (c: ContentSnapshot) => { c.quests![0].objectives = [{ kind: 'kill', monsterId: 'a"b', count: 1 }]; }, 'objectives.0.monsterId'],
    ['a skill that would hit forever', (c: ContentSnapshot) => { c.skills!.find(s => s.activeEffects?.length)!.activeEffects![0].hitCount = 1e9; }, 'hitCount'],
    ['a quest step far away', (c: ContentSnapshot) => { c.quests![0].objectives[0].stage = 1e12; }, 'objectives.0.stage'],
    ['a quest reward without end', (c: ContentSnapshot) => { c.quests![0].rewards = [{ kind: 'item', itemId: c.items[0].id, quantity: 1e12 }]; }, 'rewards.0.quantity'],
    ['part of an item', (c: ContentSnapshot) => { c.quests![0].rewards = [{ kind: 'item', itemId: c.items[0].id, quantity: 1.5 }]; }, 'rewards.0.quantity'],
    ['a first clear without end', (c: ContentSnapshot) => { c.dungeons = [dungeonPaying(c, { maxQty: 1e12 })]; }, 'firstClearRewards.0.maxQty'],
    ['fewer than no items', (c: ContentSnapshot) => { c.dungeons = [dungeonPaying(c, { minQty: -1 })]; }, 'firstClearRewards.0.minQty'],
    ['an entry with too much in it', (c: ContentSnapshot) => { Object.assign(c.monsters[0], { extra: Array(60_000).fill(0) }); }, 'too much data'],
    ['an entry with too many fields', (c: ContentSnapshot) => { Object.assign(c.monsters[0], manyFields(300_000)); }, 'too much data'],
    ['too many kinds of unknown field', (c: ContentSnapshot) => { Object.assign(c.monsters[0], manyFields(101)); }, 'too many fields'],
    ['two rooms in one place', (c: ContentSnapshot) => { Object.assign(c.world.tiles[1], { mapId: c.world.tiles[0].mapId, col: c.world.tiles[0].col, row: c.world.tiles[0].row }); }, 'two rooms at'],
  ])('%s', async (_what, edit, message) => {
    await refusal((_b, c) => edit(c)).toThrow(message);
  });

  it('an artwork list with odd or repeated names', async () => {
    await refusal(b => { b.artwork = [{ kind: 'item', id: '../x', sha256: SHA, bytes: 1 }]; }).toThrow('artwork list');
    await refusal(b => { b.artwork = [{ kind: 'item', id: 'x', sha256: 'nope', bytes: 1 }]; }).toThrow('artwork list');
    await refusal(b => { b.artwork = [{ kind: 'item', id: 'x', sha256: SHA, bytes: 1 }, { kind: 'item', id: 'x', sha256: SHA, bytes: 1 }]; }).toThrow('twice');
  });
});

describe('what an import tells', () => {
  it('drops fields no game update knows, and says so', async () => {
    const { content, warnings } = await unpack((_b, c) => {
      Object.assign(c.items[0], { oldField: { deep: 1 } });
      Object.assign(c.world, { legacy: true });
      Object.assign(c.quests![0].objectives[0], { note: 'x' });
    });
    expect(warnings.join()).toContain('items.oldField (1)');
    expect(warnings.join()).toContain('world.legacy (1)');
    expect(warnings.join()).toContain('quests.objectives.note (1)');
    expect(content.items[0]).not.toHaveProperty('oldField');
    expect(content.world).not.toHaveProperty('legacy');
    expect(content.quests![0].objectives[0]).not.toHaveProperty('note');
  });

  it('treats a field cleared to an empty text as no field, and keeps an empty text that is allowed', async () => {
    const { content, warnings } = await unpack((_b, c) => {
      Object.assign(c.npcs![0], { artworkUrl: '', greeting: '' });
      c.world.tiles[0].requiredItemId = '';
    });
    expect(content.npcs![0]).not.toHaveProperty('artworkUrl');
    expect(content.npcs![0].greeting).toBe('');
    expect(content.world.tiles[0]).not.toHaveProperty('requiredItemId');
    expect(warnings).toEqual([]);
    await refusal((_b, c) => { c.world.tiles[0].zone = ''; }).toThrow('zone');
  });

  it('lets other work run while it reads a large version', async () => {
    const packed = await packBundle(bundle((_b, c) => {
      const [monster] = c.monsters;
      c.monsters = Array.from({ length: 10_000 }, (_, i) => ({ ...monster, id: `m${i}`, drops: Array.from({ length: 30 }, () => ({ itemId: 'a', chance: 0 })) }));
    }));
    const order: string[] = [];
    const parse = vi.spyOn(JSON, 'parse').mockImplementationOnce(text => {
      const value = JSON.parse(text);
      setImmediate(() => order.push('other work'));
      return value;
    });
    await unpackBundle(packed).then(() => order.push('read'));
    parse.mockRestore();
    expect(order).toEqual(['other work', 'read']);
  });

  it('drops a __proto__ key without following it', async () => {
    const raw = gunzipSync(await packBundle(bundle())).toString().replace('"items":[{', '"items":[{"__proto__":{"rarity":"x"},');
    const { content } = await unpackBundle(gzipSync(raw));
    expect(Object.keys(content.items[0])).not.toContain('__proto__');
    expect(Object.getPrototypeOf(content.items[0])).toBe(Object.prototype);
  });

  it('names sections that stay as they are live, outside portraits and unknown picture kinds', async () => {
    const { warnings, artwork } = await unpack((b, c) => {
      delete c.worldEvents;
      c.npcs![0].artworkUrl = 'https://pictures.example/a.png';
      b.artwork = [{ kind: 'hologram' as never, id: 'x', sha256: SHA, bytes: 1 }];
    });
    expect(warnings.join()).toContain('World events');
    expect(warnings.join()).toContain('pictures.example');
    expect(warnings.join()).toContain('1 pictures');
    expect(artwork).toEqual([]);
  });
});
