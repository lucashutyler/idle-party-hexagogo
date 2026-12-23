import { guildWeekEnd } from './GuildScoreTypes.js';

/** What one player did in a week that starts on Monday 00:00 UTC. */
export interface WeekTotals {
  weekStart: number;
  monsters: number;
  xp: number;
  items: number;
}

export interface SavedWeekStats {
  current: WeekTotals;
  /** The finished week, until it is taken to be sent. */
  ready?: WeekTotals;
}

/** The weekly summary stops for players who haven't opened the game for this long. */
export const WEEKLY_AWAY_DAYS = 60;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function isEmptyWeek({ monsters, xp, items }: WeekTotals): boolean {
  return monsters <= 0 && xp <= 0 && items <= 0;
}

/** "14 to 20 December: you gained 88,210 XP and found 1 item.", or null for a week with nothing in it. */
export function weekSummaryText(week: WeekTotals): string | null {
  const { monsters, xp, items } = week;
  const parts = [
    ...(monsters > 0 ? [`helped defeat ${counted(monsters, 'monster')}`] : []),
    ...(xp > 0 ? [`gained ${xp.toLocaleString('en-US')} XP`] : []),
    ...(items > 0 ? [`found ${counted(items, 'item')}`] : []),
  ];
  const last = parts.pop();
  if (last === undefined) return null;
  return `${weekDates(week.weekStart)}: you ${parts.length > 0 ? `${parts.join(', ')} and ` : ''}${last}.`;
}

function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

function weekDates(weekStart: number): string {
  const first = new Date(weekStart);
  const last = new Date(guildWeekEnd(weekStart) - 1);
  const month = (date: Date): string => MONTHS[date.getUTCMonth()];
  const from = month(first) === month(last) ? `${first.getUTCDate()}` : `${first.getUTCDate()} ${month(first)}`;
  return `${from} to ${last.getUTCDate()} ${month(last)}`;
}
