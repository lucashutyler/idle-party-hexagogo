import type { CutsceneStepKind, CutsceneTriggerKind } from './CutsceneTypes.js';

export type CutsceneTargetType = 'room' | 'zone' | 'map' | 'npc' | 'quest' | 'monster' | 'dungeon' | 'item';

export interface CutsceneTriggerInfo {
  label: string;
  /** When it plays, for whoever writes the scene. */
  when: string;
  /** Every field besides `kind`, and what it holds. */
  fields: Record<string, string>;
  /** The field that names other content. */
  target?: { field: string; type: CutsceneTargetType };
  /** Only its first time counts, so a scene with only such triggers can't repeat. */
  once?: true;
}

const LATE_RECORD = 'Kills are only on record since they were first counted, so a long-time player may see this for a monster beaten before that; for a dungeon boss use dungeon_cleared.';

export const CUTSCENE_TRIGGER_INFO: Record<CutsceneTriggerKind, CutsceneTriggerInfo> = {
  class_chosen: {
    label: 'Class chosen', when: 'A new player picks a class: the opening of the game.', once: true,
    fields: { className: 'optional class name; absent = every class' },
  },
  enter_room: {
    label: 'Enters a room', when: 'The first time the player arrives in the room.',
    fields: { roomId: "room id (get_world); it stays on the same room when a deploy gives rooms their live ids" }, target: { field: 'roomId', type: 'room' },
  },
  enter_zone: {
    label: 'Enters a zone', when: 'The first time the player arrives in any room of the zone.',
    fields: { zoneId: 'zone id' }, target: { field: 'zoneId', type: 'zone' },
  },
  enter_map: {
    label: 'Enters a map', when: 'The first time the player arrives in any room of the map.',
    fields: { mapId: 'map id' }, target: { field: 'mapId', type: 'map' },
  },
  npc_talk: {
    label: 'Talks to an NPC', when: 'The player talks to the NPC. It plays once the conversation is closed.',
    fields: { npcId: 'NPC id' }, target: { field: 'npcId', type: 'npc' },
  },
  quest_accepted: {
    label: 'Accepts a quest', when: 'The player accepts the quest and has never finished it before.',
    fields: { questId: 'quest id' }, target: { field: 'questId', type: 'quest' },
  },
  quest_ready: {
    label: 'Quest ready to turn in', when: 'Every objective is done, and the player has never finished the quest before.',
    fields: { questId: 'quest id' }, target: { field: 'questId', type: 'quest' },
  },
  quest_turned_in: {
    label: 'Turns in a quest', when: 'The first time the player turns the quest in, after the rewards.',
    fields: { questId: 'quest id' }, target: { field: 'questId', type: 'quest' },
  },
  meet_monster: {
    label: 'Meets a monster', when: `The first fight against the monster starts. ${LATE_RECORD}`, once: true,
    fields: { monsterId: 'monster id' }, target: { field: 'monsterId', type: 'monster' },
  },
  kill_monster: {
    label: 'Defeats a monster', when: `The first win against the monster. ${LATE_RECORD}`, once: true,
    fields: { monsterId: 'monster id' }, target: { field: 'monsterId', type: 'monster' },
  },
  dungeon_floor: {
    label: 'Reaches a dungeon floor', when: 'The first time the player gets to the floor. Floors above 1 are not on record until the dungeon is cleared, so a player who reached one before but never cleared the dungeon still sees this once.',
    fields: { dungeonId: 'dungeon id', floor: 'floor number; 1 = entering the dungeon' }, target: { field: 'dungeonId', type: 'dungeon' },
  },
  dungeon_cleared: {
    label: 'Clears a dungeon', when: 'The first time the player clears the dungeon.',
    fields: { dungeonId: 'dungeon id' }, target: { field: 'dungeonId', type: 'dungeon' },
  },
  reach_level: {
    label: 'Reaches a level', when: 'The player reaches the level.', once: true,
    fields: { level: 'character level, 2 or more' },
  },
  get_item: {
    label: 'Gets an item', when: 'The first time the player gets the item. Items were not always recorded, so a long-time player may see this for one owned and lost long ago.', once: true,
    fields: { itemId: 'item id' }, target: { field: 'itemId', type: 'item' },
  },
};

export interface CutsceneStepInfo {
  label: string;
  does: string;
  /** Every field besides `id`, `kind` and `together`, and what it holds. */
  fields: Record<string, string>;
}

const SECONDS = 'optional seconds, 0 to 10, default 0.6';

export const CUTSCENE_STEP_INFO: Record<CutsceneStepKind, CutsceneStepInfo> = {
  backdrop: {
    label: 'Backdrop', does: 'Crossfades to a new picture and puts the camera back in the middle at zoom 1.',
    fields: {
      layers: '1 to 4 of {art: {kind, id}, depth?}, back to front; depth 0 (default) moves with the camera, 1 stays still',
      seconds: `${SECONDS}; 0 = a cut`,
      alt: 'optional description for screen readers, at most 200 characters',
    },
  },
  camera: {
    label: 'Camera', does: 'Moves and zooms over the backdrop. The edge of the picture never shows.',
    fields: { x: 'focus point, 0 (left) to 100 percent of the picture', y: 'focus point, 0 (top) to 100', zoom: '1 to 3', seconds: 'optional seconds, 0 to 10, default 2' },
  },
  fade: {
    label: 'Fade', does: 'Covers the picture with a colour, or uncovers it.',
    fields: { to: "'clear', 'black' or 'white'", seconds: SECONDS },
  },
  enter: {
    label: 'Enter', does: 'Someone from the cast steps on stage, or moves to another place. One person per place.',
    fields: { actorId: 'cast id', at: "'left', 'center' or 'right'", by: "optional 'slide' or 'fade'" },
  },
  leave: {
    label: 'Leave', does: 'Someone leaves the stage.',
    fields: { actorId: 'cast id', by: "optional 'slide' or 'fade'" },
  },
  say: {
    label: 'Line', does: 'A line of speech, or narration without an actor. Waits for a tap.',
    fields: { actorId: 'optional cast id; they need not be on stage', text: "1 to 300 characters; {player} becomes the viewer's name" },
  },
  wait: {
    label: 'Wait', does: 'Holds the picture.',
    fields: { seconds: '0 to 10' },
  },
};
