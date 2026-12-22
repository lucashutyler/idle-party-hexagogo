import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { offsetToCube } from '../shared/src/hex/HexUtils';
import { DEFAULT_MAP_ID } from '../shared/src/hex/MapSchema';
import { GAME_PORT } from './ports';

/** Made-up rooms, people and items for the test server only. */
export const ADMIN_EMAIL = 'admin@e2e.test';
export const PROJECTS = ['phone', 'phone-320', 'desktop'] as const;
const HERO_ROLES = ['screens', 'windows', 'sheet', 'cursor', 'view', 'shop', 'quests', 'craft', 'items', 'people', 'mate', 'trade', 'trader', 'guild', 'chat', 'settings', 'live', 'zoom', 'walker', 'alone', 'scene', 'reader', 'colours'] as const;
export type HeroRole = typeof HERO_ROLES[number];
/** Their tests leave a mark that can't be made twice, so a retry gets a hero of its own. */
const ONE_USE_ROLES: readonly HeroRole[] = ['guild', 'quests', 'walker', 'scene', 'reader'];

/** One item of each rarity, the first five from the seed content. */
export const RARITY_SAMPLES = {
  janky: 'rusty_dagger', common: 'leather_vest', uncommon: 'iron_battleaxe', rare: 'magma_boots', heirloom: 'ancestral_blade', epic: 'e2e_epic', legendary: 'e2e_legendary',
};

/** Scenery colors: of two rooms every hero has found, and of one nobody has. */
export const FOUND_COLOR = '#7a4fb0';
export const UNFOUND_COLOR = '#b04f7a';
export const UNFOUND_ROOM = { col: 4, row: 1 };

const START = { col: 2, row: 2 };
const STORY_ROOM = { col: 1, row: 1 };
const EXPLORED = [START, { col: 1, row: 2 }, { col: 3, row: 2 }, { col: 2, row: 1 }, { col: 1, row: 1 }, { col: 3, row: 1 }];

export function heroName(role: HeroRole, project: string, retry = 0): string {
  const again = retry > 0 && ONE_USE_ROLES.includes(role) ? '_again' : '';
  return `${role}_${PROJECTS.findIndex(name => name === project)}${again}`;
}

export function heroEmail(name: string): string {
  return `${name}@e2e.test`;
}

function cubeKey(room: { col: number; row: number }): string {
  const { q, r, s } = offsetToCube(room);
  return `${q},${r},${s}`;
}

/** Players and an admin the server finds on its first start. */
export function writePlayers(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  const createdAt = new Date().toISOString();
  const account = (email: string, username: string, extra = {}) => ({ email, username, verified: true, createdAt, lastActiveAt: null, ...extra });
  const accounts: Record<string, unknown> = { [ADMIN_EMAIL]: account(ADMIN_EMAIL, 'e2e_admin', { role: 'superadmin' }) };
  for (const project of PROJECTS) {
    for (const [role, retry] of HERO_ROLES.flatMap(role => (ONE_USE_ROLES.includes(role) ? [[role, 0], [role, 1]] : [[role, 0]]) as [HeroRole, number][])) {
      const username = heroName(role, project, retry);
      accounts[heroEmail(username)] = account(heroEmail(username), username);
      const partner = role === 'people' || role === 'mate';
      writeFileSync(path.join(dataDir, `${username}.json`), JSON.stringify({
        username,
        battleCount: 0,
        combatLog: [],
        unlockedKeys: EXPLORED.map(cubeKey),
        position: role === 'scene' ? STORY_ROOM : START,
        target: null,
        movementQueue: [],
        partyAutoRun: false,
        character: {
          className: 'Knight', level: 12, xp: 0, gold: 500, equipment: { head: 'janky_helmet' },
          inventory: role === 'colours'
            ? Object.fromEntries(Object.values(RARITY_SAMPLES).map(id => [id, 2]))
            : { mangy_pelt: 30, leather_vest: 2, rusty_dagger: 1, tarnished_ring: 1, ...(role === 'reader' ? { cracked_idol: 1 } : {}) },
        },
        ...(partner ? { partyId: `party_${project}`, partyRole: role === 'people' ? 'owner' : 'member', partyGridPosition: role === 'people' ? 4 : 1 } : {}),
      }));
    }
  }
  writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify(accounts));
}

const ROOMS = [
  { ...START, type: 'plains', zone: 'hatchetmill', name: 'Town Square', shopId: 'e2e_shop', npcId: 'e2e_npc' },
  { ...STORY_ROOM, type: 'plains', zone: 'hatchetmill', name: 'Story Corner', npcId: 'e2e_teller' },
  { col: 2, row: 1, type: 'town', zone: 'hatchetmill', name: "Healer's Hut", entryRequirements: { minLevel: 90 } },
  { ...UNFOUND_ROOM, type: 'forest', zone: 'hatchetmill', name: 'Mossy Clearing', entryRequirements: { minLevel: 90 } },
];

export async function writeContent(): Promise<void> {
  const base = `http://localhost:${GAME_PORT}`;
  const headers = { 'content-type': 'application/json' };
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: ADMIN_EMAIL }) });
  const { token } = await login.json() as { token: string };
  const verified = await fetch(`${base}/auth/verify?token=${token}`);
  const cookie = verified.headers.getSetCookie().map(line => line.split(';')[0]).join('; ');
  const put = async (route: string, body: unknown): Promise<void> => {
    const res = await fetch(`${base}/api/admin/${route}`, { method: 'PUT', headers: { ...headers, cookie }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Test content ${route}: ${res.status} ${await res.text()}`);
  };
  for (const rarity of ['epic', 'legendary'] as const) {
    const id = RARITY_SAMPLES[rarity];
    await put(`items/${id}`, { id, name: `Test ${rarity} ring`, rarity, equipSlot: 'ring', value: 5 });
  }
  await put('shops/e2e_shop', { id: 'e2e_shop', name: 'Test Shop', inventory: [{ itemId: 'leather_vest', price: 5 }, { itemId: 'waterskin', price: 20 }, { itemId: 'iron_battleaxe', price: 99999 }] });
  const quest = { scope: 'solo', rewards: [{ kind: 'gold', amount: 5 }] };
  await put('quests/e2e_pelts', { ...quest, id: 'e2e_pelts', name: 'Pelts for the Tanner', description: 'Bring pelts.', objectives: [{ kind: 'collect', itemId: 'mangy_pelt', count: 99 }] });
  await put('npcs/e2e_npc', { id: 'e2e_npc', name: 'Test Tanner', emoji: '🧔', greeting: 'Hello there.', questIds: ['e2e_pelts'] });
  await put('npcs/e2e_teller', { id: 'e2e_teller', name: 'Test Teller', emoji: '🧙', greeting: 'Sit down.' });
  for (const room of ROOMS) await put('world/tile', room);
  const harbor = { series: 'The Quiet Harbor' };
  await put('lore/e2e_lore_1', {
    ...harbor, id: 'e2e_lore_1', order: 1, title: 'The Night the Bells Stopped Ringing Over the Water', triggers: [{ kind: 'item', itemId: 'cracked_idol' }],
    text: `Nobody in the harbor will say who cut the ropes.\n\n${'The bells are still down there, and on calm nights the nets come up ringing. '.repeat(12)}\n\nNobody mends the nets now.`,
  });
  await put('lore/e2e_lore_2', { ...harbor, id: 'e2e_lore_2', order: 2, icon: '💧', title: 'Fresh Water', text: 'The well went dry the same week.', triggers: [{ kind: 'item', itemId: 'waterskin' }] });
  await put('lore/e2e_lore_3', { ...harbor, id: 'e2e_lore_3', order: 3, title: 'Who Cut the Ropes', text: 'It was the harbormaster.', triggers: [{ kind: 'item', itemId: 'ancestral_blade' }] });
  await put('lore/e2e_lore_4', { id: 'e2e_lore_4', series: 'HarborLedger'.repeat(5), title: 'A Ledger', text: 'Ropes, two. Bells, none.', triggers: [{ kind: 'item', itemId: 'waterskin' }] });
  const foundRooms = [START, STORY_ROOM].map(({ col, row }) => [col, row]);
  await put(`map-scenery/${DEFAULT_MAP_ID}`, {
    styles: [
      { where: { rooms: foundRooms }, over: [{ kind: 'fill', color: FOUND_COLOR }] },
      { where: { rooms: [[UNFOUND_ROOM.col, UNFOUND_ROOM.row]] }, over: [{ kind: 'fill', color: UNFOUND_COLOR }] },
    ],
  });
  await put('cutscenes/e2e_tale', {
    id: 'e2e_tale', name: 'The Old Tale', triggers: [{ kind: 'npc_talk', npcId: 'e2e_teller' }],
    cast: [{ id: 'teller', name: 'Test Teller', portrait: { kind: 'npc', id: 'e2e_teller' } }, { id: 'you', name: 'You', portrait: { kind: 'player' } }],
    steps: [
      { id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'zone', id: 'hatchetmill' } }] },
      { id: 's2', kind: 'enter', actorId: 'teller', at: 'left' },
      { id: 's3', kind: 'enter', actorId: 'you', at: 'right' },
      { id: 's4', kind: 'say', actorId: 'teller', text: 'Long ago, {player}, this town had no name, and the road ran past it without a single house to stop at.' },
      { id: 's5', kind: 'say', actorId: 'you', text: 'What changed?' },
    ],
  });
}
