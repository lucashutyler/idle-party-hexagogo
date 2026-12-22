import { describe, expect, it } from 'vitest';
import {
  CUTSCENE_STEP_INFO,
  CUTSCENE_TRIGGER_INFO,
  EMPTY_CUTSCENE_STAGE,
  MAX_CUTSCENES,
  cutsceneArts,
  cutsceneCountProblem,
  cutsceneLineText,
  cutsceneProblems,
  cutsceneStageAt,
  withCutsceneStepIds,
} from '../src/index.js';
import type { CutsceneDefinition, CutsceneStep } from '../src/index.js';

const LAYERS = [{ art: { kind: 'cutscene' as const, id: 'sky' }, depth: 1 }, { art: { kind: 'zone' as const, id: 'isle' } }];

const STEPS: CutsceneStep[] = [
  { id: 'back', kind: 'backdrop', layers: LAYERS, seconds: 0, alt: 'A bay.', together: true },
  { id: 'pan', kind: 'camera', x: 10, y: 90, zoom: 2 },
  { id: 'a-in', kind: 'enter', actorId: 'a', at: 'left', by: 'slide' },
  { id: 'b-in', kind: 'enter', actorId: 'b', at: 'right' },
  { id: 'line', kind: 'say', actorId: 'a', text: 'Hello, {player}.' },
  { id: 'a-move', kind: 'enter', actorId: 'a', at: 'center' },
  { id: 'b-out', kind: 'leave', actorId: 'b', by: 'fade' },
  { id: 'dark', kind: 'fade', to: 'black' },
  { id: 'cut', kind: 'backdrop', layers: [LAYERS[1]] },
  { id: 'hold', kind: 'wait', seconds: 1 },
];

function scene(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'bay', name: 'The Bay', triggers: [{ kind: 'enter_zone', zoneId: 'isle' }], repeat: { everyMinutes: 60 },
    cast: [{ id: 'a', name: 'Ada', portrait: { kind: 'npc', id: 'ada' } }, { id: 'b', name: 'You', portrait: { kind: 'player' } }],
    steps: structuredClone(STEPS), ...changes,
  };
}

const say = (changes: Record<string, unknown> = {}) => ({ id: 's1', kind: 'say', text: 'Hi.', ...changes });
const steps = (...list: unknown[]) => scene({ steps: list });

describe('cutsceneProblems', () => {
  it('accepts a full scene, and one with nothing optional', () => {
    expect(cutsceneProblems(scene())).toEqual([]);
    expect(cutsceneProblems({ id: 'x', name: 'X', triggers: [], cast: [], steps: [say()] })).toEqual([]);
  });

  it('accepts one trigger of every kind with only its listed fields', () => {
    const values: Record<string, unknown> = { floor: 2, level: 5, className: 'Mage' };
    for (const [kind, info] of Object.entries(CUTSCENE_TRIGGER_INFO)) {
      const trigger = Object.fromEntries(Object.keys(info.fields).map(field => [field, values[field] ?? 'some_id']));
      expect(cutsceneProblems(scene({ repeat: undefined, triggers: [{ kind, ...trigger }] })), kind).toEqual([]);
      expect(cutsceneProblems(scene({ repeat: undefined, triggers: [{ kind, ...trigger, extra: 1 }] })), kind).toHaveLength(1);
      if (info.target) expect(cutsceneProblems(scene({ triggers: [{ kind }] })).join(), kind).toContain(info.target.field);
    }
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an unknown field', scene({ trigers: [] }), 'trigers'],
    ['a blank name', scene({ name: ' ' }), 'name must be'],
    ['a long name', scene({ name: 'x'.repeat(61) }), 'name must be'],
    ['a reserved id', scene({ id: 'constructor' }), 'reserved word'],
    ['no id', scene({ id: undefined }), 'id must be'],
    ['an unknown trigger', scene({ triggers: [{ kind: 'sneeze' }] }), 'trigger 0 kind'],
    ['an inherited name as trigger', scene({ triggers: [{ kind: 'toString' }] }), 'trigger 0 kind'],
    ['five triggers', scene({ triggers: Array(5).fill({ kind: 'enter_zone', zoneId: 'isle' }) }), 'triggers must be a list of 0 to 4'],
    ['floor 0', scene({ triggers: [{ kind: 'dungeon_floor', dungeonId: 'den', floor: 0 }] }), 'floor must be'],
    ['level 1', scene({ repeat: undefined, triggers: [{ kind: 'reach_level', level: 1 }] }), 'level must be'],
    ['an unknown class', scene({ triggers: [{ kind: 'class_chosen', className: 'Baker' }] }), 'className must be'],
    ['a short repeat', scene({ repeat: { everyMinutes: 59 } }), 'everyMinutes'],
    ['a null repeat', scene({ repeat: null }), 'repeat must be'],
    ['a repeat on a fight, which never stops', scene({ triggers: [{ kind: 'meet_monster', monsterId: 'x' }, { kind: 'kill_monster', monsterId: 'x' }] }), "can't repeat"],
    ['a repeat that can never happen', scene({ triggers: [{ kind: 'reach_level', level: 5 }, { kind: 'get_item', itemId: 'x' }] }), "can't repeat"],
    ['nine in the cast', scene({ cast: Array(9).fill({}) }), 'cast must be a list'],
    ['a cast id used twice', scene({ cast: Array(2).fill({ id: 'a', name: 'A', portrait: { kind: 'player' } }), steps: [say()] }), 'used twice: a'],
    ['an unknown portrait kind', scene({ cast: [{ id: 'a', name: 'A', portrait: { kind: 'song', id: 'x' } }], steps: [say()] }), 'portrait kind must be'],
    ['a class portrait of no class', scene({ cast: [{ id: 'a', name: 'A', portrait: { kind: 'class', id: 'Baker' } }], steps: [say()] }), 'must be one of Knight'],
    ['no steps', steps(), 'steps must be a list of 1 to 60'],
    ['too many steps', steps(...Array.from({ length: 61 }, (_, i) => say({ id: `s${i}` }))), 'steps must be a list'],
    ['a step id used twice', steps(say(), say()), 'step ids must be unique'],
    ['a step without id', steps(say({ id: undefined })), 'step 0 id must be'],
    ['an unknown step', steps({ id: 'x', kind: 'explode' }), 'step 0 (\'x\') kind'],
    ['a misspelt step field', steps(say({ txt: 'x' })), 'txt'],
    ['nothing to see or read', steps({ id: 'w', kind: 'wait', seconds: 1 }), 'at least one say or backdrop'],
    ['a long line', steps(say({ text: 'x'.repeat(301) })), 'text must be 1 to 300'],
    ['a speaker not in the cast', steps(say({ actorId: 'ghost' })), 'nobody in the cast'],
    ['together on a line', steps(say({ together: true }), say({ id: 's2' })), "can't be together"],
    ['together false', steps({ id: 'f', kind: 'fade', to: 'black', together: false }, say()), 'together must be true'],
    ['together on the last step', steps(say(), { id: 'f', kind: 'fade', to: 'black', together: true }), 'nothing follows it'],
    ['a wait without seconds', steps(say(), { id: 'w', kind: 'wait' }), 'seconds must be'],
    ['eleven seconds', steps(say(), { id: 'w', kind: 'wait', seconds: 11 }), 'seconds must be'],
    ['a zoom of 4', steps(say(), { id: 'c', kind: 'camera', x: 0, y: 0, zoom: 4 }), 'zoom must be'],
    ['a camera without y', steps(say(), { id: 'c', kind: 'camera', x: 0, zoom: 1 }), 'y must be'],
    ['an unknown veil', steps(say(), { id: 'f', kind: 'fade', to: 'red' }), 'to must be one of'],
    ['no layers', steps({ id: 'b', kind: 'backdrop', layers: [] }), 'layers must be a list of 1 to 4'],
    ['the player as a layer', steps({ id: 'b', kind: 'backdrop', layers: [{ art: { kind: 'player' } }] }), 'only for the cast'],
    ['a layer id that climbs out', steps({ id: 'b', kind: 'backdrop', layers: [{ art: { kind: 'cutscene', id: '../x' } }] }), 'needs an artwork id'],
    ['depth 2', steps({ id: 'b', kind: 'backdrop', layers: [{ art: { kind: 'zone', id: 'x' }, depth: 2 }] }), 'depth must be'],
    ['a place that is taken', steps(say(), { id: 'i', kind: 'enter', actorId: 'a', at: 'left' }, { id: 'j', kind: 'enter', actorId: 'b', at: 'left' }), "where 'a' still stands"],
    ['an unknown place', steps(say(), { id: 'i', kind: 'enter', actorId: 'a', at: 'roof' }), 'at must be one of'],
    ['too much text in all', scene({ name: 'x'.repeat(40_001) }), 'characters of JSON'],
  ])('refuses %s', (_label, broken, message) => {
    expect(cutsceneProblems(broken).join('\n')).toContain(message);
  });

  it('never throws, whatever it is given', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const junk = [null, undefined, 3, 'x', [], {}, cycle, { big: 1n }];
    for (const value of junk) expect(cutsceneProblems(value).length).toBeGreaterThan(0);
    for (const value of junk) {
      for (const field of ['id', 'name', 'triggers', 'repeat', 'cast', 'steps']) {
        for (const wrapped of [value, [value]]) expect(() => cutsceneProblems(scene({ [field]: wrapped }))).not.toThrow();
      }
      for (const field of ['layers', 'art', 'portrait']) expect(() => cutsceneProblems(steps({ id: 'b', kind: 'backdrop', [field]: [value] }))).not.toThrow();
    }
  });

  it('lets a place be used again once it is free', () => {
    const enter = (id: string, actorId: string, at: string) => ({ id, kind: 'enter', actorId, at });
    expect(cutsceneProblems(steps(say(), enter('1', 'a', 'left'), enter('2', 'a', 'center'), enter('3', 'b', 'left')))).toEqual([]);
    expect(cutsceneProblems(steps(say(), enter('1', 'a', 'left'), { id: '2', kind: 'leave', actorId: 'a' }, enter('3', 'b', 'left')))).toEqual([]);
  });

  it('caps how many scenes there are', () => {
    expect(cutsceneCountProblem(MAX_CUTSCENES)).toBeNull();
    expect(cutsceneCountProblem(MAX_CUTSCENES + 1)).toContain(String(MAX_CUTSCENES));
  });
});

describe('step ids', () => {
  it('fills in the lowest free ones and keeps the rest', () => {
    const given = { steps: [{ kind: 'wait' }, { id: 's1', kind: 'wait' }, { kind: 'wait' }] };
    expect(withCutsceneStepIds(given).steps).toEqual([{ id: 's2', kind: 'wait' }, { id: 's1', kind: 'wait' }, { id: 's3', kind: 'wait' }]);
    expect(given.steps[0]).toEqual({ kind: 'wait' });
  });

  it('hands malformed input back for the checks to refuse', () => {
    for (const value of [null, 3, {}, { steps: 'x' }]) expect(withCutsceneStepIds(value)).toEqual(value);
    expect(withCutsceneStepIds({ steps: [null, 4] })).toEqual({ steps: [null, 4] });
  });
});

describe('cutsceneStageAt', () => {
  const script = { steps: STEPS };

  it('starts empty', () => {
    expect(cutsceneStageAt(script, -1)).toEqual(EMPTY_CUTSCENE_STAGE);
  });

  it('builds up step by step', () => {
    expect(cutsceneStageAt(script, 0)).toMatchObject({ layers: LAYERS, alt: 'A bay.', camera: { x: 50, y: 50, zoom: 1 }, line: null });
    expect(cutsceneStageAt(script, 1).camera).toEqual({ x: 10, y: 90, zoom: 2 });
    expect(cutsceneStageAt(script, 4)).toMatchObject({
      actors: [{ actorId: 'a', at: 'left' }, { actorId: 'b', at: 'right' }], line: { actorId: 'a', text: 'Hello, {player}.' },
    });
    expect(cutsceneStageAt(script, 5)).toMatchObject({ actors: [{ actorId: 'b', at: 'right' }, { actorId: 'a', at: 'center' }], line: null });
    expect(cutsceneStageAt(script, 7)).toMatchObject({ actors: [{ actorId: 'a', at: 'center' }], veil: 'black', camera: { zoom: 2 } });
  });

  it('centres the camera on a new backdrop and drops the old description', () => {
    const last = cutsceneStageAt(script, 99);
    expect(last).toMatchObject({ layers: [LAYERS[1]], camera: { x: 50, y: 50, zoom: 1 }, veil: 'black' });
    expect(last.alt).toBeUndefined();
  });

  it('skips a step kind it does not know', () => {
    const odd = { steps: [STEPS[0], { id: 'x', kind: 'shake' } as unknown as CutsceneStep] };
    expect(cutsceneStageAt(odd, 1)).toEqual(cutsceneStageAt(odd, 0));
  });
});

describe('small helpers', () => {
  it('put the viewer in every {player}, taking the name literally', () => {
    expect(cutsceneLineText('{player}! {player}? {name}', '$&Bo')).toBe('$&Bo! $&Bo? {name}');
  });

  it('list every picture', () => {
    expect(cutsceneArts(scene() as unknown as CutsceneDefinition)).toEqual([
      { kind: 'npc', id: 'ada' }, { kind: 'player' }, { kind: 'cutscene', id: 'sky' }, { kind: 'zone', id: 'isle' }, { kind: 'zone', id: 'isle' },
    ]);
  });

  it('describe every step kind used here', () => {
    expect(Object.keys(CUTSCENE_STEP_INFO).sort()).toEqual([...new Set(STEPS.map(step => step.kind))].sort());
  });
});
