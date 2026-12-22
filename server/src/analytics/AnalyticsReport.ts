import {
  ALL_CLASS_NAMES, ANALYTICS_ACTIONS, ANALYTICS_FUNNEL, ANALYTICS_MILESTONES, ANALYTICS_VIEWS, CLASS_DEFINITIONS, isAnalyticsAction, isAnalyticsView,
} from '@idle-party-rpg/shared';
import type {
  AnalyticsActionRow, AnalyticsCohort, AnalyticsCount, AnalyticsDay, AnalyticsFunnelStep, AnalyticsMilestone, AnalyticsRange, AnalyticsReport,
  AnalyticsReturnRate, AnalyticsView, AnalyticsViewRow,
} from '@idle-party-rpg/shared';
import type { AnalyticsAccount, AnalyticsCharacter } from './AnalyticsService.js';
import type { AnalyticsPerson, AnalyticsVisit } from './AnalyticsStore.js';
import { DAY_MS, dayKey, dayNumber, mondayOf } from './days.js';

export const QUIET_DAYS = 3;
const RETURN_DAYS = [1, 3, 7, 14, 30];
const COHORT_DAYS = [1, 7, 30];
const COHORT_WEEKS = 8;
const LEVEL_BANDS: readonly (readonly [number, number])[] = [[1, 1], [2, 4], [5, 9], [10, 14], [15, 19], [20, 29], [30, 39], [40, 49], [50, Infinity]];
const FUNNEL_STEPS = Object.keys(ANALYTICS_FUNNEL) as AnalyticsFunnelStep[];
const DIRECT_SOURCE = 'direct';

export interface AnalyticsReportInput {
  now: number;
  rangeDays: AnalyticsRange;
  includeStaff: boolean;
  trackingSince: number;
  people: Readonly<Record<string, AnalyticsPerson>>;
  aliases: Readonly<Record<string, string>>;
  visits: readonly AnalyticsVisit[];
  accounts: readonly AnalyticsAccount[];
  characters: readonly AnalyticsCharacter[];
}

export function buildAnalyticsReport(input: AnalyticsReportInput): AnalyticsReport {
  const { now, rangeDays, includeStaff, trackingSince } = input;
  const today = dayNumber(now);
  const firstDay = today - rangeDays + 1;
  const from = firstDay * DAY_MS;

  const accounts = input.accounts.filter(account => includeStaff || !account.isStaff);
  const staff = new Set(includeStaff ? [] : input.accounts.filter(account => account.isStaff).map(account => account.username));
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
    funnel: FUNNEL_STEPS.map((step, i) => ({ id: step, label: ANALYTICS_FUNNEL[step], count: newPeople.filter(person => furthestStep(person) >= i).length })),
    milestones: (Object.entries(ANALYTICS_MILESTONES) as [AnalyticsMilestone, string][])
      .map(([id, label]) => ({ id, label, count: newPlayers.filter(person => person.steps[id] !== undefined).length }))
      .sort((a, b) => b.count - a.count),
    milestoneBase: newPlayers.length,
    quiet: {
      quietDays: QUIET_DAYS,
      total: quiet.length,
      lastViews: tally(quiet.map(person => person.lastView), view => isAnalyticsView(view) ? ANALYTICS_VIEWS[view] : view),
      furthestSteps: FUNNEL_STEPS.map((step, i) => ({ id: step, label: ANALYTICS_FUNNEL[step], count: quiet.filter(person => furthestStep(person) === i).length })),
      levels: levelBands(quietPlayers.map(person => person.level ?? 1)),
    },
    views,
    unopenedViews: unopened,
    actions: actionRows(visits),
    devices: tally(active.map(person => person.device), device => device[0].toUpperCase() + device.slice(1)),
    sources: tally(newPeople.map(person => person.source ?? DIRECT_SOURCE), source => source === DIRECT_SOURCE ? 'Direct or unknown' : source),
    returnRates: RETURN_DAYS.map(days => returnRate(everNewPlayers, days, today)),
    cohorts: cohortRows(everNewPlayers, today),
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

function isPlayer(person: AnalyticsPerson): boolean {
  return person.steps.class_chosen !== undefined;
}

/** Index in the funnel; a step missed by the recording counts when a later one was reached. */
function furthestStep(person: AnalyticsPerson): number {
  let furthest = -1;
  FUNNEL_STEPS.forEach((step, i) => {
    if (person.steps[step] !== undefined) furthest = i;
  });
  return furthest;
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
  return LEVEL_BANDS.map(([min, max]) => {
    const label = max === Infinity ? `${min}+` : min === max ? `${min}` : `${min}-${max}`;
    return { id: label, label, count: levels.filter(level => level >= min && level <= max).length };
  });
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
