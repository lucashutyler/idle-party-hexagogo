import express from 'express';
import type { Request, RequestHandler, Response, Router } from 'express';
import { slugify } from '../game/AssetCoverage.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { BundleError, MAX_BUNDLE_BYTES, createBundle, listArtwork, packForExport } from '../game/ContentBundle.js';
import type { AssetStore } from '../game/AssetStore.js';
import { asDeployed } from '../game/ContentDiff.js';
import type { ContentStore } from '../game/ContentStore.js';
import { ContentTransfer, TransferBusyError } from '../game/ContentTransfer.js';
import { LinkedServer } from '../game/LinkedServer.js';
import type { ContentVersion, VersionStore } from '../game/VersionStore.js';
import { serverInfo } from '../serverInfo.js';

const SCOPED_DOWNLOADS = 20;
const SCOPED_WINDOW_MS = 10 * 60_000;

interface TransferDeps {
  versionStore: () => VersionStore;
  contentStore: () => ContentStore;
  assetStore: AssetStore;
}

/** A read-only token is kept on another server, so it never learns about unfinished work. */
export function canSeeVersion(req: Request, version: ContentVersion): boolean {
  return req.adminPrincipal?.scope === undefined || version.status === 'published';
}

/** Moving versions between servers. See docs/architecture/content.md → Moving versions between servers. */
export function registerTransferRoutes(router: Router, deps: TransferDeps): void {
  const { versionStore, contentStore, assetStore } = deps;
  const transfer = new ContentTransfer(deps);
  const downloads = new SlidingWindowLimiter(SCOPED_DOWNLOADS, SCOPED_WINDOW_MS);

  router.get('/versions/:id/bundle', async (req, res) => {
    const versions = versionStore();
    const version = versions.get(req.params.id);
    if (!version || !canSeeVersion(req, version)) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    const { scope, tokenId = '' } = req.adminPrincipal ?? {};
    if (scope !== undefined && !downloads.tryTake(tokenId)) {
      res.status(429).json({ error: 'This token was used for too many downloads. Try again in a few minutes.' });
      return;
    }
    const content = asDeployed(await versions.loadSnapshot(version.id), contentStore().toSnapshot());
    let packed: Buffer;
    try {
      packed = await packForExport(createBundle(version, content, await listArtwork(assetStore), serverInfo().name));
    } catch (err) {
      if (!(err instanceof BundleError)) throw err;
      res.status(409).json({ error: err.message });
      return;
    }
    res.attachment(`${slugify(version.name) || 'version'}.json.gz`).type('application/gzip').send(packed);
  });

  router.post('/versions/import', readFile, async (req: Request, res: Response) => {
    if (!Buffer.isBuffer(req.body)) {
      res.status(415).json({ error: 'Send the exported file itself, as application/gzip.' });
      return;
    }
    await answer(res, async () => {
      const result = await transfer.importFile(req.body as Buffer);
      console.log(`[Admin] ${req.adminPrincipal!.label} imported a version from a file as draft ${result.draft.id}`);
      res.json(result);
    });
  });

  router.get('/linked-server', async (_req, res) => {
    res.json(await LinkedServer.status());
  });

  router.get('/linked-server/versions', async (_req, res) => {
    const server = linked(res);
    if (server) await answer(res, async () => { res.json({ versions: await server.versions() }); });
  });

  router.get('/linked-server/import', (_req, res) => {
    res.json({ import: transfer.status });
  });

  router.post('/linked-server/import', async (req, res) => {
    const server = linked(res);
    if (!server) return;
    const versionId: unknown = req.body?.versionId;
    if (typeof versionId !== 'string' || !versionId) {
      res.status(400).json({ error: 'Say which version to bring.' });
      return;
    }
    await answer(res, async () => {
      transfer.startLinked(server, versionId, req.adminPrincipal!.label);
      console.log(`[Admin] ${req.adminPrincipal!.label} started bringing version ${JSON.stringify(versionId)} from the linked server`);
      res.status(202).json({ import: transfer.status });
    });
  });

  router.post('/linked-server/artwork', async (req, res) => {
    const held = req.body?.held === true;
    await answer(res, async () => {
      if (!transfer.resumeArtwork(held)) {
        res.status(409).json({ error: 'There is no artwork left to copy. If the server restarted since, bring the version again.' });
        return;
      }
      console.log(`[Admin] ${req.adminPrincipal!.label} copied ${held ? 'artwork players see now' : 'failed artwork again'} from the linked server`);
      res.status(202).json({ import: transfer.status });
    });
  });
}

function linked(res: Response): LinkedServer | undefined {
  const { server, problem } = LinkedServer.fromEnv();
  if (!server) res.status(409).json({ error: problem ?? 'No other server is linked to this one.' });
  return server;
}

async function answer(res: Response, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    if (err instanceof TransferBusyError) res.status(409).json({ error: err.message });
    else if (err instanceof BundleError) res.status(400).json({ error: err.message });
    else throw err;
  }
}

const rawBody = express.raw({ type: 'application/gzip', limit: MAX_BUNDLE_BYTES });

const readFile: RequestHandler = (req, res, next) => {
  rawBody(req, res, (err?: unknown) => {
    if ((err as { type?: unknown } | undefined)?.type === 'entity.too.large') {
      res.status(413).json({ error: `This is larger than the ${MAX_BUNDLE_BYTES / 1024 / 1024} MB limit.` });
    } else next(err);
  });
};
