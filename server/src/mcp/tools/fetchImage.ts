import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';
import { MAX_ASSET_BYTES, AssetValidationError } from '../../game/AssetStore.js';

const FETCH_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

const PRIVATE_RANGES = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) PRIVATE_RANGES.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 127], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) {
  PRIVATE_RANGES.addSubnet(net, prefix, 'ipv6');
}

function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return PRIVATE_RANGES.check(mapped[1], 'ipv4');
  return PRIVATE_RANGES.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

async function assertPublicHttps(url: URL): Promise<void> {
  if (url.protocol !== 'https:') throw new AssetValidationError('Image URL must use https.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map(a => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new AssetValidationError('Image URL must point to a public host.');
  }
}

async function readCapped(res: Response): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > MAX_ASSET_BYTES) throw tooLarge(declared);
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > MAX_ASSET_BYTES) throw tooLarge(total);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function tooLarge(bytes: number): AssetValidationError {
  return new AssetValidationError(
    `Image is over ${Math.ceil(bytes / 1024)} KB; the limit is ${MAX_ASSET_BYTES / 1024} KB. Downscale it (e.g. to 512x512) or quantize it, save it in the format its kind takes, and pass that file instead.`
  );
}

/** Download an image from a public https URL, capped at the asset size limit. */
export async function fetchRemoteImage(rawUrl: string): Promise<Buffer> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AssetValidationError('Image URL is not a valid URL.');
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHttps(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    if (!res.ok) throw new AssetValidationError(`Downloading the image failed with HTTP ${res.status}; the link may have expired.`);
    return await readCapped(res);
  }
  throw new AssetValidationError('Image URL redirected too many times.');
}
