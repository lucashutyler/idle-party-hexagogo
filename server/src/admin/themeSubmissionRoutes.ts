import type { Response, Router } from 'express';
import { MAX_THEME_DECLINE_REASON } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import type { DraftEditor } from '../game/DraftEditor.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { ThemeSubmissionService } from '../themes/ThemeSubmissionService.js';

interface ThemeSubmissionRouteOptions {
  accountStore: AccountStore;
  playerManager: () => PlayerManager;
  draftEditor: DraftEditor;
  submissions?: ThemeSubmissionService;
}

/** See docs/architecture/content.md → Themes. */
export function registerThemeSubmissionRoutes(router: Router, { accountStore, playerManager, draftEditor, submissions }: ThemeSubmissionRouteOptions): void {
  const running = (res: Response): ThemeSubmissionService | undefined => {
    if (!submissions) res.status(503).json({ error: 'Theme submissions are not running.' });
    return submissions;
  };

  /** Let a player send themes in, or stop it: `{ allowed }`. Themes already waiting stay. */
  router.put('/accounts/:email/theme-author', async (req, res) => {
    const { allowed } = req.body ?? {};
    if (typeof allowed !== 'boolean') { res.status(400).json({ error: 'allowed must be true or false.' }); return; }
    const email = req.params.email.trim().toLowerCase();
    if (!await accountStore.setThemeAuthor(email, allowed)) { res.status(404).json({ error: 'No account has that email.' }); return; }
    res.json({ success: true, email, themeAuthor: allowed });
  });

  router.get('/theme-submissions', (_req, res) => {
    res.json({ submissions: submissions?.list() ?? [] });
  });

  /** Add the theme to a draft: `{ versionId }`. Never live. One accepted before can go into another draft; its author isn't told twice. */
  router.post('/theme-submissions/:id/accept', async (req, res) => {
    const { versionId } = req.body ?? {};
    if (typeof versionId !== 'string' || !versionId) { res.status(400).json({ error: 'Choose a draft to add the theme to.' }); return; }
    const result = await running(res)?.accept(req.params.id, req.adminPrincipal!.label, async (theme, again) => {
      const written = await draftEditor.upsertTheme(versionId, theme, { onlyNew: again });
      return written.success ? null : written;
    });
    if (!result) return;
    if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
    const { author, theme, decision } = result.submission;
    if (!result.again) playerManager().notifyThemeDecided(author, 'Your theme was accepted', `"${theme.name}" will be in the game after an update. Thank you!`);
    res.json({ success: true, themeId: decision!.themeId });
  });

  /** Decline it: `{ reason }`, which the author is sent. */
  router.post('/theme-submissions/:id/decline', async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) { res.status(400).json({ error: 'Write a reason: the player will see it.' }); return; }
    if (reason.length > MAX_THEME_DECLINE_REASON) { res.status(400).json({ error: `The reason can have at most ${MAX_THEME_DECLINE_REASON} characters.` }); return; }
    const result = await running(res)?.decline(req.params.id, req.adminPrincipal!.label, reason);
    if (!result) return;
    if (!result.success) { res.status(result.status).json({ error: result.error }); return; }
    const { author, theme } = result.submission;
    playerManager().notifyThemeDecided(author, 'Your theme wasn\'t accepted', `"${theme.name}": ${reason}`);
    res.json({ success: true });
  });

  /** Delete one now, such as when its author asks for their data to be deleted. */
  router.delete('/theme-submissions/:id', async (req, res) => {
    const service = running(res);
    if (!service) return;
    if (!await service.remove(req.params.id)) { res.status(404).json({ error: 'There is no such submission.' }); return; }
    res.json({ success: true });
  });
}
