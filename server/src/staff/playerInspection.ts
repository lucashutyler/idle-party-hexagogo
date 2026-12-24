import { DEFAULT_COMBAT_PREFS, GUILD_RANK_LABELS, guildRankOf } from '@idle-party-rpg/shared';
import type { MailboxEntry, NamedRef, PlayerInspection } from '@idle-party-rpg/shared';
import type { ContentStore } from '../game/ContentStore.js';
import type { PlayerSaveData } from '../game/GameStateStore.js';
import type { GuildData } from '../game/social/GuildStore.js';

export interface InspectionContext {
  content: ContentStore;
  live: boolean;
  awayIn?: string;
  isOnline: boolean;
  partyMembers: string[];
  guild: GuildData | null;
  mailbox: readonly MailboxEntry[];
  now: number;
}

/**
 * What staff may see of a player. Every field is copied by name, so a new saved field stays out until someone adds it here.
 * Chat, direct message names, blocks, notifications, push subscriptions and emails must never be added.
 */
export function buildPlayerInspection(save: PlayerSaveData, ctx: InspectionContext): PlayerInspection {
  const { content } = ctx;
  const named = (id: string, find: (id: string) => { name: string } | undefined): NamedRef => ({ id, name: find(id)?.name ?? id });
  const item = (id: string) => named(id, key => {
    const def = content.getItem(key);
    const roomId = def?.variant?.destinationTileId;
    return def && roomId ? { name: `${def.name}: ${content.getTileById(roomId)?.name ?? 'a room that is gone'}` } : def;
  });
  const skills = content.getAllSkills();
  const skill = (id: string) => named(id, key => skills[key]);
  const skillSlot = (id: string | null) => (id ? skill(id) : null);
  const monster = (id: string) => named(id, key => content.getMonster(key));
  const quest = (id: string) => named(id, key => content.getQuest(key));
  const dungeon = (id: string) => named(id, key => content.getDungeon(key));
  const worn = (equipment: Record<string, string | null | undefined>) => Object.entries(equipment).flatMap(([slot, id]) => (id ? [{ slot, ...item(id) }] : []));

  const world = content.getWorld();
  const mapId = save.mapId ?? world.defaultMapId;
  const room = world.tiles.find(tile => tile.mapId === mapId && tile.col === save.position.col && tile.row === save.position.row);
  const { character, codex } = save;
  const guildMember = ctx.guild?.members.find(member => member.username === save.username);

  return {
    username: save.username,
    takenAt: ctx.now,
    source: ctx.live ? 'live' : 'saved',
    ...(ctx.awayIn ? { awayIn: ctx.awayIn } : {}),
    isOnline: ctx.isOnline,
    character: character ? {
      className: character.className,
      level: character.level,
      xp: character.xp,
      gold: character.gold ?? 0,
      craftLevel: character.craftLevel ?? 1,
      craftXp: character.craftXp ?? 0,
    } : null,
    equipment: worn(character?.equipment ?? {}),
    inventory: Object.entries(character?.inventory ?? {})
      .map(([id, quantity]) => ({ ...item(id), quantity }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    skills: {
      equipped: (character?.skillLoadout?.equippedSkills ?? []).map(skillSlot),
      priority: (character?.skillLoadout?.actionOrder ?? []).map(skill),
    },
    loadouts: (save.loadouts ?? []).map(loadout => ({
      name: loadout.name,
      equipment: worn(loadout.equipment),
      skills: loadout.equippedSkills.map(skillSlot),
    })),
    consumables: {
      belt: (save.potionBelt ?? []).map(id => (id ? item(id) : null)),
      elixir: save.activeElixir ? { ...item(save.activeElixir.itemId), expiresAt: save.activeElixir.expiresAtMs } : null,
    },
    position: {
      mapId,
      col: save.position.col,
      row: save.position.row,
      roomName: room?.name ?? null,
      zoneName: room ? content.getZone(room.zone)?.displayName ?? room.zone : null,
      roomsFound: save.unlockedKeys.length,
    },
    party: {
      role: save.partyRole ?? null,
      members: ctx.partyMembers,
      henchmen: (save.partyHenchmen ?? []).map(hire => named(hire.henchmanId, id => content.getHenchman(id))),
      autoRun: save.partyAutoRun ?? false,
    },
    guild: ctx.guild && guildMember ? {
      id: ctx.guild.info.id,
      name: ctx.guild.info.name,
      tag: ctx.guild.info.tag ?? null,
      rank: GUILD_RANK_LABELS[guildRankOf(ctx.guild.info, guildMember)],
    } : null,
    quests: {
      active: (save.activeQuests ?? []).map(({ questId, status, progress, acceptedAt }) => ({ ...quest(questId), status, progress: [...progress], acceptedAt })),
      completed: (save.completedQuests ?? []).map(({ questId, completedAt }) => ({ ...quest(questId), completedAt })),
    },
    crafting: (save.craftQueue?.jobs ?? []).map(job => ({
      ...named(job.recipeId, id => content.getRecipe(id)),
      targetItem: job.targetKey ? item(job.targetKey) : null,
    })),
    mailbox: ctx.mailbox.map(entry => ({
      from: entry.fromUsername,
      item: entry.itemId ? item(entry.itemId) : null,
      quantity: entry.quantity ?? 0,
      gold: entry.gold ?? 0,
      sentAt: entry.sentAt,
      staff: entry.staffGiftId !== undefined,
    })),
    codex: {
      monsters: codex?.monsters?.length ?? 0,
      encounters: codex?.encounters?.length ?? 0,
      items: codex?.items?.length ?? 0,
      shops: codex?.shops?.length ?? 0,
      dungeons: codex?.dungeons?.length ?? 0,
    },
    monsterKills: Object.entries(save.monsterKills ?? {}).map(([id, kills]) => ({ ...monster(id), kills })).sort((a, b) => b.kills - a.kills),
    dungeon: {
      run: save.dungeonRun ? { ...dungeon(save.dungeonRun.dungeonId), floor: save.dungeonRun.currentFloorIndex + 1 } : null,
      cleared: (save.clearedDungeons ?? []).map(dungeon),
    },
    preferences: { autoRetreatBelowPct: (save.combatPrefs ?? DEFAULT_COMBAT_PREFS).autoRetreatBelowPct },
    battleCount: save.battleCount,
  };
}
