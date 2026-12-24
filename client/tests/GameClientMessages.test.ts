import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerErrorCode } from '@idle-party-rpg/shared';
import { DEFAULT_GUILD_PERMISSIONS, DEFAULT_MARKET_QUERY, DEFAULT_THEME_COLORS, emptyNotificationPreferences } from '@idle-party-rpg/shared';
import { GameClient, isUnreadRefusal } from '../src/network/GameClient';
import { clientMessageProblem } from '../../server/src/ws/clientMessageSchemas';
import { MessageIntake } from '../../server/src/ws/MessageIntake';

type Sent = Record<string, unknown> & { type: string };

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static latest: FakeSocket;
  static made = 0;
  readyState = FakeSocket.OPEN;
  sent: Sent[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    FakeSocket.latest = this;
    FakeSocket.made++;
  }
  send(data: string): void { this.sent.push(JSON.parse(data) as Sent); }
  close(): void { this.readyState = 3; }
}

const LONG_NAME = 'Zoë "The Big Bad Wolf" 🐺 O\'Neil';
const choice = { targetKey: 'sword', insertItemId: 'ruby', socketIndex: 0 };
const offer = [{ itemId: 'herb', quantity: 99 }];

const CALLS: ((c: GameClient) => unknown)[] = [
  c => c.sendMoveTo('room-1', { col: -3, row: 4 }, ['level']),
  c => c.sendMoveTo('room-1'),
  c => c.sendInspectLock({ kind: 'room', tileId: 'room-1' }),
  c => c.sendInspectLock({ kind: 'door', tileId: 'room-1', fromTileId: 'room-2' }),
  c => c.sendStopTravel(), c => c.sendRun(), c => c.sendSetAutoRun(true),
  c => c.sendCombatView(true),
  c => c.requestForecast({ kind: 'room', tileId: 'room-1' }),
  c => c.requestForecast({ kind: 'dungeon', dungeonId: 'crypt' }),
  c => c.requestBestiary(), c => c.requestCodex(),
  c => c.sendSetCombatPrefs(25), c => c.sendAckRecap('r1'), c => c.sendAckDungeonResult('d1'),
  c => c.sendEnterDungeon(1, 2, 'crypt'), c => c.sendLeaveDungeon(), c => c.sendEnterTransition('room-1'),
  c => c.sendEquipSkill('bash', 0), c => c.sendUnequipSkill(1), c => c.sendSetActionOrder(['bash', 'attack']), c => c.sendSetClass('Knight'),
  c => c.sendEquipItem('sword'), c => c.sendUnequipItem('mainhand'), c => c.sendDestroyItems('sword', 2), c => c.sendEquipItemForceDestroy('sword'),
  c => c.resetXpRate(),
  c => c.sendShopBuy('herb', 2.5), c => c.sendBuyCosmetic('moss', 40), c => c.sendSetCosmetics({ dye: 'moss', title: null }), c => c.sendSetVictoryPose('flex'), c => c.sendSetVictoryPose(null), c => c.sendUseEmote('wave'), c => c.sendPlayDice(10, 'under', 2), c => c.sendShopSell('herb', 99, 40), c => c.sendShopSellMany(offer, 40), c => c.sendSalvageItems('sword', 1),
  c => c.sendLearnRecipe('scroll'), c => c.sendBindTown(), c => c.sendUsePortal('portal'), c => c.sendUsePortal('rune~troom-1'), c => c.sendCraftRune('carve', 'room-1'), c => c.sendUseWaypoint('room-1'), c => c.sendRecall(), c => c.sendHarvest(), c => c.sendChallengeBoss(),
  c => c.sendSaveLoadout('Tank'), c => c.sendUpdateLoadout('l1'), c => c.sendRenameLoadout('l1', LONG_NAME), c => c.sendDeleteLoadout('l1'),
  c => c.sendApplyLoadout('l1'),
  c => c.sendCraftQueue('potion'), c => c.sendCraftQueue('socket', choice), c => c.sendCraftQueue('sharpen', { targetKey: 'sword' }),
  c => c.sendArtisanOrder('socket', choice),
  c => c.sendCommissionRequest(LONG_NAME, 'socket', choice, 50), c => c.sendCommissionRequest('Mira', 'socket', choice, 0),
  c => c.sendCommissionRespond('c1', true), c => c.sendCommissionWithdraw('c1'),
  c => c.sendSetPotionBelt(0, 'potion'), c => c.sendSetPotionBelt(1, null), c => c.sendDrinkElixir('elixir'), c => c.sendVoteBoon('offer', 'boon'), c => c.sendUseCombatScroll(7, 'scroll', 4), c => c.sendUseCombatScroll(7, 'scroll', 4, 'bash'), c => c.sendCraftCancel(0),
  c => c.sendAcceptQuest('q'), c => c.sendTurnInQuest('q'), c => c.sendAbandonQuest('q'), c => c.sendQuestScreenOpened('codex'),
  c => c.sendRequestLore('harbor_1'), c => c.sendRequestCutscene('intro'), c => c.ackCutscene({ id: 'intro', at: 1_800_000_000_000 }), c => c.leaveCutscene({ id: 'intro', at: 1_800_000_000_000 }), c => c.sendNpcTalked('mira'), c => c.sendSetCutsceneAutoplay(false),
  c => c.sendRequestSeason(), c => c.sendRequestMarket('mine'), c => c.sendRequestMarket('browse', { ...DEFAULT_MARKET_QUERY, text: 'vest', itemId: 'vest~u1' }), c => c.sendMarketList('herb', 99, 120, { feePercent: 5, hours: 48 }), c => c.sendMarketBuy('mkt_1', 120), c => c.sendMarketCancel('mkt_1'),
  c => c.sendViewPlayer(LONG_NAME),
  c => c.sendRequestArenas(), c => c.sendArenaPropose('pit'), c => c.sendArenaAnswer('t1', true), c => c.sendArenaWithdraw('t1'), c => c.sendArenaUsePositions('t1'),
  c => c.sendArenaEnterTournament('pit', 'cup', 't1'), c => c.sendRequestArenaMatch('0a1b'),
  c => c.sendReactChat('m1', '❤️', true), c => c.sendAnswerMessageRequest(LONG_NAME, false), c => c.requestPlayerLocations(),
  c => c.sendSetPrivacy({ directMessages: 'known', friendRequests: 'nobody', shareLocation: false }),
  c => c.sendFriendRequest('Mira'), c => c.sendAcceptFriendRequest('Mira'), c => c.sendDeclineFriendRequest('Mira'),
  c => c.sendRevokeFriendRequest('Mira'), c => c.sendRemoveFriend('Mira'),
  c => c.sendRequestFriendInvites(), c => c.sendCreateFriendInvite(), c => c.sendRevokeFriendInvite('i1'), c => c.sendBlockUser('Mira', 'all'),
  c => c.sendRequestWorlds(), c => c.sendVisitWorld('westmarch'), c => c.sendLeaveVisit(),
  c => c.sendRequestThemeSubmissions(), c => c.sendWithdrawTheme('s1'), c => c.sendSubmitTheme({ name: 'Moss', colors: DEFAULT_THEME_COLORS }, true),
  c => c.sendReportPlayer('Mira', 'spam', 'x'.repeat(500)), c => c.sendUnblockUser('Mira'),
  c => c.sendMarkNotificationRead('n1'), c => c.sendMarkAllNotificationsRead(), c => c.sendDismissNotification('n1'), c => c.sendClearAllNotifications(),
  c => c.sendSetNotificationPreferences(emptyNotificationPreferences()),
  c => c.sendRegisterPushSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
  c => c.sendUnregisterPushSubscription('https://fcm.googleapis.com/fcm/send/abc'),
  c => c.sendSetChatFocus('dm', LONG_NAME), c => c.sendSetChatFocus(null, null),
  c => c.sendCreateGuild('Lanterns', 'LAN'), c => c.sendCreateGuild('Lanterns'),
  c => c.sendSetGuildInfo({ motd: '' }), c => c.sendSetGuildInfo({ description: 'x'.repeat(1000) }), c => c.sendSetGuildTag('LAN'),
  c => c.sendSetGuildRank('Mira', 'officer'), c => c.sendTransferGuildLeadership('Mira'),
  c => c.sendSetGuildPermissions(DEFAULT_GUILD_PERMISSIONS, 'member'), c => c.sendRequestGuildLog(),
  c => c.sendRequestGuildBank('g1'), c => c.sendRequestGuildBank('g1', true), c => c.sendGuildBankDeposit('g1', 'sword', 3), c => c.sendGuildBankDeposit('g1', null, 500),
  c => c.sendGuildBankWithdraw('g1', 'sword', 3), c => c.sendGuildBankWithdraw('g1', null, 500), c => c.sendRequestGuildAchievements(), c => c.sendRequestGuildProgress('g1'), c => c.sendBuyGuildPerk('g1', 'p1', 2), c => c.sendSetGuildHallStyle('g1', null),
  c => c.sendSetGuildBankLimits({ officer: { items: null, gold: 5 }, member: { items: 0, gold: 0 }, recruit: { items: 0, gold: 0 } }),
  c => c.sendRequestGuildWar(), c => c.sendSetGuildWarReady(true), c => c.sendSetGuildWarTeam('room-1', [{ username: LONG_NAME, position: 8 }]), c => c.sendSetGuildWarTeam('room-1', []),
  c => c.sendRequestGuildWarHistory(), c => c.sendRequestGuildWarHistory('room-1', 12),
  c => c.sendCreateGuildEvent('Raid night', 1_800_000_000_000), c => c.sendCreateGuildEvent('Raid night', 1_800_000_000_000, 'crypt'),
  c => c.sendCancelGuildEvent('e1'), c => c.sendAnswerGuildEvent('e1', 'maybe'),
  c => c.sendRequestGuildList({}), c => c.sendRequestGuildList({ search: 'lan', page: 2 }), c => c.sendRequestGuildLeaderboard(),
  c => c.sendRequestDungeonRecords(), c => c.sendRequestDungeonRecords('crypt'),
  c => c.sendApplyGuild('g1'), c => c.sendWithdrawGuildApplication('g1'), c => c.sendAnswerGuildApplication('Mira', true),
  c => c.sendSetGuildListing(true, null), c => c.sendMuteGuildMember('Mira', 60), c => c.sendMuteGuildMember('Mira', null),
  c => c.sendUnmuteGuildMember('Mira'), c => c.sendDeleteGuildMessage('m1'), c => c.sendLeaveGuild(), c => c.sendInviteGuild('Mira'),
  c => c.sendOfferGuildAlliance('[OWL]'), c => c.sendAnswerGuildAlliance('g1', true), c => c.sendWithdrawGuildAlliance('g1'), c => c.sendEndGuildAlliance('a1'),
  c => c.sendAcceptGuildInvite('g1'), c => c.sendDeclineGuildInvite('g1'), c => c.sendKickGuildMember('Mira'),
  c => c.sendCreateParty(), c => c.sendInviteParty('Mira'), c => c.sendLeaveParty(), c => c.sendKickPartyMember('Mira'),
  c => c.sendSetPartyGridPosition(4), c => c.sendSetPartyGridPosition(4, 'h1'),
  c => c.sendPromotePartyLeader('Mira'), c => c.sendDemotePartyMember('Mira'), c => c.sendTransferPartyOwnership('Mira'),
  c => c.sendAcceptPartyInvite('p1'), c => c.sendDeclinePartyInvite('p1'), c => c.sendRevokePartyInvite('Mira'), c => c.sendStopPartyTrip(),
  c => c.sendJoinDungeonFinder(['crypt']), c => c.sendJoinDungeonFinder(['crypt', 'den', 'mine'], 5), c => c.sendLeaveDungeonFinder(),
  c => c.sendAnswerDungeonOffer('g1', true), c => c.sendReadyDungeonGroup('g1', false),
  c => c.sendRequestInnBoard(), c => c.sendPostInnNotice(['level', 'quests', 'newcomers']), c => c.sendRemoveInnNotice(),
  c => c.sendRequestPartyJoin('Mira'), c => c.sendWithdrawPartyJoinRequest(),
  c => c.sendAnswerPartyJoinRequest('Mira', true, true), c => c.sendAnswerPartyJoinRequest('Mira', false),
  c => c.sendGoToPlayer('Mira'), c => c.sendGoToPlayer('Mira', { pickUp: true, accept: ['level'] }),
  c => c.sendSetMentor(true),
  c => c.sendSetPartyAutoAccept({ invites: { mode: 'off', users: [] }, requests: { mode: 'off', users: [] } } as unknown as Parameters<GameClient['sendSetPartyAutoAccept']>[0]),
  c => c.sendHireHenchman('squire'), c => c.sendHireHenchman('squire', 'h1'), c => c.sendDismissHenchman('h1'),
  c => c.sendChat('dm', LONG_NAME, 'x'.repeat(500)), c => c.sendChat('server', '', 'hello'), c => c.sendSyncChat(), c => c.sendSyncChat('m1'),
  c => c.sendSetChatPreferences('zone', ''), c => c.sendSetChatSeen(1_800_000_000_000.5),
  c => c.sendProposeTrade('Mira', offer), c => c.sendProposeTrade('Mira', [], 5), c => c.sendCounterTrade('t1', offer), c => c.sendCounterTrade('t1', offer, 500),
  c => c.sendConfirmTrade('t1', 'nonce'), c => c.sendConfirmTrade('t1', 'nonce', { give: 5, get: 0 }), c => c.sendCancelTrade('t1'),
  c => c.sendGift('Mira', 'herb', 3), c => c.sendGoldGift('Mira', 500), c => c.sendDenyGift('g1', true), c => c.sendAcceptGift('g1'), c => c.sendDenyGift('g1'),
];

let client: GameClient;

function everyMessage(): Sent[] {
  FakeSocket.latest.onopen?.();
  FakeSocket.latest.onmessage?.({ data: JSON.stringify({ type: 'state', codexVersion: 1, character: { codexVersion: 1 } }) });
  for (const call of CALLS) call(client);
  return FakeSocket.latest.sent;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  client = new GameClient();
  void client.connect();
});

afterEach(() => {
  client.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('every message the client sends', () => {
  it('passes the server\'s checks', () => {
    const refused = everyMessage().map(msg => clientMessageProblem(msg)).filter(Boolean);
    expect(refused).toEqual([]);
  });

  it('is covered here', () => {
    const source = readFileSync(resolve(__dirname, '../src/network/GameClient.ts'), 'utf8');
    const types = [...source.matchAll(/type: '([a-z_]+)'/g)].map(match => match[1]).filter(type => type !== 'error');
    const sent = new Set(everyMessage().map(msg => msg.type));
    // Sent only when the server's changes-only state can't be applied.
    sent.add('request_state');
    expect([...new Set(types)].filter(type => !sent.has(type))).toEqual([]);
  });

  it('fits within the limits from three tabs, seconds apart', () => {
    let now = 0;
    const intake = new MessageIntake(() => now, () => {});
    const messages = everyMessage();
    for (let tab = 0; tab < 3; tab++) {
      const socket = intake.connect('Mira');
      for (const msg of messages) expect(socket.receive(JSON.stringify(msg)), msg.type).toMatchObject({ ok: true });
      now += 5_000;
    }
  });
});

describe('what the client does when it is turned away', () => {
  it('knows which refusals mean the message was never read', () => {
    const codes: (ServerErrorCode | undefined)[] = [undefined, 'rate_limited', 'invalid_message', 'chat_refused'];
    expect(codes.map(isUnreadRefusal)).toEqual([false, true, true, false]);
  });

  it('waits longer to reconnect after sending too much, and still does', () => {
    const made = FakeSocket.made;
    FakeSocket.latest.onopen?.();
    FakeSocket.latest.onclose?.({ code: 4008 });
    vi.advanceTimersByTime(14_000);
    expect(FakeSocket.made).toBe(made);
    vi.advanceTimersByTime(2_000);
    expect(FakeSocket.made).toBe(made + 1);
  });

  it('reloads instead of reconnecting once signed out', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost', reload });
    const made = FakeSocket.made;
    FakeSocket.latest.onopen?.();
    FakeSocket.latest.onclose?.({ code: 4003 });
    vi.advanceTimersByTime(60_000);
    expect(reload).toHaveBeenCalledOnce();
    expect(FakeSocket.made).toBe(made);
  });
});
