import { DIGEST_CADENCES } from '@idle-party-rpg/shared';
import type { DigestCadence, DigestCadences, NotificationPreferences } from '@idle-party-rpg/shared';

type OutsideChannel = keyof DigestCadences;

const CHANNELS: Readonly<Record<OutsideChannel, string>> = { browser_push: 'Push', email: 'Email' };
const CADENCES: Readonly<Record<DigestCadence, string>> = {
  instant: 'Right away',
  hourly: 'Hourly summary',
  daily: 'Daily summary',
};

/** The box that chooses between single notifications and summaries. Changes go into `prefs` and out through `send`. */
export function renderDigestSettings(container: HTMLElement, prefs: NotificationPreferences, send: () => void): void {
  container.innerHTML = `
    <h3 class="notif-digest-title">How often</h3>
    <div class="notif-digest-fields">
      ${(Object.keys(CHANNELS) as OutsideChannel[]).map(channel => `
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
