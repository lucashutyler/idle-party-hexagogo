import type { ChatMessage } from '@idle-party-rpg/shared';
import { CHANNEL_LABELS, MOTD_LABEL, escapeChatHtml, senderTagHtml } from './chatModel';
import type { ChatPreview } from './chatModel';
import { tHtml } from '../i18n';
import { reducedMotion } from './motion';
import { deferWhilePressed, setHtml } from './render';

const SWIPE_MIN_PX = 28;
const CLICK_AFTER_SWIPE_MS = 350;
const PEEK_MS = 6000;
/** These pop up in full over the strip when they arrive, since one line hides most of a message. */
const PEEK_CHANNELS = new Set(['dm', 'party', 'guild', 'alliance']);

export interface SwipeHandlers {
  onSwipeUp?: () => void;
  onSwipeDown?: () => void;
}

/** Touch swipes only. Needs `touch-action: none` on `el`, or the browser takes the gesture over and cancels the pointer. */
export function wireVerticalSwipe(el: HTMLElement, handlers: SwipeHandlers): void {
  let startX = 0;
  let startY = 0;
  let activePointer: number | null = null;
  let swipedAt = -Infinity;

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    activePointer = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
  });
  el.addEventListener('pointercancel', () => { activePointer = null; });
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    const dy = e.clientY - startY;
    if (Math.abs(dy) < SWIPE_MIN_PX || Math.abs(dy) < Math.abs(e.clientX - startX)) return;
    swipedAt = performance.now();
    if (dy < 0) handlers.onSwipeUp?.();
    else handlers.onSwipeDown?.();
  });
  el.addEventListener('click', (e) => {
    if (performance.now() - swipedAt > CLICK_AFTER_SWIPE_MS) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

/** "now", "5m", "2h", "3d". */
export function shortAge(timestamp: number, now: number = Date.now()): string {
  const mins = Math.floor((now - timestamp) / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function senderName(preview: Pick<ChatPreview, 'own'>, message: ChatMessage): string {
  return preview.own ? 'You' : message.senderUsername || 'Server';
}

function whereLabel(message: ChatMessage): string {
  return message.kind === 'motd' ? MOTD_LABEL : CHANNEL_LABELS[message.channelType] ?? '';
}

/** Two lines: who and where above, the message below, each cut only at the strip's full width. */
function previewHtml(preview: ChatPreview, message: ChatMessage, arriving: boolean): string {
  const channel = escapeChatHtml(message.channelType);
  const lineClass = `chat-strip-line${message.channelType === 'server' ? ' chat-strip-dim' : ''}${arriving ? ' chat-strip-arrive' : ''}`;
  return `<span class="chat-strip-dot" data-ch="${channel}"></span>`
    + `<span class="${lineClass}">`
    + '<span class="chat-strip-head">'
    + `<span class="chat-strip-sender" data-ch="${channel}">${escapeChatHtml(senderName(preview, message))}${preview.own ? '' : senderTagHtml(message)}</span>`
    + `<span class="chat-strip-where">${escapeChatHtml(whereLabel(message))} · ${shortAge(message.timestamp)}</span>`
    + '</span>'
    + `<span class="chat-strip-text">${escapeChatHtml(message.text)}</span>`
    + '</span>';
}

function peekHtml(preview: ChatPreview, message: ChatMessage): string {
  const channel = escapeChatHtml(message.channelType);
  return `<span class="chat-peek-head"><span class="chat-strip-sender" data-ch="${channel}">${escapeChatHtml(senderName(preview, message))}${preview.own ? '' : senderTagHtml(message)}</span>`
    + `<span class="chat-strip-where">${escapeChatHtml(whereLabel(message))}${preview.mention ? ' · mentioned you' : ''}</span></span>`
    + `<span class="chat-peek-text">${escapeChatHtml(message.text)}</span>`;
}

/** The cue class goes once it has played, or a strip hidden and shown again (rotation, resize) would replay it. */
function settleArrival(line: Element | null): void {
  if (!line) return;
  const settle = () => line.classList.remove('chat-strip-arrive');
  line.addEventListener('animationend', settle, { once: true });
  line.addEventListener('animationcancel', settle, { once: true });
}

/**
 * The phone's chat preview, painted inside the strip's existing button: two lines, plus a bubble with the whole
 * message when a DM, a party, guild or alliance line, or a mention arrives. See docs/architecture/client.md → Chat.
 */
export class ChatStrip {
  private labelEl: HTMLElement | null;
  private slot: HTMLElement;
  private peekEl: HTMLButtonElement;
  private peekTimer: ReturnType<typeof setTimeout> | undefined;
  private peekedId = '';
  /** The log's newest timestamp at the last paint; null until there is one, so what is there at load never animates. */
  private knownAt: number | null = null;

  constructor(slot: HTMLElement, onOpen: () => void) {
    this.slot = slot;
    this.labelEl = slot.querySelector('.chat-strip-open-label');
    const button = slot.querySelector<HTMLElement>('.chat-strip-open');
    if (button) wireVerticalSwipe(button, { onSwipeUp: onOpen });
    this.peekEl = document.createElement('button');
    this.peekEl.type = 'button';
    this.peekEl.className = 'chat-peek';
    this.peekEl.hidden = true;
    this.peekEl.addEventListener('click', () => {
      this.hidePeek();
      onOpen();
    });
    slot.appendChild(this.peekEl);
  }

  render(preview: ChatPreview): void {
    const label = this.labelEl;
    if (!label) return;
    const message = preview.message;
    const arriving = this.takeArrival(preview);
    deferWhilePressed(this.slot, () => {
      this.slot.classList.toggle('has-preview', !!message);
      this.slot.classList.toggle('has-unread', preview.unread);
      this.slot.classList.toggle('has-mention', preview.mention);
      this.slot.classList.toggle('has-request', preview.request === true);
      if (message) this.slot.dataset.ch = message.channelType;
      else delete this.slot.dataset.ch;
      setHtml(label, message ? previewHtml(preview, message, arriving) : tHtml('nav.chat'));
      if (arriving) settleArrival(label.querySelector('.chat-strip-arrive'));
    });
    if (!preview.unread || (message?.removed && message.id === this.peekedId)) this.hidePeek();
    else if (arriving && message && (preview.mention || PEEK_CHANNELS.has(message.channelType))) this.showPeek(preview, message);
  }

  private showPeek(preview: ChatPreview, message: ChatMessage): void {
    this.peekedId = message.id;
    this.peekEl.innerHTML = peekHtml(preview, message);
    this.peekEl.dataset.ch = preview.mention ? 'mention' : message.channelType;
    this.peekEl.setAttribute('aria-label', `${senderName(preview, message)}: ${message.text}. Open chat`);
    this.peekEl.hidden = false;
    this.peekEl.classList.remove('chat-peek-in');
    void this.peekEl.offsetWidth;
    if (!reducedMotion()) this.peekEl.classList.add('chat-peek-in');
    clearTimeout(this.peekTimer);
    this.peekTimer = setTimeout(() => this.hidePeek(), PEEK_MS);
  }

  private hidePeek(): void {
    clearTimeout(this.peekTimer);
    this.peekTimer = undefined;
    this.peekEl.hidden = true;
  }

  /** Only a line newer than anything in the log at the last paint arrives, so a block or unblock never replays one. */
  private takeArrival(preview: ChatPreview): boolean {
    const message = preview.message;
    const knownAt = this.knownAt;
    const latest = Math.max(preview.latestAt, message?.timestamp ?? 0);
    if (latest > 0) this.knownAt = Math.max(knownAt ?? 0, latest);
    if (!message || knownAt === null) return false;
    return preview.unread && message.timestamp > knownAt && !reducedMotion();
  }
}
