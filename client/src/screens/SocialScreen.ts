import type { GameClient } from '../network/GameClient';
import type { ServerStateMessage, ClientSocialState, PlayerListEntry, PlayerProfileMessage, TradeOfferItem, TradeState, ItemDefinition, SetDefinition, HiredHenchman, OtherPlayerState, GuildInviteInfo, GuildMemberEntry, AutoAcceptKind, AutoAcceptRule, PartyAutoAccept } from '@idle-party-rpg/shared';
import type { GuildEventAnswer, GuildInfo, GuildRank } from '@idle-party-rpg/shared';
import { GIFT_EXPIRY_MS, MAX_GUILD_TAG, MAX_PARTY_SIZE, guildRankAllows, guildRankOf, parseGuildTag, MIN_GUILD_LEVEL, PARTY_INVITES_PER_MEMBER, CLASS_GLYPHS, classIconHtml, getItemEffectText, listUnequippedEntries, getEquippedItemIds, isBlockedUser, MENTOR_FIGHT_REACH } from '@idle-party-rpg/shared';
import { activeSetLook, cappedInvites, guestRefusalText, isGuestName } from '@idle-party-rpg/shared';
import type { FriendInviteWait, PlayerPlace } from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { noteSubView } from '../network/ActivityTracker';
import { guildHeaderHtml, guildMemberActions, guildRankBadgeHtml, ownGuildRank, sortGuildMembers } from '../ui/guildPanel';
import { allianceOffersCardHtml, allyHtml } from '../ui/guildAlliance';
import { openGuildAlliance } from '../ui/GuildAllianceWindow';
import { HALL_NOT_FOUND_TEXT } from '../ui/guildHall';
import { showToast } from '../ui/Toast';
import { openGuildAchievements } from '../ui/GuildAchievementsWindow';
import { openGuildBank } from '../ui/GuildBankWindow';
import { openGuildManage } from '../ui/GuildManageWindow';
import { openGuildProgress } from '../ui/GuildProgressWindow';
import { canCancelGuildEvent, guildEventHtml, openGuildEventForm, unansweredGuildEvents } from '../ui/guildEvents';
import { WANTS_PARTY_TEXT, guildTagHtml, guildTagOf, mentorOf, playerBadgesHtml, playerNameHtml, taggedNameHtml, wantsPartyOf } from '../ui/guildTag';
import { setLookHtml, setLookWordsHtml } from '../ui/setLook';
import { companionHtml, dyeAttrs, lookBadgeHtml, lookTitleHtml, rosterLookOf, wornNamesHtml } from '../ui/look';
import { placeText } from '../ui/playerPlace';
import { t } from '../i18n';
import { guestOff, guestRefusal, isVisiting } from '../ui/visiting';
import { openGuildFinder } from '../ui/GuildFinder';
import { openGuildWar } from '../ui/GuildWarWindow';
import { muteEndText, openGuildInfoForm, openGuildLog, openGuildMemberRank, openGuildMuteForm } from '../ui/GuildWindows';
import type { WorldCache } from '../network/WorldCache';
import { RARITY_COLORS, RARITY_ORDER, escapeHtml, renderItemIcon, renderEmptySlotIcon } from '../ui/ItemIcon';
import { renderItemPopupContent } from '../ui/ItemPopup';
import { confirmDialog } from '../ui/ConfirmDialog';
import type { ConfirmDialogOptions } from '../ui/ConfirmDialog';
import { bringToFront, release, wireFocusOnInteract } from '../ui/ModalStack';
import { renderAssetImg } from '../ui/assets';
import { reportDialog } from '../ui/ReportDialog';
import { showMapToast } from '../ui/MapToast';
import { classAttackSkill, renderSkillCardMeta } from '../ui/SkillCardChip';
import { partyGridCell } from '../ui/partyGridLayout';
import { deferWhilePressed, setHtml } from '../ui/render';
import { showDungeonGroup } from '../ui/DungeonFinderCard';
import { finderDungeons, openDungeonFinder } from '../ui/DungeonFinderWindow';
import { finderLine, finderPromptKey, groupInvite } from '../ui/dungeonFinderText';
import { closeHallFloor, openHallFloor } from '../ui/openHallFloor';
import { closeHomes, openHomes } from '../ui/openHomes';
import { ownNoticeText } from '../ui/innNoticeText';
import { ROOM_ICONS } from '../ui/RoomActions';
import { renderSegments, wireSegments } from '../ui/Segments';
import { acceptInviteWithConfirm, inviteWhereText, kickConfirmOptions, partyInviteProblem, partySeatsUsed, requestJoinWithConfirm, runEndsWarning } from '../ui/partyInviteActions';
import { openFriendInvites } from '../ui/FriendInvitesWindow';
import { openArena } from '../ui/ArenaWindow';
import { LeaderboardModal } from '../ui/LeaderboardModal';
import { patchRows, playerRowHtml, statusDotHtml } from '../ui/playerRow';
import type { PlayerRowOptions } from '../ui/playerRow';

type SubTab = 'party' | 'people' | 'guild';
type PeopleFilter = 'here' | 'online' | 'friends' | 'guild' | 'recent' | 'wants' | 'mentors' | 'all';
type AutoAcceptScope = keyof Pick<AutoAcceptRule, 'everyone' | 'friends' | 'guild'>;

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: 'party', label: 'Party' },
  { id: 'people', label: 'People' },
  { id: 'guild', label: 'Guild' },
];

/** Old segment ids, and the People filter each opens on. */
const LEGACY_SUB_TABS: Record<string, { tab: SubTab; filter?: PeopleFilter }> = {
  friends: { tab: 'people', filter: 'friends' },
  people_here: { tab: 'people', filter: 'here' },
  users: { tab: 'people', filter: 'friends' },
  friend_requests: { tab: 'people', filter: 'friends' },
  ranks: { tab: 'people', filter: 'all' },
};

const PEOPLE_FILTERS: readonly PeopleFilter[] = ['here', 'online', 'friends', 'guild', 'recent', 'wants', 'mentors', 'all'];
const PEOPLE_FILTER_TITLES: Record<PeopleFilter, string> = {
  here: 'In this room',
  online: 'Online now',
  friends: 'Friends',
  guild: 'Guild',
  recent: 'Partied with lately',
  wants: 'Join any party that invites them',
  mentors: 'Mentors',
  all: 'Everyone',
};
const PEOPLE_ROWS_STEP = 100;
/** How often the People and Guild tabs ask where friends and guildmates are. */
export const PLACES_REFRESH_MS = 10_000;

const SHEET_QUERY = '(max-width: 767px), (max-height: 520px)';
const SEARCH_DEBOUNCE_MS = 120;
const GRID_MOVE_MS = 200;
const GRID_RESYNC_MS = 1500;
const POPUP_MARGIN = 8;
const OFF_ROOM_INVITE_NOTE = 'They travel to your room to join';

function resolveSubTab(requested: string | null): SubTab | null {
  if (!requested) return null;
  if (SUB_TABS.some(t => t.id === requested)) return requested as SubTab;
  return LEGACY_SUB_TABS[requested]?.tab ?? null;
}

function savedPeopleFilter(): PeopleFilter {
  const saved = sessionStorage.getItem('socialPeopleFilter');
  return PEOPLE_FILTERS.includes(saved as PeopleFilter) ? saved as PeopleFilter : 'online';
}

interface PopupItemOptions {
  /** Shown under the label. On a disabled item this says why it is disabled. */
  note?: string;
  disabled?: boolean;
  danger?: boolean;
}

/** `typed` is what gets sent; `shown` follows once the field is left, so typing never repaints the window. */
interface GoldEntry {
  typed: number;
  shown: number;
}

const NO_GOLD: GoldEntry = { typed: 0, shown: 0 };
const DAY_MS = 24 * 60 * 60 * 1000;

/** What a player who came by an invite link waits for, around the inviter's name. */
function friendInviteWaitText({ username, waitingFor, quest }: FriendInviteWait): { title: string; sub: string } {
  const who = `<strong>${escapeHtml(username)}</strong>`;
  switch (waitingFor) {
    case 'tutorial': return { title: `${who} is waiting for you`, sub: `Finish ${quest ? `the quest "${escapeHtml(quest)}"` : 'the tutorial'} to join their party.` };
    case 'free': return { title: `${who} is waiting for you`, sub: 'You join their party after this dungeon.' };
    case 'inviter_online': return { title: `${who} is away`, sub: 'You join their party when they\'re back.' };
    case 'seat': return { title: `${who}'s party is full`, sub: 'You join when a seat is free.' };
    case 'answer': return { title: `You asked to join ${who}'s party`, sub: 'Waiting for their owner or a leader.' };
  }
}

function goldFrom(text: string, available: number): number {
  const digits = text.replace(/\D/g, '');
  return digits === '' ? 0 : Math.min(Number(digits), available);
}

function profileHomeHtml({ home, username }: PlayerProfileMessage): string {
  if (!home) return '';
  const label = home.here ? `Visit ${username}'s home` : `Show ${username}'s home on the map`;
  return `<div class="profile-goto"><button type="button" class="social-action-btn add-friend profile-goto-btn profile-home-btn">${escapeHtml(label)}</button></div>`;
}

export class SocialScreen implements Screen {
  private container: HTMLElement;
  private gameClient: GameClient;
  private worldCache: WorldCache;
  private isActive = false;
  private activeTab: SubTab = resolveSubTab(sessionStorage.getItem('socialSubTab')) ?? 'party';
  private unsubscribe?: () => void;

  private panelContainer!: HTMLElement;
  private segmentsContainer!: HTMLElement;
  private lastSocial: ClientSocialState | null = null;
  private lastState: ServerStateMessage | null = null;
  private peopleSearch = '';
  private peopleFilter: PeopleFilter = savedPeopleFilter();
  private peopleRowLimit = PEOPLE_ROWS_STEP;
  private peopleRowsShown: string[] = [];
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Where friends and guildmates are, only while this screen shows them. */
  private places: ReadonlyMap<string, PlayerPlace> = new Map();
  private placesAskedAt = 0;
  private placesTimer: ReturnType<typeof setInterval> | undefined;
  private guildNameDraft = '';
  private guildTagDraft = '';
  private guildDescriptionOpen = false;
  private readonly leaderboard: LeaderboardModal;

  private popupOverlay: HTMLElement | null = null;
  private popupEl: HTMLElement | null = null;

  /** Wired by App.ts to open the chat popout pre-filled for a DM target. */
  private onDmRequest?: (username: string) => void;

  // Trade modal
  private tradeModalEl: HTMLElement | null = null;
  private tradeSelectedItems = new Map<string, number>(); // itemId → quantity
  /** When viewing an existing trade, the trade ID. null when proposing a new trade. */
  private tradeActiveId: string | null = null;
  /** When proposing a new trade, the target username. */
  private tradeTargetUsername: string | null = null;
  /**
   * Inventory frozen at modal-open time. The picker renders from this snapshot
   * for the modal's whole lifetime so state pushes don't disturb
   * the user's selection (issue #342). The server is the authority on whether
   * the offer is still valid at submission time.
   */
  private tradeInventorySnapshot: Record<string, number> | null = null;
  /**
   * Last-rendered trade-state fingerprint. Tick-driven updates skip the
   * innerHTML rewrite when this hasn't changed, which is the common case
   * while the user is choosing items.
   */
  private lastTradeRenderKey = '';
  /**
   * Offer version the Confirm button is currently armed against. Compared against
   * the incoming one on each paint: if it moved while Confirm was on screen, the
   * button is withheld (see `tradeAwaitingReview`) rather than silently re-armed,
   * which is what would let a partner swap items in during the read-then-click
   * window. The server rejects any confirm that does not carry the live nonce.
   */
  private tradeConfirmNonce: string | null = null;
  private tradeConfirmGold = { give: 0, get: 0 };
  private tradeGold: GoldEntry = NO_GOLD;
  private giftGold: GoldEntry = NO_GOLD;
  /** One-off warning shown in the trade modal, e.g. after a stale-nonce rejection. */
  private tradeNotice: string | null = null;
  /** True when the last paint actually put a live Confirm button on screen. */
  private tradeConfirmArmed = false;
  /** Set when the offer moved while Confirm was armed — blocks confirm until acknowledged. */
  private tradeAwaitingReview = false;
  /** State subscription that lives as long as the trade modal, not the screen. */
  private unsubTradeModal?: () => void;

  // Gift modal
  private giftModalEl: HTMLElement | null = null;
  private giftTargetUsername: string | null = null;
  private giftSelectedItems = new Map<string, number>(); // itemId → quantity

  // Grid drag-to-reposition state
  private gridDragging = false;
  private gridDragSourcePos: number | null = null;
  private gridDragGhost: HTMLElement | null = null;
  private gridDragHoverCell: HTMLElement | null = null;
  private gridAnimating = false;
  private gridMoveFinish: (() => void) | null = null;
  private gridOptimistic = false;
  private gridResyncTimer: ReturnType<typeof setTimeout> | undefined;
  private gridDragHenchmanId: string | null = null;
  private gridPickedUpHenchmanId: string | null = null;
  private canManageHenchmen = false;

  // Structural change detection keys: panels re-render only when these change.
  private lastRenderedGuildKey = '';
  private stopProfileApply: () => void = () => {};
  private lastRenderedPartyKey = '';
  private lastOnlineKey = '';
  private playerIndex = new Map<string, PlayerListEntry>();
  private playerIndexSource: PlayerListEntry[] | undefined;

  private showRoom?: (roomId: string) => void;
  private openRoom?: (roomId: string) => void;

  private readonly onDocumentDragMove = (e: MouseEvent | TouchEvent): void => this.onGridDragMove(e);
  private readonly onDocumentDragEnd = (e: MouseEvent | TouchEvent): void => this.onGridDragEnd(e);
  private readonly onDocumentDragCancel = (): void => this.cancelGridDrag();
  private readonly onPopupViewportResize = (): void => this.fitPopupToViewport();

  constructor(containerId: string, gameClient: GameClient, worldCache: WorldCache) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.gameClient = gameClient;
    this.worldCache = worldCache;
    this.leaderboard = new LeaderboardModal(gameClient, worldCache, (username, anchor) => this.showUserPopup(username, anchor));
    this.buildDOM();

    this.gameClient.onPlayerLocations((places) => {
      if (!this.isActive) return;
      this.places = places;
      deferWhilePressed(this.panelContainer, () => {
        const state = this.gameClient.lastState;
        if (this.isActive && state) this.updateFromState(state);
      });
    });
    this.gameClient.onReportResult(message => showMapToast(document.body, message));

    // A confirm rejected on a stale nonce means the partner's offer moved. The
    // re-synced state repaints the new offer; this explains why nothing happened.
    this.gameClient.onServerError((message, code) => {
      if (code === 'gift_refused' || code === 'trade_refused' || code === 'party_refused' || code === 'item_protected' || code === 'sale_repriced' || code === 'guild_refused' || code === 'friend_refused' || code === 'rate_limited') {
        showMapToast(document.body, message);
      }
      if (code !== 'trade_nonce_mismatch' || !this.tradeModalEl) return;
      this.tradeNotice = 'That offer changed before your confirmation went through. Review the updated offer below, then confirm again.';
      deferWhilePressed(this.tradeModalEl, () => this.refreshTradeModal());
    });
  }

  /** Brings the map to a room; set by the app. */
  /** `openRoom` also opens the card of the room the party is in. */
  setShowRoom(showRoom: (roomId: string) => void, openRoom = showRoom): void {
    this.showRoom = showRoom;
    this.openRoom = openRoom;
  }

  onActivate(): void {
    this.isActive = true;
    this.unsubscribe = this.gameClient.subscribe(() => {
      deferWhilePressed(this.segmentsContainer, () => this.renderSegmentBar());
      deferWhilePressed(this.panelContainer, () => {
        const state = this.gameClient.lastState;
        if (this.isActive && state) this.updateFromState(state);
      });
    });
    clearInterval(this.placesTimer);
    this.placesTimer = setInterval(() => this.askForPlaces(), PLACES_REFRESH_MS / 4);
    this.askForPlaces();
    const state = this.gameClient.lastState;
    if (state) {
      this.lastSocial = state.social ?? null;
      this.lastState = state;
      this.renderSegmentBar();
      this.renderPanel();
    }
  }

  onDeactivate(): void {
    this.isActive = false;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearTimeout(this.searchTimer);
    clearTimeout(this.gridResyncTimer);
    clearInterval(this.placesTimer);
    this.places = new Map();
    this.placesAskedAt = 0;
    this.cancelGridDrag();
    this.gridMoveFinish?.();
    this.dismissPopup();
    this.dismissTradeModal();
    this.dismissGiftModal();
    closeHomes();
    closeHallFloor();
    if (this.activeTab === 'people') {
      this.peopleRowLimit = PEOPLE_ROWS_STEP;
      this.peopleRowsShown = [];
      setHtml(this.panelContainer, '');
    }
  }

  /** Only the tabs that show places ask for them. */
  private askForPlaces(): void {
    if (!this.isActive || document.hidden || (this.activeTab !== 'people' && this.activeTab !== 'guild')) return;
    const now = Date.now();
    if (now - this.placesAskedAt < PLACES_REFRESH_MS) return;
    if (this.gameClient.requestPlayerLocations()) this.placesAskedAt = now;
  }

  private placeNote(username: string): string | undefined {
    const place = this.places.get(username);
    if (place) return `📍 ${placeText(place)}`;
    return this.playerEntry(username)?.away ? t('worlds.away') : undefined;
  }

  openDungeonRecords(dungeonId: string): void {
    this.leaderboard.openDungeon(dungeonId);
  }

  openSeason(part: 'now' | 'past', occurrence?: string): void {
    this.leaderboard.openSeason(part, occurrence);
  }

  openArena(arenaId?: string): void {
    openArena(this.gameClient, (username, anchor) => this.showUserPopup(username, anchor), arenaId);
  }

  openLeaderboard(): void {
    this.leaderboard.open();
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="social-content">
        <div class="social-segments"></div>
        <div class="social-panel" role="tabpanel"></div>
      </div>
    `;
    this.panelContainer = this.container.querySelector('.social-panel')!;
    this.segmentsContainer = this.container.querySelector('.social-segments')!;
    wireSegments(this.segmentsContainer, (id) => this.setSubTab(id));
    this.renderSegmentBar();
    this.wireDelegatedClicks();
  }

  private renderSegmentBar(): void {
    const social = this.gameClient.lastState?.social;
    const badges: Partial<Record<SubTab, number>> = {
      party: (social?.pendingInvites ?? []).filter(i => !i.accepted).length + (social?.joinRequests?.length ?? 0),
      people: social?.incomingFriendRequests?.length ?? 0,
      guild: (social?.guildInvites?.length ?? 0) + (social?.guildApplications?.length ?? 0) + (social?.guildAllianceOffers?.length ?? 0) + unansweredGuildEvents(social ?? null, this.lastState?.username ?? ''),
    };
    const items = SUB_TABS.map(t => ({ ...t, badge: badges[t.id] }));
    setHtml(this.segmentsContainer, renderSegments(items, this.activeTab));
  }

  getSubTab(): string {
    return this.activeTab;
  }

  /** Switch sub-view, from the segments or a navigation target. */
  setSubTab(requested: string): void {
    const tab = resolveSubTab(requested);
    const filter = LEGACY_SUB_TABS[requested]?.filter;
    if (filter && filter !== this.peopleFilter) {
      this.setPeopleFilter(filter);
      if (this.activeTab === tab && this.isActive) this.renderPanel();
    }
    if (!tab || this.activeTab === tab) return;
    this.cancelGridDrag();
    this.gridMoveFinish?.();
    this.activeTab = tab;
    sessionStorage.setItem('socialSubTab', this.activeTab);
    noteSubView('social', this.activeTab);
    this.renderSegmentBar();
    this.lastRenderedGuildKey = '';
    this.lastRenderedPartyKey = '';
    this.peopleRowLimit = PEOPLE_ROWS_STEP;
    this.askForPlaces();
    if (this.isActive) {
      this.renderPanel();
      this.panelContainer.scrollTop = 0;
    }
  }

  /** Single delegated click handler on panelContainer — survives innerHTML replacements. */
  private wireDelegatedClicks(): void {
    this.panelContainer.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const nameEl = target.closest('.social-user-name-clickable') as HTMLElement | null;
      if (nameEl) {
        const username = nameEl.getAttribute('data-username')
          || nameEl.closest('[data-username]')?.getAttribute('data-username');
        if (username) {
          this.showUserPopup(username, nameEl);
          return;
        }
      }

      const btn = target.closest('button') as HTMLButtonElement | null;
      if (!btn) return;

      const username = btn.getAttribute('data-username')
        || btn.closest('.social-user-row')?.getAttribute('data-username')
        || null;
      const partyId = btn.getAttribute('data-party-id') || null;

      if (btn.matches('.social-promote-btn') && username) { this.gameClient.sendPromotePartyLeader(username); return; }
      if (btn.matches('.social-demote-btn') && username) { this.gameClient.sendDemotePartyMember(username); return; }
      if (btn.matches('.social-transfer-btn') && username) {
        this.confirmThen({
          title: `Make ${username} the party owner?`,
          body: 'You will become a leader, and only they can give ownership back.',
          confirmLabel: 'Transfer',
          danger: true,
        }, () => this.gameClient.sendTransferPartyOwnership(username));
        return;
      }
      if (btn.matches('.social-kick-btn') && username) {
        this.confirmThen(kickConfirmOptions(username, this.gameClient.lastState), () => this.gameClient.sendKickPartyMember(username));
        return;
      }
      if (btn.matches('.social-party-leave-btn')) {
        const self = this.lastSocial?.party?.members.find(m => m.username === this.lastState?.username);
        this.confirmPartyChange({
          title: 'Leave this party?',
          body: self?.role === 'owner'
            ? 'You will carry on alone in a new party, and ownership passes to another member.'
            : 'You will carry on alone in a new party.',
          confirmLabel: 'Leave Party',
          danger: true,
        }, () => this.gameClient.sendLeaveParty());
        return;
      }
      if (btn.matches('.social-dismiss-henchman-btn')) {
        const instanceId = btn.getAttribute('data-henchman-instance');
        if (!instanceId) return;
        const henchman = this.lastSocial?.party?.henchmen?.find(h => h.instanceId === instanceId);
        this.confirmThen({
          title: `Dismiss ${henchman?.name ?? 'this henchman'}?`,
          body: 'They will leave the party, and you would have to hire them again.',
          confirmLabel: 'Dismiss',
          danger: true,
        }, () => this.gameClient.sendDismissHenchman(instanceId));
        return;
      }
      if (btn.matches('.social-accept-invite') && partyId) {
        void acceptInviteWithConfirm(this.gameClient, partyId, this.gameClient.lastState);
        return;
      }
      if (btn.matches('.social-decline-invite') && partyId) { this.gameClient.sendDeclinePartyInvite(partyId); return; }
      if (btn.matches('.party-finder-look')) { openDungeonFinder(this.gameClient, this.worldCache); return; }
      if (btn.matches('.party-finder-open')) { showDungeonGroup(); return; }
      if (btn.matches('.inn-notice-remove')) { this.gameClient.sendRemoveInnNotice(); return; }
      if (btn.matches('.social-trip-stop')) { this.gameClient.sendStopPartyTrip(); return; }
      if (btn.matches('.social-revoke-invite') && username) { this.gameClient.sendRevokePartyInvite(username); return; }
      if (btn.matches('.social-request-accept') && username) { this.gameClient.sendAnswerPartyJoinRequest(username, true); return; }
      if (btn.matches('.social-request-pickup') && username) { this.gameClient.sendAnswerPartyJoinRequest(username, true, true); return; }
      if (btn.matches('.social-invite-pickup') && username) { this.gameClient.sendGoToPlayer(username, { pickUp: true }); return; }
      if (btn.matches('.social-heading-stop')) { this.gameClient.sendStopTravel(); return; }
      if (btn.matches('.social-request-decline') && username) { this.gameClient.sendAnswerPartyJoinRequest(username, false); return; }
      if (btn.matches('.social-request-withdraw')) { this.gameClient.sendWithdrawPartyJoinRequest(); return; }
      if (btn.matches('.social-people-invite') && username) { this.gameClient.sendInviteParty(username); return; }
      if (btn.matches('.social-people-ask') && username) { void requestJoinWithConfirm(this.gameClient, username, this.gameClient.lastState); return; }
      if (btn.matches('.party-hero-find')) {
        const here = this.playersHere().length > 0;
        this.setPeopleFilter(here ? 'here' : 'online');
        this.setSubTab('people');
        return;
      }
      if (btn.matches('.friend-invites-open')) { openFriendInvites(this.gameClient); return; }
      if (btn.matches('.party-hero-friends')) { this.setSubTab('friends'); return; }
      if (btn.matches('.party-mentor-chip')) { this.gameClient.sendSetMentor(!this.lastSocial?.mentoring?.on); return; }
      if (btn.matches('.party-rule-chip')) {
        this.toggleAutoAccept(btn.dataset.kind as AutoAcceptKind, btn.dataset.scope as AutoAcceptScope);
        return;
      }
      if (btn.matches('.party-rule-user-remove') && username) {
        this.setAutoAcceptUser(btn.dataset.kind as AutoAcceptKind, username, false);
        return;
      }
      if (btn.matches('.social-leaderboard-btn')) { this.openLeaderboard(); return; }
      if (btn.matches('.social-people-filter')) {
        this.setPeopleFilter(btn.getAttribute('data-filter') as PeopleFilter);
        this.peopleSearch = '';
        const search = this.panelContainer.querySelector<HTMLInputElement>('.social-search');
        if (search) search.value = '';
        this.updatePeoplePanel();
        this.panelContainer.scrollTop = 0;
        return;
      }
      if (btn.matches('.social-people-more')) {
        this.peopleRowLimit += PEOPLE_ROWS_STEP;
        this.updatePeoplePanel();
        return;
      }

      if (btn.matches('.social-guild-leave-btn')) {
        this.confirmThen({
          title: `Leave ${this.lastSocial?.guild?.name ?? 'this guild'}?`,
          body: 'To come back you will need a new invite, or an application they accept.',
          confirmLabel: 'Leave Guild',
          danger: true,
        }, () => this.gameClient.sendLeaveGuild());
        return;
      }
      if (btn.matches('.social-guild-create-btn')) {
        const name = this.guildNameDraft.trim();
        const tag = this.guildTagDraft.trim();
        if (name && tag) this.gameClient.sendCreateGuild(name, tag);
        else if (name) this.gameClient.sendCreateGuild(name);
        return;
      }
      if (btn.matches('.social-guild-more')) {
        this.guildDescriptionOpen = !this.guildDescriptionOpen;
        this.renderGuildPanel();
        return;
      }
      if (btn.matches('.social-guild-tool')) {
        switch (btn.dataset.guildTool) {
          case 'info': openGuildInfoForm(this.gameClient); break;
          case 'alliance': openGuildAlliance(this.gameClient); break;
          case 'manage': openGuildManage(this.gameClient); break;
          case 'progress': openGuildProgress(this.gameClient); break;
          case 'log': openGuildLog(this.gameClient); break;
          case 'bank': openGuildBank(this.gameClient); break;
          case 'achievements': openGuildAchievements(this.gameClient); break;
          case 'rooms': openGuildWar(this.gameClient, { showRoom: this.showRoom }); break;
          case 'hall': this.showGuildHall(); break;
          case 'furnish': if (this.lastSocial?.guild) void openHallFloor(this.gameClient, this.lastSocial.guild.id); break;
        }
        return;
      }
      if (btn.matches('.guild-event-plan')) {
        openGuildEventForm(this.gameClient, this.worldCache.foundDungeons(this.lastState?.unlocked ?? []));
        return;
      }
      const eventId = btn.dataset.eventId;
      if (btn.matches('.guild-event-answer') && eventId) {
        this.gameClient.sendAnswerGuildEvent(eventId, btn.dataset.answer as GuildEventAnswer);
        return;
      }
      if (btn.matches('.guild-event-cancel') && eventId) {
        const event = this.lastSocial?.guildEvents?.find(e => e.id === eventId);
        this.confirmThen({ title: `Cancel ${event?.title ?? 'this event'}?`, confirmLabel: 'Cancel event', cancelLabel: 'Keep it', danger: true }, () => this.gameClient.sendCancelGuildEvent(eventId));
        return;
      }
      if (btn.matches('.social-guild-rank-btn') && username) { this.changeGuildRank(username); return; }
      if (btn.matches('.social-guild-find-btn')) { openGuildFinder(this.gameClient); return; }
      if (btn.matches('.social-guild-application-btn') && username) {
        if (this.gameClient.sendAnswerGuildApplication(username, btn.dataset.accept === '1')) btn.disabled = true;
        return;
      }
      const guildId = btn.getAttribute('data-guild-id');
      if (btn.matches('.social-guild-withdraw-btn') && guildId) { this.gameClient.sendWithdrawGuildApplication(guildId); return; }
      if (btn.matches('.social-guild-accept-invite') && guildId) { this.gameClient.sendAcceptGuildInvite(guildId); return; }
      if (btn.matches('.social-guild-decline-invite') && guildId) { this.gameClient.sendDeclineGuildInvite(guildId); return; }
      if (btn.matches('.social-guild-remove-btn') && username) {
        this.removeFromGuild(username);
        return;
      }

      const action = btn.getAttribute('data-action');
      if (!action || !username) return;
      switch (action) {
        case 'accept_friend_request': this.gameClient.sendAcceptFriendRequest(username); break;
        case 'decline_friend_request': this.gameClient.sendDeclineFriendRequest(username); break;
        case 'revoke_friend_request': this.gameClient.sendRevokeFriendRequest(username); break;
        case 'add_friend': this.gameClient.sendFriendRequest(username); break;
        case 'friend_chat': this.startDm(username); break;
        case 'unblock': this.gameClient.sendUnblockUser(username); break;
      }
    });

    this.panelContainer.addEventListener('click', (e) => {
      if (this.gridDragging) return;
      const target = e.target as HTMLElement;
      const cell = target.closest('.social-party-cell') as HTMLElement | null;
      if (!cell) return;
      const pos = parseInt(cell.getAttribute('data-pos')!, 10);
      if (isNaN(pos)) return;

      if (cell.classList.contains('occupied')) {
        // Occupied by another player → flash red
        const selfUsername = this.lastState?.username;
        const party = this.lastSocial?.party;
        if (!party) return;
        const occupant = party.members.find(m => m.gridPosition === pos);
        if (occupant && occupant.username !== selfUsername) {
          this.flashGridCell(cell);
        }
      } else {
        // Empty cell → move the held henchman there, else self
        const henchmanInstanceId = this.canManageHenchmen ? this.gridPickedUpHenchmanId : null;
        this.setGridPickedUp(null);
        this.animateGridMove(pos, henchmanInstanceId);
        this.gameClient.sendSetPartyGridPosition(pos, henchmanInstanceId ?? undefined);
      }
    });

    this.panelContainer.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const cell = (e.target as HTMLElement).closest?.('.social-party-cell') as HTMLElement | null;
      if (!cell) return;
      e.preventDefault();
      const henchmanId = cell.getAttribute('data-henchman-instance');
      if (henchmanId && this.canManageHenchmen) {
        this.setGridPickedUp(henchmanId === this.gridPickedUpHenchmanId ? null : henchmanId);
        return;
      }
      cell.click();
    });

    this.panelContainer.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.matches('.social-guild-name-input')) {
        this.guildNameDraft = input.value;
        this.syncGuildCreateButton();
        return;
      }
      if (input.matches('.social-guild-tag-input')) {
        this.guildTagDraft = input.value;
        this.syncGuildCreateButton();
        return;
      }
      if (input.getAttribute('data-search') !== 'people') return;
      this.peopleSearch = input.value;
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        this.peopleRowLimit = PEOPLE_ROWS_STEP;
        this.updatePeoplePanel();
      }, SEARCH_DEBOUNCE_MS);
    });

    // Drag starts here; the document listeners exist only for the drag's lifetime.
    this.panelContainer.addEventListener('mousedown', (e) => this.onGridDragStart(e));
    this.panelContainer.addEventListener('touchstart', (e) => this.onGridDragStart(e), { passive: false });

  }

  private setPeopleFilter(filter: PeopleFilter): void {
    this.peopleFilter = filter;
    this.peopleRowLimit = PEOPLE_ROWS_STEP;
    sessionStorage.setItem('socialPeopleFilter', filter);
  }

  /** Adds the warning while in a dungeon. */
  private confirmPartyChange(opts: ConfirmDialogOptions, action: () => void): void {
    const warning = runEndsWarning(this.gameClient.lastState);
    this.confirmThen({ ...opts, body: warning ? `${opts.body} ${warning}` : opts.body }, action);
  }

  private confirmThen(opts: ConfirmDialogOptions, action: () => void): void {
    void confirmDialog(opts).then((confirmed) => {
      if (confirmed) action();
    });
  }

  private updateFromState(state: ServerStateMessage): void {
    this.lastSocial = state.social ?? null;
    this.lastState = state;
    if (this.activeTab === 'party' && (this.gridAnimating || this.gridDragging)) return;

    this.syncStatusDots();
    switch (this.activeTab) {
      case 'people': this.updatePeoplePanel(); break;
      case 'guild': this.updateGuildPanel(); break;
      case 'party': this.updatePartyPanel(); break;
    }
  }

  private renderPanel(): void {
    switch (this.activeTab) {
      case 'people': this.renderPeoplePanel(); break;
      case 'guild': this.renderGuildPanel(); break;
      case 'party': this.renderPartyPanel(); break;
    }
  }

  /** The push rate is high and a ranks list can hold every account, so dots are only walked when someone came or went. */
  private syncStatusDots(): void {
    const online = this.lastSocial?.onlinePlayers ?? [];
    const key = online.join('|');
    if (key === this.lastOnlineKey) return;
    this.lastOnlineKey = key;
    const onlineSet = new Set(online);
    for (const row of this.panelContainer.querySelectorAll('[data-username]')) {
      const dot = row.querySelector('.social-status-dot');
      if (!dot) continue;
      const isOnline = onlineSet.has(row.getAttribute('data-username')!);
      dot.classList.toggle('online', isOnline);
      dot.classList.toggle('offline', !isOnline);
      dot.setAttribute('aria-label', isOnline ? 'Online' : 'Offline');
    }
  }

  private showGuildHall(): void {
    const hall = this.worldCache.foundGuildHall(this.lastState?.unlocked ?? [], this.lastState?.currentMapId);
    if (hall) this.openRoom?.(hall.id);
    else showToast({ kind: 'map', key: 'guild-hall', text: HALL_NOT_FOUND_TEXT });
  }

  private guildPanelKey(social: ClientSocialState): string {
    const found = this.foundDungeonIds(social);
    const onlineSet = new Set(social.onlinePlayers ?? []);
    return JSON.stringify({
      guild: social.guild ?? null,
      rooms: social.guildWarRev !== undefined,
      hall: this.worldCache.hasGuildHall(),
      furnish: social.guildHallFurnish,
      level: social.guildLevel,
      self: this.lastState?.username ?? null,
      members: (social.guildMembers ?? []).map(m => `${m.username}:${m.role}:${onlineSet.has(m.username) ? 1 : 0}:${this.playerEntry(m.username)?.level ?? ''}:${JSON.stringify(rosterLookOf(social, m.username)) ?? ''}`),
      applications: social.guildApplications ?? [],
      ally: social.guildAlliance,
      allianceOffers: social.guildAllianceOffers,
      mutes: social.guildMutes ?? [],
      events: (social.guildEvents ?? []).map(event => ({ ...event, started: event.startsAt <= Date.now(), found: event.dungeonId ? found.has(event.dungeonId) : undefined })),
      places: (social.guildMembers ?? []).map(m => this.placeNote(m.username) ?? ''),
    });
  }

  /** Without a guild the panel holds the name field, so invites and the level reason are patched in place. */
  private updateGuildPanel(): void {
    const social = this.lastSocial;
    if (!social) return;
    if (this.guildPanelKey(social) !== this.lastRenderedGuildKey) {
      this.renderGuildPanel();
      return;
    }
    if (social.guild) {
      for (const btn of this.panelContainer.querySelectorAll<HTMLButtonElement>('.social-guild-application-btn:disabled')) btn.disabled = false;
      return;
    }
    this.renderGuildInvites();
    this.syncGuildCreateButton();
  }

  private updatePartyPanel(): void {
    const social = this.lastSocial;
    if (!social) return;
    const party = social.party;
    const sameTile = (this.lastState?.otherPlayers ?? [])
      .filter(p => this.isInMyRoom(p))
      .map(p => p.username).sort();
    const key = JSON.stringify({
      partyId: party?.id ?? null,
      members: (party?.members ?? []).map(m => `${m.username}:${m.role}:${m.gridPosition}:${guildTagOf(social, m.username) ?? ''}:${JSON.stringify(rosterLookOf(social, m.username)) ?? ''}`),
      henchmen: (party?.henchmen ?? []).map(h => `${h.instanceId}:${h.name ?? ''}:${h.gridPosition}`),
      pending: (social.pendingInvites ?? []).map(i => `${i.partyId}:${i.inviterUsername}:${inviteWhereText(i) ?? ''}:${i.accepted ? 1 : 0}:${i.requested ? 1 : 0}:${i.tripBlocked ?? ''}:${i.comingForYou ? 1 : 0}`),
      outgoing: (social.partyOutgoingInvites ?? []).map(i => `${i.targetUsername}:${i.inviterUsername}:${i.accepted ? 1 : 0}:${i.canPickUp ? 1 : 0}:${i.pickUpBlocked ?? ''}`),
      requests: (social.joinRequests ?? []).map(r => `${r.requesterUsername}:${inviteWhereText(r) ?? ''}:${r.canPickUp ? 1 : 0}:${r.pickUpBlocked ?? ''}`),
      heading: social.partyHeadingTo ? `${social.partyHeadingTo.username}:${social.partyHeadingTo.pickUp ? 1 : 0}` : null,
      asked: social.outgoingJoinRequest ? `${social.outgoingJoinRequest.targetUsername}:${inviteWhereText(social.outgoingJoinRequest) ?? ''}` : null,
      inviteWait: social.friendInviteWait ?? null,
      finder: this.finderKey(),
      inn: this.innNoticeHtml(),
      rules: social.partyAutoAccept ?? null,
      mentoring: this.mentoringHtml(social),
      mentors: (party?.members ?? []).map(m => (mentorOf(social, m.username) ? 1 : 0)).join(''),
      bonus: this.mentorBonusText(social),
      guild: !!social.guild,
      friends: (social.friends ?? []).length > 0,
      where: `${this.lastState?.currentMapId}:${this.lastState?.party?.col}:${this.lastState?.party?.row}`,
      online: (party?.members ?? []).map(m => (social.onlinePlayers ?? []).includes(m.username) ? 1 : 0).join(''),
      sameTile,
    });
    if (key !== this.lastRenderedPartyKey) {
      this.lastRenderedPartyKey = key;
      this.renderPartyPanel();
    }
  }

  /** Without the time left, which would repaint the panel on every push. */
  private finderKey(): unknown {
    const finder = this.lastState?.dungeonFinder;
    if (finder && this.lastState) return finderLine(this.lastState, finder, id => this.dungeonName(id));
    return finderDungeons(this.worldCache, this.lastState).length > 0;
  }

  private dungeonName(dungeonId: string): string {
    return this.worldCache.getDungeon(dungeonId)?.name ?? 'a dungeon';
  }

  // ── Same-room helper ─────────────────────────────────────────

  /** Same room means same map too; `mapId` is optional on the wire, so absent counts as ours. */
  private isInMyRoom(p: OtherPlayerState): boolean {
    const state = this.lastState;
    if (!state?.party) return false;
    return p.col === state.party.col
      && p.row === state.party.row
      && (!p.mapId || p.mapId === state.currentMapId);
  }

  private classIcon(className?: string): string {
    return classIconHtml(className);
  }

  private playerEntry(username: string): PlayerListEntry | undefined {
    const players = this.lastSocial?.allPlayers;
    if (players !== this.playerIndexSource) {
      this.playerIndexSource = players;
      this.playerIndex = new Map((players ?? []).map(p => [p.username, p]));
    }
    return this.playerIndex.get(username);
  }

  private selfLevel(): number {
    return this.lastState?.character?.level ?? 0;
  }

  private getPlayerClassName(username: string): string | undefined {
    const other = this.lastState?.otherPlayers?.find(p => p.username === username);
    if (other?.className) return other.className;
    return this.playerEntry(username)?.className;
  }

  // ── Shared row ───────────────────────────────────────────────

  private playerSub(username: string): string {
    const entry = this.playerEntry(username);
    const parts: string[] = [];
    if (entry?.level) parts.push(`Lv ${entry.level}`);
    const className = entry?.className ?? this.getPlayerClassName(username);
    if (className) parts.push(this.escapeHtml(className));
    return parts.join(' · ');
  }

  private playerSubWithBadges(username: string): string {
    return [this.playerSub(username), this.badgesHtml(username)].filter(Boolean).join(' ');
  }

  private badgesHtml(username: string): string {
    return playerBadgesHtml({ mentor: mentorOf(this.lastSocial, username) });
  }

  private playerRowHtml(o: PlayerRowOptions): string {
    return playerRowHtml({ guildTag: guildTagOf(this.lastSocial, o.username), look: rosterLookOf(this.lastSocial, o.username), ...o });
  }

  private sectionLabel(text: string, count?: number): string {
    const countHtml = count === undefined ? '' : ` <span class="social-group-count">${count}</span>`;
    return `<div class="social-group-header">${this.escapeHtml(text)}${countHtml}</div>`;
  }

  // ── User popup ───────────────────────────────────────────────

  showUserPopup(username: string, anchor: HTMLElement, tileCol?: number, tileRow?: number): void {
    this.dismissPopup();

    // Can fire from other screens while this one is inactive and its state is stale.
    const freshState = this.gameClient.lastState;
    if (freshState) {
      this.lastSocial = freshState.social ?? null;
      this.lastState = freshState;
    }

    const social = this.lastSocial;
    if (!social) return;

    const selfUsername = this.lastState?.username ?? '';
    if (username === selfUsername) {
      this.showSelfPopup(anchor);
      return;
    }

    const isFriend = (social.friends ?? []).includes(username);
    const isGuildMember = (social.guildMembers ?? []).some(m => m.username === username);
    const isPartyMember = (social.party?.members ?? []).some(m => m.username === username);
    const isBlocked = isBlockedUser(username, social.blockedUsers ?? {});
    const isOnline = (social.onlinePlayers ?? []).includes(username);

    const entry = this.playerEntry(username);
    const labels: string[] = [];
    if (isFriend) labels.push('Friend');
    if (isGuildMember) labels.push('Guild');
    if (isPartyMember) labels.push('Party');
    if (isBlocked) labels.push('Blocked');

    if (entry?.away) labels.push(t('worlds.away'));

    const existingTrade = (social.proposedTrades ?? []).some(t => {
      const a = t.initiator.username;
      const b = t.target?.username;
      return (a === selfUsername && b === username) || (a === username && b === selfUsername);
    });

    const isAway = entry?.away === true;
    const primary = [
      this.popupItem('view_player', 'View Player'),
      this.popupItem('chat', 'Chat'),
      existingTrade
        ? this.popupItem('trade', 'Open Trade', { note: 'Already in progress' })
        : this.popupItem('trade', 'Trade', this.guestItem('trade', username)),
      this.popupItem('gift', 'Send Gift', this.guestItem('trade', username, true)),
    ];

    const relations: string[] = [];
    relations.push(...this.friendPopupItems(username, isFriend));
    if (!isPartyMember && !isAway) relations.push(...this.goToItems(username), ...this.partyPopupItems(username, tileCol, tileRow));
    if (social.guild && !isGuildMember) relations.push(this.guildInviteItem(username));
    if (isGuildMember) relations.push(...this.guildMateItems(username));

    const safety = isBlocked
      ? this.popupItem('unblock', 'Unblock')
      : this.popupItem('block', 'Block', { danger: true });

    const header = this.popupHeader(username, this.getPlayerClassName(username), entry?.level, labels.join(' · '), isOnline);
    const popup = this.openPopup(`
      ${header}
      <div class="user-popup-body">
        <div class="user-popup-grid">${primary.join('')}</div>
        ${relations.length > 0 ? `<div class="user-popup-list">${relations.join('')}</div>` : ''}
        <div class="user-popup-list">${safety}${this.popupItem('report', 'Report', { danger: true })}</div>
      </div>
    `, anchor);

    popup.addEventListener('click', (e) => {
      const action = (e.target as HTMLElement).closest('[data-popup-action]')?.getAttribute('data-popup-action');
      if (!action) return;
      this.dismissPopup();
      this.runPopupAction(action, username);
    });
  }

  private runPopupAction(action: string, username: string): void {
    switch (action) {
      case 'view_player': this.showPlayerProfile(username); break;
      case 'chat': this.startDm(username); break;
      case 'go_to': this.gameClient.sendGoToPlayer(username); break;
      case 'guild_invite': this.gameClient.sendInviteGuild(username); break;
      case 'guild_rank': this.changeGuildRank(username); break;
      case 'guild_remove': this.removeFromGuild(username); break;
      case 'guild_mute': openGuildMuteForm(this.gameClient, username); break;
      case 'guild_unmute': this.gameClient.sendUnmuteGuildMember(username); break;
      case 'accept_friend': this.gameClient.sendAcceptFriendRequest(username); break;
      case 'decline_friend': this.gameClient.sendDeclineFriendRequest(username); break;
      case 'revoke_friend': this.gameClient.sendRevokeFriendRequest(username); break;
      case 'add_friend': this.gameClient.sendFriendRequest(username); break;
      case 'remove_friend':
        this.confirmThen({
          title: `Remove ${username} from your friends?`,
          confirmLabel: 'Remove',
          danger: true,
        }, () => this.gameClient.sendRemoveFriend(username));
        break;
      case 'party_invite': this.gameClient.sendInviteParty(username); break;
      case 'party_revoke': this.gameClient.sendRevokePartyInvite(username); break;
      case 'party_ask': void requestJoinWithConfirm(this.gameClient, username, this.gameClient.lastState); break;
      case 'party_ask_withdraw': this.gameClient.sendWithdrawPartyJoinRequest(); break;
      case 'party_trip_stop': this.gameClient.sendStopPartyTrip(); break;
      case 'party_join': {
        const invite = (this.lastSocial?.pendingInvites ?? []).find(i => i.inviterUsername === username && !i.accepted);
        if (invite) void acceptInviteWithConfirm(this.gameClient, invite.partyId, this.gameClient.lastState);
        break;
      }
      case 'auto_invites':
      case 'auto_requests': {
        const kind: AutoAcceptKind = action === 'auto_invites' ? 'invites' : 'requests';
        const on = (this.lastSocial?.partyAutoAccept?.[kind].users ?? []).includes(username);
        this.setAutoAcceptUser(kind, username, !on);
        break;
      }
      case 'block':
        this.confirmThen({
          title: `Block ${username}?`,
          body: 'You will stop seeing their chat messages, and trades between you are refused. You can unblock them at any time.',
          confirmLabel: 'Block',
          danger: true,
        }, () => this.gameClient.sendBlockUser(username, 'all'));
        break;
      case 'report':
        reportDialog(username, ({ reason, details }) => this.gameClient.sendReportPlayer(username, reason, details));
        break;
      case 'unblock': this.gameClient.sendUnblockUser(username); break;
      case 'trade': this.openTradeModal(username); break;
      case 'gift': this.openGiftModal(username); break;
    }
  }

  /** Off, with the reason, when either of the two is a guest from another world, or when they are away and it can't wait. */
  private guestItem(kind: 'trade' | 'friend', username: string, canWait = false): PopupItemOptions {
    const away = !canWait && this.playerEntry(username)?.away ? t('worlds.away') : null;
    const why = guestRefusal(kind) ?? (isGuestName(username) ? guestRefusalText(kind, '') : away);
    return why === null ? {} : { disabled: true, note: why };
  }

  /** For a friend or guildmate whose place is showing. */
  private goToItems(username: string): string[] {
    const note = this.placeNote(username);
    if (!note) return [];
    if (this.lastSocial && !this.canInvite(this.lastSocial)) {
      return [this.popupItem('go_to', 'Go to Them', { disabled: true, note: 'Only the party owner or a leader can move the party' })];
    }
    return [this.popupItem('go_to', 'Go to Them', { note })];
  }

  private friendPopupItems(username: string, isFriend: boolean): string[] {
    if (isFriend) return [this.popupItem('remove_friend', 'Remove Friend')];
    const social = this.lastSocial;
    if ((social?.incomingFriendRequests ?? []).some(r => r.fromUsername === username)) {
      return [this.popupItem('accept_friend', 'Accept Friend'), this.popupItem('decline_friend', 'Decline Friend')];
    }
    if ((social?.outgoingFriendRequests ?? []).some(r => r.toUsername === username)) {
      return [this.popupItem('revoke_friend', 'Revoke Friend Request')];
    }
    return [this.popupItem('add_friend', 'Add Friend', this.guestItem('friend', username))];
  }

  private guildInviteItem(username: string): string {
    if ((this.lastSocial?.outgoingGuildInvites ?? []).includes(username)) {
      return this.popupItem('guild_invite', 'Invited to Guild', { disabled: true, note: 'Waiting for their answer' });
    }
    const own = this.ownGuildRank();
    if (own && this.lastSocial?.guild && !guildRankAllows(this.lastSocial.guild, own, 'invite')) {
      return this.popupItem('guild_invite', 'Invite to Guild', { disabled: true, note: 'Your guild rank can\'t invite players' });
    }
    if (this.playerEntry(username)?.away) return this.popupItem('guild_invite', 'Invite to Guild', { disabled: true, note: t('worlds.away') });
    return this.popupItem('guild_invite', 'Invite to Guild', isGuestName(username) ? { disabled: true, note: t('worlds.guestNoGuild') } : {});
  }

  private guildMateItems(username: string): string[] {
    const own = this.ownGuildRank();
    const guild = this.lastSocial?.guild;
    const member = (this.lastSocial?.guildMembers ?? []).find(m => m.username === username);
    if (!own || !guild || !member) return [];
    const can = guildMemberActions(guild, own, member);
    const mute = (this.lastSocial?.guildMutes ?? []).find(m => m.username === username);
    return [
      ...(can.changeRank ? [this.popupItem('guild_rank', 'Change Guild Rank')] : []),
      ...(can.moderate ? [mute
        ? this.popupItem('guild_unmute', 'Unmute in Guild Chat', { note: `Muted. ${muteEndText(mute)}` })
        : this.popupItem('guild_mute', 'Mute in Guild Chat')] : []),
      ...(can.remove ? [this.popupItem('guild_remove', 'Remove from Guild', { danger: true })] : []),
    ];
  }

  private ownGuildRank(): ReturnType<typeof ownGuildRank> {
    return ownGuildRank(this.lastSocial, this.lastState?.username ?? '');
  }

  private changeGuildRank(username: string): void {
    openGuildMemberRank(this.gameClient, username, () => this.confirmThen({
      title: `Make ${username} the guild leader?`,
      body: 'You will become an officer, and only they can give leadership back.',
      confirmLabel: 'Make leader',
      danger: true,
    }, () => this.gameClient.sendTransferGuildLeadership(username)));
  }

  private removeFromGuild(username: string): void {
    this.confirmThen({
      title: `Remove ${username} from ${this.lastSocial?.guild?.name ?? 'the guild'}?`,
      body: 'They can only join again with a new invite, or an application you accept.',
      confirmLabel: 'Remove',
      danger: true,
    }, () => this.gameClient.sendKickGuildMember(username));
  }

  /** Invite, take back, join their party, or ask to: whichever fits, plus the auto-accept toggles for this player. */
  private partyPopupItems(username: string, tileCol?: number, tileRow?: number): string[] {
    const social = this.lastSocial;
    if (!social) return [];
    const items: string[] = [];
    const theirInvite = (social.pendingInvites ?? []).find(i => i.inviterUsername === username && !i.accepted);
    const trip = (social.pendingInvites ?? []).find(i => i.inviterUsername === username && i.accepted);
    if (trip) {
      items.push(this.popupItem('party_trip_stop', 'Stop Heading to Their Party', { note: 'You are on your way to join them' }));
    } else if (theirInvite?.tripBlocked) {
      items.push(this.popupItem('party_join', 'Join Their Party', { disabled: true, note: theirInvite.tripBlocked }));
    } else if (theirInvite) {
      items.push(this.popupItem('party_join', 'Join Their Party', { note: theirInvite.sameRoom ? 'They invited you' : 'They invited you. You travel to their room to join' }));
    }
    items.push(this.partyInviteItem(username, tileCol, tileRow));
    if (!theirInvite && !trip) items.push(this.askToJoinItem(username));

    const rules = social.partyAutoAccept;
    const always = (kind: AutoAcceptKind): boolean => (rules?.[kind].users ?? []).includes(username);
    items.push(this.popupItem('auto_invites', always('invites') ? '✓ Always Join Their Invites' : 'Always Join Their Invites',
      { note: always('invites') ? 'On. Choose again to turn it off' : 'Set off at once when they invite you' }));
    if (this.canInvite(social)) {
      items.push(this.popupItem('auto_requests', always('requests') ? '✓ Always Let Them Join' : 'Always Let Them Join',
        { note: always('requests') ? 'On. Choose again to turn it off' : 'Say yes at once when they ask to join' }));
    }
    return items;
  }

  private partyInviteItem(username: string, tileCol?: number, tileRow?: number): string {
    const social = this.lastSocial;
    if (!social) return '';
    // A room view passes its own coordinates, which beat the player list.
    const sameRoom = tileCol !== undefined && tileRow !== undefined
      ? this.lastState?.party.col === tileCol && this.lastState?.party.row === tileRow
      : (this.lastState?.otherPlayers ?? []).some(p => p.username === username && this.isInMyRoom(p));

    if (!this.canInvite(social)) {
      return this.popupItem('party_invite', 'Invite to Party', { disabled: true, note: 'Only the party owner or a leader can invite' });
    }
    const block = this.inviteBlock(social, username);
    if (block === 'invited') return this.popupItem('party_revoke', 'Take Back Invite', { note: 'They haven\'t answered yet' });
    if (block) return this.popupItem('party_invite', 'Invite to Party', { disabled: true, note: block });
    return this.popupItem('party_invite', 'Invite to Party', sameRoom ? {} : { note: OFF_ROOM_INVITE_NOTE });
  }

  private askToJoinItem(username: string): string {
    const social = this.lastSocial;
    const request = social?.outgoingJoinRequest;
    if (this.askedToJoin(username)) {
      return this.popupItem('party_ask_withdraw', 'Withdraw Request to Join', { note: 'Waiting for their owner or a leader' });
    }
    return this.popupItem('party_ask', 'Ask to Join Their Party', {
      note: request ? `Replaces your request to ${request.targetUsername}` : 'On a yes, you travel to their room to join',
    });
  }

  private popupItem(action: string, label: string, opts: PopupItemOptions = {}): string {
    const classes = `user-popup-item${opts.disabled ? ' disabled' : ''}${opts.danger ? ' danger' : ''}`;
    const attrs = opts.disabled ? ' disabled' : ` data-popup-action="${action}"`;
    const note = opts.note ? `<span class="user-popup-note">${this.escapeHtml(opts.note)}</span>` : '';
    return `<button type="button" class="${classes}"${attrs}><span class="user-popup-item-label">${this.escapeHtml(label)}</span>${note}</button>`;
  }

  private popupHeader(username: string, className: string | undefined, level: number | undefined, labels: string, online: boolean): string {
    const meta = [
      level ? `<span class="user-popup-level">Lv ${level}</span>` : '',
      className ? `<span class="user-popup-class">${this.escapeHtml(className)}</span>` : '',
      labels ? `<span class="user-popup-labels">${this.escapeHtml(labels)}</span>` : '',
      this.badgesHtml(username),
    ].filter(Boolean).join('');
    return `<div class="user-popup-header">
      <span class="user-popup-avatar">${this.classIcon(className)}${statusDotHtml(online)}</span>
      <span class="user-popup-id">
        <span class="user-popup-name">${taggedNameHtml(username, guildTagOf(this.lastSocial, username))}${lookBadgeHtml(rosterLookOf(this.lastSocial, username))}</span>
        ${lookTitleHtml(rosterLookOf(this.lastSocial, username))}
        ${meta ? `<span class="user-popup-meta">${meta}</span>` : ''}
      </span>
      <button type="button" class="user-popup-close" aria-label="Close">✕</button>
    </div>`;
  }

  /** A bottom sheet on phones and short screens, a menu at the anchor elsewhere. */
  private openPopup(html: string, anchor: HTMLElement, extraClass = ''): HTMLElement {
    const asSheet = window.matchMedia?.(SHEET_QUERY).matches ?? false;

    const overlay = document.createElement('div');
    overlay.className = `user-popup-overlay${asSheet ? ' user-popup-overlay-sheet' : ''}`;
    overlay.addEventListener('click', () => this.dismissPopup());

    const popup = document.createElement('div');
    popup.className = `user-popup-menu${asSheet ? ' user-popup-sheet' : ''}${extraClass ? ` ${extraClass}` : ''}`;
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'true');
    popup.setAttribute('aria-label', 'Player menu');
    popup.innerHTML = html;
    popup.querySelector('.user-popup-close')?.addEventListener('click', () => this.dismissPopup());

    document.body.appendChild(overlay);
    document.body.appendChild(popup);
    this.popupOverlay = overlay;
    this.popupEl = popup;
    bringToFront(overlay);
    bringToFront(popup, () => this.dismissPopup(), { view: 'player_menu' });

    if (!asSheet) this.placePopupAtAnchor(popup, anchor);
    window.addEventListener('resize', this.onPopupViewportResize);
    return popup;
  }

  /** A rotation can leave an anchored menu off-screen, or call for the sheet instead. */
  private fitPopupToViewport(): void {
    const popup = this.popupEl;
    if (!popup) return;
    const asSheet = window.matchMedia?.(SHEET_QUERY).matches ?? false;
    if (asSheet !== popup.classList.contains('user-popup-sheet')) {
      this.dismissPopup();
      return;
    }
    if (asSheet) return;
    const rect = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(POPUP_MARGIN, Math.min(rect.left, window.innerWidth - rect.width - POPUP_MARGIN))}px`;
    popup.style.top = `${Math.max(POPUP_MARGIN, Math.min(rect.top, window.innerHeight - rect.height - POPUP_MARGIN))}px`;
  }

  private placePopupAtAnchor(popup: HTMLElement, anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const size = popup.getBoundingClientRect();
    const maxLeft = window.innerWidth - size.width - POPUP_MARGIN;
    const below = rect.bottom + 4;
    const top = below + size.height > window.innerHeight - POPUP_MARGIN ? rect.top - size.height - 4 : below;
    popup.style.left = `${Math.max(POPUP_MARGIN, Math.min(rect.left, maxLeft))}px`;
    popup.style.top = `${Math.max(POPUP_MARGIN, top)}px`;
  }

  private showSelfPopup(anchor: HTMLElement): void {
    const state = this.lastState;
    const char = state?.character;
    const flavorLines = [
      'Tis thyself, brave soul. Look not in mirrors for adventure.',
      'You gaze upon thine own visage. Stout fellow!',
      'A noble hero — and curiously vain, to click upon themself.',
      "'Tis you, dear adventurer. Onward to glory!",
      "Behold: thyself. The realm's worst raid is lucky to have you.",
      'Yon reflection is uncommonly handsome today.',
    ];
    const flavor = flavorLines[Math.floor(Math.random() * flavorLines.length)];
    this.openPopup(`
      ${this.popupHeader(state?.username ?? '', char?.className, char?.level, 'You', true)}
      <div class="user-popup-self-flavor">${this.escapeHtml(flavor)}</div>
    `, anchor, 'user-popup-self');
  }

  private dismissPopup(): void {
    window.removeEventListener('resize', this.onPopupViewportResize);
    if (this.popupEl) {
      release(this.popupEl);
      this.popupEl.remove();
      this.popupEl = null;
    }
    if (this.popupOverlay) {
      release(this.popupOverlay);
      this.popupOverlay.remove();
      this.popupOverlay = null;
    }
  }

  // ── People panel ─────────────────────────────────────────────

  /** The toolbar is built once so the search field keeps its text and focus; chips and rows are patched in place. */
  private renderPeoplePanel(): void {
    if (!this.lastSocial) {
      setHtml(this.panelContainer, '<div class="social-placeholder">Loading...</div>');
      return;
    }
    this.peopleRowsShown = [];
    setHtml(this.panelContainer, `
      <div class="social-users-toolbar social-people-toolbar">
        <div class="social-toolbar-search">
          <input class="social-search" type="search" data-search="people" placeholder="Find a player..." aria-label="Find a player" autocomplete="off" value="${this.escapeHtml(this.peopleSearch)}" />
          <button type="button" class="social-sort-btn social-leaderboard-btn" title="Leaderboard" aria-label="Open the leaderboard">🏆</button>
        </div>
        <div class="social-toolbar-btns social-people-chips"></div>
      </div>
      <div class="social-user-list social-people-list"></div>
      <button type="button" class="social-action-btn social-people-more" hidden></button>
    `);
    this.updatePeoplePanel();
  }

  private updatePeoplePanel(): void {
    const social = this.lastSocial;
    const chips = this.panelContainer.querySelector('.social-people-chips');
    const list = this.panelContainer.querySelector('.social-people-list');
    if (!social || !chips || !list) return;
    setHtml(chips, this.peopleChipsHtml(social));
    const { rows, remaining } = this.peopleRows(social);
    this.peopleRowsShown = patchRows(list, this.peopleRowsShown, rows);
    const more = this.panelContainer.querySelector<HTMLElement>('.social-people-more');
    if (more) {
      more.hidden = remaining <= 0;
      more.textContent = remaining > 0 ? `Show more (${remaining.toLocaleString()} left)` : '';
    }
  }

  private peopleChipsHtml(social: ClientSocialState): string {
    const here = this.playersHere().length;
    const mentors = { id: 'mentors' as const, label: 'Mentors' };
    const isNew = this.selfLevel() <= (social.mentoring?.newcomerMaxLevel ?? 0);
    const chips: { id: PeopleFilter; label: string }[] = [
      { id: 'here', label: here > 0 ? `Here ${here}` : 'Here' },
      ...(isNew ? [mentors] : []),
      { id: 'online', label: 'Online' },
      { id: 'friends', label: (social.incomingFriendRequests?.length ?? 0) > 0 ? `Friends •` : 'Friends' },
      ...(social.guild ? [{ id: 'guild' as const, label: 'Guild' }] : []),
      { id: 'recent', label: 'Recent' },
      { id: 'wants', label: WANTS_PARTY_TEXT },
      ...(social.mentoring && !isNew ? [mentors] : []),
      { id: 'all', label: 'All' },
    ];
    const active = this.activePeopleFilter(social);
    return chips.map(c => `<button type="button" class="social-filter-btn social-people-filter${c.id === active ? ' active' : ''}" aria-pressed="${c.id === active}" data-filter="${c.id}">${this.escapeHtml(c.label)}</button>`).join('');
  }

  private activePeopleFilter(social: ClientSocialState): PeopleFilter {
    const gone = (this.peopleFilter === 'guild' && !social.guild) || (this.peopleFilter === 'mentors' && !social.mentoring);
    return gone ? 'online' : this.peopleFilter;
  }

  private playersHere(): string[] {
    const self = this.lastState?.username;
    return (this.lastState?.otherPlayers ?? [])
      .filter(p => p.username !== self && this.isInMyRoom(p))
      .map(p => p.username);
  }

  /** Every entry is one element, for `patchRows`: section headers, notes and rows alike. */
  private peopleRows(social: ClientSocialState): { rows: string[]; remaining: number } {
    const self = this.lastState?.username ?? '';
    const online = new Set(social.onlinePlayers ?? []);
    const friends = new Set(social.friends ?? []);
    const query = this.peopleSearch.trim().toLowerCase();
    const rows: string[] = [];
    const header = (text: string, count?: number): string => this.sectionLabel(text, count);
    const note = (text: string): string => `<div class="social-list-note">${this.escapeHtml(text)}</div>`;

    const incoming = (social.incomingFriendRequests ?? []).map(r => r.fromUsername)
      .filter(name => !query || name.toLowerCase().includes(query));
    if (incoming.length > 0) {
      rows.push(header('Friend requests', incoming.length));
      for (const name of incoming) {
        rows.push(this.peopleRowHtml(name, online, friends,
          this.actionButton(name, 'accept_friend_request', 'Accept', 'add-friend') + this.actionButton(name, 'decline_friend_request', 'Decline')));
      }
    }

    const byOnlineThenLevel = (a: string, b: string): number =>
      Number(online.has(b)) - Number(online.has(a))
      || (this.playerEntry(b)?.level ?? 0) - (this.playerEntry(a)?.level ?? 0)
      || a.localeCompare(b);
    const filter = this.activePeopleFilter(social);
    let names: string[];
    let empty: string;
    if (query) {
      names = (social.allPlayers ?? []).map(p => p.username).filter(name => name.toLowerCase().includes(query));
      empty = 'No players match that name.';
    } else if (filter === 'here') {
      names = this.playersHere();
      empty = 'No one else is in this room. Try Online, or find a player by name: anyone can be invited from anywhere.';
    } else if (filter === 'online') {
      names = [...online];
      empty = 'No one else is online right now. Players who are offline can still be invited.';
    } else if (filter === 'friends') {
      names = [...friends];
      empty = 'No friends yet. Tap any name in the game to add them.';
    } else if (filter === 'guild') {
      names = (social.guildMembers ?? []).map(m => m.username);
      empty = 'No one else is in your guild yet.';
    } else if (filter === 'recent') {
      const partyMates = new Set((social.party?.members ?? []).map(m => m.username));
      names = (social.recentPartyMembers ?? []).filter(name => !partyMates.has(name));
      empty = 'No one yet. Players you party with show here after you part ways.';
    } else if (filter === 'wants') {
      names = (social.allPlayers ?? []).filter(p => p.wantsParty && online.has(p.username)).map(p => p.username);
      empty = 'No one online wants a party right now. To show here yourself, turn on Everyone for "Join parties that invite me" on the Party tab.';
    } else if (filter === 'mentors') {
      names = (social.allPlayers ?? []).filter(p => p.mentor).map(p => p.username);
      empty = 'No one else is a mentor right now.';
    } else {
      names = (social.allPlayers ?? []).map(p => p.username);
      empty = 'No players yet.';
    }
    names = names.filter(name => name !== self && !incoming.includes(name));
    if (query || filter !== 'recent') names.sort(byOnlineThenLevel);

    if (names.length === 0) {
      const invite = filter === 'friends' && !query
        ? '<br><button type="button" class="social-action-btn add-friend friend-invites-open"' + guestOff('invite') + '>Invite a friend</button>'
        : '';
      rows.push(`<div class="ui-empty">${this.escapeHtml(empty)}${invite}</div>`);
    } else {
      rows.push(header(query ? 'Players' : PEOPLE_FILTER_TITLES[filter], names.length));
      const outgoingFriend = new Set((social.outgoingFriendRequests ?? []).map(r => r.toUsername));
      const addFriend = (name: string): string | undefined => filter === 'friends' && !friends.has(name) && !outgoingFriend.has(name) && !isVisiting() && !isGuestName(name) && !this.playerEntry(name)?.away
        ? this.actionButton(name, 'add_friend', 'Add', 'add-friend')
        : undefined;
      for (const name of names.slice(0, this.peopleRowLimit)) rows.push(this.peopleRowHtml(name, online, friends, addFriend(name)));
    }

    if (filter === 'friends' && !query) {
      const outgoing = (social.outgoingFriendRequests ?? []).map(r => r.toUsername);
      if (outgoing.length > 0) {
        rows.push(header('Friend requests sent', outgoing.length));
        for (const name of outgoing) rows.push(this.peopleRowHtml(name, online, friends, this.actionButton(name, 'revoke_friend_request', 'Revoke')));
      }
      const blocked = Object.keys(social.blockedUsers ?? {});
      if (blocked.length > 0) {
        rows.push(header('Blocked', blocked.length));
        for (const name of blocked) rows.push(this.peopleRowHtml(name, online, friends, this.actionButton(name, 'unblock', 'Unblock')));
      }
    }
    if (filter === 'here' && names.length > 0 && !this.canInvite(social) && !query) {
      rows.push(note('Only the party owner or a leader can invite. You can still ask to join another party.'));
    }
    return { rows, remaining: names.length - this.peopleRowLimit };
  }

  private peopleRowHtml(username: string, online: Set<string>, friends: Set<string>, actions?: string): string {
    const social = this.lastSocial;
    const tags: string[] = [];
    const sub = this.playerSub(username);
    if (sub) tags.push(sub);
    const inMyParty = (social?.party?.members ?? []).some(m => m.username === username);
    if (inMyParty) tags.push('In your party');
    else {
      const other = (this.lastState?.otherPlayers ?? []).find(p => p.username === username);
      if (other && this.isInMyRoom(other)) tags.push('In your room');
      const size = other?.partyId ? (this.lastState?.otherPlayers ?? []).filter(p => p.partyId === other.partyId).length : 0;
      if (size > 1) tags.push(`Party of ${size}`);
    }
    if (friends.has(username)) tags.push('Friend');
    if (!inMyParty && wantsPartyOf(social, username)) tags.push(WANTS_PARTY_TEXT);
    return this.playerRowHtml({
      username,
      online: online.has(username),
      className: this.getPlayerClassName(username),
      sub: [tags.map(t => this.escapeHtml(t)).join(' · '), this.badgesHtml(username)].filter(Boolean).join(' '),
      note: this.placeNote(username),
      actions: actions ?? (inMyParty ? '' : this.peoplePartyAction(username)),
      rowClass: 'social-inline-actions',
    });
  }

  /** One button per row: invite when the player may, else ask to join theirs. The name opens everything else. */
  private peoplePartyAction(username: string): string {
    const social = this.lastSocial;
    if (!social || isBlockedUser(username, social.blockedUsers ?? {}) || this.playerEntry(username)?.away) return '';
    const name = this.escapeHtml(username);
    if (this.canInvite(social)) {
      const block = this.inviteBlock(social, username);
      if (block === 'invited') return `<button type="button" class="social-action-btn" disabled>Invited</button>`;
      if (block) return `<button type="button" class="social-action-btn" disabled title="${this.escapeHtml(block)}">Invite</button>`;
      return `<button type="button" class="social-action-btn add-friend social-people-invite" data-username="${name}">Invite</button>`;
    }
    if (this.askedToJoin(username)) return `<button type="button" class="social-action-btn" disabled>Asked</button>`;
    return `<button type="button" class="social-action-btn social-people-ask" data-username="${name}">Ask to join</button>`;
  }

  private actionButton(name: string, action: string, label: string, tone = ''): string {
    return `<button type="button" class="social-action-btn${tone ? ` ${tone}` : ''}" data-action="${action}" data-username="${this.escapeHtml(name)}">${label}</button>`;
  }

  private canInvite(social: ClientSocialState): boolean {
    const role = social.party?.members.find(m => m.username === this.lastState?.username)?.role;
    return role === 'owner' || role === 'leader';
  }

  /** Why the player's party can't invite `username` now: 'invited', a reason, or null. */
  private inviteBlock(social: ClientSocialState, username: string): string | null {
    if (social.party && (social.partyOutgoingInvites ?? []).some(i => i.targetUsername === username)) return 'invited';
    return partyInviteProblem(social);
  }

  /** The player's open request is to the party `username` is in. */
  private askedToJoin(username: string): boolean {
    const request = this.lastSocial?.outgoingJoinRequest;
    if (!request) return false;
    if (request.targetUsername === username) return true;
    const theirParty = (this.lastState?.otherPlayers ?? []).find(p => p.username === username)?.partyId;
    return !!theirParty && theirParty === request.partyId;
  }

  // ── Guild panel ──────────────────────────────────────────────

  private renderGuildPanel(): void {
    const social = this.lastSocial;
    if (!social) {
      setHtml(this.panelContainer, '<div class="social-placeholder">Loading...</div>');
      return;
    }
    this.lastRenderedGuildKey = this.guildPanelKey(social);

    const guild = social.guild;
    if (!guild) {
      const guest = guestRefusal('guild');
      if (guest !== null) {
        setHtml(this.panelContainer, `<div class="social-placeholder">${this.escapeHtml(guest)}</div>`);
        return;
      }
      setHtml(this.panelContainer, this.guildCreateHtml());
      this.renderGuildInvites();
      this.syncGuildCreateButton();
      return;
    }

    const onlineSet = new Set(social.onlinePlayers ?? []);
    const members = sortGuildMembers(guild, social.guildMembers ?? [], onlineSet);
    const onlineCount = members.filter(m => onlineSet.has(m.username)).length;
    const own = this.ownGuildRank() ?? 'member';
    const memberActions = (member: GuildMemberEntry): string => {
      const can = guildMemberActions(guild, own, member);
      const name = this.escapeHtml(member.username);
      return (can.changeRank ? `<button type="button" class="social-action-btn social-guild-rank-btn" data-username="${name}" aria-label="Change ${name}'s rank">Rank</button>` : '')
        + (can.remove ? `<button type="button" class="social-action-btn remove-friend social-guild-remove-btn" data-username="${name}">Remove</button>` : '');
    };

    const muted = new Set((social.guildMutes ?? []).map(m => m.username));
    setHtml(this.panelContainer, `
      ${guildHeaderHtml(guild, own, members.length, onlineCount, this.guildDescriptionOpen, social.guildWarRev !== undefined, social.guildLevel, this.worldCache.hasGuildHall(), social.guildHallFurnish)}
      ${allianceOffersCardHtml(social)}
      ${this.guildApplicationsHtml(social)}
      ${this.guildEventsHtml(guild, own, social)}
      ${allyHtml(social)}
      ${this.sectionLabel('Members', members.length)}
      <div class="social-user-list social-guild-members">
        ${members.map(m => this.playerRowHtml({
          username: m.username,
          online: onlineSet.has(m.username),
          className: this.getPlayerClassName(m.username),
          guildTag: undefined,
          sub: this.playerSub(m.username),
          note: this.placeNote(m.username),
          trail: `${guildRankBadgeHtml(guildRankOf(guild, m))}${muted.has(m.username) ? '<span class="social-badge">Muted</span>' : ''}`,
          actions: memberActions(m),
        })).join('')}
      </div>
      <div class="social-leave-row">
        <button type="button" class="social-action-btn social-leave-btn social-guild-leave-btn">Leave Guild</button>
      </div>
    `);
  }

  /** Empty while no event names a dungeon, so that most pushes needn't look. */
  private foundDungeonIds(social: ClientSocialState): Set<string> {
    if (!social.guildEvents?.some(event => event.dungeonId)) return new Set();
    return new Set(this.worldCache.foundDungeons(this.lastState?.unlocked ?? []).map(d => d.id));
  }

  private guildEventsHtml(guild: GuildInfo, own: GuildRank, social: ClientSocialState): string {
    const events = social.guildEvents ?? [];
    const self = this.lastState?.username ?? '';
    const found = this.foundDungeonIds(social);
    const dungeonName = (id: string): string | undefined => {
      const name = this.worldCache.getDungeon(id)?.name;
      return name && !found.has(id) ? 'a dungeon you haven\'t found' : name;
    };
    const rows = events.map(event => guildEventHtml(event, {
      self,
      canCancel: canCancelGuildEvent(guild, own, self, social.guildMembers ?? [], event),
      dungeonName: event.dungeonId ? dungeonName(event.dungeonId) : undefined,
    })).join('');
    return `${this.sectionLabel('Events', events.length)}
      ${rows || '<div class="social-guild-note">Nothing is planned.</div>'}
      ${guildRankAllows(guild, own, 'events') ? '<button type="button" class="social-action-btn guild-event-plan">Plan an event</button>' : ''}`;
  }

  private guildApplicationsHtml(social: ClientSocialState): string {
    const applications = social.guildApplications ?? [];
    if (applications.length === 0) return '';
    const online = new Set(social.onlinePlayers ?? []);
    const rows = applications.map(({ username }) => {
      const name = this.escapeHtml(username);
      return this.playerRowHtml({
        username,
        online: online.has(username),
        className: this.getPlayerClassName(username),
        sub: this.playerSub(username),
        actions: `<button type="button" class="social-action-btn add-friend social-guild-application-btn" data-username="${name}" data-accept="1" aria-label="Accept ${name}">Accept</button>`
          + `<button type="button" class="social-action-btn social-guild-application-btn" data-username="${name}" data-accept="0" aria-label="Turn down ${name}">Decline</button>`,
      });
    }).join('');
    return `${this.sectionLabel('Applications', applications.length)}<div class="social-user-list social-guild-applications">${rows}</div>`;
  }

  private guildCreateHtml(): string {
    return `
      <div class="social-guild-invites"></div>
      <div class="social-guild-create">
        <div class="social-guild-create-title">You are not in a guild</div>
        <div class="social-guild-note">Apply to one, ask someone in a guild to invite you, or start your own.</div>
        <button type="button" class="social-action-btn add-friend social-guild-find-btn">Find a guild</button>
        <div class="social-guild-form">
          <input class="social-search social-guild-name-input" type="text" placeholder="Guild name..." aria-label="Guild name" maxlength="20" autocomplete="off" value="${this.escapeHtml(this.guildNameDraft)}" />
          <input class="social-search social-guild-tag-input" type="text" placeholder="Tag (optional)" aria-label="Guild tag, 2 to 5 letters or numbers, optional" maxlength="${MAX_GUILD_TAG}" autocomplete="off" autocapitalize="characters" value="${this.escapeHtml(this.guildTagDraft)}" />
          <button type="button" class="social-action-btn add-friend social-guild-create-btn">Create Guild</button>
        </div>
        <div class="social-guild-note social-guild-reason"></div>
      </div>
    `;
  }

  private renderGuildInvites(): void {
    const list = this.panelContainer.querySelector('.social-guild-invites');
    if (list) setHtml(list, this.guildInvitesHtml(this.lastSocial?.guildInvites ?? []) + this.ownApplicationsHtml());
  }

  private ownApplicationsHtml(): string {
    const applications = this.lastSocial?.ownGuildApplications ?? [];
    if (applications.length === 0) return '';
    const rows = applications.map(a => `
      <div class="social-user-row social-inline-actions">
        <span class="social-user-text">
          <span class="social-user-name">${this.escapeHtml(a.guildName)}${guildTagHtml(a.guildTag)}</span>
          <span class="social-user-sub">Waiting for their answer</span>
        </span>
        <div class="social-user-actions">
          <button type="button" class="social-action-btn social-guild-withdraw-btn" data-guild-id="${this.escapeHtml(a.guildId)}" aria-label="${this.escapeHtml(`Withdraw from ${a.guildName}`)}">Withdraw</button>
        </div>
      </div>`).join('');
    return `${this.sectionLabel('Your applications', applications.length)}<div class="social-user-list">${rows}</div>`;
  }

  private guildInvitesHtml(invites: readonly GuildInviteInfo[]): string {
    if (invites.length === 0) return '';
    const rows = invites.map(inv => {
      const guildId = this.escapeHtml(inv.guildId);
      return `
        <div class="social-user-row social-inline-actions" data-guild-id="${guildId}">
          <span class="social-user-text">
            <span class="social-user-name">${this.escapeHtml(inv.guildName)}${guildTagHtml(inv.guildTag)}</span>
            <span class="social-user-sub">Invited by ${this.escapeHtml(inv.inviterUsername)}</span>
          </span>
          <div class="social-user-actions">
            <button type="button" class="social-action-btn add-friend social-guild-accept-invite" data-guild-id="${guildId}">Accept</button>
            <button type="button" class="social-action-btn social-guild-decline-invite" data-guild-id="${guildId}">Decline</button>
          </div>
        </div>
      `;
    }).join('');
    return `${this.sectionLabel('Guild invites', invites.length)}<div class="social-user-list">${rows}</div>`;
  }

  private syncGuildCreateButton(): void {
    const btn = this.panelContainer.querySelector<HTMLButtonElement>('.social-guild-create-btn');
    const level = this.selfLevel();
    const eligible = level >= MIN_GUILD_LEVEL;
    const named = !!this.guildNameDraft.trim();
    const tagFits = !this.guildTagDraft.trim() || parseGuildTag(this.guildTagDraft) !== null;
    if (btn) btn.disabled = !eligible || !named || !tagFits;
    const reason = this.panelContainer.querySelector<HTMLElement>('.social-guild-reason');
    if (!reason) return;
    const text = eligible
      ? named ? 'A guild tag is 2 to 5 letters or numbers.' : 'Pick a name to start your guild.'
      : `Starting a guild needs level ${MIN_GUILD_LEVEL}. You are level ${level}.`;
    if (reason.textContent !== text) reason.textContent = text;
    reason.hidden = eligible && named && tagFits;
  }

  // ── Party panel ──────────────────────────────────────────────

  /** Authored photo when there is one, emoji when there isn't or the photo fails to load. */
  private henchmanPortrait(h: HiredHenchman): string {
    const emoji = `<span class="social-henchman-emoji"${h.artworkUrl ? ' style="display:none;"' : ''}>${this.escapeHtml(h.emoji ?? '🗡️')}</span>`;
    if (!h.artworkUrl) return emoji;
    const onerror = `this.style.display='none';this.nextElementSibling.style.display='inline';`;
    return `<img class="icon-inline icon-class" src="${this.escapeHtml(h.artworkUrl)}" alt="${this.escapeHtml(h.name ?? 'Henchman')}" onerror="${onerror}" loading="lazy" />${emoji}`;
  }

  private henchmanName(h: HiredHenchman): string {
    return this.escapeHtml(h.name ?? 'Henchman');
  }

  private partyGridHtml(party: NonNullable<ClientSocialState['party']>, onlineSet: Set<string>): string {
    const selfUsername = this.lastState?.username ?? '';
    const memberMap = new Map<number, (typeof party.members)[number]>(party.members.map(m => [m.gridPosition, m]));
    const henchmanMap = new Map<number, HiredHenchman>((party.henchmen ?? []).map(h => [h.gridPosition, h]));

    let cells = '';
    for (let i = 0; i < 9; i++) {
      const member = memberMap.get(i);
      const henchman = member ? undefined : henchmanMap.get(i);
      const cellPos = partyGridCell(i);
      const isSelf = member?.username === selfUsername;
      const occupantName = member?.username ?? (henchman ? (henchman.name ?? 'Henchman') : 'Empty spot');
      const classes = `social-party-cell${member || henchman ? ' occupied' : ''}${isSelf ? ' self' : ''}`;
      let inner = '';
      if (member) {
        const role = member.role === 'owner' ? ['👑', 'owner', 'Party owner'] : member.role === 'leader' ? ['★', 'friend', 'Party leader'] : null;
        inner = statusDotHtml(onlineSet.has(member.username))
          + `<span class="social-party-cell-name">${this.classIcon(this.getPlayerClassName(member.username))}<span class="social-party-cell-label">${playerNameHtml(member.username)}</span></span>`
          + (role ? `<span class="social-badge social-party-cell-role ${role[1]}" title="${role[2]}">${role[0]}</span>` : '');
      } else if (henchman) {
        inner = `<span class="social-party-cell-name">${this.henchmanPortrait(henchman)}<span class="social-party-cell-label">${this.henchmanName(henchman)}</span></span>`
          + '<span class="social-badge social-party-cell-role" title="Henchman — a hire, not a player">H</span>';
      }
      cells += `<div class="${classes}" role="button" tabindex="0" data-pos="${i}"`
        + (henchman ? ` data-henchman-instance="${this.escapeHtml(henchman.instanceId)}"` : '')
        + ` data-portrait-row="${cellPos.portraitRow}" data-portrait-col="${cellPos.portraitCol}"`
        + ` title="${cellPos.columnLabel}" aria-label="${cellPos.columnLabel}: ${this.escapeHtml(occupantName)}">${inner}</div>`;
    }
    return `<div class="social-party-grid">${cells}</div>`;
  }

  private memberActionsHtml(m: { username: string; role: string }, selfRole: string): string {
    const name = this.escapeHtml(m.username);
    const button = (cls: string, label: string): string =>
      `<button type="button" class="social-action-btn ${cls}" data-username="${name}">${label}</button>`;
    const actions: string[] = [];
    if (selfRole === 'owner') {
      if (m.role === 'member') actions.push(button('social-promote-btn', 'Promote'));
      if (m.role === 'leader') actions.push(button('social-demote-btn', 'Demote'));
      actions.push(button('social-transfer-btn', 'Transfer'));
      actions.push(button('remove-friend social-kick-btn', 'Kick'));
    } else if (selfRole === 'leader') {
      if (m.role === 'member') actions.push(button('social-promote-btn', 'Promote'));
      if (m.role !== 'owner') actions.push(button('remove-friend social-kick-btn', 'Kick'));
    }
    return actions.join('');
  }

  private renderPartyPanel(): void {
    const social = this.lastSocial;
    const party = social?.party;
    if (!social || !party) {
      setHtml(this.panelContainer, '<div class="social-placeholder">Loading...</div>');
      return;
    }

    const selfUsername = this.lastState?.username ?? '';
    const selfRole = party.members.find(m => m.username === selfUsername)?.role ?? 'member';
    const isLeaderOrOwner = selfRole === 'owner' || selfRole === 'leader';
    this.canManageHenchmen = isLeaderOrOwner;
    const isSolo = party.members.length === 1;
    const onlineSet = new Set(social.onlinePlayers ?? []);
    const henchmen = party.henchmen ?? [];

    const memberRows = party.members.map(m => this.playerRowHtml({
      username: m.username,
      online: onlineSet.has(m.username),
      className: this.getPlayerClassName(m.username),
      sub: this.playerSubWithBadges(m.username),
      note: m.role === 'member' ? 'Can\'t move the party' : undefined,
      trail: m.role === 'owner'
        ? '<span class="social-badge owner">Owner</span>'
        : m.role === 'leader' ? '<span class="social-badge friend">Leader</span>' : '',
      actions: m.username === selfUsername ? '' : this.memberActionsHtml(m, selfRole),
      rowClass: m.username === selfUsername ? 'self' : '',
    })).join('');

    const henchmenRows = henchmen.map(h => `
      <div class="social-user-row" data-henchman-instance="${this.escapeHtml(h.instanceId)}">
        <span class="social-user-media">${this.henchmanPortrait(h)}</span>
        <span class="social-user-text">
          <span class="social-user-title">${this.henchmanName(h)}</span>
          <span class="social-user-sub">${h.level !== undefined ? `Lv ${h.level} · ` : ''}Henchman</span>
        </span>
        ${isLeaderOrOwner ? `<div class="social-user-actions"><button type="button" class="social-action-btn social-dismiss-henchman-btn" data-henchman-instance="${this.escapeHtml(h.instanceId)}">Dismiss</button></div>` : ''}
      </div>
    `).join('');

    const canMoveHenchmen = isLeaderOrOwner && henchmen.length > 0;
    const hint = `Drag yourself to an empty spot, or choose one to move there.${canMoveHenchmen ? ' Choose a henchman first to move them.' : ''}`;

    const focusedCell = (document.activeElement as Element | null)?.closest?.('.social-party-cell');
    const focusedPos = focusedCell && this.panelContainer.contains(focusedCell) ? focusedCell.getAttribute('data-pos') : null;

    if (this.gridOptimistic) {
      this.gridOptimistic = false;
      clearTimeout(this.gridResyncTimer);
      setHtml(this.panelContainer, '');
    }
    setHtml(this.panelContainer, `
      <div class="party-hub">
        ${this.partyHeroHtml(social, party, selfRole)}
        ${this.partyNeedsHtml(social, isLeaderOrOwner)}
        ${this.innNoticeHtml()}
        <div class="social-party-layout">
          <div class="social-party-roster">
            ${this.sectionLabel('Members', party.members.length)}
            <div class="social-user-list">${memberRows}${henchmenRows}</div>
            ${isSolo ? '' : `<div class="social-list-note party-role-help">
              The owner and all leaders can move the party, invite players and promote members.
              Only the owner can demote leaders or transfer ownership.
            </div>`}
            ${this.invitesOutHtml(social, isLeaderOrOwner)}
            ${!isSolo ? `
              <div class="social-leave-row">
                <button type="button" class="social-action-btn social-leave-btn social-party-leave-btn">Leave Party</button>
              </div>
            ` : ''}
          </div>
          <div class="social-party-formation">
            <div class="social-party-formation-head">
              ${this.sectionLabel('Formation')}
              <div class="social-party-front-label" aria-hidden="true">
                <span class="social-party-front-label-wide">FRONT ▶</span><span class="social-party-front-label-tall">FRONT ▲</span>
              </div>
            </div>
            ${this.partyGridHtml(party, onlineSet)}
            <div class="social-list-note social-party-hint">${hint}</div>
          </div>
        </div>
        ${this.mentoringHtml(social)}
        ${this.joinRulesHtml(social, isLeaderOrOwner)}
      </div>
    `);

    if (this.gridPickedUpHenchmanId && !henchmen.some(h => h.instanceId === this.gridPickedUpHenchmanId)) {
      this.gridPickedUpHenchmanId = null;
    }
    this.paintGridPickedUp();
    if (focusedPos !== null) {
      this.panelContainer.querySelector<HTMLElement>(`.social-party-cell[data-pos="${focusedPos}"]`)?.focus({ preventScroll: true });
    }
  }

  /** Who the party is, where it stands, its seats, and the way to grow it. */
  private partyHeroHtml(social: ClientSocialState, party: NonNullable<ClientSocialState['party']>, selfRole: string): string {
    const state = this.lastState;
    const self = state?.username ?? '';
    const owner = party.members.find(m => m.role === 'owner')?.username ?? self;
    const isSolo = party.members.length === 1;
    const title = isSolo ? 'Adventuring alone' : owner === self ? 'Your party' : `${owner}'s party`;
    const room = state?.party ? this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row)?.name : undefined;
    const where = [room, state?.zoneName].filter(Boolean).join(' · ');
    const seats: string[] = [];
    for (const m of party.members) seats.push(`<span class="party-seat filled${m.username === self ? ' self' : ''}" title="${this.escapeHtml(m.username)}"></span>`);
    for (const h of party.henchmen ?? []) seats.push(`<span class="party-seat hire" title="${this.henchmanName(h)}"></span>`);
    while (seats.length < MAX_PARTY_SIZE) seats.push('<span class="party-seat"></span>');
    const used = partySeatsUsed(party);
    const canInvite = selfRole === 'owner' || selfRole === 'leader';
    const pitch = isSolo
      ? 'Every class is weak alone and strong together. Invite anyone, from anywhere: they travel to your room to join.'
      : used < MAX_PARTY_SIZE && canInvite ? `${MAX_PARTY_SIZE - used} seat${MAX_PARTY_SIZE - used === 1 ? '' : 's'} free.` : '';
    const bonus = this.mentorBonusText(social);
    const findLabel = canInvite ? 'Find players' : isSolo ? 'Find a party' : 'Who\'s online';
    return `
      <section class="party-hero${isSolo ? ' solo' : ''}" aria-label="Your party">
        <div class="party-hero-top">
          <div class="party-hero-id">
            <span class="party-hero-title">${this.escapeHtml(title)}</span>
            ${where ? `<span class="party-hero-where">📍 ${this.escapeHtml(where)}</span>` : ''}
          </div>
          <div class="party-hero-seats" role="img" aria-label="${used} of ${MAX_PARTY_SIZE} seats taken">
            <span class="party-seat-row">${seats.join('')}</span>
            <span class="party-seat-count">${used}/${MAX_PARTY_SIZE}</span>
          </div>
        </div>
        ${pitch ? `<p class="party-hero-pitch">${this.escapeHtml(pitch)}</p>` : ''}
        ${bonus ? `<p class="party-hero-bonus">${this.escapeHtml(bonus)}</p>` : ''}
        <div class="party-hero-actions">
          <button type="button" class="social-action-btn add-friend party-hero-find">${findLabel}</button>
          ${social.friends?.length ? '<button type="button" class="social-action-btn party-hero-friends">Friends</button>' : ''}
          ${canInvite && !state?.dungeonFinder && used - (party.henchmen?.length ?? 0) < MAX_PARTY_SIZE && finderDungeons(this.worldCache, state).length > 0
            ? '<button type="button" class="social-action-btn party-finder-look" aria-haspopup="dialog">Find a dungeon group</button>' : ''}
          <button type="button" class="social-action-btn friend-invites-open"${guestOff('invite')}>Invite a friend</button>
        </div>
      </section>
    `;
  }

  /** Shown to those who earn it: the mentors and the new players of a party that has both. */
  private mentorBonusText(social: ClientSocialState): string {
    const rules = social.mentoring;
    if (!rules) return '';
    const self = this.lastState?.username ?? '';
    const members = (social.party?.members ?? []).map(m => ({
      name: m.username,
      level: m.username === self ? this.selfLevel() : this.playerEntry(m.username)?.level ?? 0,
      mentor: mentorOf(social, m.username),
    }));
    const newLevels = members.filter(m => m.level > 0 && m.level <= rules.newcomerMaxLevel).map(m => m.level);
    const earns = members.some(m => m.name === self && (m.mentor || newLevels.includes(m.level)));
    if (!earns || newLevels.length === 0 || !members.some(m => m.mentor)) return '';
    return `Mentor bonus: +${rules.xpPercent}% XP against monsters up to level ${Math.max(...newLevels) + MENTOR_FIGHT_REACH}.`;
  }

  /** Everything that waits on the player: the trip under way, invites, requests to join, their own request. */
  private partyNeedsHtml(social: ClientSocialState, isLeaderOrOwner: boolean): string {
    const cards: string[] = [];
    const toGroup = this.lastState ? groupInvite(this.lastState) : undefined;
    const invites = (social.pendingInvites ?? []).filter(i => i !== toGroup);
    const trip = invites.find(i => i.accepted);
    const button = (cls: string, label: string, attrs: string, tone = ''): string =>
      `<button type="button" class="social-action-btn${tone ? ` ${tone}` : ''} ${cls}" ${attrs}>${label}</button>`;
    const card = (cls: string, icon: string, title: string, subHtml: string | null, actions: string): string => `
      <div class="party-need ${cls}">
        <span class="party-need-icon" aria-hidden="true">${icon}</span>
        <span class="party-need-text">
          <span class="party-need-title">${title}</span>
          ${subHtml ? `<span class="party-need-sub">${subHtml}</span>` : ''}
        </span>
        <span class="party-need-actions">${actions}</span>
      </div>`;

    if (this.lastState?.dungeonFinder) {
      const { title, sub, isUrgent } = finderLine(this.lastState, this.lastState.dungeonFinder, id => this.dungeonName(id));
      cards.push(card(isUrgent ? 'party-need-invite' : 'party-need-asked', '🗝️', this.escapeHtml(title), this.escapeHtml(sub),
        button('party-finder-open', finderPromptKey(this.lastState) ? 'Answer' : 'Show', 'aria-haspopup="dialog" data-toggle="finder"', isUrgent ? 'add-friend' : '')));
    }
    if (trip) {
      const who = this.escapeHtml(trip.inviterUsername);
      cards.push(card('party-need-trip', '🧭', `On your way to <strong>${who}</strong>'s party`,
        this.escapeHtml([inviteWhereText(trip), 'You join when you reach their room.'].filter(Boolean).join(' · ')),
        button('social-trip-stop', 'Stop', '')));
    }
    const heading = social.partyHeadingTo;
    if (heading) {
      const who = this.escapeHtml(heading.username);
      cards.push(card('party-need-trip', '🧭',
        heading.pickUp ? `On the way to pick up <strong>${who}</strong>` : `On the way to <strong>${who}</strong>`,
        heading.pickUp ? 'They join when your party reaches them.' : 'Your party stops when it reaches their room.',
        isLeaderOrOwner ? button('social-heading-stop', 'Stop', '') : ''));
    }
    for (const inv of invites.filter(i => !i.accepted)) {
      const who = this.escapeHtml(inv.inviterUsername);
      const partyId = `data-party-id="${this.escapeHtml(inv.partyId)}"`;
      const blocked = inv.tripBlocked
        ? `<span class="party-invite-blocked"><span aria-hidden="true">🔒</span> ${this.escapeHtml(inv.tripBlocked)}</span>`
        : '';
      cards.push(card('party-need-invite', '✉️',
        inv.requested && !inv.byLink ? `<strong>${who}</strong> said yes to your request` : `<strong>${who}</strong> invited you`,
        this.escapeHtml([inviteWhereText(inv), inv.comingForYou ? 'They\'re coming to pick you up.' : null].filter(Boolean).join(' · ')) + blocked || null,
        button('social-accept-invite', inv.sameRoom ? 'Join' : 'Travel', inv.tripBlocked ? `${partyId} disabled` : partyId, 'add-friend')
          + button('social-decline-invite', 'Decline', partyId)));
    }
    if (isLeaderOrOwner) {
      for (const req of social.joinRequests ?? []) {
        const who = this.escapeHtml(req.requesterUsername);
        const user = `data-username="${who}"`;
        const sub = [this.playerSubWithBadges(req.requesterUsername), this.escapeHtml(inviteWhereText(req) ?? '')].filter(Boolean).join(' · ');
        const pickUp = req.canPickUp
          ? button('social-request-pickup', 'Pick up', req.pickUpBlocked ? `${user} disabled` : `${user} title="Say yes and take your party to them"`)
          : '';
        cards.push(card('party-need-request', '🙋', `<strong>${who}</strong> wants to join`,
          sub + this.blockedLineHtml(req.pickUpBlocked) || null,
          button('social-request-accept', 'Accept', `${user} title="Say yes: they travel to you"`, 'add-friend')
            + pickUp + button('social-request-decline', 'Decline', user)));
      }
    }
    const asked = social.outgoingJoinRequest;
    if (asked) {
      const who = this.escapeHtml(asked.targetUsername);
      cards.push(card('party-need-asked', '⏳', `You asked to join <strong>${who}</strong>'s party`,
        this.escapeHtml(inviteWhereText(asked) ?? 'Waiting for their owner or a leader'),
        button('social-request-withdraw', 'Withdraw', '')));
    }
    const wait = social.friendInviteWait;
    let waiting = '';
    if (wait && !(asked && wait.waitingFor === 'answer')) {
      const { title, sub } = friendInviteWaitText(wait);
      waiting = `<section class="party-needs" aria-label="Joining a friend">${card('party-need-asked party-need-friend', '👋', title, sub, '')}</section>`;
    }
    if (cards.length === 0) return waiting;
    return `<section class="party-needs" aria-label="Waiting on you">${this.sectionLabel('Waiting on you', cards.length)}${cards.join('')}</section>${waiting}`;
  }

  private innNoticeHtml(): string {
    const text = ownNoticeText(this.lastState, Date.now());
    if (!text) return '';
    return `<section class="party-needs" aria-label="Your inn notice">
      <div class="party-need party-need-asked">
        <span class="party-need-icon" aria-hidden="true">${ROOM_ICONS.inn}</span>
        <span class="party-need-text"><span class="party-need-title">${text.title}</span><span class="party-need-sub">${text.sub}</span></span>
        <span class="party-need-actions"><button type="button" class="social-action-btn inn-notice-remove">Take down</button></span>
      </div>
    </section>`;
  }

  private blockedLineHtml(reason: string | undefined): string {
    return reason ? `<span class="party-invite-blocked"><span aria-hidden="true">🔒</span> ${this.escapeHtml(reason)}</span>` : '';
  }

  /** The party's invites out, whoever sent them, with how many it may have. */
  private invitesOutHtml(social: ClientSocialState, isLeaderOrOwner: boolean): string {
    const party = social.party;
    const out = social.partyOutgoingInvites ?? [];
    if (!party || (out.length === 0 && !isLeaderOrOwner)) return '';
    const cap = party.members.length * PARTY_INVITES_PER_MEMBER;
    const online = new Set(social.onlinePlayers ?? []);
    const heading = social.partyHeadingTo;
    const rows = out.map(inv => {
      const user = `data-username="${this.escapeHtml(inv.targetUsername)}"`;
      const fetching = !!heading?.pickUp && heading.username === inv.targetUsername;
      const status = inv.accepted ? 'On the way'
        : fetching ? 'Your party is on its way to them'
          : inv.byLink ? 'Came by an invite link'
            : inv.requested ? 'Said yes to their request' : `Waiting for an answer · sent by ${inv.inviterUsername}`;
      const canStop = isLeaderOrOwner && fetching && !inv.accepted;
      const canFetch = isLeaderOrOwner && !fetching && !!inv.canPickUp;
      let fetchButton = '';
      if (canStop) fetchButton = '<button type="button" class="social-action-btn social-heading-stop">Stop</button>';
      else if (canFetch) fetchButton = `<button type="button" class="social-action-btn add-friend social-invite-pickup" ${user}${inv.pickUpBlocked ? ' disabled' : ' title="Take your party to them"'}>Pick up</button>`;
      return this.playerRowHtml({
        username: inv.targetUsername,
        online: online.has(inv.targetUsername),
        className: this.getPlayerClassName(inv.targetUsername),
        sub: this.escapeHtml(status) + (canFetch ? this.blockedLineHtml(inv.pickUpBlocked) : ''),
        actions: isLeaderOrOwner ? `${fetchButton}<button type="button" class="social-action-btn social-revoke-invite" ${user}>Take back</button>` : '',
        rowClass: `social-inline-actions${inv.accepted || fetching ? ' party-invite-travelling' : ''}`,
      });
    }).join('');
    const empty = out.length === 0
      ? `<div class="social-list-note">Your party can have ${cap === 1 ? 'one invite' : `${cap} invites`} out at a time, one per member.</div>`
      : '';
    return `${this.sectionLabel(`Invites out ${cappedInvites(out).length}/${cap}`)}${rows ? `<div class="social-user-list">${rows}</div>` : ''}${empty}`;
  }

  private mentoringHtml(social: ClientSocialState): string {
    const rules = social.mentoring;
    if (!rules) return '';
    const level = this.selfLevel();
    const reached = level >= rules.minLevel;
    const bonus = `earn ${rules.xpPercent}% more XP against monsters up to ${MENTOR_FIGHT_REACH} levels above`;
    const notes = [
      !reached && (rules.on ? `You are a mentor again from level ${rules.minLevel}.` : `You can mentor from level ${rules.minLevel}.`),
      level <= rules.newcomerMaxLevel
        ? `Until you pass level ${rules.newcomerMaxLevel}, you and a mentor in your party both ${bonus} you. Find one under Mentors on the People tab.`
        : `Shows a Mentor badge by your name. While you fight beside a player of level ${rules.newcomerMaxLevel} or lower, you both ${bonus} them.`,
    ];
    return `
      <section class="party-rules" aria-label="Help new players">
        ${this.sectionLabel('Help new players')}
        <div class="party-rule">
          <div class="party-rule-title">Offer to help new players</div>
          <div class="party-rule-chips">
            <button type="button" data-toggle="mentor" class="party-rule-chip party-mentor-chip${rules.on ? ' on' : ''}" aria-pressed="${rules.on}" aria-describedby="party-mentor-note"${reached || rules.on ? '' : ' disabled'}>${rules.on ? '<span aria-hidden="true">✓ </span>' : ''}Mentor</button>
          </div>
          <div class="party-rule-note" id="party-mentor-note">${notes.filter(Boolean).join(' ')}</div>
        </div>
      </section>
    `;
  }

  /** Auto-accept: whose invites the player takes, and whose requests to join they say yes to. */
  private joinRulesHtml(social: ClientSocialState, isLeaderOrOwner: boolean): string {
    const rules = social.partyAutoAccept ?? { invites: {}, requests: {} };
    const rule = (kind: AutoAcceptKind, title: string, explain: string): string => {
      const r = rules[kind];
      const chip = (scope: AutoAcceptScope, label: string): string => {
        const on = !!r[scope];
        return `<button type="button" class="party-rule-chip${on ? ' on' : ''}" aria-pressed="${on}" data-kind="${kind}" data-scope="${scope}">${on ? '✓ ' : ''}${label}</button>`;
      };
      const users = (r.users ?? []).map(u => `<span class="party-rule-user">${this.escapeHtml(u)}<button type="button" class="party-rule-user-remove" data-kind="${kind}" data-username="${this.escapeHtml(u)}" aria-label="Stop auto-accepting ${this.escapeHtml(u)}">×</button></span>`).join('');
      return `
        <div class="party-rule">
          <div class="party-rule-title">${title}</div>
          <div class="party-rule-chips">
            ${chip('friends', 'Friends')}
            ${social.guild || r.guild ? chip('guild', 'Guild') : ''}
            ${chip('everyone', 'Everyone')}
          </div>
          ${users ? `<div class="party-rule-users">${users}</div>` : ''}
          <div class="party-rule-note">${explain}</div>
        </div>`;
    };
    return `
      <section class="party-rules" aria-label="Joining rules">
        ${this.sectionLabel('Auto-accept')}
        ${rule('invites', 'Join parties that invite me', 'Only while you have no other players with you and aren\'t in a dungeon. You set off for their room at once, and hired fighters leave when you join. With Everyone on, other players see that you want a party. Add a player from their name: tap it, then Always join their invites.')}
        ${rule('requests', 'Say yes when players ask to join', isLeaderOrOwner
          ? 'Used while you are the party\'s owner or a leader, as far as your invites allow.'
          : 'Used once you are a party\'s owner or a leader.')}
      </section>
    `;
  }

  private toggleAutoAccept(kind: AutoAcceptKind, scope: AutoAcceptScope): void {
    const current = this.lastSocial?.partyAutoAccept ?? { invites: {}, requests: {} };
    const next: PartyAutoAccept = { invites: { ...current.invites }, requests: { ...current.requests } };
    next[kind] = { ...next[kind], [scope]: !next[kind][scope] };
    this.gameClient.sendSetPartyAutoAccept(next);
  }

  private setAutoAcceptUser(kind: AutoAcceptKind, username: string, on: boolean): void {
    const current = this.lastSocial?.partyAutoAccept ?? { invites: {}, requests: {} };
    const next: PartyAutoAccept = { invites: { ...current.invites }, requests: { ...current.requests } };
    const users = (next[kind].users ?? []).filter(u => u !== username);
    next[kind] = { ...next[kind], users: on ? [...users, username] : users };
    this.gameClient.sendSetPartyAutoAccept(next);
  }

  /**
   * Open the chat popout pre-filled for a DM to `username`. Also persists
   * the choice as the user's chat preferences for cross-device sync.
   */
  startDm(username: string): void {
    this.gameClient.sendSetChatPreferences('dm', username);
    this.onDmRequest?.(username);
  }

  /** Wire an external handler that opens the global chat popout to a DM. */
  setOnDmRequest(cb: (username: string) => void): void {
    this.onDmRequest = cb;
  }


  // ── Trade Modal ───────────────────────────────────────────────

  /**
   * Open the trade modal. If a trade with `targetUsername` already exists,
   * resume it; otherwise start composing a new proposal.
   */
  openTradeModal(targetUsername: string): void {
    this.refreshStateForTrade();
    const existing = this.tradeWith(targetUsername);
    if (existing) {
      this.openExistingTrade(existing.id);
      return;
    }
    this.tradeActiveId = null;
    this.tradeTargetUsername = targetUsername;
    this.tradeSelectedItems = new Map();
    this.tradeGold = NO_GOLD;
    this.snapshotInventoryForTrade();
    this.renderTradeModal();
  }

  /** Open the trade modal for an existing trade, identified by trade ID. */
  openExistingTrade(tradeId: string): void {
    this.refreshStateForTrade();
    this.tradeActiveId = tradeId;
    this.tradeTargetUsername = null;
    this.tradeSelectedItems = new Map();
    this.tradeGold = NO_GOLD;
    this.snapshotInventoryForTrade();
    this.renderTradeModal();
  }

  /**
   * Pull the latest state before opening the modal. Both entry points can fire
   * while this screen is deactivated — the Hero screen's "Proposed Trades" rows
   * call `openExistingTrade` without a screen switch — and `lastSocial` is frozen
   * at the last activation in that case. Same idiom as `showUserPopup`.
   */
  private refreshStateForTrade(): void {
    const freshState = this.gameClient.lastState;
    if (!freshState) return;
    this.lastState = freshState;
    this.lastSocial = freshState.social ?? null;
  }

  private snapshotInventoryForTrade(): void {
    this.tradeNotice = null;
    this.tradeAwaitingReview = false;
    this.tradeConfirmArmed = false;
    const inv = this.lastState?.character?.inventory ?? {};
    this.tradeInventorySnapshot = { ...inv };
    this.lastTradeRenderKey = '';
  }

  /** Steps one picker quantity, capped at what's owned; zero takes the item out. Returns whether it changed. */
  private stepQuantity(selected: Map<string, number>, itemId: string | null, delta: 1 | -1, owned: Record<string, number>): boolean {
    if (!itemId) return false;
    const next = (selected.get(itemId) ?? 0) + delta;
    if (delta > 0 && next > (owned[itemId] ?? 0)) return false;
    if (next > 0) selected.set(itemId, next);
    else selected.delete(itemId);
    return true;
  }

  private tradeWith(username: string): TradeState | undefined {
    const self = this.lastState?.username ?? '';
    return this.lastSocial?.proposedTrades?.find(t => {
      const sides = [t.initiator.username, t.target?.username];
      return sides.includes(self) && sides.includes(username);
    });
  }

  /** A first offer has no id until the server answers: from then on the window shows that trade. */
  private adoptNewTrade(): void {
    if (this.tradeActiveId || !this.tradeTargetUsername) return;
    const trade = this.tradeWith(this.tradeTargetUsername);
    if (!trade) return;
    this.tradeActiveId = trade.id;
    this.tradeTargetUsername = null;
    this.tradeSelectedItems = new Map();
    this.tradeGold = NO_GOLD;
    this.snapshotInventoryForTrade();
  }

  /** Find the active trade for this modal in social state. */
  private getActiveTrade() {
    if (!this.tradeActiveId) return null;
    return this.lastSocial?.proposedTrades?.find(t => t.id === this.tradeActiveId) ?? null;
  }

  /** The purse plus what this trade already holds for the player, which a new offer replaces. */
  private tradeGoldAvailable(): number {
    const trade = this.getActiveTrade();
    const mine = trade && (trade.initiator.username === this.lastState?.username ? trade.initiator : trade.target);
    return (this.lastState?.character?.gold ?? 0) + (mine?.gold ?? 0);
  }

  /** Typing only touches the Send button: a repaint would close the phone's keyboard. */
  private wireGoldInput(overlay: HTMLElement, opts: {
    available: () => number; set: (gold: GoldEntry) => void; get: () => GoldEntry; hasItems: () => boolean; send: string; repaint: () => void;
  }): void {
    overlay.addEventListener('input', (e) => {
      if (!(e.target instanceof HTMLInputElement) || !e.target.matches('.trade-gold-input')) return;
      const typed = goldFrom(e.target.value, opts.available());
      opts.set({ typed, shown: opts.get().shown });
      const send = overlay.querySelector<HTMLButtonElement>(opts.send);
      if (send) send.disabled = typed === 0 && !opts.hasItems();
    });
    overlay.addEventListener('change', (e) => {
      if (!(e.target instanceof HTMLInputElement) || !e.target.matches('.trade-gold-input')) return;
      const { typed } = opts.get();
      e.target.value = typed > 0 ? String(typed) : '';
      opts.set({ typed, shown: typed });
      deferWhilePressed(overlay, opts.repaint);
    });
  }

  private goldInputHtml(available: number, value: number): string {
    return `<label class="trade-gold-row">
      <span class="trade-gold-label">Gold <span class="trade-item-count">You have ${available.toLocaleString()}</span></span>
      <input type="text" class="trade-gold-input" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="off" placeholder="0" value="${value > 0 ? value : ''}"${available > 0 ? '' : ' disabled'} />
    </label>`;
  }

  private renderTradeModal(): void {
    if (this.tradeModalEl) {
      release(this.tradeModalEl);
      this.tradeModalEl.remove();
      this.tradeModalEl = null;
    }
    this.unsubTradeModal?.();

    // Per-modal, not per-screen: the Hero screen opens this modal while SocialScreen is deactivated.
    this.unsubTradeModal = this.gameClient.subscribe(() => {
      if (this.tradeModalEl) deferWhilePressed(this.tradeModalEl, () => this.refreshTradeModal());
    });

    const overlay = document.createElement('div');
    overlay.className = 'trade-modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'trade-modal';
    modal.setAttribute('aria-label', 'Trade');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    overlay.appendChild(modal);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        // Backdrop click — close without cancelling. Trade persists asynchronously.
        this.dismissTradeModal();
        return;
      }

      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;

      if (btn.matches('.trade-modal-close-btn')) {
        this.dismissTradeModal();
        return;
      }

      if (btn.matches('.trade-modal-cancel-btn')) {
        const trade = this.getActiveTrade();
        if (!trade) return;
        const tradeId = trade.id;
        const declining = trade.status !== 'countered' && trade.lastUpdatedBy !== this.lastState?.username;
        this.confirmThen({
          title: declining ? 'Decline this trade?' : 'Cancel this trade?',
          body: 'The offers on both sides are dropped.',
          confirmLabel: declining ? 'Decline Trade' : 'Cancel Trade',
          cancelLabel: 'Keep Trade',
          danger: true,
        }, () => {
          this.gameClient.sendCancelTrade(tradeId);
          if (this.tradeActiveId === tradeId) this.dismissTradeModal();
        });
        return;
      }

      if (btn.matches('.trade-modal-review-btn')) {
        // The player has now seen the new offer — arm Confirm against it.
        this.tradeAwaitingReview = false;
        this.tradeNotice = null;
        this.updateTradeModal();
        return;
      }

      if (btn.matches('.trade-modal-confirm-btn')) {
        const trade = this.getActiveTrade();
        if (!trade) return;
        this.tradeNotice = null;
        this.gameClient.sendConfirmTrade(trade.id, this.tradeConfirmNonce ?? trade.nonce, this.tradeConfirmGold);
        return;
      }

      if (btn.matches('.trade-qty-inc, .trade-qty-dec')) {
        const delta = btn.matches('.trade-qty-inc') ? 1 : -1;
        if (this.stepQuantity(this.tradeSelectedItems, btn.getAttribute('data-item-id'), delta, this.tradeInventorySnapshot ?? {})) {
          this.updateTradeModal();
        }
        return;
      }

      if (btn.matches('.trade-send-btn')) {
        const items: TradeOfferItem[] = Array.from(this.tradeSelectedItems.entries())
          .map(([itemId, quantity]) => ({ itemId, quantity }));
        const gold = this.tradeGold.typed;
        if (items.length === 0 && gold === 0) return;
        const trade = this.getActiveTrade();
        if (trade) {
          this.gameClient.sendCounterTrade(trade.id, items, gold);
        } else if (this.tradeTargetUsername) {
          this.gameClient.sendProposeTrade(this.tradeTargetUsername, items, gold);
        }
        // Clear local selection — server response will repaint with the new state.
        // The review gate is deliberately NOT cleared here: a counter can be
        // rejected (the picker renders from a frozen snapshot, so the server may
        // reject it) or dropped on a closed socket, and neither case repaints.
        // Clearing it optimistically would leave a stale "Review Updated Offer"
        // button that the next routine tick silently turns into a live Confirm.
        // It clears in updateTradeModal once Confirm is genuinely off screen.
        this.tradeSelectedItems = new Map();
        this.tradeGold = NO_GOLD;
        const goldInput = overlay.querySelector<HTMLInputElement>('.trade-gold-input');
        if (goldInput) goldInput.value = '';
        return;
      }
    });
    this.wireGoldInput(overlay, {
      available: () => this.tradeGoldAvailable(),
      get: () => this.tradeGold,
      set: (gold) => { this.tradeGold = gold; },
      hasItems: () => this.tradeSelectedItems.size > 0,
      send: '.trade-send-btn',
      repaint: () => this.updateTradeModal(),
    });

    document.body.appendChild(overlay);
    this.tradeModalEl = overlay;
    bringToFront(overlay, () => this.dismissTradeModal(), { view: 'trade' });
    wireFocusOnInteract(overlay);
    this.updateTradeModal();
  }

  private refreshTradeModal(): void {
    if (!this.tradeModalEl) return;
    const state = this.gameClient.lastState;
    if (state) {
      this.lastState = state;
      this.lastSocial = state.social ?? null;
    }
    this.adoptNewTrade();
    this.updateTradeModal();
  }

  private updateTradeModal(): void {
    const overlay = this.tradeModalEl;
    if (!overlay) return;
    const modal = overlay.querySelector('.trade-modal');
    if (!modal) return;

    const trade = this.getActiveTrade();
    const selfUsername = this.lastState?.username ?? '';
    const wasAwaitingReview = this.tradeAwaitingReview;

    // The read-then-click window. If a live Confirm button was already on screen
    // for one offer and the partner has since changed it, re-arming the button
    // with the new nonce would let them swap items in while the player is
    // reaching for Confirm — the server would see a matching nonce and swap.
    // Instead, hold Confirm back until the player acknowledges the new offer.
    const confirmOnScreen = !!trade && trade.status === 'countered' && trade.lastUpdatedBy !== selfUsername;
    if (!confirmOnScreen) {
      // Nothing to gate while Confirm is off screen — e.g. this player's own
      // counter landed. Reset so the partner's next counter starts clean.
      this.tradeAwaitingReview = false;
      this.tradeNotice = null;
    } else if (trade && this.tradeConfirmArmed
      && this.tradeConfirmNonce !== null && trade.nonce !== this.tradeConfirmNonce) {
      this.tradeAwaitingReview = true;
      this.tradeNotice = 'Their offer changed while you were looking at it. Check the new offer, then confirm.';
    }
    this.tradeConfirmArmed = confirmOnScreen && !this.tradeAwaitingReview;
    // Bind confirm to the offer version on screen right now.
    this.tradeConfirmNonce = trade?.nonce ?? null;

    // The frozen snapshot, not live state, so a tick can't move items out from under
    // the selection. The server validates the offer at submission (issue #342).
    const inventory = this.tradeInventorySnapshot ?? {};

    // Skip the re-render entirely when nothing the user can see has changed.
    // Without this, every server tick wipes innerHTML and resets scroll, focus,
    // etc., even when the active trade and the local selection are identical.
    const renderKey = this.computeTradeRenderKey(trade);
    if (renderKey === this.lastTradeRenderKey) return;
    this.lastTradeRenderKey = renderKey;

    // If a trade was being viewed but is now gone (cancelled/confirmed), close.
    if (this.tradeActiveId && !trade) {
      this.dismissTradeModal();
      return;
    }

    // If no trade and no target (somehow), close.
    if (!trade && !this.tradeTargetUsername) {
      this.dismissTradeModal();
      return;
    }

    const targetUsername = trade
      ? (trade.initiator.username === selfUsername
        ? (trade.target?.username ?? '')
        : trade.initiator.username)
      : (this.tradeTargetUsername ?? '');

    const isSelfInitiator = trade ? trade.initiator.username === selfUsername : true;
    const [mine, theirs] = trade ? (isSelfInitiator ? [trade.initiator, trade.target] : [trade.target, trade.initiator]) : [null, null];
    const myOffer = mine?.items ?? [];
    const theirOffer = theirs?.items ?? [];
    this.tradeConfirmGold = { give: mine?.gold ?? 0, get: theirs?.gold ?? 0 };
    const waitingOnMe = trade ? trade.lastUpdatedBy !== selfUsername : false;

    const name = this.escapeHtml(targetUsername);
    const theirLabel = `${name}'s offer`;
    const goldPicked = Math.min(this.tradeGold.typed, this.tradeGoldAvailable());
    const picker = this.goldInputHtml(this.tradeGoldAvailable(), goldPicked)
      + this.itemPickerHtml('trade', inventory, this.tradeSelectedItems, 'No tradeable items in your inventory');
    const myCard = this.offerCardHtml(myOffer, 'Your offer', mine?.gold);
    const selItems: TradeOfferItem[] = Array.from(this.tradeSelectedItems.entries())
      .map(([itemId, quantity]) => ({ itemId, quantity }));
    const offers = (first: string, second: string, vs = true): string =>
      `<div class="trade-offers">${first}${vs ? '<div class="trade-vs">⇄</div>' : ''}${second}</div>`;
    const sendBtn = (label: string): string =>
      `<button type="button" class="social-action-btn add-friend trade-send-btn"${selItems.length > 0 || goldPicked > 0 ? '' : ' disabled'}>${label}${this.selectionSuffix(this.tradeSelectedItems)}</button>`;
    const cancelBtn = (label: string): string =>
      `<button type="button" class="social-action-btn trade-modal-cancel-btn">${label}</button>`;

    let body: string;
    let actions: string;
    if (!trade) {
      body = `
        ${this.offerCardHtml(selItems, 'Your offer', goldPicked)}
        <div class="trade-picker-label">Select gold and items to offer</div>
        ${picker}`;
      actions = sendBtn('Send Trade');
    } else if (trade.status === 'countered' && waitingOnMe) {
      body = `
        ${offers(myCard, this.offerCardHtml(theirOffer, theirLabel, theirs?.gold))}
        <div class="trade-status">${name} updated their offer. Confirm to accept, or counter with a new offer.</div>
        <div class="trade-picker-label">Counter with</div>
        ${picker}`;
      actions = `
        ${this.tradeAwaitingReview
          ? '<button type="button" class="social-action-btn trade-primary-btn trade-modal-review-btn">Review Updated Offer</button>'
          : '<button type="button" class="social-action-btn add-friend trade-primary-btn trade-modal-confirm-btn">Confirm Trade</button>'}
        ${sendBtn('Counter')}
        ${cancelBtn('Cancel Trade')}`;
    } else if (trade.status === 'countered') {
      body = `
        ${offers(myCard, this.offerCardHtml(theirOffer, theirLabel, theirs?.gold))}
        <div class="trade-status">Waiting for ${name} to confirm or counter...</div>
        <div class="trade-picker-label">Update your offer</div>
        ${picker}`;
      actions = `${sendBtn('Update Offer')}${cancelBtn('Cancel Trade')}`;
    } else if (waitingOnMe) {
      body = `
        ${offers(this.offerCardHtml(theirOffer, `${name} offers`, theirs?.gold), this.offerCardHtml(selItems, 'Your counter', goldPicked), false)}
        <div class="trade-picker-label">Select gold and items to counter with</div>
        ${picker}`;
      actions = `${sendBtn('Send Back')}${cancelBtn('Decline')}`;
    } else {
      body = `
        ${offers(myCard, this.offerCardHtml([], theirLabel), false)}
        <div class="trade-status">Waiting for ${name} to respond...</div>
        <div class="trade-picker-label">Update your offer</div>
        ${picker}`;
      actions = `${sendBtn('Update Offer')}${cancelBtn('Cancel Trade')}`;
    }

    const notice = this.tradeNotice ? `<div class="trade-notice">${this.escapeHtml(this.tradeNotice)}</div>` : '';
    this.paintSheetModal(modal, `Trade with ${name}`, 'trade-modal-close-btn', `${notice}${body}`, actions, !wasAwaitingReview && this.tradeAwaitingReview);
  }

  /** Header, scrolling body, sticky actions. A repaint keeps the body's scroll, so a quantity tap doesn't jump the list. */
  private paintSheetModal(modal: Element, titleHtml: string, closeClass: string, bodyHtml: string, actionsHtml: string, scrollToTop = false): void {
    const scrollTop = modal.querySelector('.trade-modal-body')?.scrollTop ?? 0;
    const typingIn = modal.querySelector<HTMLInputElement>('.trade-gold-input');
    const caret = typingIn && document.activeElement === typingIn ? typingIn.selectionStart ?? typingIn.value.length : null;
    setHtml(modal, `
      <div class="trade-modal-header">
        <span class="trade-modal-title">${titleHtml}</span>
        <button type="button" class="social-modal-close ${closeClass}" aria-label="Close">✕</button>
      </div>
      <div class="trade-modal-body">${bodyHtml}</div>
      <div class="trade-actions">${actionsHtml}</div>
    `);
    const body = modal.querySelector('.trade-modal-body');
    if (caret !== null) {
      const input = modal.querySelector<HTMLInputElement>('.trade-gold-input');
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(caret, caret);
    }
    if (body) body.scrollTop = scrollToTop ? 0 : scrollTop;
  }

  private selectionSuffix(selection: Map<string, number>): string {
    let total = 0;
    for (const quantity of selection.values()) total += quantity;
    return total > 0 ? ` (${total})` : '';
  }

  private tradeItemIcon(itemId: string, def: ItemDefinition | undefined): string {
    return def ? renderItemIcon(itemId, def, { extraClass: 'trade-item-icon' }) : '';
  }

  private offerCardHtml(items: TradeOfferItem[], labelHtml: string, gold = 0): string {
    if (items.length === 0 && gold === 0) {
      return `<div class="trade-item-card trade-item-empty">
        <div class="trade-item-label">${labelHtml}</div>
        <div class="trade-item-none">Nothing yet</div>
      </div>`;
    }
    const itemDefs = this.lastState?.itemDefinitions ?? {};
    const skillDefs = this.worldCache.getSkillContent().skills;
    const rows = items.map(({ itemId, quantity }) => {
      const def = itemDefs[itemId];
      const color = def ? (RARITY_COLORS[def.rarity] ?? '#e8e8e8') : '#e8e8e8';
      const effect = def ? getItemEffectText(def, skillDefs) : '';
      return `<div class="trade-offer-row">
        ${this.tradeItemIcon(itemId, def)}
        <div class="trade-offer-text">
          <span class="trade-offer-name" style="color:${color}">${this.escapeHtml(def?.name ?? itemId)}</span>
          <span class="trade-offer-qty">×${quantity}</span>
          ${effect ? `<span class="trade-offer-effect">${this.escapeHtml(effect)}</span>` : ''}
        </div>
      </div>`;
    }).join('');
    const goldRow = gold > 0
      ? `<div class="trade-offer-row trade-offer-gold"><div class="trade-offer-text"><span class="trade-offer-name trade-gold">${gold.toLocaleString()} gold</span></div></div>`
      : '';
    return `<div class="trade-item-card"><div class="trade-item-label">${labelHtml}</div>${goldRow}${rows}</div>`;
  }

  private itemPickerHtml(kind: 'trade' | 'gift', inventory: Record<string, number>, selection: Map<string, number>, emptyText: string): string {
    const itemDefs = this.lastState?.itemDefinitions ?? {};
    const skillDefs = this.worldCache.getSkillContent().skills;
    const questKept = new Set(this.lastState?.character?.questKeptItemIds ?? []);
    const ids = listUnequippedEntries(inventory).map(([id]) => id).filter(id => !questKept.has(id)).sort((a, b) => {
      const rarity = (RARITY_ORDER[itemDefs[a]?.rarity ?? ''] ?? 99) - (RARITY_ORDER[itemDefs[b]?.rarity ?? ''] ?? 99);
      return rarity !== 0 ? rarity : (itemDefs[a]?.name ?? a).localeCompare(itemDefs[b]?.name ?? b);
    });
    if (ids.length === 0) {
      return `<div class="trade-picker-list"><div class="trade-empty">${emptyText}</div></div>`;
    }
    const rows = ids.map(id => {
      const def = itemDefs[id];
      const color = def ? (RARITY_COLORS[def.rarity] ?? '#e8e8e8') : '#e8e8e8';
      const owned = inventory[id] ?? 0;
      const selected = selection.get(id) ?? 0;
      const effect = def ? getItemEffectText(def, skillDefs) : '';
      const itemAttr = `data-item-id="${this.escapeHtml(id)}"`;
      return `<div class="trade-picker-row${selected > 0 ? ' selected' : ''}">
        ${this.tradeItemIcon(id, def)}
        <div class="trade-picker-info">
          <span class="trade-item-name" style="color:${color}">${this.escapeHtml(def?.name ?? id)}</span>
          ${effect ? `<span class="trade-item-effect-small">${this.escapeHtml(effect)}</span>` : ''}
          <span class="trade-item-count">You have ${owned}</span>
        </div>
        <div class="trade-picker-qty">
          <button type="button" class="${kind}-qty-dec" ${itemAttr} aria-label="One less"${selected === 0 ? ' disabled' : ''}>−</button>
          <span class="trade-qty-val">${selected}</span>
          <button type="button" class="${kind}-qty-inc" ${itemAttr} aria-label="One more"${selected >= owned ? ' disabled' : ''}>+</button>
        </div>
      </div>`;
    }).join('');
    return `<div class="trade-picker-list">${rows}</div>`;
  }

  /**
   * Fingerprint of the trade state + local selection. Used to skip the
   * tick-driven re-render when nothing has actually changed.
   */
  private computeTradeRenderKey(trade: TradeState | null): string {
    const selStr = Array.from(this.tradeSelectedItems.entries())
      .map(([id, qty]) => `${id}:${qty}`)
      .sort()
      .join(',');
    const noticeStr = `${this.tradeNotice ?? ''}|${this.tradeAwaitingReview ? 'review' : ''}`;
    if (!trade) {
      return `new|${this.tradeTargetUsername ?? ''}|${selStr}|${this.tradeGold.shown}|${noticeStr}`;
    }
    const offerStr = (items: TradeOfferItem[]): string =>
      items.map(i => `${i.itemId}:${i.quantity}`).sort().join(',');
    return [
      trade.id,
      trade.status,
      trade.lastUpdatedBy,
      // Rotates on every offer change, so a stale paint can never be skipped.
      trade.nonce,
      offerStr(trade.initiator.items),
      offerStr(trade.target?.items ?? []),
      trade.initiator.gold ?? 0,
      trade.target?.gold ?? 0,
      selStr,
      this.tradeGold.shown,
      noticeStr,
    ].join('|');
  }

  dismissTradeModal(): void {
    this.unsubTradeModal?.();
    this.unsubTradeModal = undefined;
    if (this.tradeModalEl) {
      release(this.tradeModalEl);
      this.tradeModalEl.remove();
      this.tradeModalEl = null;
    }
    this.tradeSelectedItems = new Map();
    this.tradeGold = NO_GOLD;
    this.tradeActiveId = null;
    this.tradeTargetUsername = null;
    this.tradeInventorySnapshot = null;
    this.lastTradeRenderKey = '';
    this.tradeConfirmNonce = null;
    this.tradeNotice = null;
    this.tradeAwaitingReview = false;
    this.tradeConfirmArmed = false;
  }

  // ── Gift Modal ────────────────────────────────────────────────

  openGiftModal(targetUsername: string): void {
    this.giftTargetUsername = targetUsername;
    this.giftSelectedItems = new Map();
    this.giftGold = NO_GOLD;
    this.renderGiftModal();
  }

  private renderGiftModal(): void {
    if (this.giftModalEl) {
      this.giftModalEl.remove();
      this.giftModalEl = null;
    }
    const overlay = document.createElement('div');
    overlay.className = 'trade-modal-overlay';
    const modal = document.createElement('div');
    modal.className = 'trade-modal';
    modal.setAttribute('aria-label', 'Gift');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    overlay.appendChild(modal);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { this.dismissGiftModal(); return; }
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;

      if (btn.matches('.gift-close-btn')) { this.dismissGiftModal(); return; }

      if (btn.matches('.gift-qty-inc, .gift-qty-dec')) {
        const delta = btn.matches('.gift-qty-inc') ? 1 : -1;
        if (this.stepQuantity(this.giftSelectedItems, btn.getAttribute('data-item-id'), delta, this.lastState?.character?.inventory ?? {})) {
          this.updateGiftModal();
        }
        return;
      }

      if (btn.matches('.gift-send-btn')) {
        if (!this.giftTargetUsername) return;
        const target = this.giftTargetUsername;
        // Send each item entry as its own gift so the mailbox has separate stacks.
        for (const [itemId, quantity] of this.giftSelectedItems) {
          this.gameClient.sendGift(target, itemId, quantity);
        }
        if (this.giftGold.typed > 0) this.gameClient.sendGoldGift(target, this.giftGold.typed);
        this.dismissGiftModal();
        return;
      }
    });
    this.wireGoldInput(overlay, {
      available: () => this.lastState?.character?.gold ?? 0,
      get: () => this.giftGold,
      set: (gold) => { this.giftGold = gold; },
      hasItems: () => this.giftSelectedItems.size > 0,
      send: '.gift-send-btn',
      repaint: () => this.updateGiftModal(),
    });

    document.body.appendChild(overlay);
    this.giftModalEl = overlay;
    bringToFront(overlay, () => this.dismissGiftModal(), { view: 'gift' });
    wireFocusOnInteract(overlay);
    this.updateGiftModal();
  }

  private updateGiftModal(): void {
    const overlay = this.giftModalEl;
    if (!overlay) return;
    const modal = overlay.querySelector('.trade-modal');
    if (!modal) return;

    const inventory = this.lastState?.character?.inventory ?? {};
    const target = this.giftTargetUsername ?? '';
    const selItems: TradeOfferItem[] = Array.from(this.giftSelectedItems.entries())
      .map(([itemId, quantity]) => ({ itemId, quantity }));

    const purse = this.lastState?.character?.gold ?? 0;
    const gold = Math.min(this.giftGold.typed, purse);
    const summary = selItems.length === 0 && gold === 0
      ? '<div class="trade-item-card trade-item-empty"><div class="trade-item-none">Nothing selected</div></div>'
      : this.offerCardHtml(selItems, 'You will gift', gold);

    this.paintSheetModal(modal, `Send gift to ${this.escapeHtml(target)}`, 'gift-close-btn', `
      <div class="trade-status">Gifts arrive in their mailbox. They can accept or decline; declined gifts return to your mailbox, and so do gifts left there for ${GIFT_EXPIRY_MS / DAY_MS} days.</div>
      ${summary}
      <div class="trade-picker-label">Select gold and items to gift</div>
      ${this.goldInputHtml(purse, gold)}
      ${this.itemPickerHtml('gift', inventory, this.giftSelectedItems, 'No giftable items in your inventory')}
    `, `<button type="button" class="social-action-btn add-friend gift-send-btn"${selItems.length > 0 || gold > 0 ? '' : ' disabled'}>Send Gift${this.selectionSuffix(this.giftSelectedItems)}</button>`);
  }

  dismissGiftModal(): void {
    if (this.giftModalEl) {
      release(this.giftModalEl);
      this.giftModalEl.remove();
      this.giftModalEl = null;
    }
    this.giftTargetUsername = null;
    this.giftSelectedItems = new Map();
    this.giftGold = NO_GOLD;
  }

  private escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ── Party grid repositioning ──────────────────────────────

  /** Flash a party grid cell red to indicate it's occupied. */
  private flashGridCell(cell: HTMLElement): void {
    cell.classList.remove('grid-flash-red');
    void cell.offsetWidth;
    cell.classList.add('grid-flash-red');
    cell.addEventListener('animationend', () => {
      cell.classList.remove('grid-flash-red');
    }, { once: true });
  }

  /** Pick a henchman up for tap-to-move, or put down whatever is held (null). */
  private setGridPickedUp(instanceId: string | null): void {
    this.gridPickedUpHenchmanId = instanceId;
    this.paintGridPickedUp();
  }

  private paintGridPickedUp(): void {
    for (const cell of this.panelContainer.querySelectorAll<HTMLElement>('.social-party-cell[data-henchman-instance]')) {
      const held = cell.getAttribute('data-henchman-instance') === this.gridPickedUpHenchmanId;
      cell.classList.toggle('grid-picked-up', held);
    }
  }

  /** Animate a cell tilting and sliding toward targetPos — the current player's, or a henchman's when named. */
  private animateGridMove(targetPos: number, henchmanInstanceId?: string | null): void {
    const party = this.lastSocial?.party;
    if (!party) return;
    let srcPos: number | undefined;
    if (henchmanInstanceId) {
      srcPos = (party.henchmen ?? []).find(h => h.instanceId === henchmanInstanceId)?.gridPosition;
    } else {
      const selfUsername = this.lastState?.username;
      if (!selfUsername) return;
      srcPos = party.members.find(m => m.username === selfUsername)?.gridPosition;
    }
    if (srcPos === undefined) return;

    const grid = this.panelContainer.querySelector('.social-party-grid');
    if (!grid) return;
    const sourceCell = grid.querySelector(`.social-party-cell[data-pos="${srcPos}"]`) as HTMLElement | null;
    const targetCell = grid.querySelector(`.social-party-cell[data-pos="${targetPos}"]`) as HTMLElement | null;
    if (!sourceCell || !targetCell) return;

    // Use actual bounding rects for precise pixel offset
    const srcRect = sourceCell.getBoundingClientRect();
    const dstRect = targetCell.getBoundingClientRect();
    const dx = dstRect.left - srcRect.left;
    const dy = dstRect.top - srcRect.top;

    const colSteps = srcRect.width > 0 ? Math.round(dx / srcRect.width) : 0;
    const rowSteps = srcRect.height > 0 ? Math.round(dy / srcRect.height) : 0;
    const tiltDeg = colSteps * 8 + rowSteps * 4;

    sourceCell.style.setProperty('--tilt', `${tiltDeg}deg`);
    sourceCell.style.setProperty('--move-x', `${dx}px`);
    sourceCell.style.setProperty('--move-y', `${dy}px`);

    this.gridAnimating = true;
    void sourceCell.offsetWidth;
    sourceCell.classList.add('grid-move-anim');

    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(fallback);
      this.gridMoveFinish = null;
      sourceCell.classList.remove('grid-move-anim');
      sourceCell.style.removeProperty('--tilt');
      sourceCell.style.removeProperty('--move-x');
      sourceCell.style.removeProperty('--move-y');
      this.swapGridCells(sourceCell, targetCell);
      this.gridAnimating = false;
      this.scheduleGridResync();
    };
    // animationend never fires if the cell leaves the DOM mid-move, which would freeze the panel.
    const fallback = setTimeout(finish, GRID_MOVE_MS + 120);
    sourceCell.addEventListener('animationend', finish, { once: true });
    this.gridMoveFinish = finish;
  }

  /** Shows the move immediately, ahead of the server's answer. */
  private swapGridCells(a: HTMLElement, b: HTMLElement): void {
    const aHtml = a.innerHTML;
    const aLabel = a.getAttribute('aria-label') ?? '';
    const bLabel = b.getAttribute('aria-label') ?? '';
    const aFlags = { occupied: a.classList.contains('occupied'), self: a.classList.contains('self') };
    const aHench = a.getAttribute('data-henchman-instance');
    const bHench = b.getAttribute('data-henchman-instance');
    a.innerHTML = b.innerHTML;
    a.classList.toggle('occupied', b.classList.contains('occupied'));
    a.classList.toggle('self', b.classList.contains('self'));
    a.setAttribute('aria-label', bLabel);
    b.innerHTML = aHtml;
    b.classList.toggle('occupied', aFlags.occupied);
    b.classList.toggle('self', aFlags.self);
    b.setAttribute('aria-label', aLabel);
    if (bHench) a.setAttribute('data-henchman-instance', bHench);
    else a.removeAttribute('data-henchman-instance');
    if (aHench) b.setAttribute('data-henchman-instance', aHench);
    else b.removeAttribute('data-henchman-instance');
  }

  /** A refused move produces no state change, so nothing else would undo the optimistic swap. */
  private scheduleGridResync(): void {
    this.gridOptimistic = true;
    clearTimeout(this.gridResyncTimer);
    this.gridResyncTimer = setTimeout(() => {
      if (!this.gridOptimistic || !this.isActive || this.activeTab !== 'party' || this.gridDragging) return;
      deferWhilePressed(this.panelContainer, () => this.renderPartyPanel());
    }, GRID_RESYNC_MS);
  }

  private onGridDragStart(e: MouseEvent | TouchEvent): void {
    if (this.gridDragging || ('button' in e && e.button !== 0)) return;
    const target = (e.target as HTMLElement).closest('.social-party-cell.occupied[data-pos]') as HTMLElement | null;
    if (!target) return;

    const pos = parseInt(target.getAttribute('data-pos')!, 10);
    const party = this.lastSocial?.party;
    const selfUsername = this.lastState?.username;
    if (!party || !selfUsername) return;

    const member = party.members.find(m => m.gridPosition === pos);
    if (member && member.username !== selfUsername) return;
    const henchman = member ? undefined : (party.henchmen ?? []).find(h => h.gridPosition === pos);
    if (!member && !henchman) return;
    if (henchman && !this.canManageHenchmen) return;

    e.preventDefault();
    this.gridDragging = true;
    this.gridDragSourcePos = pos;
    this.gridDragHenchmanId = henchman?.instanceId ?? null;

    const ghost = document.createElement('div');
    ghost.className = 'party-drag-ghost';
    ghost.innerHTML = henchman
      ? `${this.henchmanPortrait(henchman)} ${this.henchmanName(henchman)}`
      : `${this.classIcon(this.getPlayerClassName(selfUsername))} ${this.escapeHtml(selfUsername)}`;
    document.body.appendChild(ghost);
    this.gridDragGhost = ghost;
    this.moveGridGhost(this.getPointerXY(e));

    document.addEventListener('mousemove', this.onDocumentDragMove);
    document.addEventListener('touchmove', this.onDocumentDragMove, { passive: false });
    document.addEventListener('mouseup', this.onDocumentDragEnd);
    document.addEventListener('touchend', this.onDocumentDragEnd);
    document.addEventListener('touchcancel', this.onDocumentDragCancel);
  }

  private moveGridGhost(point: { clientX: number; clientY: number }): void {
    if (this.gridDragGhost) this.gridDragGhost.style.transform = `translate(${point.clientX - 20}px, ${point.clientY - 16}px)`;
  }

  private onGridDragMove(e: MouseEvent | TouchEvent): void {
    if (!this.gridDragging || !this.gridDragGhost) return;
    e.preventDefault();
    const point = this.getPointerXY(e);
    this.moveGridGhost(point);

    const under = document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.social-party-cell[data-pos]') ?? null;
    const hover = under && parseInt(under.getAttribute('data-pos')!, 10) !== this.gridDragSourcePos ? under : null;
    if (hover === this.gridDragHoverCell) return;
    this.gridDragHoverCell?.classList.remove('drag-hover-green', 'drag-hover-red');
    this.gridDragHoverCell = hover;
    hover?.classList.add(hover.classList.contains('occupied') ? 'drag-hover-red' : 'drag-hover-green');
  }

  /** Clears drag state and its document listeners. Safe to call when no drag is running. */
  private cancelGridDrag(): void {
    if (!this.gridDragging) return;
    this.gridDragging = false;
    this.gridDragHenchmanId = null;
    this.gridDragSourcePos = null;
    this.gridDragGhost?.remove();
    this.gridDragGhost = null;
    this.gridDragHoverCell?.classList.remove('drag-hover-green', 'drag-hover-red');
    this.gridDragHoverCell = null;
    document.removeEventListener('mousemove', this.onDocumentDragMove);
    document.removeEventListener('touchmove', this.onDocumentDragMove);
    document.removeEventListener('mouseup', this.onDocumentDragEnd);
    document.removeEventListener('touchend', this.onDocumentDragEnd);
    document.removeEventListener('touchcancel', this.onDocumentDragCancel);
  }

  private onGridDragEnd(e: MouseEvent | TouchEvent): void {
    if (!this.gridDragging) return;
    const draggedHenchmanId = this.gridDragHenchmanId;
    const sourcePos = this.gridDragSourcePos;
    const { clientX, clientY } = this.getPointerXY(e);
    this.cancelGridDrag();

    const cell = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.social-party-cell[data-pos]');
    if (!cell) return;
    const pos = parseInt(cell.getAttribute('data-pos')!, 10);
    if (isNaN(pos)) return;

    if (pos === sourcePos) {
      // Tap handled here, not in the click handler: onGridDragStart's preventDefault eats the synthetic touch click.
      this.setGridPickedUp(draggedHenchmanId && draggedHenchmanId !== this.gridPickedUpHenchmanId ? draggedHenchmanId : null);
    } else if (cell.classList.contains('occupied')) {
      this.flashGridCell(cell);
    } else {
      this.setGridPickedUp(null);
      this.animateGridMove(pos, draggedHenchmanId);
      this.gameClient.sendSetPartyGridPosition(pos, draggedHenchmanId ?? undefined);
    }
  }

  private getPointerXY(e: MouseEvent | TouchEvent): { clientX: number; clientY: number } {
    if ('touches' in e) {
      const t = e.changedTouches?.[0] ?? e.touches?.[0];
      return t ? { clientX: t.clientX, clientY: t.clientY } : { clientX: 0, clientY: 0 };
    }
    return { clientX: (e as MouseEvent).clientX, clientY: (e as MouseEvent).clientY };
  }

  // ── Player Profile Modal ─────────────────────────────

  private showPlayerProfile(username: string): void {
    this.gameClient.sendViewPlayer(username);

    const unsub = this.gameClient.onPlayerProfile((profile) => {
      if (profile.username !== username) return;
      unsub();
      this.renderPlayerProfileModal(profile);
    });
  }

  /** Go to the player's room; off with the reason when the party can't. */
  private profileGoToHtml(profile: PlayerProfileMessage): string {
    const goTo = profile.goTo;
    if (!goTo || profile.away) return '';
    const who = this.escapeHtml(profile.username);
    if (goTo.heading) {
      return `<div class="profile-goto"><button type="button" class="social-action-btn profile-goto-btn">Stop going to ${who}</button></div>`;
    }
    const note = goTo.blocked
      ? `<div class="profile-goto-note"><span aria-hidden="true">🔒</span> ${this.escapeHtml(goTo.blocked)}</div>`
      : '';
    return `<div class="profile-goto"><button type="button" class="social-action-btn add-friend profile-goto-btn"${goTo.blocked ? ' disabled' : ''}>`
      + `<span aria-hidden="true">🧭</span> Go to ${who}</button>${note}</div>`;
  }

  private profilePlaceHtml(profile: PlayerProfileMessage): string {
    const from = profile.visitingFrom === undefined ? '' : `<div class="profile-place">🌐 ${this.escapeHtml(t('worlds.visitingFrom', { world: profile.visitingFrom }))}</div>`;
    const place = profile.place ? `📍 ${placeText(profile.place)}` : profile.away ? t('worlds.away') : '';
    return from + (place ? `<div class="profile-place">${this.escapeHtml(place)}</div>` : '');
  }

  private profileApplyHtml(profile: PlayerProfileMessage): string {
    return profile.guildApply ? `<div class="profile-goto"><button type="button" class="social-action-btn add-friend profile-goto-btn profile-apply-btn"${guestOff('guild')}></button></div>` : '';
  }

  /** Returns what stops it following the application. */
  private wireProfileApply(modal: HTMLElement, profile: PlayerProfileMessage): () => void {
    const btn = modal.querySelector<HTMLButtonElement>('.profile-apply-btn');
    const guildApply = profile.guildApply;
    if (!btn || !guildApply) return () => {};
    let sending = false;
    const paint = (): void => {
      const social = this.gameClient.lastState?.social;
      const applied = (social?.ownGuildApplications ?? []).some(a => a.guildId === guildApply.guildId);
      btn.textContent = applied ? 'Application sent' : guildApply.full ? 'This guild is full' : sending ? 'Sending…' : 'Apply to this guild';
      btn.disabled = applied || !!guildApply.full || sending || !!social?.guild;
    };
    btn.addEventListener('click', () => {
      sending = this.gameClient.sendApplyGuild(guildApply.guildId);
      paint();
    });
    paint();
    const settle = (): void => {
      sending = false;
      paint();
    };
    const unsubscribeState = this.gameClient.subscribe(settle);
    const unsubscribeErrors = this.gameClient.onServerError((_message, code) => {
      if (code === 'guild_refused') settle();
    });
    return () => {
      unsubscribeState();
      unsubscribeErrors();
    };
  }

  private renderPlayerProfileModal(profile: PlayerProfileMessage): void {
    // Dismiss any existing profile modal
    const existing = document.querySelector('.player-profile-overlay') as HTMLElement | null;
    if (existing) {
      this.stopProfileApply();
      release(existing);
      existing.remove();
    }

    const overlay = document.createElement('div');
    overlay.className = 'player-profile-overlay';

    const modal = document.createElement('div');
    modal.className = 'player-profile-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `${profile.username}'s profile`);
    modal.setAttribute('aria-modal', 'true');
    overlay.appendChild(modal);

    const dismiss = (): void => {
      this.stopProfileApply();
      release(overlay);
      overlay.remove();
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) dismiss();
    });

    const icon = classIconHtml(profile.className);

    // Equipment section
    // Mainhand/offhand sit at the bottom of their respective columns now —
    // no separate bottom row. A small CSS gap separates them visually.
    const LEFT_SLOTS = ['head', 'shoulders', 'chest', 'gloves', 'foot', 'mainhand'];
    const RIGHT_SLOTS = ['back', 'necklace', 'bracers', 'ring', 'relic', 'offhand'];

    const renderProfileSlot = (slot: string) => {
      const itemId = profile.equipment[slot];
      const def = itemId ? profile.itemDefinitions[itemId] : null;
      const dataAttrs: Record<string, string> = { slot, 'item-id': itemId ?? '' };
      if (def && itemId) {
        return renderItemIcon(itemId, def, {
          showSlotIcon: true,
          slotOverride: slot,
          extraClass: 'profile-slot-square',
          dataAttrs,
          named: true,
        });
      }
      return renderEmptySlotIcon(slot, {
        extraClass: 'profile-slot-square',
        dataAttrs,
      });
    };

    const leftSlotsHtml = LEFT_SLOTS.map(renderProfileSlot).join('');
    const rightSlotsHtml = RIGHT_SLOTS.map(renderProfileSlot).join('');

    const portraitHtml = renderAssetImg('class', profile.className, {
      label: profile.className,
      width: 360,
      height: 440,
      className: 'profile-portrait-img',
      alt: `${profile.className} portrait`,
      glyph: CLASS_GLYPHS[profile.className],
    });

    const setLook = activeSetLook(profile.equipment, profile.setDefinitions ?? {}, profile.className);
    const equipHtml = `
      <div class="profile-equip-panel">
        <div class="profile-equip-col profile-equip-left">${leftSlotsHtml}</div>
        <div class="profile-equip-figure profile-portrait"${dyeAttrs(profile.look)}>${setLookHtml(setLook)}${portraitHtml}${companionHtml(profile.look)}</div>
        <div class="profile-equip-col profile-equip-right">${rightSlotsHtml}</div>
      </div>
      ${wornNamesHtml(profile.wornNames)}${setLookWordsHtml(setLook)}`;


    // Skills section — slots come from the PROFILE player's class schedule;
    // skills resolve via the cross-class catalog so any player renders.
    const skillHtml = this.worldCache.getSlotSchedule(profile.className).map((slot, i) => {
      const skillId = profile.skillLoadout.equippedSkills[i];
      const skill = skillId ? this.worldCache.getSkill(skillId) : null;
      const isUnlocked = profile.level >= slot.unlocksAtLevel;
      if (!isUnlocked) {
        return `<div class="profile-skill-slot locked">
          <span class="profile-skill-type">${slot.type}</span>
          <span class="profile-skill-name">Locked (Lv ${slot.unlocksAtLevel})</span>
        </div>`;
      }
      if (!skill) {
        return `<div class="profile-skill-slot empty">
          <span class="profile-skill-type">${slot.type}</span>
          <span class="profile-skill-name">Empty</span>
        </div>`;
      }
      return `<div class="profile-skill-slot ${skill.type}">
        <span class="profile-skill-type">${skill.type}</span>
        <span class="profile-skill-name">${this.escapeHtml(skill.name)}</span>
        ${renderSkillCardMeta(skill, profile.className)}
      </div>`;
    }).join('');
    const attack = classAttackSkill(profile.className, this.worldCache.getSkillContent().skills);
    const attackHtml = attack
      ? `<div class="profile-skill-slot attack">
        <span class="profile-skill-type">Always on</span>
        <span class="profile-skill-name">${this.escapeHtml(attack.name)}</span>
        ${renderSkillCardMeta(attack, profile.className)}
      </div>`
      : '';

    // Party members section
    const partyHtml = profile.partyMembers.length > 1
      ? profile.partyMembers.map(m => {
        const memberIcon = classIconHtml(m.className);
        const lvl = m.level ? ` Lv ${m.level}` : '';
        return `<div class="profile-party-member">${memberIcon} ${this.escapeHtml(m.username)}${guildTagHtml(guildTagOf(this.gameClient.lastState?.social, m.username))}${lvl}</div>`;
      }).join('')
      : '<div class="profile-empty">Solo</div>';

    modal.innerHTML = `
      <div class="profile-header">
        <span class="profile-class-icon">${icon}</span>
        <span class="profile-name">${playerNameHtml(profile.username)}${lookBadgeHtml(profile.look)}</span>
        <span class="profile-level">Lv ${profile.level}</span>
        <button type="button" class="social-modal-close profile-close-btn" aria-label="Close">✕</button>
      </div>
      <div class="player-profile-body" tabindex="0" role="group" aria-label="Profile">
        ${lookTitleHtml(profile.look)}
        <div class="profile-class">${this.escapeHtml(profile.className)} ${playerBadgesHtml(profile)}</div>
        <div class="profile-guild">${profile.guildName ? `${this.escapeHtml(profile.guildName)}${guildTagHtml(profile.guildTag)}${profile.guildLevel === undefined ? '' : ` · Guild level ${profile.guildLevel}`}` : 'No Guild'}</div>
        ${this.profileApplyHtml(profile)}
        ${this.profilePlaceHtml(profile)}
        ${this.profileGoToHtml(profile)}
        ${profileHomeHtml(profile)}
        <div class="profile-section-label">Equipment</div>
        ${equipHtml}
        <div class="profile-section-label">Skills</div>
        <div class="profile-skills">${attackHtml}${skillHtml}</div>
        <div class="profile-section-label">Party</div>
        <div class="profile-party">${partyHtml}</div>
      </div>
    `;

    modal.querySelector('.profile-close-btn')!.addEventListener('click', dismiss);
    this.stopProfileApply = this.wireProfileApply(modal, profile);
    modal.querySelector('.profile-goto-btn:not(.profile-apply-btn, .profile-home-btn)')?.addEventListener('click', () => {
      const sent = profile.goTo?.heading ? this.gameClient.sendStopTravel() : this.gameClient.sendGoToPlayer(profile.username);
      if (sent) dismiss();
    });

    modal.querySelector('.profile-home-btn')?.addEventListener('click', () => {
      dismiss();
      if (profile.home?.here) void openHomes(this.gameClient, { visit: profile.username, showRoom: this.openRoom });
      else if (profile.home?.roomId) this.openRoom?.(profile.home.roomId);
    });

    // Wire equipment square clicks to show read-only item popup
    const setDefs = profile.setDefinitions ?? {};
    const equippedItemIds = getEquippedItemIds(profile.equipment);
    const profileClassName = profile.className;

    for (const el of modal.querySelectorAll('.profile-slot-square')) {
      el.addEventListener('click', () => {
        const itemId = el.getAttribute('data-item-id');
        if (!itemId) return;
        const def = profile.itemDefinitions[itemId];
        if (!def) return;
        this.showProfileItemPopup(def, profile.itemDefinitions, setDefs, equippedItemIds, profileClassName, el as HTMLElement);
      });
    }

    document.body.appendChild(overlay);
    bringToFront(overlay, dismiss, { view: 'player_profile' });
    wireFocusOnInteract(overlay);
  }

  private showProfileItemPopup(
    def: ItemDefinition,
    itemDefs: Record<string, ItemDefinition>,
    setDefs: Record<string, SetDefinition>,
    equippedItemIds: Set<string>,
    profileClassName: string,
    _anchor: HTMLElement,
  ): void {
    // Remove any existing popup
    const previous = document.querySelector<HTMLElement>('.profile-item-popup-overlay');
    if (previous) {
      release(previous);
      previous.remove();
    }

    const popupContent = renderItemPopupContent(def, {
      itemDefs,
      setDefs,
      ownedItemIds: equippedItemIds,
      equippedItemIds,
      className: profileClassName,
      skills: this.worldCache.getSkillContent().skills,
      actionsHtml: '<button class="profile-item-close-btn">Close</button>',
    });

    const overlay = document.createElement('div');
    overlay.className = 'profile-item-popup-overlay item-popup-overlay';
    overlay.innerHTML = `<div class="item-popup" role="dialog" aria-modal="true" aria-label="${this.escapeHtml(def.name)}">${popupContent}</div>`;

    const dismiss = () => { release(overlay); overlay.remove(); };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) dismiss(); });
    overlay.querySelector('.profile-item-close-btn')!.addEventListener('click', dismiss);

    document.body.appendChild(overlay);
    bringToFront(overlay, dismiss, { view: 'item' });
    wireFocusOnInteract(overlay);
  }
}
