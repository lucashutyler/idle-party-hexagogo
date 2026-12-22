import type { ChatMessage, MessageRequest } from '@idle-party-rpg/shared';
import { escapeChatHtml, formatChatDay, formatChatTime } from './chatModel';

/** The requests this device knows of, oldest first. */
export class RequestList {
  private requests: MessageRequest[] = [];

  /** Without `full`, only the requests that changed; one without messages has gone. */
  update(incoming: readonly MessageRequest[], full: boolean): void {
    const names = new Set(incoming.map(r => r.username));
    const kept = full ? [] : this.requests.filter(r => !names.has(r.username));
    this.requests = [...kept, ...incoming.filter(r => r.messages.length > 0)];
  }

  /** Newest first, without anyone the player has blocked since. */
  shown(isBlocked: (username: string) => boolean): MessageRequest[] {
    return this.requests.filter(r => !isBlocked(r.username)).reverse();
  }
}

export function newestRequestAt(requests: readonly MessageRequest[]): number {
  return Math.max(0, ...requests.flatMap(r => r.messages.map(m => m.timestamp)));
}

export function requestsRowHtml(count: number, unseen: boolean): string {
  if (count === 0) return '';
  return `
    <button type="button" class="chat-thread chat-requests-row${unseen ? ' has-unread' : ''}">
      <span class="chat-thread-avatar" aria-hidden="true">✉️</span>
      <span class="chat-thread-main">
        <span class="chat-thread-who">Message requests (${count})</span>
        <span class="chat-thread-last">From players you don't know</span>
      </span>
      <span class="chat-thread-dot"></span>
    </button>`;
}

function lineHtml(message: ChatMessage): string {
  return `<div class="chat-request-line"><span class="chat-msg-time">${formatChatDay(message.timestamp)} ${formatChatTime(message.timestamp)}</span>${escapeChatHtml(message.text)}</div>`;
}

export function requestCardsHtml(requests: readonly MessageRequest[], aboutOf: (username: string) => string): string {
  if (requests.length === 0) return '<div class="ui-empty chat-empty">No message requests.</div>';
  const cards = requests.map(({ username, messages }) => {
    const name = escapeChatHtml(username);
    const about = aboutOf(username);
    const button = (action: string, label: string, tone = ''): string =>
      `<button type="button" class="chat-request-btn${tone}" data-request-action="${action}" data-username="${name}" aria-label="${label} ${name}">${label}</button>`;
    return `
      <div class="chat-request" role="group" aria-label="Message request from ${name}">
        <div class="chat-request-head">
          <button type="button" class="chat-request-name" data-request-action="profile" data-username="${name}">${name}</button>
          ${about ? `<span class="chat-request-about">${escapeChatHtml(about)}</span>` : ''}
        </div>
        ${messages.map(lineHtml).join('')}
        <div class="chat-request-actions">
          ${button('accept', 'Accept', ' chat-request-accept')}${button('decline', 'Decline')}${button('block', 'Block', ' chat-request-danger')}${button('report', 'Report', ' chat-request-danger')}
        </div>
      </div>`;
  }).join('');
  return `<div class="chat-requests-note">They aren't told whether you have seen this. Accept to reply.</div>${cards}`;
}
