import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ThemeDefinition, ThemeSubmission } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { AccountsTab } from '../src/admin/tabs/AccountsTab';
import { ThemesTab } from '../src/admin/tabs/ThemesTab';

const MOSS: ThemeDefinition = {
  id: 'moss', name: 'Moss <3 &', description: 'Green.', credit: 'friend', corners: 'soft', buttons: 'flat', chatSide: 'left',
  colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent: '#e8c65a', action: '#3fae6a' },
};
const { id: _id, credit: _credit, ...DESIGN } = MOSS;
const WAITING: ThemeSubmission = { id: 's1', author: 'ann<i>', theme: DESIGN, showName: true, status: 'waiting', createdAt: 1 };
const DECLINED: ThemeSubmission = { ...WAITING, id: 's2', status: 'declined', decision: { at: 2, by: 'staff', reason: 'Too <dark>' } };

const sent: { url: string; method: string; body: unknown }[] = [];
function serve(submissions: ThemeSubmission[], refusal?: string): void {
  sent.length = 0;
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = method === 'GET' || !refusal;
    return { ok, status: ok ? 200 : 400, json: async () => (ok ? { submissions, themes: {}, groups: [], duplicates: {} } : { error: refusal }) };
  }));
}

function context(changes: Partial<AdminContext> = {}, readOnly = false): AdminContext {
  return {
    getDisplayContent: () => ({ themes: { moss: MOSS } }), isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1',
    versions: [{ id: 'v0', name: 'Old', status: 'published' }, { id: 'v1', name: 'Next', status: 'draft' }], selectedVersionId: 'v1',
    patchVersionContent: vi.fn(), rerenderTab: vi.fn(), selectVersion: vi.fn(async () => {}), refresh: vi.fn(async () => {}),
    ...changes,
  } as unknown as AdminContext;
}

async function show(ctx: AdminContext): Promise<HTMLElement> {
  const page = document.body.appendChild(document.createElement('div'));
  new ThemesTab().render(page, ctx);
  await vi.waitFor(() => expect(page.textContent).not.toContain('Loading...'));
  return page;
}

const press = (root: ParentNode, selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('ThemesTab', () => {
  it('lists themes and submissions, escaped, without edit buttons on a published version', async () => {
    serve([WAITING, DECLINED]);
    const page = await show(context({}, true));
    expect(page.textContent).toContain('Moss <3 &');
    expect(page.textContent).toContain('From ann<i>, who wants to be named');
    expect(page.textContent).toContain('Too <dark>');
    expect(page.querySelectorAll('[data-act="edit"], #theme-add')).toHaveLength(0);
    expect(page.querySelectorAll('[data-act="accept"]')).toHaveLength(1);
  });

  it('saves back exactly what the form opened with', async () => {
    serve([]);
    const page = await show(context());
    press(page, '[data-act="edit"]');
    press(document, '#tf-save');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/admin/themes/moss?versionId=v1', method: 'PUT', body: MOSS });
  });

  it('a new theme needs a name and readable colours', async () => {
    serve([]);
    const page = await show(context());
    press(page, '#theme-add');
    const save = document.querySelector<HTMLButtonElement>('#tf-save')!;
    expect(save.disabled).toBe(true);
    const name = document.querySelector<HTMLInputElement>('.theme-name')!;
    name.value = 'Dusk';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(save.disabled).toBe(false);
    save.click();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ name: 'Dusk' });
    expect(sent[0].body).not.toHaveProperty('credit');
  });

  it('accepts into the chosen draft and loads it again', async () => {
    serve([WAITING]);
    const ctx = context();
    const page = await show(ctx);
    press(page, '[data-act="accept"]');
    expect([...document.querySelectorAll('#ta-draft option')].map(o => o.textContent)).toEqual(['Next']);
    press(document, '#ta-ok');
    await vi.waitFor(() => expect(ctx.selectVersion).toHaveBeenCalledWith('v1'));
    expect(sent).toEqual([{ url: '/api/admin/theme-submissions/s1/accept', method: 'POST', body: { versionId: 'v1' } }]);
  });

  it('asks for a draft first', async () => {
    serve([WAITING]);
    const page = await show(context({ versions: [] }));
    press(page, '[data-act="accept"]');
    expect(alert).toHaveBeenCalled();
    expect(document.querySelector('#ta-ok')).toBeNull();
  });

  it('adds an accepted theme to another draft, showing what it looks like', async () => {
    serve([{ ...WAITING, status: 'accepted', decision: { at: 2, by: 'staff', themeId: 'player-1' } }, DECLINED]);
    const ctx = context();
    const page = await show(ctx);
    expect(page.querySelectorAll('[data-act="accept"]')).toHaveLength(1);
    press(page, '[data-act="accept"]');
    expect(document.querySelector('.admin-modal-overlay .theme-preview')).not.toBeNull();
    expect(document.querySelector('.admin-modal-overlay')!.textContent).toContain('isn\'t told again');
    press(document, '#ta-ok');
    await vi.waitFor(() => expect(ctx.selectVersion).toHaveBeenCalledWith('v1'));
    expect(sent).toEqual([{ url: '/api/admin/theme-submissions/s1/accept', method: 'POST', body: { versionId: 'v1' } }]);
  });

  it('asks once when a reply takes long, and shows the newest reply', async () => {
    vi.useFakeTimers();
    try {
      serve([WAITING]);
      const reply = fetch;
      const slow = vi.fn(async (...args: Parameters<typeof fetch>) => {
        await new Promise(resolve => setTimeout(resolve, 6_000));
        return reply(...args);
      });
      vi.stubGlobal('fetch', slow);
      const page = document.body.appendChild(document.createElement('div'));
      const tab = new ThemesTab();
      tab.render(page, context());
      await vi.advanceTimersByTimeAsync(5_500);
      tab.render(page, context());
      expect(slow).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(slow).toHaveBeenCalledTimes(1);
      expect(page.textContent).toContain('From ann<i>');
      tab.render(page, context());
      expect(slow).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('declines only with a reason, and shows a refusal without closing', async () => {
    serve([WAITING], 'No longer waiting');
    const page = await show(context());
    press(page, '[data-act="decline"]');
    press(document, '#td-ok');
    expect(sent).toHaveLength(0);
    document.querySelector<HTMLTextAreaElement>('#td-reason')!.value = ' Too dark ';
    press(document, '#td-ok');
    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('No longer waiting'));
    expect(sent[0].body).toEqual({ reason: 'Too dark' });
    expect(document.querySelector('#td-ok')).not.toBeNull();
  });

  it('deletes a submission', async () => {
    serve([WAITING]);
    const page = await show(context());
    press(page, '[data-act="remove"]');
    await vi.waitFor(() => expect(sent).toEqual([{ url: '/api/admin/theme-submissions/s1', method: 'DELETE', body: undefined }]));
  });
});

it('an account can be let send themes in, and a refusal puts the tick back', async () => {
  const account = { email: 'ann@example.test', username: 'ann', className: 'Knight', createdAt: '2026-01-01', themeAuthor: false, chatRefusals: null, sessionHistory: [] };
  const page = document.body.appendChild(document.createElement('div'));
  const openBox = () => {
    document.querySelector('.admin-modal-overlay')?.remove();
    press(page, '.account-detail-link');
    return document.querySelector<HTMLInputElement>('#account-theme-author')!;
  };
  serve([]);
  new AccountsTab().render(page, context({ accounts: [account] as never, me: null }));
  openBox().click();
  await vi.waitFor(() => expect(account.themeAuthor).toBe(true));
  expect(sent[0]).toEqual({ url: '/api/admin/accounts/ann%40example.test/theme-author', method: 'PUT', body: { allowed: true } });
  serve([], 'No');
  const box = openBox();
  box.click();
  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('No'));
  expect(box.checked).toBe(true);
});
