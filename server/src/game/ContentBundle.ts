import { gunzip, gzip } from 'zlib';
import { promisify } from 'util';
import { ASSET_KINDS, GAME_RULES_KEYS, GAME_RULES_SECTIONS, MAX_GUILD_ROOMS, canonicalAssetId, isAssetKind, isValidAssetId, migrateLegacySet } from '@idle-party-rpg/shared';
import type { AssetKind, ContentNeeds, GameRules } from '@idle-party-rpg/shared';
import { z } from 'zod';
import { Breather } from './Breather.js';
import { MAP_LIST, ROOM_LIST, SECTION_SHAPES, WORLD_FIELDS, gameRulesShape, plainText } from './BundleShapes.js';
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
const UNPACK_CHUNK_BYTES = 1024 * 1024;
/** Counted before parsing: 64 MB of `[[],[],…` would unpack into more memory than the server has. */
const MAX_VALUES = 2_000_000;
/** Checked before parsing too: one object with a million keys stops the server for seconds. */
const MAX_OBJECT_KEYS = 1000;
const MAX_NESTING = 100;
const MAX_ARTWORK = 100_000;
const PROBLEMS_SHOWN = 5;
const MAX_FIELD_DEPTH = 20;
const MAX_ENTRY_VALUES = 50_000;
const MAX_UNKNOWN_FIELDS = 100;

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

/** Content the import checks refuse. */
class ContentRefusal extends BundleError {
  constructor(readonly problems: string) {
    super(`This version can't be brought in. ${problems}`);
  }
}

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

/** Packs a version only if an import would take it, so that the fixing is done on the server that has it. */
export async function packForExport(bundle: ContentBundle): Promise<Buffer> {
  const packed = await packBundle(bundle);
  try {
    await unpackBundle(packed);
  } catch (err) {
    if (err instanceof ContentRefusal) throw new BundleError(`Another server would refuse this version. ${err.problems}`);
    if (err instanceof BundleError) throw new BundleError(`Another server would refuse this version: ${err.message}`);
    throw err;
  }
  return packed;
}

/** Reads a bundle as if its sender were hostile: everything in it is checked before any of it is used. */
export async function unpackBundle(packed: Buffer): Promise<UnpackedBundle> {
  const envelope = readEnvelope(await parsePacked(packed));
  const { gameVersion, schemaVersion } = envelope;
  const here = currentNeeds();
  const newer = compareVersions(gameVersion, here.gameVersion) > 0 || compareVersions(schemaVersion, here.schemaVersion) > 0;
  const { content, warnings } = await readContent(envelope.content, newer);
  const { artwork, unknown } = readArtwork(envelope.artwork);
  if (unknown > 0) warnings.push(`Left out ${unknown} pictures of a kind this server doesn't know.`);
  return { name: envelope.name, needs: { gameVersion, schemaVersion }, content, artwork, warnings };
}

async function parsePacked(packed: Buffer): Promise<unknown> {
  if (packed.length > MAX_BUNDLE_BYTES) throw new BundleError(`This is larger than the ${MAX_BUNDLE_BYTES / 1024 / 1024} MB limit.`);
  let raw: Buffer;
  try {
    raw = await gunzipAsync(packed, { maxOutputLength: MAX_UNPACKED_BYTES, chunkSize: UNPACK_CHUNK_BYTES });
  } catch (err) {
    throw new BundleError((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'This holds too much data to be a version.' : 'This is not an exported version.');
  }
  if (!isReadable(raw)) throw new BundleError('This holds too much data to be a version.');
  try {
    return JSON.parse(raw.toString('utf-8'));
  } catch {
    throw new BundleError('This is not an exported version.');
  }
}

const QUOTE = 0x22, COMMA = 0x2c, OPEN_LIST = 0x5b, BACKSLASH = 0x5c, CLOSE_LIST = 0x5d, OPEN_OBJECT = 0x7b, CLOSE_OBJECT = 0x7d;

/** Whether JSON text is within the limits on values, keys and nesting. Text that isn't JSON may pass and fails to parse. */
function isReadable(raw: Buffer): boolean {
  let values = 0;
  let inText = false;
  /** Keys left in each open object; a list has no limit of its own. */
  const open: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const byte = raw[i];
    if (inText) {
      if (byte === BACKSLASH) i++;
      else if (byte === QUOTE) inText = false;
    } else if (byte === QUOTE) {
      inText = true;
    } else if (byte === COMMA) {
      if (++values > MAX_VALUES || --open[open.length - 1] <= 0) return false;
    } else if (byte === OPEN_LIST || byte === OPEN_OBJECT) {
      if (++values > MAX_VALUES || open.length >= MAX_NESTING) return false;
      open.push(byte === OPEN_LIST ? Infinity : MAX_OBJECT_KEYS);
    } else if (byte === CLOSE_LIST || byte === CLOSE_OBJECT) {
      open.pop();
    }
  }
  return true;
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
  private readonly breather = new Breather();

  constructor(private readonly newer: boolean) {}

  unknownField(name: string): void {
    const field = name.slice(0, 100);
    this.unknownFields.set(field, (this.unknownFields.get(field) ?? 0) + 1);
    if (this.unknownFields.size > MAX_UNKNOWN_FIELDS) throw new BundleError('This holds too many fields this server doesn\'t know to be a version.');
  }

  problem(message: string): void {
    this.problems.push(message);
    if (this.problems.length >= PROBLEMS_SHOWN) this.finish();
  }

  finish(): void {
    if (this.problems.length === 0) return;
    throw new ContentRefusal([...this.problems, ...(this.newer ? ['It was made with a newer game update. Update the game first.'] : [])].join(' '));
  }

  async list(section: ContentSection, value: unknown, shape: SectionShape): Promise<unknown[]> {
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
    for (const [index, entry] of value.entries()) {
      await this.breather.breathe();
      if (!this.entry(section, `${label}, ${nameOf(entry) || `entry ${index + 1}`}`, entry, shape.entry)) continue;
      const { id = '', className } = entry as { id?: string; className?: string };
      const key = section === 'skillSlotSchedules' ? className! : id;
      if (seen.has(key)) this.problem(`${label}: "${key}" is there twice.`);
      seen.add(key);
    }
    return value;
  }

  entry(section: ContentSection, place: string, entry: unknown, schema: z.ZodType): boolean {
    if (!dropEmptyFields(entry)) {
      this.problem(`${place}: holds too much data.`);
      return false;
    }
    let parsed = schema.safeParse(entry);
    if (!parsed.success && dropBlankTexts(entry, parsed.error)) parsed = schema.safeParse(entry);
    if (parsed.success) return true;
    const wrong = parsed.error.issues.find(issue => issue.code !== 'unrecognized_keys');
    if (wrong) {
      this.problem(`${place}: ${problemText(wrong)}`);
      return false;
    }
    for (const path of dropUnknownFields(entry, parsed.error)) this.unknownField(`${section}.${path}`);
    return true;
  }
}

/** Returns what it took out. */
function dropUnknownFields(entry: unknown, { issues }: z.ZodError): string[] {
  return issues.flatMap((issue) => {
    if (issue.code !== 'unrecognized_keys') return [];
    const holder = issue.path.reduce<unknown>((at, key) => (at as Record<PropertyKey, unknown>)[key], entry) as Record<string, unknown>;
    return issue.keys.map((key) => {
      delete holder[key];
      return [...issue.path.filter(part => typeof part === 'string'), key].join('.');
    });
  });
}

/** Leaves the entry as it would arrive on another server. */
function tidyEntry(entry: unknown, schema: z.ZodType): void {
  if (!dropEmptyFields(entry)) return;
  let { error } = schema.safeParse(entry);
  if (error && dropBlankTexts(entry, error)) ({ error } = schema.safeParse(entry));
  if (error) dropUnknownFields(entry, error);
}

/** A copy of these sections without what an export and import would leave out, such as fields the game no longer has. */
export async function asTransferred(content: ContentSnapshot, sections: readonly ContentSection[], breather: Breather): Promise<ContentSnapshot> {
  const copyList = async <T>(entries: readonly T[], { entry: schema }: Pick<SectionShape, 'entry'>): Promise<T[]> => {
    const copies: T[] = [];
    for (const entry of entries) {
      const copy = structuredClone(entry);
      tidyEntry(copy, schema);
      copies.push(copy);
      await breather.breathe();
    }
    return copies;
  };
  const { maps, tiles, ...settings } = content.world;
  const world = structuredClone(settings);
  tidyEntry(world, z.strictObject(WORLD_FIELDS));
  const copy: Record<string, unknown> = { ...content, world: { ...world, maps: await copyList(maps, MAP_LIST), tiles: await copyList(tiles, ROOM_LIST) } };
  for (const [key, shape] of Object.entries(SECTION_SHAPES) as [keyof typeof SECTION_SHAPES, SectionShape][]) {
    const entries: readonly object[] | undefined = key === 'sets' ? content.sets?.map(migrateLegacySet) : content[key];
    if (entries && sections.includes(key)) copy[key] = await copyList(entries, shape);
  }
  if (content.gameRules) {
    const rules = structuredClone(content.gameRules);
    for (const key of GAME_RULES_KEYS) if (rules[key]) tidyEntry(rules[key], gameRulesShape(key));
    copy.gameRules = rules;
  }
  return copy as unknown as ContentSnapshot;
}

function problemText({ code, path, message }: z.core.$ZodIssue): string {
  const isOwnMessage = code === 'custom' || code === 'invalid_format';
  const where = path.length > 0 ? path.join('.') : isOwnMessage ? '' : 'it';
  return `${where} ${isOwnMessage ? message : `is wrong (${message})`}`.trimStart().replace(/\.?$/, '.');
}

function nameOf(entry: unknown): string {
  const id = (entry as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id ? `"${id.slice(0, 60)}"` : '';
}

/**
 * An optional field stored as null means the same as no field, which is what the game expects.
 * False when the entry is too large or too deep to be content.
 */
function dropEmptyFields(entry: unknown): boolean {
  let left = MAX_ENTRY_VALUES;
  const visit = (value: unknown, depth: number): boolean => {
    if (typeof value !== 'object' || value === null) return true;
    const keys = Object.keys(value);
    left -= keys.length;
    if (left < 0 || depth > MAX_FIELD_DEPTH) return false;
    const holder = value as Record<string, unknown>;
    for (const key of keys) {
      if (holder[key] === null && !Array.isArray(value) && key !== 'unlockLevel') delete holder[key];
      else if (!visit(holder[key], depth + 1)) return false;
    }
    return true;
  };
  return visit(entry, 0);
}

/** The World Manager can store a cleared field as an empty text. Takes those out where one isn't allowed, and says whether there were any. */
function dropBlankTexts(entry: unknown, { issues }: z.ZodError): boolean {
  let dropped = false;
  for (const { path } of issues) {
    const holder = path.slice(0, -1).reduce<unknown>((at, key) => (at as Record<PropertyKey, unknown> | undefined)?.[key], entry);
    const key = path[path.length - 1];
    if (typeof holder !== 'object' || holder === null || Array.isArray(holder) || key === undefined) continue;
    if ((holder as Record<PropertyKey, unknown>)[key] !== '') continue;
    delete (holder as Record<PropertyKey, unknown>)[key];
    dropped = true;
  }
  return dropped;
}

async function readContent(raw: Record<string, unknown>, newer: boolean): Promise<{ content: ContentSnapshot; warnings: string[] }> {
  const reader = new ContentReader(newer);
  const warnings: string[] = [];
  const unknownSections = Object.keys(raw).filter(key => key !== 'world' && key !== 'gameRules' && !Object.prototype.hasOwnProperty.call(SECTION_SHAPES, key));
  if (unknownSections.length > 0) {
    throw new BundleError(`This version holds content this server doesn't know: ${unknownSections.slice(0, PROBLEMS_SHOWN).map(key => `"${key.slice(0, 40)}"`).join(', ')}. Update the game first.`);
  }

  const content: Record<string, unknown> = {};
  for (const [key, shape] of Object.entries(SECTION_SHAPES) as [keyof typeof SECTION_SHAPES, SectionShape][]) {
    if (raw[key] !== undefined) content[key] = await reader.list(key, raw[key], shape);
    else if (shape.keptWhenAbsent) warnings.push(`${CONTENT_SECTION_LABELS[key]} aren't in it, so a deploy keeps the ones that are live.`);
    else reader.problem(`${CONTENT_SECTION_LABELS[key]} are missing.`);
  }

  if (raw.gameRules !== undefined) content.gameRules = readGameRules(reader, raw.gameRules);
  if (GAME_RULES_KEYS.some(key => (content.gameRules as GameRules | undefined)?.[key] === undefined)) {
    warnings.push(`Some ${CONTENT_SECTION_LABELS.gameRules.toLowerCase()} aren't in it, so a deploy keeps the ones that are live.`);
  }

  const world = (typeof raw.world === 'object' && raw.world !== null ? raw.world : {}) as Record<string, unknown>;
  const { maps, tiles, ...settings } = world;
  reader.entry('world', CONTENT_SECTION_LABELS.world, settings, z.strictObject(WORLD_FIELDS));
  content.world = { ...settings, maps: await reader.list('maps', maps, MAP_LIST), tiles: await reader.list('rooms', tiles, ROOM_LIST) };
  reader.finish();
  const snapshot = content as unknown as ContentSnapshot;
  refuseSharedPlaces(snapshot);
  refuseTooManyGuildRooms(snapshot);

  if (reader.unknownFields.size > 0) {
    const fields = [...reader.unknownFields].slice(0, 20).map(([field, count]) => `${field} (${count})`).join(', ');
    if (newer) throw new BundleError(`This version uses fields this server doesn't know: ${fields}. Update the game first.`);
    warnings.push(`Left out fields the game doesn't use: ${fields}.`);
  }
  const hosts = pictureHosts(snapshot);
  if (hosts.length > 0) warnings.push(`Some portraits load from other sites: ${hosts.slice(0, 10).join(', ')}.`);
  return { content: snapshot, warnings };
}

/** A section that is null stays so: it turns that section off, where a missing one keeps what is live. */
function readGameRules(reader: ContentReader, value: unknown): GameRules {
  const label = CONTENT_SECTION_LABELS.gameRules;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    reader.problem(`${label}: not an object.`);
    return {};
  }
  const held = value as Record<string, unknown>;
  for (const key of Object.keys(held).filter(key => !(GAME_RULES_KEYS as string[]).includes(key))) {
    reader.unknownField(`gameRules.${key}`);
    delete held[key];
  }
  for (const key of GAME_RULES_KEYS) {
    if (held[key] === null || held[key] === undefined) continue;
    reader.entry('gameRules', `${label}, ${GAME_RULES_SECTIONS[key].label}`, held[key], gameRulesShape(key));
  }
  return held as GameRules;
}

function refuseSharedPlaces({ world }: ContentSnapshot): void {
  const taken = new Set<string>();
  for (const { mapId, col, row } of world.tiles) {
    const place = `${mapId}:${col},${row}`;
    if (taken.has(place)) throw new BundleError(`This version has two rooms at ${col}, ${row} on map "${mapId}".`);
    taken.add(place);
  }
}

function refuseTooManyGuildRooms({ world }: ContentSnapshot): void {
  const count = world.tiles.filter(tile => tile.defendable).length;
  if (count > MAX_GUILD_ROOMS) throw new BundleError(`This version has ${count} guild rooms, and the most is ${MAX_GUILD_ROOMS}.`);
}

function pictureHosts(snapshot: ContentSnapshot): string[] {
  const hosts = new Set<string>();
  for (const { artworkUrl } of [...snapshot.npcs ?? [], ...snapshot.henchmen ?? []]) {
    const host = artworkUrl && URL.canParse(artworkUrl) ? new URL(artworkUrl).host : '';
    if (host) hosts.add(host);
  }
  return [...hosts];
}
