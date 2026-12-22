import { gunzip, gzip } from 'zlib';
import { promisify } from 'util';
import { ASSET_KINDS, canonicalAssetId, isAssetKind, isValidAssetId, migrateLegacySet } from '@idle-party-rpg/shared';
import type { AssetKind, ContentNeeds } from '@idle-party-rpg/shared';
import { z } from 'zod';
import { MAP_LIST, ROOM_LIST, SECTION_SHAPES, WORLD_FIELDS, plainText } from './BundleShapes.js';
import type { SectionShape } from './BundleShapes.js';
import { compareVersions, currentNeeds, isVersionText, laterNeeds } from './ContentNeeds.js';
import { CONTENT_SECTION_LABELS } from './ContentSections.js';
import type { ContentSection } from './ContentSections.js';
import { MAX_ASSET_BYTES } from './AssetStore.js';
import type { AssetStore } from './AssetStore.js';
import type { ContentSnapshot, ContentVersion } from './VersionStore.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

export const BUNDLE_FORMAT = 'idle-party-content';
export const BUNDLE_FORMAT_VERSION = 1;
export const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
/** Counted before parsing: 64 MB of `[[],[],…` would unpack into more memory than the server has. */
const MAX_VALUES = 2_000_000;
const MAX_ARTWORK = 100_000;
const PROBLEMS_SHOWN = 5;
const MAX_FIELD_DEPTH = 20;

export interface BundledArtwork {
  kind: AssetKind;
  id: string;
  sha256: string;
  bytes: number;
}

/** One version as it travels between servers. See docs/architecture/content.md → Moving versions between servers. */
export interface ContentBundle extends ContentNeeds {
  format: typeof BUNDLE_FORMAT;
  formatVersion: typeof BUNDLE_FORMAT_VERSION;
  name: string;
  exportedAt: string;
  serverName?: string;
  versionId: string;
  /** Every section, room ids included. */
  content: ContentSnapshot;
  /** Every picture the server holds, as a list: the pictures themselves aren't in the file. */
  artwork: BundledArtwork[];
}

/** Something wrong with a bundle, worded for the admin who brought it. */
export class BundleError extends Error {}

export interface UnpackedBundle {
  name: string;
  needs: ContentNeeds;
  content: ContentSnapshot;
  artwork: BundledArtwork[];
  warnings: string[];
}

export async function listArtwork(assets: AssetStore): Promise<BundledArtwork[]> {
  const found: BundledArtwork[] = [];
  for (const kind of ASSET_KINDS) {
    for (const digest of await assets.listDigests(kind)) found.push({ kind, ...digest });
  }
  return found;
}

/** `content` must already have its gaps filled from live (`asDeployed`), so that it stands on its own. */
export function createBundle(version: ContentVersion, content: ContentSnapshot, artwork: BundledArtwork[], serverName: string): ContentBundle {
  const here = currentNeeds();
  return {
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    name: version.name,
    exportedAt: new Date().toISOString(),
    ...(serverName ? { serverName } : {}),
    versionId: version.id,
    ...(version.needs ? laterNeeds(version.needs, here) : here),
    content: {
      ...content,
      sets: content.sets?.map(migrateLegacySet),
      designNotes: content.designNotes?.map(note => (note.author.includes('@') ? { ...note, author: 'staff' } : note)),
    },
    artwork,
  };
}

export const packBundle = (bundle: ContentBundle): Promise<Buffer> => gzipAsync(JSON.stringify(bundle));

/** Reads a bundle as if its sender were hostile: everything in it is checked before any of it is used. */
export async function unpackBundle(packed: Buffer): Promise<UnpackedBundle> {
  const envelope = readEnvelope(await parsePacked(packed));
  const { gameVersion, schemaVersion } = envelope;
  const here = currentNeeds();
  const newer = compareVersions(gameVersion, here.gameVersion) > 0 || compareVersions(schemaVersion, here.schemaVersion) > 0;
  const { content, warnings } = readContent(envelope.content, newer);
  const { artwork, unknown } = readArtwork(envelope.artwork);
  if (unknown > 0) warnings.push(`Left out ${unknown} pictures of a kind this server doesn't know.`);
  return { name: envelope.name, needs: { gameVersion, schemaVersion }, content, artwork, warnings };
}

async function parsePacked(packed: Buffer): Promise<unknown> {
  if (packed.length > MAX_BUNDLE_BYTES) throw new BundleError(`This is larger than the ${MAX_BUNDLE_BYTES / 1024 / 1024} MB limit.`);
  let raw: Buffer;
  try {
    raw = await gunzipAsync(packed, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch (err) {
    throw new BundleError((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'This holds too much data to be a version.' : 'This is not an exported version.');
  }
  if (countValues(raw) > MAX_VALUES) throw new BundleError('This holds too much data to be a version.');
  try {
    return JSON.parse(raw.toString('utf-8'));
  } catch {
    throw new BundleError('This is not an exported version.');
  }
}

/** Commas and opening brackets, those inside texts included: never fewer than the values. */
function countValues(raw: Buffer): number {
  let count = 0;
  for (const byte of raw) if (byte === 0x2c || byte === 0x5b || byte === 0x7b) count++;
  return count;
}

const ENVELOPE = z.object({
  name: plainText(500),
  gameVersion: z.string().refine(isVersionText),
  schemaVersion: z.string().refine(isVersionText),
  content: z.looseObject({}),
  artwork: z.array(z.unknown()).max(MAX_ARTWORK),
});

function readEnvelope(value: unknown): z.infer<typeof ENVELOPE> {
  const { format, formatVersion } = (value ?? {}) as { format?: unknown; formatVersion?: unknown };
  if (format !== BUNDLE_FORMAT) throw new BundleError('This is not an exported version.');
  if (formatVersion !== BUNDLE_FORMAT_VERSION) throw new BundleError('This was exported by another kind of game update. Update the game first.');
  const parsed = ENVELOPE.safeParse(value);
  if (!parsed.success) throw new BundleError(`This exported version is damaged (${parsed.error.issues[0].path.join('.')}).`);
  return parsed.data;
}

const ARTWORK_ENTRY = z.object({
  kind: z.string().max(50),
  id: z.string().refine(isValidAssetId),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().min(1).max(MAX_ASSET_BYTES),
});

function readArtwork(entries: readonly unknown[]): { artwork: BundledArtwork[]; unknown: number } {
  const artwork: BundledArtwork[] = [];
  const seen = new Set<string>();
  let unknown = 0;
  for (const entry of entries) {
    const parsed = ARTWORK_ENTRY.safeParse(entry);
    if (!parsed.success) throw new BundleError('The artwork list in this version is damaged.');
    const { kind, sha256, bytes } = parsed.data;
    if (!isAssetKind(kind)) {
      unknown++;
      continue;
    }
    const id = canonicalAssetId(kind, parsed.data.id);
    if (seen.has(`${kind}/${id}`)) throw new BundleError('The artwork list in this version names a picture twice.');
    seen.add(`${kind}/${id}`);
    artwork.push({ kind, id, sha256, bytes });
  }
  return { artwork, unknown };
}

/** Collects what is wrong, stopping early, and which unknown fields were taken out. */
class ContentReader {
  readonly unknownFields = new Map<string, number>();
  private readonly problems: string[] = [];

  problem(message: string): void {
    this.problems.push(message);
    if (this.problems.length >= PROBLEMS_SHOWN) this.finish();
  }

  finish(): void {
    if (this.problems.length > 0) throw new BundleError(`This version can't be brought in. ${this.problems.join(' ')}`);
  }

  list(section: ContentSection, value: unknown, shape: SectionShape): unknown[] {
    const label = CONTENT_SECTION_LABELS[section];
    if (!Array.isArray(value)) {
      this.problem(`${label}: not a list.`);
      return [];
    }
    if (value.length > shape.max) {
      this.problem(`${label}: ${value.length} entries, and the most is ${shape.max}.`);
      return [];
    }
    const seen = new Set<string>();
    value.forEach((entry, index) => {
      if (!this.entry(section, `${label}, entry ${index + 1}`, entry, shape.entry)) return;
      const { id = '', className } = entry as { id?: string; className?: string };
      const key = section === 'skillSlotSchedules' ? className! : id;
      if (seen.has(key)) this.problem(`${label}: "${key}" is there twice.`);
      seen.add(key);
    });
    return value;
  }

  entry(section: ContentSection, place: string, entry: unknown, schema: z.ZodType): boolean {
    dropEmptyFields(entry);
    const parsed = schema.safeParse(entry);
    if (parsed.success) return true;
    const wrong = parsed.error.issues.find(issue => issue.code !== 'unrecognized_keys');
    if (wrong) {
      this.problem(`${place}: ${wrong.path.length > 0 ? wrong.path.join('.') : 'it'} ${wrong.code === 'custom' || wrong.code === 'invalid_format' ? wrong.message : `is wrong (${wrong.message})`}.`);
      return false;
    }
    for (const issue of parsed.error.issues) {
      if (issue.code !== 'unrecognized_keys') continue;
      const holder = issue.path.reduce<unknown>((at, key) => (at as Record<PropertyKey, unknown>)[key], entry) as Record<string, unknown>;
      for (const key of issue.keys) {
        delete holder[key];
        const field = `${section}.${[...issue.path.filter(part => typeof part === 'string'), key].join('.')}`.slice(0, 100);
        this.unknownFields.set(field, (this.unknownFields.get(field) ?? 0) + 1);
      }
    }
    return true;
  }
}

/** An optional field stored as null means the same as no field, which is what the game expects. */
function dropEmptyFields(value: unknown, depth = 0): void {
  if (typeof value !== 'object' || value === null || depth > MAX_FIELD_DEPTH) return;
  for (const [key, field] of Object.entries(value)) {
    if (field === null && !Array.isArray(value) && key !== 'unlockLevel') delete (value as Record<string, unknown>)[key];
    else dropEmptyFields(field, depth + 1);
  }
}

function readContent(raw: Record<string, unknown>, newer: boolean): { content: ContentSnapshot; warnings: string[] } {
  const reader = new ContentReader();
  const warnings: string[] = [];
  const unknownSections = Object.keys(raw).filter(key => key !== 'world' && !Object.prototype.hasOwnProperty.call(SECTION_SHAPES, key));
  if (unknownSections.length > 0) {
    throw new BundleError(`This version holds content this server doesn't know: ${unknownSections.slice(0, PROBLEMS_SHOWN).map(key => `"${key.slice(0, 40)}"`).join(', ')}. Update the game first.`);
  }

  const content: Record<string, unknown> = {};
  for (const [key, shape] of Object.entries(SECTION_SHAPES) as [keyof typeof SECTION_SHAPES, SectionShape][]) {
    if (raw[key] !== undefined) content[key] = reader.list(key, raw[key], shape);
    else if (shape.keptWhenAbsent) warnings.push(`${CONTENT_SECTION_LABELS[key]} aren't in it, so a deploy keeps the ones that are live.`);
    else reader.problem(`${CONTENT_SECTION_LABELS[key]} are missing.`);
  }

  const world = (typeof raw.world === 'object' && raw.world !== null ? raw.world : {}) as Record<string, unknown>;
  const { maps, tiles, ...settings } = world;
  reader.entry('world', CONTENT_SECTION_LABELS.world, settings, z.strictObject(WORLD_FIELDS));
  content.world = { ...settings, maps: reader.list('maps', maps, MAP_LIST), tiles: reader.list('rooms', tiles, ROOM_LIST) };
  reader.finish();
  const snapshot = content as unknown as ContentSnapshot;
  refuseSharedPlaces(snapshot);

  if (reader.unknownFields.size > 0) {
    const fields = [...reader.unknownFields].slice(0, 20).map(([field, count]) => `${field} (${count})`).join(', ');
    if (newer) throw new BundleError(`This version uses fields this server doesn't know: ${fields}. Update the game first.`);
    warnings.push(`Left out fields the game doesn't use: ${fields}.`);
  }
  const hosts = pictureHosts(snapshot);
  if (hosts.length > 0) warnings.push(`Some portraits load from other sites: ${hosts.slice(0, 10).join(', ')}.`);
  return { content: snapshot, warnings };
}

function refuseSharedPlaces({ world }: ContentSnapshot): void {
  const taken = new Set<string>();
  for (const { mapId, col, row } of world.tiles) {
    const place = `${mapId}:${col},${row}`;
    if (taken.has(place)) throw new BundleError(`This version has two rooms at ${col}, ${row} on map "${mapId}".`);
    taken.add(place);
  }
}

function pictureHosts(snapshot: ContentSnapshot): string[] {
  const hosts = new Set<string>();
  for (const { artworkUrl } of [...snapshot.npcs ?? [], ...snapshot.henchmen ?? []]) {
    const host = artworkUrl && URL.canParse(artworkUrl) ? new URL(artworkUrl).host : '';
    if (host) hosts.add(host);
  }
  return [...hosts];
}
