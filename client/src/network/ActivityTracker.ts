import { ANALYTICS_MAX_EVENTS, ANALYTICS_MAX_STRETCH_MS, ANALYTICS_VISIT_GAP_MS, FRIEND_INVITE_SOURCE, isAnalyticsView } from '@idle-party-rpg/shared';
import type { AnalyticsBatch, AnalyticsDevice, AnalyticsEvent, AnalyticsView } from '@idle-party-rpg/shared';
import { setStackListener, topView } from '../ui/ModalStack';
import { pendingInviteCode } from './pendingInvite';
import { asksNotToBeTracked } from './trackingSignal';

/** Records which screens are looked at, and for how long. See docs/architecture/analytics.md. */

const ENDPOINT = '/api/activity';
const FLUSH_DELAY_MS = 3000;
const HEARTBEAT_MS = 60_000;
const VISIT_KEY = 'activityVisit';
const TABLET_MIN_PX = 600;

interface SavedVisit {
  id: string;
  at: number;
}

class ActivityTracker {
  private visit: SavedVisit;
  private readonly device = deviceKind();
  private readonly source = arrivalSource();
  private queue: AnalyticsEvent[] = [];
  private current: AnalyticsView | null = null;
  private screenView: AnalyticsView | null = null;
  /** False until the screen itself, not a window over it, has shown. */
  private screenCounted = false;
  private wasHidden = document.hidden;
  private since = Date.now();
  private flushTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.visit = this.resumeVisit();
    setStackListener(() => this.refresh());
    setInterval(() => {
      if (document.hidden) return;
      this.takeTime();
      this.flush();
    }, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.onHidden() : this.onShown()));
    // iOS Safari can close a page without a visibilitychange.
    window.addEventListener('pagehide', () => this.onHidden());
  }

  setScreen(view: AnalyticsView | null): void {
    if (view === this.screenView) return;
    this.screenView = view;
    this.screenCounted = false;
    this.refresh();
  }

  private refresh(): void {
    const overlay = topView();
    const next = overlay ?? this.screenView;
    if (next === this.current || !next) return;
    this.takeTime();
    this.current = next;
    const uncovered = !overlay && this.screenCounted;
    if (!overlay) this.screenCounted = true;
    this.push({ kind: 'view', view: next, ...(uncovered ? { back: true as const } : {}) });
  }

  private takeTime(): void {
    const now = Date.now();
    const ms = Math.min(now - this.since, ANALYTICS_MAX_STRETCH_MS);
    this.since = now;
    if (this.current && ms > 0 && !this.wasHidden) this.push({ kind: 'time', view: this.current, ms });
  }

  private onHidden(): void {
    this.takeTime();
    this.wasHidden = true;
    this.saveVisit();
    this.flush(true);
  }

  private onShown(): void {
    this.since = Date.now();
    this.wasHidden = false;
    if (Date.now() - this.visit.at < ANALYTICS_VISIT_GAP_MS) return;
    this.visit = { id: randomId(), at: Date.now() };
    this.saveVisit();
    if (this.current) this.push({ kind: 'view', view: this.current });
  }

  private push(event: AnalyticsEvent): void {
    this.queue.push(event);
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_DELAY_MS);
  }

  private flush(leaving = false): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (this.queue.length === 0) return;
    const events = this.queue.splice(0, ANALYTICS_MAX_EVENTS);
    this.visit.at = Date.now();
    this.saveVisit();
    const batch: AnalyticsBatch = { visitId: this.visit.id, device: this.device, ...(this.source ? { source: this.source } : {}), events };
    const body = JSON.stringify(batch);
    if (leaving && navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }))) return;
    fetch(ENDPOINT, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
      .catch(() => { this.queue = [...events, ...this.queue].slice(-ANALYTICS_MAX_EVENTS); });
  }

  private resumeVisit(): SavedVisit {
    try {
      const saved = JSON.parse(sessionStorage.getItem(VISIT_KEY) ?? 'null') as SavedVisit | null;
      if (saved?.id && Date.now() - saved.at < ANALYTICS_VISIT_GAP_MS) return saved;
    } catch {
      // An unreadable value starts a new visit.
    }
    return { id: randomId(), at: Date.now() };
  }

  private saveVisit(): void {
    try {
      sessionStorage.setItem(VISIT_KEY, JSON.stringify(this.visit));
    } catch {
      // Storage can be blocked; a reload then counts as a new visit.
    }
  }
}

let tracker: ActivityTracker | null = null;
let screen: { id: string; sub?: string } | null = null;

/** Does nothing for a browser that asks not to be tracked. */
export function startActivityTracking(): void {
  if (tracker || asksNotToBeTracked()) return;
  tracker = new ActivityTracker();
  showScreen();
}

export function noteScreen(id: string, sub?: string): void {
  screen = { id, sub };
  showScreen();
}

/** A sub-view opened; ignored unless its screen is the one showing. */
export function noteSubView(screenId: string, sub: string): void {
  if (screen?.id === screenId) noteScreen(screenId, sub);
}

function showScreen(): void {
  if (!screen) return;
  const withSub = `${screen.id}:${screen.sub}`;
  const view = isAnalyticsView(withSub) ? withSub : screen.id;
  tracker?.setScreen(isAnalyticsView(view) ? view : null);
}

function deviceKind(): AnalyticsDevice {
  if (!window.matchMedia?.('(pointer: coarse)').matches) return 'desktop';
  return Math.min(window.screen.width, window.screen.height) >= TABLET_MIN_PX ? 'tablet' : 'phone';
}

/** An invite link, `utm_source`, or the linking page's host. The code and the rest of the address stay here. */
function arrivalSource(): string | undefined {
  if (pendingInviteCode()) return FRIEND_INVITE_SOURCE;
  const campaign = new URLSearchParams(window.location.search).get('utm_source');
  if (campaign) return campaign;
  try {
    const host = new URL(document.referrer).hostname;
    return host === window.location.hostname ? undefined : host;
  } catch {
    return undefined;
  }
}

/** `crypto.randomUUID` is missing on plain http. */
function randomId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
