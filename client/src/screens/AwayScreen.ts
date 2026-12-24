import type { AwayInfo, AwayStatus } from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { WorldScreenPage } from './worldScreenParts';
import type { WorldScreenButton, WorldScreenView } from './worldScreenParts';
import { formatDate, t, tHtml } from '../i18n';
import { getSession } from '../network/AuthClient';
import { askAway, lookAway, openWorld } from '../network/worldVisits';
import type { AwayAction } from '../network/worldVisits';

export const ASK_EVERY_MS = 5_000;
/** Coming home takes a few seconds. */
export const ASK_ON_THE_WAY_MS = 2_000;
/** How long "on your way" shows after a call back before the buttons return: the other world may have failed to send them. */
const ON_THE_WAY_MS = 60_000;

export interface AwayPlayer extends AwayInfo {
  username: string;
}

/** What to say about a character in another world. See docs/architecture/worlds.md → Screens. */
export function awayView({ username, worldName, homeName }: AwayPlayer, status: AwayStatus | null, isOnTheWay: boolean, now = Date.now()): WorldScreenView {
  const title = t('worlds.away.title');
  if (!worldName || !username) return { title, text: [tHtml('worlds.away.moment')], buttons: [] };
  if (status?.state === 'returning' || isOnTheWay) return { title, text: [tHtml('worlds.onTheWay', { world: homeName })], buttons: [] };
  const go: WorldScreenButton = { act: 'continue', label: t('worlds.away.go', { world: worldName }), look: 'main' };
  const back: WorldScreenButton = { act: 'recall', label: t('worlds.away.back') };
  const signOut: WorldScreenButton = { act: 'signOut', label: t('settings.signOut'), look: 'link' };
  const visiting = tHtml('worlds.away.visiting', { name: username, world: worldName });
  if (status?.canAbandon) {
    const minutes = Math.max(1, Math.round((now - status.copyFrom) / 60_000));
    const offer = status.isAsLeft ? tHtml('worlds.away.lostAsLeft', { world: worldName }) : tHtml('worlds.away.lost', { world: worldName, count: minutes });
    return { title, text: [visiting, offer], buttons: [{ act: 'abandon', label: t('worlds.away.backNow') }, { act: 'wait', label: t('worlds.away.wait') }, signOut] };
  }
  if (status?.silentSince !== undefined) {
    return { title, text: [visiting, tHtml('worlds.away.silent', { world: worldName, time: formatDate(status.silentSince, { timeStyle: 'short' }) })], buttons: [go, back, signOut] };
  }
  if (status?.inDungeon) {
    return { title, text: [tHtml('worlds.away.dungeon', { name: username, world: worldName })], buttons: [go, back, { act: 'force', label: t('worlds.away.leaveDungeon') }, signOut] };
  }
  return { title, text: [visiting], buttons: [go, back, signOut] };
}

export class AwayScreen implements Screen {
  private readonly page: WorldScreenPage;
  private player?: AwayPlayer;
  private status: AwayStatus | null = null;
  private calledBackAt = -Infinity;
  private timer?: ReturnType<typeof setTimeout>;
  private isAsking = false;
  private isActive = false;

  constructor(containerId: string, private readonly on: { home: () => void; signOut: () => void }) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.page = new WorldScreenPage(el, (act) => { void this.act(act); });
    document.addEventListener('visibilitychange', () => { if (this.isActive && !document.hidden) void this.ask(); });
  }

  setPlayer(player: AwayPlayer): void {
    this.player = player;
    this.render();
  }

  onActivate(): void {
    this.isActive = true;
    this.render();
    // Without a name the trip isn't written down yet, and asking would send the page straight back into the game.
    this.askIn(this.player?.worldName ? 0 : ASK_EVERY_MS);
  }

  onDeactivate(): void {
    this.isActive = false;
    clearTimeout(this.timer);
  }

  private askIn(ms: number): void {
    clearTimeout(this.timer);
    if (this.isActive) this.timer = setTimeout(() => { void this.ask(); }, ms);
  }

  private async ask(): Promise<void> {
    if (this.isAsking) return;
    clearTimeout(this.timer);
    this.isAsking = true;
    try {
      const status = await lookAway();
      if (!this.isActive) return;
      if (!status) {
        this.on.home();
        return;
      }
      this.status = status;
      if (this.player) this.player = { ...this.player, worldName: status.worldName };
      if (this.player && !(this.player.username && this.player.homeName)) await this.findNames();
      this.render();
    } catch {
      // This server is away itself. The next one will do.
    } finally {
      this.isAsking = false;
    }
    this.askIn(this.isOnTheWay() ? ASK_ON_THE_WAY_MS : ASK_EVERY_MS);
  }

  /** The page can come here before the trip is written down, or while the session couldn't be read. */
  private async findNames(): Promise<void> {
    const { username, away } = await getSession();
    if (username && away) this.player = { username, ...away };
  }

  private isOnTheWay(): boolean {
    return this.status?.state === 'returning' || Date.now() - this.calledBackAt < ON_THE_WAY_MS;
  }

  private async act(act: string): Promise<void> {
    if (act === 'signOut') {
      this.on.signOut();
      return;
    }
    if (act === 'wait') {
      this.page.say(t('worlds.away.waiting'));
      return;
    }
    this.page.say('');
    this.page.setBusy(true);
    this.render();
    const answer = await askAway(act === 'force' ? 'recall' : act as AwayAction, act === 'force' ? { force: true } : {});
    this.page.setBusy(false);
    if (answer.url && openWorld(answer.url)) {
      this.page.say(t('worlds.leaving', { world: this.player?.worldName ?? '' }));
    } else if (answer.refusal !== undefined || act === 'continue') {
      this.page.say(answer.refusal ?? t('worlds.away.failed'));
    } else {
      this.calledBackAt = Date.now();
    }
    this.render();
    await this.ask();
    if (act === 'recall' && this.status?.inDungeon) this.page.say('');
  }

  private render(): void {
    if (!this.player) return;
    this.page.show(awayView(this.player, this.status, this.isOnTheWay()));
  }
}
