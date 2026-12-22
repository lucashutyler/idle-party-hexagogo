import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileImportResult, ImportedDraft, LinkedImport } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { closeAllModals } from '../src/admin/components/Modal';
import { ApiTokensTab } from '../src/admin/tabs/ApiTokensTab';
import { VersionsTab } from '../src/admin/tabs/VersionsTab';
import { fileResultHtml, linkedImportHtml } from '../src/admin/versions/transfer';

const none = { count: 0, shown: [] };
const draft: ImportedDraft = { id: 'v9', name: 'Winter <b>', problems: 0, warnings: [] };
const job = (extra: Partial<LinkedImport> = {}): LinkedImport => ({
  status: 'done', versionName: 'Winter', by: 'Ann', startedAt: '', draft, artwork: { total: 0, copied: 0, failed: none, held: none }, ...extra,
});

let replies: Record<string, { status?: number; body: unknown }>;
let calls: { call: string; body?: unknown }[];
let ctx: AdminContext;
let container: HTMLElement;
let tab: VersionsTab;

const settle = () => vi.advanceTimersByTimeAsync(0);
const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  replies = {
    'GET /linked-server': { body: { configured: true, name: 'Staging <i>', reachable: true } },
    'GET /linked-server/import': { body: { import: null } },
    'GET /deploy-schedule': { body: { deploys: [] } },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${url.replace('/api/admin', '')}`;
    calls.push({ call, body: init?.body });
    const { status = 200, body } = replies[call] ?? { body: {} };
    return { ok: status < 400, status, json: async () => body, headers: new Headers() };
  }));
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('alert', vi.fn());
  container = document.body.appendChild(document.createElement('div'));
  tab = new VersionsTab();
  ctx = {
    versions: [{ id: 'v1', name: 'Autumn', status: 'published', isActive: true, createdAt: new Date().toISOString(), importedFrom: 'Test <u>', needs: { gameVersion: '1.2', schemaVersion: '1' } }],
    activeVersionId: 'v1', selectedVersionId: null, versionContent: null,
    refreshVersions: vi.fn(async () => {}), refreshStatusBar: vi.fn(), rerenderTab: vi.fn(() => tab.render(container, ctx)),
  } as unknown as AdminContext;
});

afterEach(() => {
  tab.cleanup();
  closeAllModals();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('what an import shows', () => {
  it('escapes everything the other server named', () => {
    const list = { count: 101, shown: [{ kind: 'item', id: '<img>' }] };
    const html = fileResultHtml({ draft: { ...draft, blocked: 'Update <x>', warnings: ['<y>'], problems: 1 }, missing: list, different: none } as FileImportResult)
      + linkedImportHtml(job({ error: '<z>', artwork: { total: 2, copied: 1, failed: list, held: list } }), '<s>');
    expect(html).not.toMatch(/<(img|x|y|z|s|b)>/);
    expect(html).toContain('And 100 more.');
    expect(html).toContain('1 thing needs fixing');
  });

  it('says held pictures show at once', () => {
    expect(linkedImportHtml(job(), 'S')).not.toContain('data-artwork');
    expect(linkedImportHtml(job({ artwork: { total: 0, copied: 0, failed: none, held: { count: 2, shown: [] } } }), 'S')).toContain('straight away');
  });
});

describe('the Versions page', () => {
  it('offers the linked server only when there is one', async () => {
    tab.render(container, ctx);
    expect(find('#version-bring').hidden).toBe(true);
    await settle();
    expect(find('#version-bring').hidden).toBe(false);
    expect(find('#version-bring').textContent).toBe('Bring from Staging <i>');
    expect(container.innerHTML).toContain('From Test &lt;u&gt;, made for update 1.2');
    replies['GET /linked-server'] = { body: { configured: false, name: '' } };
    tab.render(container, ctx);
    await settle();
    expect(find('#version-bring').hidden).toBe(true);
  });

  it('brings a version, follows it, and shows the new draft', async () => {
    replies['GET /linked-server/versions'] = { body: { versions: [{ id: 'far', name: 'Winter <b>', isActive: true, publishedAt: null }] } };
    replies['POST /linked-server/import'] = { status: 202, body: { import: job({ status: 'running', draft: undefined }) } };
    replies['GET /linked-server/import'] = { body: { import: null } };
    tab.render(container, ctx);
    await settle();
    find('#version-bring').click();
    await settle();
    expect(find('#version-bring-select').innerHTML).toContain('Winter &lt;b&gt; (live there)');
    replies['GET /linked-server/import'] = { body: { import: job({ status: 'running', draft: undefined }) } };
    find('#version-bring-go').click();
    await settle();
    expect(calls.find(c => c.call === 'POST /linked-server/import')!.body).toBe('{"versionId":"far"}');
    expect(find('#version-transfer').textContent).toContain('Getting the version');
    replies['GET /linked-server/import'] = { body: { import: job({ artwork: { total: 1, copied: 1, failed: none, held: { count: 1, shown: [] } } }) } };
    await vi.advanceTimersByTimeAsync(1500);
    expect(ctx.refreshVersions).toHaveBeenCalledTimes(1);
    expect(find('#version-transfer').textContent).toContain('is here as a draft');

    find('[data-artwork="held"]').click();
    await settle();
    expect(confirm).toHaveBeenCalled();
    expect(calls.find(c => c.call === 'POST /linked-server/artwork')!.body).toBe('{"held":true}');
  });

  it('shows the other server\'s reason when the list can\'t load', async () => {
    replies['GET /linked-server/versions'] = { status: 400, body: { error: 'Staging refused this server\'s token.' } };
    tab.render(container, ctx);
    await settle();
    find('#version-bring').click();
    await settle();
    expect(find('.admin-modal-body').textContent).toContain('refused this server\'s token');
  });

  it('imports a file, and says why one is refused', async () => {
    replies['POST /versions/import'] = { body: { draft, missing: none, different: none } };
    tab.render(container, ctx);
    const choose = async () => {
      const input = find<HTMLInputElement>('#version-import-input');
      Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'a.json.gz')] });
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    await choose();
    expect(find('.admin-modal-body').textContent).toContain('is here as a draft');
    closeAllModals();
    replies['POST /versions/import'] = { status: 400, body: { error: 'Items: not a list.' } };
    await choose();
    expect(find('.admin-modal-body').textContent).toContain('Items: not a list.');
  });
});

it('a read-only token is made as one, and is not offered for MCP', async () => {
  const token = { id: 't', label: 'link', prefix: 'ipr_1', createdAt: new Date().toISOString(), expiresAt: null, lastUsedAt: null, expired: false, scope: 'content-read' };
  replies['GET /api-tokens'] = { body: { tokens: [token] } };
  replies['GET /oauth-grants'] = { body: { grants: [] } };
  replies['POST /api-tokens'] = { body: { token: 'ipr_secret', tokens: [token] } };
  const tokens = new ApiTokensTab();
  ctx.rerenderTab = () => tokens.render(container, ctx);
  tokens.render(container, ctx);
  await settle();
  expect(container.textContent).toContain('Reads published versions');
  find<HTMLInputElement>('#token-label-input').value = 'link';
  find<HTMLSelectElement>('#token-scope-input').value = 'content-read';
  find('#token-generate-btn').click();
  await settle();
  expect(JSON.parse(calls.find(c => c.call === 'POST /api-tokens')!.body as string)).toEqual({ label: 'link', expiresAt: null, scope: 'content-read' });
  expect(document.querySelector('#token-copy-config-btn')).toBeNull();
  expect(find('.admin-modal-body').textContent).toContain('CONTENT_LINK_TOKEN');
});
