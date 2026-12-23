import { ASSET_KINDS, MANAGED_ASSET_KINDS, ASSET_KIND_INFO, ALL_CLASS_NAMES, EQUIP_SLOTS, canonicalAssetId, classPoseArtId, cutsceneArts } from '@idle-party-rpg/shared';
import type { AssetKind, ManagedAssetKind, AssetKindInfo, AssetFallback } from '@idle-party-rpg/shared';
import { asDeployed } from './ContentDiff.js';
import type { ContentStore } from './ContentStore.js';
import type { ContentSnapshot, VersionStore } from './VersionStore.js';
import type { AssetStore } from './AssetStore.js';

/**
 * Answers "what imagery is missing?" by joining every asset folder against the
 * content that is supposed to have art in it.
 *
 * The join is only useful if it accounts for the fallback chains the client
 * actually walks — rooms fall back to room-type art, combat backdrops fall
 * back to zone art, monsters fall back to a slug of their name. A naive
 * does-the-file-exist check reports thousands of false positives, so every
 * entry reports both whether it has art of its own and what it really renders.
 */

/** Nav destinations that draw a PNG. */
const NAV_ICON_IDS = ['combat', 'map', 'items', 'craft', 'social', 'settings', 'quests', 'chat'] as const;

/** Placeholder glyphs the class-icon set carries beyond the real classes. */
const CLASS_ICON_EXTRA_IDS = ['Unknown', 'Server'] as const;

/** Matches `CombatScreen`'s legacy name-slug fallback for monster art. */
export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown';
}

/**
 * How an id renders today: its own art, a fallback kind's art, art at a
 * free-form URL the entity carries itself, or the placeholder.
 */
export type AssetResolution = 'own' | 'placeholder' | 'external' | `fallback:${AssetKind}`;

export interface AssetCoverageEntry {
  id: string;
  /** Display name of the entity that wants this art. */
  label: string;
  hasOwnAsset: boolean;
  /** What the player actually sees for this id right now. */
  resolvedVia: AssetResolution;
}

export interface AssetKindCoverage {
  kind: AssetKind;
  label: string;
  description: string;
  dir: string;
  mount: string;
  idFormat: string;
  /** How many ids of this kind are expected to have art. */
  required: number;
  /** Required ids that have art of their own. */
  present: number;
  /** Required ids with no art of their own. */
  missing: number;
  /**
   * Of the missing, how many still render real art anyway — through a fallback
   * chain, or via an artwork URL the entity carries itself.
   */
  coveredByFallback: number;
  /**
   * Recognized files sitting on top of the required set — per-room overrides,
   * plus alias files a fallback chain still resolves (monster art filed under a
   * slug of the monster's name). For a version, art only live content uses counts here too.
   */
  overrides: number;
  /** Files matching no required id, no override shape, and no fallback alias. */
  orphans: string[];
  /** Files only a draft or an older version names, so they are still needed. Map sheets only. */
  usedByVersions?: string[];
  /** Per-id detail. Omitted unless requested — some kinds have thousands. */
  entries?: AssetCoverageEntry[];
}

export interface AssetCoverageReport {
  generatedAt: string;
  summary: {
    kinds: number;
    required: number;
    present: number;
    missing: number;
    coveredByFallback: number;
    overrides: number;
    orphans: number;
  };
  kinds: AssetKindCoverage[];
}

export interface AssetCoverageOptions {
  /** Restrict the report to one kind. */
  kind?: ManagedAssetKind;
  /** Include the per-id `entries` array. */
  includeEntries?: boolean;
  /** With `includeEntries`, list only ids that have no art of their own. */
  missingOnly?: boolean;
  /** Cap on entries per kind. Defaults to 500. */
  entryLimit?: number;
  /** Sheets that content versions name. Asked only when a stored sheet isn't on a live map. */
  versionSheets?: () => Promise<ReadonlySet<string>>;
  /** Other content whose art is in use too, so it is never an orphan. */
  alsoUsedBy?: ArtContent;
}

/** Coverage of what a version needs, keeping art live content uses. Null when there is no such version. */
export async function computeVersionAssetCoverage(
  live: ContentStore, versions: VersionStore, versionId: string, assets: AssetStore, options: AssetCoverageOptions = {},
): Promise<AssetCoverageReport | null> {
  if (!versions.get(versionId)) return null;
  const snapshot = asDeployed(await versions.loadSnapshot(versionId), live.toSnapshot());
  return computeAssetCoverage(artContentOf(snapshot), assets, { ...options, alsoUsedBy: live });
}

/** The content that decides which art is used: the live store, or a snapshot through `artContentOf`. */
export type ArtContent = Pick<ContentStore,
  'getAllItems' | 'getAllMonsters' | 'getAllSets' | 'getAllTileTypes' | 'getMaps' | 'getAllShops' | 'getAllNpcs' | 'getAllHenchmen' | 'getAllZones' | 'getAllCutscenes' | 'getAllLore' | 'getAllCosmetics' | 'getAllEmotes' | 'getAllMapScenery' | 'getWorld'>;

export function artContentOf(snapshot: ContentSnapshot): ArtContent {
  const byId = <T extends { id: string }>(entries: readonly T[] | undefined): Record<string, T> => Object.fromEntries((entries ?? []).map(e => [e.id, e]));
  return {
    getAllItems: () => byId(snapshot.items),
    getAllMonsters: () => byId(snapshot.monsters),
    getAllSets: () => byId(snapshot.sets),
    getAllTileTypes: () => byId(snapshot.tileTypes),
    getMaps: () => snapshot.world.maps,
    getAllShops: () => byId(snapshot.shops),
    getAllNpcs: () => byId(snapshot.npcs),
    getAllHenchmen: () => byId(snapshot.henchmen),
    getAllZones: () => byId(snapshot.zones),
    getAllCutscenes: () => byId(snapshot.cutscenes),
    getAllLore: () => byId(snapshot.lore),
    getAllCosmetics: () => byId(snapshot.cosmetics),
    getAllEmotes: () => byId(snapshot.emotes),
    getAllMapScenery: () => byId(snapshot.mapScenery),
    getWorld: () => snapshot.world,
  };
}

/** One id that wants art, plus the context its fallback chain needs. */
interface RequiredId {
  id: string;
  label: string;
  /**
   * Zones this id is associated with, for `idFrom: 'zoneId'` fallbacks. A list
   * because a shop can be placed in rooms across several zones, and the client
   * fetches its art by whichever zone the player is standing in.
   */
  zoneIds?: string[];
  /** Room type, for `idFrom: 'tileType'` fallbacks. */
  tileType?: string;
  /** Slug of the entity name, for `idFrom: 'nameSlug'` fallbacks. */
  nameSlug?: string;
  /**
   * Art this entity points at directly rather than through the asset folders —
   * today `NpcDefinition.artworkUrl` and `HenchmanDefinition.artworkUrl`. Such an
   * entity isn't missing art even with nothing on disk under its id.
   */
  externalUrl?: string;
}

/** `readTools.ts` uses this same expression — zones carry `displayName`, notes carry `title`. */
function labelOf(entry: Record<string, unknown>): string {
  return (entry.name ?? entry.displayName ?? entry.title ?? entry.id) as string;
}

function fromContent(record: Record<string, unknown>): RequiredId[] {
  return Object.values(record).map(raw => {
    const entry = raw as Record<string, unknown>;
    const label = labelOf(entry);
    return { id: entry.id as string, label, nameSlug: slugify(label) };
  });
}

/**
 * The ids a kind is expected to have art for. Mirrors the type dispatch in
 * `readTools.getLiveContentArray`, extended with the sources that aren't
 * draft content types at all — rooms, maps, classes, and the fixed icon sets.
 */
function requiredIdsFor(kind: AssetKind, info: AssetKindInfo, content: ArtContent): RequiredId[] {
  switch (info.idSource) {
    case 'items': return fromContent(content.getAllItems());
    case 'monsters': return fromContent(content.getAllMonsters());
    case 'sets': return fromContent(content.getAllSets());
    case 'tileTypes': return fromContent(content.getAllTileTypes());
    case 'maps': return content.getMaps().map(map => ({ id: map.id, label: map.name }));
    case 'mapSheets':
      return [...new Map(Object.values(content.getAllMapScenery()).flatMap(({ id, sheet }) =>
        (sheet ? [[sheet.art, `Scenery of ${content.getMaps().find(map => map.id === id)?.name ?? id}`] as const] : [])))]
        .map(([id, label]) => ({ id, label }));
    // Unreachable while `shop` sits in DEFERRED_ASSET_KINDS; kept so the switch
    // stays exhaustive over AssetIdSource.
    case 'shops': return fromContent(content.getAllShops());
    case 'npcs':
      // An NPC pointing at its own artwork URL already has a portrait, whether
      // or not anything sits in the npc-artwork folder.
      return Object.values(content.getAllNpcs()).map(npc => ({
        id: npc.id,
        label: npc.name,
        nameSlug: slugify(npc.name),
        externalUrl: npc.artworkUrl,
      }));
    case 'henchmen':
      return Object.values(content.getAllHenchmen()).map(h => ({
        id: h.id,
        label: h.name,
        nameSlug: slugify(h.name),
        externalUrl: h.artworkUrl,
      }));
    case 'zones':
      // Backdrop kinds key off the zone too, and their fallback chain needs to
      // know which zone each entry is, so carry the id through as `zoneIds`.
      return Object.values(content.getAllZones()).map(zone => ({
        id: zone.id,
        label: zone.displayName ?? zone.id,
        zoneIds: [zone.id],
      }));
    case 'classes': {
      const classes: RequiredId[] = ALL_CLASS_NAMES.map(name => ({ id: name, label: name }));
      if (kind === 'class-icon') {
        classes.push(...CLASS_ICON_EXTRA_IDS.map(id => ({ id, label: `${id} (placeholder icon)` })));
      }
      return classes;
    }
    case 'cutscenes': {
      const labels = new Map<string, string>();
      for (const scene of Object.values(content.getAllCutscenes())) {
        for (const art of cutsceneArts(scene)) if (art.kind === 'cutscene' && !labels.has(art.id)) labels.set(art.id, scene.name);
      }
      return [...labels].map(([id, label]) => ({ id, label }));
    }
    case 'lore': return fromContent(content.getAllLore());
    case 'cosmetics': return Object.values(content.getAllCosmetics()).filter(({ emoji }) => emoji).map(({ id, name }) => ({ id, label: name }));
    case 'classPoses':
      return Object.values(content.getAllEmotes()).flatMap(({ id, name, classArt }) =>
        (classArt ?? []).map(className => ({ id: classPoseArtId(className, id), label: `${className}: ${name}` })));
    case 'equipSlots': return EQUIP_SLOTS.map(slot => ({ id: slot, label: slot }));
    case 'navIcons': return NAV_ICON_IDS.map(id => ({ id, label: id }));
    case 'fixed': return (info.fixedIds ?? []).map(id => ({ id, label: id }));
    case 'none': return [];
  }
}

/**
 * Ids that may legitimately sit in a kind's folder on top of its required set —
 * per-room overrides. Anything outside both sets is an orphan, usually art left
 * behind by a deleted entity. Legacy `zone-col-row` keys stay in the set beside
 * the room GUIDs — art filed under them still renders, so it isn't an orphan.
 */
function overrideIdsFor(info: AssetKindInfo, content: ArtContent): Set<string> {
  if (!info.overrideIdSource) return new Set();
  const tiles = content.getWorld().tiles;
  const ids = new Set(tiles.map(tile => tile.id));
  if (info.overrideIdSource === 'tiles') return ids;
  for (const tile of tiles) ids.add(`${tile.zone}-${tile.col}-${tile.row}`);
  return ids;
}

/**
 * Alternate keys a kind's own fallback chain still resolves — monster art filed
 * under a slug of the monster's name, shop art filed under the zone id the room
 * view actually fetches. The client renders both, so calling either an orphan
 * would invite an admin (or an MCP client acting on the report) to delete art
 * the game is using.
 */
function aliasIdsFor(kind: AssetKind, info: AssetKindInfo, required: RequiredId[]): Set<string> {
  const aliases = new Set<string>();
  for (const fallback of info.fallbacks ?? []) {
    if (fallback.kind !== kind) continue;
    for (const req of required) {
      for (const alias of aliasIdsFrom(req, fallback.idFrom)) aliases.add(alias);
    }
  }
  return aliases;
}

/** The alternate filenames one required id resolves under for a given fallback rule. */
function aliasIdsFrom(req: RequiredId, idFrom: AssetFallback['idFrom']): string[] {
  if (idFrom === 'zoneId') return req.zoneIds ?? [];
  if (idFrom === 'tileType') return req.tileType ? [req.tileType] : [];
  return req.nameSlug ? [req.nameSlug] : [];
}

/**
 * Index a set of ids under the spelling the kind actually stores them by, so
 * `Knight` and `knight` don't read as two different portraits.
 */
function indexIds(kind: AssetKind, ids: string[]): Set<string> {
  return new Set(ids.map(id => canonicalAssetId(kind, id)));
}

/** Every id of a kind this content could draw: the expected ones, room overrides and fallback names. */
export function usedArtIds(kind: AssetKind, content: ArtContent): Set<string> {
  const info = ASSET_KIND_INFO[kind];
  const required = requiredIdsFor(kind, info, content);
  return indexIds(kind, [...required.map(r => r.id), ...overrideIdsFor(info, content), ...aliasIdsFor(kind, info, required)]);
}

export async function computeAssetCoverage(
  content: ArtContent,
  assets: AssetStore,
  options: AssetCoverageOptions = {}
): Promise<AssetCoverageReport> {
  // Deferred kinds are reported on by nobody — see DEFERRED_ASSET_KINDS.
  const kinds: readonly AssetKind[] = options.kind ? [options.kind] : MANAGED_ASSET_KINDS;
  const entryLimit = options.entryLimit ?? 500;

  // Every kind's folder is read once up front — fallback chains cross kinds,
  // so resolving entry by entry would re-read the same folders repeatedly.
  const presentByKind = new Map<AssetKind, Set<string>>();
  await Promise.all(ASSET_KINDS.map(async kind => {
    presentByKind.set(kind, indexIds(kind, await assets.listIds(kind)));
  }));

  const results: AssetKindCoverage[] = [];

  for (const kind of kinds) {
    const info = ASSET_KIND_INFO[kind];
    const present = presentByKind.get(kind) ?? new Set<string>();
    const required = requiredIdsFor(kind, info, content);
    const overrideIds = overrideIdsFor(info, content);

    const entries: AssetCoverageEntry[] = [];
    let presentCount = 0;
    let coveredByFallback = 0;

    for (const req of required) {
      const hasOwnAsset = present.has(canonicalAssetId(kind, req.id));
      let resolvedVia: AssetResolution = hasOwnAsset ? 'own' : 'placeholder';

      if (hasOwnAsset) {
        presentCount++;
      } else {
        for (const fallback of info.fallbacks ?? []) {
          const pool = presentByKind.get(fallback.kind) ?? new Set<string>();
          const hit = aliasIdsFrom(req, fallback.idFrom)
            .some(fallbackId => pool.has(canonicalAssetId(fallback.kind, fallbackId)));
          if (hit) {
            resolvedVia = `fallback:${fallback.kind}`;
            coveredByFallback++;
            break;
          }
        }
        // An entity carrying its own artwork URL renders real art regardless of
        // what is (or isn't) sitting in the folder.
        if (resolvedVia === 'placeholder' && req.externalUrl) {
          resolvedVia = 'external';
          coveredByFallback++;
        }
      }

      if (options.includeEntries && entries.length < entryLimit && (!options.missingOnly || !hasOwnAsset)) {
        entries.push({ id: req.id, label: req.label, hasOwnAsset, resolvedVia });
      }
    }

    // Anything on disk that isn't a required id is either a recognized
    // override, a fallback alias, or an orphan left behind by a deleted entity.
    const requiredKeys = indexIds(kind, required.map(r => r.id));
    const overrideKeys = indexIds(kind, [...overrideIds]);
    const aliasKeys = indexIds(kind, [...aliasIdsFor(kind, info, required)]);
    const usedElsewhere = options.alsoUsedBy ? usedArtIds(kind, options.alsoUsedBy) : new Set<string>();
    let overrides = 0;
    const orphans: string[] = [];
    for (const diskId of present) {
      if (requiredKeys.has(diskId)) continue;
      if (overrideKeys.has(diskId) || aliasKeys.has(diskId) || usedElsewhere.has(diskId)) { overrides++; continue; }
      orphans.push(diskId);
    }
    orphans.sort();
    const versionSheets = info.idSource === 'mapSheets' && orphans.length > 0 ? await options.versionSheets?.() : undefined;
    const usedByVersions = versionSheets && orphans.filter(id => versionSheets.has(id));

    results.push({
      kind,
      label: info.label,
      description: info.description,
      dir: info.dir,
      mount: info.mount,
      idFormat: info.idFormat,
      required: required.length,
      present: presentCount,
      missing: required.length - presentCount,
      coveredByFallback,
      overrides,
      orphans: usedByVersions ? orphans.filter(id => !versionSheets.has(id)) : orphans,
      ...(usedByVersions?.length ? { usedByVersions } : {}),
      ...(options.includeEntries ? { entries } : {}),
    });
  }

  const summary = results.reduce(
    (acc, kind) => ({
      kinds: acc.kinds + 1,
      required: acc.required + kind.required,
      present: acc.present + kind.present,
      missing: acc.missing + kind.missing,
      coveredByFallback: acc.coveredByFallback + kind.coveredByFallback,
      overrides: acc.overrides + kind.overrides,
      orphans: acc.orphans + kind.orphans.length,
    }),
    { kinds: 0, required: 0, present: 0, missing: 0, coveredByFallback: 0, overrides: 0, orphans: 0 }
  );

  return { generatedAt: new Date().toISOString(), summary, kinds: results };
}
