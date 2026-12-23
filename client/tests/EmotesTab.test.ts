import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmoteDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { EmotesTab } from '../src/admin/tabs/EmotesTab';
import { setReducedMotionOverride } from '../src/ui/motion';

const WAVE: EmoteDefinition = { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves & smiles.', order: 2 };
const FLEX: EmoteDefinition = { id: 'flex', name: 'Flex & Co', icon: '💪', motion: 'flex', uses: ['victory'], order: 1, defaultFor: ['Knight'], classArt: ['Knight', 'Mage'] };
const BOW: EmoteDefinition = { id: 'bow', name: 'Bow', icon: '🙇', motion: 'bow', uses: ['emote', 'victory'], line: 'bows.' };

describe('EmotesTab', () => {
  const sent = vi.fn();
  let artOnServer: { id: string }[] | null;
  const field = <T extends HTMLElement = HTMLInputElement>(selector: string): T => document.querySelector<T>(selector)!;
  const shown = (use: string) => [...document.querySelectorAll<HTMLElement>(`[data-for="${use}"]`)].every(el => el.style.display !== 'none');
  const box = (name: string, className: string) => field(`[data-class-field="${name}"][value="${className}"]`);
  const show = (readOnly = false, list: EmoteDefinition[] = [WAVE, FLEX, BOW]): HTMLElement => {
    const page = document.body.appendChild(document.createElement('div'));
    const emotes = Object.fromEntries(list.map(emote => [emote.id, emote]));
    new EmotesTab().render(page, {
      getDisplayContent: () => ({ emotes }), isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext);
    return page;
  };
  const edit = (id: string) => field(`.emote-open[data-id="${id}"]`).click();
  const column = (page: HTMLElement, at: number) => [...page.querySelectorAll('tbody tr')].map(row => row.querySelectorAll('td')[at].textContent);

  beforeEach(() => {
    sent.mockClear();
    artOnServer = [{ id: 'knight-flex' }];
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/admin/assets/class-pose') return { ok: artOnServer !== null, status: artOnServer ? 200 : 500, json: async () => ({ assets: artOnServer }) };
      sent(init.method, url, init.body ? JSON.parse(String(init.body)) : undefined);
      return { ok: true, status: 200, json: async () => ({ emotes: {} }) };
    }));
  });
  afterEach(() => { document.body.innerHTML = ''; setReducedMotionOverride(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('lists them in the players\' order with the pictures still missing, read-only on a published version', async () => {
    const page = show(true);
    expect(column(page, 1)).toEqual(['Flex & Co', 'Wave', 'Bow']);
    expect(column(page, 2)).toEqual(['Victory pose', 'In a room', 'In a room, Victory pose']);
    expect(column(page, 4)).toEqual(['', 'waves & smiles.', 'bows.']);
    expect(column(page, 5)).toEqual(['Knight', '', '']);
    await vi.waitFor(() => expect(column(page, 6)).toEqual(['Mage', '', '']));
    expect(page.querySelectorAll('#emote-add, .emote-delete')).toHaveLength(0);
    edit('flex');
    expect(field('#emf-save')).toBeNull();
    expect(field('#emf-play').matches(':disabled, fieldset[disabled] *'), 'it can still be played').toBe(false);
  });

  it('says so when the pictures can\'t be checked', async () => {
    artOnServer = null;
    const page = show();
    await vi.waitFor(() => expect(column(page, 6)).toEqual(['Could not check', '', '']));
  });

  it.each([WAVE, FLEX, BOW])('saves $id back exactly as it opened', async (emote) => {
    show();
    edit(emote.id);
    field('#emf-save').click();
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('PUT', `/api/admin/emotes/${emote.id}?versionId=v1`, emote));
  });

  it('asks only for what its uses need, and drops the rest', async () => {
    show();
    edit('bow');
    expect([shown('emote'), shown('victory')]).toEqual([true, true]);
    box('defaultFor', 'Mage').click();
    field('#emf-emote').click();
    expect([shown('emote'), shown('victory')]).toEqual([false, true]);
    field('#emf-save').click();
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('PUT', expect.any(String), { id: 'bow', name: 'Bow', icon: '🙇', motion: 'bow', uses: ['victory'], defaultFor: ['Mage'] }));
    field('#emf-emote').click();
    field('#emf-victory').click();
    field('#emf-save').click();
    await vi.waitFor(() => expect(sent).toHaveBeenLastCalledWith('PUT', expect.any(String), { id: 'bow', name: 'Bow', icon: '🙇', motion: 'bow', uses: ['emote'], line: 'bows.' }));
  });

  it('has an upload for each class with a picture, once the emote is saved', () => {
    show();
    edit('flex');
    const sections = () => [...document.querySelectorAll<HTMLElement>('[data-art-class]')].filter(el => el.style.display !== 'none')
      .map(el => [el.dataset.artClass, el.querySelector<HTMLInputElement>('[data-artwork-id]')!.value]);
    expect(sections()).toEqual([['Knight', 'knight-flex'], ['Mage', 'mage-flex']]);
    box('classArt', 'Bard').click();
    box('classArt', 'Knight').click();
    expect(sections()).toEqual([['Mage', 'mage-flex'], ['Bard', 'bard-flex']]);
    document.body.innerHTML = '';
    show();
    field('#emote-add').click();
    field('#emf-victory').click();
    box('classArt', 'Bard').click();
    expect(sections()).toEqual([]);
  });

  it('plays the motion when it is picked, and says why it can\'t', () => {
    const animate = vi.spyOn(Element.prototype, 'animate').mockReturnValue({ finished: Promise.resolve(), cancel: vi.fn() } as unknown as Animation);
    setReducedMotionOverride(false);
    show();
    edit('wave');
    field<HTMLSelectElement>('#emf-motion').value = 'spin';
    field('#emf-motion').dispatchEvent(new Event('change', { bubbles: true }));
    expect(animate.mock.contexts).toEqual([field('#emf-preview')]);
    field('#emf-play').click();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(field('#emf-about').textContent).toBe('Turns around once.');
    document.body.innerHTML = '';
    setReducedMotionOverride(true);
    show();
    edit('wave');
    expect(field('#emf-play').style.display).toBe('none');
    expect(field('#emf-about').textContent).toContain('less motion');
  });

  it('says what is wrong instead of sending it, other emotes included', () => {
    show();
    field('#emote-add').click();
    field('#emf-save').click();
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(/name.*\n.*icon.*\n.*line/));
    document.body.innerHTML = '';
    show();
    edit('bow');
    box('defaultFor', 'Knight').click();
    field('#emf-save').click();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('Knight already has \'Flex & Co\' (flex)'));
    expect(sent).not.toHaveBeenCalled();
  });

  it('shows damaged ones with their problems', () => {
    const page = show(false, [{ id: 'odd', name: 5, uses: 'emote', motion: 'constructor', defaultFor: {} } as unknown as EmoteDefinition, WAVE]);
    expect(page.querySelectorAll('.admin-error')).toHaveLength(1);
    edit('odd');
    expect(field('#emf-name').value).toBe('5');
  });

  it('deletes after asking', async () => {
    show();
    field('.emote-delete[data-id="flex"]').click();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('go back to their class'));
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('DELETE', '/api/admin/emotes/flex?versionId=v1', undefined));
  });
});
