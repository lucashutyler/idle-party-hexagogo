import {
  OPTIONAL_NOTIFICATION_EVENTS,
  NOTIFICATION_CATEGORY_META,
  WEEKLY_AWAY_DAYS,
  ALL_NOTIFICATION_CHANNELS,
  parseNotificationPreferences,
} from '@idle-party-rpg/shared';
import type { NotificationCategory, NotificationCategoryMeta, NotificationChannel, NotificationPreferences } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { renderQuietHours } from './QuietHoursSettings';
import { renderDigestSettings } from './DigestSettings';
import type { OutsideChannel } from './DigestSettings';
import { NO_DISCORD, renderDiscordSettings } from './DiscordSettings';
import type { DiscordStatus } from './DiscordSettings';
import { deferWhilePressed } from './render';
import { keepPlace } from './sameControl';
import { subscribeToPush, unsubscribeFromPush, getPushPermission, isPushSupported, needsHomeScreenForPush, isPushConfiguredOnServer } from '../network/PushNotifications';
import { guestRefusal } from './visiting';

const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  in_app: 'In-App',
  browser_push: 'Push',
  email: 'Email',
  discord: 'Discord',
};

const CATEGORY_NOTES: Readonly<Partial<Record<NotificationCategory, string>>> = {
  weekly: `Sent after the week ends, on Monday at 00:00 UTC. It stops if you haven't opened the game for ${WEEKLY_AWAY_DAYS} days.`,
};

/** Every category that has at least one registered event — categories with none stay hidden (no dead rows). */
function activeCategories(hasGuildRooms: boolean): NotificationCategoryMeta[] {
  const withEvents = new Set(OPTIONAL_NOTIFICATION_EVENTS.map(e => e.category).filter(category => category !== 'guild_combat' || hasGuildRooms));
  return NOTIFICATION_CATEGORY_META.filter(c => withEvents.has(c.category));
}

/** Fills in registry defaults for any event the player hasn't explicitly touched yet, except on a channel they turned off. */
export function resolvePreferences(saved: NotificationPreferences | undefined): NotificationPreferences {
  const events: Record<string, NotificationChannel[]> = {};
  for (const def of OPTIONAL_NOTIFICATION_EVENTS) {
    events[def.eventKey] = [...(saved?.events[def.eventKey] ?? def.defaultChannels.filter(ch => !saved?.channelDisabled[ch]))];
  }
  return {
    events,
    channelDisabled: { ...(saved?.channelDisabled ?? {}) },
    ...(saved?.quietHours ? { quietHours: { ...saved.quietHours } } : {}),
    ...(saved?.cadence ? { cadence: { ...saved.cadence } } : {}),
  };
}

/**
 * `channelDisabled[channel]` drives the master checkbox's checked state, so keep it a pure derived
 * value — true only when nothing uses this channel — rather than an independently-toggled flag. That
 * way the master checkbox always reads "checked" whenever at least one event still uses the channel,
 * regardless of whether it changed via the master, a bulk button, or a single per-event checkbox.
 */
function syncChannelDisabled(prefs: NotificationPreferences, channel: NotificationChannel): void {
  prefs.channelDisabled[channel] = !OPTIONAL_NOTIFICATION_EVENTS.some(def => prefs.events[def.eventKey].includes(channel));
}

type EmailProblem = 'bounce' | 'complaint';

interface EmailStatus {
  configured: boolean;
  problem?: EmailProblem | null;
}

// Not cached: a bounce can stop email at any time.
async function fetchEmailStatus(): Promise<EmailStatus> {
  try {
    const res = await fetch('/api/notifications/email-configured', { credentials: 'include' });
    return await res.json() as EmailStatus;
  } catch {
    return { configured: false };
  }
}

const EMAIL_PROBLEMS: Readonly<Record<EmailProblem, string>> = {
  bounce: 'We stopped sending you notification emails because your address sent one back.',
  complaint: 'We stopped sending you notification emails because one was marked as spam.',
};

function renderEmailProblem(container: HTMLElement, problem: EmailProblem): void {
  container.hidden = false;
  container.innerHTML = `
    <p>${EMAIL_PROBLEMS[problem]} Sign-in codes still go out.</p>
    <button type="button" class="pixel-btn notif-email-resume">Send me email again</button>
  `;
  const button = container.querySelector('button')!;
  button.addEventListener('click', async () => {
    button.disabled = true;
    const refusal = await resumeEmail();
    if (!refusal) {
      container.hidden = true;
      return;
    }
    button.disabled = false;
    container.querySelector('p')!.textContent = refusal;
  });
}

/** Why it didn't work, or null when email is on again. */
async function resumeEmail(): Promise<string | null> {
  try {
    const res = await fetch('/api/notifications/email-resume', { method: 'POST', credentials: 'include' });
    if (res.ok) return null;
    const { error } = await res.json() as { error?: string };
    return error ?? 'That didn\'t work. Try again.';
  } catch {
    return 'Could not reach the server. Try again.';
  }
}

const HOME_SCREEN_HELP = `
  <div class="notif-quiet notif-home-screen">
    <h2 class="notif-digest-title">Push on iPhone and iPad</h2>
    <p>Push works once the game is on your Home Screen. This needs iOS 16.4 or newer.</p>
    <ol>
      <li>Open the game in Safari and tap Share.</li>
      <li>Tap Add to Home Screen.</li>
      <li>Open the game from its new icon and sign in.</li>
      <li>Come back to this window and turn on Push.</li>
    </ol>
  </div>
`;

/** Why a channel can't be used right now, keyed by channel. Absent = usable. Mutated in place as async checks resolve. */
type DisabledReasons = Partial<Record<NotificationChannel, string>>;

/** Which columns the grid has, and why some can't be used. Changed in place as answers arrive. */
interface ChannelView {
  /** Without the ones this server doesn't have, whose saved choices stay as they are. */
  shown: readonly NotificationChannel[];
  disabledReasons: DisabledReasons;
  isAbsent: (eventKey: string) => boolean;
}

function discordReason({ link }: DiscordStatus): string | undefined {
  if (!link) return 'Link your account first';
  return link.problem ? 'Our messages don\'t reach you yet' : undefined;
}

/** Returns whether the grid has to change. */
function showDiscord(view: ChannelView, status: DiscordStatus): boolean {
  const before = [view.shown.length, view.disabledReasons.discord];
  view.shown = ALL_NOTIFICATION_CHANNELS.filter(channel => channel !== 'discord' || status.configured);
  view.disabledReasons.discord = status.configured ? discordReason(status) : undefined;
  return before[0] !== view.shown.length || before[1] !== view.disabledReasons.discord;
}

/** Two of these are equal when the server treats the settings as the same. */
function settingsKey(prefs: NotificationPreferences | undefined): string {
  return JSON.stringify(parseNotificationPreferences(prefs));
}

/**
 * Sends the window's settings. When they change elsewhere, such as through an unsubscribe link, it calls
 * `onReplaced` and sends nothing more, so an open window can't put the old ones back.
 */
function settingsSender(container: HTMLElement, gameClient: GameClient, prefs: NotificationPreferences, onReplaced: () => void): () => void {
  let known = settingsKey(gameClient.lastState?.social?.notificationPreferences);
  let awaited: string | null = null;
  let replaced = false;
  const stop = gameClient.subscribe(({ social }) => {
    if (!container.isConnected) {
      stop();
      return;
    }
    if (!social) return;
    const current = settingsKey(social.notificationPreferences);
    if (awaited !== null && current !== awaited) return;
    if (awaited !== null || current === known) {
      awaited = null;
      known = current;
      return;
    }
    replaced = true;
    stop();
    onReplaced();
  });
  return () => {
    if (replaced) return;
    awaited = settingsKey(prefs);
    gameClient.sendSetNotificationPreferences(prefs);
  };
}

/** `isAbsent` names events of a feature this world has none of. Their saved choices stay. */
export function renderNotificationPreferences(container: HTMLElement, gameClient: GameClient, isAbsent: (eventKey: string) => boolean = () => false): void {
  const prefs = resolvePreferences(gameClient.lastState?.social?.notificationPreferences);
  for (const ch of ALL_NOTIFICATION_CHANNELS) syncChannelDisabled(prefs, ch);
  const send = settingsSender(container, gameClient, prefs, () => {
    deferWhilePressed(container, () => renderNotificationPreferences(container, gameClient, isAbsent));
  });

  const disabledReasons: DisabledReasons = {};
  const view: ChannelView = { shown: [], disabledReasons, isAbsent };
  showDiscord(view, NO_DISCORD);
  if (!isPushSupported()) disabledReasons.browser_push = needsHomeScreenForPush() ? 'Needs the game on your Home Screen' : 'Not supported in this browser';
  container.innerHTML = `
    <div class="notif-quiet notif-email-problem" role="status" hidden></div>
    ${needsHomeScreenForPush() ? HOME_SCREEN_HELP : ''}
    <div class="notif-quiet notif-quiet-hours"></div>
    <div class="notif-quiet notif-digest"></div>
    <div class="notif-quiet notif-discord" hidden></div>
    <div class="notif-prefs-channels"></div>
  `;
  renderQuietHours(container.querySelector('.notif-quiet-hours') as HTMLElement, prefs, send);
  const digest = container.querySelector('.notif-digest') as HTMLElement;
  renderDigestSettings(digest, prefs, send);
  const problemBox = container.querySelector('.notif-email-problem') as HTMLElement;
  const channels = container.querySelector('.notif-prefs-channels') as HTMLElement;
  const paintGrid = (): void => paintGridInPlace(channels, gameClient, prefs, view, send);
  paintGrid();
  let hasDiscordCadence = false;
  renderDiscordSettings(container.querySelector('.notif-discord') as HTMLElement, (status) => {
    if (showDiscord(view, status)) deferWhilePressed(channels, paintGrid);
    const isUsable = status.configured && status.link !== null;
    if (isUsable === hasDiscordCadence) return;
    hasDiscordCadence = isUsable;
    const cadenceChannels: OutsideChannel[] = isUsable ? ['browser_push', 'email', 'discord'] : ['browser_push', 'email'];
    deferWhilePressed(digest, () => keepPlace(digest, () => renderDigestSettings(digest, prefs, send, cadenceChannels)));
  });

  const guest = guestRefusal('push');
  if (guest !== null) {
    for (const channel of ['browser_push', 'email', 'discord'] as const) disabledReasons[channel] = 'Not for guests';
    problemBox.hidden = false;
    problemBox.textContent = guest;
    paintGrid();
    return;
  }

  const pushCheck = disabledReasons.browser_push
    ? Promise.resolve()
    : isPushConfiguredOnServer().then((configured) => {
      if (!configured) disabledReasons.browser_push = 'Not set up on this server';
    });
  const emailCheck = fetchEmailStatus().then(({ configured, problem }) => {
    if (!configured) disabledReasons.email = 'Not set up on this server';
    else if (problem) renderEmailProblem(problemBox, problem);
  });

  Promise.all([pushCheck, emailCheck]).then(() => {
    if (!channels.isConnected) return;
    if (disabledReasons.browser_push || disabledReasons.email) {
      deferWhilePressed(channels, paintGrid);
    }
  });
}

function paintGridInPlace(...args: Parameters<typeof renderGrid>): void {
  keepPlace(args[0], () => renderGrid(...args));
}

/**
 * Renders the grid from a given `prefs` object and wires its handlers to re-render from that same
 * object on mutation — never by re-deriving from `gameClient.lastState`, which only updates once the
 * server's WS response arrives on a later event-loop tick and would otherwise clobber the just-made change.
 */
function renderGrid(container: HTMLElement, gameClient: GameClient, prefs: NotificationPreferences, view: ChannelView, send: () => void): void {
  const { shown, disabledReasons } = view;
  const categories = activeCategories(gameClient.lastState?.social?.guildWarRev !== undefined);

  const unavailable = shown.flatMap(ch => {
    const reason = disabledReasons[ch];
    return reason ? [`${CHANNEL_LABELS[ch]}: ${reason.toLowerCase()}.`] : [];
  });

  container.innerHTML = `
    <div class="notif-prefs-toolbar">
      <button type="button" class="notif-prefs-bulk-btn" data-bulk="enable">Enable all</button>
      <button type="button" class="notif-prefs-bulk-btn" data-bulk="disable">Disable all</button>
    </div>
    ${unavailable.length > 0 ? `<div class="notif-prefs-unavailable">${unavailable.join(' ')}</div>` : ''}
    <div class="notif-prefs-status" role="status" style="display:none"></div>
    <table class="notif-prefs-grid${shown.length > 3 ? ' notif-prefs-four' : ''}">
      <thead>
        <tr>
          <th><span class="visually-hidden">About</span></th>
          ${shown.map(ch => `
            <th>
              <label class="notif-prefs-col-head${disabledReasons[ch] ? ' notif-prefs-off' : ''}">
                <span>${CHANNEL_LABELS[ch]}</span>
                <input type="checkbox" data-master-channel="${ch}" aria-label="${CHANNEL_LABELS[ch]}: all notifications"
                  ${!disabledReasons[ch] && !prefs.channelDisabled[ch] ? 'checked' : ''}
                  ${disabledReasons[ch] ? 'disabled' : ''} />
              </label>
            </th>
          `).join('')}
        </tr>
      </thead>
      ${categories.map(cat => `
        <tbody>
          <tr class="notif-prefs-cat-row"><td colspan="${shown.length + 1}">${cat.label}</td></tr>
          ${OPTIONAL_NOTIFICATION_EVENTS.filter(e => e.category === cat.category && !view.isAbsent(e.eventKey)).map(evt => `
            <tr>
              <td class="notif-prefs-event-label">${evt.label}</td>
              ${shown.map(ch => `
                <td>
                  <label class="notif-prefs-cell${disabledReasons[ch] ? ' notif-prefs-off' : ''}">
                    <input type="checkbox" data-event="${evt.eventKey}" data-channel="${ch}" aria-label="${evt.label}: ${CHANNEL_LABELS[ch]}"
                      ${!disabledReasons[ch] && prefs.events[evt.eventKey].includes(ch) ? 'checked' : ''}
                      ${disabledReasons[ch] ? 'disabled' : ''} />
                  </label>
                </td>
              `).join('')}
            </tr>
          `).join('')}
          ${CATEGORY_NOTES[cat.category] ? `<tr><td class="notif-prefs-note" colspan="${shown.length + 1}">${CATEGORY_NOTES[cat.category]}</td></tr>` : ''}
        </tbody>
      `).join('')}
    </table>
  `;

  const statusEl = container.querySelector('.notif-prefs-status') as HTMLElement;
  const showStatus = (text: string) => {
    statusEl.textContent = text;
    statusEl.style.display = '';
  };

  // Per-event checkboxes
  container.querySelectorAll<HTMLInputElement>('input[data-event]').forEach((box) => {
    box.addEventListener('change', async () => {
      const eventKey = box.dataset.event!;
      const channel = box.dataset.channel as NotificationChannel;

      if (channel === 'browser_push' && box.checked && getPushPermission() !== 'granted') {
        box.disabled = true;
        const result = await subscribeToPush(gameClient);
        box.disabled = false;
        if (!result.success) {
          box.checked = false;
          showStatus(result.error ?? 'Could not enable push notifications');
          return;
        }
      }

      const list = new Set(prefs.events[eventKey]);
      if (box.checked) list.add(channel); else list.delete(channel);
      prefs.events[eventKey] = Array.from(list);
      syncChannelDisabled(prefs, channel);
      send();

      // Keep that channel's master checkbox in sync without a full re-render.
      const masterBox = container.querySelector<HTMLInputElement>(`input[data-master-channel="${channel}"]`);
      if (masterBox) masterBox.checked = !prefs.channelDisabled[channel];
    });
  });

  // Per-channel "select all" checkbox — checked whenever any event still uses this channel.
  container.querySelectorAll<HTMLInputElement>('input[data-master-channel]').forEach((box) => {
    box.addEventListener('change', async () => {
      const channel = box.dataset.masterChannel as NotificationChannel;

      if (!box.checked) {
        // Unchecking clears the channel from every event — confirm before doing something that broad.
        const turnOff = await confirmDialog({
          title: `Turn off ${CHANNEL_LABELS[channel]}?`,
          body: 'This turns it off for every notification type.',
          confirmLabel: 'Turn off',
          danger: true,
        });
        if (!turnOff) {
          box.checked = true;
          return;
        }
      }

      if (channel === 'browser_push' && box.checked && getPushPermission() !== 'granted') {
        box.disabled = true;
        const result = await subscribeToPush(gameClient);
        box.disabled = false;
        if (!result.success) {
          box.checked = false;
          showStatus(result.error ?? 'Could not enable push notifications');
          return;
        }
      }
      if (channel === 'browser_push' && !box.checked) {
        await unsubscribeFromPush(gameClient);
      }

      for (const def of OPTIONAL_NOTIFICATION_EVENTS) {
        const list = new Set(prefs.events[def.eventKey]);
        if (box.checked) list.add(channel); else list.delete(channel);
        prefs.events[def.eventKey] = Array.from(list);
      }
      syncChannelDisabled(prefs, channel);
      send();
      paintGridInPlace(container, gameClient, prefs, view, send);
    });
  });

  // Bulk enable/disable
  container.querySelectorAll<HTMLButtonElement>('.notif-prefs-bulk-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const enable = btn.dataset.bulk === 'enable';
      // Enabling never turns on a channel the player can't actually use, and leaves its choices for when they can.
      const enableChannels = shown.filter(ch => !disabledReasons[ch]);
      for (const def of OPTIONAL_NOTIFICATION_EVENTS) {
        const unusable = prefs.events[def.eventKey].filter(ch => !enableChannels.includes(ch));
        prefs.events[def.eventKey] = enable ? [...enableChannels, ...unusable] : [];
      }
      for (const ch of ALL_NOTIFICATION_CHANNELS) syncChannelDisabled(prefs, ch);
      send();
      paintGridInPlace(container, gameClient, prefs, view, send);
    });
  });
}
