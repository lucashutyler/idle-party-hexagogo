import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { ASSET_KIND_INFO, isValidAssetId, canonicalAssetId, assetFormat, assetPublicPath } from '@idle-party-rpg/shared';
import type { AssetFormat, AssetKind } from '@idle-party-rpg/shared';

/**
 * Swappable store for the game's imagery, satisfying the data-folder rule in
 * `docs/architecture/persistence.md`: artwork used to be written with raw
 * `fs.writeFile` calls straight out of the admin routes, which was the one
 * `data/` consumer with no store behind it.
 *
 * Every path is resolved from the process working directory, exactly like
 * `ContentStore` and `VersionStore`, so dev (cwd = `server/`) and production
 * (cwd = the deploy root) keep their own art without a hard-coded repo path.
 */

/** The 8 bytes every PNG starts with. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Upload ceiling, matching the multer limit the admin routes have always used. */
export const MAX_ASSET_BYTES = 512 * 1024;

export interface AssetFileInfo {
  id: string;
  kind: AssetKind;
  /** Public URL including a cache-busting version stamp. */
  url: string;
  bytes: number;
  width: number;
  height: number;
  /** ISO timestamp of the file's last write. */
  updatedAt: string;
}

/** Thrown for caller mistakes — routes map this to 400, MCP tools to an `error` field. */
export class AssetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssetValidationError';
  }
}

export interface ImageHeader {
  width: number;
  height: number;
}

/**
 * Verify the bytes really are a PNG and pull the dimensions out of the IHDR
 * chunk. The old upload path trusted the client-declared multipart mime type
 * and then read offsets 16/20 regardless, so any file at all could be stored
 * as `.png` and any two garbage words could pass the square check.
 *
 * PNG layout: 8-byte signature, then the IHDR chunk as 4 bytes length,
 * the literal `IHDR`, 4 bytes width, 4 bytes height.
 */
export function inspectPng(buf: Buffer): ImageHeader {
  if (buf.length < 24) throw new AssetValidationError('Not a valid PNG file — too small to contain a header.');
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AssetValidationError('Not a valid PNG file — missing the PNG signature.');
  }
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new AssetValidationError('Not a valid PNG file — missing the IHDR header chunk.');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) throw new AssetValidationError('Not a valid PNG file — zero width or height.');
  return { width, height };
}

/** Dimensions of a WebP from its first chunk: extended, lossless or lossy. */
export function inspectWebp(buf: Buffer): ImageHeader {
  const text = (at: number) => buf.subarray(at, at + 4).toString('latin1');
  if (text(0) !== 'RIFF' || text(8) !== 'WEBP') throw new AssetValidationError('Not a valid WebP file. This kind of artwork takes WebP.');
  const header = webpSize(buf, text(12));
  if (!header || header.width === 0 || header.height === 0) throw new AssetValidationError('Not a valid WebP file: its size can\'t be read.');
  return header;
}

function webpSize(buf: Buffer, chunk: string): ImageHeader | null {
  if (chunk === 'VP8L') {
    if (buf.length < 25 || buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (buf.length < IMAGE_HEADER_BYTES) return null;
  if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  if (chunk !== 'VP8 ' || buf.readUIntBE(23, 3) !== 0x9d012a) return null;
  return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
}

const IMAGE_HEADER_BYTES = 30;
const INSPECT: Record<AssetFormat, (buf: Buffer) => ImageHeader> = { png: inspectPng, webp: inspectWebp };

/** Dimensions of an image that has to be in its kind's own format. */
export const inspectAsset = (kind: AssetKind, image: Buffer): ImageHeader => INSPECT[assetFormat(kind)](image);

export interface AssetDigest {
  id: string;
  bytes: number;
  sha256: string;
}

export const sha256Hex = (data: Buffer): string => crypto.createHash('sha256').update(data).digest('hex');

export class AssetStore {
  private readonly digests = new Map<string, AssetDigest & { mtimeMs: number }>();

  /** Absolute path of a kind's folder. Resolved per call so tests can chdir. */
  private dirFor(kind: AssetKind): string {
    return path.resolve(ASSET_KIND_INFO[kind].dir);
  }

  /**
   * Resolve an id to its on-disk path, refusing anything that escapes the
   * kind's folder. The pattern check rejects separators and `..` runs up front;
   * the containment assertion is the belt-and-braces second gate, because this
   * id now arrives from bearer-token MCP clients and not just from an admin
   * clicking a modal.
   */
  private fileFor(kind: AssetKind, id: string): string {
    if (!isValidAssetId(id)) {
      throw new AssetValidationError(`Invalid asset id "${id}" — letters, numbers, spaces, dots, dashes, and underscores only.`);
    }
    const canonical = canonicalAssetId(kind, id);
    const dir = this.dirFor(kind);
    const name = `${canonical}.${assetFormat(kind)}`;
    const file = path.resolve(dir, name);
    if (file !== path.join(dir, name) || !file.startsWith(dir + path.sep)) {
      throw new AssetValidationError(`Invalid asset id "${id}" — resolves outside the ${kind} folder.`);
    }
    return file;
  }

  private urlFor(kind: AssetKind, id: string, version: number): string {
    return `${assetPublicPath(kind, id)}?v=${Math.floor(version)}`;
  }

  /**
   * Ids present in a kind's folder. Cheap — a single readdir, no per-file stat.
   * This is what the coverage report joins against.
   */
  async listIds(kind: AssetKind): Promise<string[]> {
    const extension = `.${assetFormat(kind)}`;
    try {
      const entries = await fs.readdir(this.dirFor(kind), { withFileTypes: true });
      return entries
        .filter(e => e.isFile() && e.name.toLowerCase().endsWith(extension))
        .map(e => e.name.slice(0, -extension.length));
    } catch {
      // A kind with no folder yet simply has no art.
      return [];
    }
  }

  /** Full info for every asset of a kind, sorted by id. */
  async list(kind: AssetKind): Promise<AssetFileInfo[]> {
    const ids = await this.listIds(kind);
    const infos = await Promise.all(ids.sort().map(id => this.stat(kind, id)));
    return infos.filter((info): info is AssetFileInfo => info !== null);
  }

  /** Info for one asset, or null when it doesn't exist. */
  async stat(kind: AssetKind, id: string): Promise<AssetFileInfo | null> {
    let file: string;
    try {
      file = this.fileFor(kind, id);
    } catch {
      // An unreadable id can't name an existing file.
      return null;
    }
    try {
      const stats = await fs.stat(file);
      if (!stats.isFile()) return null;
      // Only the header is needed for dimensions — never read the body.
      const handle = await fs.open(file, 'r');
      try {
        const header = Buffer.alloc(IMAGE_HEADER_BYTES);
        const { bytesRead } = await handle.read(header, 0, IMAGE_HEADER_BYTES, 0);
        const { width, height } = inspectAsset(kind, header.subarray(0, bytesRead));
        return {
          // Report the spelling the file is actually stored under, which for
          // lowercase-folded kinds may differ from what the caller passed.
          id: canonicalAssetId(kind, id),
          kind,
          url: this.urlFor(kind, id, stats.mtimeMs),
          bytes: stats.size,
          width,
          height,
          updatedAt: new Date(stats.mtimeMs).toISOString(),
        };
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  }

  /** Size and hash of every file of a kind that can be served, sorted by id. A file is read again only when its size or time changes. */
  async listDigests(kind: AssetKind): Promise<AssetDigest[]> {
    const found: AssetDigest[] = [];
    for (const id of (await this.listIds(kind)).filter(id => isValidAssetId(id) && canonicalAssetId(kind, id) === id).sort()) {
      const file = path.join(this.dirFor(kind), `${id}.${assetFormat(kind)}`);
      try {
        const { size, mtimeMs } = await fs.stat(file);
        let digest = this.digests.get(file);
        if (!digest || digest.bytes !== size || digest.mtimeMs !== mtimeMs) {
          digest = { id, bytes: size, mtimeMs, sha256: sha256Hex(await fs.readFile(file)) };
          this.digests.set(file, digest);
        }
        found.push({ id, bytes: digest.bytes, sha256: digest.sha256 });
      } catch {
        this.digests.delete(file);
      }
    }
    return found;
  }

  /** True when a kind's folder holds art for this id. */
  async has(kind: AssetKind, id: string): Promise<boolean> {
    return (await this.stat(kind, id)) !== null;
  }

  /**
   * Validate and store an image, replacing any existing art for the id.
   * Throws `AssetValidationError` for anything the caller can fix.
   */
  async write(kind: AssetKind, id: string, image: Buffer): Promise<AssetFileInfo> {
    const file = this.fileFor(kind, id);
    if (image.length === 0) throw new AssetValidationError('Uploaded file is empty.');
    if (image.length > MAX_ASSET_BYTES) {
      throw new AssetValidationError(`Image is ${Math.ceil(image.length / 1024)} KB — the limit is ${MAX_ASSET_BYTES / 1024} KB.`);
    }
    const { label, shape, maxSide } = ASSET_KIND_INFO[kind];
    const { width, height } = inspectAsset(kind, image);
    if (shape === 'square' && width !== height) {
      throw new AssetValidationError(`${label} art must be square. Got ${width}x${height}.`);
    }
    if (maxSide && Math.max(width, height) > maxSide) {
      throw new AssetValidationError(`${label} art can be at most ${maxSide} pixels a side. Got ${width}x${height}.`);
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, image);
    const info = await this.stat(kind, id);
    // stat() only returns null if the write vanished underneath us.
    if (!info) throw new Error(`Failed to read back ${kind} artwork "${id}" after writing it.`);
    return info;
  }

  /** Delete art for an id. Returns whether a file was actually removed. */
  async remove(kind: AssetKind, id: string): Promise<boolean> {
    const file = this.fileFor(kind, id);
    try {
      await fs.unlink(file);
      return true;
    } catch {
      return false;
    }
  }
}
