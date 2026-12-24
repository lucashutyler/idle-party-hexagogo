import { describe, expect, it } from 'vitest';
import { createAnalyticsSources } from '../src/analytics/analyticsSources';

type Params = Parameters<typeof createAnalyticsSources>;

describe('analytics sources', () => {
  const accounts = [
    { email: 'New@Example.com', username: 'ann', createdAt: '2026-12-01T00:00:00Z' },
    { email: 'other@example.com', username: 'bob', createdAt: '2026-12-01T00:00:00Z' },
  ];
  const quest = { id: 'q1', name: 'First steps' };
  const sources = (tutorialQuestId: string | null) => createAnalyticsSources(
    { getAllAccounts: () => accounts, findByEmail: () => null } as unknown as Params[0],
    () => undefined,
    () => ({ getTutorialQuestId: () => tutorialQuestId, getQuest: () => quest }) as unknown as ReturnType<Params[2]>,
    { inviterEmails: () => new Map([['new@example.com', 'bob@example.com']]) },
  );

  it('counts players who are in another world', () => {
    const away = { username: 'ann', character: { className: 'Mage', level: 7 } };
    const quests = { getCompletedQuestIds: () => new Set(['q1']), getCompleted: () => [{ questId: 'q1', completedAt: '2026-12-02T00:00:00Z' }] };
    const pm = {
      getAllSessions: () => [], getPartySize: () => 1, away: { all: () => [away] }, guilds: { getPlayerGuild: () => null },
      getSessionByUsername: () => undefined,
      characterOf: (name: string) => (name === 'ann' ? { username: 'ann', hasCharacter: () => true, getLevel: () => 7, getClassName: () => 'Mage', getMonsterKills: () => ({}), quests } : undefined),
    } as unknown as ReturnType<Params[1]>;
    const read = createAnalyticsSources(
      { getAllAccounts: () => accounts, findByUsername: (name: string) => accounts.find(a => a.username === name) } as unknown as Params[0],
      () => pm, () => ({ getQuest: () => quest }) as unknown as ReturnType<Params[2]>, { inviterEmails: () => new Map() },
    );
    expect(read.characters()).toEqual([{ username: 'ann', level: 7, className: 'Mage' }]);
    expect(read.playerFacts('ann')).toMatchObject({ level: 7, className: 'Mage' });
    expect(read.questFinishedAt('ann', 'q1')).toBe(Date.parse('2026-12-02T00:00:00Z'));
  });

  it('knows who came by an invite, whatever case their address was typed in', () => {
    expect(sources(null).accounts().map(account => [account.username, account.invited])).toEqual([['ann', true], ['bob', false]]);
  });

  it('reads the quest marked as the end of the tutorial', () => {
    expect(sources('q1').contentTutorialQuest()).toEqual(quest);
    expect(sources(null).contentTutorialQuest()).toBeNull();
  });
});
