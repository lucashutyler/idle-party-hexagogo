import type { DungeonDefinition, DungeonFinderGroup, DungeonFinderOffer, DungeonFinderState, ServerStateMessage } from '@idle-party-rpg/shared';
import { classIconHtml } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { finderEndedText, finderLine, finderPromptKey, groupErrand, groupInvite, isGroupStep, minutesText, secondsText } from './dungeonFinderText';
import type { GroupErrand } from './dungeonFinderText';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { cutsceneShowing } from './stageGate';

const TICK_MS = 1000;

export interface DungeonFinderCardOptions {
  /** False when staff look at a player's game: the window then opens only when asked. */
  opensItself: boolean;
  getDungeon: (dungeonId: string) => DungeonDefinition | undefined;
  /** Opens the window where dungeons are picked. */
  openChoice: () => void;
  goToRoom: (roomId: string) => void;
  showBattle: () => void;
}

const ERRAND_NOTES: Readonly<Record<GroupErrand, string>> = {
  travelling: 'You\'re on your way to the entrance. A new order of your own stops the trip.',
  waiting: 'Stay at the entrance. Once everyone is here, you are all asked if you\'re ready.',
  set_off: 'You stopped on the way. The others are waiting at the entrance.',
  blocked: 'You can\'t reach the entrance from here.',
  go: 'Your party stopped on the way. The others are waiting at the entrance.',
  leader: 'Your party stopped on the way. Its owner or a leader can take it to the entrance.',
  ask: 'Everyone is here.',
};
const ERRAND_BUTTONS: Partial<Record<GroupErrand, string>> = { set_off: 'Set off again', go: 'Go to the entrance', ask: 'Ask if everyone is ready' };

function buttonHtml(action: string, label: string, options: { isMain?: boolean; disabled?: boolean } = {}): string {
  return `<button type="button" class="pixel-btn finder-btn${options.isMain ? ' finder-btn-main' : ''}" data-finder="${action}"${options.disabled ? ' disabled' : ''}>${label}</button>`;
}

function offerHtml(offer: DungeonFinderOffer, state: ServerStateMessage): string {
  const hasHires = (state.social?.party?.henchmen?.length ?? 0) > 0;
  return `
    <ul class="finder-people" aria-label="The group">
      ${offer.seats.map(({ className, level }) => `<li class="finder-person">${classIconHtml(className)}<span class="finder-person-name">${escapeHtml(className)}</span><span class="finder-person-note">Level ${level}</span></li>`).join('')}
    </ul>
    <p class="finder-count">${offer.accepted} of ${offer.seats.length} said yes.${offer.answered ? ' You did too.' : ''}</p>
    <p class="finder-note">After that you all walk to the entrance. The largest party hosts, and the others leave their own party to join it.</p>
    ${hasHires ? '<p class="finder-note finder-note-strong">Your hired fighters leave once everyone has said yes.</p>' : ''}
    ${offer.answered ? '' : '<p class="finder-note">If you decline or don\'t answer, your party stops looking and has to wait a few minutes to look again.</p>'}`;
}

function personHtml(username: string, icon: string, note: string, tone = ''): string {
  return `<li class="finder-person"${tone ? ` data-tone="${tone}"` : ''}><span class="finder-person-icon" aria-hidden="true">${icon}</span><span class="finder-person-name">${escapeHtml(username)}</span><span class="finder-person-note">${note}</span></li>`;
}

function groupHtml(group: DungeonFinderGroup, state: ServerStateMessage): string {
  const isAsking = group.step === 'ready';
  const people = group.members.map(({ username, here, ready, missed }) => {
    if (isAsking) return ready ? personHtml(username, '✓', 'Ready', 'done') : personHtml(username, '…', 'Not ready yet');
    if (missed) return personHtml(username, '!', 'Wasn\'t ready', 'missed');
    return here ? personHtml(username, '✓', 'At the entrance', 'done') : personHtml(username, '…', 'Not here yet');
  }).join('');
  const errand = groupErrand(state, group);
  const blocked = errand === 'blocked' ? groupInvite(state)?.tripBlocked : undefined;
  const note = !isAsking && group.problem ? group.problem : isAsking ? 'The run starts by itself once everyone has pressed Ready and has the game on screen.' : ERRAND_NOTES[errand];
  return `
    <ul class="finder-people" aria-label="The group">${people}</ul>
    <p class="finder-note">${escapeHtml(note)}</p>
    ${blocked ? `<p class="finder-note finder-note-strong"><span aria-hidden="true">🔒</span> ${escapeHtml(blocked)}</p>` : ''}`;
}

/** The dungeon group the finder has for the player: a line under the header, and the window for its offer and Ready. See docs/architecture/client.md → Dungeon finder. */
export class DungeonFinderCard {
  private readonly line: HTMLElement;
  private overlay: HTMLElement | null = null;
  private finder: DungeonFinderState | undefined;
  /** What the finder said last, so the same words are shown once. */
  private note: string | undefined;
  private endsAt = 0;
  private waitingSince = 0;
  private isConnected = true;
  private isSending = false;
  /** Questions that already opened the window once, so one the player put away stays away. */
  private readonly asked = new Set<string>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly unsubscribes: (() => void)[];

  constructor(private readonly gameClient: GameClient, private readonly options: DungeonFinderCardOptions) {
    this.line = document.getElementById('dungeon-finder-line')!;
    this.line.onclick = () => this.open();
    this.unsubscribes = [
      gameClient.onConnection((connected) => {
        this.isConnected = connected;
        this.isSending = false;
        this.paintLater();
      }),
      gameClient.onServerError(() => {
        this.isSending = false;
        this.paintLater();
      }),
      gameClient.subscribe(state => this.onState(state), { replay: true }),
    ];
    this.timer = setInterval(() => this.tick(), TICK_MS);
    current = this;
  }

  destroy(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    clearInterval(this.timer);
    this.close();
    setHtml(this.line, '');
    this.line.hidden = true;
    if (current === this) current = null;
  }

  /** Whether the finder had anything to show. */
  open(): boolean {
    if (!this.finder) return false;
    if (this.finder.step === 'queued') this.options.openChoice();
    else this.openWindow();
    return true;
  }

  private onState(state: ServerStateMessage): void {
    const before = this.finder;
    this.finder = state.social?.dungeonFinder;
    this.isSending = false;
    if (this.finder !== before) this.noteTimes(this.finder);
    const news = state.social?.dungeonFinderNote;
    this.announce(before, state, news !== this.note);
    this.note = news;
    this.paintLater();
    if (!this.finder || this.finder.step === 'queued') this.closeOnceOver();
    else this.openIfAsked();
  }

  private closeOnceOver(): void {
    deferWhilePressed(document.body, () => {
      if (!this.finder || this.finder.step === 'queued') this.close();
    });
  }

  /** Times count from when they arrived, so a wrong clock on the player's device doesn't matter. */
  private noteTimes(finder: DungeonFinderState | undefined): void {
    if (!finder) return;
    if (finder.step === 'queued') this.waitingSince = finder.waitedMs === undefined ? finder.since : Date.now() - finder.waitedMs;
    else this.endsAt = finder.leftMs === undefined ? finder.expiresAt : Date.now() + finder.leftMs;
  }

  private announce(before: DungeonFinderState | undefined, state: ServerStateMessage, isNews: boolean): void {
    if (state.dungeon) {
      if (before?.step === 'ready' && !this.finder && this.options.opensItself) this.options.showBattle();
      return;
    }
    const note = state.social?.dungeonFinderNote;
    const wasAway = !before && !this.finder && isNews;
    const text = wasAway ? note : finderEndedText(before, this.finder, note);
    if (text) showMapToast(document.body, text);
  }

  private tick(): void {
    if (!this.finder) return;
    this.openIfAsked();
    this.paintTimes();
  }

  private openIfAsked(): void {
    const key = finderPromptKey(this.gameClient.lastState);
    if (!key || !this.options.opensItself || this.asked.has(key)) return;
    if (cutsceneShowing() || document.querySelector('.confirm-overlay')) return;
    deferWhilePressed(document.body, () => {
      if (this.asked.has(key) || finderPromptKey(this.gameClient.lastState) !== key) return;
      this.openWindow();
    });
  }

  private openWindow(): void {
    const key = finderPromptKey(this.gameClient.lastState);
    if (key) this.asked.add(key);
    if (this.overlay) {
      bringToFront(this.overlay);
      return;
    }
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal finder-modal" role="dialog" aria-labelledby="finder-group-title">
        <div class="player-options-header">
          <span class="player-options-title" id="finder-group-title"></span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="finder-body">
          <p class="finder-dungeon"></p>
          <p class="finder-time"></p>
          <div class="finder-details"></div>
        </div>
        <div class="finder-actions"></div>
      </div>`;
    overlay.addEventListener('click', (e) => {
      const target = e.target as Element;
      if (target === overlay || target.closest('.player-options-close')) this.close();
      const action = target.closest<HTMLElement>('[data-finder]')?.dataset.finder;
      if (action) this.act(action);
    });
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.paint();
    bringToFront(overlay, () => this.close(), { view: 'dungeon_group' });
    wireFocusOnInteract(overlay);
  }

  private close(): void {
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }

  private act(action: string): void {
    const { finder, gameClient } = this;
    const state = gameClient.lastState;
    if (!finder || finder.step === 'queued' || !state) return;
    switch (action) {
      case 'accept': return this.send(gameClient.sendAnswerDungeonOffer(finder.groupId, true));
      case 'decline': return this.send(gameClient.sendAnswerDungeonOffer(finder.groupId, false));
      case 'ready': return this.send(gameClient.sendReadyDungeonGroup(finder.groupId, true));
      case 'not_ready': return this.send(gameClient.sendReadyDungeonGroup(finder.groupId, false));
      case 'ask': return this.send(gameClient.sendReadyDungeonGroup(finder.groupId, true));
      case 'later': return this.close();
      case 'leave': return void this.leave();
      case 'go':
        this.close();
        if (isGroupStep(finder)) this.options.goToRoom(finder.roomId);
        return;
      case 'set_off': {
        const invite = groupInvite(state);
        if (invite) this.send(gameClient.sendAcceptPartyInvite(invite.partyId));
      }
    }
  }

  private send(sent: boolean): void {
    this.isSending = sent;
    if (!sent) showMapToast(document.body, OFFLINE_NOTICE);
    this.paint();
  }

  private async leave(): Promise<void> {
    const leave = await confirmDialog({
      title: 'Leave this dungeon group?',
      body: 'The group ends for everyone. If you joined their party, you leave that too. You then wait a few minutes before you can look for a group again.',
      confirmLabel: 'Leave group',
      cancelLabel: 'Stay',
      danger: true,
    });
    if (leave && isGroupStep(this.finder)) this.send(this.gameClient.sendLeaveDungeonFinder());
  }

  private paintLater(): void {
    deferWhilePressed(this.line, () => this.paintLine());
    if (this.overlay) deferWhilePressed(this.overlay, () => this.paint());
  }

  private nameOf(dungeonId: string): string {
    return this.options.getDungeon(dungeonId)?.name ?? 'a dungeon';
  }

  private paintLine(): void {
    const { finder } = this;
    const state = this.gameClient.lastState;
    this.line.hidden = !finder || !state;
    if (!finder || !state) {
      setHtml(this.line, '');
      return;
    }
    const { title, sub, isUrgent } = finderLine(state, finder, id => this.nameOf(id));
    this.line.dataset.urgent = String(isUrgent);
    setHtml(this.line, `
      <span class="finder-line-icon" aria-hidden="true">🗝️</span>
      <span class="finder-line-text">
        <span class="finder-line-title">${escapeHtml(title)}</span>
        <span class="visually-hidden">.</span>
        <span class="finder-line-sub">${escapeHtml(sub)}</span>
      </span>
      <span class="finder-line-time"></span>
      <span class="finder-line-open" aria-hidden="true">›</span>`);
    this.paintTimes();
  }

  private paint(): void {
    const { finder, overlay } = this;
    const state = this.gameClient.lastState;
    if (!overlay || !finder || finder.step === 'queued' || !state) return;
    const title = finder.step === 'offer' ? 'Group found' : finder.step === 'ready' ? 'Are you ready?' : 'Your dungeon group';
    overlay.querySelector('.player-options-title')!.textContent = title;
    overlay.querySelector('.finder-dungeon')!.textContent = this.nameOf(finder.dungeonId);
    setHtml(overlay.querySelector('.finder-details')!, finder.step === 'offer' ? offerHtml(finder, state) : groupHtml(finder, state));
    setHtml(overlay.querySelector('.finder-actions')!, this.actionsHtml(finder, state));
    this.paintTimes();
  }

  private actionsHtml(finder: DungeonFinderOffer | DungeonFinderGroup, state: ServerStateMessage): string {
    const disabled = this.isSending || !this.isConnected;
    if (finder.step === 'offer') {
      return buttonHtml('decline', 'Decline', { disabled })
        + buttonHtml('accept', finder.answered ? 'Accepted' : 'Accept', { isMain: true, disabled: disabled || !!finder.answered });
    }
    if (finder.step === 'ready') {
      const isAsking = finderPromptKey(state) !== null;
      return (isAsking ? buttonHtml('later', 'Not yet') : buttonHtml('not_ready', 'Not ready', { disabled }))
        + buttonHtml('ready', isAsking ? 'Ready' : 'You\'re ready', { isMain: true, disabled: disabled || !isAsking });
    }
    const errand = groupErrand(state, finder);
    const label = ERRAND_BUTTONS[errand];
    return buttonHtml('leave', 'Leave group', { disabled })
      + (label ? buttonHtml(errand, label, { isMain: true, disabled }) : buttonHtml('later', 'Close', { isMain: true }));
  }

  /** Apart from the rest, so a passing second rebuilds nothing. */
  private paintTimes(): void {
    const { finder } = this;
    if (!finder) return;
    const left = this.endsAt - Date.now();
    const isShort = finder.step === 'offer' || finder.step === 'ready';
    const short = finder.step === 'queued' ? minutesText(Math.max(0, Date.now() - this.waitingSince)) : isShort ? `${Math.max(0, Math.ceil(left / 1000))} s` : minutesText(left);
    setText(this.line.querySelector('.finder-line-time'), short === 'under a minute' ? '< 1 min' : short);
    const long = !this.isConnected ? 'Reconnecting…'
      : left <= 0 ? 'Time is up.'
        : finder.step === 'offer' && !finder.answered ? `Answer within ${secondsText(left)}.`
          : finder.step === 'ready' && finderPromptKey(this.gameClient.lastState) ? `Press Ready within ${secondsText(left)}.`
            : isShort ? `The others have ${secondsText(left)}.`
              : `The group waits ${left < 60_000 ? 'for under a minute' : `for ${minutesText(left)}`} more.`;
    setText(this.overlay?.querySelector('.finder-time') ?? null, long);
  }
}

let current: DungeonFinderCard | null = null;

/** Shows the player's dungeon group, or their choice while they wait. False when they have neither. */
export function showDungeonGroup(): boolean {
  return current?.open() ?? false;
}

function setText(el: Element | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}
