import {
  ALL_CLASS_NAMES, ANALYTICS_ACTIONS, ANALYTICS_FUNNEL, ANALYTICS_MILESTONES, ANALYTICS_VIEWS, CLASS_DEFINITIONS, FRIEND_INVITE_SOURCE, isAnalyticsAction, isAnalyticsView,
} from '@idle-party-rpg/shared';
import type {
  AnalyticsActionRow, AnalyticsBreaks, AnalyticsCohort, AnalyticsCount, AnalyticsDay, AnalyticsFunnelStep, AnalyticsHours, AnalyticsLeftRow, AnalyticsMilestone, AnalyticsPathCell, AnalyticsPathRow, AnalyticsPlayerFilter,
  AnalyticsRange, AnalyticsReport, AnalyticsReturnRate, AnalyticsSplit, AnalyticsSplitRow, AnalyticsStep, AnalyticsStepCount, AnalyticsView, AnalyticsViewRow,
} from '@idle-party-rpg/shared';
import type { AnalyticsAccount, AnalyticsCharacter } from './AnalyticsService.js';
import type { AnalyticsPerson, AnalyticsVisit } from './AnalyticsStore.js';
import { DAY_MS, dayKey, dayNumber, mondayOf } from './days.js';
import { LEVEL_BAND_LABELS, levelBand } from './levelBands.js';

export const QUIET_DAYS = 3;
const RETURN_DAYS = [1, 3, 7, 14, 30];
const COHORT_DAYS = [1, 7, 30];
const COHORT_WEEKS = 8;
const COMEBACK_DAYS = [3, 7, 14, 30];
const BREAK_LENGTHS: readonly (readonly [string, number])[] = [['1 to 2 days', 2], ['3 to 6 days', 6], ['7 to 13 days', 13], ['14 to 29 days', 29], ['30 days or more', Infinity]];
const DAYS_PER_WEEK: readonly (readonly [string, number])[] = [['Under 1', 1], ['1 to 2', 3], ['3 to 4', 5], ['5 to 6', 6.5], ['Every day', Infinity]];
/** The funnel steps that are a level, and the level. */
export const LEVEL_STEPS: readonly (readonly [AnalyticsFunnelStep, number])[] = [['level_2', 2], ['level_3', 3], ['level_5', 5], ['level_10', 10]];
const FUNNEL_STEPS = Object.keys(ANALYTICS_FUNNEL) as AnalyticsFunnelStep[];
const STEP_LABELS: Record<AnalyticsStep, string> = { ...ANALYTICS_FUNNEL, ...ANALYTICS_MILESTONES };
const PATH_STEPS: readonly AnalyticsStep[] = ['signed_in', 'class_chosen', 'first_kill', 'tutorial_done', 'level_2', 'level_3', 'level_5', 'quest_done', 'partied'];
/** The first day is day 1. */
const PATH_RETURNS: readonly (readonly [number, string])[] = [[1, 'Came back on day 2 or later'], [6, 'Came back on day 7 or later']];
const DIRECT_SOURCE = 'direct';
const HOUR_MS = 3_600_000;
const WEEK_HOURS = 7 * 24;
/** 1970-01-01 was a Thursday. */
const EPOCH_HOUR_OF_WEEK = 3 * 24;

export interface AnalyticsReportInput {
  now: number;
  rangeDays: AnalyticsRange;
  includeStaff: boolean;
  filter: AnalyticsPlayerFilter;
  tutorialQuestId: string | null;
  chosenTutorialQuestId: string | null;
  contentTutorialQuest: AnalyticsReport['contentTutorialQuest'];
  trackingSince: number;
  people: Readonly<Record<string, AnalyticsPerson>>;
  aliases: Readonly<Record<string, string>>;
  visits: readonly AnalyticsVisit[];
  accounts: readonly AnalyticsAccount[];
  characters: readonly AnalyticsCharacter[];
}

export function buildAnalyticsReport(input: AnalyticsReportInput): AnalyticsReport {
  const { now, rangeDays, includeStaff, trackingSince, filter, tutorialQuestId, chosenTutorialQuestId, contentTutorialQuest } = input;
  const today = dayNumber(now);
  const firstDay = today - rangeDays + 1;
  const from = firstDay * DAY_MS;

  const accounts = input.accounts.filter(account => includeStaff || !account.isStaff);
  const staff = new Set(includeStaff ? [] : input.accounts.filter(account => account.isStaff).map(account => account.username));
  const invitedNames = new Set(input.accounts.filter(account => account.invited).map(account => account.username));
  const isInvited = (person: AnalyticsPerson): boolean => !!person.username && invitedNames.has(person.username);
  const matches = (person: AnalyticsPerson): boolean => matchesFilter(person, filter) && (filter.invited === undefined || isInvited(person) === filter.invited);
  const isCounted = (person: AnalyticsPerson): boolean => !person.username || !staff.has(person.username);

  const people = new Map(Object.entries(input.people).filter(([, person]) => isCounted(person)));
  const visits = input.visits
    .map(visit => ({ ...visit, personId: people.has(visit.personId) ? visit.personId : input.aliases[visit.personId] ?? visit.personId }))
    .filter(visit => visit.start >= from && people.has(visit.personId));

  const active = [...people.values()].filter(person => person.days.some(day => day >= firstDay));
  const everNew = [...people.values()].filter(person => person.firstSeen >= trackingSince);
  const newPeople = everNew.filter(person => person.firstSeen >= from);
  const newPlayers = newPeople.filter(isPlayer);
  const quiet = newPeople.filter(person => person.lastSeen < now - QUIET_DAYS * DAY_MS);
  const quietPlayers = quiet.filter(isPlayer);
  const everNewPlayers = everNew.filter(isPlayer);
  const everNewMatching = everNewPlayers.filter(matches);
  const allPlayers = [...people.values()].filter(isPlayer);
  const characters = input.characters.filter(character => !staff.has(character.username));
  const { rows: views, unopened } = viewRows(visits);

  return {
    rangeDays,
    from: dayKey(from),
    to: dayKey(now),
    trackingSince: new Date(trackingSince).toISOString(),
    includesStaff: includeStaff,
    totals: {
      visitors: active.length,
      players: active.filter(isPlayer).length,
      newPeople: newPeople.length,
      newAccounts: accounts.filter(account => account.createdAt >= from).length,
      visits: visits.length,
      medianVisitMs: median(visits.map(visit => visit.activeMs)),
    },
    daily: dailyRows(firstDay, today, active, visits, accounts),
    funnel: FUNNEL_STEPS.map(step => ({ id: step, label: ANALYTICS_FUNNEL[step], count: newPeople.filter(person => hasReached(person, step)).length, ...timeToStep(newPeople, step) })),
    firstSessions: pathRows(newPeople, isInvited, tutorialQuestId !== null, today),
    milestones: (Object.entries(ANALYTICS_MILESTONES) as [AnalyticsMilestone, string][])
      .filter(([id]) => id !== 'tutorial_done' || tutorialQuestId !== null)
      .map(([id, label]): AnalyticsStepCount => ({ id, label, count: newPlayers.filter(person => hasReached(person, id)).length, ...timeToStep(newPlayers, id) }))
      .sort((a, b) => b.count - a.count),
    milestoneBase: newPlayers.length,
    quiet: {
      quietDays: QUIET_DAYS,
      total: quiet.length,
      lastViews: tally(quiet.map(person => person.lastView), view => isAnalyticsView(view) ? ANALYTICS_VIEWS[view] : view),
      furthestSteps: FUNNEL_STEPS.map((step, i) => ({ id: step, label: ANALYTICS_FUNNEL[step], count: quiet.filter(person => furthestStep(person) === i).length })),
      levels: levelBands(quietPlayers.map(person => person.level ?? 1)),
      social: leftRows(newPlayers, new Set(quietPlayers)),
    },
    hours: hourRows(visits, id => (people.get(id)?.firstSeen ?? 0) >= Math.max(from, trackingSince), Math.max(from, trackingSince), now),
    views,
    unopenedViews: unopened,
    actions: actionRows(visits),
    devices: tally(active.map(person => person.device), deviceLabel),
    sources: tally(newPeople.map(person => person.source ?? DIRECT_SOURCE), sourceLabel),
    filter,
    filterOptions: {
      classes: tally(allPlayers.map(person => person.className), classLabel),
      devices: tally(allPlayers.map(person => person.device), deviceLabel),
      sources: tally(allPlayers.map(person => person.source ?? DIRECT_SOURCE), sourceLabel),
      levels: levelBands(allPlayers.map(person => person.level ?? 1)),
    },
    splits: splitRows(everNewMatching, isInvited, today),
    breaks: breakRows(allPlayers.filter(matches), firstDay, today),
    tutorialQuestId,
    chosenTutorialQuestId,
    contentTutorialQuest,
    returnRates: RETURN_DAYS.map(days => returnRate(everNewMatching, days, today)),
    cohorts: cohortRows(everNewMatching, today),
    levels: levelBands(characters.map(character => character.level)),
    classes: ALL_CLASS_NAMES
      .map(id => ({ id, label: CLASS_DEFINITIONS[id].displayName, count: characters.filter(character => character.className === id).length }))
      .sort((a, b) => b.count - a.count),
    classLevels: ALL_CLASS_NAMES.map(id => ({
      id,
      label: CLASS_DEFINITIONS[id].displayName,
      levels: levelBands(characters.filter(character => character.className === id).map(character => character.level)),
    })),
  };
}

function leftRows(players: readonly AnalyticsPerson[], left: ReadonlySet<AnalyticsPerson>): AnalyticsLeftRow[] {
  const row = (id: string, label: string, fits: (person: AnalyticsPerson) => boolean): AnalyticsLeftRow => {
    const group = players.filter(fits);
    return { id, label, players: group.length, left: group.filter(person => left.has(person)).length };
  };
  return [
    row('partied', 'Partied with another player', person => person.steps.partied !== undefined),
    row('never_partied', 'Never partied', person => person.steps.partied === undefined),
    row('guilded', 'Joined a guild', person => person.steps.guilded !== undefined),
    row('never_guilded', 'Never joined a guild', person => person.steps.guilded === undefined),
  ];
}

function hourRows(visits: readonly AnalyticsVisit[], isNew: (personId: string) => boolean, from: number, now: number): AnalyticsHours {
  const first = Math.floor(from / HOUR_MS);
  const last = Math.floor(now / HOUR_MS);
  const seen = new Map<number, Set<string>>();
  for (const visit of visits) {
    for (let hour = Math.max(first, Math.floor(visit.start / HOUR_MS)); hour <= Math.min(last, Math.floor(visit.end / HOUR_MS)); hour++) {
      const people = seen.get(hour);
      if (people) people.add(visit.personId);
      else seen.set(hour, new Set([visit.personId]));
    }
  }
  const zeros = (): number[] => new Array<number>(WEEK_HOURS).fill(0);
  const hours: AnalyticsHours = { samples: zeros(), everyone: zeros(), newPeople: zeros() };
  for (let hour = first; hour <= last; hour++) {
    const slot = (hour + EPOCH_HOUR_OF_WEEK) % WEEK_HOURS;
    const people = seen.get(hour) ?? [];
    hours.samples[slot]++;
    for (const id of people) {
      hours.everyone[slot]++;
      if (isNew(id)) hours.newPeople[slot]++;
    }
  }
  return hours;
}

function isPlayer(person: AnalyticsPerson): boolean {
  return person.steps.class_chosen !== undefined;
}

/** Index in the funnel; a step missed by the recording counts when a later one was reached. */
function furthestStep(person: AnalyticsPerson): number {
  let furthest = -1;
  FUNNEL_STEPS.forEach((step, i) => {
    if (person.steps[step] !== undefined) furthest = i;
  });
  for (const [step, level] of LEVEL_STEPS) {
    if ((person.level ?? 0) >= level) furthest = Math.max(furthest, FUNNEL_STEPS.indexOf(step));
  }
  return furthest;
}

function isFunnelStep(step: AnalyticsStep): step is AnalyticsFunnelStep {
  return step in ANALYTICS_FUNNEL;
}

function hasReached(person: AnalyticsPerson, step: AnalyticsStep): boolean {
  return isFunnelStep(step) ? furthestStep(person) >= FUNNEL_STEPS.indexOf(step) : person.steps[step] !== undefined;
}

/** What new people who signed in went on to do. */
function pathRows(newPeople: readonly AnalyticsPerson[], isInvited: (person: AnalyticsPerson) => boolean, hasTutorial: boolean, today: number): AnalyticsPathRow[] {
  const everyone = newPeople.filter(person => hasReached(person, 'signed_in'));
  const named = everyone.filter(person => person.username);
  const invited = named.filter(isInvited);
  const others = named.filter(person => !isInvited(person));
  const row = (id: string, label: string, cell: (people: readonly AnalyticsPerson[]) => AnalyticsPathCell): AnalyticsPathRow =>
    ({ id, label, everyone: cell(everyone), invited: cell(invited), others: cell(others) });
  return [
    ...PATH_STEPS.filter(step => step !== 'tutorial_done' || hasTutorial).map(step => row(step, STEP_LABELS[step], people =>
      ({ count: people.filter(person => hasReached(person, step)).length, of: people.length, medianMs: timeToStep(people, step).medianMs }))),
    ...PATH_RETURNS.map(([days, label]) => row(`day_${days + 1}`, label, people => {
      const { returned, eligible } = returnRate(people, days, today);
      return { count: returned, of: eligible, medianMs: null };
    })),
  ];
}

/** From being first seen. Steps with no recorded time are left out. */
function timeToStep(people: readonly AnalyticsPerson[], step: AnalyticsStep): { medianMs: number | null; timed: number } {
  const times = people.flatMap(person => {
    const at = person.steps[step];
    return at === undefined ? [] : [Math.max(0, at - person.firstSeen)];
  });
  return { medianMs: median(times), timed: times.length };
}

function classLabel(id: string): string {
  return ALL_CLASS_NAMES.find(name => name === id) ? CLASS_DEFINITIONS[id as keyof typeof CLASS_DEFINITIONS].displayName : id;
}

function deviceLabel(device: string): string {
  return device[0].toUpperCase() + device.slice(1);
}

function sourceLabel(source: string): string {
  if (source === DIRECT_SOURCE) return 'Direct or unknown';
  return source === FRIEND_INVITE_SOURCE ? 'A friend\'s invite link' : source;
}

function matchesFilter(person: AnalyticsPerson, filter: AnalyticsPlayerFilter): boolean {
  return (filter.className === undefined || person.className === filter.className)
    && (filter.device === undefined || person.device === filter.device)
    && (filter.source === undefined || (person.source ?? DIRECT_SOURCE) === filter.source)
    && (filter.levels === undefined || levelBand(person.level ?? 1) === filter.levels)
    && (filter.partied === undefined || (person.steps.partied !== undefined) === filter.partied)
    && (filter.guilded === undefined || (person.steps.guilded !== undefined) === filter.guilded);
}

/** Return rates side by side for groups of new players. */
function splitRows(players: readonly AnalyticsPerson[], isInvited: (person: AnalyticsPerson) => boolean, today: number): AnalyticsSplit[] {
  const split = (id: string, label: string, groupOf: (person: AnalyticsPerson) => string, labelOf: (group: string) => string, order?: readonly string[]): AnalyticsSplit => {
    const groups = new Map<string, AnalyticsPerson[]>();
    for (const person of players) {
      const group = groupOf(person);
      const members = groups.get(group);
      if (members) members.push(person);
      else groups.set(group, [person]);
    }
    const rows = [...groups].map(([group, members]): AnalyticsSplitRow => ({
      id: group, label: labelOf(group), players: members.length, returns: COHORT_DAYS.map(days => returnRate(members, days, today)),
    }));
    return { id, label, rows: rows.sort((a, b) => (order ? order.indexOf(a.id) - order.indexOf(b.id) : b.players - a.players)) };
  };
  const when = (step: AnalyticsMilestone) => (person: AnalyticsPerson): string => {
    const at = person.steps[step];
    if (at === undefined) return 'never';
    return at - person.firstSeen < DAY_MS ? 'first_day' : 'later';
  };
  const whenLabels: Record<string, string> = { first_day: 'In their first day', later: 'Later', never: 'Not yet' };
  const whenOrder = Object.keys(whenLabels);
  return [
    split('invited', 'Joined through a friend\'s invite', person => (isInvited(person) ? 'yes' : 'no'), id => (id === 'yes' ? 'Yes' : 'No'), ['yes', 'no']),
    split('class', 'Class', person => person.className ?? 'unknown', id => (id === 'unknown' ? 'Not recorded' : classLabel(id))),
    split('partied', ANALYTICS_MILESTONES.partied, when('partied'), id => whenLabels[id], whenOrder),
    split('guilded', ANALYTICS_MILESTONES.guilded, when('guilded'), id => whenLabels[id], whenOrder),
    split('level', 'Level reached', person => levelBand(person.level ?? 1), id => id, LEVEL_BAND_LABELS),
    split('device', 'Device', person => person.device, deviceLabel),
    split('source', 'Where they came from', person => person.source ?? DIRECT_SOURCE, sourceLabel),
  ];
}

function breakRows(players: readonly AnalyticsPerson[], firstDay: number, today: number): AnalyticsBreaks {
  const perWeek: number[] = [];
  const ended: number[] = [];
  const away: { days: number; back: boolean }[] = [];
  for (const { days } of players) {
    if (days.length === 0) continue;
    const played = days.filter(day => day >= firstDay).length;
    if (played > 0) perWeek.push((played * 7) / Math.max(7, today - Math.max(firstDay, days[0]) + 1));
    for (let i = 1; i < days.length; i++) {
      const off = days[i] - days[i - 1] - 1;
      if (off < 1) continue;
      ended.push(off);
      away.push({ days: off, back: true });
    }
    // Today isn't over, so it is not a day off yet.
    away.push({ days: today - days[days.length - 1] - 1, back: false });
  }
  return {
    daysPerWeek: buckets(perWeek, DAYS_PER_WEEK, (value, max) => value < max),
    lengths: buckets(ended, BREAK_LENGTHS, (value, max) => value <= max),
    typicalDays: median(ended),
    comebacks: COMEBACK_DAYS.map(days => {
      const reached = away.filter(stretch => stretch.days >= days);
      return { days, away: reached.length, returned: reached.filter(stretch => stretch.back).length };
    }),
  };
}

function buckets(values: readonly number[], bounds: readonly (readonly [string, number])[], fits: (value: number, max: number) => boolean): AnalyticsCount[] {
  const counts = bounds.map(() => 0);
  for (const value of values) counts[bounds.findIndex(([, max]) => fits(value, max))]++;
  return bounds.map(([label], i) => ({ id: label, label, count: counts[i] }));
}

function dailyRows(
  firstDay: number, today: number, active: readonly AnalyticsPerson[], visits: readonly AnalyticsVisit[], accounts: readonly AnalyticsAccount[],
): AnalyticsDay[] {
  const rows: AnalyticsDay[] = [];
  for (let day = firstDay; day <= today; day++) {
    const seen = active.filter(person => person.days.includes(day));
    const visitsThatDay = visits.filter(visit => dayNumber(visit.start) === day);
    rows.push({
      day: dayKey(day * DAY_MS),
      visitors: seen.length,
      players: seen.filter(isPlayer).length,
      newAccounts: accounts.filter(account => dayNumber(account.createdAt) === day).length,
      visits: visitsThatDay.length,
      medianVisitMs: median(visitsThatDay.map(visit => visit.activeMs)),
    });
  }
  return rows;
}

function viewRows(visits: readonly AnalyticsVisit[]): { rows: AnalyticsViewRow[]; unopened: string[] } {
  const rows: AnalyticsViewRow[] = [];
  const unopened: string[] = [];
  for (const [view, label] of Object.entries(ANALYTICS_VIEWS) as [AnalyticsView, string][]) {
    const including = visits.filter(visit => visit.views[view]);
    if (including.length === 0) {
      unopened.push(label);
      continue;
    }
    rows.push({
      view,
      label,
      opens: including.reduce((sum, visit) => sum + visit.views[view]!.opens, 0),
      people: new Set(including.map(visit => visit.personId)).size,
      medianMs: median(including.map(visit => visit.views[view]!.ms)) ?? 0,
      exits: visits.filter(visit => visit.lastView === view).length,
    });
  }
  return { rows: rows.sort((a, b) => b.people - a.people || b.opens - a.opens), unopened };
}

function actionRows(visits: readonly AnalyticsVisit[]): AnalyticsActionRow[] {
  const totals = new Map<string, { count: number; people: Set<string> }>();
  for (const visit of visits) {
    for (const [action, count] of Object.entries(visit.actions)) {
      const total = totals.get(action) ?? { count: 0, people: new Set<string>() };
      total.count += count;
      total.people.add(visit.personId);
      totals.set(action, total);
    }
  }
  return [...totals]
    .flatMap(([id, total]) => isAnalyticsAction(id) ? [{ id, label: ANALYTICS_ACTIONS[id], count: total.count, people: total.people.size }] : [])
    .sort((a, b) => b.people - a.people || b.count - a.count);
}

function returnRate(players: readonly AnalyticsPerson[], days: number, today: number): AnalyticsReturnRate {
  const eligible = players.filter(person => dayNumber(person.firstSeen) + days < today);
  return {
    days,
    eligible: eligible.length,
    returned: eligible.filter(person => person.days.some(day => day >= dayNumber(person.firstSeen) + days)).length,
  };
}

function cohortRows(players: readonly AnalyticsPerson[], today: number): AnalyticsCohort[] {
  const rows: AnalyticsCohort[] = [];
  for (let i = 0; i < COHORT_WEEKS; i++) {
    const monday = mondayOf(today) - i * 7;
    const cohort = players.filter(person => mondayOf(dayNumber(person.firstSeen)) === monday);
    if (cohort.length === 0) continue;
    rows.push({ week: dayKey(monday * DAY_MS), size: cohort.length, returns: COHORT_DAYS.map(days => returnRate(cohort, days, today)) });
  }
  return rows;
}

function levelBands(levels: readonly number[]): AnalyticsCount[] {
  return LEVEL_BAND_LABELS.map(label => ({ id: label, label, count: levels.filter(level => levelBand(level) === label).length }));
}

function tally(ids: readonly (string | undefined)[], labelOf: (id: string) => string): AnalyticsCount[] {
  const counts = new Map<string, number>();
  for (const id of ids) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, label: labelOf(id), count })).sort((a, b) => b.count - a.count);
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}
