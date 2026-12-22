import { describe, expect, it } from 'vitest';
import {
  LORE_TRIGGER_INFO, MAX_LORE_KILLS, MAX_LORE_PAGES, MAX_LORE_TEXT, MAX_LORE_TITLE, MAX_LORE_TRIGGERS, loreCountProblem, loreProblems, loreTargetOf, loreTriggers,
} from '../src/systems/LoreTypes';
import type { LoreDefinition, LoreTriggerKind } from '../src/systems/LoreTypes';

const page = (changes: Record<string, unknown> = {}) => ({
  id: 'harbor_1', title: 'The Harbor', text: 'First.\n\nSecond.', series: 'Harbor', order: 1, icon: '🔔', triggers: [{ kind: 'room', roomId: 'r1' }], ...changes,
});
const without = (field: string) => { const copy: Record<string, unknown> = page(); delete copy[field]; return copy; };

describe('loreProblems', () => {
  it('accepts a full page, a bare one and one trigger of each kind', () => {
    expect(loreProblems(page())).toEqual([]);
    expect(loreProblems({ id: 'a', title: 'A', text: 'b', triggers: [{ kind: 'monster', monsterId: 'm', kills: 25 }] })).toEqual([]);
    const triggers = (Object.keys(LORE_TRIGGER_INFO) as LoreTriggerKind[]).map(kind => ({ kind, [LORE_TRIGGER_INFO[kind].target]: 'x' }));
    expect(loreProblems(page({ triggers }))).toEqual([]);
    expect(triggers.map(t => loreTargetOf(t as never))).toEqual(triggers.map(() => 'x'));
  });

  it.each([
    ['no title', without('title'), 'title'], ['a blank title', page({ title: '  ' }), 'title'], ['a long title', page({ title: 'x'.repeat(MAX_LORE_TITLE + 1) }), 'title'],
    ['no text', without('text'), 'text'], ['a long text', page({ text: 'x'.repeat(MAX_LORE_TEXT + 1) }), 'text'],
    ['an empty series', page({ series: '' }), 'series'], ['half an order', page({ order: 1.5 }), 'order'], ['an order without a series', without('series'), 'order needs a series'],
    ['a long icon', page({ icon: '🔔'.repeat(9) }), 'icon'], ['a word for an icon', page({ icon: 'bell' }), 'icon'], ['a letter for an icon', page({ icon: 'A' }), 'icon'],
    ['a digit for an icon', page({ icon: '5' }), 'icon'], ['two emoji', page({ icon: '🔔💧' }), 'icon'], ['an emoji and a word', page({ icon: '🔔x' }), 'icon'], ['an emoji with a space', page({ icon: '🔔 ' }), 'icon'], ['an unsafe id', page({ id: '../x' }), 'id must'], ['a reserved id', page({ id: 'constructor' }), 'id must'],
    ['no triggers', without('triggers'), 'triggers'], ['an empty trigger list', page({ triggers: [] }), 'triggers'],
    ['too many triggers', page({ triggers: Array.from({ length: MAX_LORE_TRIGGERS + 1 }, (_, i) => ({ kind: 'item', itemId: `i${i}` })) }), 'triggers'],
    ['an unknown trigger', page({ triggers: [{ kind: 'zone', zoneId: 'z' }] }), 'kind must be one of'], ['a trigger kind every object has', page({ triggers: [{ kind: 'toString' }] }), 'kind must be one of'],
    ['a trigger without its target', page({ triggers: [{ kind: 'quest' }] }), 'needs questId'], ['a trigger field of another kind', page({ triggers: [{ kind: 'item', itemId: 'i', kills: 2 }] }), 'kills'],
    ['no kills at all', page({ triggers: [{ kind: 'monster', monsterId: 'm', kills: 0 }] }), 'kills'], ['endless kills', page({ triggers: [{ kind: 'monster', monsterId: 'm', kills: MAX_LORE_KILLS + 1 }] }), 'kills'],
    ['one thing named twice', page({ triggers: [{ kind: 'monster', monsterId: 'm' }, { kind: 'monster', monsterId: 'm', kills: 3 }] }), "monster 'm'"],
    ['a misspelt field', page({ tilte: 'x' }), 'tilte'],
  ])('refuses %s', (_name, value, part) => {
    expect(loreProblems(value).join(' ')).toContain(part);
  });

  it.each(['🔔', '❤️', '☠', '👍🏽', '🇫🇷', '5️⃣', '👩‍🚀', '👨‍👩‍👧‍👦', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '👩🏽‍❤️‍💋‍👨🏽'])('takes %s as one emoji', icon => {
    expect(loreProblems(page({ icon }))).toEqual([]);
  });

  it('never throws', () => {
    for (const value of [null, undefined, 3, 'x', [], {}, { triggers: [null, 4, {}] }, { id: {}, triggers: {} }]) expect(loreProblems(value)).not.toEqual([]);
    expect(loreTriggers({ id: 'x' } as LoreDefinition)).toEqual([]);
  });
});

it('limits how many pages there can be', () => {
  expect(loreCountProblem(MAX_LORE_PAGES)).toBeNull();
  expect(loreCountProblem(MAX_LORE_PAGES + 1)).toContain(String(MAX_LORE_PAGES));
});
