import type { AccountStore } from '../auth/AccountStore.js';
import { grantedAdminRole } from '../auth/AdminRoles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { AnalyticsSources } from './AnalyticsService.js';

/** Reads the live game for analytics. */
export function createAnalyticsSources(accountStore: AccountStore, playerManager: () => PlayerManager | undefined): AnalyticsSources {
  return {
    playerFacts(username) {
      const pm = playerManager();
      const session = pm?.getSessionByUsername(username);
      if (!pm || !session) return null;
      return {
        level: session.getLevel(),
        hasCharacter: session.hasCharacter(),
        hasKill: Object.keys(session.getMonsterKills()).length > 0,
        hasFinishedQuest: session.quests.getCompletedQuestIds().size > 0,
        isPartied: pm.getPartySize(username) > 1,
      };
    },
    accounts() {
      return accountStore.getAllAccounts().map(account => ({
        username: account.username,
        createdAt: Date.parse(account.createdAt),
        isStaff: grantedAdminRole(account.email, accountStore) !== null,
      }));
    },
    characters() {
      return (playerManager()?.getAllSessions() ?? []).flatMap(session => {
        const className = session.getClassName();
        if (!className || !accountStore.findByUsername(session.username)) return [];
        return [{ username: session.username, level: session.getLevel(), className }];
      });
    },
  };
}
