import { createHash, randomUUID } from 'crypto';
import {
  ANALYTICS_MAX_EVENTS, ANALYTICS_MAX_STRETCH_MS, ANALYTICS_VISIT_GAP_MS, NO_TRACKING_PARAM, isAnalyticsAction, isAnalyticsView,
} from '@idle-party-rpg/shared';
import type {
  AnalyticsAction, AnalyticsBatch, AnalyticsDevice, AnalyticsEvent, AnalyticsMilestone, AnalyticsPlayerFilter, AnalyticsRange, AnalyticsReport, AnalyticsStep, ClassName,
} from '@idle-party-rpg/shared';
import { nameOf, renamed } from '../game/UsernameKeyed.js';
import type { LiveName } from '../game/UsernameKeyed.js';
import type { AnalyticsPerson, AnalyticsState, AnalyticsStore, AnalyticsVisit } from './AnalyticsStore.js';
import { LEVEL_STEPS, buildAnalyticsReport } from './AnalyticsReport.js';
import { DAY_MS, dayNumber } from './days.js';

const TICK_MS = 60_000;
export const VISIT_RETENTION_DAYS = 180;
const DAY_LIST_LIMIT_DAYS = 400;
const VISIT_ID = /^[A-Za-z0-9-]{8,64}$/;
const SOURCE = /^[a-z0-9._-]{1,60}$/;
const DEVICES: readonly AnalyticsDevice[] = ['phone', 'tablet', 'desktop'];

const MILESTONE_BY_ACTION: Partial<Record<AnalyticsAction, AnalyticsMilestone>> = {
  move: 'moved',
  go_to_player: 'moved',
  accept_quest: 'quest_accepted',
  equip_item: 'equipped',
  equip_skill: 'skill_set',
  shop_buy: 'shopped',
  buy_cosmetic: 'shopped',
  shop_sell: 'shopped',
  shop_sell_many: 'shopped',
  craft_queue: 'crafted',
  artisan_order: 'crafted',
  hire_henchman: 'hired',
  enter_dungeon: 'dungeon',
  send_chat: 'chatted',
};

/** What the game knows about a player, read while they are here. */
export interface PlayerFacts {
  level: number;
  hasCharacter: boolean;
  hasKill: boolean;
  hasFinishedQuest: boolean;
  isPartied: boolean;
  className: string | null;
  guildJoinedAt: number | null;
}

export interface AnalyticsAccount {
  username: string | null;
  createdAt: number;
  isStaff: boolean;
  /** Signed up through another player's invite link. */
  invited: boolean;
}

export interface AnalyticsCharacter {
  username: string;
  level: number;
  className: ClassName;
}

export interface AnalyticsSources {
  playerFacts(username: string): PlayerFacts | null;
  /** When this player first turned the quest in. */
  questFinishedAt(username: string, questId: string): number | null;
  /** The live quest marked as the end of the tutorial. */
  contentTutorialQuest(): { id: string; name: string } | null;
  accounts(): AnalyticsAccount[];
  characters(): AnalyticsCharacter[];
}

export interface BatchSender {
  deviceToken: string;
  signedIn: boolean;
  username?: string;
  accountCreatedAt?: number;
  /** False refuses a browser never seen before, to cap how many one address can invent. */
  allowNewPerson?: () => boolean;
}

export interface TrackedConnection {
  action(type: unknown): void;
  closed(): void;
}

/** Records who opened what and how far they got. Never throws into the game. See docs/architecture/analytics.md. */
export class AnalyticsService {
  private state: AnalyticsState;
  private finished: AnalyticsVisit[] = [];
  private dirty = false;
  private enabled = false;
  private timer?: ReturnType<typeof setInterval>;
  private saving: Promise<void> = Promise.resolve();
  private prunedDay = 0;

  constructor(
    private readonly store: AnalyticsStore,
    private readonly sources: AnalyticsSources,
    private readonly now: () => number = Date.now,
  ) {
    this.state = this.emptyState();
  }

  async load(): Promise<void> {
    try {
      const saved = await this.store.loadState();
      this.state = saved ?? this.emptyState();
      this.dirty = !saved;
      this.enabled = true;
    } catch (err) {
      console.error('[Analytics] Could not load; nothing is recorded until the next restart:', err);
    }
  }

  start(): void {
    this.fillClassAndGuild();
    this.timer = setInterval(() => { void this.tick(); }, TICK_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.tick();
  }

  /** Returns false when the batch is malformed. */
  recordBatch(raw: unknown, sender: BatchSender): boolean {
    const batch = parseBatch(raw);
    if (!batch) return false;
    if (!this.enabled) return true;
    const personId = this.identify(batch, sender);
    if (!personId) return true;

    const now = this.now();
    const person = this.state.people[personId];
    person.lastSeen = now;
    const today = dayNumber(now);
    if (person.days[person.days.length - 1] !== today) person.days.push(today);
    this.reach(person, 'opened');
    if (sender.signedIn) this.reach(person, 'signed_in');
    if (sender.username) {
      this.reach(person, 'named');
      delete person.untracked;
    }

    const visit = this.openVisit(`${hashDevice(sender.deviceToken)}:${batch.visitId}`, personId, batch.device);
    visit.end = now;
    for (const event of batch.events) this.applyEvent(visit, person, event);
    this.sample(personId);
    this.dirty = true;
    return true;
  }

  /** What to record of one game connection: nothing when its browser asks not to be tracked. */
  connect(name: LiveName, requestUrl: string | undefined): TrackedConnection {
    if (!new URLSearchParams(requestUrl?.split('?')[1] ?? '').has(NO_TRACKING_PARAM)) {
      return { action: type => this.noteAction(nameOf(name), type), closed: () => this.samplePlayer(nameOf(name)) };
    }
    this.markUntracked(nameOf(name));
    return { action: () => this.markUntracked(nameOf(name)), closed: () => {} };
  }

  /** Counts a player's WebSocket request. Only people with a recorded visit are tracked. */
  noteAction(username: string, type: unknown): void {
    if (!isAnalyticsAction(type)) return;
    const personId = accountId(username);
    const person = this.personOf(personId);
    if (!person) return;
    const milestone = MILESTONE_BY_ACTION[type];
    if (milestone) this.reach(person, milestone);
    const visit = this.latestVisitOf(personId);
    if (visit) visit.actions[type] = (visit.actions[type] ?? 0) + 1;
    this.dirty = true;
  }

  /** Read how far a player has got; call when they disconnect so a short stay still counts. */
  samplePlayer(username: string): void {
    this.sample(accountId(username));
  }

  /** Visits already on disk are matched up when they are read. */
  rename(oldUsername: string, newUsername: string): void {
    const [from, to] = [accountId(oldUsername), accountId(newUsername)];
    const person = this.personOf(from);
    if (!this.enabled || !person) return;
    delete this.state.people[from];
    this.state.people[to] = { ...person, username: newUsername };
    for (const [device, id] of Object.entries(this.state.aliases)) this.state.aliases[device] = renamed(id, from, to);
    for (const visit of [...this.finished, ...Object.values(this.state.openVisits)]) visit.personId = renamed(visit.personId, from, to);
    (this.state.renames ??= []).push({ from, to, at: this.now() });
    this.dirty = true;
  }

  /** Which quest finishes the tutorial, null for the one marked in content. False when recording is off. */
  setTutorialQuest(questId: string | null): boolean {
    if (!this.enabled) return false;
    if (questId) this.state.tutorialQuestId = questId;
    else delete this.state.tutorialQuestId;
    this.followTutorialQuest();
    this.dirty = true;
    return true;
  }

  async report(rangeDays: AnalyticsRange, includeStaff: boolean, filter: AnalyticsPlayerFilter = {}): Promise<AnalyticsReport> {
    if (this.enabled) this.followTutorialQuest();
    const now = this.now();
    const since = (dayNumber(now) - rangeDays + 1) * DAY_MS;
    // Before the read, by id: a visit saved while the files are read is in both.
    const visits = new Map([...this.finished, ...Object.values(this.state.openVisits)].map(visit => [visit.id, visit]));
    for (const visit of await this.store.readVisits(since)) {
      if (!visits.has(visit.id)) visits.set(visit.id, { ...visit, personId: this.personIdNow(visit) });
    }
    return buildAnalyticsReport({
      now,
      rangeDays,
      includeStaff,
      filter,
      tutorialQuestId: this.state.tutorialStepQuestId ?? null,
      chosenTutorialQuestId: this.state.tutorialQuestId ?? null,
      contentTutorialQuest: this.sources.contentTutorialQuest(),
      trackingSince: this.state.trackingSince,
      people: this.state.people,
      aliases: this.state.aliases,
      visits: [...visits.values()],
      accounts: this.sources.accounts(),
      characters: this.sources.characters(),
    });
  }

  /** Ends stale visits, reads progress and saves. */
  tick(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    // A shutdown during boot ticks too, before players are loaded: everyone would lose the step's date.
    if (this.timer) this.followTutorialQuest();
    const now = this.now();
    for (const [key, visit] of Object.entries(this.state.openVisits)) {
      this.sample(visit.personId);
      if (now - visit.end < ANALYTICS_VISIT_GAP_MS) continue;
      this.finished.push(visit);
      delete this.state.openVisits[key];
      this.dirty = true;
    }
    this.saving = this.saving.then(() => this.save(now)).catch(err => {
      this.dirty = true;
      console.error('[Analytics] Failed to save:', err);
    });
    return this.saving;
  }

  private async save(now: number): Promise<void> {
    const today = dayNumber(now);
    if (today !== this.prunedDay) {
      this.prunePeople(today);
      await this.store.deleteVisitsBefore(now - VISIT_RETENTION_DAYS * DAY_MS);
      this.prunedDay = today;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const finished = [...this.finished];
    if (finished.length > 0) {
      await this.store.appendVisits(finished);
      this.finished = this.finished.slice(finished.length);
    }
    await this.store.saveState(this.state);
  }

  /** A visit from after a rename belongs to whoever took the old name. */
  private personIdNow({ personId, end }: AnalyticsVisit): string {
    return (this.state.renames ?? []).filter(({ at }) => end <= at).reduce((id, { from, to }) => renamed(id, from, to), personId);
  }

  /** Browsers that never signed in are forgotten with their visits; accounts keep their first and later steps. */
  private prunePeople(today: number): void {
    for (const [id, person] of Object.entries(this.state.people)) {
      if (!person.username && dayNumber(person.lastSeen) < today - VISIT_RETENTION_DAYS) delete this.state.people[id];
      else person.days = person.days.filter(day => day >= today - DAY_LIST_LIMIT_DAYS);
    }
    for (const [device, id] of Object.entries(this.state.aliases)) {
      if (!this.state.people[id]) delete this.state.aliases[device];
    }
    if (this.state.renames) this.state.renames = this.state.renames.filter(({ at }) => dayNumber(at) >= today - VISIT_RETENTION_DAYS);
    this.dirty = true;
  }

  private identify(batch: AnalyticsBatch, sender: BatchSender): string | null {
    const device = `d:${hashDevice(sender.deviceToken)}`;
    const alias = this.state.aliases[device];
    const id = sender.username ? accountId(sender.username) : alias ?? device;
    const joins = !!sender.username && (alias === undefined || alias === id) && !!this.personOf(device);
    if (!this.personOf(id) && !joins) {
      if (sender.allowNewPerson && !sender.allowNewPerson()) return null;
      const now = this.now();
      this.state.people[id] = { firstSeen: now, lastSeen: now, days: [], steps: {}, device: batch.device, ...(batch.source ? { source: batch.source } : {}) };
    }
    if (sender.username) {
      this.joinBrowserToAccount(device, id);
      const person = this.state.people[id];
      person.username = sender.username;
      if (sender.accountCreatedAt !== undefined && sender.accountCreatedAt < person.firstSeen) {
        person.firstSeen = sender.accountCreatedAt;
        // This browser only says how they came back.
        delete person.source;
      }
    }
    return id;
  }

  /** The first account on a browser takes over what was recorded before it signed in. */
  private joinBrowserToAccount(device: string, id: string): void {
    this.state.aliases[device] ??= id;
    const browser = this.personOf(device);
    if (!browser || this.state.aliases[device] !== id) return;
    const account = this.personOf(id);
    this.state.people[id] = account ? mergePeople(account, browser) : browser;
    delete this.state.people[device];
    for (const visit of Object.values(this.state.openVisits)) {
      if (visit.personId === device) visit.personId = id;
    }
  }

  private openVisit(key: string, personId: string, device: AnalyticsDevice): AnalyticsVisit {
    const open = this.state.openVisits[key];
    const now = this.now();
    if (open && open.personId === personId && now - open.end < ANALYTICS_VISIT_GAP_MS) return open;
    if (open) this.finished.push(open);
    const visit: AnalyticsVisit = { id: randomUUID(), personId, start: now, end: now, activeMs: 0, views: {}, actions: {}, device };
    this.state.openVisits[key] = visit;
    return visit;
  }

  private applyEvent(visit: AnalyticsVisit, person: AnalyticsPerson, event: AnalyticsEvent): void {
    const totals = visit.views[event.view] ??= { opens: 0, ms: 0 };
    if (event.kind === 'time') {
      totals.ms += event.ms;
      visit.activeMs += event.ms;
      return;
    }
    if (!event.back) totals.opens++;
    visit.lastView = event.view;
    person.lastView = event.view;
    if (event.view === 'login:code') this.reach(person, 'asked_sign_in');
  }

  private markUntracked(username: string): void {
    const person = this.personOf(accountId(username));
    if (!person || person.untracked) return;
    person.untracked = true;
    this.dirty = true;
  }

  private sample(personId: string): void {
    const person = this.personOf(personId);
    const facts = person?.username ? this.sources.playerFacts(person.username) : null;
    if (!person || person.untracked || !facts?.hasCharacter) return;
    const className = facts.className ?? undefined;
    for (const [step, level] of LEVEL_STEPS) {
      // Someone already past the level when the step was added would get today's date for it.
      if (facts.level >= level && (person.level ?? 0) < level) this.reach(person, step);
    }
    if (person.level !== facts.level || person.className !== className) {
      person.level = facts.level;
      person.className = className;
      this.dirty = true;
    }
    this.reach(person, 'class_chosen');
    if (facts.hasKill) this.reach(person, 'first_kill');
    if (facts.hasFinishedQuest) this.reach(person, 'quest_done');
    if (facts.isPartied) this.reach(person, 'partied');
    if (facts.guildJoinedAt !== null) this.reach(person, 'guilded', facts.guildJoinedAt);
    this.sampleTutorial(person);
  }

  /** For people last here before these were recorded: with only those who came back known, every class would look loyal. */
  private fillClassAndGuild(): void {
    for (const person of Object.values(this.state.people)) {
      if (!person.username || person.untracked || person.className !== undefined) continue;
      const facts = this.sources.playerFacts(person.username);
      if (!facts?.className) continue;
      person.className = facts.className;
      if (facts.guildJoinedAt !== null) this.reach(person, 'guilded', facts.guildJoinedAt);
      this.dirty = true;
    }
  }

  /** Works everyone's step out again when another quest has come to end the tutorial. */
  private followTutorialQuest(): void {
    const questId = this.state.tutorialQuestId ?? this.sources.contentTutorialQuest()?.id;
    if (questId === this.state.tutorialStepQuestId) return;
    if (questId) this.state.tutorialStepQuestId = questId;
    else delete this.state.tutorialStepQuestId;
    for (const person of Object.values(this.state.people)) {
      delete person.steps.tutorial_done;
      this.sampleTutorial(person);
    }
    this.dirty = true;
  }

  private sampleTutorial(person: AnalyticsPerson): void {
    const questId = this.state.tutorialStepQuestId;
    if (!questId || !person.username || person.untracked || person.steps.tutorial_done !== undefined) return;
    const at = this.sources.questFinishedAt(person.username, questId);
    if (at !== null) this.reach(person, 'tutorial_done', at);
  }

  private reach(person: AnalyticsPerson, step: AnalyticsStep, at: number = this.now()): void {
    if (person.steps[step] !== undefined) return;
    person.steps[step] = at;
    this.dirty = true;
  }

  private personOf(id: string): AnalyticsPerson | undefined {
    return Object.prototype.hasOwnProperty.call(this.state.people, id) ? this.state.people[id] : undefined;
  }

  private latestVisitOf(personId: string): AnalyticsVisit | undefined {
    let latest: AnalyticsVisit | undefined;
    for (const visit of Object.values(this.state.openVisits)) {
      if (visit.personId === personId && (!latest || visit.end > latest.end)) latest = visit;
    }
    return latest;
  }

  private emptyState(): AnalyticsState {
    return { trackingSince: this.now(), people: {}, aliases: {}, openVisits: {} };
  }
}

function accountId(username: string): string {
  return `u:${username}`;
}

function hashDevice(deviceToken: string): string {
  return createHash('sha256').update(deviceToken).digest('hex').slice(0, 24);
}

function mergePeople(account: AnalyticsPerson, browser: AnalyticsPerson): AnalyticsPerson {
  const [older, newer] = account.firstSeen <= browser.firstSeen ? [account, browser] : [browser, account];
  const steps = { ...account.steps };
  for (const [step, at] of Object.entries(browser.steps) as [AnalyticsStep, number][]) {
    steps[step] = Math.min(steps[step] ?? at, at);
  }
  return {
    ...newer,
    ...older,
    source: older.source,
    ...(account.level !== undefined ? { level: account.level } : {}),
    ...(account.className !== undefined ? { className: account.className } : {}),
    lastSeen: Math.max(account.lastSeen, browser.lastSeen),
    lastView: (account.lastSeen >= browser.lastSeen ? account : browser).lastView,
    days: [...new Set([...account.days, ...browser.days])].sort((a, b) => a - b),
    steps,
  };
}

function parseBatch(raw: unknown): AnalyticsBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const { visitId, device, source, events } = raw as Record<string, unknown>;
  if (typeof visitId !== 'string' || !VISIT_ID.test(visitId)) return null;
  if (!DEVICES.includes(device as AnalyticsDevice) || !Array.isArray(events)) return null;
  const cleanSource = typeof source === 'string' ? source.toLowerCase() : '';
  return {
    visitId,
    device: device as AnalyticsDevice,
    ...(SOURCE.test(cleanSource) ? { source: cleanSource } : {}),
    events: events.slice(0, ANALYTICS_MAX_EVENTS).flatMap(parseEvent),
  };
}

function parseEvent(raw: unknown): AnalyticsEvent[] {
  if (!raw || typeof raw !== 'object') return [];
  const { kind, view, ms, back } = raw as Record<string, unknown>;
  if (!isAnalyticsView(view)) return [];
  if (kind === 'view') return [{ kind, view, ...(back === true ? { back } : {}) }];
  if (kind !== 'time' || typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return [];
  return [{ kind, view, ms: Math.min(Math.round(ms), ANALYTICS_MAX_STRETCH_MS) }];
}
