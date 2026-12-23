import type { Response, Router } from 'express';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { Visits } from '../worlds/Visits.js';

/** Visits to and from linked worlds, for staff. Rights as for suspending a player. */
export function registerWorldRoutes(router: Router, { visits, playerManager }: { visits: () => Visits | undefined; playerManager: () => PlayerManager }): void {
  const withName = (raw: unknown, res: Response): { name: string; all: Visits } | null => {
    const all = visits();
    if (typeof raw === 'string' && raw && all) return { name: raw, all };
    res.status(400).json({ error: 'Name a player.' });
    return null;
  };
  const answer = (res: Response, refusal: string | null): void => {
    if (refusal === null) res.json({ success: true });
    else res.status(409).json({ error: refusal });
  };

  router.get('/worlds', async (_req, res) => {
    const overview = await visits()?.overview();
    if (overview) res.json(overview);
    else res.status(503).json({ error: 'The server is still starting.' });
  });

  router.post('/worlds/guests/send-home', async (req, res) => {
    const asked = withName(req.body?.name, res);
    if (!asked) return;
    const refusal = await asked.all.sendGuestHome(asked.name, { refuse: req.body.refuse === true });
    console.log(`[Admin] Sent guest "${asked.name}" home${req.body.refuse === true ? ' for good' : ''}: ${refusal ?? 'done'}`);
    answer(res, refusal);
  });

  router.post('/worlds/guests/allow', async (req, res) => {
    const asked = withName(req.body?.name, res);
    if (!asked) return;
    await asked.all.allowGuest(asked.name);
    res.json({ success: true });
  });

  router.post('/worlds/away/call-back', async (req, res) => {
    const asked = withName(req.body?.name, res);
    if (!asked) return;
    if (!playerManager().away.has(asked.name)) {
      answer(res, `${asked.name} isn't in another world.`);
      return;
    }
    await asked.all.trips.callBack(asked.name);
    console.log(`[Admin] Called "${asked.name}" back from another world`);
    res.json({ success: true });
  });

  router.post('/worlds/away/end', async (req, res) => {
    const asked = withName(req.body?.name, res);
    if (!asked) return;
    const refusal = await asked.all.trips.abandon(asked.name, 'staff');
    console.log(`[Admin] Ended the visit of "${asked.name}": ${refusal ?? 'done'}`);
    answer(res, refusal);
  });
}
