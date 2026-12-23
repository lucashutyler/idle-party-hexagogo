import { beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import type { ChatMessage, EmoteDefinition } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { CHAT_SEND_LIMIT_REFUSAL, EMOTE_LIMIT, EMOTE_LIMIT_REFUSAL } from '../src/game/social/ChatRateLimiter.js';
import { REPEATED_CHARACTER_REFUSAL } from '../src/game/social/ChatSpamGuard.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { fakeWs, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

const WAVE: EmoteDefinition = { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves hello.' };
const FLEX: EmoteDefinition = { id: 'flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'] };
const BOW: EmoteDefinition = { id: 'bow', name: 'Bow', icon: '🙇', motion: 'bow', uses: ['emote', 'victory'], line: 'bows.', defaultFor: ['Mage'] };

let emotes: Record<string, EmoteDefinition>;
let content: ReturnType<typeof itemRulesContent>;
let pm: PlayerManager;
let sockets: Map<string, WebSocket>;
const session = (name: string) => pm.getSessionByUsername(name)!;
const history = (name: string): ChatMessage[] => session(name).getChatHistory();
const pushed = (name: string, type: string) => vi.mocked(sockets.get(name)!.send).mock.calls.map(([data]) => JSON.parse(String(data))).filter(msg => msg.type === type);

beforeEach(async () => {
  emotes = { wave: WAVE, flex: FLEX, bow: BOW };
  content = Object.assign(itemRulesContent(), { getEmote: (id: string) => emotes[id], emoteList: () => Object.values(emotes) });
  pm = itemRulesManager(content, ['ann', 'bob', 'cat', 'new']);
  sockets = new Map();
  for (const name of ['ann', 'bob', 'cat', 'new']) {
    sockets.set(name, fakeWs());
    await pm.login(sockets.get(name)!, name);
    if (name !== 'new') session(name).setClass('Knight');
  }
});

describe('using an emote', () => {
  it('sends its line to the room, and to the sender, once each', () => {
    expect(pm.useEmote('ann', 'wave')).toBeNull();
    for (const name of ['ann', 'bob']) {
      expect(history(name)).toMatchObject([{ channelType: 'tile', channelId: '', senderUsername: 'ann', text: 'waves hello.', kind: 'action', emoteId: 'wave' }]);
      expect(pushed(name, 'chat_message')).toHaveLength(1);
    }
  });

  it('stays out of other rooms, and of the same place on another map', () => {
    vi.spyOn(session('bob'), 'getPosition').mockReturnValue({ ...session('bob').getPosition(), col: 1 });
    vi.spyOn(session('cat'), 'getMapId').mockReturnValue('elsewhere');
    expect(pm.useEmote('ann', 'wave')).toBeNull();
    expect(history('ann')).toHaveLength(1);
    expect([...history('bob'), ...history('cat')]).toEqual([]);
  });

  it('never reaches someone who blocked the sender everywhere, and does reach a block on direct messages', () => {
    session('bob').setBlockedUsers({ ann: 'all' });
    session('cat').setBlockedUsers({ ann: 'dm' });
    expect(pm.useEmote('ann', 'wave')).toBeNull();
    expect(history('bob')).toEqual([]);
    expect(history('cat')).toHaveLength(1);
  });

  it.each([['an unknown one', 'gone'], ['a pose', 'flex'], ['a word every object has', 'constructor']])('refuses %s', (_what, id) => {
    expect(pm.useEmote('ann', id)).toEqual(expect.any(String));
    expect(history('ann')).toEqual([]);
  });

  it('refuses a player with no character yet', () => {
    expect(pm.useEmote('new', 'wave')).toEqual(expect.any(String));
    expect(history('bob')).toEqual([]);
  });

  it('is limited on its own, and shares the limit of chat', () => {
    for (let i = 0; i < EMOTE_LIMIT.limit; i++) expect(pm.useEmote('ann', 'wave')).toBeNull();
    expect(pm.useEmote('ann', 'wave')).toBe(EMOTE_LIMIT_REFUSAL);
    for (const text of ['one', 'two']) expect(pm.sendPlayerChat('ann', 'tile', '', text)).toBeNull();
    expect(pm.sendPlayerChat('ann', 'tile', '', 'three')).toBe(CHAT_SEND_LIMIT_REFUSAL);
    for (let i = 0; i < 5; i++) expect(pm.sendPlayerChat('bob', 'party', '', `line ${i}`)).toBeNull();
    expect(pm.useEmote('bob', 'wave')).toBe(CHAT_SEND_LIMIT_REFUSAL);
  });

  it('waits like any other line while a player has to stay out of public chat', () => {
    vi.useFakeTimers();
    try {
      for (let strike = 0; strike < 3; strike++) {
        expect(pm.sendPlayerChat('ann', 'tile', '', 'x'.repeat(100))).toBe(REPEATED_CHARACTER_REFUSAL);
        vi.advanceTimersByTime(6_000);
      }
      expect(pm.useEmote('ann', 'wave')).toMatch(/^You can write in public chat again in 9 seconds/);
      expect([...history('ann'), ...history('bob')]).toEqual([]);
      expect(pm.useEmote('bob', 'wave')).toBeNull();
      vi.advanceTimersByTime(9_000);
      expect(pm.useEmote('ann', 'wave')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('can be repeated where a line of chat could not, and never brings a wait', () => {
    vi.useFakeTimers();
    try {
      emotes.wave = { ...WAVE, line: 'waves hello to everyone here.' };
      for (let i = 0; i < 6; i++) {
        expect(pm.useEmote('ann', 'wave')).toBeNull();
        vi.advanceTimersByTime(5_000);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('mentions nobody, whatever its line says', () => {
    const notify = vi.spyOn(pm.notify, 'notify');
    emotes.wave = { ...WAVE, line: 'waves at @bob.' };
    pm.useEmote('ann', 'wave');
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps the emote in history through a save, and drops one that is not an id', () => {
    pm.useEmote('ann', 'wave');
    const data = session('bob').toSaveData();
    const restored = (emoteId: unknown) => PlayerSession.fromSaveData(
      { ...data, chatHistory: [{ ...data.chatHistory![0], emoteId }] } as never, wrapGrids(session('bob')['grids'].get(session('bob').getMapId())!), content,
    ).getChatHistory()[0].emoteId;
    expect([restored('wave'), restored('x'.repeat(200)), restored({}), restored('')]).toEqual(['wave', undefined, undefined, undefined]);
  });
});

describe('a victory pose', () => {
  it('is the class\'s own until the player picks one, and again after they take it back', () => {
    expect(session('ann').getCombatLook()).toEqual({ pose: 'flex' });
    expect(pm.setVictoryPose('ann', 'bow')).toBeNull();
    expect(session('ann').getCombatLook()).toEqual({ pose: 'bow' });
    expect(pushed('ann', 'state').at(-1)).toMatchObject({ victoryPose: 'bow' });
    expect(pm.setVictoryPose('ann', null)).toBeNull();
    expect(session('ann').getCombatLook()).toEqual({ pose: 'flex' });
    expect(session('ann').getState([])).toMatchObject({ victoryPose: undefined });
  });

  it.each([['an unknown one', 'gone'], ['one only for rooms', 'wave']])('refuses %s and keeps the old', (_what, id) => {
    pm.setVictoryPose('ann', 'bow');
    expect(pm.setVictoryPose('ann', id)).toEqual(expect.any(String));
    expect(session('ann').getVictoryPose()).toBe('bow');
  });

  it('follows a new class while none is picked, and stays when one is', () => {
    session('ann').forceSetClass('Mage');
    expect(session('ann').getCombatLook()).toEqual({ pose: 'bow' });
    session('ann').forceSetClass('Archer');
    expect(session('ann').getCombatLook()).toEqual({});
    pm.setVictoryPose('ann', 'flex');
    session('ann').forceSetClass('Mage');
    expect(session('ann').getCombatLook()).toEqual({ pose: 'flex' });
  });

  it('is saved, and comes back with content that lost it', () => {
    expect(session('ann').toSaveData().victoryPose).toBeUndefined();
    pm.setVictoryPose('ann', 'bow');
    delete emotes.bow;
    expect(session('ann').getCombatLook()).toEqual({ pose: 'flex' });
    const data = session('ann').toSaveData();
    expect(data.victoryPose).toBe('bow');
    const grids = wrapGrids(session('ann')['grids'].get(session('ann').getMapId())!);
    const restored = PlayerSession.fromSaveData(JSON.parse(JSON.stringify(data)), grids, content);
    expect(restored.getVictoryPose()).toBeUndefined();
    emotes.bow = BOW;
    expect(restored.getVictoryPose()).toBe('bow');
    for (const victoryPose of [5, {}, 'x'.repeat(129)]) {
      expect(PlayerSession.fromSaveData({ ...data, victoryPose } as never, grids, content).toSaveData().victoryPose).toBeUndefined();
    }
  });
});

it('takes only well-formed messages', () => {
  expect(clientMessageProblem({ type: 'use_emote', emoteId: 'wave' })).toBeNull();
  expect(clientMessageProblem({ type: 'set_victory_pose', emoteId: null })).toBeNull();
  for (const message of [
    { type: 'use_emote' }, { type: 'use_emote', emoteId: null }, { type: 'use_emote', emoteId: 'constructor' }, { type: 'set_victory_pose' }, { type: 'set_victory_pose', emoteId: 5 },
  ]) expect(clientMessageProblem(message)).not.toBeNull();
});
