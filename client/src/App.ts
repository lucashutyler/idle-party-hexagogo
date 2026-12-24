import type { CodexCutscene } from '@idle-party-rpg/shared';
import { GameClient } from './network/GameClient';
import { WorldCache } from './network/WorldCache';
import { getSession, loginWithEmail, logout, lookUpInvite, verifyToken, setUsername } from './network/AuthClient';
import type { LoginStatusResult, SessionInfo } from './network/AuthClient';
import { forgetHome, openWorld, rememberedHome, rememberHome, takePass } from './network/worldVisits';
import { startActivityTracking } from './network/ActivityTracker';
import { EmailSignIn } from './network/EmailSignIn';
import { captureInviteCode, forgetInviteCode, openedInvite, openedInviteAnswer, pendingInviteCode } from './network/pendingInvite';
import { startSessionRefresh } from './network/sessionRefresh';
import { ScreenManager } from './screens/ScreenManager';
import { LoginScreen } from './screens/LoginScreen';
import { VerifyScreen } from './screens/VerifyScreen';
import { ApproveScreen } from './screens/ApproveScreen';
import { UsernameScreen } from './screens/UsernameScreen';
import { OfflineScreen } from './screens/OfflineScreen';
import { CombatScreen } from './screens/CombatScreen';
import { MapScreen } from './screens/MapScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { CharItemsScreen } from './screens/CharItemsScreen';
import { SocialScreen } from './screens/SocialScreen';
import { CraftingScreen } from './screens/CraftingScreen';
import { ClassSelectScreen } from './screens/ClassSelectScreen';
import { SuspensionScreen } from './screens/SuspensionScreen';
import { AwayScreen } from './screens/AwayScreen';
import { VisitScreen } from './screens/VisitScreen';
import { BottomNav } from './ui/BottomNav';
import type { NavTabConfig } from './ui/BottomNav';
import { UtilityStrip } from './ui/UtilityStrip';
import { ChatPopout } from './ui/ChatPopout';
import { ChatStrip } from './ui/ChatStrip';
import { QuestLog } from './ui/QuestLog';
import { QuestScreenSteps } from './ui/QuestScreenSteps';
import { noteScreenOpened, onScreenOpened, questScreenOf } from './ui/screenOpened';
import { PersistentXpBar } from './ui/PersistentXpBar';
import { TitleFlasher } from './ui/TitleFlasher';
import { loadServerInfo, showTestServer } from './ui/testServer';
import { TopHud } from './ui/TopHud';
import { installGuestGuard, setVisitingFrom, showTripRefusals, showVisitingBar, watchVisit } from './ui/visiting';
import { VIEW_ONLY_TABS_HIDDEN, ViewBanner, lockPageForViewing, viewIdFromAddress } from './ui/viewOnly';
import { NotificationCenter } from './ui/NotificationCenter';
import { pushTargets } from './network/PushTargets';
import { RecapModal } from './ui/RecapModal';
import { OpenedBanner } from './ui/OpenedBanner';
import { DungeonFinderCard } from './ui/DungeonFinderCard';
import { openDungeonFinder } from './ui/DungeonFinderWindow';
import { DungeonResultModal } from './ui/DungeonResultModal';
import { DungeonRunBanner } from './ui/DungeonRunBanner';
import { ArrivalToasts } from './ui/ArrivalToasts';
import { GuildHallToasts } from './ui/guildHall';
import { WorldEventToasts } from './ui/WorldEventToasts';
import { BestiaryModal, MasteryToasts } from './ui/BestiaryModal';
import { OPEN_OPTIONS_ATTR } from './ui/ForecastChip';
import { chatFocusTracker } from './network/ChatFocusTracker';
import { t } from './i18n';
import { forgetMissingAssets } from './ui/assets';
import { dismissModals } from './ui/ModalStack';
import { showMapToast } from './ui/MapToast';
import { createItemNamer } from './ui/runes';
import { openMarket } from './ui/MarketWindow';
import { refreshTheme } from './ui/theme';
import { createCodexOpener, installCodexDelegate } from './ui/codexLinks';
import type { CodexModal } from './ui/codex/CodexModal';
import { bossRoomId } from './ui/bossText';
import { CutsceneDirector } from './ui/CutsceneDirector';
import { runStepsWhenIdle, saveDataRequested } from './ui/idleSteps';
import {
  ACTIVE_SCREEN_KEY,
  DEFAULT_SCREEN,
  initNavigation,
  installBackHandler,
  installEscapeHandler,
  installNavDelegate,
  navigate,
} from './ui/navigate';

const CONNECTION_ERROR = 'Could not connect to server';

const NAV_TABS: readonly NavTabConfig[] = [
  { id: 'map', labelKey: 'nav.map', glyph: '🗺️' },
  { id: 'items', labelKey: 'nav.items', glyph: '🎒' },
  { id: 'combat', labelKey: 'nav.combat', glyph: '⚔️' },
  { id: 'craft', labelKey: 'nav.craft', glyph: '🔨' },
  { id: 'social', labelKey: 'nav.social', glyph: '👥' },
  { id: 'quests', labelKey: 'nav.quests', glyph: '📜', railOnly: true },
  { id: 'chat', labelKey: 'nav.chat', glyph: '💬', railOnly: true },
  { id: 'settings', labelKey: 'nav.settings', glyph: '⚙️', railOnly: true },
];
const RETIRED_STORAGE_KEYS = ['chat_messages', 'chat_filters', 'chatPopoutGeometry', 'chatPopoutDesktopMax', 'mapZoom'];
const PREBUILT_SCREENS = ['items', 'craft'];

export class App {
  private gameClient!: GameClient;
  private worldCache = new WorldCache();
  private screenManager: ScreenManager;
  private loginScreen!: LoginScreen;
  private verifyScreen!: VerifyScreen;
  private usernameScreen!: UsernameScreen;
  private offlineScreen!: OfflineScreen;
  private suspensionScreen!: SuspensionScreen;
  private awayScreen!: AwayScreen;
  private visitScreen!: VisitScreen;
  /** Set for a guest from another world. */
  private visiting: SessionInfo['visiting'];
  private navEl!: HTMLElement;
  private xpBarEl!: HTMLElement;
  private stripEl!: HTMLElement;
  private topHudEl!: HTMLElement;
  private topHud?: TopHud;
  private xpBar?: PersistentXpBar;
  private chatPopout?: ChatPopout;
  private emailSignIn = new EmailSignIn({
    approved: (result) => this.enterAfterSignIn(result),
    expired: ({ error, worldFull }) => {
      if (error && worldFull) this.loginScreen.showTurnedAway(error);
      else this.loginScreen.showExpired(error);
      if (error) void this.showOpenedInvite();
    },
    suspended: (email) => this.showSuspensionScreen(email),
  });
  private recapModal?: RecapModal;
  private openedBanner?: OpenedBanner;
  private openDungeonRecords?: (dungeonId: string) => void;
  private dungeonResultModal?: DungeonResultModal;
  private dungeonRunBanner?: DungeonRunBanner;
  private dungeonFinderCard?: DungeonFinderCard;
  private masteryToasts?: MasteryToasts;
  private arrivalToasts?: ArrivalToasts;
  private guildHallToasts?: GuildHallToasts;
  private worldEventToasts?: WorldEventToasts;
  private titleFlasher?: TitleFlasher;
  private codexModal?: CodexModal;
  private cutsceneDirector?: CutsceneDirector;
  private openOptionsDelegate?: (e: MouseEvent) => void;
  private removeShellListeners?: () => void;
  private cancelPrebuild?: () => void;
  private readonly viewId = viewIdFromAddress();

  constructor() {
    this.screenManager = new ScreenManager();

    this.navEl = document.getElementById('bottom-nav')!;
    this.navEl.style.display = 'none';
    this.xpBarEl = document.getElementById('persistent-xp-bar')!;
    this.xpBarEl.style.display = 'none';
    this.stripEl = document.getElementById('utility-strip')!;
    this.stripEl.style.display = 'none';
    this.topHudEl = document.getElementById('top-hud')!;
    this.topHudEl.style.display = 'none';

    // Splash overlay: minimum 2-second hold, then fade once the window has
    // finished loading. Whichever takes longer wins — fast loads still see
    // a full 2 seconds of brand frame; slow loads get held until ready.
    const startedAt = Date.now();
    const MIN_HOLD_MS = 2000;
    const dismissWhenReady = () => {
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, MIN_HOLD_MS - elapsed);
      setTimeout(() => {
        const splash = document.getElementById('splash');
        if (!splash || splash.classList.contains('hidden')) return;
        splash.classList.add('hidden');
        setTimeout(() => splash.remove(), 600);
      }, remaining);
    };
    if (document.readyState === 'complete') {
      dismissWhenReady();
    } else {
      window.addEventListener('load', dismissWhenReady, { once: true });
    }

    // Offline screen
    this.offlineScreen = new OfflineScreen('screen-offline', () => {
      this.retryConnection();
    });
    this.screenManager.register('offline', document.getElementById('screen-offline')!, this.offlineScreen);

    // Suspension screen
    this.suspensionScreen = new SuspensionScreen('screen-suspended');
    this.screenManager.register('suspended', document.getElementById('screen-suspended')!, this.suspensionScreen);

    this.awayScreen = new AwayScreen('screen-away', {
      home: () => window.location.replace('/'),
      signOut: () => { void this.signOutAway(); },
    });
    this.screenManager.register('away', document.getElementById('screen-away')!, this.awayScreen);

    this.visitScreen = new VisitScreen('screen-visit', {
      entered: () => window.location.replace('/'),
      signIn: () => { void this.showLogin(); },
    });
    this.screenManager.register('visit', document.getElementById('screen-visit')!, this.visitScreen);

    // Verify screen (magic link landing)
    this.verifyScreen = new VerifyScreen('screen-verify', (token) => {
      this.handleVerify(token);
    });
    this.screenManager.register('verify', document.getElementById('screen-verify')!, this.verifyScreen);

    // Login screen (now email-based)
    this.loginScreen = new LoginScreen('screen-login', (email) => {
      this.handleEmailLogin(email);
    }, (code) => {
      this.handleLoginCode(code);
    });
    this.screenManager.register('login', document.getElementById('screen-login')!, this.loginScreen);

    // Username choice screen
    this.usernameScreen = new UsernameScreen('screen-username', (username) => {
      this.handleUsernameChoice(username);
    }, () => {
      this.signInAsSomeoneElse();
    });
    this.screenManager.register('username', document.getElementById('screen-username')!, this.usernameScreen);

    void loadServerInfo().then(info => {
      if (!info) return;
      if (info.worldFull) this.loginScreen.showWorldFull();
      if (info.role !== 'staging') return;
      showTestServer();
      this.loginScreen.useInstantSignIn();
    });

    // Check existing session on startup
    this.checkSession();
  }

  private async checkSession(): Promise<void> {
    // Magic link approval landing: /approve?token=...
    if (window.location.pathname === '/approve') {
      const approveScreen = new ApproveScreen('screen-approve');
      this.screenManager.register('approve', document.getElementById('screen-approve')!, approveScreen);
      this.screenManager.switchTo('approve');
      return;
    }

    // Legacy verify landing (dev mode): /verify?token=...
    if (window.location.pathname === '/verify') {
      this.screenManager.switchTo('verify');
      return;
    }

    if (window.location.pathname === '/visit') {
      const pass = takePass();
      if (pass) {
        this.screenManager.switchTo('visit');
        await this.visitScreen.arrive(pass);
        return;
      }
      history.replaceState(null, '', '/');
    }

    if (this.viewId) {
      lockPageForViewing();
    } else {
      startActivityTracking(captureInviteCode());
    }
    try {
      const session = await getSession();
      if (this.viewId && !session.username) {
        window.location.replace('/admin');
        return;
      }
      if (session.deactivated) {
        this.showSuspensionScreen(session.email);
        return;
      }
      if (session.away && !this.viewId) {
        this.showAway(session);
        return;
      }
      this.visiting = session.visiting;
      if (session.authenticated && session.username) {
        // Already fully logged in — connect WS and enter game
        await this.connectAndEnterGame();
      } else if (session.authenticated && !session.username) {
        // Authenticated but needs username
        this.screenManager.switchTo('username');
      } else {
        // Not authenticated — show login
        await this.showSignInOrWayHome();
      }
    } catch {
      // Server unreachable
      this.screenManager.switchTo(this.viewId || rememberedHome() ? 'offline' : 'login');
    }
  }

  private async showLogin(): Promise<void> {
    history.replaceState(null, '', '/');
    this.screenManager.switchTo('login');
    await this.showOpenedInvite();
  }

  /** Somebody who came as a guest and is signed out here most likely wants to go back to their own world. */
  private async showSignInOrWayHome(): Promise<void> {
    if (pendingInviteCode() === undefined && this.visitScreen.offerWayHome()) this.screenManager.switchTo('visit');
    else await this.showLogin();
  }

  private showAway(session: SessionInfo | null): void {
    this.awayScreen.setPlayer({ username: session?.username ?? '', worldName: session?.away?.worldName ?? '', homeName: session?.away?.homeName ?? '' });
    this.leaveShell();
    this.screenManager.switchTo('away');
  }

  private async signOutAway(): Promise<void> {
    await logout().catch(() => { /* the page says so when it comes back */ });
    window.location.replace('/');
  }

  /** This page's character is in another world now, or back in its own. */
  private async onAway({ url, asked }: { url?: string; asked: boolean }): Promise<void> {
    dismissModals();
    if (this.visiting) {
      if (!openWorld(url ?? this.visiting.homeUrl)) window.location.replace('/');
      return;
    }
    this.showAway(await getSession().catch(() => null));
    // Only the page that asked: the address lets one browser tab in.
    if (asked) openWorld(url);
  }

  /** On the sign-in screen: who the opened invite link is from. */
  private async showOpenedInvite(): Promise<void> {
    const invite = await openedInvite(lookUpInvite);
    if (invite) this.loginScreen.showInvite(invite);
  }

  /** Invite links are for new players, so one opened by somebody who already plays only says where to find their friend. */
  private async answerOpenedInvite(): Promise<void> {
    const answer = await openedInviteAnswer(() => this.gameClient.lastState?.username, lookUpInvite);
    if (answer) showMapToast(document.body, answer);
  }

  private async handleEmailLogin(email: string): Promise<void> {
    this.loginScreen.setLoading(true);

    try {
      const result = await loginWithEmail(email, pendingInviteCode());

      if (result.deactivated) {
        this.showSuspensionScreen(result.email ?? email);
        return;
      }

      if (result.error) {
        this.loginScreen.showError(result.error);
        this.loginScreen.setLoading(false);
        await this.showOpenedInvite();
        return;
      }

      if (result.mode === 'dev' && result.token) {
        // Dev mode: auto-verify with the returned token
        const verify = await verifyToken(result.token);
        if (verify.deactivated) {
          this.showSuspensionScreen(verify.email ?? email);
          return;
        }
        if (verify.success) {
          if (verify.username) {
            await this.connectAndEnterGame();
          } else {
            this.screenManager.switchTo('username');
          }
        } else {
          if (verify.error && verify.worldFull) this.loginScreen.showTurnedAway(verify.error);
          else this.loginScreen.showError(verify.error ?? 'Verification failed');
          this.loginScreen.setLoading(false);
          await this.showOpenedInvite();
        }
        return;
      }

      // Production mode: email sent, poll for approval
      if (result.loginId) {
        this.loginScreen.showCheckEmail(() => {
          this.emailSignIn.stop();
          this.loginScreen.onActivate();
        });
        this.emailSignIn.start(result.loginId);
      }
    } catch {
      this.loginScreen.showError('Could not connect to server');
      this.loginScreen.setLoading(false);
    }
  }

  private async handleLoginCode(code: string): Promise<void> {
    const refusal = await this.emailSignIn.submitCode(code);
    if (refusal) this.loginScreen.showCodeError(refusal);
  }

  private async enterAfterSignIn(result: LoginStatusResult): Promise<void> {
    if (result.username) {
      await this.connectAndEnterGame();
    } else {
      this.screenManager.switchTo('username');
    }
  }

  private async handleVerify(token: string): Promise<void> {
    try {
      const result = await verifyToken(token);

      // Clean the URL so /verify?token=... doesn't linger
      history.replaceState(null, '', '/');

      if (result.error) {
        this.verifyScreen.showError(result.error);
        return;
      }

      if (result.success) {
        // Validate the session cookie was actually set by calling /auth/session
        let sessionCheck: Record<string, unknown> | null = null;
        try {
          sessionCheck = await getSession() as unknown as Record<string, unknown>;
        } catch {
          sessionCheck = { error: 'Failed to reach /auth/session' };
        }

        const debug = {
          verifyResponse: result as Record<string, unknown>,
          sessionCheck,
          cookiesEnabled: navigator.cookieEnabled,
          documentCookie: document.cookie,
        };

        const proceed = () => {
          if (result.username) {
            this.connectAndEnterGame();
          } else {
            this.screenManager.switchTo('username');
          }
        };

        this.verifyScreen.showSuccess(debug, proceed);
      } else {
        this.verifyScreen.showError('Verification failed. Please try again.');
      }
    } catch {
      this.verifyScreen.showError('Could not connect to server.');
    }
  }

  private async handleUsernameChoice(username: string): Promise<void> {
    this.usernameScreen.setLoading(true);

    try {
      const result = await setUsername(username, pendingInviteCode());

      if (result.error) {
        if (result.worldFull) {
          this.usernameScreen.showTurnedAway(result.error);
          this.loginScreen.showWorldFull();
        } else {
          this.usernameScreen.showError(result.error);
        }
        this.usernameScreen.setLoading(false);
        return;
      }

      forgetInviteCode();
      await this.connectAndEnterGame();
    } catch {
      this.usernameScreen.showError('Could not connect to server');
      this.usernameScreen.setLoading(false);
    }
  }

  private async signInAsSomeoneElse(): Promise<void> {
    this.usernameScreen.setLoading(true);
    try {
      await logout();
    } catch {
      this.usernameScreen.showError('Could not connect to server');
      this.usernameScreen.setLoading(false);
      return;
    }
    this.screenManager.switchTo('login');
    await this.showOpenedInvite();
  }

  private async connectAndEnterGame(): Promise<void> {
    this.gameClient = new GameClient(this.viewId ?? undefined);
    if (this.viewId) {
      const banner = new ViewBanner(this.gameClient);
      this.gameClient.onViewEnded(reason => banner.end(reason));
    }
    chatFocusTracker.init(this.gameClient);

    // Listen for account suspension (admin kicked while playing)
    this.gameClient.onSuspension(() => {
      this.showSuspensionScreen();
    });
    let isAway = false;
    this.gameClient.onAway((trip) => {
      isAway = true;
      void this.onAway(trip);
    });
    if (this.visiting) watchVisit(this.gameClient, () => { void this.onAway({ asked: false }); });

    // Connect WS first (creates PlayerSession server-side), then load world data
    // (world endpoint requires the player session to exist)
    const connectResult = await this.gameClient.connect();

    if (isAway) return;
    if (!connectResult.success) {
      if (connectResult.error === CONNECTION_ERROR) {
        this.screenManager.switchTo('offline');
        return;
      }
      this.screenManager.switchTo('login');
      return;
    }

    startSessionRefresh();
    void this.answerOpenedInvite();

    // Load world data now that the player session exists server-side
    await this.worldCache.loadWorld().catch(async () => {
      // Retry once after a brief delay (session may not be fully persisted yet)
      await new Promise(r => setTimeout(r, 500));
      await this.worldCache.loadWorld().catch(err => {
        console.warn('[App] Failed to load world data after retry:', err);
      });
    });
    this.gameClient.setItemNamer(createItemNamer(this.worldCache));

    // Check if player needs to select a class (no character yet)
    if (!this.gameClient.lastState?.character) {
      const classScreen = new ClassSelectScreen('screen-class-select', this.gameClient, this.worldCache, () => {
        this.enterGame();
      });
      this.screenManager.register('class-select', document.getElementById('screen-class-select')!, classScreen);
      this.screenManager.switchTo('class-select');
      return;
    }

    this.enterGame();
  }

  private async retryConnection(): Promise<void> {
    // Re-check session (cookie may still be valid) and retry WS
    try {
      const session = await getSession();
      if (!session.authenticated || !session.username) {
        await this.showSignInOrWayHome();
        return;
      }
      if (session.away && !this.viewId) {
        this.showAway(session);
        return;
      }
      this.visiting = session.visiting;

      await this.connectAndEnterGame();
    } catch {
      this.offlineScreen.setRetrying(false);
    }
  }

  private showSuspensionScreen(email?: string): void {
    if (email) {
      localStorage.setItem('suspendedEmail', email);
    }
    this.suspensionScreen.setEmail(email ?? localStorage.getItem('suspendedEmail') ?? '');
    this.leaveShell();
    this.screenManager.switchTo('suspended');
  }

  /** Puts everything around the screens away. The page loads again before a game can start on it. */
  private leaveShell(): void {
    this.navEl.style.display = 'none';
    this.stripEl.style.display = 'none';
    this.topHudEl.style.display = 'none';
    this.topHud?.setVisible(false);
    this.xpBar?.setVisible(false);
    this.chatPopout?.close();
    this.cutsceneDirector?.destroy();
    this.cutsceneDirector = undefined;
    this.dungeonFinderCard?.destroy();
    this.dungeonFinderCard = undefined;
    this.removeShellListeners?.();
    this.removeShellListeners = undefined;
    this.cancelPrebuild?.();
    initNavigation(null);
  }

  private async updateTheme(): Promise<void> {
    const gone = await refreshTheme();
    if (gone) showMapToast(document.body, t('theme.gone', { name: gone }));
  }

  private enterGame(): void {
    const viewing = this.viewId !== null;
    RETIRED_STORAGE_KEYS.forEach(key => localStorage.removeItem(key));
    setVisitingFrom(this.gameClient.lastState?.visiting?.homeName);
    if (this.visiting) {
      rememberHome(this.visiting);
      showVisitingBar(this.gameClient, this.visiting);
    } else if (!viewing) {
      forgetHome();
    }
    showTripRefusals(this.gameClient);

    const combatScreen = new CombatScreen('screen-combat', this.gameClient, this.worldCache);
    const mapScreen = new MapScreen('screen-map', this.gameClient, this.worldCache);
    const charItemsScreen = new CharItemsScreen('screen-items', this.gameClient, this.worldCache);
    const socialScreen = new SocialScreen('screen-social', this.gameClient, this.worldCache);
    const craftingScreen = new CraftingScreen('screen-craft', this.gameClient, this.worldCache);
    const settingsScreen = new SettingsScreen('screen-settings', this.gameClient, () => this.worldCache.hasDice(), () => this.worldCache.hasFoundInn(), () => this.worldCache.hasFoundHomes(), () => this.worldCache.hasWorldGate(), () => this.worldCache.hasGuildHall());

    settingsScreen.setVisiting();
    settingsScreen.setAbsentEvents(eventKey => this.worldCache.isEventAbsent(eventKey));
    settingsScreen.setOnOpenLeaderboard(() => socialScreen.openLeaderboard());
    settingsScreen.setArena({ exists: () => this.worldCache.hasArenas(), open: () => socialScreen.openArena() });

    mapScreen.setOnOpenRecords(dungeonId => socialScreen.openDungeonRecords(dungeonId));
    this.openDungeonRecords = dungeonId => socialScreen.openDungeonRecords(dungeonId);

    // Wire map username click to social screen popup
    mapScreen.setOnUserClick((username, anchor, tileCol, tileRow) => {
      socialScreen.showUserPopup(username, anchor, tileCol, tileRow);
    });

    // Wire combat screen username click to social screen popup
    combatScreen.setOnUserClick((username, anchor) => {
      socialScreen.showUserPopup(username, anchor);
    });

    // Wire char/items screen "open trade" click to social screen trade modal
    charItemsScreen.setOnOpenTrade((tradeId) => {
      socialScreen.openExistingTrade(tradeId);
    });

    this.gameClient.onResume(() => forgetMissingAssets());
    void this.updateTheme();

    // Listen for world content updates (admin deployed a new version)
    this.gameClient.onWorldUpdate(async () => {
      console.log('[App] World updated — reloading world data');
      forgetMissingAssets();
      void this.updateTheme();
      await this.worldCache.loadWorld();
      mapScreen.refreshWorld();
      this.chatPopout?.refreshEmotes();
    });

    this.screenManager.register('combat', document.getElementById('screen-combat')!, combatScreen);
    this.screenManager.register('map', document.getElementById('screen-map')!, mapScreen);
    this.screenManager.register('items', document.getElementById('screen-items')!, charItemsScreen);
    this.screenManager.register('social', document.getElementById('screen-social')!, socialScreen);
    this.screenManager.register('craft', document.getElementById('screen-craft')!, craftingScreen);
    this.screenManager.register('settings', document.getElementById('screen-settings')!, settingsScreen);

    this.navEl.style.display = '';
    this.stripEl.style.display = '';

    this.xpBar = new PersistentXpBar(this.gameClient);
    this.topHud = new TopHud(this.gameClient, this.worldCache);
    if (viewing) this.topHudEl.querySelector<HTMLButtonElement>('.top-hud-player')!.disabled = true;

    const showRoom = (roomId: string): void => {
      navigate('map');
      mapScreen.focusRoom(roomId);
    };
    const goToRoom = (roomId: string): void => {
      navigate('map');
      mapScreen.goToRoomById(roomId);
    };
    const questLog = new QuestLog(this.gameClient, this.worldCache, showRoom);
    craftingScreen.setShowRoom(showRoom);
    charItemsScreen.setShowRoom(showRoom);
    combatScreen.setQuestTrackerActions({ openQuestLog: () => questLog.open(), showRoom });
    const openRoom = (roomId: string): void => {
      navigate('map');
      mapScreen.openRoom(roomId);
    };
    socialScreen.setShowRoom(showRoom, openRoom);
    combatScreen.setOnShowBoss(openRoom);
    mapScreen.setOpenQuestLog(() => questLog.open());

    const chatPopout = new ChatPopout(this.gameClient, this.worldCache);
    this.chatPopout = chatPopout;
    chatPopout.setOnUserClick((username, anchor) => {
      socialScreen.showUserPopup(username, anchor);
    });

    const nav = new BottomNav(viewing ? NAV_TABS.filter(tab => !VIEW_ONLY_TABS_HIDDEN.has(tab.id)) : NAV_TABS, DEFAULT_SCREEN, (tabId, wasActive) => {
      if (tabId === 'quests') {
        questLog.open();
      } else if (tabId === 'chat') {
        chatPopout.toggle();
        nav.setOverlayActive('chat', chatPopout.isVisible());
      } else {
        navigate(tabId);
        if (tabId === 'map' && wasActive) mapScreen.recenterOnPlayer();
      }
    }, this.gameClient);

    const openChat = (): void => {
      if (viewing) return;
      chatPopout.open();
      nav.setOverlayActive('chat', true);
    };

    const strip = new UtilityStrip(this.gameClient, {
      onOpenChat: openChat,
      onOpenQuests: () => questLog.open(),
    });

    const chatStrip = new ChatStrip(document.getElementById('chat-strip-slot')!, openChat);
    chatPopout.setOnClose(() => nav.setOverlayActive('chat', false));
    chatPopout.setOnPreviewChange((preview) => chatStrip.render(preview));
    chatPopout.setOnUnreadChange((count) => {
      nav.setChatUnread(count);
      strip.setChatUnread(count);
    });

    socialScreen.setOnDmRequest((username) => {
      if (viewing) {
        showMapToast(document.body, 'Chat is left out of this view.');
        return;
      }
      dismissModals();
      chatPopout.openDm(username);
      nav.setOverlayActive('chat', true);
    });

    // TopHud must exist first: the bell looks up its slot once, on construction.
    const notifications = new NotificationCenter(this.gameClient, (target) => {
      switch (target.kind) {
        case 'party':
          navigate('social', 'party');
          break;
        case 'guild':
          navigate('social', 'guild');
          break;
        case 'quests':
          questLog.open();
          break;
        case 'people_here':
          navigate('social', 'people_here');
          break;
        case 'friend_requests':
        case 'friends':
          navigate('social', 'friends');
          break;
        case 'dm_reply':
          socialScreen.startDm(target.username);
          break;
        case 'chat':
          openChat();
          break;
        case 'trade':
          navigate('social', 'party');
          if (this.gameClient.lastState?.social?.proposedTrades?.some(t => t.id === target.tradeId)) socialScreen.openExistingTrade(target.tradeId);
          break;
        case 'options':
          settingsScreen.openPlayerOptions();
          break;
        case 'crafting':
          navigate('craft', 'commissions');
          break;
        case 'market':
          navigate('items', 'gear');
          openMarket(this.gameClient, this.worldCache, { tab: 'mine' });
          break;
        case 'season':
          socialScreen.openSeason(target.part, target.occurrence);
          break;
        case 'boss': {
          const roomId = bossRoomId(target, this.gameClient.lastState);
          if (roomId) openRoom(roomId);
          else navigate('map');
          break;
        }
        case 'room':
          openRoom(target.roomId);
          break;
        case 'arena':
          socialScreen.openArena(target.arenaId);
          break;
        case 'none':
          break;
      }
    }, ({ eventKey, payload }) => eventKey === 'chat_mention' && chatPopout.isShowingChannel(String(payload?.channelType)));

    let shellReady = false;
    initNavigation({
      getScreen: (id) => this.screenManager.get(id),
      switchTo: (id) => this.screenManager.switchTo(id),
      getActiveScreenId: () => this.screenManager.getActiveScreenId(),
      setActiveTab: (id) => nav.setActive(id),
      closeTransient: () => {
        notifications.closeDropdown();
        questLog.close();
        if (shellReady) chatPopout.closeIfCovering();
      },
    });

    this.cutsceneDirector?.destroy();
    this.cutsceneDirector = undefined;
    const watchCutscene = viewing ? undefined : (scene: CodexCutscene): void => this.cutsceneDirector?.watch(scene, scene.watched);

    this.codexModal?.destroy();
    this.codexModal = undefined;
    const openCodex = createCodexOpener({
      available: () => !!this.gameClient.lastState?.character?.codexVersion,
      load: async () => {
        const { CodexModal } = await import('./ui/codex/CodexModal');
        this.codexModal = new CodexModal({ gameClient: this.gameClient, worldCache: this.worldCache, showRoom, goToRoom, watchCutscene });
        return this.codexModal;
      },
      toast: (message) => { showMapToast(document.body, message); },
    });

    this.removeShellListeners?.();
    const screenSteps = new QuestScreenSteps(this.gameClient, () => questScreenOf(this.screenManager.getActiveScreenId()));
    onScreenOpened(screen => screenSteps.opened(screen));
    const shellListeners = [
      () => {
        onScreenOpened(null);
        screenSteps.destroy();
      },
      installGuestGuard(),
      installNavDelegate(),
      installCodexDelegate((target) => {
        noteScreenOpened('codex');
        void openCodex(target);
      }),
      installEscapeHandler(),
      installBackHandler(() => {
        if (!chatPopout.isLandscapeColumn()) return false;
        chatPopout.close();
        return true;
      }),
    ];
    this.removeShellListeners = () => shellListeners.forEach(remove => remove());

    if (!viewing && chatPopout.wasOpen()) {
      chatPopout.open();
      nav.setOverlayActive('chat', true);
    }

    navigate((viewing ? null : sessionStorage.getItem(ACTIVE_SCREEN_KEY)) ?? DEFAULT_SCREEN);
    shellReady = true;
    pushTargets.onTarget(target => notifications.openFromPush(target));

    this.cancelPrebuild?.();
    if (!saveDataRequested()) this.cancelPrebuild = runStepsWhenIdle(this.screenManager.prebuildSteps(PREBUILT_SCREENS));

    if (this.openOptionsDelegate) document.removeEventListener('click', this.openOptionsDelegate, true);
    this.openOptionsDelegate = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!viewing && target?.closest?.(`[${OPEN_OPTIONS_ATTR}]`)) settingsScreen.openPlayerOptions();
    };
    document.addEventListener('click', this.openOptionsDelegate, true);

    this.masteryToasts?.destroy();
    const bestiaryModal = new BestiaryModal(this.gameClient);
    this.masteryToasts = new MasteryToasts(this.gameClient, () => bestiaryModal.open());

    this.arrivalToasts?.destroy();
    this.arrivalToasts = new ArrivalToasts(this.gameClient);

    this.guildHallToasts?.destroy();
    this.guildHallToasts = new GuildHallToasts(this.gameClient);

    this.worldEventToasts?.destroy();
    this.worldEventToasts = new WorldEventToasts(this.gameClient);

    this.titleFlasher?.destroy();
    this.titleFlasher = new TitleFlasher(this.gameClient);

    this.recapModal?.destroy();
    this.recapModal = new RecapModal(this.gameClient, {
      onOpenMap: () => navigate('map'),
      onOpenQuests: () => questLog.open(),
      onOpenHero: () => navigate('items'),
    });

    this.openedBanner?.destroy();
    this.openedBanner = new OpenedBanner(this.gameClient, this.worldCache, { showRoom, showMap: () => navigate('map') });

    this.dungeonResultModal?.destroy();
    this.dungeonResultModal = new DungeonResultModal(this.gameClient, {
      onOpenHero: () => navigate('items'),
      onOpenRecords: dungeonId => this.openDungeonRecords?.(dungeonId),
    });
    const resultModal = this.dungeonResultModal;
    if (!viewing) this.cutsceneDirector = new CutsceneDirector(this.gameClient, this.worldCache, { resultPending: () => resultModal.pending() });
    this.dungeonFinderCard?.destroy();
    this.dungeonFinderCard = new DungeonFinderCard(this.gameClient, {
      opensItself: !viewing,
      getDungeon: id => this.worldCache.getDungeon(id),
      openChoice: () => openDungeonFinder(this.gameClient, this.worldCache),
      goToRoom,
      showBattle: () => navigate('combat'),
    });
    this.dungeonRunBanner?.destroy();
    this.dungeonRunBanner = new DungeonRunBanner(
      this.gameClient,
      () => this.screenManager.getActiveScreenId() === 'combat',
      () => navigate('combat'),
    );
  }
}
