import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cutsceneProblems } from '@idle-party-rpg/shared';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { CutscenesTab } from '../src/admin/tabs/CutscenesTab';
import type { ContentData } from '../src/admin/types';
import { SCENE, stubAnimations } from './cutsceneFixture';

const HARBOR: CutsceneDefinition = {
  ...SCENE, triggers: [{ kind: 'enter_zone', zoneId: 'docks' }, { kind: 'dungeon_floor', dungeonId: 'cave', floor: 1 }], repeat: { everyMinutes: 60 },
};

const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const field = (path: string) => q<HTMLInputElement>(`[data-path="${path}"]`);
const act = (name: string, index?: number) => q(`[data-act="${name}"]${index === undefined ? '' : `[data-index="${index}"]`}`).click();
const problem = (key: string) => (q(`[data-problems="${key}"]`).hidden ? '' : q(`[data-problems="${key}"]`).textContent);
const line = () => (q('.cutscene-panel').hidden ? null : q('.cutscene-text').textContent);

function type(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function context(scenes: CutsceneDefinition[], readOnly = false) {
  const content = {
    cutscenes: Object.fromEntries(scenes.map(scene => [scene.id, scene])),
    zones: { docks: { id: 'docks', displayName: 'The Docks' } },
    npcs: { aldwin: { id: 'aldwin', name: 'Aldwin', artworkUrl: '/own/aldwin.png' } },
    monsters: {}, henchmen: {}, quests: {}, items: {},
    dungeons: { cave: { id: 'cave', name: 'Sea Cave', floors: [{}, {}] } },
    world: { maps: [{ id: 'm1', name: 'Coast' }], tiles: [{ id: 'r1', mapId: 'm1', name: 'Pier', col: 1, row: 2, zone: 'docks' }] },
  } as unknown as ContentData;
  const ctx = {
    getDisplayContent: () => content, isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1',
    patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  };
  return ctx as typeof ctx & AdminContext;
}

describe('CutscenesTab', () => {
  const tab = new CutscenesTab();
  const sent: { url: string; scene: CutsceneDefinition }[] = [];
  let reply: () => Response;

  beforeEach(() => {
    vi.useFakeTimers();
    stubAnimations();
    // Stands in for the font link, which happy-dom refuses to load.
    document.head.innerHTML = '<meta id="cutscene-fonts">';
    sent.length = 0;
    reply = () => new Response(JSON.stringify({ cutscenes: { saved: {} } }));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') sent.push({ url, scene: JSON.parse(String(init.body)) });
      return reply();
    }));
    vi.stubGlobal('confirm', vi.fn(() => false));
  });
  afterEach(() => {
    vi.mocked(confirm).mockReturnValue(true);
    tab.cleanup();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const save = async () => {
    q('#cs-save').click();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    return sent[0];
  };

  it('lists scenes with their moments in words and their problems', () => {
    const broken: CutsceneDefinition = { ...HARBOR, id: 'b', name: 'A <b>broken</b> one', triggers: [{ kind: 'npc_talk', npcId: 'gone' }], repeat: undefined };
    const page = document.createElement('div');
    tab.render(page, context([HARBOR, broken]));
    const [first, second] = [...page.querySelectorAll('tbody tr')].map(row => row.textContent!.replace(/\s+/g, ' ').trim());
    expect(first).toBe('A <b>broken</b> one Talks to an NPC: missing 11 1 Edit Del');
    expect(second).toBe('The Quiet Harbor Enters a zone: The DocksReaches a dungeon floor: Sea Cave, floor 1Can play again 11 None Edit Del');
    tab.render(page, context([HARBOR], true));
    expect([...page.querySelectorAll('button')].map(b => b.textContent)).toEqual(['View']);
  });

  it('saves an untouched scene exactly as it was', async () => {
    tab.openEntry('quiet', context([HARBOR]));
    for (let i = 0; i < HARBOR.steps.length; i++) act('select-step', i);
    const { url, scene } = await save();
    expect(url).toBe('/api/admin/cutscenes/quiet?versionId=v1');
    expect(scene).toEqual(HARBOR);
  });

  it('builds a scene from nothing that passes every check', async () => {
    const ctx = context([]);
    tab.render(document.body.appendChild(document.createElement('div')), ctx);
    q('#cs-add').click();
    type(field('name'), 'Landfall');
    act('add-trigger');
    type(field('triggers.0.zoneId'), 'docks');
    act('add-actor');
    type(field('cast.0.name'), 'Aldwin');
    type(field('cast.0.portrait.id'), 'aldwin');

    const add = (kind: string) => {
      q<HTMLSelectElement>('.cs-new-kind').value = kind;
      act('add-step');
    };
    add('backdrop');
    type(field('steps.0.layers.0.art.id'), 'landfall-sky');
    type(field('steps.0.seconds'), '0');
    act('add-layer');
    type(q<HTMLInputElement>('[data-art-kind="steps.0.layers.1.art"]'), 'zone');
    type(field('steps.0.layers.1.art.id'), 'docks');
    type(field('steps.0.layers.1.depth'), '0.5');
    add('enter');
    add('say');
    type(field('steps.2.actorId'), 'a1');
    type(field('steps.2.text'), 'Land, {player}!');
    expect(line()).toBe('Land, Player!');
    add('leave');

    const { scene } = await save();
    expect(cutsceneProblems(scene)).toEqual([]);
    expect(scene).toEqual({
      id: expect.any(String), name: 'Landfall', triggers: [{ kind: 'enter_zone', zoneId: 'docks' }],
      cast: [{ id: 'a1', name: 'Aldwin', portrait: { kind: 'npc', id: 'aldwin' } }],
      steps: [
        { id: 's1', kind: 'backdrop', seconds: 0, layers: [{ art: { kind: 'cutscene', id: 'landfall-sky' } }, { art: { kind: 'zone', id: 'docks' }, depth: 0.5 }] },
        { id: 's2', kind: 'enter', actorId: 'a1', at: 'left' },
        { id: 's3', kind: 'say', actorId: 'a1', text: 'Land, {player}!' },
        { id: 's4', kind: 'leave', actorId: 'a1' },
      ],
    });
    await vi.waitFor(() => expect(ctx.patchVersionContent).toHaveBeenCalledWith({ cutscenes: { saved: {} } }));
    expect(q('.cs-modal')).toBeNull();
  });

  it('shows each problem beside its part, and saves nothing until they are gone', async () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 4);
    type(field('steps.4.text'), ' ');
    type(field('triggers.0.zoneId'), '');
    type(field('triggers.1.floor'), '3');
    act('remove-actor', 0);
    expect(problem('step.4')).toBe('Text must be 1 to 300 characters.');
    expect(problem('trigger.0')).toBe('Choose one.');
    expect(problem('trigger.1')).toBe("The dungeon's last floor is 2.");
    expect(problem('step.5')).toBe('ActorId names nobody in the cast.');
    expect(all('.cs-step.has-problem')).toHaveLength(4);
    q('#cs-save').click();
    expect(q('#cs-status').textContent).toBe('Not saved: fix the 5 problems marked above.');
    expect(sent).toHaveLength(0);
  });

  it('keeps the window and the work when the server refuses', async () => {
    reply = () => new Response(JSON.stringify({ error: 'Version not found' }), { status: 404 });
    tab.openEntry('quiet', context([HARBOR]));
    await save();
    await vi.waitFor(() => expect(q('#cs-status').textContent).toBe('Not saved: Version not found'));
    expect(q<HTMLButtonElement>('#cs-save').disabled).toBe(false);
  });

  it('adds after the selected step, duplicates, moves and deletes', async () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 4);
    act('copy-step', 4);
    act('step-up', 5);
    act('step-up', 4);
    act('select-step', 0);
    act('remove-step', 0);
    expect(document.activeElement?.closest('.cs-step')).toBe(q('.cs-step'));
    const { scene } = await save();
    expect(scene.steps.map(step => step.id)).toEqual(['s1', 's2', 's11', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
    expect(scene.steps[2]).toEqual({ ...HARBOR.steps[4], id: 's11' });
  });

  it('previews the selected step, unsaved words included, and plays from it', () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 7);
    expect(line()).toBe('You came, Player. <b>Good</b>.');
    expect(q('.cutscene-actor img').getAttribute('src')).toMatch(/^\/own\/aldwin\.png\?t=\d+$/);
    type(field('steps.7.text'), 'Hm.');
    expect(line()).toBe('Hm.');

    q('.cs-play-here').click();
    expect(all('.cs-step').findIndex(el => el.classList.contains('is-playing'))).toBe(7);
    q('.cutscene-next').click();
    vi.advanceTimersByTime(600);
    expect(all('.cs-step').findIndex(el => el.classList.contains('is-playing'))).toBe(9);
    q('.cs-stop').click();
    expect(line()).toBe('Hm.');
    expect(q('.is-playing')).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(line()).toBe('Hm.');
    expect(sent).toHaveLength(0);
  });

  it('comes back to the selected step at the end, and can drop the movement', () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 10);
    q<HTMLInputElement>('.cs-still').checked = true;
    q('.cs-play-all').click();
    vi.advanceTimersByTime(1500);
    expect(line()).toBe('No bells.');
    q('.cs-frame').click();
    expect(line()).toContain('You came');
    q('.cs-frame').click();
    vi.advanceTimersByTime(2000);
    expect(line()).toBe('The end.');
    q('.cs-frame').click();
    expect(q('.is-playing')).toBeNull();
    expect(line()).toBe('The end.');
  });

  it('loads pictures anew after an upload', async () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 1);
    const src = () => q('.cutscene-layer').getAttribute('src');
    const before = src();
    reply = () => new Response(JSON.stringify({ asset: { url: '/x.png' } }));
    vi.stubGlobal('alert', vi.fn());
    const input = q<HTMLInputElement>('.cs-upload input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'sky.png', { type: 'image/png' })] });
    vi.advanceTimersByTime(5);
    q('.cs-upload [id$="-upload"]').click();
    await vi.waitFor(() => expect(src()).not.toBe(before));
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/admin/assets/cutscene/sky');
  });

  it('looks a picture up once its id is typed, without touching the buttons', () => {
    tab.openEntry('quiet', context([HARBOR]));
    act('select-step', 1);
    const button = q('[data-act="add-step"]');
    const src = () => q('.cutscene-layer').getAttribute('src');
    type(field('steps.1.layers.0.art.id'), 'du');
    type(field('steps.1.layers.0.art.id'), 'dusk');
    expect(src()).toContain('/sky.png');
    vi.advanceTimersByTime(400);
    expect(src()).toContain('/dusk.png');
    expect(q('.cs-upload').dataset.upload).toBe('dusk');
    type(field('steps.1.layers.0.art.id'), '');
    expect(problem('step.1')).toContain('Layer 1 art needs an artwork id');
    vi.advanceTimersByTime(400);
    expect(all('.cs-upload')).toHaveLength(2);
    expect(button.isConnected).toBe(true);
  });

  it('asks before unsaved work is closed, and only then', () => {
    const ctx = context([HARBOR]);
    const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    tab.openEntry('quiet', ctx);
    escape();
    expect(q('.cs-modal')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();

    tab.openEntry('quiet', ctx);
    type(field('name'), 'Other');
    escape();
    q('.cs-modal').click();
    q('#cs-cancel').click();
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(q('.cs-modal')).not.toBeNull();
    vi.mocked(confirm).mockReturnValue(true);
    q('.admin-modal-close').click();
    expect(q('.cs-modal')).toBeNull();
  });

  it('opens a published version to look and play only', () => {
    tab.openEntry('quiet', context([HARBOR], true));
    act('select-step', 7);
    expect(line()).toContain('You came');
    expect(all('[data-section] :is(input, select, textarea)').every(el => el.hasAttribute('disabled'))).toBe(true);
    expect(all('[data-act]:not([data-act="select-step"])')).toEqual([]);
    expect(q('#cs-save')).toBeNull();
    q('.cs-play-all').click();
    expect(q('.is-playing')).not.toBeNull();
  });
});
