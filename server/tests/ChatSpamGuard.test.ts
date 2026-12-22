import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatChannelType } from '@idle-party-rpg/shared';
import { ChatSpamGuard, isSpamRefusal, REPEATED_CHARACTER_REFUSAL, REPEATED_LINK_REFUSAL, REPEATED_MESSAGE_REFUSAL } from '../src/game/social/ChatSpamGuard.js';

const AD = 'Selling cheap swords, come and buy';

describe('ChatSpamGuard', () => {
  let now: number;
  let guard: ChatSpamGuard;

  beforeEach(() => {
    now = 1_000_000;
    guard = new ChatSpamGuard(() => now);
  });

  const say = (text: string, channel: ChatChannelType = 'global', who = 'mira', kind?: 'roll' | 'action'): string | null => {
    const line = { text, ...(kind ? { kind } : {}) };
    const refusal = guard.refusalFor(who, channel, line);
    if (!refusal) guard.noteSent(who, channel, line);
    return refusal;
  };
  const sayTimes = (count: number, text: string, channel?: ChatChannelType) => Array.from({ length: count }, () => say(text, channel));

  it('refuses the same line a fourth time within a minute, across public channels', () => {
    expect([say(AD), say(AD, 'zone'), say(AD, 'tile')]).toEqual([null, null, null]);
    expect(say(AD)).toBe(REPEATED_MESSAGE_REFUSAL);
    now += 60_000;
    expect(say(AD)).toBeNull();
  });

  it('sees through case and punctuation', () => {
    ['Selling cheap swords, 50g!', 'SELLING CHEAP SWORDS 50g', 'selling... cheap swords 50g'].forEach(text => expect(say(text)).toBeNull());
    expect(say('Selling cheap swords 50g')).toBe(REPEATED_MESSAGE_REFUSAL);
  });

  it('lets a countdown through, but not an endless run of new prices', () => {
    for (const seconds of [5, 4, 3, 2, 1, 0]) expect(say(`Opening the crypt door in ${seconds}`, 'tile')).toBeNull();
    for (let price = 50; price < 56; price++) expect(say(`Selling cheap swords ${price}g`)).toBeNull();
    expect(say('Selling cheap swords 1g')).toBe(REPEATED_MESSAGE_REFUSAL);
  });

  it('tells videos on one site apart, up to a point', () => {
    for (const id of ['a1', 'b2', 'c3', 'd4', 'e5']) expect(say(`https://www.youtube.com/watch?v=${id}`)).toBeNull();
    expect(say('https://www.youtube.com/watch?v=f6')).toBe(REPEATED_LINK_REFUSAL);
  });

  it.each([
    'lol', 'lol lol lol lol lol lol', 'hahahahahahahahahaha', 'nooooooooooooooooooo', '5555555555555555', '12345678901234567890', '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉', '❤️', 'gg', 'thank you', ':)', '???',
    'おはよう', '大家好', '안녕하세요', 'สวัสดีครับ', 'ขอบคุณ', '。。。', 'LFG crypt',
  ])('lets %s be said again and again', (text) => {
    expect(sayTimes(8, text)).toEqual(Array(8).fill(null));
  });

  it.each([
    '今日はとても良い天気ですね。みんなで洞窟へ行きませんか？', '今天天气很好我们一起去地下城打怪物吧有人想来吗', 'วันนี้อากาศดีมากไปดันเจี้ยนกันไหมทุกคน',
    '5'.repeat(500), 'x'.repeat(79), '🎉🔥'.repeat(100), 'Look at https://example.com/a and https://example.com/b',
  ])('lets a long line through once: %s', (text) => {
    expect(say(text)).toBeNull();
  });

  it('refuses one character 80 times over', () => {
    expect(say('a'.repeat(80))).toBe(REPEATED_CHARACTER_REFUSAL);
    expect(say(`hi ${'🎉'.repeat(80)}`, 'zone', 'oskar')).toBe(REPEATED_CHARACTER_REFUSAL);
  });

  it('refuses the third post of one link within five minutes, whatever is around it', () => {
    expect(say('see https://example.com/shop')).toBeNull();
    expect(say('www.example.com/shop!')).toBeNull();
    expect(say('http://EXAMPLE.com/shop#now yes')).toBe(REPEATED_LINK_REFUSAL);
    now += 5 * 60_000;
    expect(say('https://example.com/shop')).toBeNull();
  });

  it('counts a link once per line', () => {
    expect(say('https://a.example https://a.example https://a.example')).toBeNull();
    expect(say('https://a.example')).toBeNull();
  });

  it.each(['party', 'guild', 'dm'] as const)('leaves %s chat alone', (channel) => {
    expect(sayTimes(10, AD, channel)).toEqual(Array(10).fill(null));
    expect(say(AD)).toBeNull();
  });

  it('leaves rolls alone', () => {
    for (let i = 0; i < 10; i++) expect(say('rolls 12 (1-100) with the dice', 'zone', 'mira', 'roll')).toBeNull();
  });

  it('judges each player alone', () => {
    sayTimes(4, AD);
    expect(say(AD, 'global', 'oskar')).toBeNull();
  });

  it('brings a short wait from the third strike, a minute at most, and forgets', () => {
    const strike = () => say('a'.repeat(80));
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      expect(strike()).toBe(REPEATED_CHARACTER_REFUSAL);
      let seconds = 0;
      while (say(`hello ${i}`) !== null) {
        now += 1_000;
        seconds++;
      }
      waits.push(seconds);
      now += 5_000;
    }
    expect(waits).toEqual([0, 0, 15, 30, 60, 60, 60, 60]);
    now += 10 * 60_000;
    strike();
    expect(say('hello again')).toBeNull();
  });

  it('counts tapping Send again on a refused line as one strike', () => {
    sayTimes(3, AD);
    expect(sayTimes(6, AD)).toEqual(Array(6).fill(REPEATED_MESSAGE_REFUSAL));
    expect(say('sorry about that')).toBeNull();
  });

  it('says how long a wait is, keeps private chat open, and does not extend it', () => {
    const strike = () => { say('a'.repeat(80)); now += 6_000; };
    strike(); strike();
    say('a'.repeat(80));
    const wait = say('hello')!;
    expect(wait).toContain('in 15 seconds');
    expect([wait, REPEATED_LINK_REFUSAL, REPEATED_MESSAGE_REFUSAL, REPEATED_CHARACTER_REFUSAL].every(isSpamRefusal)).toBe(true);
    expect(isSpamRefusal('No such channel')).toBe(false);
    expect(say('hello', 'party')).toBeNull();
    for (let i = 0; i < 14; i++) { now += 1_000; say('a'.repeat(80)); }
    expect(say('hello')).toContain('in 1 second.');
    now += 1_000;
    expect(say('hello')).toBeNull();
  });

  it('counts refusals for staff for a day', () => {
    expect(guard.refusalsOf('mira')).toBeNull();
    say(AD);
    expect(guard.refusalsOf('mira')).toBeNull();
    sayTimes(3, AD);
    guard.noteTooFast('mira');
    expect(guard.refusalsOf('mira')).toEqual({ spam: 1, tooFast: 1, lastAt: now });
    now += 24 * 60 * 60_000;
    expect(guard.refusalsOf('mira')).toBeNull();
    say('hello', 'global', 'oskar');
    expect(guard.senderCount).toBe(0);
  });
});
