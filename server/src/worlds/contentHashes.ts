import { createHash } from 'crypto';
import { canonicalValue } from '@idle-party-rpg/shared';
import type { SetDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import { Breather } from '../game/Breather.js';
import { asTransferred } from '../game/ContentBundle.js';
import { sectionEntries } from '../game/ContentDiff.js';
import { CONTENT_SECTIONS } from '../game/ContentSections.js';
import type { ContentSection } from '../game/ContentSections.js';
import type { ContentStore } from '../game/ContentStore.js';
import { preserveTileGuids } from '../game/TileGuids.js';
import type { ContentSnapshot } from '../game/VersionStore.js';

/** Typed so a new section fails to compile until it is decided whether it can change what a visitor takes home. */
const SECTION_COUNTS: Record<ContentSection, boolean> = {
  rooms: true,
  maps: true,
  world: true,
  guildWar: false,
  zones: true,
  tileTypes: true,
  encounters: true,
  monsters: true,
  items: true,
  sets: true,
  recipes: true,
  shops: true,
  henchmen: true,
  npcs: true,
  quests: true,
  dungeons: true,
  skills: true,
  skillSlotSchedules: true,
  worldEvents: true,
  bossSchedules: true,
  mapScenery: false,
  cutscenes: false,
  lore: false,
  themes: false,
  cosmetics: true,
  seasons: false,
  arenas: false,
  factions: true,
  homePlans: true,
  emotes: false,
  gameRules: true,
  designNotes: false,
};

const COUNTED_SECTIONS = CONTENT_SECTIONS.filter(section => SECTION_COUNTS[section]);

/** SHA-256 by counted section. */
export type SectionHashes = Partial<Record<ContentSection, string>>;

/** The same for two worlds that play alike, whatever ids their rooms have, whatever order their entries are in and whatever unused fields their files still hold. */
export async function hashContent(content: ContentSnapshot): Promise<SectionHashes> {
  const breather = new Breather();
  const snapshot = withPlacesAsIds(await asTransferred(content, COUNTED_SECTIONS, breather));
  const hashes: SectionHashes = {};
  for (const section of COUNTED_SECTIONS) {
    const hash = createHash('sha256');
    const entries = sectionEntries(snapshot, section).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const { id, value } of entries) {
      hash.update(`${JSON.stringify([id, canonicalValue(withoutLooks(section, value))])}\n`);
      await breather.breathe();
    }
    hashes[section] = hash.digest('hex');
    await breather.breathe();
  }
  return hashes;
}

/** Counted sections that differ. One that only one side knows differs too. */
export function differingSections(a: SectionHashes, b: SectionHashes): ContentSection[] {
  return COUNTED_SECTIONS.filter(section => !a[section] || a[section] !== b[section]);
}

/** The hashes of this server's live content, worked out again only once the content has changed. */
export class ContentHashes {
  private ready: { epoch: number; hashes: SectionHashes } | null = null;
  private working?: Promise<void>;

  constructor(private readonly content: Pick<ContentStore, 'contentEpoch' | 'toSnapshot'>) {}

  /** Null until they are worked out for the content as it is now, which asking starts. */
  get current(): SectionHashes | null {
    if (this.ready?.epoch === this.content.contentEpoch) return this.ready.hashes;
    this.refresh().catch(err => console.error('[ContentHashes] Failed to work out the content hashes:', err));
    return null;
  }

  refresh(): Promise<void> {
    this.working ??= this.work().finally(() => { this.working = undefined; });
    return this.working;
  }

  private async work(): Promise<void> {
    while (this.ready?.epoch !== this.content.contentEpoch) {
      const epoch = this.content.contentEpoch;
      const hashes = await hashContent(this.content.toSnapshot());
      if (epoch === this.content.contentEpoch) this.ready = { epoch, hashes };
    }
  }
}

function withPlacesAsIds(content: ContentSnapshot): ContentSnapshot {
  const { world, quests, bossSchedules } = structuredClone({ world: content.world, quests: content.quests, bossSchedules: content.bossSchedules });
  const places = world.tiles.map((tile): WorldTileDefinition => ({ ...tile, id: `${tile.mapId}:${tile.col},${tile.row}` }));
  preserveTileGuids(places, world.tiles, quests, [], [], bossSchedules);
  return { ...content, world, quests, bossSchedules };
}

function withoutLooks(section: ContentSection, { artworkUrl: _artworkUrl, ...value }: Record<string, unknown>): Record<string, unknown> {
  if (section === 'tileTypes') {
    const { look: _look, icon: _icon, color: _color, ...rules } = value;
    return rules;
  }
  if (section === 'sets') {
    return { ...value, breakpoints: (value.breakpoints as SetDefinition['breakpoints']).map(({ look: _look, ...tier }) => tier) };
  }
  return value;
}
