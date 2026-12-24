import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WS_CLOSE_VIEW_ENDED } from '@idle-party-rpg/shared';
import { ServerBattleTimer } from '../src/game/ServerBattleTimer.js';
import { PlayerWatch, VIEW_LASTS_MS, VIEW_PUSH_EVERY_MS, viewIdOf } from '../src/staff/PlayerWatch.js';
import type { PlayerViewRecord } from '../src/staff/PlayerWatch.js';
import { MessageIntake } from '../src/ws/MessageIntake.js';
import { StaffWorld, memoryLog } from './staffFixture.js';

const SUPER = { email: 'super@x.test', label: 'Super' };

class Socket {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  sent: any[] = [];
  closed: [number, string] | null = null;
  private listeners: Record<string, ((data?: any) => void)[]> = {};
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  on(event: string, listener: (data?: any) => void): void { (this.listeners[event] ??= []).push(listener); }
  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    this.closed = [code, reason];
    this.readyState = 3;
    this.listeners.close?.forEach(listener => listener());
  }
  say(msg: object): void { this.listeners.message?.forEach(listener => listener(JSON.stringify(msg))); }
  of(type: string): any[] { return this.sent.filter(msg => msg.type === type); }
}

describe('viewing a player', () => {
  let world: StaffWorld;
  let store: ReturnType<typeof memoryLog<PlayerViewRecord>>;
  let watch: PlayerWatch;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    world = new StaffWorld();
    await world.boot();
    for (const name of ['Super', 'Admin', 'Anna']) await world.join(name);
    world.accounts.Super.role = 'superadmin';
    world.accounts.Admin.role = 'admin';
    store = memoryLog<PlayerViewRecord>();
    watch = new PlayerWatch({ playerManager: () => world.pm, accountStore: world.accountStore, store });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const connect = (id: string, email: string | undefined = SUPER.email): Socket => {
    const ws = new Socket();
    watch.connect(ws, id, email, new MessageIntake(() => Date.now(), () => {}).connect('view by Super'));
    return ws;
  };
  const open = async (): Promise<{ id: string; ws: Socket }> => {
    const { id } = await watch.start(SUPER, 'anna');
    return { id, ws: connect(id) };
  };

  it('logs who looked, at whom, from when to when', async () => {
    const { ws } = await open();
    expect(store.saved).toMatchObject([{ by: 'Super', byEmail: SUPER.email, username: 'Anna' }]);
    expect(watch.list()).toMatchObject([{ open: true }]);
    await vi.advanceTimersByTimeAsync(5_000);
    ws.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.saved[0].endedAt! - store.saved[0].startedAt).toBe(5_000);
    expect(watch.list()[0].open).toBeUndefined();
  });

  it('shows nothing when the look can\'t be logged', async () => {
    store.save = async () => { throw new Error('disk full'); };
    await expect(watch.start(SUPER, 'Anna')).rejects.toThrow('disk full');
    expect(watch.list()).toEqual([]);
  });

  it('sends the state again only where it changed, on a timer', async () => {
    const { ws } = await open();
    expect(ws.of('state')[0]).toMatchObject({ username: 'Anna', character: { className: 'Knight' }, social: { blockedUsers: {} } });
    await vi.advanceTimersByTimeAsync(VIEW_PUSH_EVERY_MS);
    expect(ws.of('state')).toHaveLength(2);
    expect(ws.of('state')[1].unchangedFields).toContain('character');
  });

  it('never counts as the player being online, and leaves their recap and account alone', async () => {
    const session = world.pm.getSessionByUsername('Anna')!;
    const login = vi.spyOn(world.pm, 'login');
    const before = JSON.stringify(session.toSaveData());
    const lastActive = vi.mocked(world.accountStore.updateLastActive).mock.calls.length;
    const online = world.pm.getOnlinePlayers();
    const connections = world.pm.connectionCount;
    const { ws } = await open();
    ws.say({ type: 'ack_recap', id: 'x' });
    ws.say({ type: 'presence', visible: true });
    ws.say({ type: 'mark_all_notifications_read' });
    expect(world.pm.getOnlinePlayers()).toEqual(online);
    expect(online).not.toContain('Anna');
    expect(world.pm.connectionCount).toBe(connections);
    ws.close();
    expect(login).not.toHaveBeenCalled();
    expect(world.accountStore.updateLastActive).toHaveBeenCalledTimes(lastActive);
    expect(JSON.stringify(session.toSaveData())).toBe(before);
  });

  it('sends the player nothing while someone looks', async () => {
    const player = await world.join('Busy', { stayOnline: true });
    player.send.mockClear();
    const flush = vi.spyOn(ServerBattleTimer.prototype, 'flushPending');
    const { id } = await watch.start(SUPER, 'Busy');
    const ws = connect(id);
    ws.say({ type: 'request_state' });
    expect(ws.of('state')).toHaveLength(2);
    expect(ws.of('combat')).toHaveLength(2);
    expect(flush).not.toHaveBeenCalled();
    expect(player.send).not.toHaveBeenCalled();
  });

  it('shows the set looks of the fight, as the player sees them', async () => {
    const look = { effect: 'frost', color: '#8fd8ff' } as const;
    vi.spyOn(world.pm.getSessionByUsername('Anna')!, 'getCombatLook').mockReturnValue({ setLook: look });
    const { ws } = await open();
    const looks = () => ws.of('combat').at(-1)?.snapshot.units.flatMap((unit: { setLook?: object }) => unit.setLook ?? []);
    for (let i = 0; i < 120 && !looks()?.length; i++) await vi.advanceTimersByTimeAsync(1_000);
    expect(looks()).toEqual([look]);
  });

  it.each([
    { type: 'set_class', className: 'Mage' },
    { type: 'leave_party' },
    { type: 'run' },
    { type: 'destroy_items', itemId: 'gem', count: 1 },
    { type: 'send_chat', channelType: 'global', channelId: 'global', text: 'hi' },
    { type: 'use_emote', emoteId: 'wave' },
    { type: 'set_victory_pose', emoteId: null },
    { type: 'send_gift', targetUsername: 'Super', itemId: 'gem', quantity: 1 },
    { type: 'block_user', username: 'Super', level: 'all' },
    { type: 'set_cutscene_autoplay', enabled: false },
  ])('refuses $type on the server', async message => {
    const session = world.pm.getSessionByUsername('Anna')!;
    const { ws } = await open();
    const before = JSON.stringify(session.toSaveData());
    ws.say(message);
    expect(ws.of('error')).toMatchObject([{ code: 'view_only' }]);
    expect(JSON.stringify(session.toSaveData())).toBe(before);
  });

  it('answers only what reads: the bestiary and the Codex', async () => {
    const { ws } = await open();
    Object.assign(world.content, { getTileType: () => undefined, getAllDungeons: () => ({}) });
    ws.say({ type: 'request_bestiary' });
    ws.say({ type: 'request_codex' });
    ws.say({ type: 'sync_chat', sinceId: null });
    ws.say({ type: 'view_player', username: 'Super' });
    expect(new Set(ws.sent.map(msg => msg.type))).toEqual(new Set(['state', 'combat', 'bestiary', 'codex', 'error']));
  });

  it('shows a lore page the player has found, and no other', async () => {
    const page = (id: string, monsterId: string) => ({ id, title: id, text: `About ${id}.`, triggers: [{ kind: 'monster', monsterId }] });
    Object.assign(world.content, { contentEpoch: 98, getAllLore: () => ({ known: page('known', 'toad'), hidden: page('hidden', 'ghost') }) });
    world.pm.getSessionByUsername('Anna')!['codex'].noteFight(['toad'], {} as never);
    const { ws } = await open();
    ws.say({ type: 'request_lore', loreId: 'known' });
    ws.say({ type: 'request_lore', loreId: 'hidden' });
    expect(ws.of('lore_page')).toEqual([
      { type: 'lore_page', loreId: 'known', page: { id: 'known', title: 'known', text: 'About known.' } },
      { type: 'lore_page', loreId: 'hidden', page: null },
    ]);
  });

  it('lets staff browse the Market but not use it', async () => {
    const page = vi.spyOn(world.pm.market, 'page').mockReturnValue({ type: 'market_page' } as never);
    const buy = vi.spyOn(world.pm.market, 'buy');
    const { ws } = await open();
    ws.say({ type: 'request_market', view: 'browse', query: { text: 'vest' } });
    expect(page).toHaveBeenCalledWith('Anna', 'browse', { text: 'vest' });
    expect(ws.of('market_page')).toHaveLength(1);
    ws.say({ type: 'market_buy', listingId: 'mkt_1', price: 5 });
    expect(ws.of('error')).toMatchObject([{ code: 'view_only' }]);
    expect(buy).not.toHaveBeenCalled();
  });

  it('answers what the Season tab asks, as the player, without using up their requests', async () => {
    const season = vi.spyOn(world.pm, 'buildSeason').mockReturnValueOnce({ type: 'season', past: [] }).mockReturnValueOnce('Busy.');
    const { ws } = await open();
    ws.say({ type: 'request_season' });
    ws.say({ type: 'request_season' });
    expect(season).toHaveBeenCalledWith('Anna', { watching: true });
    expect(ws.of('season')).toHaveLength(1);
    expect(ws.of('error')).toEqual([{ type: 'error', message: 'Busy.', code: 'season_refused' }]);
  });

  it('answers what the inn window asks, and posts nothing', async () => {
    const board = vi.spyOn(world.pm, 'buildInnBoard').mockReturnValueOnce({ type: 'inn_board', notices: [], more: 0 }).mockReturnValueOnce('Not here.');
    const post = vi.spyOn(world.pm, 'postInnNotice');
    const { ws } = await open();
    ws.say({ type: 'request_inn_board' });
    ws.say({ type: 'request_inn_board' });
    expect(board).toHaveBeenCalledWith('Anna');
    expect(ws.of('inn_board')).toHaveLength(1);
    expect(ws.of('error')).toEqual([{ type: 'error', message: 'Not here.', code: 'party_refused' }]);
    ws.say({ type: 'post_inn_notice', aims: ['level'] });
    expect(ws.of('error').at(-1)).toMatchObject({ code: 'view_only' });
    expect(post).not.toHaveBeenCalled();
  });

  it('answers what the homes and guild hall windows ask, without taking a place in them', async () => {
    const { ws } = await open();
    ws.say({ type: 'request_homes' });
    expect(ws.of('homes')).toMatchObject([{ plans: [], homes: [] }]);
    ws.say({ type: 'request_guild_hall_floor', guildId: 'g' });
    expect(ws.of('error')).toMatchObject([{ code: 'hall_refused' }]);
    ws.say({ type: 'visit_home', owner: 'Admin' });
    expect(ws.of('error').at(-1)).toMatchObject({ code: 'view_only' });
  });

  it('answers what the arena window asks, as the player, and signs up nobody', async () => {
    const arenas = vi.spyOn(world.pm, 'buildArenas').mockReturnValueOnce({ type: 'arenas', arenas: [] }).mockReturnValueOnce('Busy.');
    const match = vi.spyOn(world.pm, 'readArenaMatch').mockResolvedValue('Gone.');
    const change = vi.spyOn(world.pm, 'changeArenaTeam');
    const { ws } = await open();
    ws.say({ type: 'request_arenas' });
    ws.say({ type: 'request_arenas' });
    ws.say({ type: 'request_arena_match', matchId: 'a1' });
    await vi.waitFor(() => expect(ws.of('error')).toMatchObject([{ message: 'Busy.', code: 'arena_refused' }, { message: 'Gone.', code: 'arena_refused' }]));
    expect(arenas).toHaveBeenCalledWith('Anna', { watching: true });
    expect(match).toHaveBeenCalledWith('Anna', 'a1', { watching: true });
    expect(ws.of('arenas')).toHaveLength(1);
    ws.say({ type: 'arena_propose', arenaId: 'pit' });
    expect(ws.of('error').at(-1)).toMatchObject({ code: 'view_only' });
    expect(change).not.toHaveBeenCalled();
  });

  it('answers what the guild room windows ask, as the player, without using up their requests', async () => {
    const war = vi.spyOn(world.pm, 'buildGuildWar').mockReturnValue({ type: 'guild_war' } as never);
    const history = vi.spyOn(world.pm, 'buildGuildWarHistory').mockReturnValue('Not found.');
    const { id, ws } = await open();
    ws.say({ type: 'request_guild_war' });
    ws.say({ type: 'request_guild_war_history', roomId: 'keep', before: 4 });
    expect(war).toHaveBeenCalledWith('Anna', { watching: true });
    expect(history).toHaveBeenCalledWith('Anna', 'keep', 4, { watching: true });
    expect(ws.of('guild_war')).toHaveLength(1);
    expect(ws.of('error')).toEqual([{ type: 'error', message: 'Not found.', code: 'guild_refused' }]);
    ws.say({ type: 'set_guild_war_ready', ready: true });
    expect(ws.of('error')).toMatchObject([{ code: 'guild_refused' }, { code: 'view_only' }]);

    expect(watch.usernameViewedIn(id, SUPER.email)).toBe('Anna');
    expect(watch.usernameViewedIn(id, 'admin@x.test')).toBeUndefined();
    ws.close();
    expect(watch.usernameViewedIn(id, SUPER.email)).toBeUndefined();
  });

  it('shows the timed bosses the player sees, and never sends the party at one', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    const bosses = [{ id: 'warden', name: 'Warden', description: 'Rises.', tileId: 'r', roomName: 'Pond', startsAt: 1, endsAt: 2, stoodDown: true as const }];
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({ ...real, bosses });
    const challenge = vi.spyOn(world.pm, 'handleChallengeBoss');
    const { ws } = await open();
    expect(ws.of('state')[0].bosses).toEqual(bosses);
    ws.say({ type: 'challenge_boss' });
    expect(ws.of('error')).toMatchObject([{ code: 'view_only' }]);
    expect(challenge).not.toHaveBeenCalled();
  });

  it('shows that there are guild rooms', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({ ...real, social: { ...real.social!, guildWarRev: '7' } });
    const { ws } = await open();
    expect(ws.of('state')[0].social.guildWarRev).toBe('7');
  });

  it('says nothing when the themes window asks for the player\'s submissions', async () => {
    const { ws } = await open();
    ws.say({ type: 'request_theme_submissions' });
    expect(new Set(ws.sent.map(msg => msg.type))).toEqual(new Set(['state', 'combat']));
  });

  it('answers nothing about cutscenes, and acks none for the player', async () => {
    const intro = { id: 'intro', name: 'Intro', triggers: [], cast: [], steps: [{ id: 's1', kind: 'say', text: 'Hi.' }] };
    Object.assign(world.content, { contentEpoch: 99, getAllCutscenes: () => ({ intro }) });
    const session = world.pm.getSessionByUsername('Anna')!;
    const at = Date.now();
    session['cutscenes'].reach(intro as never, { first: () => true, again: true }, new Map([['intro', intro as never]]), at);
    expect(session.getState([]).cutscenes).toEqual({ next: { id: 'intro', at } });
    const { ws } = await open();
    ws.say({ type: 'request_cutscene', cutsceneId: 'intro' });
    ws.say({ type: 'ack_cutscene', cutsceneId: 'intro', at });
    ws.say({ type: 'npc_talked', npcId: 'x' });
    expect(ws.of('state')[0]).not.toHaveProperty('cutscenes');
    expect(new Set(ws.sent.map(msg => msg.type))).toEqual(new Set(['state', 'combat']));
    expect(session.getState([]).cutscenes).toBeDefined();
  });

  it('leaves out chat, blocks, notifications, recaps, emails and any field nobody listed', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({
      ...real,
      awayRecap: 'SECRET', awayRecapItemDefinitions: 'SECRET', dungeonResult: 'SECRET', chatSeenAt: 'SECRET', email: 'SECRET', somethingNew: 'SECRET',
      social: {
        ...real.social, blockedUsers: { SECRET: 'all' }, chatPreferences: { dmTarget: 'SECRET' }, notifications: ['SECRET'],
        notificationPreferences: 'SECRET', privacy: 'SECRET', guildMutes: ['SECRET'], mailbox: [{ id: 'g', fromUsername: 'Bert', sentAt: 1, gold: 5, message: 'SECRET' }], somethingNew: 'SECRET',
      },
    } as never);
    const { ws } = await open();
    expect(ws.of('state')[0].social.mailbox).toEqual([{ id: 'g', fromUsername: 'Bert', sentAt: 1, gold: 5 }]);
    expect(JSON.stringify(ws.sent)).not.toContain('SECRET');
    expect(JSON.stringify(ws.sent)).not.toContain('@x.test');
  });

  it('shows what the dungeon finder is doing for the player, and what mentoring offers them', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    const dungeonFinder = { step: 'queued', dungeonIds: ['crypt'], since: 1 } as const;
    const mentoring = { on: true, minLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 };
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({
      ...real, dungeonFinder: { ...dungeonFinder, dungeonIds: ['crypt'] }, dungeonFinderNote: 'Bye.', social: { ...real.social!, mentoring },
    });
    const { ws } = await open();
    expect(ws.of('state')[0]).toMatchObject({ dungeonFinder, dungeonFinderNote: 'Bye.', social: { mentoring } });
  });

  it('shows what the player wears, and neither buys nor changes any of it', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    const cosmetics = { owned: [{ id: 'moss', kind: 'dye' as const, name: 'Moss', colors: ['#446633'] }], worn: { dye: 'moss' } };
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({ ...real, cosmetics });
    const set = vi.spyOn(world.pm, 'setCosmetics');
    const buy = vi.spyOn(world.pm.getSessionByUsername('Anna')!, 'buyCosmetic');
    const { ws } = await open();
    expect(ws.of('state')[0].cosmetics).toEqual(cosmetics);
    ws.say({ type: 'set_cosmetics', dye: null });
    expect(ws.of('error')).toMatchObject([{ code: 'view_only' }]);
    ws.say({ type: 'buy_cosmetic', cosmeticId: 'moss', seenPrice: 1 });
    expect(set).not.toHaveBeenCalled();
    expect(buy).not.toHaveBeenCalled();
  });

  it('shows what the player\'s standing opens', async () => {
    const factionUnlocks = { owls: [{ tier: 1, kind: 'title' as const, name: 'the Early' }] };
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({ ...world.pm.buildWholeState('Anna')!, factionUnlocks });
    expect((await open()).ws.of('state')[0].factionUnlocks).toEqual(factionUnlocks);
  });

  it('shows how much the player staked at dice, and never rolls for them', async () => {
    const real = world.pm.buildWholeState('Anna')!;
    vi.spyOn(world.pm, 'buildWholeState').mockReturnValue({ ...real, diceStakedToday: 30 });
    const play = vi.spyOn(world.pm.getSessionByUsername('Anna')!, 'playDice');
    const { ws } = await open();
    expect(ws.of('state')[0].diceStakedToday).toBe(30);
    ws.say({ type: 'play_dice', stake: 10, bet: 'under', seenPays: 2 });
    expect(ws.of('error')).toMatchObject([{ code: 'view_only' }]);
    expect(play).not.toHaveBeenCalled();
  });

  it('opens a view only for the super admin who asked for it', async () => {
    const { id } = await watch.start(SUPER, 'Anna');
    world.accounts.Admin.role = 'superadmin';
    for (const ws of [connect(id, 'admin@x.test'), connect(id, ''), connect('made-up')]) {
      expect(ws.closed?.[0]).toBe(WS_CLOSE_VIEW_ENDED);
      expect(ws.sent).toEqual([]);
    }
  });

  it('ends when the admin loses the role, when it runs out and when the player leaves', async () => {
    const first = await open();
    world.accounts.Super.role = 'admin';
    await vi.advanceTimersByTimeAsync(VIEW_PUSH_EVERY_MS);
    expect(first.ws.closed).toEqual([WS_CLOSE_VIEW_ENDED, 'Only super admins can view a player.']);
    world.accounts.Super.role = 'superadmin';

    const second = await open();
    vi.setSystemTime(Date.now() + VIEW_LASTS_MS);
    await vi.advanceTimersByTimeAsync(VIEW_PUSH_EVERY_MS);
    expect(second.ws.closed?.[1]).toContain('run out');
    expect(connect(second.id).closed?.[1]).toContain('run out');

    const third = await open();
    await world.pm.banPlayer('Anna');
    await vi.advanceTimersByTimeAsync(VIEW_PUSH_EVERY_MS);
    expect(third.ws.closed?.[1]).toContain('isn\'t in the game');
    await expect(watch.start(SUPER, 'Anna')).rejects.toThrow('no game to look at');
  });

  it('keeps one page per view, and can be opened again after a reload', async () => {
    const { id, ws } = await open();
    const again = connect(id);
    expect(ws.closed?.[0]).toBe(WS_CLOSE_VIEW_ENDED);
    expect(watch.list()[0].open).toBe(true);
    expect(watch.sessionViewedBy(SUPER.email)?.username).toBe('Anna');
    again.close();
    expect(watch.sessionViewedBy(SUPER.email)).toBeUndefined();
    expect(connect(id).of('state')).toHaveLength(1);
  });

  it('answers a page of the view about the player in it, not the admin', async () => {
    const { id, ws } = await open();
    const who = (url: string, email = SUPER.email) => watch.sessionForPage(url, 'Super', email)?.username;
    expect(who('/m/scenery')).toBe('Super');
    expect(who(`/m/scenery?watch=${id}`)).toBe('Anna');
    expect(who(`/m/scenery?watch=${id}`, 'admin@x.test')).toBeUndefined();
    ws.close();
    expect(who(`/m/scenery?watch=${id}`)).toBeUndefined();
  });

  it('shows the world events the player sees', async () => {
    const event = { id: 'moon', name: 'Moon' };
    const session = world.pm.getSessionByUsername('Anna')!;
    const getState = session.getState.bind(session);
    vi.spyOn(session, 'getState').mockImplementation((...args) => ({ ...getState(...args), worldEvents: [event] }) as never);
    const { ws } = await open();
    expect(ws.of('state')[0].worldEvents).toEqual([event]);
  });

  it('refuses an admin with no player name of their own', async () => {
    await expect(watch.start({ email: 'env@x.test', label: 'env@x.test' }, 'Anna')).rejects.toThrow('player name');
  });
});

it('reads the view from the socket address', () => {
  expect(viewIdOf('/?partial=1&watch=abc')).toBe('abc');
  expect(viewIdOf('/?partial=1')).toBeNull();
  expect(viewIdOf(undefined)).toBeNull();
});
