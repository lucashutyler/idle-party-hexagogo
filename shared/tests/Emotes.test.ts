import { describe, expect, it } from 'vitest';
import {
  EMOTE_MOTIONS, EMOTE_MOTION_INFO, MAX_EMOTES, MAX_EMOTE_LINE, MAX_EMOTE_NAME, MAX_ROOM_EMOTES, canUseEmote, classPose, classPoseArtId, emoteFitProblem, emoteProblems, emotesFor,
} from '../src/systems/EmoteTypes';
import type { EmoteDefinition } from '../src/systems/EmoteTypes';
import { removedChatMessage } from '../src/systems/SocialTypes';

const WAVE: EmoteDefinition = { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves hello.', order: 5 };
const FLEX: EmoteDefinition = { id: 'flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'], classArt: ['Knight', 'Mage'] };
const CHEER: EmoteDefinition = { id: 'cheer', name: 'Cheer', icon: '🎉', motion: 'cheer', uses: ['emote', 'victory'], line: 'cheers!' };

describe('emoteProblems', () => {
  it('accepts an emote, a pose and one that is both', () => {
    expect([WAVE, FLEX, CHEER].flatMap(emoteProblems)).toEqual([]);
    expect(Object.keys(EMOTE_MOTION_INFO)).toEqual([...EMOTE_MOTIONS]);
  });

  it.each([
    ['nothing', null, 'object'], ['an unknown field', { ...WAVE, gold: 1 }, 'gold'], ['a reserved id', { ...WAVE, id: 'constructor' }, 'id'], ['a path for an id', { ...WAVE, id: '../x' }, 'id'],
    ['a long name', { ...WAVE, name: 'x'.repeat(MAX_EMOTE_NAME + 1) }, 'name'], ['a word for an icon', { ...WAVE, icon: 'wave' }, 'icon'],
    ['an unknown motion', { ...WAVE, motion: 'explode' }, 'motion'], ['a motion every object has', { ...WAVE, motion: 'constructor' }, 'motion'],
    ['no use', { ...WAVE, uses: [] }, 'uses'], ['an unknown use', { ...WAVE, uses: ['dance'] }, 'uses'], ['a use twice', { ...WAVE, uses: ['emote', 'emote'] }, 'uses'], ['uses that are text', { ...WAVE, uses: 'emote' }, 'uses'],
    ['no line', { ...WAVE, line: undefined }, 'line'], ['a long line', { ...WAVE, line: 'x'.repeat(MAX_EMOTE_LINE + 1) }, 'line'], ['two lines', { ...WAVE, line: 'waves\nhello' }, 'line'],
    ['HTML in a line', { ...WAVE, line: '<b>waves</b>' }, 'line'], ['a line on a pose', { ...FLEX, line: 'flexes.' }, 'line does nothing'],
    ['a default for an emote', { ...WAVE, defaultFor: ['Knight'] }, 'defaultFor does nothing'], ['a picture for an emote', { ...WAVE, classArt: ['Knight'] }, 'classArt does nothing'],
    ['an unknown class', { ...FLEX, defaultFor: ['Baker'] }, 'defaultFor'], ['a class twice', { ...FLEX, classArt: ['Mage', 'Mage'] }, 'classArt'],
    ['a broken order', { ...WAVE, order: 1.5 }, 'order'], ['a huge order', { ...WAVE, order: 1000 }, 'order'],
  ])('refuses %s', (_what, emote, message) => {
    expect(emoteProblems(emote).join(' ')).toContain(message);
  });
});

describe('a catalogue of emotes', () => {
  const many = (count: number, emote: EmoteDefinition): EmoteDefinition[] => Array.from({ length: count }, (_, i) => ({ ...emote, id: `e${i}`, defaultFor: undefined }));

  it('holds so many, and fewer that can be used in a room', () => {
    expect(emoteFitProblem(WAVE, many(MAX_ROOM_EMOTES - 1, CHEER))).toBeNull();
    expect(emoteFitProblem(WAVE, many(MAX_ROOM_EMOTES, CHEER))).toContain(String(MAX_ROOM_EMOTES));
    expect(emoteFitProblem(FLEX, many(MAX_ROOM_EMOTES, CHEER))).toBeNull();
    expect(emoteFitProblem(FLEX, many(MAX_EMOTES, FLEX))).toContain(String(MAX_EMOTES));
  });

  it('gives a class one pose of its own', () => {
    expect(emoteFitProblem({ ...CHEER, defaultFor: ['Mage', 'Knight'] }, [WAVE, FLEX])).toMatch(/Knight.*flex/);
    expect(emoteFitProblem({ ...CHEER, defaultFor: ['Mage'] }, [WAVE, FLEX])).toBeNull();
    expect(classPose([WAVE, FLEX], 'Knight')).toBe(FLEX);
    expect(classPose([WAVE, FLEX], 'Mage')).toBeUndefined();
  });

  it('lists by order, then name, with no order last', () => {
    const early = { ...CHEER, id: 'z', name: 'Zip', order: 0 };
    const all = [CHEER, WAVE, FLEX, { ...CHEER, id: 'a', name: 'Aha' }, early];
    expect(emotesFor(all, 'emote').map(e => e.name)).toEqual(['Zip', 'Wave', 'Aha', 'Cheer']);
    expect(emotesFor(all, 'victory').map(e => e.name)).toEqual(['Zip', 'Aha', 'Cheer', 'Flex']);
  });

  it('survives a damaged entry', () => {
    const broken = [null, { id: 'x' }, { id: 'y', uses: 5, defaultFor: 5 }] as never[];
    expect(canUseEmote(broken[1], 'emote')).toBe(false);
    expect(classPose(broken.slice(1), 'Knight')).toBeUndefined();
    expect(emoteFitProblem(FLEX, broken)).toBeNull();
    expect(emoteFitProblem(null as never, [FLEX])).toBeNull();
  });

  it('files a picture under the class and the pose', () => {
    expect(classPoseArtId('Knight', 'flex')).toBe('knight-flex');
  });
});

it('takes the emote off a line that was removed', () => {
  const line = { id: 'm', channelType: 'tile', channelId: '', senderUsername: 'ann', text: 'waves hello.', timestamp: 1, kind: 'action', emoteId: 'wave' } as const;
  expect(removedChatMessage(line, 'staff')).not.toHaveProperty('emoteId');
});
