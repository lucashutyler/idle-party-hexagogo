import type { AccountStore } from '../auth/AccountStore.js';
import { grantedAdminRole } from '../auth/AdminRoles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { AnalyticsSources } from './AnalyticsService.js';
import type { OutcomeSources } from './GameOutcomeRecorder.js';
import { DEV_BOT_EMAIL_DOMAIN } from '../game/DevSeed.js';
import type { ContentStore } from '../game/ContentStore.js';
import { baseItemId } from '@idle-party-rpg/shared';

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
        className: session.getClassName(),
        guildJoinedAt: pm.guilds.getPlayerGuild(username)?.members.find(member => member.username === username)?.joinedAt ?? null,
      };
    },
    questFinishedAt(username, questId) {
      const done = playerManager()?.getSessionByUsername(username)?.quests.getCompleted().find(quest => quest.questId === questId);
      const at = done ? Date.parse(done.completedAt) : NaN;
      return Number.isFinite(at) ? at : null;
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

/** Reads accounts, characters and live content for the game totals. */
export function createOutcomeSources(
  accountStore: AccountStore, playerManager: () => PlayerManager | undefined, contentStore: () => ContentStore,
): OutcomeSources {
  return {
    isLeftOut(username) {
      const account = accountStore.findByUsername(username);
      return !account || account.email.endsWith(DEV_BOT_EMAIL_DOMAIN) || grantedAdminRole(account.email, accountStore) !== null;
    },
    labels() {
      const content = contentStore();
      return {
        zone: id => content.getZone(id)?.displayName,
        encounter: id => content.getAllEncounters()[id]?.name,
        dungeon: id => content.getDungeon(id)?.name,
        room: id => {
          const room = content.getTileById(id);
          return room && `${room.name} (${content.getZone(room.zone)?.displayName ?? room.zone})`;
        },
        item: id => content.getItem(id),
      };
    },
    holdings(isLeftOut) {
      const totals = new Map<string, { held: number; worn: number }>();
      const count = (itemId: string, where: 'held' | 'worn', amount: number): void => {
        const id = baseItemId(itemId);
        const total = totals.get(id) ?? { held: 0, worn: 0 };
        total[where] += amount;
        totals.set(id, total);
      };
      for (const session of playerManager()?.getAllSessions() ?? []) {
        if (isLeftOut(session.username)) continue;
        for (const [itemId, amount] of Object.entries(session.getInventory())) count(itemId, 'held', amount);
        for (const itemId of session.getEquippedItemIds()) count(itemId, 'worn', 1);
      }
      return totals;
    },
  };
}
