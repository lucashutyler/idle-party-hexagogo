import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonDefinition, ThemeDesign, ThemeSubmission } from '@idle-party-rpg/shared';
import { AnalyticsService } from '../src/analytics/AnalyticsService.js';
import type { AnalyticsState, AnalyticsStore } from '../src/analytics/AnalyticsStore.js';
import { GameOutcomeRecorder } from '../src/analytics/GameOutcomeRecorder.js';
import type { OutcomeSources } from '../src/analytics/GameOutcomeRecorder.js';
import type { OutcomeStore } from '../src/analytics/OutcomeStore.js';
import { SessionWatch } from '../src/auth/SessionWatch.js';
import type { JsonSessionStore } from '../src/auth/JsonSessionStore.js';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { ForecastService } from '../src/game/ForecastService.js';
import type { UsernameKeyed } from '../src/game/UsernameKeyed.js';
import { ReportService } from '../src/moderation/ReportService.js';
import { BroadcastService } from '../src/staff/BroadcastService.js';
import type { BroadcastRecord } from '../src/staff/BroadcastService.js';
import { GiftCodeService } from '../src/staff/GiftCodeService.js';
import type { GiftCodeSet } from '../src/staff/GiftCodeService.js';
import { GiftService } from '../src/staff/GiftService.js';
import type { GiftBatch } from '../src/staff/GiftService.js';
import { PlayerWatch } from '../src/staff/PlayerWatch.js';
import type { PlayerViewRecord } from '../src/staff/PlayerWatch.js';
import { StaffAudiences } from '../src/staff/StaffAudience.js';
import { ThemeSubmissionService } from '../src/themes/ThemeSubmissionService.js';
import { MessageIntake } from '../src/ws/MessageIntake.js';
import { BATTLE, NOON, WarWorld } from './guildWarFixture.js';
import { memoryLog, memoryUses } from './staffFixture.js';
import { testTheme } from './testTheme.js';

const OLD = 'Ada';
const NEW = 'Zelda';
const NAMES_OLD = /\bAda\b/;
const BOSS = { email: 'boss@x.test', label: 'Boss' };
const ADA_AS_STAFF = { email: 'ada@x.test', label: OLD };

/** Where the old name stays on purpose. See docs/architecture/social.md → Renames. */
const KEPT = [
  /\.renames\[/, // which name became which
  /^pm\.staleSaves\[/, // the old file, until the next save has deleted it
  /\.(title|body)$/, // what a notification said
  /\.(combatLog|log)\[\d+\]\.text$/, // journal lines
  /^disk\.battles/, // a guild battle, blow by blow
  /\.log\[\d+\]\.fighters/,
  /^pm\.rosters\..*\.log\[\d+\]\.key$/, // tells players online that the old name has gone
  /(\.resolution|\.decision|\.log\.entries\[\d+\]|^(gifts|codes|views)\[\d+\])\.(by|offBy)$/, // the staff member who acted
  /\.audienceLabel$/, // who staff picked, in words
  /\.deps\.(store|useStore)\.|\.store\.saved\[/, // files, written a moment later and checked on their own
];

type Outside = ReturnType<typeof outsideServices>;
interface World extends Outside { w: WarWorld; systems: UsernameKeyed[] }

/** Every place under `root` that holds the old name, by path. */
function placesNaming(root: Record<string, unknown>): string[] {
  const found: string[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown, path: string): void => {
    if (KEPT.some(kept => kept.test(path))) return;
    if (typeof value === 'string') {
      if (NAMES_OLD.test(value)) found.push(path);
      return;
    }
    if (typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    if (value instanceof Map) {
      for (const [key, held] of value) {
        visit(key, `${path}<key>`);
        visit(held, `${path}<${String(key)}>`);
      }
    } else if (value instanceof Set) {
      [...value].forEach((held, i) => visit(held, `${path}{${i}}`));
    } else if (Array.isArray(value)) {
      value.forEach((held, i) => visit(held, `${path}[${i}]`));
    } else {
      for (const [key, held] of Object.entries(value)) {
        if (NAMES_OLD.test(key)) found.push(`${path}.${key}`);
        visit(held, `${path}.${key}`);
      }
    }
  };
  for (const [name, value] of Object.entries(root)) visit(value, name);
  return found;
}

function refusal(answer: unknown): void {
  if (answer !== null && answer !== true && answer !== undefined) throw new Error(`Refused: ${JSON.stringify(answer)}`);
}

function outsideServices(w: WarWorld) {
  const account = (name: string) => ({ username: name, email: `${name.toLowerCase()}@x.test` });
  const accountStore = {
    findByUsername: (name: string) => (w.accountNames.includes(name) ? account(name) : null),
    findByEmail: (email: string) => w.accountNames.map(account).find(a => a.email === email) ?? (email === BOSS.email ? { username: 'Boss', email, role: 'superadmin' } : null),
    getAllUsernames: () => w.accountNames,
    getAllAccounts: () => w.accountNames.map(account),
  } as unknown as AccountStore;
  const playerManager = () => w.pm;
  const contentStore = () => w['content'];
  const audiences = new StaffAudiences({ playerManager, accountStore, contentStore });
  const analyticsStore = { loadState: async () => ({ people: {}, aliases: {}, openVisits: {} }), saveState: async () => {}, appendVisits: async () => {}, readVisits: async () => [], deleteVisitsBefore: async () => {} };
  const outcomeStore = { days: async () => [], loadDay: async () => undefined, saveDay: async () => {}, deleteDaysBefore: async () => {} };
  const stores = { gifts: memoryLog<GiftBatch>(), codes: memoryLog<GiftCodeSet>(), uses: memoryUses(), broadcasts: memoryLog<BroadcastRecord>(), views: memoryLog<PlayerViewRecord>(), themes: memoryLog<ThemeSubmission>() };
  return {
    stores,
    services: {
      forecaster: new ForecastService(),
      sessionWatch: new SessionWatch({ on: () => {}, has: () => true } as unknown as JsonSessionStore, () => false),
      messageIntake: new MessageIntake(() => Date.now(), () => {}),
      analytics: new AnalyticsService(analyticsStore as unknown as AnalyticsStore, {
        playerFacts: () => null, questFinishedAt: () => null, contentTutorialQuest: () => null, accounts: () => [], characters: () => [],
      }),
      outcomes: new GameOutcomeRecorder(outcomeStore as unknown as OutcomeStore, { isLeftOut: () => false } as unknown as OutcomeSources),
      reports: new ReportService({ load: async () => [], save: async () => {} }),
      gifts: new GiftService({ playerManager, contentStore, audiences, store: stores.gifts }),
      giftCodes: new GiftCodeService({ playerManager, contentStore, audiences, accountStore, store: stores.codes, useStore: stores.uses }),
      broadcasts: new BroadcastService({ playerManager, audiences, store: stores.broadcasts }),
      playerWatch: new PlayerWatch({ playerManager, accountStore, store: stores.views }),
      themeSubmissions: new ThemeSubmissionService(stores.themes, () => true),
    },
  };
}

/** Ada is also on the staff, and has acted on others. */
async function actAsStaff(services: Outside['services'], theme: ThemeDesign): Promise<void> {
  const { gifts, broadcasts, giftCodes, playerWatch, reports, themeSubmissions } = services;
  const audience = { kind: 'players', usernames: ['Bo'] };
  await gifts.send(ADA_AS_STAFF, gifts.preview(ADA_AS_STAFF, audience, { gold: 5 }).previewId, undefined);
  await broadcasts.send(ADA_AS_STAFF, broadcasts.preview(ADA_AS_STAFF, { audience, text: 'Back at noon' }).previewId);
  const codes = await giftCodes.create(ADA_AS_STAFF, { label: 'Fair', kind: 'shared', code: 'AUTUMNFAIR', uses: 5, contents: { gold: 5 }, expiresAt: Date.now() + 1e8 });
  await giftCodes.turnOff(ADA_AS_STAFF, codes.id);
  await playerWatch.start(ADA_AS_STAFF, 'Bo');
  await reports.submit({ reporter: 'Bo', target: 'Cy', reason: 'spam', details: '', history: [] });
  expect(await reports.resolve(reports['reports'].at(-1)!.id, 'dismissed', '', OLD)).toBe(true);
  await themeSubmissions.handle('Bo', { type: 'submit_theme', theme, showName: true });
  expect(await themeSubmissions.decline(themeSubmissions.list()[0].id, OLD, 'No.')).toMatchObject({ success: true });
}

/** Ada has used everything there is, and others have dealt with her. */
async function busyWorld(): Promise<World> {
  vi.setSystemTime(NOON);
  const w = new WarWorld();
  await w.start();
  const { pm } = w;
  const { services, stores } = outsideServices(w);
  await services.analytics.load();
  await services.outcomes.load();
  pm.followRenames(...Object.values(services));
  const systems = pm['usernameKeyed'];

  for (const system of systems) {
    const { take } = system as { take?: (name: string) => void };
    take?.call(system, OLD);
  }

  pm.cosmeticGrants.add(OLD, 'moss_dye');
  const row = { rank: 1, score: 5, username: OLD };
  const run = { startsAt: NOON, endsAt: NOON + 1e9 };
  const definition = { id: 's', name: 'S', description: 'S', schedule: { kind: 'quarterly' }, ladders: [] };
  Object.assign(pm.seasons, {
    current: { ...run, occurrence: 's@2', definition, players: new Map([[OLD, { xp: 5, level: 1 }]]), guilds: new Map() },
    past: [{ ...run, occurrence: 's@1', name: 'S', ladders: [{ id: 'l', name: 'L', board: { kind: 'guild_xp' }, rows: [row] }, { id: 't', name: 'T', board: { kind: 'arena', arenaId: 'pit' }, rows: [{ rank: 1, score: 5, members: [OLD, 'Bo'] }] }], owed: [{ username: OLD, cosmeticIds: [], places: [] }] }],
  });
  pm['emoteLimits'].take(OLD);
  pm['arenaLimits'].take(OLD);
  pm.arenas.parts.book.propose('pit', OLD, [{ username: OLD, gridPosition: 0 }, { username: 'Bo', gridPosition: 1 }]);
  pm.arenas.parts.book.state.tournaments.push({ id: 't', entrants: [], rounds: [], owed: [{ username: OLD, place: 1, cosmeticIds: [] }] } as never);

  refusal(pm.friends.sendRequest('Bo', OLD) === 'created' ? null : 'request');
  refusal(pm.friends.acceptRequest(OLD, 'Bo'));
  pm.friends.sendRequest(OLD, 'Cy');
  pm.friends.sendRequest('Dee', OLD);
  for (const name of [OLD, 'Bo', 'Gil']) w.session(name).grantGold(5_000);
  w.session(OLD).addToInventory('gem', 20);
  refusal(pm.proposeTrade(OLD, 'Bo', [{ itemId: 'gem', quantity: 1 }], 5));
  refusal(pm.sendGift(OLD, 'Bo', 'gem', 1, 5));
  refusal(pm.sendGift('Bo', OLD, null, 0, 5));
  expect(pm.market.list(OLD, 'gem', 1, 500)).toMatchObject({ ok: true });
  const { listingId } = pm.market.list(OLD, 'gem', 1, 500);
  expect(pm.market.buy('Bo', listingId!, 500)).toMatchObject({ ok: true });
  const job = { recipeId: 'r', choice: {}, escrow: [], tipGold: 1, createdAt: Date.now() };
  pm.commissions.add({ ...job, owner: OLD, crafter: 'Bo' });
  pm.commissions.add({ ...job, owner: 'Bo', crafter: OLD });
  pm.dungeonRecords.recordClear({ id: 'den', name: 'Den', floors: [] } as unknown as DungeonDefinition, {
    durationMs: 5, damage: { dealt: new Map([[OLD, 5]]), taken: new Map([[OLD, 5]]) }, party: [{ username: OLD, className: 'Knight', level: 1 }],
  });

  refusal(pm.sendPlayerChat(OLD, 'global', '', 'hello there everyone'));
  refusal(pm.sendPlayerChat(OLD, 'dm', 'Bo', 'only for you'));
  refusal(pm.sendPlayerChat('Bo', 'dm', OLD, 'and back to you'));
  refusal(pm.sendPlayerChat(OLD, 'dm', 'Eve', 'we have not met'));
  const heard = w.session('Bo').getChatHistory().find(line => line.senderUsername === OLD)!;
  refusal(pm.reactToChat(OLD, heard.id, '👍', true));
  refusal(pm.handleGuildAlliance(OLD, { type: 'offer_guild_alliance', target: 'Owls' }));
  w.session('Dee').blockUser(OLD, 'all');
  pm.away.set({ ...w.session('Gil').toSaveData(), username: 'Abroad', blockedUsers: { [OLD]: 'all' } });
  w.session('Bo').setChatFocus({ channelType: 'dm', channelId: OLD });
  pm.homes['visits'].set('Bo', { owner: OLD, inside: OLD }).set(OLD, { owner: 'Gil', inside: '' });
  pm.homes['watching'].add(OLD);
  pm.hallFloors['viewers'].set(OLD, { guildId: 'g', sent: '' });
  pm.hallFloors['editLimits'].take(OLD);
  for (const limits of ['editLimits', 'visitLimits', 'inviteLimits'] as const) pm.homes[limits].take(OLD);
  w.session(OLD).postInnNotice(['level']);
  w.session('Bo').setPartyAutoAccept({ invites: { users: [OLD] }, requests: { users: [OLD] } });
  pm.notify.notify(OLD, 'friend_request_received', { fromUsername: 'Fay' });
  pm.notify.notify(OLD, 'server_announcement', { title: 't', body: 'b' }, { dedupeKey: 'once', withinMs: 1e9 });
  pm.notify.notify('Fay', 'friend_request_received', { fromUsername: OLD });
  pm.outbox.takeSend('email', OLD);
  pm.outbox.takeSend('discord', OLD);

  for (const name of [OLD, 'Bo', 'Gil']) pm.ensureParty(name);
  refusal(pm.inviteToParty(OLD, 'Gil'));
  refusal(pm.inviteToParty('Bo', OLD));
  for (const [who, inviter] of [[OLD, 'Bo'], ['Cy', OLD]]) pm['trips'].set(who, { partyId: 'p', inviter, targetTileId: '' });
  pm['headings'].set('p', { target: OLD, orderedBy: OLD, pickUp: true, accept: [], targetTileId: '' });
  const group = { dungeonId: 'den', roomId: 'keep', entries: [], expiresAt: 0 };
  const { entries, offers, groups, declines, notes } = pm.dungeonFinder as unknown as { notes: Map<string, unknown>; entries: unknown[]; offers: Map<string, unknown>; groups: unknown[]; declines: Map<string, number[]> };
  entries.push({ id: 'e', partyId: 'p', players: [OLD, 'Bo'], rooms: new Map(), since: 0 });
  offers.set('o', { ...group, id: 'o', accepted: new Set([OLD]) });
  groups.push({ ...group, id: 'g', partyId: 'p', origins: new Map([[OLD, 'p']]), asked: true, missed: [OLD], present: [OLD], check: { until: 0, ready: new Set([OLD]) } });
  declines.set(OLD, [0]);
  notes.set(OLD, { text: 'Hello.', at: 0 });
  for (const name of [OLD, 'Cy']) pm['friendInviteWaits'].set(name, { username: OLD } as never);
  w.session('Bo')['craftQueue'].jobs.push({ recipeId: 'r', commission: { id: 'c', owner: OLD } } as never);
  w.guild(w.lanterns).level = { xp: 5, today: { day: 1, members: [{ username: OLD, xp: 5 }] } };
  w.guild(w.lanterns).perks = ['bigger-bank'];
  refusal(pm.createGuildEvent(OLD, 'Raid night', Date.now() + 3 * 3_600_000));
  refusal(pm.answerGuildEvent('Bo', w.guild(w.lanterns).events![0].id, 'going'));
  refusal(w.assign(OLD, 'keep', OLD, 'Bo'));
  refusal(w.assign('Dee', 'keep', 'Dee'));
  await w.battle(BATTLE);

  services.sessionWatch.watch({ close: () => {}, on: () => {} } as never, { username: OLD, sessionId: 's', expiresAt: Date.now() + 1e9 });
  services.messageIntake.connect(OLD).receive('not json' as never);
  services.analytics.recordBatch({ visitId: 'visit-0001', device: 'phone', events: [{ kind: 'view', view: 'hero' }] }, { deviceToken: 'a', signedIn: true, username: OLD });
  services.outcomes.event([OLD], 'gold_trades_earned', 5);
  services.forecaster.allowRequest(OLD);
  await services.reports.submit({ reporter: OLD, target: 'Bo', reason: 'spam', details: '', history: [] });
  await services.reports.submit({ reporter: 'Bo', target: OLD, reason: 'spam', details: '', history: [] });
  const audience = { kind: 'players', usernames: [OLD, 'Bo'] };
  services.gifts.preview(BOSS, audience, { gold: 5 });
  services.broadcasts.preview(BOSS, { audience, text: 'Down at ten' });
  const { id: setId } = await services.giftCodes.create(BOSS, { label: 'Party', kind: 'shared', code: 'SUMMERPARTY', uses: 5, contents: { gold: 5 }, expiresAt: Date.now() + 1e8 });
  expect(setId).toBeTruthy();
  await services.giftCodes.redeem(OLD, 'SUMMERPARTY');
  const { id: _id, ...theme } = testTheme();
  expect(await services.themeSubmissions.handle(OLD, { type: 'submit_theme', theme, showName: true })).not.toHaveProperty('error');
  await actAsStaff(services, theme);
  await w.save();
  vi.setSystemTime(w.war.data.nextAt!);
  for (let i = 0; i < 3 && !await w.war.tick(); i++);
  await services.playerWatch.start(BOSS, OLD);
  return { w, services, systems, stores };
}

const rootsOf = ({ w, services }: World): Record<string, unknown> => ({ pm: w.pm, ...services });

/** Leaks right after the rename, then those once everything has been saved. */
async function leaksOf(world: World): Promise<string[]> {
  world.w.accountNames = world.w.accountNames.map(name => (name === OLD ? NEW : name));
  expect(world.w.pm.renamePlayer(OLD, NEW)).toBe('moved');
  const atOnce = placesNaming(rootsOf(world));
  await world.w.save();
  return [...atOnce, ...placesNaming(rootsOf(world))];
}

describe('the old name after a rename', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is nowhere in memory or in what is saved, apart from history', async () => {
    const world = await busyWorld();
    expect(placesNaming(rootsOf(world)).length).toBeGreaterThan(50);
    expect(await leaksOf(world)).toEqual([]);
    const { battles, guilds, players, mailboxes, journal, war } = world.w.disk;
    expect(placesNaming({ 'disk.battles': battles, guilds, players, mailboxes, journal, war })).toEqual([]);
    const { gifts, codes, uses, views, themes } = world.stores;
    expect(placesNaming({ gifts: gifts.saved, codes: codes.saved, uses: await uses.load(), views: views.saved, themes: themes.saved })).toEqual([]);
  });

  it('stays on what the player did as staff', async () => {
    const world = await busyWorld();
    await leaksOf(world);
    const { gifts, codes, broadcasts, views, themes } = world.stores;
    expect(gifts.saved.map(gift => gift.by)).toEqual([OLD]);
    expect(broadcasts.saved.map(sent => sent.by)).toEqual([OLD]);
    expect(codes.saved.at(-1)).toMatchObject({ by: OLD, offBy: OLD });
    expect(views.saved.map(view => view.by)).toEqual([OLD, 'Boss']);
    expect(themes.saved.at(-1)).toMatchObject({ author: 'Bo', decision: { by: OLD } });
    expect(world.services.reports['reports'].at(-1)?.resolution?.by).toBe(OLD);
  });

  it('is found when any one system misses the rename', async () => {
    const count = (await busyWorld()).systems.length;
    const unnoticed: string[] = [];
    for (let i = 0; i < count; i++) {
      const world = await busyWorld();
      const missed = world.systems[i];
      const name = Object.entries(world.w.pm).find(([, held]) => held === missed)?.[0] ?? `${missed.constructor.name} ${i}`;
      world.systems.splice(i, 1);
      if ((await leaksOf(world)).length === 0) unnoticed.push(name);
    }
    expect(unnoticed).toEqual([]);
  }, 60_000);

  const indexSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

  it('reaches every service the server makes outside PlayerManager', () => {
    const listed = [...indexSource.matchAll(/followRenames\((.*)\);/g)].flatMap(([, names]) => names.split(', '));
    expect(listed).toEqual(expect.arrayContaining([
      'friendRequestLimits', 'sessionWatch', 'messageIntake', 'analytics', 'outcomes', 'reports', 'gifts', 'giftCodes', 'broadcasts', 'playerWatch', 'themeSubmissions',
      'viewerCounts(messageIntake)',
    ]));
  });

  it('is not what an open connection goes on acting under', () => {
    for (const line of [
      'const currentName = liveNameOf(ws, connectedAs, playerManager);',
      'const intake = messageIntake.connect(currentName);',
      'const tracked = analytics.connect(currentName, req.url);',
      'const username = currentName();',
      'themeSubmissions.handle(currentName, msg)',
    ]) expect(indexSource).toContain(line);
  });
});
