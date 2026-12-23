import { DEFAULT_QUIET_END_MINUTE, DEFAULT_QUIET_START_MINUTE, isTimeZone } from '@idle-party-rpg/shared';
import type { NotificationPreferences, QuietHours } from '@idle-party-rpg/shared';

export function deviceTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isTimeZone(zone) ? zone : 'UTC';
}

/** 1320 → "22:00", the form a time field takes in every locale. */
export function minuteToTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Null for a field that is empty or half filled in. */
export function timeToMinute(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function placeName(timeZone: string): string {
  return timeZone.replace(/_/g, ' ');
}

/** The Quiet hours box over the channel grid. Changes go into `prefs` and out through `send`. */
export function renderQuietHours(container: HTMLElement, prefs: NotificationPreferences, send: () => void): void {
  const saved = prefs.quietHours;
  container.innerHTML = `
    <label class="notif-quiet-toggle"><span>Quiet hours</span><input type="checkbox" data-quiet="enabled" /></label>
    <p>Nothing is sent outside the game between these times. Everything still reaches the bell.</p>
    <div class="notif-quiet-on">
      <div class="notif-quiet-times">
        <label>From<input type="time" data-quiet="start" /></label>
        <label>To<input type="time" data-quiet="end" /></label>
      </div>
      <p class="notif-quiet-note" role="status"></p>
      <button type="button" class="pixel-btn notif-quiet-zone-btn"></button>
    </div>
  `;
  const field = (name: string) => container.querySelector<HTMLInputElement>(`input[data-quiet="${name}"]`)!;
  const enabled = field('enabled');
  const start = field('start');
  const end = field('end');
  const zoneButton = container.querySelector<HTMLButtonElement>('.notif-quiet-zone-btn')!;

  enabled.checked = saved?.enabled ?? false;
  start.value = minuteToTime(saved?.startMinute ?? DEFAULT_QUIET_START_MINUTE);
  end.value = minuteToTime(saved?.endMinute ?? DEFAULT_QUIET_END_MINUTE);

  const paint = (): void => {
    const quiet = prefs.quietHours;
    container.querySelector<HTMLElement>('.notif-quiet-on')!.hidden = !quiet?.enabled;
    if (!quiet) return;
    const allDay = quiet.startMinute === quiet.endMinute ? 'Quiet all day. ' : '';
    container.querySelector('.notif-quiet-note')!.textContent = `${allDay}Times are for ${placeName(quiet.timeZone)}.`;
    zoneButton.hidden = quiet.timeZone === deviceTimeZone();
    zoneButton.textContent = `Use ${placeName(deviceTimeZone())} time`;
  };
  const change = (part: Partial<QuietHours>): void => {
    prefs.quietHours = {
      enabled: enabled.checked,
      startMinute: DEFAULT_QUIET_START_MINUTE,
      endMinute: DEFAULT_QUIET_END_MINUTE,
      ...prefs.quietHours,
      timeZone: deviceTimeZone(),
      ...part,
    };
    paint();
    send();
  };

  enabled.addEventListener('change', () => change({ enabled: enabled.checked }));
  start.addEventListener('change', () => {
    const startMinute = timeToMinute(start.value);
    if (startMinute !== null) change({ startMinute });
  });
  end.addEventListener('change', () => {
    const endMinute = timeToMinute(end.value);
    if (endMinute !== null) change({ endMinute });
  });
  zoneButton.addEventListener('click', () => change({}));
  paint();
}
