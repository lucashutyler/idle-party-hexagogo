import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CosmeticDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { CosmeticsTab } from '../src/admin/tabs/CosmeticsTab';

const MOSS: CosmeticDefinition = { id: 'moss', kind: 'dye', name: 'Moss', description: 'Damp.', colors: ['#446633', '#aabbcc'] };
const FOX: CosmeticDefinition = { id: 'fox', kind: 'companion', name: 'Fox & Co', emoji: '🦊' };
const EARLY: CosmeticDefinition = { id: 'early', kind: 'title', name: 'the Early' };

describe('CosmeticsTab', () => {
  const sent = vi.fn();
  const field = <T extends HTMLElement = HTMLInputElement>(selector: string): T => document.querySelector<T>(selector)!;
  const shown = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-for="${name}"]`)].every(el => el.style.display !== 'none');
  const show = (readOnly = false): HTMLElement => {
    const page = document.body.appendChild(document.createElement('div'));
    new CosmeticsTab().render(page, {
      getDisplayContent: () => ({ cosmetics: { early: EARLY, fox: FOX, moss: MOSS }, shops: { s: { name: 'Stall', cosmetics: [{ cosmeticId: 'moss', price: 5 }] } } }),
      isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext);
    return page;
  };
  const edit = (id: string) => field(`.cosmetic-open[data-id="${id}"]`).click();
  const pickKind = (kind: string) => {
    field<HTMLSelectElement>('#cof-kind').value = kind;
    field('#cof-kind').dispatchEvent(new Event('change', { bubbles: true }));
  };

  beforeEach(() => {
    sent.mockClear();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      sent(init.method, url, init.body ? JSON.parse(String(init.body)) : undefined);
      return { ok: true, status: 200, json: async () => ({ cosmetics: {} }) };
    }));
  });
  afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

  it('lists them by kind with the shops that sell them, read-only on a published version', () => {
    const page = show(true);
    expect([...page.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].slice(1, 4).map(td => td.textContent))).toEqual([
      ['Moss', 'Dye', 'Stall'], ['Fox & Co', 'Companion', ''], ['the Early', 'Title', ''],
    ]);
    expect(page.querySelectorAll('#cosmetic-add, .cosmetic-delete')).toHaveLength(0);
    edit('moss');
    expect(field('#cof-save')).toBeNull();
  });

  it.each([MOSS, FOX, EARLY])('saves $id back exactly as it opened', async (cosmetic) => {
    show();
    edit(cosmetic.id);
    field('#cof-save').click();
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('PUT', `/api/admin/cosmetics/${cosmetic.id}?versionId=v1`, cosmetic));
  });

  it('asks only for what the kind uses, and drops the rest', async () => {
    show();
    edit('fox');
    expect([shown('emoji'), shown('colors')]).toEqual([true, false]);
    pickKind('title');
    expect([shown('emoji'), shown('colors')]).toEqual([false, false]);
    field('#cof-save').click();
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('PUT', expect.any(String), { id: 'fox', kind: 'title', name: 'Fox & Co' }));
  });

  it('offers a second colour only once the dye fades, and shows the look as it is chosen', () => {
    show();
    field('#cosmetic-add').click();
    const preview = () => field('#cof-preview');
    const colors = () => ['--dye-a', '--dye-b'].map(name => preview().querySelector<HTMLElement>('.cosmetic-swatch')?.style.getPropertyValue(name));
    const isSecondShown = () => field('#cof-color-b').closest('label')!.style.display !== 'none';
    const pick = (selector: string, value: string) => {
      field(selector).value = value;
      field(selector).dispatchEvent(new Event('input', { bubbles: true }));
    };
    pick('#cof-color-a', '#112233');
    expect([isSecondShown(), colors()]).toEqual([false, ['#112233', '#112233']]);
    field('#cof-two').click();
    pick('#cof-color-b', '#ddeeff');
    expect([isSecondShown(), colors()]).toEqual([true, ['#112233', '#ddeeff']]);
    pickKind('companion');
    expect(isSecondShown()).toBe(false);
    pick('#cof-emoji', '🦊');
    expect(preview().textContent).toContain('🦊');
    pickKind('title');
    pick('#cof-name', 'the <b>Early');
    expect(preview().textContent).toContain('the <b>Early');
    pickKind('dye');
    expect(isSecondShown()).toBe(true);
    field('#cof-two').click();
    expect([isSecondShown(), colors()]).toEqual([false, ['#112233', '#112233']]);
  });

  it('says what is missing instead of sending it', () => {
    show();
    field('#cosmetic-add').click();
    pickKind('badge');
    field('#cof-save').click();
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(/name.*\n.*emoji/));
    expect(sent).not.toHaveBeenCalled();
  });

  it('deletes after asking', async () => {
    show();
    field('.cosmetic-delete[data-id="moss"]').click();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('keep it'));
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('DELETE', '/api/admin/cosmetics/moss?versionId=v1', undefined));
  });
});
