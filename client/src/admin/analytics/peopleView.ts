import type { AnalyticsDay, AnalyticsPlayerFilter, AnalyticsReport, AnalyticsReturnRate, AnalyticsStepCount } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { bars, card, choiceHtml, columns, empty, formatDuration, formatSpan, percent, section, stat, sum, table } from './charts';
import type { Choice } from './charts';
import { defaultHoursChoices, hoursHtml } from './hoursView';
import type { HoursChoices } from './hoursView';
import { newPlayerPathHtml } from './newPlayerPath';

export function analyticsReportHtml(r: AnalyticsReport, quests: readonly Choice[] = [], hours: HoursChoices = defaultHoursChoices()): string {
  return `
    <p class="analytics-note">${r.from} to ${r.to}, in UTC days. Recording began ${r.trackingSince.slice(0, 10)}; accounts made before then are never counted as new. Time counts only while the game is on screen.</p>
    <div class="admin-stats">
      ${stat('Visitors', r.totals.visitors)}
      ${stat('Players', r.totals.players)}
      ${stat('New people', r.totals.newPeople)}
      ${stat('New accounts', r.totals.newAccounts)}
      ${stat('Visits', r.totals.visits)}
      ${stat('Typical visit', formatDuration(r.totals.medianVisitMs))}
    </div>
    ${section('Where new people stop', funnelHtml(r))}
    ${section('New players, by a friend\'s invite or not', newPlayerPathHtml(r))}
    ${section(`New people who left <span class="admin-count-badge">${r.quiet.total} not seen for ${r.quiet.quietDays}+ days</span>`, `
      <div class="analytics-grid">
        ${card('Last screen they saw', bars(r.quiet.lastViews.slice(0, 10), r.quiet.total))}
        ${card('Furthest step they reached', bars(r.quiet.furthestSteps, r.quiet.total))}
        ${card('Level they left at', bars(r.quiet.levels, sum(r.quiet.levels)))}
        ${card('Left, by whether they joined others', leftHtml(r))}
      </div>`)}
    ${section('Day by day', dailyHtml(r.daily))}
    ${section('When people play', hoursHtml(r.hours, hours))}
    ${section('Screens', screensHtml(r))}
    ${section('What players do', actionsHtml(r))}
    ${section(`What new players try <span class="admin-count-badge">${r.milestoneBase} chose a class</span>`, milestonesHtml(r, quests))}
    ${section('Coming back <span class="admin-count-badge">all new players since recording began</span>', `${filterHtml(r)}${returnsHtml(r)}${splitsHtml(r)}`)}
    ${section('Breaks <span class="admin-count-badge">every player, new or not</span>', breaksHtml(r))}
    ${section('Who they are', `
      <div class="analytics-grid">
        ${card('Device', bars(r.devices, sum(r.devices)))}
        ${card('Where new people came from', bars(r.sources.slice(0, 10), sum(r.sources)))}
        ${card('Class, every character', bars(r.classes, sum(r.classes)))}
        ${card('Level, every character', bars(r.levels, sum(r.levels)))}
      </div>
      <h4>Characters of each class by level</h4>
      ${table('Characters of each class by level', ['Class', ...r.levels.map(band => `#${band.label}`)], r.classLevels.map(row => `<tr><td>${escapeHtml(row.label)}</td>${row.levels.map(band => `<td class="analytics-num">${band.count}</td>`).join('')}</tr>`).join(''))}`)}
  `;
}

function leftHtml(r: AnalyticsReport): string {
  if (r.milestoneBase === 0) return empty('No new players in this range yet.');
  const rows = r.quiet.social.map(row => `<tr><td>${escapeHtml(row.label)}</td><td class="analytics-num">${row.players}</td><td class="analytics-num">${row.players === 0 ? '—' : `${percent(row.left, row.players)} (${row.left})`}</td></tr>`).join('');
  return `${table('New players who left', ['New players', '#Players', '#Left'], rows)}<p class="analytics-note">A link, not a cause: someone who leaves early had less time to join others.</p>`;
}

function funnelHtml(r: AnalyticsReport): string {
  const total = r.funnel[0]?.count ?? 0;
  if (total === 0) return empty('Nobody new in this range yet.');
  const drops = r.funnel.slice(1).map((step, i) => ({ from: r.funnel[i], to: step, lost: r.funnel[i].count - step.count }));
  const worst = drops.reduce((a, b) => (b.lost > a.lost ? b : a));
  const summary = worst.lost > 0
    ? `<p>Biggest drop: ${worst.lost} of ${worst.from.count} people (${percent(worst.lost, worst.from.count)}) got to “${escapeHtml(worst.from.label)}” but not “${escapeHtml(worst.to.label)}”.</p>`
    : '';
  const rows = r.funnel.map((step, i) => {
    const before = i === 0 ? null : r.funnel[i - 1].count;
    const lost = before === null ? '' : `${before - step.count} (${percent(before - step.count, before)})`;
    return `<tr><td>${escapeHtml(step.label)}</td><td class="analytics-num">${step.count}</td><td class="analytics-num">${percent(step.count, total)}</td><td class="analytics-num">${lost}</td>${timeCells(step)}</tr>`;
  }).join('');
  return `${summary}
    <div class="analytics-grid">
      ${card('People who got this far', bars(r.funnel, total))}
      ${table('How far people got', ['Step', '#People', '#Of all', '#Lost since last step', '#Typical time to reach', '#Timed'], rows)}
    </div>
    <p class="analytics-note">Typical time is the median from first being seen. “Timed” is how many people it comes from.</p>`;
}

function dailyHtml(days: readonly AnalyticsDay[]): string {
  const rows = [...days].reverse().map(d => `<tr><td>${d.day}</td><td class="analytics-num">${d.visitors}</td><td class="analytics-num">${d.players}</td><td class="analytics-num">${d.newAccounts}</td><td class="analytics-num">${d.visits}</td><td class="analytics-num">${formatDuration(d.medianVisitMs)}</td></tr>`).join('');
  return `
    <div class="analytics-grid">
      ${card('Players each day', columns(days, d => d.players, String))}
      ${card('New accounts each day', columns(days, d => d.newAccounts, String))}
      ${card('Typical visit each day', columns(days, d => d.medianVisitMs ?? 0, formatDuration))}
    </div>
    <details class="analytics-table-toggle"><summary>Show as a table</summary>
      ${table('Players day by day', ['Day', '#Visitors', '#Players', '#New accounts', '#Visits', '#Typical visit'], rows)}
    </details>`;
}

function screensHtml(r: AnalyticsReport): string {
  if (r.views.length === 0) return empty('No screens recorded in this range yet.');
  const rows = r.views.map(v => `<tr><td>${escapeHtml(v.label)}</td><td class="analytics-num">${v.people}</td><td class="analytics-num">${v.opens}</td><td class="analytics-num">${formatDuration(v.medianMs)}</td><td class="analytics-num">${v.exits} (${percent(v.exits, r.totals.visits)})</td></tr>`).join('');
  return `
    <p class="analytics-note">“Visits ended here” is the last thing on screen before someone left.</p>
    ${table('Screens and windows', ['Screen or window', '#People', '#Opens', '#Typical time per visit', '#Visits ended here'], rows)}
    ${r.unopenedViews.length > 0 ? `<p class="analytics-note">Not opened by anyone: ${escapeHtml(r.unopenedViews.join(', '))}.</p>` : ''}`;
}

function actionsHtml(r: AnalyticsReport): string {
  if (r.actions.length === 0) return empty('No actions recorded in this range yet.');
  const rows = r.actions.map(a => `<tr><td>${escapeHtml(a.label)}</td><td class="analytics-num">${a.people}</td><td class="analytics-num">${a.count}</td></tr>`).join('');
  return `<p class="analytics-note">Attempts count, including ones the game refused.</p>${table('Actions', ['Action', '#People', '#Times'], rows)}`;
}

function returnsHtml(r: AnalyticsReport): string {
  const overall = r.returnRates.map(rate => `<tr><td>${rate.days} day${rate.days === 1 ? '' : 's'} later, or after</td><td class="analytics-num">${rateText(rate)}</td></tr>`).join('');
  const cohorts = r.cohorts.map(c => `<tr><td>${c.week}</td><td class="analytics-num">${c.size}</td>${c.returns.map(rate => `<td class="analytics-num">${rateText(rate)}</td>`).join('')}</tr>`).join('');
  if (r.returnRates.every(rate => rate.eligible === 0) && r.cohorts.length === 0) return empty('No new players match yet.');
  return `
    <p class="analytics-note">Each number is the share who came back on that day or any later one, among players whose day has passed.</p>
    <div class="analytics-grid">
      ${table('Who came back', ['Came back', '#New players'], overall)}
      ${cohorts ? table('Who came back, by first week', ['First week', '#New players', '#1+ days', '#7+ days', '#30+ days'], cohorts) : ''}
    </div>`;
}

function rateText(rate: AnalyticsReturnRate): string {
  return rate.eligible === 0 ? 'Too soon' : `${percent(rate.returned, rate.eligible)} (${rate.returned} of ${rate.eligible})`;
}

function timeCells(step: AnalyticsStepCount): string {
  return `<td class="analytics-num">${formatSpan(step.medianMs)}</td><td class="analytics-num">${step.timed}</td>`;
}

function milestonesHtml(r: AnalyticsReport, quests: readonly Choice[]): string {
  const rows = r.milestones.map(m => `<tr><td>${escapeHtml(m.label)}</td><td class="analytics-num">${m.count}</td><td class="analytics-num">${percent(m.count, r.milestoneBase)}</td>${timeCells(m)}</tr>`).join('');
  const { chosenTutorialQuestId: chosen, contentTutorialQuest: marked } = r;
  const known = chosen === null || quests.some(q => q.value === chosen);
  const choices = [
    { value: '', label: marked ? `Use the quest marked in content (${marked.name})` : 'Use the quest marked in content (none: leave the step out)' },
    ...(known ? [] : [{ value: chosen, label: `${chosen} (not in this version)` }]),
    ...quests,
  ];
  return `
    <div class="analytics-filters">${choiceHtml('tutorial-quest', 'Quest that finishes the tutorial', choices, chosen ?? '')}</div>
    ${chosen !== null && chosen !== marked?.id ? `<p class="analytics-note">Friend invites don't follow this choice. ${marked ? `They wait for the quest marked in content, “${escapeHtml(marked.name)}”.` : 'No quest is marked in content, so they wait only until a player has a class.'}</p>` : ''}
    <div class="analytics-grid">
      ${card('Players who did this', bars(r.milestones, r.milestoneBase))}
      ${table('What players did', ['What', '#Players', '#Of all', '#Typical time to reach', '#Timed'], rows)}
    </div>`;
}

const ANY: Choice = { value: '', label: 'Any' };
const YES_NO: Choice[] = [ANY, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'Not yet' }];

function yesNo(value: boolean | undefined): string {
  return value === undefined ? '' : value ? 'yes' : 'no';
}

/** The filter as the report's query parameters, which are also the ids of its controls. */
export function filterParams(filter: AnalyticsPlayerFilter): Record<string, string> {
  return {
    class: filter.className ?? '',
    levels: filter.levels ?? '',
    device: filter.device ?? '',
    source: filter.source ?? '',
    partied: yesNo(filter.partied),
    guild: yesNo(filter.guilded),
    invited: yesNo(filter.invited),
  };
}

function filterHtml(r: AnalyticsReport): string {
  const chosen = filterParams(r.filter);
  const from = (rows: { id: string; label: string; count: number }[], value: string): Choice[] => [
    ANY,
    ...rows.filter(row => row.count > 0 || row.id === value).map(row => ({ value: row.id, label: `${row.label} (${row.count})` })),
    ...(value && !rows.some(row => row.id === value) ? [{ value, label: `${value} (0)` }] : []),
  ];
  const control = (name: string, label: string, choices: Choice[]): string => choiceHtml(`player-${name}`, label, choices, chosen[name]);
  return `<div class="analytics-filters">
    ${control('class', 'Class', from(r.filterOptions.classes, chosen.class))}
    ${control('levels', 'Level reached', from(r.filterOptions.levels, chosen.levels))}
    ${control('device', 'Device', from(r.filterOptions.devices, chosen.device))}
    ${control('source', 'Came from', from(r.filterOptions.sources, chosen.source))}
    ${control('partied', 'Partied', YES_NO)}
    ${control('guild', 'In a guild', YES_NO)}
    ${control('invited', 'Joined through a friend\'s invite', [ANY, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }])}
  </div>`;
}

function splitsHtml(r: AnalyticsReport): string {
  const splits = r.splits.filter(split => split.rows.length > 0);
  if (splits.length === 0) return '';
  return `
    <h4>Who comes back</h4>
    <p class="analytics-note">These show a link, not a cause: someone who stays longer has more chances to party, join a guild or level up. A handful of players says little.</p>
    <div class="analytics-grid">${splits.map(split => `<div>${table(`Who comes back, by ${split.label}`, [escapeHtml(split.label), '#New players', '#1+ days', '#7+ days', '#30+ days'], split.rows.map(row =>
      `<tr><td>${escapeHtml(row.label)}</td><td class="analytics-num">${row.players}</td>${row.returns.map(rate => `<td class="analytics-num">${rateText(rate)}</td>`).join('')}</tr>`).join(''))}</div>`).join('')}</div>`;
}

function breaksHtml(r: AnalyticsReport): string {
  const { daysPerWeek, lengths, typicalDays, comebacks } = r.breaks;
  const rows = comebacks.map(c => `<tr><td>${c.days} days or more</td><td class="analytics-num">${c.away}</td><td class="analytics-num">${c.away === 0 ? '—' : `${percent(c.returned, c.away)} (${c.returned})`}</td></tr>`).join('');
  return `
    <p class="analytics-note">A break is one or more whole days without a visit; characters keep fighting meanwhile. Uses the player filter above.${typicalDays === null ? '' : ` A typical break lasts ${typicalDays} day${typicalDays === 1 ? '' : 's'}.`}</p>
    <div class="analytics-grid">
      ${card('Days played per week, in this range', bars(daysPerWeek, sum(daysPerWeek)))}
      ${card('How long breaks last, once over', bars(lengths, sum(lengths)))}
      ${table('Breaks', ['Stayed away', '#Times', '#Came back since'], rows)}
    </div>`;
}
