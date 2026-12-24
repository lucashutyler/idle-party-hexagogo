import type { Request, RequestHandler, Response, Router } from 'express';
import type { AccountStore } from '../auth/AccountStore.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { PlayerManager } from '../game/PlayerManager.js';
import type { BroadcastService } from '../staff/BroadcastService.js';
import type { GiftCodeService } from '../staff/GiftCodeService.js';
import type { GiftService, StaffActor } from '../staff/GiftService.js';
import type { PlayerWatch } from '../staff/PlayerWatch.js';
import type { StaffAudiences } from '../staff/StaffAudience.js';
import { StaffRefusal } from '../staff/StaffPreviews.js';
import { buildPlayerInspection } from '../staff/playerInspection.js';
import type { AdminAuth } from './adminMiddleware.js';

export interface StaffTools {
  audiences: StaffAudiences;
  gifts: GiftService;
  giftCodes: GiftCodeService;
  broadcasts: BroadcastService;
  watch: PlayerWatch;
}

export interface StaffRouteDeps {
  adminAuth: AdminAuth;
  accountStore: AccountStore;
  playerManager: () => PlayerManager;
  contentStore: () => ContentStore;
  staff: StaffTools;
  /** The world a player of this one is in. */
  worldOf?: (username: string) => string | undefined;
}

/** Tools that reach players. Every route needs a signed-in browser session, so an API token can't use them. */
export function registerStaffRoutes(router: Router, { adminAuth, accountStore, playerManager, contentStore, staff, worldOf }: StaffRouteDeps): void {
  const { audiences, gifts, giftCodes, broadcasts, watch } = staff;
  const session = adminAuth.requireSession;
  const superSession: RequestHandler[] = [adminAuth.requireSuperAdmin, session];

  router.get('/staff-options', session, (_req, res) => {
    res.json(audiences.options());
  });

  router.get('/gifts', ...superSession, (_req, res) => {
    res.json({ gifts: gifts.list() });
  });
  router.post('/gifts/preview', ...superSession, answer(req => gifts.preview(actorOf(req), req.body?.audience, req.body?.contents)));
  router.post('/gifts', ...superSession, answer(async req => ({
    gift: await gifts.send(actorOf(req), previewIdOf(req), req.body?.confirmation),
  })));
  router.post('/gifts/:id/continue', ...superSession, answer(async req => ({ gift: await gifts.continue(req.params.id) })));

  router.get('/gift-codes', ...superSession, (_req, res) => {
    res.json({ sets: giftCodes.list() });
  });
  router.post('/gift-codes', ...superSession, answer(async req => ({ set: await giftCodes.create(actorOf(req), req.body) })));
  router.post('/gift-codes/:id/off', ...superSession, answer(async req => ({ set: await giftCodes.turnOff(actorOf(req), req.params.id) })));

  router.get('/broadcasts', session, (_req, res) => {
    res.json({ broadcasts: broadcasts.list() });
  });
  router.post('/broadcasts/preview', session, answer(req => broadcasts.preview(actorOf(req), req.body ?? {})));
  router.post('/broadcasts', session, answer(async req => ({ broadcast: await broadcasts.send(actorOf(req), previewIdOf(req)) })));

  router.get('/views', ...superSession, (_req, res) => {
    res.json({ views: watch.list() });
  });
  router.post('/views', ...superSession, answer(async req => ({ view: await watch.start(actorOf(req), req.body?.username) })));

  router.post('/season-status/end', ...superSession, answer((req) => {
    const { occurrence, award } = req.body ?? {};
    if (typeof occurrence !== 'string' || typeof award !== 'boolean') throw new StaffRefusal('Say which season to end and whether to give its prizes.');
    const { seasons } = playerManager();
    if (seasons.isFinishingRound) throw new StaffRefusal('An arena round of this season is being fought. Try again in a minute.', 409);
    if (!seasons.endNow(occurrence, award)) throw new StaffRefusal('That season is already over.', 409);
    console.log(`[Admin] ${actorOf(req).label} ended season ${occurrence} ${award ? 'with' : 'without'} prizes`);
    return { status: seasons.status() };
  }));

  router.get('/market', session, (req, res) => {
    const { search, sort } = req.query;
    res.json(playerManager().market.staffView(typeof search === 'string' ? search : '', sort === 'price' ? 'price' : 'newest'));
  });
  router.post('/market/:id/return', session, answer((req) => {
    const listing = playerManager().market.takeDownByStaff(req.params.id);
    if (!listing) throw new StaffRefusal('That was just sold or taken down.', 404);
    console.log(`[Admin] ${actorOf(req).label} took Market lot ${listing.id} of ${listing.seller} down: ${listing.itemId} x${listing.quantity} for ${listing.price} gold`);
    return { listing };
  }));

  router.get('/players/:username/state', session, answer(async req => {
    const username = accountStore.findByUsername(req.params.username)?.username;
    const pm = playerManager();
    const saved = username ? await pm.readSaveData(username) : null;
    if (!username || !saved) throw new StaffRefusal('That player has no saved game.', 404);
    const partyId = saved.live ? pm.getSessionByUsername(username)?.getPartyId() : null;
    return buildPlayerInspection(saved.data, {
      content: contentStore(),
      live: saved.live,
      ...(pm.away.has(username) ? { awayIn: worldOf?.(username) ?? 'another world' } : {}),
      isOnline: pm.getOnlinePlayers().includes(username),
      partyMembers: (partyId ? pm.parties.getParty(partyId)?.members ?? [] : []).map(member => member.username),
      guild: pm.guilds.getPlayerGuild(username),
      mailbox: pm.mailboxes.getMailbox(username),
      now: Date.now(),
    });
  }));
}

function actorOf(req: Request): StaffActor {
  const { email, label } = req.adminPrincipal!;
  return { email, label };
}

function previewIdOf(req: Request): string {
  const previewId = req.body?.previewId;
  if (typeof previewId !== 'string' || !previewId) throw new StaffRefusal('Preview it first.');
  return previewId;
}

function answer(work: (req: Request) => unknown): RequestHandler {
  return async (req: Request, res: Response) => {
    try {
      res.json(await work(req));
    } catch (err) {
      if (err instanceof StaffRefusal) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error(`[Admin] ${req.method} ${req.path} failed:`, err);
      res.status(500).json({ error: req.method === 'GET' ? 'That could not be loaded.' : 'That did not finish. Check the list of sent ones before you try again.' });
    }
  };
}
