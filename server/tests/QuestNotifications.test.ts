import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WEEKLY_COOLDOWN_MS } from '@idle-party-rpg/shared';
import type { QuestDefinition } from '@idle-party-rpg/shared';
import { forecastWorld } from './forecastFixture.js';

const TOUR: QuestDefinition = {
  id: 'tour', name: 'Look Around', description: '', scope: 'party_shared', rewards: [],
  objectives: [{ kind: 'open', screen: 'help' }, { kind: 'open', screen: 'codex', stage: 2 }],
};
const CATALOG = { tour: TOUR };
const ON = { events: { quest_ready: ['in_app' as const], quest_step: ['in_app' as const], quest_weekly_open: ['in_app' as const] }, channelDisabled: {} };

async function world() {
  const w = await forecastWorld();
  Object.assign(w.content, { getAllQuests: () => CATALOG, getQuestCatalog: () => CATALOG, getQuest: () => TOUR });
  const inbox = () => w.pm.notifications.getInbox(w.session.username).filter(n => n.category === 'quest').map(n => `${n.eventKey}: ${n.body}`);
  return { ...w, inbox };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('quest notifications', () => {
  const walkThrough = (w: Awaited<ReturnType<typeof world>>) => {
    w.session.quests.accept(TOUR, { playerLevel: 1, partySize: 1 });
    w.session.quests.applyOpen('help', CATALOG);
    w.session.quests.applyOpen('codex', CATALOG);
  };

  it('are off until turned on', async () => {
    const w = await world();
    walkThrough(w);
    expect(w.inbox()).toEqual([]);
  });

  it('tell of a new step and a quest ready to turn in', async () => {
    const w = await world();
    w.session.setNotificationPreferences(ON);
    walkThrough(w);
    expect(w.inbox().sort()).toEqual(['quest_ready: Look Around is ready to turn in.', 'quest_step: Look Around: step 2 of 2']);
  });

  it('keep the quiet hours when another device saves preferences without them', async () => {
    const w = await world();
    const quietHours = { enabled: true, startMinute: 0, endMinute: 60, timeZone: 'UTC' };
    w.session.setNotificationPreferences({ ...ON, quietHours });
    w.session.setNotificationPreferences(ON);
    expect(w.session.getNotificationPreferences()).toEqual({ ...ON, quietHours });
    w.session.setNotificationPreferences({ ...ON, quietHours: { ...quietHours, enabled: false } });
    expect(w.session.getNotificationPreferences().quietHours?.enabled).toBe(false);
  });

  it('tell once when a weekly quest opens again', async () => {
    const w = await world();
    w.session.setNotificationPreferences(ON);
    const start = Date.now();
    vi.spyOn(w.session.quests, 'getWeeklyCompletions')
      .mockReturnValue({ tour: new Date(start - WEEKLY_COOLDOWN_MS + 90_000).toISOString() });
    w.pm.tickWeeklyQuests(start + 60_000);
    expect(w.inbox()).toEqual([]);
    w.pm.tickWeeklyQuests(start + 120_000);
    w.pm.tickWeeklyQuests(start + 180_000);
    expect(w.inbox()).toEqual(['quest_weekly_open: Look Around is available again.']);
  });
});
