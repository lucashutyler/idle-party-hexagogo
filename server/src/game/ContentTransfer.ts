import { ASSET_KINDS } from '@idle-party-rpg/shared';
import type { ArtworkList, AssetKind, FileImportResult, ImportedDraft, LinkedImport } from '@idle-party-rpg/shared';
import { artContentOf, usedArtIds } from './AssetCoverage.js';
import { inspectPng, sha256Hex } from './AssetStore.js';
import type { AssetStore } from './AssetStore.js';
import { BundleError, unpackBundle } from './ContentBundle.js';
import type { BundledArtwork, UnpackedBundle } from './ContentBundle.js';
import { asDeployed } from './ContentDiff.js';
import { needsProblem } from './ContentNeeds.js';
import type { ContentStore } from './ContentStore.js';
import { findContentIssues } from './ContentValidation.js';
import type { LinkedServer } from './LinkedServer.js';
import type { VersionStore } from './VersionStore.js';

const DOWNLOADS_AT_ONCE = 4;
const MAX_ARTWORK_BYTES = 1024 * 1024 * 1024;
/** A small file can unpack into a picture large enough to stop a phone's browser. */
const MAX_PICTURE_SIDE = 4096;
const PICTURES_SHOWN = 100;

export class TransferBusyError extends Error {
  constructor() {
    super('Another version is being brought in. Wait until it is done.');
  }
}

interface TransferDeps {
  versionStore: () => VersionStore;
  contentStore: () => ContentStore;
  assetStore: AssetStore;
}

/** Artwork a version uses that differs from this server's. */
interface ArtworkPlan {
  /** Nothing here has a picture under these ids, and nothing live would draw one. */
  unseen: BundledArtwork[];
  /** Players would see these at once. */
  visible: BundledArtwork[];
  missing: BundledArtwork[];
  different: BundledArtwork[];
}

interface LinkedJob {
  view: Omit<LinkedImport, 'artwork'>;
  server: LinkedServer;
  waiting: BundledArtwork[];
  held: BundledArtwork[];
  failed: BundledArtwork[];
  copied: number;
  total: number;
}

const listOf = (artwork: readonly BundledArtwork[]): ArtworkList => ({
  count: artwork.length,
  shown: artwork.slice(0, PICTURES_SHOWN).map(({ kind, id }) => ({ kind, id })),
});

/** Brings versions in as drafts, one at a time, from a file or the linked server. Never publishes or deploys. */
export class ContentTransfer {
  private job: LinkedJob | null = null;
  private busy = false;

  constructor(private readonly deps: TransferDeps) {}

  get status(): LinkedImport | null {
    if (!this.job) return null;
    const { view, total, copied, failed, held } = this.job;
    return { ...view, artwork: { total, copied, failed: listOf(failed), held: listOf(held) } };
  }

  async importFile(packed: Buffer): Promise<FileImportResult> {
    this.claim();
    try {
      const bundle = await unpackBundle(packed);
      const { draft, plan } = await this.addDraft(bundle, 'a file');
      return { draft, missing: listOf(plan.missing), different: listOf(plan.different) };
    } finally {
      this.busy = false;
    }
  }

  /** Runs on by itself; `status` follows it. */
  startLinked(server: LinkedServer, versionId: string, by: string): void {
    this.claim();
    const job: LinkedJob = {
      view: { status: 'running', versionName: '', by, startedAt: new Date().toISOString() },
      server, waiting: [], held: [], failed: [], copied: 0, total: 0,
    };
    this.job = job;
    void this.run(job, async () => {
      const bundle = await unpackBundle(await server.bundle(versionId));
      job.view.versionName = bundle.name;
      const { draft, plan } = await this.addDraft(bundle, server.name);
      job.view.draft = draft;
      job.held = plan.visible;
      job.waiting = plan.unseen;
      await this.copyArtwork(job, false);
    });
  }

  /** Tries failed pictures again, and with `held` copies the ones players see at once. False when there is nothing to do. */
  resumeArtwork(held: boolean): boolean {
    const job = this.job;
    if (this.busy) throw new TransferBusyError();
    if (!job || job.failed.length + (held ? job.held.length : 0) === 0) return false;
    this.claim();
    job.waiting = held ? [...job.failed, ...job.held] : job.failed;
    job.failed = [];
    if (held) job.held = [];
    job.view.status = 'running';
    delete job.view.error;
    void this.run(job, () => this.copyArtwork(job, held));
    return true;
  }

  private claim(): void {
    if (this.busy) throw new TransferBusyError();
    this.busy = true;
  }

  private async run(job: LinkedJob, work: () => Promise<void>): Promise<void> {
    try {
      await work();
      job.view.status = 'done';
    } catch (err) {
      if (!(err instanceof BundleError)) console.error('[Transfer] Linked import failed:', err);
      job.view.status = 'failed';
      job.view.error = err instanceof BundleError ? err.message : 'That did not work. Check the server log.';
      job.failed.push(...job.waiting);
      job.waiting = [];
    } finally {
      this.busy = false;
    }
  }

  private async addDraft(bundle: UnpackedBundle, from: string): Promise<{ draft: ImportedDraft; plan: ArtworkPlan }> {
    const { content, needs, artwork, warnings } = bundle;
    let problems: number;
    let plan: ArtworkPlan;
    try {
      problems = findContentIssues(content).length;
      plan = await this.planArtwork(bundle, artwork);
    } catch (err) {
      console.error('[Transfer] A version could not be read:', err);
      throw new BundleError('This doesn\'t read as game content.');
    }
    const version = await this.deps.versionStore().createDraft(bundle.name.trim() || 'Imported version', null, content, { needs, importedFrom: from });
    const blocked = needsProblem(needs);
    return { draft: { id: version.id, name: version.name, problems, warnings, ...(blocked ? { blocked } : {}) }, plan };
  }

  private async planArtwork({ content }: UnpackedBundle, artwork: readonly BundledArtwork[]): Promise<ArtworkPlan> {
    const live = this.deps.contentStore();
    const incoming = artContentOf(asDeployed(content, live.toSnapshot()));
    const plan: ArtworkPlan = { unseen: [], visible: [], missing: [], different: [] };
    const byKind = new Map<AssetKind, BundledArtwork[]>(ASSET_KINDS.map(kind => [kind, []]));
    for (const picture of artwork) byKind.get(picture.kind)!.push(picture);
    for (const [kind, pictures] of byKind) {
      if (pictures.length === 0) continue;
      const used = usedArtIds(kind, incoming);
      const liveUsed = usedArtIds(kind, live);
      const here = new Map((await this.deps.assetStore.listDigests(kind)).map(digest => [digest.id, digest.sha256]));
      for (const picture of pictures) {
        const own = here.get(picture.id);
        if (!used.has(picture.id) || own === picture.sha256) continue;
        (own ? plan.different : plan.missing).push(picture);
        (own || liveUsed.has(picture.id) ? plan.visible : plan.unseen).push(picture);
      }
    }
    return plan;
  }

  private async copyArtwork(job: LinkedJob, replace: boolean): Promise<void> {
    job.total = job.copied + job.waiting.length;
    if (job.waiting.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_ARTWORK_BYTES) {
      throw new BundleError(`The artwork is larger than ${MAX_ARTWORK_BYTES / 1024 ** 3} GB in all. Copy it by hand.`);
    }
    const work = async () => {
      for (let picture = job.waiting.pop(); picture; picture = job.waiting.pop()) {
        if (!replace && await this.deps.assetStore.has(picture.kind, picture.id)) {
          job.held.push(picture);
          job.total--;
        } else if (await this.copyPicture(job.server, picture)) job.copied++;
        else job.failed.push(picture);
      }
    };
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, work));
  }

  /** Stores a picture only if it is the exact one the version listed. */
  private async copyPicture(server: LinkedServer, picture: BundledArtwork): Promise<boolean> {
    try {
      const png = await server.picture(picture);
      if (png.length !== picture.bytes || sha256Hex(png) !== picture.sha256) throw new BundleError('It is not the picture that was listed.');
      const { width, height } = inspectPng(png);
      if (Math.max(width, height) > MAX_PICTURE_SIDE) throw new BundleError(`It is ${width}x${height}.`);
      await this.deps.assetStore.write(picture.kind, picture.id, png);
      return true;
    } catch (err) {
      console.warn(`[Transfer] Picture ${picture.kind}/${picture.id} was not copied: ${err instanceof Error ? err.message : 'unknown error'}`);
      return false;
    }
  }
}
