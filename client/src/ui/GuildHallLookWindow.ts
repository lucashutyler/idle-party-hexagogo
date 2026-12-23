import type { GuildHallStyles } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { renderAssetImg } from './assets';
import { HALL_ICON } from './guildHall';
import { ownGuildRank } from './guildPanel';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const FAILURE_CODES: ReadonlySet<string | undefined> = new Set(['guild_refused', 'rate_limited', 'view_only']);

function lookHtml(id: string | null, name: string, picture: string, { chosen }: GuildHallStyles, saving: boolean): string {
  const isChosen = id === (chosen ?? null);
  return `<button type="button" class="ui-row settings-row guild-look" data-look="${escapeHtml(id ?? '')}" aria-pressed="${isChosen}"${saving ? ' disabled' : ''}>
      <span class="guild-look-art" aria-hidden="true">${picture}</span>
      <span class="guild-look-text"><span class="guild-look-name">${escapeHtml(name)}</span>${isChosen ? '<span class="social-badge friend">In use</span>' : ''}</span>
    </button>`;
}

export function hallLooksHtml(styles: GuildHallStyles, saving: boolean): string {
  const hint = styles.owned.length === 0
    ? 'Your guild has no looks for its hall yet. They are perks: buy one under Level and perks.'
    : 'Members and visitors from an allied guild see it when they are in the hall. You can change it at any time.';
  return `<div class="guild-bank-note">${hint}</div>`
    + lookHtml(null, 'The usual look', HALL_ICON, styles, saving)
    + styles.owned.map(({ id, name }) => lookHtml(id, name, renderAssetImg('guild-hall', id, { label: name, alt: '', width: 192, height: 108 }), styles, saving)).join('');
}

/** The leader's list of looks for the guild hall; a tap changes it at once. */
export function openGuildHallLook(gameClient: GameClient): void {
  const guildId = gameClient.lastState?.social?.guild?.id;
  if (!guildId) return;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Guild hall look">
      <div class="player-options-header">
        <span class="player-options-title">Guild hall look</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-perk-news" role="status"></div>
      <div class="guild-bank-problem" role="alert"></div>
      <div class="guild-log-body" tabindex="0" role="region" aria-label="Looks"></div>
    </div>`;
  const body = overlay.querySelector<HTMLElement>('.guild-log-body')!;
  const news = overlay.querySelector('.guild-perk-news')!;
  const problem = overlay.querySelector('.guild-bank-problem')!;
  /** The look on its way to the server; null is the usual one. */
  let saving: { look: string | null } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const styles = (): GuildHallStyles | undefined => gameClient.lastState?.social?.guildHallStyles;
  const paint = (): void => deferWhilePressed(body, () => {
    const shown = styles();
    if (!shown) return;
    const held = body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.look : undefined;
    setHtml(body, hallLooksHtml(shown, saving !== undefined));
    if (held !== undefined && !saving) [...body.querySelectorAll<HTMLElement>('.guild-look')].find(el => el.dataset.look === held)?.focus({ preventScroll: true });
  });
  const settle = (): void => {
    saving = undefined;
    clearTimeout(timer);
  };
  const fail = (message: string): void => {
    settle();
    problem.textContent = message;
    paint();
  };
  const choose = (look: string | null): void => {
    if (saving || look === (styles()?.chosen ?? null)) return;
    news.textContent = '';
    problem.textContent = '';
    if (!gameClient.sendSetGuildHallStyle(guildId, look)) {
      fail(OFFLINE_NOTICE);
      return;
    }
    saving = { look };
    timer = setTimeout(() => fail(NO_ANSWER), ANSWER_TIMEOUT_MS);
    paint();
  };

  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (saving && FAILURE_CODES.has(code)) fail(message);
  });
  const unsubscribeState = gameClient.subscribe(({ social, username }) => {
    if (!social) return;
    if (social.guild?.id !== guildId || !social.guildHallStyles || ownGuildRank(social, username) !== 'leader') {
      close();
      return;
    }
    if (saving && saving.look === (social.guildHallStyles.chosen ?? null)) {
      settle();
      news.textContent = 'The look of your guild hall has changed.';
    }
    paint();
  });
  const close = (): void => {
    clearTimeout(timer);
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const look = target.closest<HTMLElement>('.guild-look');
    if (look) choose(look.dataset.look || null);
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  paint();
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_hall_look' });
  wireFocusOnInteract(overlay);
}
