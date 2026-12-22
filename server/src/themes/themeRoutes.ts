import { Router } from 'express';
import { themeProblems } from '@idle-party-rpg/shared';
import type { ThemeDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from '../game/ContentStore.js';

/** Public: the sign-in screen has a theme too. A damaged entry is left out, so the rest still work. */
export function createThemeRoutes(contentStore: () => ContentStore): Router {
  const router = Router();
  /** Checking colours is slow and needs no sign-in, so each theme is checked once. An edit makes a new object. */
  const sound = new WeakMap<ThemeDefinition, boolean>();
  const isSound = (theme: ThemeDefinition): boolean => {
    let known = sound.get(theme);
    if (known === undefined) sound.set(theme, known = themeProblems(theme).length === 0);
    return known;
  };
  router.get('/', (_req, res) => {
    res.json({ themes: Object.values(contentStore().getAllThemes()).filter(isSound) });
  });
  return router;
}
