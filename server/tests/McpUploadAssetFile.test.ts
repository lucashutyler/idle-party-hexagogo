import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadAssetFile } from '../src/mcp/tools/assetTools.js';
import { fetchRemoteImage } from '../src/mcp/tools/fetchImage.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

const PUBLIC_URL = 'https://93.184.216.34/art.png';

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const res of responses) fetchMock.mockResolvedValueOnce(res);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchRemoteImage', () => {
  it.each([
    ['http://93.184.216.34/a.png', 'https'],
    ['not a url', 'valid URL'],
    ['https://127.0.0.1/a.png', 'public host'],
    ['https://10.1.2.3/a.png', 'public host'],
    ['https://169.254.169.254/latest/meta-data', 'public host'],
    ['https://[::1]/a.png', 'public host'],
    ['https://[::ffff:192.168.0.1]/a.png', 'public host'],
  ])('refuses %s without fetching it', async (url, message) => {
    const fetchMock = stubFetch();
    await expect(fetchRemoteImage(url)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a redirect into a private host', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/a.png' } }));
    await expect(fetchRemoteImage(PUBLIC_URL)).rejects.toThrow('public host');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a body over the size limit with advice to downscale', async () => {
    stubFetch(new Response(new Uint8Array(600 * 1024)));
    await expect(fetchRemoteImage(PUBLIC_URL)).rejects.toThrow('Downscale');
  });

  it('reports an expired link', async () => {
    stubFetch(new Response('gone', { status: 403 }));
    await expect(fetchRemoteImage(PUBLIC_URL)).rejects.toThrow('HTTP 403');
  });

  it('follows a public redirect and returns the bytes', async () => {
    stubFetch(
      new Response(null, { status: 302, headers: { location: 'https://93.184.216.35/real.png' } }),
      new Response(new Uint8Array([1, 2, 3])),
    );
    expect([...await fetchRemoteImage(PUBLIC_URL)]).toEqual([1, 2, 3]);
  });
});

describe('uploadAssetFile', () => {
  it('stores the downloaded bytes and credits the caller', async () => {
    stubFetch(new Response(new Uint8Array([9, 9])));
    const write = vi.fn().mockResolvedValue({ id: 'goblin' });
    const deps = { assetStore: { write }, callerLabel: 'chatgpt' } as unknown as McpToolDeps;

    const result = await uploadAssetFile(deps, { kind: 'monster', id: 'goblin', file: { download_url: PUBLIC_URL } });

    expect(result).toEqual({ success: true, asset: { id: 'goblin' }, uploadedBy: 'chatgpt' });
    expect(write).toHaveBeenCalledWith('monster', 'goblin', Buffer.from([9, 9]));
  });

  it('returns a download failure as an error field', async () => {
    const deps = { assetStore: { write: vi.fn() } } as unknown as McpToolDeps;
    const result = await uploadAssetFile(deps, { kind: 'monster', id: 'goblin', file: { download_url: 'http://x/a.png' } });
    expect(result).toEqual({ error: 'Image URL must use https.' });
  });
});
