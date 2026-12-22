import type { Request, RequestHandler, Response, Router } from 'express';
import type { AdminAuth } from './adminMiddleware.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { AssetStore } from '../game/AssetStore.js';
import type { DraftEditor } from '../game/DraftEditor.js';
import type { DeployScheduler, ScheduleResult } from '../game/DeployScheduler.js';
import type { VersionStore } from '../game/VersionStore.js';
import { asDeployed, diffSnapshots } from '../game/ContentDiff.js';
import { CONTENT_SECTION_LABELS, isContentSection } from '../game/ContentSections.js';
import { findContentAdvice, findMissingSheets, findMonsterAdvice } from '../game/ContentLint.js';
import { findContentIssues } from '../game/ContentValidation.js';
import { liveScenes, withLiveCutscenes } from '../game/CutsceneContent.js';

export interface VersionToolDeps {
  adminAuth: AdminAuth;
  versionStore: () => VersionStore;
  contentStore: () => ContentStore;
  draftEditor: DraftEditor;
  assetStore: AssetStore;
  deploySchedule?: DeployScheduler;
}

const LIVE = 'live';

/** Version changes, content checks and scheduled deploys. Schedules need a signed-in admin, never an API token. */
export function registerVersionToolRoutes(router: Router, deps: VersionToolDeps): void {
  const { adminAuth, versionStore, contentStore, draftEditor, assetStore, deploySchedule } = deps;

  router.get('/versions/:id/diff', route(async (req, res) => {
    const versions = versionStore();
    const against = req.query.against === undefined ? LIVE : String(req.query.against);
    if (!versions.get(req.params.id) || (against !== LIVE && !versions.get(against))) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    const live = contentStore().toSnapshot();
    const before = against === LIVE ? live : asDeployed(await versions.loadSnapshot(against), live);
    const after = asDeployed(await versions.loadSnapshot(req.params.id), live);
    res.json({ against, sections: diffSnapshots(before, after) });
  }));

  router.get('/versions/:id/problems', route(async (req, res) => {
    const versions = versionStore();
    if (!versions.get(req.params.id)) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    const snapshot = withLiveCutscenes(await versions.loadSnapshot(req.params.id), liveScenes(contentStore()));
    res.json({
      labels: CONTENT_SECTION_LABELS,
      problems: findContentIssues(snapshot),
      advice: [...findContentAdvice(snapshot), ...findMonsterAdvice(snapshot), ...await findMissingSheets(snapshot, assetStore)],
    });
  }));

  router.post('/versions/:id/remove-broken-links', route(async (req, res) => {
    const { type, id } = (req.body ?? {}) as { type?: unknown; id?: unknown };
    const everything = type === undefined && id === undefined;
    if (!everything && !(isContentSection(type) && typeof id === 'string')) {
      res.status(400).json({ error: 'Send both type and id for one entry, or neither for the whole draft.' });
      return;
    }
    const only = isContentSection(type) && typeof id === 'string' ? { type, id } : undefined;
    const result = await draftEditor.removeBrokenLinks(req.params.id, only);
    if (!result.success) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  }));

  if (!deploySchedule) return;

  router.get('/deploy-schedule', (_req, res) => {
    res.json({ deploys: deploySchedule.list() });
  });

  router.post('/versions/:id/schedule', adminAuth.requireSession, route(async (req, res) => {
    answer(res, await deploySchedule.schedule(req.params.id, req.body?.runAt, req.adminPrincipal!.label));
  }));

  router.delete('/deploy-schedule/:id', adminAuth.requireSession, route(async (req, res) => {
    answer(res, await deploySchedule.cancel(req.params.id, req.adminPrincipal!.label));
  }));
}

function answer(res: Response, result: ScheduleResult): void {
  if (result.success) res.json(result);
  else res.status(result.status).json({ error: result.error });
}

/** Express 4 leaves a rejected handler unanswered, and Node ends the process on it. */
function route(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    handler(req, res).catch((err: unknown) => {
      console.error('[Admin] Version tool failed:', err);
      if (!res.headersSent) res.status(500).json({ error: 'That did not work. Check the server log.' });
    });
  };
}
