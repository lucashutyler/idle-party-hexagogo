import { Router } from 'express';
import { themeProblems } from '@idle-party-rpg/shared';
import type { ContentStore } from '../game/ContentStore.js';

/** Public: the sign-in screen has a theme too. A damaged entry is left out, so the rest still work. */
export function createThemeRoutes(contentStore: () => ContentStore): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ themes: Object.values(contentStore().getAllThemes()).filter(theme => themeProblems(theme).length === 0) });
  });
  return router;
}
