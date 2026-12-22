import type { AnalyticsHours } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { choiceHtml, empty } from './charts';

export interface HoursChoices {
  hoursZone: string;
  hoursWho: string;
}

export function defaultHoursChoices(): HoursChoices {
  return { hoursZone: 'local', hoursWho: 'everyone' };
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_HOURS = 24;
/** Past this share of the busiest hour, dark text is hard to read on the cell. */
const STRONG_HEAT = 85;
const WEEK_HOURS = DAYS.length * DAY_HOURS;

/** Whole hours this browser is ahead of UTC today. */
function localOffset(): number {
  return Math.round(-new Date().getTimezoneOffset() / 60);
}

/** `hours` moved so that index 0 is Monday 00:00 for someone `offset` hours ahead of UTC. */
export function shiftHours(hours: readonly number[], offset: number): number[] {
  return hours.map((_, i) => hours[(((i - offset) % WEEK_HOURS) + WEEK_HOURS) % WEEK_HOURS]);
}

export function hoursHtml(hours: AnalyticsHours, choices: HoursChoices, ahead: number = localOffset()): string {
  const offset = choices.hoursZone === 'utc' ? 0 : ahead;
  const samples = shiftHours(hours.samples, offset);
  const people = shiftHours(choices.hoursWho === 'new' ? hours.newPeople : hours.everyone, offset);
  const averages = people.map((count, i) => (samples[i] === 0 ? null : count / samples[i]));
  const most = Math.max(...averages.map(value => value ?? 0));
  const sign = ahead < 0 ? '−' : '+';
  const controls = `<div class="analytics-filters">
    ${choiceHtml('hoursZone', 'Times in', [{ value: 'local', label: `My time (UTC${sign}${Math.abs(ahead)})` }, { value: 'utc', label: 'UTC' }], choices.hoursZone)}
    ${choiceHtml('hoursWho', 'Who', [{ value: 'everyone', label: 'Everyone' }, { value: 'new', label: 'New people in this range' }], choices.hoursWho)}
  </div>`;
  if (most === 0) return `${controls}${empty('Nobody recorded in this range yet.')}`;
  const head = Array.from({ length: DAY_HOURS }, (_, hour) => `<th scope="col">${String(hour).padStart(2, '0')}</th>`).join('');
  const rows = DAYS.map((day, d) => {
    const cells = averages.slice(d * DAY_HOURS, (d + 1) * DAY_HOURS).map((value, hour) => {
      const i = d * DAY_HOURS + hour;
      const times = `${samples[i]} time${samples[i] === 1 ? '' : 's'}`;
      const tip = `${day} ${String(hour).padStart(2, '0')}:00: ${value === null ? 'not recorded yet' : `${short(value)} people on average, over ${times}`}`;
      const strength = Math.round(((value ?? 0) / most) * 100);
      return `<td class="${strength > STRONG_HEAT ? 'strong' : ''}" style="--heat:${strength}%" data-tip="${escapeHtml(tip)}">${value === null ? '—' : short(value)}</td>`;
    }).join('');
    return `<tr><th scope="row"><abbr title="${day}">${day.slice(0, 3)}</abbr></th>${cells}</tr>`;
  }).join('');
  const rounds = `${Math.min(...samples)} to ${Math.max(...samples)}`;
  return `${controls}
    <p class="analytics-note">People with the game open in each hour, on average. Each hour came round ${rounds} times in this range; a few weeks say more than one. Browsers that ask not to be tracked are missing. Your time uses today's clock, in whole hours.</p>
    <div class="admin-table-wrap"><table class="analytics-heat"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function short(value: number): string {
  return value > 0 && value < 10 ? value.toFixed(1) : String(Math.round(value));
}
