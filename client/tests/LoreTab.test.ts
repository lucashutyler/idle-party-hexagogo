import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loreProblems } from '@idle-party-rpg/shared';
import type { LoreDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { LoreTab } from '../src/admin/tabs/LoreTab';
import type { ContentData } from '../src/admin/types';

const BELLS: LoreDefinition = {
  id: 'bells', title: 'The Bells', text: 'One.\n\nTwo & <three>.', series: 'The Quiet Harbor', order: 2, icon: '🔔',
  triggers: [{ kind: 'monster', monsterId: 'eel', kills: 25 }, { kind: 'room', roomId: 'r1' }, { kind: 'quest', questId: 'nets' }],
};

const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const field = (name: string) => q<HTMLInputElement>(`[data-field="${name}"]`);
const problem = (key: string) => (q(`[data-problems="${key}"]`).hidden ? '' : q(`[data-problems="${key}"]`).textContent);

function type(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function context(pages: LoreDefinition[], readOnly = false) {
  const content = {
    lore: Object.fromEntries(pages.map(page => [page.id, page])),
    zones: {}, npcs: {}, dungeons: {}, items: {},
    monsters: { eel: { id: 'eel', name: 'Bell Eel' } }, quests: { nets: { id: 'nets', name: 'Quiet Nets' } },
    world: { maps: [{ id: 'm1', name: 'Coast' }], tiles: [{ id: 'r1', mapId: 'm1', name: 'Pier', col: 1, row: 2, zone: 'docks' }] },
  } as unknown as ContentData;
  const ctx = {
    getDisplayContent: () => content, isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1',
    patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  };
  return ctx as typeof ctx & AdminContext;
}

describe('LoreTab', () => {
  const tab = new LoreTab();
  const sent: { url: string; method: string; page?: LoreDefinition }[] = [];
  let reply: () => Response;

  beforeEach(() => {
    sent.length = 0;
    reply = () => new Response(JSON.stringify({ lore: { saved: {} } }));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, method: String(init.method), page: init.body ? JSON.parse(String(init.body)) : undefined });
      return reply();
    }));
    vi.stubGlobal('confirm', vi.fn(() => false));
    vi.stubGlobal('alert', vi.fn());
  });
  afterEach(() => {
    vi.mocked(confirm).mockReturnValue(true);
    tab.cleanup();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  const show = (ctx: AdminContext) => {
    const page = document.body.appendChild(document.createElement('div'));
    tab.render(page, ctx);
    return page;
  };
  const save = async () => {
    q('#lore-save').click();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    return sent[0];
  };

  it('lists pages by series and order, with how each is found and its problems', () => {
    const alone: LoreDefinition = { id: 'a', title: 'A <b>torn</b> page', text: 'x', triggers: [{ kind: 'item', itemId: 'gone' }] };
    const first: LoreDefinition = { ...BELLS, id: 'first', title: 'Before', order: 1, triggers: [{ kind: 'monster', monsterId: 'eel' }] };
    const rows = [...show(context([alone, BELLS, first])).querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].slice(0, 5).map(td => td.textContent!.trim()));
    expect(rows).toEqual([
      ['Before', 'The Quiet Harbor', '1', 'Meets or defeats a monster: Bell Eel', 'None'],
      ['The Bells', 'The Quiet Harbor', '2', 'Meets or defeats a monster: Bell Eel, 25 defeatedFinds a room: PierTurns in a quest: Quiet Nets', 'None'],
      ['A <b>torn</b> page', 'None', '', 'Gets an item: missing', '1'],
    ]);
    const readOnly = show(context([BELLS], true));
    expect([...readOnly.querySelectorAll('button')].map(b => b.textContent)).toEqual(['View']);
  });

  it('saves an untouched page exactly as it was', async () => {
    tab.openEntry('bells', context([BELLS]));
    expect(await save()).toEqual({ url: '/api/admin/lore/bells?versionId=v1', method: 'PUT', page: BELLS });
  });

  it('writes a page from nothing that passes every check', async () => {
    const ctx = context([]);
    show(ctx);
    q('#lore-add').click();
    expect(q('#if-art-lore-upload')).toBeNull();
    type(field('title'), 'Landfall');
    type(field('text'), 'We came ashore.');
    type(field('series'), ' Voyages ');
    type(field('order'), '3');
    type(q<HTMLInputElement>('[data-trigger-kind="0"]'), 'monster');
    type(q<HTMLInputElement>('[data-target="0"]'), 'eel');
    type(q<HTMLInputElement>('[data-kills="0"]'), '5');
    q('[data-act="add-trigger"]').click();
    type(q<HTMLInputElement>('[data-target="1"]'), 'r1');
    const { page } = await save();
    expect(loreProblems(page)).toEqual([]);
    expect(page).toEqual({
      id: expect.any(String), title: 'Landfall', text: 'We came ashore.', series: 'Voyages', order: 3,
      triggers: [{ kind: 'monster', monsterId: 'eel', kills: 5 }, { kind: 'room', roomId: 'r1' }],
    });
    await vi.waitFor(() => expect(ctx.patchVersionContent).toHaveBeenCalledWith({ lore: { saved: {} } }));
    expect(q('.admin-modal')).toBeNull();
  });

  it('empties an optional field by leaving it out', async () => {
    tab.openEntry('bells', context([BELLS]));
    for (const name of ['series', 'order', 'icon']) type(field(name), '');
    type(q<HTMLInputElement>('[data-kills="0"]'), '');
    q('[data-act="remove-trigger"][data-index="1"]').click();
    const { page } = await save();
    expect(page).toEqual({ id: 'bells', title: BELLS.title, text: BELLS.text, triggers: [{ kind: 'monster', monsterId: 'eel' }, { kind: 'quest', questId: 'nets' }] });
  });

  it('shows each problem beside its part, and saves nothing until they are gone', () => {
    const gone: LoreDefinition = { ...BELLS, triggers: [{ kind: 'room', roomId: '' }, { kind: 'monster', monsterId: 'gone', kills: 0 }] };
    tab.openEntry('bells', context([gone]));
    expect(problem('0')).toBe('Choose one.');
    expect(problem('1')).toBe('Times defeated must be a whole number from 1 to 100000, or left out. This monster is not in this version.');
    type(field('series'), '');
    expect(problem('page')).toBe('A page number needs a series.');
    q('#lore-save').click();
    expect(q('#lore-status').textContent).toBe('Not saved: fix the 3 problems marked above.');
    expect(sent).toEqual([]);
    q('[data-act="remove-trigger"][data-index="1"]').click();
    type(q<HTMLInputElement>('[data-target="0"]'), 'r1');
    q('[data-act="add-trigger"]').click();
    type(q<HTMLInputElement>('[data-target="1"]'), 'r1');
    expect(problem('page')).toContain('The same thing is listed twice');
    for (const _ of [0, 1]) q('[data-act="remove-trigger"][data-index="0"]').click();
    type(field('order'), '1.5');
    expect(problem('page')).toBe('Page number in the series must be a whole number from 1 to 1000, or left out. A page number needs a series. Add at least one way to find it.');
  });

  it('keeps the window and the work when the server refuses, and asks before dropping it', async () => {
    reply = () => new Response(JSON.stringify({ error: 'Version not found' }), { status: 404 });
    tab.openEntry('bells', context([BELLS]));
    type(field('title'), 'New');
    await save();
    await vi.waitFor(() => expect(q('#lore-status').textContent).toBe('Not saved: Version not found'));
    q('#lore-cancel').click();
    expect(confirm).toHaveBeenCalled();
    expect(field('title').value).toBe('New');
  });

  it('opens a published version to look only, and refuses a damaged page', () => {
    tab.openEntry('bells', context([BELLS], true));
    expect([...document.querySelectorAll('.admin-modal-body button')].map(b => b.textContent)).toEqual(['Close']);
    expect([...document.querySelectorAll('.admin-modal-body :is(input, select, textarea):not([disabled])')]).toEqual([]);
    tab.cleanup();
    tab.openEntry('bells', context([{ ...BELLS, triggers: [null] as unknown as LoreDefinition['triggers'] }]));
    expect(alert).toHaveBeenCalled();
    expect(q('.admin-modal')).toBeNull();
  });

  it('deletes only after a yes', async () => {
    const ctx = context([BELLS]);
    show(ctx);
    q('.lore-delete').click();
    expect(sent).toEqual([]);
    vi.mocked(confirm).mockReturnValue(true);
    q('.lore-delete').click();
    await vi.waitFor(() => expect(ctx.rerenderTab).toHaveBeenCalled());
    expect(sent).toEqual([{ url: '/api/admin/lore/bells?versionId=v1', method: 'DELETE', page: undefined }]);
  });
});
