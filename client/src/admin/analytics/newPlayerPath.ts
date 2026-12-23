import type { AnalyticsPathCell, AnalyticsReport } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { empty, formatSpan, percent, table } from './charts';

const FEW_PLAYERS = 20;
const COLUMNS = { everyone: 'Everyone', invited: 'Friend\'s invite', others: 'No invite' } as const;
const COLUMN_IDS = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];

/** Each step of the new-player path for invited players beside the others. */
export function newPlayerPathHtml({ firstSessions, trackingSince, rangeDays, tutorialQuestId }: Pick<AnalyticsReport, 'firstSessions' | 'trackingSince' | 'rangeDays' | 'tutorialQuestId'>): string {
  const base = firstSessions[0];
  if (!base || base.everyone.of === 0) return empty('Nobody new has signed in in this range yet.');
  const headings = COLUMN_IDS.map(id => `#${COLUMNS[id]} (${base[id].of})`);
  const rows = firstSessions.map(row => `<tr><td>${escapeHtml(row.label)}</td>${COLUMN_IDS.map(id => cellHtml(row[id], base[id].of)).join('')}</tr>`).join('');
  const few = COLUMN_IDS.some(id => base[id].of > 0 && base[id].of < FEW_PLAYERS);
  return `
    ${few ? `<p class="analytics-note">Small numbers: a column with fewer than ${FEW_PLAYERS} players says little.</p>` : ''}
    <div class="analytics-path">${table('New players, step by step', ['Step', ...headings], rows)}</div>
    ${rangeDays === 7 ? '<p class="analytics-note">Day 7 is always too soon here: nobody who joined in the last 7 days has got past it. Pick 30 days to see it.</p>' : ''}
    ${tutorialQuestId === null ? '<p class="analytics-note">Finishing the tutorial is left out until a quest ends it: mark one in Quests, or pick one in Analytics.</p>' : ''}
    <p class="analytics-note">Each share is of the new players who signed in, with the typical time from first being seen. The first day is day 1, in UTC, and coming back counts only players whose day has passed. Someone with no username yet is only under Everyone. Recording began ${trackingSince.slice(0, 10)}; nobody from before then is here.</p>
    <p class="analytics-note">A link, not a cause: people with a friend in the game may differ in other ways.</p>`;
}

function cellHtml(cell: AnalyticsPathCell, players: number): string {
  const text = cell.of > 0 ? `${percent(cell.count, cell.of)}<br><span class="admin-muted">${cell.count}/${cell.of}</span>` : players > 0 ? 'Too soon' : '—';
  const time = cell.medianMs === null ? '' : `<br><span class="admin-muted">${formatSpan(cell.medianMs)}</span>`;
  return `<td class="analytics-num">${text}${time}</td>`;
}
