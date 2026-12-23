import type { FriendInviteLink, FriendInviteUse, ServerFriendInvitesMessage } from '@idle-party-rpg/shared';
import { FRIEND_INVITE_SLOTS } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE, isUnreadRefusal } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const DAY_MS = 24 * 60 * 60_000;

function daysLeftText(expiresAt: number, now: number): string {
  const days = Math.ceil((expiresAt - now) / DAY_MS);
  return days <= 1 ? 'Runs out within a day' : `Runs out in ${days} days`;
}

function linkHtml(link: FriendInviteLink, number: number, canShare: boolean, now: number): string {
  const id = escapeHtml(link.id);
  const button = (action: string, label: string, tone = ''): string =>
    `<button type="button" class="social-action-btn${tone}" data-invite="${action}" data-id="${id}" data-focus="${action}:${id}" aria-label="${label} link ${number}">${label}</button>`;
  return `
    <div class="friend-invite-link">
      <input class="social-search friend-invite-url" type="text" readonly data-focus="url:${id}" aria-label="Invite link ${number}" value="${escapeHtml(link.url)}" />
      <div class="friend-invite-send">
        ${canShare ? button('share', 'Share', ' add-friend') : ''}${button('copy', 'Copy', canShare ? '' : ' add-friend')}
      </div>
      <div class="friend-invite-foot">
        <span class="social-user-sub">${daysLeftText(link.expiresAt, now)}</span>
        ${button('revoke', 'Take back')}
      </div>
    </div>`;
}

function useHtml(use: FriendInviteUse): string {
  const when = new Date(use.usedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `
    <div class="friend-invite-use">
      <span class="friend-invite-name">${use.username ? escapeHtml(use.username) : 'Someone still picking a name'}</span>
      <span class="social-user-sub">Joined ${escapeHtml(when)}</span>
    </div>`;
}

export function friendInvitesHtml(view: ServerFriendInvitesMessage, opts: { canShare: boolean; sending: boolean; now: number }): string {
  const links = [...view.links].sort((a, b) => b.createdAt - a.createdAt);
  const used = [...view.used].sort((a, b) => b.usedAt - a.usedAt);
  const left = view.left > 0 ? `${view.left} of ${FRIEND_INVITE_SLOTS} invites left`
    : links.length > 0 ? 'No invites left. Take back a link nobody has used to make another.'
      : `All ${FRIEND_INVITE_SLOTS} of your invites have been used.`;
  const make = view.blocked
    ? `<div class="friend-invite-blocked"><span aria-hidden="true">🔒</span> ${escapeHtml(view.blocked)}</div>`
    : `${view.left > 0 ? `<button type="button" class="social-action-btn add-friend friend-invite-make" data-invite="make" data-focus="make"${opts.sending ? ' aria-disabled="true"' : ''}>Make a link</button>` : ''}
      <div class="friend-invite-left">${left}</div>`;
  return `
    <p class="friend-invite-intro">Know someone who doesn't play yet? Send them a link. They become your friend and join your party after the tutorial. Each link brings in one person and lasts 14 days.</p>
    ${view.worldFull && (!view.blocked || links.length > 0) ? '<p class="friend-invite-intro">The world is full. Your links still work.</p>' : ''}
    ${make}
    ${links.length > 0 ? `<div class="social-group-header">Links to send</div>${links.map((link, i) => linkHtml(link, i + 1, opts.canShare, opts.now)).join('')}` : ''}
    ${used.length > 0 ? `<div class="social-group-header">Joined from your links</div>${used.map(useHtml).join('')}` : ''}`;
}

/** The player's personal invite links. See docs/architecture/social.md → Invite a friend. */
export function openFriendInvites(gameClient: GameClient): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal friend-invites-modal" role="dialog" aria-label="Invite a friend">
      <div class="player-options-header">
        <span class="player-options-title">Invite a friend</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="friend-invites-status" role="status"></div>
      <div class="friend-invites-body"></div>
    </div>
  `;
  const body = overlay.querySelector('.friend-invites-body')!;
  const status = overlay.querySelector('.friend-invites-status')!;
  const canShare = typeof navigator.share === 'function';
  let view: ServerFriendInvitesMessage | null = null;
  let sending: 'make' | 'revoke' | null = null;
  let moveFocusTo = '';
  let problem = '';
  let friendsKey = JSON.stringify(gameClient.lastState?.social?.friends ?? []);

  const paint = (): void => deferWhilePressed(body, () => {
    const active = document.activeElement as HTMLElement | null;
    const held = active && body.contains(active) ? active.dataset.focus : undefined;
    const wanted = (held !== undefined || active === overlay || active === document.body) && moveFocusTo;
    moveFocusTo = '';
    if (view) setHtml(body, friendInvitesHtml(view, { canShare, sending: sending !== null, now: Date.now() }));
    else if (problem) setHtml(body, `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`);
    else setHtml(body, '<div class="ui-empty">Loading…</div>');
    const focus = wanted || held;
    if (!focus || active?.isConnected && !wanted) return;
    const next = [...body.querySelectorAll<HTMLElement>('[data-focus]')].find(el => el.dataset.focus === focus);
    (next ?? overlay).focus();
  });
  const request = (): void => {
    problem = gameClient.sendRequestFriendInvites() ? '' : OFFLINE_NOTICE;
    paint();
  };
  const change = (what: 'make' | 'revoke', sent: boolean): void => {
    sending = sent ? what : null;
    status.textContent = '';
    if (!sent) showMapToast(document.body, OFFLINE_NOTICE);
    paint();
  };

  const unsubscribeInvites = gameClient.onFriendInvites((message) => {
    const made = message.links.find(link => !view?.links.some(l => l.id === link.id));
    const tookBack = message.links.length < (view?.links.length ?? 0);
    if (sending === 'make' && made) {
      status.textContent = 'Link made. Send it to your friend.';
      moveFocusTo = `${canShare ? 'share' : 'copy'}:${made.id}`;
    } else if (sending === 'revoke' && tookBack) {
      status.textContent = 'Link taken back.';
      moveFocusTo = 'make';
    }
    view = message;
    sending = null;
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (code !== 'friend_refused' && !isUnreadRefusal(code)) return;
    sending = null;
    if (!view) problem = message;
    paint();
  });
  const unsubscribeConnection = gameClient.onConnection((connected) => {
    sending = null;
    if (connected) request();
    else paint();
  });
  const unsubscribeState = gameClient.subscribe((state) => {
    const key = JSON.stringify(state.social?.friends ?? []);
    if (key === friendsKey) return;
    friendsKey = key;
    request();
  });
  const close = (): void => {
    unsubscribeInvites();
    unsubscribeErrors();
    unsubscribeConnection();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const copy = async (link: FriendInviteLink, field: HTMLInputElement | null | undefined): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link.url);
      showMapToast(document.body, 'Link copied. Send it to your friend.');
    } catch {
      field?.focus();
      field?.select();
      showMapToast(document.body, 'Your browser wouldn\'t copy it. The link is selected: copy it from there.');
    }
  };
  const share = async (link: FriendInviteLink, field: HTMLInputElement | null | undefined): Promise<void> => {
    try {
      await navigator.share({ title: 'Idle Party RPG', text: 'Come and play Idle Party RPG with me.', url: link.url });
    } catch (err) {
      if ((err as Error | undefined)?.name !== 'AbortError') await copy(link, field);
    }
  };
  const revoke = async (link: FriendInviteLink): Promise<void> => {
    const sure = await confirmDialog({
      title: 'Take back this link?',
      body: 'It stops working, also for a friend you already sent it to. You get the invite back.',
      confirmLabel: 'Take back',
      cancelLabel: 'Keep it',
      danger: true,
    });
    if (sure) change('revoke', gameClient.sendRevokeFriendInvite(link.id));
  };

  overlay.addEventListener('focusin', (e) => {
    if ((e.target as Element).matches('.friend-invite-url')) (e.target as HTMLInputElement).select();
  });
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-invite]');
    if (button) {
      if (button.dataset.invite === 'make') {
        if (!sending) change('make', gameClient.sendCreateFriendInvite());
        return;
      }
      const link = view?.links.find(l => l.id === button.dataset.id);
      if (!link) return;
      const field = button.closest('.friend-invite-link')?.querySelector<HTMLInputElement>('.friend-invite-url');
      if (button.dataset.invite === 'share') void share(link, field);
      else if (button.dataset.invite === 'copy') void copy(link, field);
      else void revoke(link);
    } else if (target.closest('.guild-log-retry')) request();
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'friend_invites' });
  wireFocusOnInteract(overlay);
  request();
}
