import type { ClientSocialState } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { allianceNote, allyHtml, offersInHtml, offersOutHtml } from './guildAlliance';
import type { AllianceAction } from './guildAlliance';
import { ownGuildRank } from './guildPanel';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const FAILURE_CODES: ReadonlySet<string | undefined> = new Set(['guild_refused', 'rate_limited', 'view_only']);
/** A whole guild name, or a tag in brackets. */
const MAX_TARGET = 20;

/** What to say once a state shows the change; null while it doesn't. */
type Outcome = (social: ClientSocialState) => string | null;

function alliedText(social: ClientSocialState): string | null {
  return social.guildAlliance ? `Your guild is now allied with ${social.guildAlliance.name}.` : null;
}

/** The leader's window: offer, answer, withdraw and end. See docs/architecture/social.md → Alliances. */
export function openGuildAlliance(gameClient: GameClient): void {
  const social = (): ClientSocialState | null => gameClient.lastState?.social ?? null;
  const isLeader = (): boolean => ownGuildRank(social(), gameClient.lastState?.username ?? '') === 'leader';
  const opened = social();
  if (!opened || !isLeader()) return;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Alliance">
      <div class="player-options-header">
        <span class="player-options-title">Alliance</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-perk-news" role="status"></div>
      <div class="guild-bank-problem" role="alert"></div>
      <div class="guild-log-body" tabindex="0" role="region" aria-label="Alliance">
        <div class="guild-alliance-now"></div>
        <div class="guild-alliance-in"></div>
        <form class="guild-alliance-form" novalidate>
          <label class="guild-form-field">
            <span class="guild-form-label">Guild name or tag</span>
            <input class="social-search" type="text" name="target" maxlength="${MAX_TARGET}" autocomplete="off" />
          </label>
          <button type="submit" class="social-action-btn add-friend">Offer an alliance</button>
        </form>
        <div class="guild-alliance-out"></div>
      </div>
    </div>`;
  const body = overlay.querySelector<HTMLElement>('.guild-log-body')!;
  const now = overlay.querySelector('.guild-alliance-now')!;
  const form = overlay.querySelector('form')!;
  const target = form.querySelector('input')!;
  const submit = form.querySelector('button')!;
  const offersIn = overlay.querySelector('.guild-alliance-in')!;
  const offersOut = overlay.querySelector('.guild-alliance-out')!;
  const news = overlay.querySelector('.guild-perk-news')!;
  const problem = overlay.querySelector('.guild-bank-problem')!;
  let waiting: Outcome | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownAlliance = opened.guildAlliance?.id;

  const paint = (): void => deferWhilePressed(body, () => {
    const current = social();
    if (!current) return;
    const held = body.contains(document.activeElement);
    const busy = waiting !== null;
    setHtml(now, current.guildAlliance
      ? `${allyHtml(current)}<button type="button" class="social-action-btn remove-friend guild-alliance-end"${busy ? ' disabled' : ''}>End alliance</button>`
      : `<p class="guild-ally-note">${allianceNote(current)}</p>`);
    form.hidden = !!current.guildAlliance;
    submit.disabled = busy;
    setHtml(offersIn, offersInHtml(current, busy));
    setHtml(offersOut, offersOutHtml(current, busy));
    const focused = document.activeElement;
    if (held && (!body.contains(focused) || focused?.closest('[hidden]') || focused?.matches(':disabled'))) body.focus({ preventScroll: true });
  });
  const settle = (): void => {
    waiting = null;
    clearTimeout(timer);
  };
  const fail = (message: string): void => {
    settle();
    problem.textContent = message;
    paint();
  };
  const ask = (send: () => boolean, outcome: Outcome): void => {
    if (waiting) return;
    news.textContent = '';
    problem.textContent = '';
    waiting = outcome;
    if (!send()) {
      fail(OFFLINE_NOTICE);
      return;
    }
    timer = setTimeout(() => fail(NO_ANSWER), ANSWER_TIMEOUT_MS);
    paint();
  };

  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (waiting && FAILURE_CODES.has(code)) fail(message);
  });
  const unsubscribeState = gameClient.subscribe((state) => {
    if (!state.social) return;
    if (!isLeader()) {
      close();
      return;
    }
    const outcome = waiting?.(state.social);
    if (outcome) {
      settle();
      problem.textContent = '';
      news.textContent = outcome;
    } else if (state.social.guildAlliance?.id !== shownAlliance) {
      news.textContent = alliedText(state.social) ?? 'The alliance has ended.';
    }
    shownAlliance = state.social.guildAlliance?.id;
    paint();
  });
  const close = (): void => {
    clearTimeout(timer);
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const offer = (): void => {
    const typed = target.value.trim();
    if (!typed) {
      problem.textContent = 'Type the other guild\'s name or tag.';
      target.focus();
      return;
    }
    const before = new Set((social()?.ownGuildAllianceOffers ?? []).map(o => o.guildId));
    ask(() => gameClient.sendOfferGuildAlliance(typed), (after) => {
      const sent = after.ownGuildAllianceOffers?.find(o => !before.has(o.guildId));
      const text = alliedText(after) ?? (sent ? `Your offer went to ${sent.name}. Their leader has 7 days to answer.` : null);
      if (text) target.value = '';
      return text;
    });
  };
  const act = (action: AllianceAction, guildId: string): void => {
    const listOf = (s: ClientSocialState | null) => (action === 'withdraw' ? s?.ownGuildAllianceOffers : s?.guildAllianceOffers) ?? [];
    const name = listOf(social()).find(o => o.guildId === guildId)?.name;
    if (!name) return;
    if (action === 'accept') {
      ask(() => gameClient.sendAnswerGuildAlliance(guildId, true), alliedText);
      return;
    }
    const send = action === 'withdraw' ? () => gameClient.sendWithdrawGuildAlliance(guildId) : () => gameClient.sendAnswerGuildAlliance(guildId, false);
    const done = action === 'withdraw' ? `You withdrew your offer to ${name}.` : `You declined the offer from ${name}.`;
    ask(send, after => alliedText(after) ?? (listOf(after).some(o => o.guildId === guildId) ? null : done));
  };
  const end = async (): Promise<void> => {
    const ally = social()?.guildAlliance;
    if (!ally || waiting) return;
    const agreed = await confirmDialog({
      title: `End the alliance with ${ally.name}?`,
      body: 'Alliance chat closes at once for both guilds. To ally again, one of you has to send a new offer.',
      confirmLabel: 'End alliance',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (!agreed || !overlay.isConnected) return;
    ask(() => gameClient.sendEndGuildAlliance(ally.id), after => (after.guildAlliance?.id === ally.id ? null : `Your guild is no longer allied with ${ally.name}.`));
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    offer();
  });
  overlay.addEventListener('click', (e) => {
    const clicked = e.target as HTMLElement;
    const button = clicked.closest<HTMLElement>('[data-alliance-action]');
    if (button) act(button.dataset.allianceAction as AllianceAction, button.dataset.guildId!);
    else if (clicked.closest('.guild-alliance-end')) void end();
    else if (clicked === overlay || clicked.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_alliance' });
  wireFocusOnInteract(overlay);
  paint();
}
