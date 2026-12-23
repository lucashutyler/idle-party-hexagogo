import type { GameClient } from '../network/GameClient';
import type { NotificationEntry, NotificationNavigationTarget, PartyInvite, PartyJoinRequest, PushTarget } from '@idle-party-rpg/shared';
import { isWorldEventNotice, pushNavigationWithoutEntry, resolveNotificationNavigation } from '@idle-party-rpg/shared';
import { confirmDialog } from './ConfirmDialog';
import { showDungeonGroup } from './DungeonFinderCard';
import { bringToFront, dismissModals, release, wireFocusOnInteract } from './ModalStack';
import { PartyInviteCard } from './PartyInviteCard';
import { deferWhilePressed, setHtml } from './render';
import { showToast } from './Toast';

const PARTY_INVITE_EVENT = 'party_invite_received';
const PARTY_JOIN_REQUEST_EVENT = 'party_join_request';
const DUNGEON_GROUP_EVENTS = new Set(['dungeon_group_found', 'dungeon_group_ready']);
/** These show as party cards or open the dungeon group's window, rather than toasts. */
const CARD_EVENTS = new Set([PARTY_INVITE_EVENT, PARTY_JOIN_REQUEST_EVENT, ...DUNGEON_GROUP_EVENTS]);

interface LiveParty {
  invites: readonly PartyInvite[];
  requests: readonly PartyJoinRequest[];
}

/**
 * An invite notification with nothing pending from its party or its inviter (a restart gives a solo party a new id),
 * or a request to join that is no longer open. Its row says so and goes nowhere.
 */
function endedNote(entry: NotificationEntry, live: LiveParty): string | null {
  if (entry.eventKey === PARTY_INVITE_EVENT) {
    const partyId = entry.payload?.partyId;
    const inviter = entry.payload?.inviterUsername;
    return live.invites.some(i => i.partyId === partyId || i.inviterUsername === inviter) ? null : 'This invite has ended.';
  }
  if (entry.eventKey === PARTY_JOIN_REQUEST_EVENT) {
    const requester = entry.payload?.requesterUsername;
    return live.requests.some(r => r.requesterUsername === requester) ? null : 'This request has been answered.';
  }
  return null;
}

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

/**
 * Global notification bell + dropdown inbox + live toasts + party invite cards. The bell mounts into the
 * top HUD's bell slot when present; the rest lives in #notification-center-root.
 */
export class NotificationCenter {
  private root: HTMLElement;
  private bellButton: HTMLButtonElement;
  private inviteCard: PartyInviteCard;
  private dropdown: HTMLElement | null = null;
  private notifications: NotificationEntry[] = [];
  private live: LiveParty = { invites: [], requests: [] };

  constructor(
    private gameClient: GameClient,
    private onNavigate: (target: NotificationNavigationTarget) => void,
    private isOnScreen: (notification: NotificationEntry) => boolean = () => false,
  ) {
    this.root = document.getElementById('notification-center-root')!;

    this.bellButton = document.createElement('button');
    this.bellButton.className = 'notif-bell-btn';
    this.bellButton.setAttribute('aria-label', 'Notifications');
    this.bellButton.innerHTML = `
      <span class="notif-bell-icon">🔔</span>
      <span class="notif-bell-badge"></span>
    `;
    this.bellButton.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDropdown();
    });
    const hudSlot = document.querySelector<HTMLElement>('#top-hud .top-hud-bell-slot');
    (hudSlot ?? this.root).appendChild(this.bellButton);

    this.inviteCard = new PartyInviteCard(gameClient, () => {
      dismissModals();
      this.onNavigate({ kind: 'party' });
    }, () => {
      dismissModals();
      this.onNavigate({ kind: 'people_here' });
    });
    this.root.appendChild(this.inviteCard.root);

    document.addEventListener('click', () => this.closeDropdown());

    this.gameClient.subscribe((state) => {
      this.notifications = state.social?.notifications ?? [];
      this.live = { invites: state.social?.pendingInvites ?? [], requests: state.social?.joinRequests ?? [] };
      this.updateBadge();
      if (this.dropdown) deferWhilePressed(this.dropdown, () => this.renderDropdownList());
    }, { replay: true });

    this.gameClient.onNotification((notification) => {
      if (this.isOnScreen(notification)) {
        this.gameClient.sendMarkNotificationRead(notification.id);
        return;
      }
      // WorldEventToasts already says that one started.
      if (!isWorldEventNotice(notification.id)) this.showToast(notification);
    });
  }

  private unreadCount(): number {
    return this.notifications.filter(n => n.readAt === null).length;
  }

  private updateBadge(): void {
    const badge = this.bellButton.querySelector('.notif-bell-badge') as HTMLElement;
    const count = this.unreadCount();
    badge.textContent = count > 9 ? '9+' : String(count);
    badge.classList.toggle('visible', count > 0);
    this.bellButton.setAttribute('aria-label', count > 0 ? `Notifications, ${badge.textContent} unread` : 'Notifications');
  }

  private toggleDropdown(): void {
    if (this.dropdown) {
      this.closeDropdown();
    } else {
      this.openDropdown();
    }
  }

  private openDropdown(): void {
    if (this.dropdown) return;

    const panel = document.createElement('div');
    panel.className = 'notif-dropdown';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notifications');
    panel.addEventListener('click', (e) => e.stopPropagation());
    panel.innerHTML = `
      <div class="notif-dropdown-header">
        <span class="notif-dropdown-title">Notifications</span>
        <div class="notif-dropdown-actions">
          <button class="notif-mark-all-btn">Mark all read</button>
          <button class="notif-clear-all-btn">Clear all</button>
        </div>
      </div>
      <div class="notif-dropdown-list"></div>
    `;

    panel.querySelector('.notif-mark-all-btn')!.addEventListener('click', () => {
      this.gameClient.sendMarkAllNotificationsRead();
    });

    panel.querySelector('.notif-clear-all-btn')!.addEventListener('click', async () => {
      const clear = await confirmDialog({
        title: 'Clear all notifications?',
        body: "This can't be undone.",
        confirmLabel: 'Clear all',
        danger: true,
      });
      if (clear) this.gameClient.sendClearAllNotifications();
    });

    panel.querySelector('.notif-dropdown-list')!.addEventListener('click', (e) => this.onListClick(e));

    document.body.appendChild(panel);
    this.dropdown = panel;
    this.renderDropdownList();

    requestAnimationFrame(() => {
      const btnRect = this.bellButton.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const margin = 8;
      let left = btnRect.right - panelRect.width;
      left = Math.max(margin, Math.min(window.innerWidth - panelRect.width - margin, left));
      panel.style.left = `${left}px`;
      panel.style.top = `${btnRect.bottom + 6}px`;
      panel.classList.add('notif-dropdown-shown');
    });

    bringToFront(panel, () => this.closeDropdown(), { view: 'notifications' });
    wireFocusOnInteract(panel);
  }

  closeDropdown(): void {
    if (!this.dropdown) return;
    release(this.dropdown);
    this.dropdown.remove();
    this.dropdown = null;
  }

  private renderDropdownList(): void {
    if (!this.dropdown) return;
    const list = this.dropdown.querySelector('.notif-dropdown-list') as HTMLElement;
    this.dropdown.querySelector<HTMLElement>('.notif-mark-all-btn')!.hidden = this.unreadCount() === 0;
    this.dropdown.querySelector<HTMLElement>('.notif-clear-all-btn')!.hidden = this.notifications.length === 0;

    if (this.notifications.length === 0) {
      setHtml(list, '<div class="notif-empty">No notifications yet.</div>');
      return;
    }

    const sorted = [...this.notifications].sort((a, b) => b.createdAt - a.createdAt);
    setHtml(list, sorted.map(n => {
      const ended = endedNote(n, this.live);
      return `
      <div class="notif-row${n.readAt === null ? ' notif-row-unread' : ''}${ended ? ' notif-row-ended' : ''}">
        <button class="notif-row-main" data-id="${n.id}">
          <span class="notif-row-dot"></span>
          <span class="notif-row-body">
            <span class="notif-row-title">${escapeHtml(n.title)}</span>
            <span class="notif-row-text">${escapeHtml(n.body)}${ended ? ` <span class="notif-row-ended-note">${ended}</span>` : ''}</span>
            <span class="notif-row-time">${relativeTime(n.createdAt)}</span>
          </span>
        </button>
        <button class="notif-row-dismiss" data-id="${n.id}" aria-label="Dismiss notification">×</button>
      </div>
    `;
    }).join(''));
  }

  private onListClick(e: Event): void {
    const target = e.target as Element;
    const dismiss = target.closest<HTMLElement>('.notif-row-dismiss');
    if (dismiss) {
      e.stopPropagation();
      this.gameClient.sendDismissNotification(dismiss.dataset.id!);
      return;
    }
    const row = target.closest<HTMLElement>('.notif-row-main');
    if (!row) return;
    const id = row.dataset.id!;
    this.gameClient.sendMarkNotificationRead(id);
    this.navigateFor(id);
  }

  /** Follows a push the player tapped. With no screen of its own to go to, it opens the list. */
  openFromPush(tapped: PushTarget): void {
    const { id, eventKey } = tapped;
    this.gameClient.sendMarkNotificationRead(id);
    const entry = this.notifications.find(n => n.id === id);
    const target = entry ? resolveNotificationNavigation(entry) : pushNavigationWithoutEntry(tapped);
    dismissModals();
    if (DUNGEON_GROUP_EVENTS.has(eventKey) && showDungeonGroup()) return;
    if (target.kind === 'none' || (entry && endedNote(entry, this.live))) this.openDropdown();
    else this.onNavigate(target);
  }

  /** Resolves and applies the click-to-navigate target for a notification, closing the dropdown if it navigates. */
  private navigateFor(id: string): void {
    const entry = this.notifications.find(n => n.id === id);
    if (!entry || endedNote(entry, this.live)) return;
    if (DUNGEON_GROUP_EVENTS.has(entry.eventKey) && showDungeonGroup()) {
      this.closeDropdown();
      return;
    }
    const target = resolveNotificationNavigation(entry);
    if (target.kind === 'none') return;
    this.onNavigate(target);
    this.closeDropdown();
  }

  private showToast(notification: NotificationEntry): void {
    if (CARD_EVENTS.has(notification.eventKey) && this.inviteCard.root.isConnected) return;
    showToast({
      kind: 'notif',
      title: notification.title,
      text: notification.body,
      onTap: () => {
        this.gameClient.sendMarkNotificationRead(notification.id);
        const target = resolveNotificationNavigation(notification);
        if (target.kind === 'none') return;
        dismissModals();
        this.onNavigate(target);
      },
    });
  }
}
