import { DIGEST_CADENCES } from '@idle-party-rpg/shared';
import type { DigestCadence, DigestCadences, NotificationPreferences } from '@idle-party-rpg/shared';

export type OutsideChannel = keyof DigestCadences;

const CHANNELS: Readonly<Record<OutsideChannel, string>> = { browser_push: 'Push', email: 'Email', discord: 'Discord' };
const CADENCES: Readonly<Record<DigestCadence, string>> = {
  instant: 'Right away',
  hourly: 'Hourly summary',
  daily: 'Daily summary',
};

/** The box that chooses between single notifications and summaries. Changes go into `prefs` and out through `send`. A channel that isn't in `channels` keeps its choice. */
export function renderDigestSettings(container: HTMLElement, prefs: NotificationPreferences, send: () => void, channels: readonly OutsideChannel[] = ['browser_push', 'email']): void {
  container.innerHTML = `
    <h2 class="notif-digest-title">How often</h2>
    <div class="notif-digest-fields">
      ${channels.map(channel => `
        <label>${CHANNELS[channel]}
          <select data-cadence="${channel}">
            ${DIGEST_CADENCES.map(cadence => `<option value="${cadence}">${CADENCES[cadence]}</option>`).join('')}
          </select>
        </label>
      `).join('')}
    </div>
    <p>A summary goes out an hour or a day after the first news in it, and leaves out what you have already read in the game.</p>
  `;
  container.querySelectorAll<HTMLSelectElement>('select[data-cadence]').forEach(select => {
    const channel = select.dataset.cadence as OutsideChannel;
    select.value = prefs.cadence?.[channel] ?? 'instant';
    select.addEventListener('change', () => {
      prefs.cadence = { ...prefs.cadence, [channel]: select.value as DigestCadence };
      send();
    });
  });
}
