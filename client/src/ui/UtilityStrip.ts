import type { GameClient } from '../network/GameClient';
import { t, tHtml } from '../i18n';
import { navIconHtml, newQuestHere, readyQuestCount } from './BottomNav';
import { countText } from './countText';

export interface UtilityStripActions {
  onOpenChat(): void;
  onOpenQuests(): void;
}

/** Phone row above the nav: the chat slot and the Quests button. CSS hides it while chat is open and on the desktop grid. */
export class UtilityStrip {
  private questBadge: HTMLElement;
  private chatCount: HTMLElement;
  private questButton: HTMLElement;
  private chatName: HTMLElement;

  constructor(gameClient: GameClient, actions: UtilityStripActions) {
    const container = document.getElementById('utility-strip')!;
    container.setAttribute('aria-label', t('nav.shortcuts'));
    container.innerHTML = `
      <div id="chat-strip-slot">
        <button type="button" class="chat-strip-open">
          <span class="chat-strip-open-name visually-hidden">${tHtml('nav.openChat')}</span>
          <span class="chat-strip-open-icon" aria-hidden="true">💬</span>
          <span class="chat-strip-open-label">${tHtml('nav.chat')}</span>
          <span class="chat-strip-open-count" aria-hidden="true"></span>
        </button>
      </div>
      <button type="button" class="utility-quests" aria-label="${tHtml('nav.quests')}">
        <span class="nav-icon">${navIconHtml('quests', tHtml('nav.quests'), '📜')}</span>
        <span class="utility-quests-badge"></span>
      </button>
    `;
    this.questBadge = container.querySelector('.utility-quests-badge')!;
    this.chatCount = container.querySelector('.chat-strip-open-count')!;
    this.questButton = container.querySelector('.utility-quests')!;
    this.chatName = container.querySelector('.chat-strip-open-name')!;
    container.querySelector('.chat-strip-open')!.addEventListener('click', () => actions.onOpenChat());
    this.questButton.addEventListener('click', () => actions.onOpenQuests());

    gameClient.subscribe((state) => {
      const ready = readyQuestCount(state.activeQuests);
      const fresh = ready === 0 && newQuestHere(state);
      this.questBadge.textContent = ready > 0 ? countText(ready) : '';
      this.questBadge.classList.toggle('visible', ready > 0 || fresh);
      this.questBadge.classList.toggle('utility-quests-new', fresh);
      const detail = ready > 0 ? t('nav.ready', { count: ready, shown: countText(ready) }) : fresh ? t('nav.newQuestHere') : '';
      this.questButton.setAttribute('aria-label', detail ? t('nav.tabWithDetail', { tab: t('nav.quests'), detail }) : t('nav.quests'));
    }, { replay: true });
  }

  setChatUnread(count: number): void {
    this.chatCount.textContent = count > 0 ? countText(count) : '';
    this.chatCount.classList.toggle('visible', count > 0);
    this.chatName.textContent = count > 0
      ? t('nav.tabWithDetail', { tab: t('nav.openChat'), detail: t('nav.unread', { count, shown: countText(count) }) })
      : t('nav.openChat');
  }
}
