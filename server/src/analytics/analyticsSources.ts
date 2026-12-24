import type { AccountStore } from '../auth/AccountStore.js';
import { grantedAdminRole } from '../auth/AdminRoles.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { AnalyticsSources } from './AnalyticsService.js';
import type { OutcomeSources } from './GameOutcomeRecorder.js';
import type { LiveCharacter, LiveParty } from './LiveReport.js';
import { DEV_BOT_EMAIL_DOMAIN } from '../game/DevSeed.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { FriendInvites } from '../game/social/FriendInvites.js';
import { baseItemId } from '@idle-party-rpg/shared';
import type { ClassName, GoldPlace } from '@idle-party-rpg/shared';

/** Reads the live game for analytics. */
export function createAnalyticsSources(
  accountStore: AccountStore, playerManager: () => PlayerManager | undefined, contentStore: () => ContentStore, friendInvites: Pick<FriendInvites, 'inviterEmails'>,
): AnalyticsSources {
  return {
    playerFacts(username) {
      const pm = playerManager();
      const session = pm?.characterOf(username);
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
      const done = playerManager()?.characterOf(username)?.quests.getCompleted().find(quest => quest.questId === questId);
      const at = done ? Date.parse(done.completedAt) : NaN;
      return Number.isFinite(at) ? at : null;
    },
    contentTutorialQuest() {
      const id = contentStore().getTutorialQuestId();
      const quest = id === null ? undefined : contentStore().getQuest(id);
      return quest ? { id: quest.id, name: quest.name } : null;
    },
    accounts() {
      const inviters = friendInvites.inviterEmails();
      return accountStore.getAllAccounts().map(account => ({
        username: account.username,
        createdAt: Date.parse(account.createdAt),
        isStaff: grantedAdminRole(account.email, accountStore) !== null,
        invited: inviters.has(account.email.toLowerCase()),
      }));
    },
    characters() {
      const pm = playerManager();
      const here = (pm?.getAllSessions() ?? []).map(session => ({ username: session.username, level: session.getLevel(), className: session.getClassName() }));
      const away = (pm?.away.all() ?? []).map(({ username, character }) => ({ username, level: character?.level ?? 1, className: character?.className }));
      return [...here, ...away].flatMap(({ username, level, className }) => (className && accountStore.findByUsername(username) ? [{ username, level, className: className as ClassName }] : []));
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
      for (const { username, character } of playerManager()?.away.all() ?? []) {
        if (!character || isLeftOut(username)) continue;
        for (const [itemId, amount] of Object.entries(character.inventory ?? {})) count(itemId, 'held', amount);
        for (const itemId of new Set(Object.values(character.equipment ?? {}))) if (itemId) count(itemId, 'worn', 1);
      }
      return totals;
    },
    goldHeld(isLeftOut) {
      const held: Record<GoldPlace, number> = { purses: 0, banks: 0, mail: 0, trades: 0, tips: 0 };
      const pm = playerManager();
      if (!pm) return held;
      const count = (place: GoldPlace, owner: string, gold = 0): void => { if (gold > 0 && !isLeftOut(owner)) held[place] += gold; };
      for (const session of pm.getAllSessions()) count('purses', session.username, session.getGold());
      for (const { username, character } of pm.away.all()) count('purses', username, character?.gold);
      for (const { members, bank, warRewards } of pm.guilds.getAll()) {
        if (members.every(member => isLeftOut(member.username))) continue;
        const waiting = warRewards?.find(({ itemId }) => itemId === null)?.amount ?? 0;
        held.banks += (bank?.gold ?? 0) + waiting;
      }
      for (const username of pm.mailboxes.getAllUsernames()) {
        for (const { gold } of pm.mailboxes.getMailbox(username)) count('mail', username, gold);
      }
      for (const { initiator, target } of pm.trades.getAllTrades()) {
        for (const side of [initiator, target]) if (side) count('trades', side.username, side.gold);
      }
      for (const { owner, tipGold } of pm.commissions.all()) count('tips', owner, tipGold);
      return held;
    },
    live(isLeftOut, since) {
      const pm = playerManager();
      const content = contentStore();
      const online = new Set(pm?.getOnlinePlayers());
      const characters: LiveCharacter[] = [];
      const partyIds = new Set<string>();
      for (const session of pm?.getAllSessions() ?? []) {
        const { username } = session;
        const className = session.getClassName();
        const loadout = session.getSkillLoadout();
        if (!pm || !className || !loadout || isLeftOut(username)) continue;
        if (!online.has(username) && !(Date.parse(accountStore.findByUsername(username)?.lastActiveAt ?? '') >= since)) continue;
        characters.push({
          className,
          level: session.getLevel(),
          gold: session.getGold(),
          partied: pm.getPartySize(username) > 1,
          equippedSkills: loadout.equippedSkills.flatMap(id => id ?? []),
          availableSkills: [...loadout.unlockedSkills, ...session.getGrantedSkillIds()],
        });
        const partyId = session.getPartyId();
        if (partyId) partyIds.add(partyId);
      }
      const parties = [...partyIds].flatMap((id): LiveParty[] => {
        const members = pm?.parties.getParty(id)?.members.map(member => member.username) ?? [];
        if (!pm || members.length === 0 || members.some(isLeftOut)) return [];
        return [{
          classes: members.flatMap(username => pm.getSessionByUsername(username)?.getClassName() ?? []),
          hires: pm.parties.getHenchmen(id).map(hire => content.getHenchman(hire.henchmanId)?.name ?? hire.henchmanId),
        }];
      });
      return { characters, parties, skills: Object.values(content.getAllSkills()) };
    },
    online() {
      const pm = playerManager();
      return pm?.getOnlinePlayers().map(username => ({ username, partySize: pm.getPartySize(username) })) ?? [];
    },
  };
}
