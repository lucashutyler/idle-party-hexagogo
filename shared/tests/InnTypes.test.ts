import { describe, expect, it } from 'vitest';
import { INN_AIMS, INN_AIM_LABELS, INN_NOTICE_MS, readInnAims, sanitizeInnNotice } from '../src/index.js';

const NOW = 1_800_000_000_000;
const notice = { aims: ['level', 'quests'], postedAt: NOW - 1000, expiresAt: NOW - 1000 + INN_NOTICE_MS };

describe('inn notices', () => {
  it('name every aim', () => {
    expect(Object.keys(INN_AIM_LABELS)).toEqual([...INN_AIMS]);
  });

  it.each([
    ['none', []], ['too many', ['level', 'quests', 'dungeons', 'crafting']], ['a repeat', ['level', 'level']],
    ['an unknown one', ['level', 'gold']], ['no list', 'level'],
  ])('refuse aims with %s', (_what, aims) => {
    expect(readInnAims(aims)).toBeNull();
  });

  it('are read back while they last', () => {
    expect(sanitizeInnNotice(notice, NOW)).toEqual(notice);
    expect(sanitizeInnNotice(notice, notice.expiresAt - 1)).toEqual(notice);
    expect(sanitizeInnNotice(notice, notice.expiresAt)).toBeUndefined();
  });

  it('are dropped when they would last longer than a new one, as after a clock set back', () => {
    expect(sanitizeInnNotice(notice, NOW - 60_000)).toBeUndefined();
  });

  it.each([null, undefined, 'x', [], {}, { ...notice, aims: [] }, { ...notice, expiresAt: 'soon' }, { ...notice, postedAt: null }, { ...notice, expiresAt: Infinity }])('ignore junk: %j', raw => {
    expect(sanitizeInnNotice(raw, NOW)).toBeUndefined();
  });
});
